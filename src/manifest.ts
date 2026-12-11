import { DEFAULT_TRIM } from "./paperdoll.ts"
import { isHeldItem } from "./attach.ts"
import { CANVAS_GROWING_SLOTS } from "./equipment-slots.ts"
import { SET_DERIVES } from "./pipeline/derive.ts"
import { readFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "node:path"
import type { ZodIssue } from "zod"
import { ProjectError, UsageError } from "./errors.ts"
import { parsePaletteFile } from "./palette.ts"
import {
  AssetSchema,
  ManifestInputSchema,
  ManifestSchema,
  StyleInputSchema,
  StyleSchema,
  candidateCount,
  countNumberedDescriptions,
  generationCost,
  isometricTileCost,
  parseTerrainDescriptions,
  terrainCost,
  terrainTileCount,
  tileVariationCount,
  tileFeatureOutputCount,
  tilesCost,
  CHARACTER_DIRECTIONS_4,
  CHARACTER_DIRECTIONS_8,
  MIRRORED_DIRECTION,
  type Asset,
  type AssetVfx,
  type CharacterDirection,
  type LayerOffset,
  type Generator,
  type Manifest,
  type MapScene,
  type ResolvedCharacter,
  type ResolvedMapScene,
  type ResolvedObjectPro,
  type ResolvedReferenceImage,
  type ResolvedRevisionMember,
  type ResolvedSpec,
  type ResolvedStyleImage,
  type ResolvedVfx,
  type Style,
  type StyleInput,
} from "./types.ts"
import { assignSpecHash, sha256, sha256File } from "./hash.ts"
import { imageMetadata, MediaType } from "./media.ts"
import { expandAssetFilter, expandLoopDirections } from "./loop-directions.ts"
import { expectedOutputPath, memberPath } from "./outputs.ts"
import { validateCostEstimate, type Provider } from "./provider.ts"
import { createProvider } from "./providers/registry.ts"
import { parseSkeletonSet, type SkeletonSet } from "./skeleton.ts"
import { pixelkilnVersion } from "./version.ts"
import { isVfxReference, readVfxRecipe, vfxArtistFrameSide, vfxRecipeSha256 } from "./pixellab-vfx.ts"

export interface LoadedManifest {
  manifest: Manifest
  /** Directory the manifest lives in. All relative paths resolve against it. */
  root: string
  path: string
  /**
   * `animation.directions` shorthands, by the id they were declared under,
   * and the asset ids each expanded into. Absent when the manifest has none.
   */
  loopFamilies?: Record<string, string[]>
  /**
   * Entries a lenient load set aside because they do not validate or resolve,
   * so one bad entry does not hide the rest. Absent when everything loaded.
   */
  invalid?: InvalidManifestEntry[]
}

/** A style or asset a lenient load could not use, and why. */
export interface InvalidManifestEntry {
  kind: "style" | "asset"
  id: string
  issues: string[]
}

export interface LoadManifestOptions {
  /**
   * Set invalid styles and assets aside, and everything that depends on them,
   * instead of rejecting the whole file. Problems in the manifest's own
   * top-level fields still throw. Read-only commands use this; anything that
   * spends should not.
   */
  lenient?: boolean
}

type Expansion = ReturnType<typeof expandLoopDirections>

export async function loadManifest(manifestPath: string, opts: LoadManifestOptions = {}): Promise<LoadedManifest> {
  const abs = path.resolve(manifestPath)
  if (!existsSync(abs)) throw new ProjectError(`No manifest at ${abs}`)
  // One loop declared for several directions becomes the explicit assets it
  // stands for before anything validates them; see src/loop-directions.ts.
  const expansion = expandLoopDirections(JSON.parse(await readFile(abs, "utf8")))
  if (expansion.issues.length) {
    throw new ProjectError(`Manifest at ${abs} is invalid:\n${expansion.issues.map((i) => `  ${i}`).join("\n")}`)
  }
  const paletteIssues = await readPaletteFiles(expansion.raw, path.dirname(abs))
  if (!opts.lenient) {
    if (paletteIssues.length) {
      throw new ProjectError(
        `Manifest at ${abs} is invalid:\n${paletteIssues.flatMap((entry) => entry.issues).map((i) => `  ${i}`).join("\n")}`,
      )
    }
    return loadExpanded(abs, expansion)
  }

  const invalid: InvalidManifestEntry[] = []
  for (const entry of paletteIssues) {
    if (dropEntry(expansion.raw, entry)) invalid.push(entry)
  }
  const raw = pruneInvalidEntries(expansion.raw, invalid)
  // Entries that validate alone can still fail together: a style whose parent
  // was dropped, an asset whose style or revision source was. Each round
  // drops whatever the error names and tries again.
  for (let round = 0; ; round++) {
    try {
      const loaded = await loadExpanded(abs, { ...expansion, raw })
      return invalid.length ? { ...loaded, invalid } : loaded
    } catch (error) {
      const culprits = round < 50 && error instanceof ProjectError ? culpritEntries(error.message) : []
      const fresh = culprits.filter((entry) => dropEntry(raw, entry))
      if (!fresh.length) throw error
      invalid.push(...fresh)
    }
  }
}

/**
 * Reads each style's `paletteFile` into its `palette`, in place, before
 * anything validates. Returns the styles whose file could not be used.
 */
async function readPaletteFiles(raw: unknown, manifestDir: string): Promise<InvalidManifestEntry[]> {
  const styles = entryRecord(raw, "style")
  if (!styles) return []
  const issues: InvalidManifestEntry[] = []
  for (const [id, value] of Object.entries(styles)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue
    const style = value as Record<string, unknown>
    const file = style.paletteFile
    if (file === undefined) continue
    const fail = (why: string) => issues.push({ kind: "style", id, issues: [`styles.${id}.paletteFile: ${why}`] })
    if (typeof file !== "string" || !file) {
      fail("expected a path to a .hex, .gpl, or .txt palette")
      continue
    }
    if (style.palette !== undefined) {
      fail("set palette or paletteFile, not both")
      continue
    }
    const abs = path.resolve(manifestDir, file)
    if (!existsSync(abs)) {
      fail(`no file at ${file}`)
      continue
    }
    try {
      style.palette = parsePaletteFile(await readFile(abs, "utf8"), file)
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error))
    }
  }
  return issues
}

function entryRecord(raw: unknown, kind: "style" | "asset"): Record<string, unknown> | null {
  const record = (raw as { styles?: unknown; assets?: unknown } | null)?.[kind === "style" ? "styles" : "assets"]
  return record && typeof record === "object" && !Array.isArray(record) ? (record as Record<string, unknown>) : null
}

function dropEntry(raw: unknown, entry: InvalidManifestEntry): boolean {
  const record = entryRecord(raw, entry.kind)
  if (!record || !(entry.id in record)) return false
  delete record[entry.id]
  return true
}

/** Validates each style and asset on its own and removes the ones that fail. */
function pruneInvalidEntries(raw: unknown, invalid: InvalidManifestEntry[]): unknown {
  for (const [kind, schema] of [["style", StyleInputSchema], ["asset", AssetSchema]] as const) {
    const record = entryRecord(raw, kind)
    if (!record) continue
    for (const [id, value] of Object.entries(record)) {
      const parsed = schema.safeParse(value)
      if (parsed.success) continue
      const prefix = `${kind === "style" ? "styles" : "assets"}.${id}`
      const lines = flattenManifestIssues(parsed.error.issues).lines.map((line) => {
        const [fieldPath, ...rest] = line.trim().split(": ")
        return `${prefix}${fieldPath === "(manifest)" || !fieldPath ? "" : `.${fieldPath}`}: ${rest.join(": ")}`
      })
      invalid.push({ kind, id, issues: lines.length ? lines : [`${prefix}: invalid`] })
      delete record[id]
    }
  }
  return raw
}

/** The styles and assets a manifest error message points at, one per line it names. */
function culpritEntries(message: string): InvalidManifestEntry[] {
  const found = new Map<string, InvalidManifestEntry>()
  for (const line of message.split("\n")) {
    const match = /^ {2}(assets|styles)\.([^.:\s]+)[.:]/.exec(line)
    if (!match) continue
    const kind = match[1] === "styles" ? "style" : "asset"
    const key = `${kind}:${match[2]}`
    const entry = found.get(key) ?? { kind, id: match[2]!, issues: [] }
    entry.issues.push(line.trim())
    found.set(key, entry)
  }
  return [...found.values()]
}

