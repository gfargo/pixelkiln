import { readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { z } from "zod"
import { sha256 } from "./hash.ts"
import { expandLoopDirections, loopShorthandOf } from "./loop-directions.ts"
import { loadManifest, resolveSpecs } from "./manifest.ts"
import type { ResolvedSpec } from "./types.ts"
import {
  CharacterAnimationModeSchema,
  CharacterDirectionSchema,
  CharacterEquipmentSchema,
  CharacterModeSchema,
  CharacterOutfitSchema,
  CharacterPortraitSchema,
  CharacterProportionsSchema,
  NormalMapConventionSchema,
  RevisionDitheringSchema,
} from "./types.ts"

/**
 * The gallery's one write path: editing *intent* in the manifest. Nothing here
 * touches a provider or the lockfile. A saved edit changes the spec hash, so
 * the very next snapshot reports the asset `stale` (or `missing`) with its
 * estimate, the same thing that happens when the manifest is edited by hand,
 * and the same `plan`/`gen` gate applies before anything is spent.
 *
 * Edits are applied to the raw on-disk JSON rather than the resolved manifest
 * so `extends`, comments-by-convention, and key order survive, then the
 * result is validated through the real loader before it replaces the file.
 */
const HexSha = z.string().regex(/^[0-9a-f]{64}$/)

/** Relative, on any platform, with no `..` segment: it cannot leave the manifest's directory. */
function insideProject(file: string): boolean {
  return !path.isAbsolute(file) && !/^([a-z]:)?[\\/]/i.test(file) && !file.split(/[\\/]/).includes("..")
}

/** A project file an edit names: inside the project, so a form cannot point the manifest at an arbitrary path. */
const ProjectFileSchema = z.string().min(1).refine(insideProject, "must be a path inside the project")

/** An asset's output folder below its style's `outDir`; empty means none. */
const CategorySchema = z.string().refine(insideProject, "category must be a path inside the project")

/** A JSON-safe subset of `AssetSchema` that is sensible to change in a form. */
const AssetPatchSchema = z
  .object({
    prompt: z.string().optional(),
    /** Per-style override for the style being viewed; null removes it. */
    promptForStyle: z.object({ styleId: z.string().min(1), prompt: z.string().nullable() }).optional(),
    category: CategorySchema.nullable().optional(),
    width: z.number().int().nullable().optional(),
    height: z.number().int().nullable().optional(),
    size: z.number().int().nullable().optional(),
    tags: z.array(z.string()).optional(),
    /**
     * A loop shorthand's `animation.directions`, replaced whole: each named
     * direction is drawn, and each one's flip comes free as a mirror.
     */
    loopDirections: z.array(CharacterDirectionSchema).min(1).optional(),
  })
  .strict()

/**
 * A controlled state or animation of a `character`/`objectPro` base or
 * state, restricted to the fields that need no file upload — the gallery has
 * none. `startFrame`/`endFrame`, and template `outline`/`shading`/`detail`
 * hints, need a manifest-relative image or are template-specific polish;
 * hand-edit the manifest for those.
 */
const NewStateSchema = z
  .object({
    /** Asset id of the parent this states; must already exist. */
    of: z.string().min(1),
    /** A bare PixelLab paperdoll base: no prompt, palette or canvas; PixelLab takes the parent's outfit apart into items. */
    paperdoll: z.literal(true).optional(),
    paletteFromReference: z.boolean().optional(),
    canvas: z.object({ width: z.number().int().min(16).max(256), height: z.number().int().min(16).max(256) }).strict().optional(),
  })
  .strict()

const NewAnimationSchema = z
  .object({
    /** Asset id of the parent this animates; must already exist. */
    of: z.string().min(1),
    /** A PixelLab template id (`character` only; `objectPro` has no template concept). */
    template: z.string().min(1).optional(),
    direction: CharacterDirectionSchema.optional(),
    /** 4 to 16; a pixminimax loop takes a multiple of 4 up to 40. The manifest's own schema checks the rest. */
    frames: z.number().int().min(4).max(40).optional(),
    fps: z.number().int().min(1).max(60).optional(),
    /** One loop per named direction, plus free mirrors; expanded when the manifest loads. */
    directions: z.array(CharacterDirectionSchema).min(1).optional(),
    mode: CharacterAnimationModeSchema.optional(),
    /** What is being animated, when the parent's own description would mislead the model (`character` only). */
    subject: z.string().min(1).optional(),
    enhancePrompt: z.boolean().optional(),
  })
  .strict()

const NewAssetSchema = z
  .object({
    /** A portrait, an outfit, or a mirror has none of its own; the loader says where one is needed. */
    prompt: z.string().optional(),
    category: CategorySchema.optional(),
    width: z.number().int().optional(),
    height: z.number().int().optional(),
    size: z.number().int().optional(),
    tags: z.array(z.string()).optional(),
    /** Restrict to these styles; empty or omitted means every style. */
    styles: z.array(z.string().min(1)).optional(),
    /**
     * A controlled regeneration of another asset in the same manifest,
     * instead of a fresh generation. Every mode but `outpaint` can be
     * created here: `inpaint` names a mask file the gallery's mask editor
     * wrote first, `interpolate` names an existing image as its ending
     * keyframe, and `animate-skeleton` names the keypoints file the gallery
     * wrote first.
     */
    revision: z
      .discriminatedUnion("mode", [
        z
          .object({
            mode: z.literal("image-to-image"),
            /** Asset id of the parent this revises; must already exist. */
            from: z.string().min(1),
            strength: z.number().min(0).max(1).optional(),
          })
          .strict(),
        z
          .object({
            mode: z.literal("reduce-colors"),
            from: z.string().min(1),
            /** A target colour count; the gallery leaves PixelLab's default when this is omitted. */
            numColors: z.number().int().min(2).max(256).optional(),
            dithering: RevisionDitheringSchema.optional(),
            ditheringStrength: z.number().min(0).max(10).optional(),
          })
          .strict(),
        z
          .object({
            mode: z.literal("inpaint"),
            from: z.string().min(1),
            /** Black-and-white PNG the same size as the parent; white is repainted. */
            mask: ProjectFileSchema,
          })
          .strict(),
        z
          .object({
            mode: z.literal("interpolate"),
            from: z.string().min(1),
            /** The ending keyframe: an image already in the project, the parent's size. */
            lastFrame: ProjectFileSchema,
            fps: z.number().int().min(1).max(60).optional(),
          })
          .strict(),
        z
          .object({ mode: z.literal("correct-pixelart"), from: z.string().min(1), strength: z.number().min(0).max(1).optional() })
          .strict(),
        z
          .object({
            mode: z.literal("remove-background"),
            from: z.string().min(1),
            removalTask: z.enum(["simple", "complex"]).optional(),
            /** A short description of the foreground, sent as PixelLab's text hint. */
            description: z.string().min(1).optional(),
          })
          .strict(),
        z
          .object({ mode: z.literal("normal-map"), from: z.string().min(1), convention: NormalMapConventionSchema.optional() })
          .strict(),
        z
          .object({
            mode: z.enum(["animate", "animate-pixminimax"]),
            from: z.string().min(1),
            frames: z.number().int().min(4).max(40).refine((n) => n % 2 === 0, "frames must be even").optional(),
            fps: z.number().int().min(1).max(60).optional(),
            enhancePrompt: z.boolean().optional(),
            driftThreshold: z.number().min(0).optional(),
            /** `animate-pixminimax` only; the loader refuses these on `animate`. */
            direction: CharacterDirectionSchema.optional(),
            subjectDescription: z.string().min(1).max(300).optional(),
            initialPose: z.string().min(1).max(300).optional(),
          })
          .strict(),
        z
          .object({
            mode: z.literal("edit-animation"),
            from: z.string().min(1),
            fps: z.number().int().min(1).max(60).optional(),
          })
          .strict(),
        z
          .object({
            mode: z.literal("animate-skeleton"),
            from: z.string().min(1),
            /** Manifest-relative; checked when the manifest is loaded, like every revision input. */
            keypointsFile: ProjectFileSchema,
            direction: CharacterDirectionSchema,
            description: z.string().min(1).optional(),
            skeletonTemplate: z.string().min(1).optional(),
          })
          .strict(),
      ])
      .optional(),
    /** A pose or outfit of an existing `character`/`objectPro` base or state. */
    state: NewStateSchema.optional(),
    /** A loop of an existing `character`/`objectPro` base or state. */
    animation: NewAnimationSchema.optional(),
    /** A bust of an existing character. */
    portrait: CharacterPortraitSchema.optional(),
    /** An existing loop re-clothed from a reference image (uploaded first). */
    outfit: CharacterOutfitSchema.extend({ reference: ProjectFileSchema }).optional(),
    /** An equipment item of a `character` base or state (`slot`), or that item put on one of its loops (`item`). */
    equipment: CharacterEquipmentSchema.optional(),
    /** Another asset of the same style, flipped; free. */
    mirror: z.string().min(1).optional(),
    /**
     * `character`/`objectPro` bases: the subject's own sprite (uploaded
     * first), or one per direction, which PixelLab rotates instead of drawing.
     */
    reference: z.union([ProjectFileSchema, z.record(CharacterDirectionSchema, ProjectFileSchema)]).optional(),
    /** `character` pro bases: a concept image that seeds the design. */
    concept: ProjectFileSchema.optional(),
    /** `character` pro bases: another character in the style whose look this one follows. */
    styleCharacter: z.string().min(1).optional(),
    /** `character` standard humanoid bases: this character's proportions, over the style's. */
    proportions: CharacterProportionsSchema.optional(),
  })
  .strict()
  .refine((asset) => !(asset.revision && (asset.state || asset.animation)), {
    message: "an asset is a revision, a state, or an animation — not more than one",
  })
  .refine((asset) => !(asset.state && asset.animation), {
    message: "an asset is a state or an animation — not both",
  })
  .refine((asset) => !(asset.equipment && (asset.revision || asset.state || asset.animation)), {
    message: "an equipment asset is not also a revision, a state, or an animation",
  })

/**
 * Which style-level provider option carries "how many candidates per
 * generation". PixelLab has none: its count follows the generator and size,
 * so a candidate set means a `1dir` style, not a number.
 */
export const CANDIDATE_OPTION: Record<string, string> = {
  retrodiffusion: "numImages",
  comfyui: "numImages",
  scenario: "numOutputs",
}

/**
 * A new `character` or `objectPro` style, the shape the gallery's character
 * studio creates. Everything else about a style is written by hand; the
 * loader validates the result like any other manifest before it lands.
 */
const NewStyleSchema = z
  .object({
    generator: z.enum(["character", "objectPro"]),
    /** Where the style's art is written, inside the project. */
    outDir: z.string().min(1).refine(insideProject, { message: "outDir must be a path inside the project" }),
    size: z.number().int().min(16).max(256).optional(),
    mode: CharacterModeSchema.optional(),
    directions: z.union([z.literal(4), z.literal(8)]).optional(),
    template: z.string().min(1).optional(),
    view: z.string().min(1).max(64).optional(),
    proportions: CharacterProportionsSchema.optional(),
    isometric: z.boolean().optional(),
    textGuidanceScale: z.number().min(1).max(20).optional(),
    enhancePrompt: z.boolean().optional(),
    promptPrefix: z.string().optional(),
    promptSuffix: z.string().optional(),
    palette: z.array(z.string().regex(/^#?[0-9a-f]{6}$/i, "expected a six-digit hex colour")).max(256).optional(),
  })
  .strict()

// Each edit's own fields; a request wraps one in `project` and
// `expectedSha256`, and a batch carries several under one envelope.
const PatchAssetEdit = z
  .object({
    action: z.literal("patch-asset"),
    assetId: z.string().min(1),
    patch: AssetPatchSchema,
  })
  .strict()
const AddAssetEdit = z
  .object({
    action: z.literal("add-asset"),
    assetId: z.string().min(1).regex(/^[^/\\]+$/, "asset ids cannot contain slashes"),
    asset: NewAssetSchema,
  })
  .strict()
const SetSourceEdit = z
  .object({
    action: z.literal("set-source"),
    assetId: z.string().min(1),
    styleId: z.string().min(1),
    /** Manifest-relative path of the art that stands in for this asset in this style. */
    source: ProjectFileSchema,
  })
  .strict()
const ClearSourceEdit = z
  .object({
    action: z.literal("clear-source"),
    assetId: z.string().min(1),
    styleId: z.string().min(1),
  })
  .strict()
const PatchStyleEdit = z
  .object({
    action: z.literal("patch-style"),
    styleId: z.string().min(1),
    patch: z
      .object({
        /** Candidates per generation, written to the provider's own option. */
        candidates: z.number().int().min(1).max(64).optional(),
        /** Empty clears the style's own value (inherit, or the default). */
        promptPrefix: z.string().optional(),
        promptSuffix: z.string().optional(),
        /** `#rrggbb` values; null or empty clears the style's own palette. */
        palette: z.array(z.string().regex(/^#?[0-9a-f]{6}$/i, "expected a six-digit hex colour")).max(256).nullable().optional(),
        /** Snap downloaded art to the palette; false clears the style's own value. */
        enforcePalette: z.boolean().optional(),
        /** Provider view name (PixelLab: low top-down, high top-down, side); empty clears. */
        view: z.string().max(64).nullable().optional(),
        /** pixflux only; null clears the style's own value. */
        noBackground: z.boolean().nullable().optional(),
      })
      .strict()
      .refine((patch) => Object.keys(patch).length > 0, { message: "nothing to change" }),
  })
  .strict()
const AddStyleEdit = z
  .object({
    action: z.literal("add-style"),
    styleId: z.string().min(1).regex(/^[^/\\:]+$/, "style ids cannot contain slashes or colons"),
    style: NewStyleSchema,
  })
  .strict()

const Envelope = {
  /** Workspace project id; omitted for a single-project gallery. */
  project: z.string().min(1).optional(),
  /** Manifest bytes the page last saw; a mismatch refuses the write. */
  expectedSha256: HexSha,
}

const SingleEdit = z.discriminatedUnion("action", [PatchAssetEdit, AddAssetEdit, SetSourceEdit, ClearSourceEdit, PatchStyleEdit, AddStyleEdit])
type SingleEdit = z.infer<typeof SingleEdit>

export const ManifestEditSchema = z.discriminatedUnion("action", [
  PatchAssetEdit.extend(Envelope),
  AddAssetEdit.extend(Envelope),
  SetSourceEdit.extend(Envelope),
  ClearSourceEdit.extend(Envelope),
  PatchStyleEdit.extend(Envelope),
  AddStyleEdit.extend(Envelope),
  /**
   * Several edits as one write: a new character's style, base, and loops
   * land together or not at all, validated once as the finished manifest.
   * Each edit sees the ones before it, so a base can name a style the same
   * batch adds.
   */
  z
    .object({
      action: z.literal("batch"),
      ...Envelope,
      edits: z.array(SingleEdit).min(1).max(64),
    })
    .strict(),
])

export type ManifestEdit = z.infer<typeof ManifestEditSchema>

/** The page showed a manifest that has since changed; the write is refused. */
export class ManifestDriftError extends Error {
  readonly status = 409
  constructor(manifestPath: string) {
    super(`${manifestPath} changed on disk since this page loaded; refresh and try again`)
    this.name = "ManifestDriftError"
  }
}

/** A request the schema or the manifest rules reject; nothing was written. */
export class ManifestEditError extends Error {
  readonly status = 400
  constructor(message: string) {
    super(message)
    this.name = "ManifestEditError"
  }
}

export interface ManifestEditResult {
  manifestPath: string
  /** Hash of the manifest after the write, for the next edit's `expectedSha256`. */
  sha256: string
  changed: boolean
}

/** Keep the author's indentation and trailing newline; only the content changes. */
function serializeLike(original: string, value: unknown): string {
  const indentMatch = /\n([ \t]+)"/.exec(original)
  const indent = indentMatch ? (indentMatch[1]!.startsWith("\t") ? "\t" : indentMatch[1]!.length) : 2
  return JSON.stringify(value, null, indent) + (original.endsWith("\n") ? "\n" : "")
}

type RawAsset = Record<string, unknown> & { promptByStyle?: Record<string, string> }
type RawStyle = Record<string, unknown> & {
  provider?: string
  extends?: string
  providerOptions?: Record<string, Record<string, unknown>>
}
type RawManifest = { provider?: string; assets?: Record<string, RawAsset>; styles?: Record<string, RawStyle> }

/** Walk `extends` to find the provider a style actually resolves to. */
function styleProvider(raw: RawManifest, styleId: string, seen = new Set<string>()): string {
  const style = raw.styles?.[styleId]
  if (!style || seen.has(styleId)) return raw.provider ?? "pixellab"
  if (style.provider) return style.provider
  seen.add(styleId)
  return style.extends ? styleProvider(raw, style.extends, seen) : (raw.provider ?? "pixellab")
}

function setOrDelete(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value === null || value === undefined) delete target[key]
  else target[key] = value
}

/** Styles an asset resolves into: its own list, or every style when it has none. */
function assetStyles(raw: RawManifest, asset: RawAsset): string[] {
  const own = Array.isArray(asset.styles) ? (asset.styles as string[]) : []
  return own.length ? own : Object.keys(raw.styles ?? {})
}

/**
 * Every asset id the manifest declares once loaded, including those an
 * `animation.directions` shorthand expands into: a new revision of
 * `hero.walk.south` names a real parent even though the file only says
 * `hero.walk`.
 */
function declaredAssets(raw: RawManifest): Set<string> {
  const expanded = expandLoopDirections(raw).raw as RawManifest
  return new Set(Object.keys(expanded.assets ?? {}))
}

/** Editing an expanded loop in place would have nowhere to go in the file; say where it came from. */
function undeclaredAsset(raw: RawManifest, assetId: string): ManifestEditError {
  const shorthand = loopShorthandOf(assetId, expandLoopDirections(raw).families)
  return new ManifestEditError(
    shorthand
      ? `asset "${assetId}" is expanded from "${shorthand}"'s animation.directions; edit "${shorthand}" (it applies to every ` +
          "direction), or write this direction out as its own asset to change it alone"
      : `asset "${assetId}" is not declared by the manifest`,
  )
}

function applyEdit(raw: RawManifest, edit: SingleEdit | ManifestEdit): void {
  raw.assets ??= {}
  if (edit.action === "batch") {
    for (const each of edit.edits) applyEdit(raw, each)
    return
  }
  if (edit.action === "add-style") {
    raw.styles ??= {}
    if (Object.hasOwn(raw.styles, edit.styleId)) throw new ManifestEditError(`style "${edit.styleId}" already exists`)
    const style: RawStyle = { ...edit.style }
    if (edit.style.palette) style.palette = edit.style.palette.map((color) => "#" + color.replace(/^#/, "").toLowerCase())
    raw.styles[edit.styleId] = style
    return
  }
  if (edit.action === "set-source" || edit.action === "clear-source") {
    const asset = Object.hasOwn(raw.assets, edit.assetId) ? raw.assets[edit.assetId] : undefined
    if (!asset) throw undeclaredAsset(raw, edit.assetId)
    if (!raw.styles || !Object.hasOwn(raw.styles, edit.styleId)) {
      throw new ManifestEditError(`unknown style "${edit.styleId}"`)
    }
    if (!assetStyles(raw, asset).includes(edit.styleId)) {
      throw new ManifestEditError(`asset "${edit.assetId}" is not in style "${edit.styleId}"`)
    }
    // One style: the plain `source` reads best. Several: the edit belongs to
    // one generation, so it goes under that style alone.
    const single = assetStyles(raw, asset).length === 1
    const byStyle = { ...((asset.sourceByStyle as Record<string, string> | undefined) ?? {}) }
    if (edit.action === "set-source") {
      if (single) {
        asset.source = edit.source
        delete byStyle[edit.styleId]
      } else {
        byStyle[edit.styleId] = edit.source
      }
    } else {
      delete byStyle[edit.styleId]
      if (single) delete asset.source
    }
    if (Object.keys(byStyle).length) asset.sourceByStyle = byStyle
    else delete asset.sourceByStyle
    return
  }
  if (edit.action === "patch-style") {
    const style = raw.styles && Object.hasOwn(raw.styles, edit.styleId) ? raw.styles[edit.styleId] : undefined
    if (!style) throw new ManifestEditError(`style "${edit.styleId}" is not declared by the manifest`)
    const { patch } = edit
    if (patch.candidates !== undefined) {
      const provider = styleProvider(raw, edit.styleId)
      const option = CANDIDATE_OPTION[provider]
      if (!option) {
        throw new ManifestEditError(
          provider === "pixellab"
            ? "PixelLab's candidate count follows the generator and size: map and pixflux return one image; a 1dir style returns 4–64 for its size"
            : `provider "${provider}" has no candidate-count option`,
        )
      }
      const options = { ...(style.providerOptions ?? {}) }
      options[provider] = { ...(options[provider] ?? {}), [option]: patch.candidates }
      style.providerOptions = options
    }
    // An empty value removes the style's own key: for a child that means
    // "inherit again", for a base style "the default", exactly what the
    // author would write by hand in either case.
    if (patch.promptPrefix !== undefined) setOrDelete(style, "promptPrefix", patch.promptPrefix || null)
    if (patch.promptSuffix !== undefined) setOrDelete(style, "promptSuffix", patch.promptSuffix || null)
    if (patch.palette !== undefined) {
      const colors = (patch.palette ?? []).map((color) => "#" + color.replace(/^#/, "").toLowerCase())
      setOrDelete(style, "palette", colors.length ? colors : null)
    }
    if (patch.enforcePalette !== undefined) setOrDelete(style, "enforcePalette", patch.enforcePalette || null)
    if (patch.view !== undefined) setOrDelete(style, "view", patch.view?.trim() || null)
    if (patch.noBackground !== undefined) setOrDelete(style, "noBackground", patch.noBackground)
    return
  }
  if (edit.action === "add-asset") {
    if (declaredAssets(raw).has(edit.assetId)) {
      throw new ManifestEditError(`asset "${edit.assetId}" already exists`)
    }
    const { styles, tags, ...rest } = edit.asset
    const asset: RawAsset = { ...rest }
    if (tags?.length) asset.tags = tags
    if (styles?.length) {
      for (const styleId of styles) {
        if (!raw.styles || !Object.hasOwn(raw.styles, styleId)) {
          throw new ManifestEditError(`unknown style "${styleId}"`)
        }
      }
      asset.styles = styles
    }
    if (edit.asset.revision && !declaredAssets(raw).has(edit.asset.revision.from)) {
      throw new ManifestEditError(`revision parent "${edit.asset.revision.from}" is not declared by the manifest`)
    }
    if (edit.asset.state && !declaredAssets(raw).has(edit.asset.state.of)) {
      throw new ManifestEditError(`state parent "${edit.asset.state.of}" is not declared by the manifest`)
    }
    if (edit.asset.animation && !declaredAssets(raw).has(edit.asset.animation.of)) {
      throw new ManifestEditError(`animation parent "${edit.asset.animation.of}" is not declared by the manifest`)
    }
    for (const [what, parent] of [
      ["portrait", edit.asset.portrait?.of],
      ["outfit", edit.asset.outfit?.of],
      ["equipment", edit.asset.equipment?.of],
      ["equipment item", edit.asset.equipment?.item],
      ["mirror", edit.asset.mirror],
    ] as const) {
      if (parent && !declaredAssets(raw).has(parent)) {
        throw new ManifestEditError(`${what} source "${parent}" is not declared by the manifest`)
      }
    }
    raw.assets[edit.assetId] = asset
    return
  }

  const asset = Object.hasOwn(raw.assets, edit.assetId) ? raw.assets[edit.assetId] : undefined
  if (!asset) throw undeclaredAsset(raw, edit.assetId)
  const { patch } = edit
  if (patch.prompt !== undefined) asset.prompt = patch.prompt
  if (patch.promptForStyle) {
    const { styleId, prompt } = patch.promptForStyle
    if (!raw.styles || !Object.hasOwn(raw.styles, styleId)) {
      throw new ManifestEditError(`unknown style "${styleId}"`)
    }
    const byStyle = { ...(asset.promptByStyle ?? {}) }
    if (prompt === null) delete byStyle[styleId]
    else byStyle[styleId] = prompt
    if (Object.keys(byStyle).length) asset.promptByStyle = byStyle
    else delete asset.promptByStyle
  }
  if ("category" in patch) setOrDelete(asset, "category", patch.category)
  if ("width" in patch) setOrDelete(asset, "width", patch.width)
  if ("height" in patch) setOrDelete(asset, "height", patch.height)
  if ("size" in patch) setOrDelete(asset, "size", patch.size)
  if (patch.tags !== undefined) {
    if (patch.tags.length) asset.tags = patch.tags
    else delete asset.tags
  }
  if (patch.loopDirections) {
    const animation = asset.animation as Record<string, unknown> | undefined
    if (!animation || !Array.isArray(animation.directions)) {
      throw new ManifestEditError(`asset "${edit.assetId}" is not a loop declared with animation.directions`)
    }
    asset.animation = { ...animation, directions: patch.loopDirections }
  }
}

/** Every file a resolved spec writes, with the asset that owns it. */
function writtenFiles(specs: ResolvedSpec[]): Array<[string, string]> {
  return specs.flatMap((spec) => {
    const key = `${spec.styleId}/${spec.assetId}`
    return [[key, spec.outFile] as [string, string], ...(spec.quality ? [[key, spec.quality.outFile] as [string, string]] : [])]
  })
}

function within(dir: string, file: string): boolean {
  const relative = path.relative(dir, file)
  return !relative.startsWith("..") && !path.isAbsolute(relative)
}

/**
 * An edit may not make the manifest write outside its own directory. A
 * manifest can already do so on purpose, with a style whose `outDir` is
 * `../game/assets`, so a destination under an output folder the manifest
 * declared before the edit is still allowed. The original is loaded only
 * when a candidate output is outside the project at all.
 */
async function refuseOutputsOutsideProject(absolute: string, specs: ResolvedSpec[]): Promise<void> {
  const root = path.dirname(absolute)
  const outside = writtenFiles(specs).filter(([, file]) => !within(root, file))
  if (!outside.length) return
  const allowed: string[] = []
  try {
    const before = await loadManifest(absolute)
    for (const style of Object.values(before.manifest.styles)) {
      allowed.push(path.resolve(before.root, style.outDir))
      if (style.quality) allowed.push(path.resolve(before.root, style.quality.outDir))
    }
  } catch {
    // A manifest that does not load today vouches for no folder outside the project.
  }
  const escaped = outside.find(([, file]) => !allowed.some((dir) => within(dir, file)))
  if (escaped) {
    throw new ManifestEditError(
      `${escaped[0]} would write ${escaped[1]}, outside the project at ${root} and every output folder it already declares`,
    )
  }
}

/**
 * The edited manifest, written beside the real one and resolved through the
 * real loader so relative style images, workflows, and sources resolve
 * exactly as they will after a rename. `use` sees the candidate path and its
 * resolved specs; the candidate is always removed afterwards.
 */
async function withCandidate<T>(
  manifestPath: string,
  edit: ManifestEdit,
  use: (candidate: { absolute: string; original: string; next: string; tmp: string; specs: ResolvedSpec[] }) => Promise<T>,
  unchanged: (absolute: string, original: string) => T,
): Promise<T> {
  const absolute = path.resolve(manifestPath)
  const original = await readFile(absolute, "utf8")
  if (sha256(original) !== edit.expectedSha256) throw new ManifestDriftError(absolute)

  let raw: RawManifest
  try {
    raw = JSON.parse(original) as RawManifest
  } catch (error) {
    throw new ManifestEditError(
      `manifest is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  applyEdit(raw, edit)
  const next = serializeLike(original, raw)
  if (next === original) return unchanged(absolute, original)

  const tmp = path.join(
    path.dirname(absolute),
    `.${path.basename(absolute)}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`,
  )
  try {
    await writeFile(tmp, next)
    let specs: ResolvedSpec[]
    try {
      specs = await resolveSpecs(await loadManifest(tmp))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new ManifestEditError(message.replace(tmp, absolute))
    }
    await refuseOutputsOutsideProject(absolute, specs)
    return await use({ absolute, original, next, tmp, specs })
  } finally {
    await rm(tmp, { force: true })
  }
}

/**
 * Apply one edit to the manifest on disk. The write is refused when the file
 * no longer matches what the page saw, and rolled back when the edited
 * manifest fails to load or resolve; an invalid manifest never lands.
 */
export async function applyManifestEdit(
  manifestPath: string,
  edit: ManifestEdit,
): Promise<ManifestEditResult> {
  return serializeEdits(path.resolve(manifestPath), () =>
    withCandidate<ManifestEditResult>(
      manifestPath,
      edit,
      async ({ absolute, original, next, tmp }) => {
        // Resolving the candidate can take a while; a write that landed in
        // the meantime (another process, or a hand edit) must not be lost.
        if (sha256(await readFile(absolute, "utf8")) !== sha256(original)) throw new ManifestDriftError(absolute)
        await rename(tmp, absolute)
        return { manifestPath: absolute, sha256: sha256(next), changed: true }
      },
      (absolute, original) => ({ manifestPath: absolute, sha256: sha256(original), changed: false }),
    ),
  )
}

/**
 * Edits of one manifest run one at a time in this process. Each checks
 * `expectedSha256`, then resolves the candidate, then renames it into place;
 * two overlapping edits would both pass the check and the second rename
 * would silently drop the first. Queued, the second sees the first's bytes
 * and is refused as drift.
 */
const editQueues = new Map<string, Promise<unknown>>()

function serializeEdits<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = editQueues.get(key) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(run)
  editQueues.set(key, next)
  const cleanup = () => {
    if (editQueues.get(key) === next) editQueues.delete(key)
  }
  void next.then(cleanup, cleanup)
  return next
}

/** What an edit would cost to generate, before it is saved. */
export interface ManifestEditPrice {
  /** Every asset the edit adds or changes, with the estimate plan would quote. */
  items: Array<{
    key: string
    styleId: string
    assetId: string
    change: "new" | "changed"
    /** Whose budget the cost comes out of. */
    provider: string
    cost: number
    costUnit: string
    candidates: number
    /** "live" when `cost` is the provider's own quote rather than the offline estimate. */
    quote?: "live"
    /** The offline estimate a live quote replaced. */
    estimate?: number
  }>
  /** Summed by unit: generations and dollars do not add. */
  totals: Record<string, number>
  /** Why a live quote was wanted but not had; the offline estimate stands for those items. */
  quoteError?: string
}

export interface PriceManifestEditOptions {
  /**
   * A live price for a spec, from the provider itself; null when it has no
   * quote for this kind of spec. A throw keeps the offline estimate and is
   * reported as `quoteError`.
   */
  quote?: (spec: ResolvedSpec) => Promise<number | null>
}

/**
 * Prices an edit without writing it: the same candidate manifest
 * `applyManifestEdit` would validate, resolved offline, compared with the
 * manifest as it stands. Anything new or whose identity changes is what a
 * `gen` after saving would spend on. The same drift check applies, so a
 * price is never quoted against a manifest the page no longer shows.
 */
export async function priceManifestEdit(
  manifestPath: string,
  edit: ManifestEdit,
  opts: PriceManifestEditOptions = {},
): Promise<ManifestEditPrice> {
  return withCandidate<ManifestEditPrice>(
    manifestPath,
    edit,
    async ({ absolute, specs }) => {
      const before = new Map((await resolveSpecs(await loadManifest(absolute))).map((spec) => [`${spec.styleId}/${spec.assetId}`, spec.specHash]))
      const priced = specs.filter((spec) => before.get(`${spec.styleId}/${spec.assetId}`) !== spec.specHash)
      // Quotes are asked for together; one that fails leaves its item on the
      // offline estimate, and the first reason is passed on.
      let quoteError: string | undefined
      const live = await Promise.all(priced.map(async (spec) => {
        if (!opts.quote) return null
        try {
          return await opts.quote(spec)
        } catch (error) {
          quoteError ??= error instanceof Error ? error.message : String(error)
          return null
        }
      }))
      const items: ManifestEditPrice["items"] = []
      const totals: Record<string, number> = {}
      priced.forEach((spec, index) => {
        const key = `${spec.styleId}/${spec.assetId}`
        const quoted = live[index]
        const cost = quoted ?? spec.cost
        items.push({
          key,
          styleId: spec.styleId,
          assetId: spec.assetId,
          change: before.has(key) ? "changed" : "new",
          provider: spec.provider,
          cost,
          costUnit: spec.costUnit,
          candidates: spec.candidates,
          ...(quoted !== null && quoted !== undefined ? { quote: "live" as const, estimate: spec.cost } : {}),
        })
        totals[spec.costUnit] = (totals[spec.costUnit] ?? 0) + cost
      })
      return quoteError ? { items, totals, quoteError } : { items, totals }
    },
    () => ({ items: [], totals: {} }),
  )
}