async function loadExpanded(abs: string, expansion: Expansion): Promise<LoadedManifest> {
  const input = ManifestInputSchema.safeParse(expansion.raw)
  if (!input.success) {
    const issues = formatManifestIssues(input.error.issues)
    throw new ProjectError(`Manifest at ${abs} is invalid:\n${issues}`)
  }
  let styles: Record<string, Style>
  try {
    styles = resolveStyleInheritance(input.data.styles)
  } catch (error) {
    throw new ProjectError(
      `Manifest at ${abs} is invalid:\n  ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const parsed = ManifestSchema.safeParse({ ...input.data, styles })
  if (!parsed.success) {
    const issues = formatManifestIssues(parsed.error.issues)
    throw new ProjectError(`Manifest at ${abs} is invalid:\n${issues}`)
  }
  const styleIds = new Set(Object.keys(parsed.data.styles))
  const unknownReferences: string[] = []
  for (const [assetId, asset] of Object.entries(parsed.data.assets)) {
    for (const styleId of asset.styles) {
      if (!styleIds.has(styleId)) unknownReferences.push(`assets.${assetId}.styles: unknown style "${styleId}"`)
    }
    for (const styleId of Object.keys(asset.promptByStyle)) {
      if (!styleIds.has(styleId)) {
        unknownReferences.push(`assets.${assetId}.promptByStyle: unknown style "${styleId}"`)
      }
    }
    for (const styleId of Object.keys(asset.sourceByStyle)) {
      if (!styleIds.has(styleId)) {
        unknownReferences.push(`assets.${assetId}.sourceByStyle: unknown style "${styleId}"`)
      }
    }
    if (asset.revision) {
      const parent = parsed.data.assets[asset.revision.from]
      if (!parent) {
        unknownReferences.push(
          `assets.${assetId}.revision.from: unknown asset "${asset.revision.from}"`,
        )
      } else if (asset.revision.from === assetId) {
        unknownReferences.push(`assets.${assetId}.revision.from: an asset cannot revise itself`)
      }
      const fromStyle = asset.revision.fromStyle
      if (fromStyle) {
        if (!styleIds.has(fromStyle)) {
          unknownReferences.push(`assets.${assetId}.revision.fromStyle: unknown style "${fromStyle}"`)
        } else if (parent && !assetInStyle(parent, fromStyle, parsed.data.styles[fromStyle])) {
          unknownReferences.push(
            `assets.${assetId}.revision.fromStyle: "${asset.revision.from}" is not in style "${fromStyle}"`,
          )
        }
      }
    }
    // A state's parent is a base or another state; an animation's parent is
    // a base or a state. Nothing hangs off an animation.
    for (const shape of ["state", "animation"] as const) {
      const of = asset[shape]?.of
      if (!of) continue
      const parent = parsed.data.assets[of]
      if (!parent) {
        unknownReferences.push(`assets.${assetId}.${shape}.of: unknown asset "${of}"`)
      } else if (of === assetId) {
        unknownReferences.push(`assets.${assetId}.${shape}.of: an asset cannot be a ${shape} of itself`)
      } else if (parent.animation) {
        unknownReferences.push(`assets.${assetId}.${shape}.of: "${of}" is an animation and cannot be a parent`)
      }
    }
  }
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const visitParents = (assetId: string, chain: string[]) => {
    if (visited.has(assetId)) return
    if (visiting.has(assetId)) {
      const start = chain.indexOf(assetId)
      const shape = parsed.data.assets[assetId]?.revision ? "revision" : parsed.data.assets[assetId]?.state ? "state" : "animation"
      const field = shape === "revision" ? "revision.from" : `${shape}.of`
      unknownReferences.push(
        `assets.${assetId}.${field}: ${shape} cycle ${[...chain.slice(start), assetId].join(" -> ")}`,
      )
      return
    }
    visiting.add(assetId)
    const parent = parentAssetId(parsed.data.assets[assetId])
    if (parent && parent !== assetId && parsed.data.assets[parent]) {
      visitParents(parent, [...chain, assetId])
    }
    visiting.delete(assetId)
    visited.add(assetId)
  }
  for (const assetId of Object.keys(parsed.data.assets)) visitParents(assetId, [])
  // A connected terrain set waits for the set it shares a terrain with, so
  // two sets that each wait on the other could never generate.
  const connectVisiting: string[] = []
  const connectVisited = new Set<string>()
  const visitConnections = (assetId: string) => {
    if (connectVisited.has(assetId)) return
    const cycleStart = connectVisiting.indexOf(assetId)
    if (cycleStart >= 0) {
      unknownReferences.push(
        `assets.${assetId}.connect: connection cycle ${[...connectVisiting.slice(cycleStart), assetId].join(" -> ")}`,
      )
      return
    }
    connectVisiting.push(assetId)
    for (const [side, link] of Object.entries(parsed.data.assets[assetId]?.connect ?? {})) {
      if (!link) continue
      if (!parsed.data.assets[link.of]) {
        unknownReferences.push(`assets.${assetId}.connect.${side}.of: unknown asset "${link.of}"`)
      } else if (link.of === assetId) {
        unknownReferences.push(`assets.${assetId}.connect.${side}.of: a set cannot connect to itself`)
      } else {
        visitConnections(link.of)
      }
    }
    connectVisiting.pop()
    connectVisited.add(assetId)
  }
  for (const assetId of Object.keys(parsed.data.assets)) visitConnections(assetId)
  for (const [setId, set] of Object.entries(parsed.data.parallax ?? {})) {
    const names = new Set<string>()
    if (typeof set.palette === "string") {
      const style = parsed.data.styles[set.palette]
      if (!style) unknownReferences.push(`parallax.${setId}.palette: unknown style "${set.palette}"`)
      else if (style.palette.length < 2) unknownReferences.push(`parallax.${setId}.palette: style "${set.palette}" has no palette`)
    }
    for (const [time, spec] of Object.entries(set.times ?? {})) {
      if (typeof spec.palette !== "string") continue
      const style = parsed.data.styles[spec.palette]
      if (!style) unknownReferences.push(`parallax.${setId}.times.${time}.palette: unknown style "${spec.palette}"`)
      else if (style.palette.length < 2) unknownReferences.push(`parallax.${setId}.times.${time}.palette: style "${spec.palette}" has no palette`)
    }
    set.layers.forEach((layer, index) => {
      const at = `parallax.${setId}.layers.${index}`
      const checkAsset = (where: string, ref: { asset?: string; style?: string }) => {
        if (ref.asset === undefined) return
        const asset = parsed.data.assets[ref.asset]
        if (!asset) unknownReferences.push(`${where}.asset: unknown asset "${ref.asset}"`)
        else if (ref.style !== undefined && !asset.styles.includes(ref.style)) {
          unknownReferences.push(`${where}.style: asset "${ref.asset}" is not generated under style "${ref.style}"`)
        } else if (ref.style === undefined && asset.styles.length > 1) {
          unknownReferences.push(`${where}.style: asset "${ref.asset}" has ${asset.styles.length} styles; name one`)
        }
      }
      checkAsset(at, layer)
      layer.run?.forEach((sprite, n) => checkAsset(`${at}.run.${n}`, sprite))
      if (layer.name !== undefined) {
        if (names.has(layer.name)) unknownReferences.push(`${at}.name: "${layer.name}" is used twice`)
        names.add(layer.name)
      }
    })
  }
  if (unknownReferences.length) {
    throw new ProjectError(`Manifest at ${abs} is invalid:\n${unknownReferences.map((i) => `  ${i}`).join("\n")}`)
  }
  const loopFamilies = Object.keys(expansion.families).length ? { loopFamilies: expansion.families } : {}
  return { manifest: parsed.data, root: path.dirname(abs), path: abs, ...loopFamilies }
}

/**
 * Whether a style renders an asset. An asset that names its styles is in
 * exactly those. One that names none joins every style of its own kind: a
 * `vfx` style takes the assets that declare an effect, every other style the
 * assets that do not, so a plain prompt never lands in an effects style and
 * an effect never lands in an image style.
 */
export function assetInStyle(
  asset: Pick<Asset, "styles" | "vfx">,
  styleId: string,
  style: Pick<Style, "generator"> | undefined,
): boolean {
  if (asset.styles.length) return asset.styles.includes(styleId)
  return (style?.generator === "vfx") === Boolean(asset.vfx)
}

/** The asset this one is generated from, whichever shape declares it. */
export function parentAssetId(asset: Asset | undefined): string | undefined {
  return asset?.revision?.from ?? asset?.state?.of ?? asset?.animation?.of ?? asset?.portrait?.of ?? asset?.outfit?.of ?? asset?.equipment?.of
}

/**
 * Every asset this one waits for: its parent, the sets a terrain set connects
 * to, and the loop whose motion it shares. Under `--only` these are resolved
 * read-only, never selected.
 */
function dependencyAssetIds(asset: Asset | undefined, styleAnchors: string[] = []): string[] {
  const parent = parentAssetId(asset)
  return [
    ...(parent ? [parent] : []),
    ...[
      asset?.connect?.lower?.of,
      asset?.connect?.upper?.of,
      asset?.animation?.motionFrom,
      asset?.mirror,
      asset?.derive?.from,
      asset?.equipment?.item,
      ...[asset?.layer?.of ?? []].flat(),
      typeof asset?.layer?.anchor === "string" ? asset.layer.anchor : asset?.layer?.anchor?.layer,
      asset?.styleCharacter,
      ...(asset?.styleCharacter ? [] : styleAnchors),
    ].filter((id): id is string => Boolean(id)),
  ]
}

/** How many schema errors a message lists before it folds the rest. */
const MAX_LISTED_MANIFEST_ISSUES = 20

function flattenManifestIssues(issues: ZodIssue[]): { lines: string[]; unknownShape: boolean } {
  let unknownShape = false
  const visit = (list: ZodIssue[]): string[] =>
    list.flatMap((issue): string[] => {
      if (issue.code === "invalid_union") return visit(issue.unionErrors.flatMap((error) => error.issues))
      // Keys, enum values, and union branches the running version does not
      // know are what a manifest written by a newer pixelkiln looks like.
      if (issue.code === "unrecognized_keys" || issue.code === "invalid_enum_value") unknownShape = true
      return [`  ${issue.path.join(".") || "(manifest)"}: ${issue.message}`]
    })
  // A union is checked branch by branch, so the same failure arrives once per
  // branch. Show each distinct line once.
  return { lines: [...new Set(visit(issues))], unknownShape }
}

function formatManifestIssues(issues: ZodIssue[]): string {
  const { lines, unknownShape } = flattenManifestIssues(issues)
  const entries = [...new Set(
    lines.flatMap((line) => {
      const match = /^ {2}((?:assets|styles)\.[^.:\s]+)/.exec(line)
      return match ? [match[1]!] : []
    }),
  )]
  const out: string[] = []
  const version = pixelkilnVersion()
  if (unknownShape) {
    out.push(
      `  This manifest uses fields or values pixelkiln ${version ?? "(this version)"} does not know. ` +
        `If it was written by a newer release, run \`npx pixelkiln@latest\` or update the install before editing it.`,
    )
  }
  if (entries.length) {
    out.push(`  ${entries.length} invalid entr${entries.length === 1 ? "y" : "ies"}: ${entries.slice(0, 10).join(", ")}${entries.length > 10 ? ", …" : ""}`)
  }
  out.push(...lines.slice(0, MAX_LISTED_MANIFEST_ISSUES))
  if (lines.length > MAX_LISTED_MANIFEST_ISSUES) {
    out.push(`  … and ${lines.length - MAX_LISTED_MANIFEST_ISSUES} more`)
  }
  return out.join("\n")
}

/** Resolve child styles without carrying the inheritance marker into runtime state. */
function resolveStyleInheritance(styles: Record<string, StyleInput>): Record<string, Style> {
  const resolved = new Map<string, Style>()

  const visit = (styleId: string, chain: string[]): Style => {
    const cached = resolved.get(styleId)
    if (cached) return cached
    const cycleStart = chain.indexOf(styleId)
    if (cycleStart >= 0) {
      throw new Error(
        `styles.${styleId}.extends: inheritance cycle ` +
          `${[...chain.slice(cycleStart), styleId].join(" -> ")}`,
      )
    }
    const style = styles[styleId]
    if (!style) throw new Error(`styles.${styleId}: unknown style`)
    if (!("extends" in style)) {
      resolved.set(styleId, style)
      return style
    }

    const parentId = style.extends
    if (!Object.hasOwn(styles, parentId)) {
      throw new Error(`styles.${styleId}.extends: unknown style "${parentId}"`)
    }
    const parent = visit(parentId, [...chain, styleId])
    const { extends: _parent, ...child } = style
    const merged = {
      ...parent,
      ...child,
      quality:
        child.quality == null
          ? parent.quality
          : { ...(parent.quality ?? {}), ...child.quality },
      providerOptions: mergeProviderOptions(parent.providerOptions, child.providerOptions),
    }
    const parsed = StyleSchema.safeParse(merged)
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((issue) => `styles.${styleId}.${issue.path.join(".")}: ${issue.message}`)
        .join("; ")
      throw new Error(issues)
    }
    resolved.set(styleId, parsed.data)
    return parsed.data
  }

  return Object.fromEntries(Object.keys(styles).map((styleId) => [styleId, visit(styleId, [])]))
}

function mergeProviderOptions(
  parent: Record<string, Record<string, unknown>>,
  child: Record<string, Record<string, unknown>> | undefined,
): Record<string, Record<string, unknown>> {
  if (!child) return parent
  const merged = { ...parent }
  for (const [provider, options] of Object.entries(child)) {
    merged[provider] = { ...(parent[provider] ?? {}), ...options }
  }
  return merged
}

/**
 * Expands the manifest into one concrete spec per (style, asset) pair. This is
 * where a style becomes a namespace: adding a style re-derives the entire asset
 * set under a separate output root and separate lock keys, which is what makes
 * a whole-collection restyle a one-flag operation.
 */
export async function resolveSpecs(
  loaded: LoadedManifest,
  filter?: {
    styles?: string[]
    assets?: string[]
    /**
     * Called instead of throwing when one asset cannot be resolved (a size the
     * provider rejects, a bad reference). The asset is left out. Without it,
     * the first failure rejects the whole resolution.
     */
    onInvalid?: (entry: InvalidManifestEntry) => void
    /** Optional provider makes offline plan cost/candidate estimates adapter-owned. */
    provider?: Pick<
      Provider,
      | "supports"
      | "supportsRevision"
      | "supportsMapScene"
      | "estimate"
      | "validate"
      | "resolveOptions"
      | "resolveInputs"
      | "id"
    >
  },
): Promise<ResolvedSpec[]> {
  const { manifest, root } = loaded
  // The explicit provider remains a whole-resolution override for existing
  // library callers and diagnostics. Normal manifest resolution constructs
  // one offline adapter per effective style provider.
  const providerOverride = filter?.provider
  const providers = new Map<string, Pick<
    Provider,
    | "supports"
    | "supportsRevision"
    | "supportsMapScene"
    | "estimate"
    | "validate"
    | "resolveOptions"
    | "resolveInputs"
    | "id"
  >>()
  const providerFor = (id: string) => {
    if (providerOverride) return providerOverride
    let provider = providers.get(id)
    if (!provider) {
      provider = createProvider(id, "offline")
      providers.set(id, provider)
    }
    return provider
  }
  const specs: ResolvedSpec[] = []

  const requestedStyleIds = Object.keys(manifest.styles).filter(
    (id) => !filter?.styles?.length || filter.styles.includes(id),
  )
  for (const unknownStyle of filter?.styles ?? []) {
    if (!manifest.styles[unknownStyle]) {
      throw new UsageError(
        `Unknown style "${unknownStyle}". Defined: ${Object.keys(manifest.styles).join(", ") || "(none)"}`,
      )
    }
  }
  // A loop shorthand's id selects the whole family it expanded into.
  const assetFilter = expandAssetFilter(filter?.assets ?? [], loaded.loopFamilies)
  for (const unknownAsset of assetFilter) {
    if (!manifest.assets[unknownAsset]) {
      throw new UsageError(`Unknown asset "${unknownAsset}".`)
    }
  }

  const requestedAssetIds = new Set(assetFilter.length
    ? assetFilter
    : Object.keys(manifest.assets))
  const resolutionAssetIds = new Set(requestedAssetIds)
  // A style-wide anchor is only read by character bases of that style; naming
  // it for every asset only widens what is resolved, never what is emitted.
  const styleAnchors = Object.values(manifest.styles).map((style) => style.styleCharacter).filter((id): id is string => Boolean(id))
  const pending = [...requestedAssetIds]
  while (pending.length) {
    for (const dependency of dependencyAssetIds(manifest.assets[pending.pop()!], styleAnchors)) {
      if (resolutionAssetIds.has(dependency) || !manifest.assets[dependency]) continue
      resolutionAssetIds.add(dependency)
      pending.push(dependency)
    }
  }

  // A revision may start from another style's output (`revision.fromStyle`),
  // so a style is resolved after every style it revises from. Such a parent
  // style is resolved even when the run is filtered away from it, but its
  // specs are not part of the result. Styles may depend on one another but
  // not in a cycle.
  const styleDependencies = new Map<string, Set<string>>()
  for (const styleId of Object.keys(manifest.styles)) {
    const needed = new Set<string>()
    for (const assetId of resolutionAssetIds) {
      const asset = manifest.assets[assetId]
      if (!asset || !assetInStyle(asset, styleId, manifest.styles[styleId])) continue
      const fromStyle = asset.revision?.fromStyle
      if (fromStyle && fromStyle !== styleId) needed.add(fromStyle)
    }
    styleDependencies.set(styleId, needed)
  }
  const styleIds: string[] = []
  const emitStyles = new Set(requestedStyleIds)
  {
    const placed = new Set<string>()
    const visiting: string[] = []
    const place = (styleId: string) => {
      if (placed.has(styleId)) return
      const cycleStart = visiting.indexOf(styleId)
      if (cycleStart >= 0) {
        throw new Error(
          `Styles revise each other in a cycle: ${[...visiting.slice(cycleStart), styleId].join(" -> ")}. ` +
            "revision.fromStyle must form a chain, not a loop.",
        )
      }
      visiting.push(styleId)
      for (const dependency of styleDependencies.get(styleId) ?? []) place(dependency)
      visiting.pop()
      placed.add(styleId)
      styleIds.push(styleId)
    }
    for (const styleId of requestedStyleIds) place(styleId)
  }
  const styleFinalizers = new Map<string, (assetId: string) => Promise<ResolvedSpec>>()

  // Style images are hashed, not just named: editing a reference image must
  // invalidate every spec that depends on it.
  const styleImageCache = new Map<
    string,
    { base64: string; hash: string; width: number; height: number; format: "png" | "jpeg" }
  >()
  async function loadStyleImage(rel: string, what = "Style image") {
    const abs = path.resolve(root, rel)
    let hit = styleImageCache.get(abs)
    if (!hit) {
      if (!existsSync(abs)) throw new Error(`${what} not found: ${abs}`)
      const buf = await readFile(abs)
      const metadata = imageMetadata(buf)
      if (!metadata) throw new Error(`${what} is not a readable PNG or JPEG: ${abs}`)
      if (metadata.width < 1 || metadata.height < 1) {
        throw new Error(`${what} has invalid dimensions: ${abs}`)
      }
      hit = { base64: buf.toString("base64"), hash: sha256(buf), ...metadata }
      styleImageCache.set(abs, hit)
    }
    return hit
  }

  for (const styleId of styleIds) {
    const style = manifest.styles[styleId]!
    const activeProvider = providerFor(style.provider ?? manifest.provider)
    const rawProviderOptions = style.providerOptions[activeProvider.id] ?? {}
    const optionResolution = activeProvider.resolveOptions
      ? await activeProvider.resolveOptions(rawProviderOptions, { root, styleId })
      : { options: rawProviderOptions }
    const providerOptions = optionResolution.options
    const providerOptionIdentity = optionResolution.identity ?? providerOptions
    const styleImageHashes: string[] = []
    const styleImageDimensions: { width: number; height: number }[] = []
    for (const img of style.styleImages) {
      const loadedImage = await loadStyleImage(img.path)
      styleImageHashes.push(loadedImage.hash)
      styleImageDimensions.push(loadedImage)
    }

    const resolvedImages = style.styleImages.map((image) => {
      const hit = styleImageCache.get(path.resolve(root, image.path))!
      return { base64: hit.base64, width: hit.width, height: hit.height, format: hit.format }
    })
    const styleSpecs = new Map<string, ResolvedSpec>()
    const providerInputIdentities = new Map<string, unknown>()

    for (const [assetId, asset] of Object.entries(manifest.assets)) {
      if (!resolutionAssetIds.has(assetId)) continue
      if (!assetInStyle(asset, styleId, style)) continue

      const generator = style.generator
      if (!activeProvider.supports(generator)) {
        throw new Error(`Provider "${activeProvider.id}" does not support generator "${generator}"`)
      }
      if (Object.keys(asset.providerInputs).length && !activeProvider.resolveInputs) {
        throw new Error(
          `Provider "${activeProvider.id}" does not support asset providerInputs ` +
            `(${styleId}/${assetId})`,
        )
      }
      const inputResolution = activeProvider.resolveInputs
        ? await activeProvider.resolveInputs(asset.providerInputs, {
            root,
            styleId,
            assetId,
            generator,
            providerOptions,
          })
        : { inputs: {} }
      const providerInputs = inputResolution.inputs
      const providerInputIdentity = inputResolution.identity ?? providerInputs
      providerInputIdentities.set(assetId, providerInputIdentity)
      if (asset.vfx && generator !== "vfx") {
        throw new Error(`assets.${assetId}: vfx needs a vfx style; "${styleId}" generates ${generator}`)
      }
      if (generator === "vfx" && !asset.vfx && !asset.mirror && !asset.revision) {
        throw new Error(
          `assets.${assetId}: style "${styleId}" renders effects; give the asset a vfx block, or make it a mirror or revision of one`,
        )
      }
      const vfx = generator === "vfx" && asset.vfx
        ? await resolveVfxShape(root, assetId, asset.vfx, `pixelkiln:${styleId}/${assetId}`)
        : undefined
      let width: number
      let height: number
      let size: number

      if (generator === "1dir") {
        // Square only. When style images are in play the API derives the size
        // from the largest reference, so the manifest's `size` is advisory.
        size = styleImageDimensions.length
          ? Math.max(...styleImageDimensions.flatMap((img) => [img.width, img.height]))
          : (asset.size ?? style.size ?? 64)
        width = size
        height = size
      } else if (generator === "tiles") {
        // Style mode copies the reference geometry; otherwise the endpoint
        // uses tileSize. Asset-level map dimensions do not apply to tiles.
        width = styleImageDimensions.length
          ? Math.max(...styleImageDimensions.map((img) => img.width))
          : (style.tileSize ?? 32)
        height = styleImageDimensions.length
          ? Math.max(...styleImageDimensions.map((img) => img.height))
          : (style.tileSize ?? 32)
        size = Math.max(width, height)
      } else if (generator === "character") {
        // Characters are square. A state may ask for a larger canvas; a
        // portrait's size is PixelLab's own fixed result size, unrelated to
        // the style's.
        size = asset.portrait
          ? asset.portrait.size
          : asset.state?.canvas
            ? Math.max(asset.state.canvas.width, asset.state.canvas.height)
            : (asset.size ?? style.size ?? 64)
        width = asset.portrait?.size ?? asset.state?.canvas?.width ?? size
        height = asset.portrait?.size ?? asset.state?.canvas?.height ?? size
      } else if (generator === "terrain") {
        // Tiles are always square; asset-level map dimensions do not apply.
        size = style.terrainTileSize ?? 16
        width = size
        height = size
      } else if (generator === "isometricTile") {
        // Square generation canvas (`image_size`), independent of
        // `isometricTileSize` (the API's own tile grid, 16 or 32).
        size = asset.size ?? style.size ?? 32
        width = size
        height = size
      } else if (generator === "objectPro") {
        // Objects are square like characters; a state has no canvas override
        // of its own (the API always inherits the parent's exact size).
        size = asset.size ?? style.size ?? 64
        width = size
        height = size
      } else if (generator === "vfx") {
        // Nominal until rendered: a recipe's own canvas when there is one.
        // The export records the real size.
        const canvas = vfx?.recipe?.recipe.canvas as { w?: unknown; h?: unknown } | undefined
        width = typeof canvas?.w === "number" ? canvas.w : (asset.width ?? style.size ?? 64)
        height = typeof canvas?.h === "number" ? canvas.h : (asset.height ?? style.size ?? 64)
        size = Math.max(width, height)
      } else if (generator === "uiAsset" || generator === "uiElement") {
        // Non-square capable, like imagePro, but 64 (the shared default
        // below) is under uiAsset's own 192px floor — default to 256
        // instead, matching both /create-ui-asset's and /generate-ui-v2's
        // own default.
        width = asset.width ?? style.size ?? 256
        height = asset.height ?? style.size ?? 256
        size = Math.max(width, height)
      } else {
        width = asset.width ?? style.size ?? 64
        height = asset.height ?? style.size ?? 64
        size = Math.max(width, height)
      }

      if ((asset.state || asset.animation) && generator !== "character" && generator !== "objectPro") {
        throw new Error(
          `assets.${assetId}: ${asset.state ? "state" : "animation"} needs a character or objectPro style; ` +
            `"${styleId}" generates ${generator}`,
        )
      }
      if ((asset.portrait || asset.outfit) && generator !== "character") {
        throw new Error(
          `assets.${assetId}: ${asset.portrait ? "portrait" : "outfit"} needs a character style; "${styleId}" generates ${generator}`,
        )
      }
      if (asset.portrait?.seed !== undefined) {
        throw new Error(
          `assets.${assetId}.portrait.seed: PixelLab ignores the character and draws a generic face ` +
            "when a portrait is sent a seed (measured November 2026), so pixelkiln never sends one; remove it",
        )
      }
      if (asset.layer && generator !== "character") {
        throw new Error(`assets.${assetId}: layer needs a character style; "${styleId}" generates ${generator}`)
      }
      if ((asset.equipment || asset.state?.paperdoll) && generator !== "character") {
        throw new Error(
          `assets.${assetId}: ${asset.equipment ? "equipment" : "a paperdoll base"} needs a character style; "${styleId}" generates ${generator}`,
        )
      }
      if (asset.state?.paperdoll && (asset.promptByStyle[styleId] ?? asset.prompt ?? "").trim()) {
        throw new Error(
          `assets.${assetId}: a paperdoll base takes no prompt; PixelLab draws the parent bare by itself. Remove the prompt`,
        )
      }
      if (asset.connect && generator !== "terrain") {
        throw new Error(`assets.${assetId}: connect needs a terrain style; "${styleId}" generates ${generator}`)
      }
      if ((asset.pieces || asset.elements) && generator !== "uiAsset") {
        throw new Error(
          `assets.${assetId}: ${asset.pieces ? "pieces" : "elements"} needs a uiAsset style; ` +
            `"${styleId}" generates ${generator}`,
        )
      }
      const characterKind = asset.animation ? "animation" : asset.state ? "state" : asset.portrait ? "portrait" : asset.equipment ? "equipment" : "base"

      // A per-style override replaces the subject wording, not the style
      // wrapping; prefix and suffix still apply. A state's edit and an
      // animation's action describe a change to a character that already
      // carries the look, so they go to the provider as written.
      const subject = asset.promptByStyle[styleId] ?? asset.prompt ?? ""
      let terrainLowerDescription: string | undefined
      let terrainUpperDescription: string | undefined
      let terrainTransitionDescription: string | undefined
      let prompt: string
      if (generator === "terrain" && style.terrainOrientation === "sidescroller") {
        // A platform set has one terrain and the layer on top of it; the
        // other side of every edge is empty air, which takes no description.
        const parsed = parseTerrainDescriptions(subject)
        if (!parsed || parsed.transition) {
          throw new Error(
            `assets.${assetId}: a sidescroller terrain needs exactly "1). <platform body> 2). <top layer>" ` +
              "in its prompt (e.g. 1). stone brick texture 2). green grass texture)",
          )
        }
        const wrap = (text: string) =>
          [style.promptPrefix, text, style.promptSuffix].map((p) => p.trim()).filter(Boolean).join(", ")
        terrainLowerDescription = wrap(parsed.lower)
        terrainTransitionDescription = wrap(parsed.upper)
        prompt = subject.trim()
      } else if (generator === "terrain") {
        const parsed = parseTerrainDescriptions(subject)
        if (!parsed) {
          throw new Error(
            `assets.${assetId}: terrain needs "1). <lower terrain> 2). <upper terrain>" in its ` +
              `prompt, optionally followed by "3). <transition>"`,
          )
        }
        const wrap = (text: string) =>
          [style.promptPrefix, text, style.promptSuffix].map((p) => p.trim()).filter(Boolean).join(", ")
        terrainLowerDescription = wrap(parsed.lower)
        terrainUpperDescription = wrap(parsed.upper)
        terrainTransitionDescription = parsed.transition ? wrap(parsed.transition) : undefined
        prompt = subject.trim()
      } else if (((generator === "character" || generator === "objectPro") && characterKind !== "base") || vfx) {
        // An effect's prompt is a label only; nothing sends it.
        prompt = subject.trim()
      } else {
        prompt = [style.promptPrefix, subject, style.promptSuffix]
          .map((p) => p.trim())
          .filter(Boolean)
          .join(", ")
      }

      const relFile = asset.file ?? path.join(asset.category ?? "", `${assetId}.png`)
      const outFile = path.resolve(root, style.outDir, relFile)
      const qualityOutFile = style.quality
        ? path.resolve(root, style.quality.outDir, pngPath(relFile))
        : undefined

      // One `tiles` call draws a whole set, so its price and its candidate
      // count both come off the set rather than off a single sprite.
      const tileSize = generator === "tiles" ? size : (style.tileSize ?? 32)
      const tileVariations =
        tileFeatureOutputCount(generator === "tiles" ? style.tileFeature : undefined) ??
        tileVariationCount(countNumberedDescriptions(prompt))
      // A `/create-tileset` call is always a connectable set too: 16 tiles,
      // or 25 in the tall layout.
      const terrainTiles = generator === "terrain" ? terrainTileCount(style.terrainTransitionSize, style.terrainMode, style.terrainOrientation) : 0

      const base = {
        styleId,
        assetId,
        provider: activeProvider.id,
        providerOptions,
        providerInputs,
        generator,
        prompt,
        width,
        height,
        size,
        view: style.view ?? (generator === "1dir" ? "top-down" : generator === "character" ? "low top-down" : "high top-down"),
        ...(style.view !== undefined ? { styleView: style.view } : {}),
        ...(generator === "pixflux" && style.textGuidanceScale !== undefined ? { textGuidanceScale: style.textGuidanceScale } : {}),
        ...(generator === "pixflux" && style.isometric ? { isometric: true as const } : {}),
        ...(generator === "pixflux" && style.backgroundRemoval ? { backgroundRemoval: style.backgroundRemoval } : {}),
        styleImagePaths: style.styleImages.map((s) => s.path),
        outline: style.outline,
        shading: style.shading,
        detail: style.detail,
        seed: style.seed,
        uiPieces: generator === "uiAsset" ? asset.pieces : undefined,
        uiElements: generator === "uiAsset" ? asset.elements : undefined,
        uiColorPalette: generator === "uiAsset" || generator === "uiElement" ? style.uiColorPalette : undefined,
        ...(generator === "imageProFlash" && style.styleTraits ? { styleTraits: style.styleTraits } : {}),
        palette: style.palette,
        ...(style.paletteName ? { paletteName: style.paletteName } : {}),
        ...(style.maxColors != null ? { maxColors: style.maxColors } : {}),
        enforcePalette: style.enforcePalette,
        noBackground: style.noBackground,
        tileSize: generator === "tiles" ? tileSize : undefined,
        tileHeight: generator === "tiles" ? style.tileHeight : undefined,
        // `/create-tileset` places tiles on a rectangular vertex grid (its own
        // docs: "a map of W×H cells has (W+1)×(H+1) vertices"), the same
        // square Wang-tiling math as `square_topdown` tiles-pro, regardless of
        // `terrainView`'s camera-angle setting. `tileType` otherwise defaults
        // to undefined and falls through to the exporter's own "isometric"
        // fallback, which is `tiles`' own real API default, not terrain's —
        // this is set explicitly so that fallback is never reached for terrain.
        tileType: generator === "tiles" ? style.tileType : generator === "terrain" ? "square_topdown" : undefined,
        tileView: generator === "tiles" ? style.tileView : undefined,
        tileViewAngle: generator === "tiles" ? style.tileViewAngle : undefined,
        tileDepthRatio: generator === "tiles" ? style.tileDepthRatio : undefined,
        tileFlatTopPx: generator === "tiles" ? style.tileFlatTopPx : undefined,
        obliqueLean: generator === "tiles" ? style.obliqueLean : undefined,
        tileFeature: generator === "tiles" ? style.tileFeature : undefined,
        buildingWallTiles: generator === "tiles" ? style.buildingWallTiles : undefined,
        buildingLayout: generator === "tiles" ? style.buildingLayout : undefined,
        buildingWallDescription: generator === "tiles" ? style.buildingWallDescription : undefined,
        buildingFloorDescription: generator === "tiles" ? style.buildingFloorDescription : undefined,
        buildingFloor2Description: generator === "tiles" ? style.buildingFloor2Description : undefined,
        buildingWallAngle: generator === "tiles" ? style.buildingWallAngle : undefined,
        buildingRoofProfile: generator === "tiles" ? style.buildingRoofProfile : undefined,
        tileElevation: generator === "tiles" ? style.tileElevation : undefined,
        tileStepSlope: generator === "tiles" ? style.tileStepSlope : undefined,
        tileBoundaryAmplitude: generator === "tiles" ? style.tileBoundaryAmplitude : undefined,
        tileBoundarySeed: generator === "tiles" ? style.tileBoundarySeed : undefined,
        outlineMode: generator === "tiles" ? style.outlineMode : undefined,
        terrainLowerDescription: generator === "terrain" ? terrainLowerDescription : undefined,
        terrainUpperDescription: generator === "terrain" ? terrainUpperDescription : undefined,
        terrainTransitionDescription: generator === "terrain" ? terrainTransitionDescription : undefined,
        terrainTileSize: generator === "terrain" ? size : undefined,
        terrainMode: generator === "terrain" ? style.terrainMode : undefined,
        terrainShapeStyle: generator === "terrain" ? style.terrainShapeStyle : undefined,
        terrainSpreadX: generator === "terrain" ? style.terrainSpreadX : undefined,
        terrainSlopeSize: generator === "terrain" ? style.terrainSlopeSize : undefined,
        terrainRaggedness: generator === "terrain" ? style.terrainRaggedness : undefined,
        terrainRoundness: generator === "terrain" ? style.terrainRoundness : undefined,
        terrainBoundaryAmplitude: generator === "terrain" ? style.terrainBoundaryAmplitude : undefined,
        terrainBoundarySeed: generator === "terrain" ? style.terrainBoundarySeed : undefined,
        terrainStepSlope: generator === "terrain" ? style.terrainStepSlope : undefined,
        terrainConnectDiagonals: generator === "terrain" ? style.terrainConnectDiagonals : undefined,
        terrainShapeSeed: generator === "terrain" ? style.terrainShapeSeed : undefined,
        terrainSideWallThickness: generator === "terrain" ? style.terrainSideWallThickness : undefined,
        terrainSideWallPlacement: generator === "terrain" ? style.terrainSideWallPlacement : undefined,
        terrainEnhance: generator === "terrain" ? style.terrainEnhance : undefined,
        terrainPlatformThickness: generator === "terrain" ? style.terrainPlatformThickness : undefined,
        terrainLowerWalkable: generator === "terrain" ? style.terrainLowerWalkable : undefined,
        terrainUpperWalkable: generator === "terrain" ? style.terrainUpperWalkable : undefined,
        terrainTransitionSize: generator === "terrain" ? style.terrainTransitionSize : undefined,
        terrainView: generator === "terrain" ? style.terrainView : undefined,
        terrainOrientation: generator === "terrain" ? style.terrainOrientation : undefined,
        isometricTileSize: generator === "isometricTile" ? style.isometricTileSize : undefined,
        isometricTileShape: generator === "isometricTile" ? style.isometricTileShape : undefined,
        // A revision in a character or objectPro style is a provider edit of
        // its parent's pixels, not a new character: giving it a base shape
        // would have packing, the gallery, and adoption treat it as one.
        ...(generator === "character" && !asset.revision
          ? { character: await resolveCharacterShape(asset, style, characterKind, { root, load: loadStyleImage }) }
          : {}),
        // A portrait or equipment needs a character style (refused above), so an
        // objectPro asset is only ever a base, state, or animation.
        ...(generator === "objectPro" && !asset.revision && characterKind !== "portrait" && characterKind !== "equipment"
          ? { objectPro: await resolveObjectProShape(assetId, asset, style, characterKind, { root, load: loadStyleImage }) }
          : {}),
        ...(vfx ? { vfx } : {}),
        cost:
          generator === "tiles"
            ? tilesCost(tileSize, tileVariations)
            : generator === "terrain"
              ? terrainCost(style.terrainMode, size, style.terrainOrientation)
              : generator === "isometricTile"
                ? isometricTileCost()
                : generationCost(width, height, generator),
        costUnit: "generations" as const,
        candidates:
          generator === "tiles"
            ? tileVariations
            : generator === "terrain"
              ? terrainTiles
              : generator === "1dir" || generator === "imagePro"
                ? candidateCount(size)
                : 1,
      }

      const tags = [
        ...new Set([
          ...style.tags,
          ...asset.tags,
          `pixelkiln:${manifest.name}`,
          `asset:${assetId}`,
          `style:${styleId}`,
        ]),
      ]
      const resolved: ResolvedSpec = {
        ...base,
        root,
        outFile,
        ...(style.quality && qualityOutFile
          ? {
              quality: {
                outFile: qualityOutFile,
                palette: style.quality.palette,
                minGridConfidence: style.quality.minGridConfidence,
                ...(style.quality.minTransparency == null
                  ? {}
                  : { minTransparency: style.quality.minTransparency }),
                ...(style.quality.fixerRevision
                  ? { fixerRevision: style.quality.fixerRevision }
                  : {}),
                ...(style.quality.fixerPython
                  ? { fixerPython: path.resolve(root, style.quality.fixerPython) }
                  : {}),
                ...(style.quality.fps == null ? {} : { fps: style.quality.fps }),
              },
            }
          : {}),
        tags,
        source: asset.sourceByStyle[styleId] ?? asset.source,
        ...(asset.remoteId ? { remoteId: asset.remoteId } : {}),
        // Revision identity is attached after every dependency in this style
        // has a concrete output target. Finalization below computes the hash.
        specHash: "",
      }
      styleSpecs.set(assetId, resolved)
    }

    // A leader declares nothing of its own; it is elected purely by being
    // named as `batch.of` by at least one sibling. Precomputed once so
    // `finalize` can answer "am I a leader" with a lookup instead of an
    // O(assets) scan on every call.
    const batchMembersByLeader = new Map<string, { id: string; index: number }[]>()
    for (const id of styleSpecs.keys()) {
      const batch = manifest.assets[id]!.batch
      if (!batch) continue
      const members = batchMembersByLeader.get(batch.of) ?? []
      members.push({ id, index: batch.index })
      batchMembersByLeader.set(batch.of, members)
    }

    const finalized = new Set<string>()
    // Layers being resolved through an anchor chain, to refuse a cycle.
    const anchoring = new Set<string>()
    const finalize: (assetId: string) => Promise<ResolvedSpec> = async (assetId) => {
      const resolved = styleSpecs.get(assetId)
      if (!resolved) {
        throw new Error(
          `Asset "${assetId}" is not available in style "${styleId}"; ` +
            "revision parents, character parents, and mirror sources must be in the same style.",
        )
      }
      if (finalized.has(assetId)) return resolved
      const asset = manifest.assets[assetId]!
      if (asset.derive) {
        // A derived asset is another asset's pixels (or a committed PNG's)
        // through one local transform: no prompt, no provider request, no cost.
        // It is finalized after its source so the source's own dependencies
        // are already settled.
        const derive = asset.derive
        let source: NonNullable<ResolvedSpec["derive"]>["source"]
        let sourceSpec: ResolvedSpec | undefined
        if (derive.from) {
          if (derive.from === assetId) throw new Error(`assets.${assetId}: an asset cannot derive from itself`)
          sourceSpec = await finalize(derive.from)
          if (sourceSpec.generator === "tiles" || sourceSpec.generator === "terrain") {
            throw new Error(`assets.${assetId}: a tile set is several images; derive takes a single image`)
          }
          // A layer, a loop or a set of rotations is several images of one
          // thing. The transforms that treat every pixel alike take the whole
          // set; the rest need one image and say so when they run.
          if (sourceSpec.character && !SET_DERIVES.includes(derive.transform) && sourceSpec.character.kind !== "portrait") {
            throw new Error(
              `assets.${assetId}: ${derive.from} is a set of frames; ${derive.transform} takes a single image ` +
                `(${SET_DERIVES.join(", ")} take a set)`,
            )
          }
          source = { kind: "asset", assetId: derive.from, spec: sourceSpec }
        } else {
          const file = path.resolve(root, derive.file!)
          source = { kind: "file", file: derive.file!, sha256: existsSync(file) ? await sha256File(file) : null }
        }
        if (derive.transform === "scale") {
          resolved.width = derive.width!
          resolved.height = derive.height!
        } else if (sourceSpec) {
          resolved.width = sourceSpec.width
          resolved.height = sourceSpec.height
        } else if (source.kind === "file" && source.sha256) {
          const metadata = imageMetadata(await readFile(path.resolve(root, source.file)))
          if (metadata?.width && metadata.height) {
            resolved.width = metadata.width
            resolved.height = metadata.height
          }
        }
        resolved.derive = {
          transform: derive.transform,
          ...(derive.map ? { map: derive.map } : {}),
          ...(derive.palette ? { palette: derive.palette } : {}),
          ...(derive.degrees === undefined ? {} : { degrees: derive.degrees }),
          ...(derive.hue ? { hue: derive.hue } : {}),
          ...(derive.saturation === undefined ? {} : { saturation: derive.saturation }),
          ...(derive.brightness === undefined ? {} : { brightness: derive.brightness }),
          ...(derive.width ? { width: derive.width } : {}),
          ...(derive.height ? { height: derive.height } : {}),
          ...(derive.mode ? { mode: derive.mode } : {}),
          ...(derive.skin ? { skin: derive.skin } : {}),
          ...(derive.key ? { key: derive.key } : {}),
          ...(derive.tolerance === undefined ? {} : { tolerance: derive.tolerance }),
          ...(derive.reference
            ? {
                reference: await Promise.all(derive.reference.map(async (file) => {
                  const absolute = path.resolve(root, file)
                  return { file, sha256: existsSync(absolute) ? await sha256File(absolute) : null }
                })),
              }
            : {}),
          source,
        }
        resolved.prompt = ""
        assignSpecHash(resolved, styleImageHashes, providerOptionIdentity, providerInputIdentities.get(assetId))
        resolved.cost = 0
        resolved.candidates = 1
        finalized.add(assetId)
        return resolved
      }
      if (asset.external) {
        // Built by a tool outside pixelkiln. The builder command and the inputs'
        // bytes are its identity; nothing here runs the builder or calls a provider.
        const inputs: NonNullable<ResolvedSpec["external"]>["inputs"] = []
        for (const input of asset.external.inputs ?? []) {
          const file = path.resolve(root, input)
          inputs.push({ path: input, sha256: existsSync(file) ? await sha256File(file) : null })
        }
        resolved.external = { builder: asset.external.builder, inputs }
        resolved.prompt = ""
        assignSpecHash(resolved, styleImageHashes, providerOptionIdentity, providerInputIdentities.get(assetId))
        resolved.cost = 0
        resolved.candidates = 1
        finalized.add(assetId)
        return resolved
      }
      if (asset.mirror) {
        // A mirror is the source's shape with its direction flipped: no
        // prompt, no provider request, no cost. It is finalized after its
        // source so the source's own dependencies are already settled.
        if (asset.mirror === assetId) throw new Error(`assets.${assetId}: an asset cannot mirror itself`)
        const sourceSpec = await finalize(asset.mirror)
        if (sourceSpec.generator === "tiles" || sourceSpec.generator === "terrain") {
          throw new Error(`assets.${assetId}: a tile set cannot be mirrored; its edges carry meaning`)
        }
        if (sourceSpec.revision?.mode === "normal-map") {
          throw new Error(
            `assets.${assetId}: a normal map cannot be mirrored by flipping its pixels; every red channel ` +
              "would still point the old way. Make a normal-map revision of the mirrored art instead",
          )
        }
        if (sourceSpec.character?.kind === "animation") {
          const facing = sourceSpec.character.animation!.direction
          const mirrored = MIRRORED_DIRECTION[facing]
          if (mirrored === facing) {
            throw new Error(
              `assets.${assetId}: mirroring ${asset.mirror} gives another ${facing}-facing loop; ` +
                "mirror a loop facing east, west, or a diagonal",
            )
          }
          // A flip draws nothing, so it joins no motion group even when its source does.
          const { motionLeader: _motionLeader, ...flipped } = sourceSpec.character
          resolved.character = { ...flipped, animation: { ...sourceSpec.character.animation!, direction: mirrored } }
        } else if (sourceSpec.character) {
          resolved.character = { ...sourceSpec.character }
        }
        if (sourceSpec.objectPro?.kind === "animation") {
          const facing = sourceSpec.objectPro.animation!.direction
          const mirrored = MIRRORED_DIRECTION[facing]
          if (mirrored === facing) {
            throw new Error(
              `assets.${assetId}: mirroring ${asset.mirror} gives another ${facing}-facing loop; ` +
                "mirror a loop facing east, west, or a diagonal",
            )
          }
          resolved.objectPro = { ...sourceSpec.objectPro, animation: { ...sourceSpec.objectPro.animation!, direction: mirrored } }
        } else if (sourceSpec.objectPro) {
          resolved.objectPro = { ...sourceSpec.objectPro }
        }
        resolved.mirror = { sourceAssetId: asset.mirror, sourceSpec }
        resolved.generator = sourceSpec.generator
        resolved.width = sourceSpec.width
        resolved.height = sourceSpec.height
        resolved.size = sourceSpec.size
        resolved.prompt = ""
        assignSpecHash(resolved, styleImageHashes, providerOptionIdentity, providerInputIdentities.get(assetId))
        resolved.cost = 0
        resolved.costUnit = sourceSpec.costUnit
        resolved.candidates = 1
        finalized.add(assetId)
        return resolved
      }
      const anchorId = asset.styleCharacter ?? style.styleCharacter
      if (resolved.character?.kind === "base" && anchorId && anchorId !== assetId) {
        // The anchor is another character in the style whose look this
        // base follows; its south file is hashed so a regenerated anchor
        // makes the bases drawn in its style stale.
        const anchorSpec = await finalize(anchorId)
        if (!anchorSpec.character || anchorSpec.character.kind === "animation") {
          throw new Error(`assets.${assetId}: styleCharacter ${anchorId} is not a character base or state`)
        }
        const file = memberPath(anchorSpec.outFile, "south", 0, anchorSpec.character.directions, MediaType.PNG)
        resolved.character = {
          ...resolved.character,
          styleAnchor: { assetId: anchorId, spec: anchorSpec, file, sha256: existsSync(file) ? await sha256File(file) : null },
        }
      }
      // An item is drawn on its base or state, so it hashes that character's
      // south file like a state does; an item put on a loop resolves below.
      const characterParent = asset.state?.of ?? asset.animation?.of ?? asset.portrait?.of ?? (asset.equipment?.slot ? asset.equipment.of : undefined)
      if (resolved.character && characterParent) {
        // The parent is resolved first so its output path is final; its
        // south-facing generated file is what the child's identity hashes.
        // A hand edit beside it does not count: PixelLab draws the child from
        // the character it holds, not from local bytes.
        const parentSpec = await finalize(characterParent)
        const parentDirections = parentSpec.character?.directions ?? 8
        const parentFile = memberPath(parentSpec.outFile, "south", 0, parentDirections, MediaType.PNG)
        resolved.character = {
          ...resolved.character,
          parentAssetId: characterParent,
          parentSpec,
          parentFile,
          parentSha256: existsSync(parentFile) ? await sha256File(parentFile) : null,
          // A state and its animations keep the engine and rotations of the base.
          mode: resolved.character.kind === "base" ? resolved.character.mode : parentSpec.character?.mode ?? resolved.character.mode,
          directions: resolved.character.kind === "base" ? resolved.character.directions : parentSpec.character?.directions ?? resolved.character.directions,
        }
      }
      if (resolved.character?.animation && asset.animation?.motionFrom) {
        // The leader is a sentence loop of the same character in another
        // direction; it is submitted first and this one joins its animation
        // group, so the lockfile (not the manifest) says which group.
        const leaderId = asset.animation.motionFrom
        const where = `assets.${assetId}.animation.motionFrom`
        if (leaderId === assetId) throw new Error(`${where}: an asset cannot share its own motion`)
        const leader = await finalize(leaderId)
        const led = leader.character?.animation
        if (leader.character?.kind !== "animation" || leader.mirror || !led || led.mode !== "skeleton-v3" || led.template) {
          throw new Error(`${where}: ${leaderId} is not a skeleton-v3 loop from a sentence`)
        }
        if (leader.character.parentAssetId !== resolved.character.parentAssetId) {
          throw new Error(`${where}: ${leaderId} animates ${leader.character.parentAssetId}, not ${resolved.character.parentAssetId}`)
        }
        if (leader.character.motionLeader) {
          throw new Error(`${where}: ${leaderId} itself shares ${leader.character.motionLeader.assetId}'s motion; point at the loop that leads`)
        }
        if (led.direction === resolved.character.animation.direction) {
          throw new Error(`${where}: ${leaderId} is drawn in the same direction; sharing a motion needs another direction`)
        }
        resolved.character = { ...resolved.character, motionLeader: { assetId: leaderId, spec: leader } }
      }
      if (resolved.objectPro && characterParent) {
        const parentSpec = await finalize(characterParent)
        if (!parentSpec.objectPro) {
          throw new Error(`assets.${assetId}: ${characterParent} is not an objectPro asset`)
        }
        const parentDirections = parentSpec.objectPro.directions
        const parentFile = memberPath(parentSpec.outFile, "south", 0, parentDirections, MediaType.PNG)
        resolved.objectPro = {
          ...resolved.objectPro,
          parentAssetId: characterParent,
          parentSpec,
          parentFile,
          parentSha256: existsSync(parentFile) ? await sha256File(parentFile) : null,
          // A state and its animations keep the base's own rotation count.
          directions: resolved.objectPro.kind === "base" ? resolved.objectPro.directions : parentSpec.objectPro.directions,
        }
        const animation = resolved.objectPro.animation
        if (animation?.mode === "pro") {
          const canvas = Math.max(parentSpec.width, parentSpec.height)
          const allowed = objectProAnimationFrames(canvas)
          if (!allowed) {
            throw new Error(`assets.${assetId}: a pro object animation needs a canvas of 170px or less; ${characterParent} is ${canvas}px, so use mode "v3"`)
          }
          if (asset.animation?.frames === undefined) {
            resolved.objectPro = { ...resolved.objectPro, animation: { ...animation, frames: allowed[0]! } }
          } else if (!allowed.includes(asset.animation.frames)) {
            throw new Error(
              `assets.${assetId}: a pro object animation on a ${canvas}px canvas takes ${allowed.join(", ")} frames, ` +
                `got ${asset.animation.frames}; leave frames out to use ${allowed[0]}`,
            )
          }
        }
      }
      if (asset.outfit) {
        // An outfit's dependency is the source loop's whole frame set, not a
        // single south-facing file (the shared block above assumes one),
        // so it is resolved on its own rather than through characterParent.
        if (asset.outfit.of === assetId) throw new Error(`assets.${assetId}: an asset cannot re-clothe itself`)
        const sourceSpec = await finalize(asset.outfit.of)
        if (sourceSpec.character?.kind !== "animation") {
          throw new Error(`assets.${assetId}: outfit "${asset.outfit.of}" is not a character loop`)
        }
        const referenceImage = await loadStyleImage(asset.outfit.reference, "Outfit reference image")
        resolved.character = {
          kind: "outfit",
          mode: sourceSpec.character.mode,
          directions: sourceSpec.character.directions,
          template: sourceSpec.character.template,
          parentAssetId: asset.outfit.of,
          parentSpec: sourceSpec,
          animation: sourceSpec.character.animation,
          outfit: {
            reference: {
              path: path.resolve(root, asset.outfit.reference),
              sha256: referenceImage.hash,
              width: referenceImage.width,
              height: referenceImage.height,
              format: referenceImage.format,
            },
            ...(asset.outfit.additionalInstructions ? { additionalInstructions: asset.outfit.additionalInstructions } : {}),
          },
        }
        resolved.generator = sourceSpec.generator
        resolved.width = sourceSpec.width
        resolved.height = sourceSpec.height
        resolved.size = sourceSpec.size
        resolved.prompt = ""
      }
      if (asset.equipment && resolved.character) {
        const where = `assets.${assetId}.equipment`
        if (asset.equipment.of === assetId) throw new Error(`${where}: an asset cannot be its own character`)
        if (asset.equipment.slot) {
          const parent = resolved.character.parentSpec!
          const parentKind = parent.character?.kind
          if (parentKind !== "base" && parentKind !== "state") {
            throw new Error(`${where}.of: ${asset.equipment.of} is not a character base or state; an item is made on one`)
          }
          resolved.character = {
            ...resolved.character,
            equipment: { slot: asset.equipment.slot, ...(resolved.prompt.trim() ? {} : { taken: true as const }) },
          }
          resolved.width = parent.width
          resolved.height = parent.height
          resolved.size = parent.size
        } else {
          // Put on a loop: the loop is the parent, and the item must belong to
          // the character that loop animates.
          const loop = await finalize(asset.equipment.of)
          if (loop.character?.kind !== "animation" || loop.mirror) {
            throw new Error(`${where}.of: ${asset.equipment.of} is not a character loop drawn by PixelLab`)
          }
          const itemId = asset.equipment.item!
          if (itemId === assetId) throw new Error(`${where}.item: an asset cannot put itself on a loop`)
          const item = await finalize(itemId)
          if (item.character?.kind !== "equipment" || item.character.equipment?.item) {
            throw new Error(`${where}.item: ${itemId} is not an equipment item (an asset with equipment.slot)`)
          }
          if (item.character.parentAssetId !== loop.character.parentAssetId) {
            throw new Error(
              `${where}: ${itemId} is an item of ${item.character.parentAssetId}, but ${asset.equipment.of} animates ` +
                `${loop.character.parentAssetId}; put an item on a loop of its own character`,
            )
          }
          if (resolved.prompt.trim()) {
            throw new Error(`${where}: an item put on a loop takes no prompt; it is drawn from the item itself`)
          }
          resolved.character = {
            kind: "equipment",
            mode: loop.character.mode,
            directions: loop.character.directions,
            template: loop.character.template,
            parentAssetId: asset.equipment.of,
            parentSpec: loop,
            animation: loop.character.animation,
            equipment: { slot: item.character.equipment!.slot, item: { assetId: itemId, spec: item } },
          }
          resolved.width = loop.width
          resolved.height = loop.height
          resolved.size = loop.size
          resolved.prompt = ""
        }
      }
      if (asset.layer) {
        // A layer dresses whole frame sets, several assets' worth on one
        // sheet, so like an outfit it resolves its sources itself. What their
        // frames hold is only in the lockfile; the plan compares that.
        const ids = [asset.layer.of].flat()
        if (new Set(ids).size !== ids.length) throw new Error(`assets.${assetId}: layer.of names an asset twice`)
        const sources: Array<{ assetId: string; spec: ResolvedSpec }> = []
        for (const id of ids) {
          if (id === assetId) throw new Error(`assets.${assetId}: a layer cannot dress itself`)
          const sourceSpec = await finalize(id)
          if (!sourceSpec.character || sourceSpec.character.kind === "portrait" || sourceSpec.character.kind === "layer") {
            throw new Error(`assets.${assetId}: layer source "${id}" is not a character base, state, or loop`)
          }
          sources.push({ assetId: id, spec: sourceSpec })
        }
        const first = sources[0]!.spec
        const override = async (file: string | undefined) => {
          if (!file) return undefined
          const absolute = path.resolve(root, file)
          return { path: absolute, sha256: existsSync(absolute) ? await sha256File(absolute) : null }
        }
        const mask = await override(asset.layer.mask)
        const keyed = await override(asset.layer.keyed)
        // One pair for every frame, or a pair per source asset with "*" for the rest. Zeroes are no move.
        let offset: LayerOffset | undefined
        if (Array.isArray(asset.layer.offset)) {
          const [x, y] = asset.layer.offset
          if (x || y) offset = { x, y }
        } else if (asset.layer.offset) {
          const per: NonNullable<LayerOffset["per"]> = {}
          let all = { x: 0, y: 0 }
          for (const [id, [x, y]] of Object.entries(asset.layer.offset)) {
            if (id === "*") all = { x, y }
            else if (!ids.includes(id)) throw new Error(`assets.${assetId}: layer.offset names "${id}", which is not one of its \`of\` assets`)
            else per[id] = { x, y }
          }
          const moved = Object.fromEntries(Object.entries(per).filter(([, pair]) => pair.x !== all.x || pair.y !== all.y))
          if (all.x || all.y || Object.keys(moved).length) offset = { ...all, ...(Object.keys(moved).length ? { per: moved } : {}) }
        }
        // A held item needs its sprite in every direction a frame faces: all
        // of a base's or state's, and a loop's one.
        let attach: NonNullable<NonNullable<ResolvedSpec["character"]>["layer"]>["attach"]
        if (asset.layer.attach) {
          const declared = asset.layer.attach
          const facing = new Set<CharacterDirection>()
          for (const source of sources) {
            const character = source.spec.character!
            if (character.animation) facing.add(character.animation.direction)
            else for (const direction of characterDirections(character.directions)) facing.add(direction)
          }
          const item: NonNullable<typeof attach>["item"] = []
          for (const direction of CHARACTER_DIRECTIONS_8.filter((candidate) => facing.has(candidate))) {
            const file = (await override(declared.item.replaceAll("{direction}", direction)))!
            item.push({ direction, ...file })
          }
          attach = {
            item,
            anchors: (await override(declared.anchors))!,
            joint: declared.joint ?? "right-hand",
            ...(declared.grip ? { grip: declared.grip } : {}),
            scale: declared.scale ?? 1,
            tilt: declared.tilt ?? 0,
            lean: declared.lean ?? 0,
            depth: declared.depth ?? "auto",
            // About a ninth of the frame: the hand and the handle through it, and little else.
            ...(declared.grasp
              ? { grasp: { radius: (declared.grasp === true ? undefined : declared.grasp.radius) ?? Math.max(2, Math.round(first.width * 0.11)) } }
              : {}),
          }
        }
        // A layer that continues another: the made layer whose frames guide this one.
        let anchor: NonNullable<NonNullable<ResolvedSpec["character"]>["layer"]>["anchor"]
        if (asset.layer.anchor) {
          const declared = typeof asset.layer.anchor === "string" ? { layer: asset.layer.anchor } : asset.layer.anchor
          if (declared.layer === assetId) throw new Error(`assets.${assetId}: a layer cannot anchor on itself`)
          if (anchoring.has(declared.layer)) throw new Error(`assets.${assetId}: layer.anchor "${declared.layer}" anchors back on this layer`)
          anchoring.add(assetId)
          const anchorSpec = await finalize(declared.layer).finally(() => anchoring.delete(assetId))
          const anchorLayer = anchorSpec.character?.kind === "layer" ? anchorSpec.character.layer : undefined
          if (!anchorLayer || anchorLayer.attach) {
            throw new Error(`assets.${assetId}: layer.anchor "${declared.layer}" is not a drawn paperdoll layer`)
          }
          const padding = asset.layer.padding ?? ((asset.layer.region ?? "body") === "body" ? 0 : 8)
          if (anchorLayer.padding !== padding) {
            throw new Error(
              `assets.${assetId}: layer.anchor "${declared.layer}" has padding ${anchorLayer.padding} and this layer ${padding}; ` +
                "a guide frame has to fit this layer's cells, so give both the same padding",
            )
          }
          anchor = { assetId: declared.layer, spec: anchorSpec, ...(declared.frames ? { frames: declared.frames } : {}) }
        }
        resolved.character = {
          kind: "layer",
          mode: first.character!.mode,
          directions: first.character!.directions,
          template: first.character!.template,
          parentAssetId: sources[0]!.assetId,
          parentSpec: first,
          layer: {
            sources,
            ...(mask ? { mask } : {}),
            ...(keyed ? { keyed } : {}),
            ...(asset.layer.skin ? { skin: asset.layer.skin } : {}),
            ...(asset.layer.key ? { key: asset.layer.key } : {}),
            ...(asset.layer.cover ? { cover: true as const } : {}),
            clean: asset.layer.clean ?? true,
            ...(asset.layer.columns ? { columns: asset.layer.columns } : {}),
            region: asset.layer.region ?? "body",
            padding: asset.layer.padding ?? (attach ? 12 : (asset.layer.region ?? "body") === "body" ? 0 : 8),
            ...(offset ? { offset } : {}),
            ...(asset.layer.trim
              ? { trim: { ...DEFAULT_TRIM, ...(asset.layer.trim === true ? {} : asset.layer.trim) } }
              : {}),
            ...(anchor ? { anchor } : {}),
            ...(attach ? { attach } : {}),
          },
        }
        resolved.generator = first.generator
        resolved.width = first.width
        resolved.height = first.height
        resolved.size = first.size
        // The outfit in the author's words. The style's prefix and suffix
        // describe the character, who is already on the sheet.
        // A held item is placed, not drawn: nothing reads a prompt.
        resolved.prompt = attach && !attach.grasp ? "" : (asset.promptByStyle[styleId] ?? asset.prompt ?? "").trim()
      }
      if (asset.revision) {
        if (!activeProvider.supportsRevision?.(asset.revision.mode)) {
          throw new Error(
            `Provider "${activeProvider.id}" does not support ${asset.revision.mode} revisions`,
          )
        }
        // A normal map's RGB is a direction per pixel, not a colour: snapping
        // it to a palette or repairing it on a pixel grid would wreck the
        // lighting it encodes, so a style that does either cannot hold one.
        if (asset.revision.mode === "normal-map" && (style.enforcePalette || style.quality)) {
          throw new Error(
            `assets.${assetId}: a normal-map revision is lighting data, not art, and style "${styleId}" sets ` +
              `${style.enforcePalette ? "enforcePalette" : "quality"}, which would recolour it. Put it in a style ` +
              "without enforcePalette or quality, and name the parent's style with revision.fromStyle",
          )
        }
        const sourceStyleId = asset.revision.fromStyle && asset.revision.fromStyle !== styleId
          ? asset.revision.fromStyle
          : undefined
        const sourceSpec = sourceStyleId
          ? await styleFinalizers.get(sourceStyleId)!(asset.revision.from)
          : await finalize(asset.revision.from)
        const sourceStem = sourceSpec.quality?.outFile ??
          (sourceSpec.source ? path.resolve(root, sourceSpec.source) : sourceSpec.outFile)
        // A parent drawn as a set (a character's directions, an animation's
        // frames) has no file at its own path, only `<stem>-<role>.png`
        // members; those are read as the source instead, all of them.
        const sourceMembers = await revisionSourceMembers(sourceStem, `revision source ${asset.revision.from}`)
        const sourceFile = sourceMembers?.[0]?.file ?? sourceStem
        const sourceImage = sourceMembers
          ? { ...sourceMembers[0]!, hash: sha256(JSON.stringify(sourceMembers.map((member) => member.sha256))) }
          : await optionalRevisionImage(sourceFile, "revision source")
        const sourceFps = sourceSpec.character?.animation?.fps ?? sourceSpec.objectPro?.animation?.fps ??
          sourceSpec.revision?.fps ?? sourceSpec.revision?.sourceFps
        const maskFile = asset.revision.mask
          ? path.resolve(root, asset.revision.mask)
          : undefined
        const maskImage = maskFile
          ? await optionalRevisionImage(maskFile, "revision mask", "png")
          : null
        if (
          sourceImage && maskImage &&
          (sourceImage.width !== maskImage.width || sourceImage.height !== maskImage.height)
        ) {
          throw new Error(
            `Revision mask for ${styleId}/${assetId} is ${maskImage.width}x${maskImage.height}; ` +
              `source ${asset.revision.from} is ${sourceImage.width}x${sourceImage.height}`,
          )
        }
        // A palette reference has no spatial relationship to the source — it
        // only lends colors — so unlike a mask its dimensions are never
        // checked against the source.
        const paletteImageFile = asset.revision.paletteImage
          ? path.resolve(root, asset.revision.paletteImage)
          : undefined
        const paletteImage = paletteImageFile
          ? await optionalRevisionImage(paletteImageFile, "revision palette image", "png")
          : null
        // Same treatment as the palette image: a pinned ending frame is just
        // another image PixelLab reads, with no size relationship enforced
        // against the source the way a mask has.
        const lastFrameFile = asset.revision.lastFrame
          ? path.resolve(root, asset.revision.lastFrame)
          : undefined
        const lastFrame = lastFrameFile
          ? await optionalRevisionImage(lastFrameFile, "revision last frame")
          : null
        const keypointsFile = asset.revision.keypointsFile
          ? path.resolve(root, asset.revision.keypointsFile)
          : undefined
        const keypoints = keypointsFile ? await optionalSkeletonSet(keypointsFile) : null
        resolved.revision = {
          mode: asset.revision.mode,
          sourceAssetId: asset.revision.from,
          ...(sourceStyleId ? { sourceStyleId } : {}),
          sourceFile,
          sourceSha256: sourceImage?.hash ?? null,
          sourceWidth: sourceImage?.width ?? null,
          sourceHeight: sourceImage?.height ?? null,
          sourceFormat: sourceImage?.format ?? null,
          sourceSpec,
          ...(sourceMembers ? { sourceMembers } : {}),
          ...(sourceMembers && sourceFps != null ? { sourceFps } : {}),
          ...(maskFile
            ? {
                maskFile,
                maskSha256: maskImage?.hash ?? null,
                maskWidth: maskImage?.width ?? null,
                maskHeight: maskImage?.height ?? null,
                maskFormat: maskImage?.format ?? null,
              }
            : {}),
          ...(asset.revision.strength == null ? {} : { strength: asset.revision.strength }),
          ...(asset.revision.numColors == null ? {} : { numColors: asset.revision.numColors }),
          ...(paletteImageFile
            ? {
                paletteImageFile,
                paletteImageSha256: paletteImage?.hash ?? null,
                paletteImageWidth: paletteImage?.width ?? null,
                paletteImageHeight: paletteImage?.height ?? null,
                paletteImageFormat: paletteImage?.format ?? null,
              }
            : {}),
          ...(asset.revision.dithering ? { dithering: asset.revision.dithering } : {}),
          ...(asset.revision.ditheringStrength == null ? {} : { ditheringStrength: asset.revision.ditheringStrength }),
          ...(asset.revision.frames == null ? {} : { frames: asset.revision.frames }),
          ...(asset.revision.fps == null ? {} : { fps: asset.revision.fps }),
          ...(lastFrameFile
            ? {
                lastFrameFile,
                lastFrameSha256: lastFrame?.hash ?? null,
                lastFrameWidth: lastFrame?.width ?? null,
                lastFrameHeight: lastFrame?.height ?? null,
                lastFrameFormat: lastFrame?.format ?? null,
              }
            : {}),
          ...(asset.revision.direction ? { direction: asset.revision.direction } : {}),
          ...(asset.revision.enhancePrompt == null ? {} : { enhancePrompt: asset.revision.enhancePrompt }),
          ...(keypointsFile
            ? {
                keypointsFile,
                keypointsSha256: keypoints?.hash ?? null,
                skeleton: keypoints?.skeleton ?? null,
                // The manifest's own `frames` field stays rejected for this
                // mode (superRefine, types.ts) — the real frame count comes
                // from the keypoints file once it exists, not a manifest
                // number, so plan can only know it once authored. Written
                // motion has its count in the manifest instead.
                ...(asset.revision.writeMotionFrames != null
                  ? { frames: asset.revision.writeMotionFrames }
                  : keypoints ? { frames: keypoints.skeleton.frames.length } : {}),
              }
            : {}),
          ...(asset.revision.skeletonTemplate ? { skeletonTemplate: asset.revision.skeletonTemplate } : {}),
          ...(asset.revision.writeMotionFrames != null ? { writeMotionFrames: asset.revision.writeMotionFrames } : {}),
          ...(asset.revision.description ? { description: asset.revision.description } : {}),
          ...(asset.revision.removalTask ? { removalTask: asset.revision.removalTask } : {}),
          ...(asset.revision.convention ? { convention: asset.revision.convention } : {}),
          ...(asset.revision.normalMapMode ? { normalMapMode: asset.revision.normalMapMode } : {}),
          ...(asset.revision.normalMapKind ? { normalMapKind: asset.revision.normalMapKind } : {}),
          ...(asset.revision.normalMapStrength == null ? {} : { normalMapStrength: asset.revision.normalMapStrength }),
          ...(asset.revision.outlineRounding == null ? {} : { outlineRounding: asset.revision.outlineRounding }),
          ...(asset.revision.partShapes == null ? {} : { partShapes: asset.revision.partShapes }),
          ...(asset.revision.surfaceDetail == null ? {} : { surfaceDetail: asset.revision.surfaceDetail }),
          ...(asset.revision.detailSoftness == null ? {} : { detailSoftness: asset.revision.detailSoftness }),
          ...(asset.revision.driftThreshold == null ? {} : { driftThreshold: asset.revision.driftThreshold }),
          ...(asset.revision.subjectDescription ? { subjectDescription: asset.revision.subjectDescription } : {}),
          ...(asset.revision.initialPose ? { initialPose: asset.revision.initialPose } : {}),
          ...(asset.revision.engine ? { engine: asset.revision.engine } : {}),
        }
      }
      if (asset.batch) {
        // A member rides along on its leader's single submission; the
        // leader resolves the whole group's item_descriptions (below), and
        // this just records which slot is its own.
        if (asset.batch.of === assetId) throw new Error(`assets.${assetId}: a batch cannot name itself as its own leader`)
        const leaderSpec = await finalize(asset.batch.of)
        if (!leaderSpec.batch || leaderSpec.batch.role !== "leader") {
          throw new Error(`assets.${assetId}: ${asset.batch.of} is not a 1dir batch leader`)
        }
        if (resolved.size !== leaderSpec.size) {
          throw new Error(
            `assets.${assetId}: batch members share the leader's canvas size; ` +
              `${asset.batch.of} is ${leaderSpec.size}px, this is ${resolved.size}px`,
          )
        }
        resolved.batch = {
          role: "member",
          itemDescriptions: leaderSpec.batch.itemDescriptions,
          index: asset.batch.index,
          leaderAssetId: asset.batch.of,
          leaderSpec,
        }
      } else {
        const members = batchMembersByLeader.get(assetId)
        if (members) {
          if (style.generator !== "1dir") {
            throw new Error(`assets.${assetId}: only a 1dir asset can lead a batch`)
          }
          const sorted = [...members].sort((a, b) => a.index - b.index)
          const seen = new Set<number>()
          for (const { index } of sorted) {
            if (seen.has(index)) throw new Error(`assets.${assetId}: two batch members both claim index ${index}`)
            seen.add(index)
          }
          const expectedIndices = sorted.map((_, i) => i + 1).join(",")
          if (sorted.map((m) => m.index).join(",") !== expectedIndices) {
            throw new Error(
              `assets.${assetId}: batch member indices must be 1..${sorted.length} with no gaps; ` +
                `got ${sorted.map((m) => m.index).join(",")}`,
            )
          }
          const total = 1 + sorted.length
          const limit = candidateCount(resolved.size)
          if (total > limit) {
            throw new Error(
              `assets.${assetId}: a ${resolved.size}px batch holds at most ${limit} items ` +
                `(1 leader + ${limit - 1} members); this one declares ${total}`,
            )
          }
          resolved.batch = {
            role: "leader",
            itemDescriptions: [resolved.prompt, ...sorted.map(({ id }) => styleSpecs.get(id)!.prompt)],
            memberAssetIds: sorted.map((m) => m.id),
          }
        }
      }
      if (asset.connect) {
        // The other set is finalized first so its identity is settled; the
        // terrain id itself is read from its lock entry at submit time.
        const links: NonNullable<ResolvedSpec["terrainConnect"]> = {}
        for (const side of ["lower", "upper"] as const) {
          const link = asset.connect[side]
          if (!link) continue
          if (!styleSpecs.has(link.of)) {
            throw new Error(
              `assets.${assetId}.connect.${side}.of: "${link.of}" is not in style "${styleId}"; ` +
                "connected terrain sets share one style",
            )
          }
          const linkedSpec = await finalize(link.of)
          if (linkedSpec.generator !== "terrain") {
            throw new Error(`assets.${assetId}.connect.${side}.of: "${link.of}" is not a terrain set`)
          }
          links[side] = { assetId: link.of, terrain: link.terrain, spec: linkedSpec }
        }
        resolved.terrainConnect = links
      }
      if (asset.direction) {
        if (resolved.generator !== "pixflux") {
          throw new Error(`assets.${assetId}.direction: a facing is taken by pixflux styles; style "${styleId}" uses "${resolved.generator}"`)
        }
        resolved.subjectDirection = asset.direction
      }
      if (asset.initImage) {
        if (!["pixflux", "map", "isometricTile"].includes(resolved.generator)) {
          throw new Error(
            `assets.${assetId}.initImage: a starting image is taken by pixflux, map and isometricTile styles; style "${styleId}" uses "${resolved.generator}"`,
          )
        }
        const file = path.resolve(root, asset.initImage)
        const image = await optionalRevisionImage(file, "init image", "png")
        if (!image) throw new Error(`assets.${assetId}.initImage: ${asset.initImage} is missing or not a PNG`)
        resolved.initImage = {
          file,
          sha256: image?.hash ?? null,
          width: image?.width ?? null,
          height: image?.height ?? null,
          ...(asset.initImageStrength == null ? {} : { strength: asset.initImageStrength }),
        }
      }
      if (asset.terrainReferences) {
        if (resolved.generator !== "terrain") {
          throw new Error(`assets.${assetId}.terrainReferences: only a terrain set takes terrain references; style "${styleId}" uses "${resolved.generator}"`)
        }
        const references: NonNullable<ResolvedSpec["terrainReferences"]> = {}
        for (const side of ["lower", "upper", "transition"] as const) {
          const relative = asset.terrainReferences[side]
          if (!relative) continue
          const file = path.resolve(root, relative)
          const image = await optionalRevisionImage(file, `terrain ${side} reference`, "png")
          references[side] = { file, sha256: image?.hash ?? null, width: image?.width ?? null, height: image?.height ?? null }
        }
        if (Object.keys(references).length) resolved.terrainReferences = references
      }
      if (asset.scene) resolved.scene = await resolveMapScene(root, styleId, assetId, resolved.generator, asset.scene, activeProvider)
      assignSpecHash(
        resolved,
        styleImageHashes,
        providerOptionIdentity,
        providerInputIdentities.get(assetId),
      )
      // A provider rejects a spec (a size outside its limits, an unsupported
      // option) without knowing which manifest entry it came from. Say so, or
      // finding the entry means bisecting a manifest of a thousand assets.
      let estimate: ReturnType<typeof validateCostEstimate>
      try {
        activeProvider.validate?.(resolved, resolvedImages)
        estimate = validateCostEstimate(activeProvider.id, activeProvider.estimate(resolved))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (message.includes(`assets.${assetId}`)) throw error
        throw new Error(
          `assets.${assetId} (style "${styleId}", ${resolved.width}x${resolved.height}): ${message}`,
          { cause: error },
        )
      }
      // A held item is composited locally from files already on disk.
      resolved.cost = isHeldItem(resolved) ? 0 : estimate.amount
      resolved.costUnit = estimate.unit
      resolved.candidates = estimate.candidates
      finalized.add(assetId)
      return resolved
    }
    styleFinalizers.set(styleId, finalize)

    if (!emitStyles.has(styleId)) continue
    for (const assetId of Object.keys(manifest.assets)) {
      if (!requestedAssetIds.has(assetId) || !styleSpecs.has(assetId)) continue
      if (!filter?.onInvalid) {
        specs.push(await finalize(assetId))
        continue
      }
      try {
        specs.push(await finalize(assetId))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        filter.onInvalid({ kind: "asset", id: assetId, issues: [message] })
      }
    }
  }

  // A drawn head, hair, or back item grows its character's canvas before it
  // is drawn; a loop of the same character made first stays at the old size.
  // The loop waits for such items, so a single run draws them first.
  for (const loop of specs) {
    if (loop.character?.kind !== "animation" || loop.mirror || !loop.character.parentAssetId) continue
    const growers = specs.filter((item) =>
      item.styleId === loop.styleId &&
      item.character?.kind === "equipment" &&
      item.character.parentAssetId === loop.character!.parentAssetId &&
      item.character.equipment &&
      !item.character.equipment.taken &&
      !item.character.equipment.item &&
      CANVAS_GROWING_SLOTS.has(item.character.equipment.slot))
    if (growers.length) loop.character.canvasWaitsFor = growers.map((spec) => ({ assetId: spec.assetId, spec }))
  }

  // Every file a spec will write is claimed, member files of a set included,
  // and compared case-folded: `Hero` and `hero` are one file on the default
  // macOS and Windows filesystems, and a set's `knight-south.png` is the same
  // file as an asset named `knight-south`.
  const byOutput = new Map<string, { owner: string; file: string }>()
  const claimOutput = (file: string, owner: string) => {
    const folded = path.normalize(file).normalize("NFC").toLowerCase()
    const existing = byOutput.get(folded)
    if (existing && existing.owner !== owner) {
      const same = existing.file === file
      throw new ProjectError(
        `Output collision: ${existing.owner} and ${owner} both resolve to ` +
          (same ? file : `${existing.file} and ${file}, which differ only in case`),
        { hint: "give one of the assets a different id, outDir, or out path" },
      )
    }
    if (!existing) byOutput.set(folded, { owner, file })
  }
  for (const spec of specs) {
    const key = `${spec.styleId}/${spec.assetId}`
    claimOutput(spec.outFile, key)
    for (const member of knownMemberFiles(spec)) claimOutput(member, key)
    if (spec.quality) {
      if (spec.generator === "frames") {
        const frameInputs = Object.values(spec.providerInputs ?? {}).find(Array.isArray)
        const count = frameInputs?.length ?? 0
        for (let index = 0; index < count; index++) {
          const role = `frame-${String(index).padStart(2, "0")}`
          claimOutput(
            expectedOutputPath(
              { ...spec, outFile: spec.quality.outFile },
              role,
              index,
              count,
              MediaType.PNG,
            ),
            `${key} quality ${role}`,
          )
        }
      } else {
        claimOutput(spec.quality.outFile, `${key} quality output`)
      }
    }
  }

  return specs
}

/**
 * The member files a multi-output spec is known to write before anything is
 * generated: a character base's, state's, or equipment item's rotations, one
 * per declared direction, and a ComfyUI frame set's numbered frames. Other
 * sets name their members after what the provider returns, so only their
 * `outFile` can be claimed up front.
 */
function knownMemberFiles(spec: ResolvedSpec): string[] {
  const kind = spec.character?.kind
  if (spec.generator === "character" && (kind === "base" || kind === "state" || kind === "equipment")) {
    const directions = characterDirections(spec.character!.directions)
    return directions.map((direction, index) =>
      memberPath(spec.outFile, direction, index, directions.length, MediaType.PNG))
  }
  if (spec.generator === "frames") {
    const frameInputs = Object.values(spec.providerInputs ?? {}).find(Array.isArray)
    const count = frameInputs?.length ?? 0
    if (count < 2) return []
    return Array.from({ length: count }, (_, index) =>
      memberPath(spec.outFile, `frame-${String(index).padStart(2, "0")}`, index, count, MediaType.PNG))
  }
  return []
}

function pngPath(file: string): string {
  const extension = path.extname(file)
  return extension ? `${file.slice(0, -extension.length)}.png` : `${file}.png`
}

/**
 * A `map` object's scene and placement. Like a revision's inputs, either
 * file may not exist yet (the scene is often another asset's output): the
 * hashes stay null and readiness blocks submission until both are on disk.
 */
async function resolveMapScene(
  root: string,
  styleId: string,
  assetId: string,
  generator: Generator,
  scene: MapScene,
  provider: Pick<Provider, "id" | "supportsMapScene">,
): Promise<ResolvedMapScene> {
  if (generator !== "map") {
    throw new Error(`assets.${assetId}.scene: only a map object can be drawn into a scene; style "${styleId}" uses "${generator}"`)
  }
  if (!provider.supportsMapScene) {
    throw new Error(`assets.${assetId}.scene: provider "${provider.id}" cannot draw into a scene; PixelLab's /map-objects can`)
  }
  const file = path.resolve(root, scene.image)
  const image = await optionalRevisionImage(file, "scene image", "png")
  const base = { file, sha256: image?.hash ?? null, width: image?.width ?? null, height: image?.height ?? null }
  const placement = scene.placement
  if ("mask" in placement) {
    const maskFile = path.resolve(root, placement.mask)
    const mask = await optionalRevisionImage(maskFile, "scene mask", "png")
    if (image && mask && (image.width !== mask.width || image.height !== mask.height)) {
      throw new Error(
        `assets.${assetId}.scene: the mask is ${mask.width}x${mask.height}; the scene ${scene.image} is ${image.width}x${image.height}`,
      )
    }
    return {
      ...base,
      placement: { type: "mask", file: maskFile, sha256: mask?.hash ?? null, width: mask?.width ?? null, height: mask?.height ?? null },
    }
  }
  return "oval" in placement
    ? { ...base, placement: { type: "oval", fraction: placement.oval } }
    : { ...base, placement: { type: "rectangle", fraction: placement.rectangle } }
}

/**
 * A `vfx` block as hashed and submitted. The recipe file must exist (it is
 * authored, not generated) and is identified by its content. A local sprite
 * may be another asset's output that does not exist yet, so it resolves with
 * a null hash and the asset waits for it, as a scene does. A `.vfx.json`
 * record's sprite stands in when the manifest names none.
 */
async function resolveVfxShape(root: string, assetId: string, vfx: AssetVfx, defaultName: string): Promise<ResolvedVfx> {
  let recipe: ResolvedVfx["recipe"]
  let recordedSprite: string | undefined
  if (vfx.recipe) {
    const file = path.resolve(root, vfx.recipe)
    if (!existsSync(file)) throw new Error(`assets.${assetId}.vfx.recipe: VFX recipe not found: ${file}`)
    const read = await readVfxRecipe(file).catch((error: unknown) => {
      throw new Error(`assets.${assetId}.vfx.recipe: ${error instanceof Error ? error.message : String(error)}`)
    })
    recipe = { file, sha256: vfxRecipeSha256(read.recipe), recipe: read.recipe }
    recordedSprite = read.sprite
  }
  const spriteRef = vfx.sprite
    ? (isVfxReference(vfx.sprite) ? vfx.sprite : path.resolve(root, vfx.sprite))
    : recordedSprite
  let sprite: ResolvedVfx["sprite"]
  if (spriteRef && isVfxReference(spriteRef)) {
    sprite = { reference: spriteRef }
  } else if (spriteRef) {
    // The VFX artist takes PNG (or GIF) pixels; the workbench also reads JPEG.
    const image = await optionalRevisionImage(spriteRef, `assets.${assetId}.vfx.sprite`, vfx.description ? "png" : undefined)
    sprite = { file: spriteRef, sha256: image?.hash ?? null, width: image?.width ?? null, height: image?.height ?? null, format: image?.format ?? null }
    // A strip that cannot be cut into its frames is refused here, before a plan prices it.
    if (image && vfx.description && (vfx.spriteFrames ?? 1) > 1) {
      vfxArtistFrameSide(image.width, image.height, vfx.spriteFrames!, `assets.${assetId}.vfx.sprite`)
    }
  }
  return {
    ...(vfx.preset ? { preset: vfx.preset } : {}),
    ...(recipe ? { recipe } : {}),
    ...(vfx.parts?.length ? { parts: vfx.parts } : {}),
    ...(sprite ? { sprite } : {}),
    ...(vfx.fps !== undefined ? { fps: vfx.fps } : {}),
    // The artist caps a name at 80 characters; a long default is cut, not refused.
    name: vfx.name ?? (vfx.description ? defaultName.slice(0, 80) : defaultName),
    ...(vfx.description ? { description: vfx.description, artist: vfx.artist ?? "lite" } : {}),
    // A strip of one frame is a still: it is sent, priced and hashed as one.
    ...(vfx.spriteFrames !== undefined && vfx.spriteFrames > 1 ? { spriteFrames: vfx.spriteFrames } : {}),
    ...(vfx.spriteFps !== undefined ? { spriteFps: vfx.spriteFps } : {}),
  }
}

async function optionalRevisionImage(
  file: string,
  label: string,
  requiredFormat?: "png" | "jpeg",
): Promise<{ hash: string; width: number; height: number; format: "png" | "jpeg" } | null> {
  if (!existsSync(file)) return null
  const bytes = await readFile(file)
  const metadata = imageMetadata(bytes)
  if (!metadata) throw new Error(`${label} is not a readable PNG or JPEG: ${file}`)
  if (requiredFormat && metadata.format !== requiredFormat) {
    throw new Error(`${label} must be ${requiredFormat.toUpperCase()}: ${file}`)
  }
  return { hash: sha256(bytes), ...metadata }
}

/**
 * `animate-skeleton` only. Null keeps `plan` working before the keypoints
 * file exists, the same way a not-yet-drawn mask does not block planning
 * (`optionalRevisionImage` above). `parseSkeletonSet` throws naming the file
 * on bad JSON or a schema mismatch — that failure is allowed to propagate,
 * since an existing-but-malformed file is a real authoring error, not an
 * "not ready yet" state.
 */
async function optionalSkeletonSet(file: string): Promise<{ hash: string; skeleton: SkeletonSet } | null> {
  if (!existsSync(file)) return null
  const bytes = await readFile(file)
  let json: unknown
  try {
    json = JSON.parse(bytes.toString("utf8"))
  } catch (error) {
    throw new Error(`revision keypoints file ${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  return { hash: sha256(bytes), skeleton: parseSkeletonSet(json, file) }
}

/**
 * The member files of a revision parent that was written as a set, or null
 * when the parent is one file (or nothing is on disk yet). Generated sets
 * follow `memberPath`'s `<stem>-<role>.png` rule, and only two role
 * vocabularies are read: a full 8- or 4-direction rotation, clockwise from
 * south the way a character or object records it, or `frame-00` upward
 * until the first gap. Readiness later checks these against the parent's
 * own lock entry, so a leftover file from an older, longer generation is
 * caught there rather than silently sent.
 */
async function revisionSourceMembers(stem: string, label: string): Promise<ResolvedRevisionMember[] | null> {
  if (existsSync(stem)) return null
  const at = (role: string) => memberPath(stem, role, 0, 2, MediaType.PNG)
  let roles: string[] = []
  for (const set of [CHARACTER_DIRECTIONS_8, CHARACTER_DIRECTIONS_4]) {
    if (set.every((direction) => existsSync(at(direction)))) {
      roles = [...set]
      break
    }
  }
  if (!roles.length) {
    for (let index = 0; existsSync(at(`frame-${String(index).padStart(2, "0")}`)); index++) {
      roles.push(`frame-${String(index).padStart(2, "0")}`)
    }
  }
  if (!roles.length) return null
  const members: ResolvedRevisionMember[] = []
  for (const role of roles) {
    const file = at(role)
    const image = await optionalRevisionImage(file, `${label} (${role})`)
    if (!image) return null
    members.push({ role, file, sha256: image.hash, width: image.width, height: image.height, format: image.format })
  }
  const first = members[0]!
  const odd = members.find((member) => member.width !== first.width || member.height !== first.height)
  if (odd) {
    throw new Error(
      `${label} is a set whose members differ in size (${first.role} is ${first.width}x${first.height}, ` +
        `${odd.role} is ${odd.width}x${odd.height}); a revision reads every member as one same-size batch`,
    )
  }
  return members
}

/** Reference image bytes and measured dimensions, in manifest order. */
export async function resolveStyleImages(
  loaded: LoadedManifest,
  styleId: string,
): Promise<ResolvedStyleImage[]> {
  const style = loaded.manifest.styles[styleId]
  if (!style) throw new Error(`Unknown style "${styleId}"`)
  const out: ResolvedStyleImage[] = []
  for (const img of style.styleImages) {
    const file = path.resolve(loaded.root, img.path)
    const buf = await readFile(file)
    const metadata = imageMetadata(buf)
    if (!metadata) throw new Error(`Style image is not a readable PNG or JPEG: ${file}`)
    if (metadata.width < 1 || metadata.height < 1) {
      throw new Error(`Style image has invalid dimensions: ${file}`)
    }
    out.push({ base64: buf.toString("base64"), ...metadata })
  }
  return out
}

/** Retained for callers that only need the encoded bytes. */
export async function styleImagesBase64(loaded: LoadedManifest, styleId: string): Promise<string[]> {
  return (await resolveStyleImages(loaded, styleId)).map((img) => img.base64)
}

export { imageMetadata }

/** The character-family shape of one asset, before its parent is known. */
async function resolveCharacterShape(
  asset: Asset,
  style: Style,
  kind: ResolvedCharacter["kind"],
  files: { root: string; load: (rel: string, what: string) => Promise<{ hash: string; width: number; height: number; format: "png" | "jpeg" }> },
): Promise<ResolvedCharacter> {
  const mode = style.mode ?? "standard"
  const directions: 4 | 8 = mode === "standard" ? (style.directions ?? 8) : 8
  const proportions = asset.proportions ?? style.proportions
  const shape: ResolvedCharacter = {
    kind,
    mode,
    directions,
    template: style.template ?? "mannequin",
    ...(proportions !== undefined ? { proportions } : {}),
    ...(style.textGuidanceScale !== undefined ? { textGuidanceScale: style.textGuidanceScale } : {}),
    ...(style.isometric !== undefined ? { isometric: style.isometric } : {}),
    ...(style.enhancePrompt !== undefined ? { enhancePrompt: style.enhancePrompt } : {}),
    ...(style.styleTraits ? { styleTraits: style.styleTraits } : {}),
  }
  if (asset.concept) {
    const image = await files.load(asset.concept, "Concept image")
    shape.concept = { path: path.resolve(files.root, asset.concept), sha256: image.hash, width: image.width, height: image.height, format: image.format }
  }
  if (asset.reference) {
    // The author's own sprite, hashed so a redrawn reference makes the base
    // stale the way an edited style image does.
    const byDirection = typeof asset.reference === "string" ? { south: asset.reference } : asset.reference
    shape.reference = {}
    for (const [direction, rel] of Object.entries(byDirection)) {
      const image = await files.load(rel, `Reference sprite (${direction})`)
      shape.reference[direction as CharacterDirection] = {
        path: path.resolve(files.root, rel),
        sha256: image.hash,
        width: image.width,
        height: image.height,
        format: image.format,
      }
    }
  }
  if (asset.state) {
    shape.state = {
      paletteFromReference: asset.state.paletteFromReference,
      ...(asset.state.canvas ? { canvas: asset.state.canvas } : {}),
      ...(asset.state.paperdoll ? { paperdoll: true as const } : {}),
    }
  }
  if (asset.portrait) {
    shape.portrait = { size: asset.portrait.size, attach: asset.portrait.attach ?? true }
  }
  if (asset.animation) {
    const animationMode = asset.animation.mode ?? (asset.animation.template ? "template" : "v3")
    const pose = async (rel: string, what: string): Promise<ResolvedReferenceImage> => {
      const image = await files.load(rel, what)
      return { path: path.resolve(files.root, rel), sha256: image.hash, width: image.width, height: image.height, format: image.format }
    }
    shape.animation = {
      mode: animationMode,
      ...(asset.animation.template ? { template: asset.animation.template } : {}),
      direction: asset.animation.direction,
      frames: asset.animation.frames ?? 8,
      fps: asset.animation.fps,
      keepFirstFrame: asset.animation.keepFirstFrame,
      ...(asset.animation.clean ? { clean: true } : {}),
      ...(asset.animation.startFrame ? { startFrame: await pose(asset.animation.startFrame, "Animation start frame") } : {}),
      ...(asset.animation.endFrame ? { endFrame: await pose(asset.animation.endFrame, "Animation end frame") } : {}),
      ...(asset.animation.subject ? { subject: asset.animation.subject } : {}),
      // Set only on a pixminimax loop (the schema refuses it elsewhere), so no other spec's hash moves.
      ...(asset.animation.initialPose ? { initialPose: asset.animation.initialPose } : {}),
      ...(asset.animation.outline ? { outline: asset.animation.outline } : {}),
      ...(asset.animation.shading ? { shading: asset.animation.shading } : {}),
      ...(asset.animation.detail ? { detail: asset.animation.detail } : {}),
      ...(asset.animation.enhancePrompt !== undefined ? { enhancePrompt: asset.animation.enhancePrompt } : {}),
    }
  }
  return shape
}

/**
 * `objectPro` reuses `AssetSchema.state`/`.animation`'s character-shaped
 * schema (an object's state/animation authoring surface is a strict subset
 * of a character's), so this mirrors `resolveCharacterShape` but drops what
 * has no object equivalent: no `mode`/`template`/`proportions`/`isometric`/
 * `concept`/`styleAnchor`, since `/create-object-pro-flash` is the only base
 * path and objects have no skeleton. A `template`/`subject`/`outline`/
 * `shading`/`detail` set on an object's `animation` is rejected here rather
 * than silently dropped, since none of them reach the API for an object.
 */
/**
 * The frame counts PixelLab accepts for a `pro` object animation, by the
 * object canvas's longest side (`/objects/{id}/animations`' OpenAPI
 * description): 16 up to 64px; 4, 9 or 16 up to 128px; 9 up to 170px; none
 * above. Any other count is refused with a 400 before anything is billed.
 */
export function objectProAnimationFrames(canvas: number): number[] | null {
  if (canvas <= 64) return [16]
  if (canvas <= 128) return [4, 9, 16]
  if (canvas <= 170) return [9]
  return null
}

async function resolveObjectProShape(
  assetId: string,
  asset: Asset,
  style: Style,
  kind: ResolvedObjectPro["kind"],
  files: { root: string; load: (rel: string, what: string) => Promise<{ hash: string; width: number; height: number; format: "png" | "jpeg" }> },
): Promise<ResolvedObjectPro> {
  const directions: 1 | 8 = style.objectDirections ?? 8
  const shape: ResolvedObjectPro = {
    kind,
    directions,
    ...(style.styleTraits ? { styleTraits: style.styleTraits } : {}),
  }
  if (asset.reference) {
    // Objects rotate from one south-facing frame; other directions in a
    // reference map (a character convention) do not apply and are ignored.
    const south = typeof asset.reference === "string" ? asset.reference : asset.reference.south
    if (south) {
      const image = await files.load(south, "Reference sprite")
      shape.reference = { path: path.resolve(files.root, south), sha256: image.hash, width: image.width, height: image.height, format: image.format }
    }
  }
  if (asset.state) {
    shape.state = {
      paletteFromReference: asset.state.paletteFromReference,
      ...(asset.state.canvas ? { canvas: asset.state.canvas } : {}),
    }
  }
  if (asset.animation) {
    for (const [field, value] of Object.entries({
      template: asset.animation.template,
      subject: asset.animation.subject,
      initialPose: asset.animation.initialPose,
      outline: asset.animation.outline,
      shading: asset.animation.shading,
      detail: asset.animation.detail,
    })) {
      if (value !== undefined) {
        throw new Error(
          `assets.${assetId}: objectPro has no skeleton/template concept, so animation.${field} does not apply; ` +
            "describe the motion in the asset's own prompt instead",
        )
      }
    }
    if (asset.animation.clean !== undefined) {
      throw new Error(`assets.${assetId}: animation.clean applies to character loops; objectPro loops are not cleaned`)
    }
    // /objects/{id}/animations takes v3 and pro; PixMiniMax is wired for character loops only.
    if (asset.animation.mode === "template" || asset.animation.mode === "skeleton-v3" || asset.animation.mode === "pixminimax") {
      throw new Error(`assets.${assetId}: objectPro animations have no "${asset.animation.mode}" mode; use "v3" or "pro"`)
    }
    const pose = async (rel: string, what: string): Promise<ResolvedReferenceImage> => {
      const image = await files.load(rel, what)
      return { path: path.resolve(files.root, rel), sha256: image.hash, width: image.width, height: image.height, format: image.format }
    }
    shape.animation = {
      mode: asset.animation.mode ?? "v3",
      direction: asset.animation.direction,
      frames: asset.animation.frames ?? 8,
      fps: asset.animation.fps,
      keepFirstFrame: asset.animation.keepFirstFrame,
      ...(asset.animation.startFrame ? { startFrame: await pose(asset.animation.startFrame, "Animation start frame") } : {}),
      ...(asset.animation.endFrame ? { endFrame: await pose(asset.animation.endFrame, "Animation end frame") } : {}),
      ...(asset.animation.enhancePrompt !== undefined ? { enhancePrompt: asset.animation.enhancePrompt } : {}),
    }
  }
  return shape
}

/** The rotations a base or state writes, in output order. */
export function characterDirections(directions: 4 | 8) {
  return directions === 4 ? CHARACTER_DIRECTIONS_4 : CHARACTER_DIRECTIONS_8
}
