import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { parseHex } from "./png.ts"
import type { LockTerrainSettings, ResolvedSpec } from "./types.ts"

function normalizeHex(value: string): string {
  const { r, g, b } = parseHex(value)
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`
}

export function sha256(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex")
}

export async function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256")
    const stream = createReadStream(path)
    stream.on("data", (chunk) => hash.update(chunk))
    stream.on("error", reject)
    stream.on("end", () => resolve(hash.digest("hex")))
  })
}

/**
 * The same value with every plain object's keys in sorted order, so key order
 * a person happened to write never reaches a hash. Everything else is left
 * for `JSON.stringify` to treat exactly as before (undefined dropped, arrays
 * kept in order), which is why this is not artifacts.ts's stricter
 * `canonical`: that one rejects values a manifest's options may hold.
 */
export function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep)
  if (value === null || typeof value !== "object") return value
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return value
  const sorted: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort()) sorted[key] = sortKeysDeep((value as Record<string, unknown>)[key])
  return sorted
}

type SpecHashInput = Omit<ResolvedSpec, "specHash" | "legacySpecHash" | "root" | "outFile" | "quality" | "source" | "tags" | "remoteId">

/**
 * Identity of a spec: everything that would change the generated image.
 * Project root, `outFile`, committed `source`, and `tags` are deliberately excluded;
 * moving a checkout, renaming the destination, swapping the committed art a
 * `mount` places, or retagging should not regenerate art.
 *
 * Generator-specific parameters are hashed only where they apply, and are
 * left `undefined` otherwise so `JSON.stringify` drops the key entirely.
 * That matters: adding a field unconditionally rewrites the hash of every
 * spec in every existing lockfile, and each one then reports as `stale` and
 * invites a full regeneration of art that never changed. Adding `palette`
 * unconditionally did exactly that once already.
 */
export function specHash(
  spec: SpecHashInput,
  styleImageHashes: string[],
  providerOptionIdentity: unknown = spec.providerOptions,
  providerInputIdentity: unknown = spec.providerInputs ?? {},
): string {
  return hashSpec(spec, styleImageHashes, providerOptionIdentity, providerInputIdentity, false)
}

/**
 * The hash this spec had before provider options and inputs were hashed in
 * key-sorted form, or undefined when the two agree (options already written
 * in sorted order, or none at all). A lock entry recorded under it is
 * current, not stale: the request it describes has not changed. A spec whose
 * hash embeds another spec's (an equipped item, its loop) uses that spec's
 * legacy hash too.
 */
export function legacySpecHash(
  spec: SpecHashInput,
  styleImageHashes: string[],
  providerOptionIdentity: unknown = spec.providerOptions,
  providerInputIdentity: unknown = spec.providerInputs ?? {},
): string | undefined {
  const current = hashSpec(spec, styleImageHashes, providerOptionIdentity, providerInputIdentity, false)
  const legacy = hashSpec(spec, styleImageHashes, providerOptionIdentity, providerInputIdentity, true)
  return legacy === current ? undefined : legacy
}

/** Sets a resolved spec's `specHash`, and its `legacySpecHash` only when that differs. */
export function assignSpecHash(
  spec: SpecHashInput & { specHash?: string; legacySpecHash?: string },
  styleImageHashes: string[],
  providerOptionIdentity: unknown = spec.providerOptions,
  providerInputIdentity: unknown = spec.providerInputs ?? {},
): void {
  spec.specHash = hashSpec(spec, styleImageHashes, providerOptionIdentity, providerInputIdentity, false)
  const legacy = hashSpec(spec, styleImageHashes, providerOptionIdentity, providerInputIdentity, true)
  if (legacy === spec.specHash) delete spec.legacySpecHash
  else spec.legacySpecHash = legacy
}

function hashSpec(
  spec: SpecHashInput,
  styleImageHashes: string[],
  providerOptionIdentity: unknown,
  providerInputIdentity: unknown,
  legacy: boolean,
): string {
  // An effect is rendered from its vfx block alone: the prompt is a label,
  // and the size, view, and style knobs never reach the workbench.
  const effect = Boolean(spec.vfx)
  // Key order in a style's providerOptions or an asset's providerInputs is
  // how someone typed them, not what is generated, so it is hashed sorted.
  // `legacy` reproduces the unsorted hash older lockfiles recorded.
  const identity = (value: unknown) => (legacy ? value : sortKeysDeep(value))
  const embedded = (other: { specHash: string; legacySpecHash?: string } | undefined) =>
    legacy ? other?.legacySpecHash ?? other?.specHash : other?.specHash
  return sha256(
    JSON.stringify({
      // Preserve every existing PixelLab hash while making a provider switch
      // invalidate the spec. Older manifests implicitly mean pixellab.
      provider: spec.provider === "pixellab" ? undefined : spec.provider,
      providerOptions:
        providerOptionIdentity &&
        (typeof providerOptionIdentity !== "object" || Object.keys(providerOptionIdentity).length > 0)
          ? identity(providerOptionIdentity)
          : undefined,
      providerInputs:
        providerInputIdentity &&
        (typeof providerInputIdentity !== "object" || Object.keys(providerInputIdentity).length > 0)
          ? identity(providerInputIdentity)
          : undefined,
      generator: spec.generator,
      prompt: effect ? undefined : spec.prompt,
      width: effect ? undefined : spec.width,
      height: effect ? undefined : spec.height,
      view: effect ? undefined : spec.view,
      outline: effect ? undefined : spec.outline ?? null,
      shading: effect ? undefined : spec.shading ?? null,
      detail: effect ? undefined : spec.detail ?? null,
      seed: effect ? undefined : spec.seed ?? null,
      palette: effect ? undefined : spec.palette,
      // `imagePro` only, and absent unless the style sets them.
      paletteName: spec.paletteName,
      maxColors: spec.maxColors,
      // `noBackground` only reaches the wire for pixflux and uiAsset; the
      // tile fields are undefined for every other generator. `tileSize` is
      // intentionally absent; width/height are derived from it, so it is
      // already covered.
      noBackground:
        spec.generator === "pixflux" || spec.generator === "uiAsset" || spec.generator === "uiElement" ||
          spec.provider !== "pixellab"
          ? spec.noBackground
          : undefined,
      tileType: spec.tileType,
      tileView: spec.tileView,
      tileFeature: spec.tileFeature,
      // `tiles` shape options added in November 2026, each only when set.
      buildingRoofProfile: spec.buildingRoofProfile,
      tileElevation: spec.tileElevation,
      tileStepSlope: spec.tileStepSlope,
      tileBoundaryAmplitude: spec.tileBoundaryAmplitude,
      tileBoundarySeed: spec.tileBoundarySeed,
      outlineMode: spec.outlineMode,
      isometricTileSize: spec.isometricTileSize,
      isometricTileShape: spec.isometricTileShape,
      uiPieces: spec.uiPieces,
      uiElements: spec.uiElements,
      uiColorPalette: spec.uiColorPalette,
      // The older terrain knobs (terrainMode, terrainTransitionSize, and the
      // rest) were never part of this hash, and adding them now would make
      // every existing terrain entry stale; terrainSettings below records
      // them per entry instead. The Pro shape controls added after them are
      // identity, each only when set.
      terrainRoundness: spec.terrainRoundness,
      terrainBoundaryAmplitude: spec.terrainBoundaryAmplitude,
      terrainBoundarySeed: spec.terrainBoundarySeed,
      terrainStepSlope: spec.terrainStepSlope,
      terrainConnectDiagonals: spec.terrainConnectDiagonals,
      // Added after the fields above, each only when set, so no terrain entry
      // written before them changes hash. The walkable flags change no pixel
      // and are deliberately not here.
      terrainShapeSeed: spec.terrainShapeSeed,
      terrainSideWallThickness: spec.terrainSideWallThickness,
      terrainSideWallPlacement: spec.terrainSideWallPlacement,
      terrainEnhance: spec.terrainEnhance,
      // Absent unless a pixflux style sets it, so every older hash stands.
      textGuidanceScale: spec.textGuidanceScale,
      subjectDirection: spec.subjectDirection,
      isometric: spec.isometric,
      backgroundRemoval: spec.backgroundRemoval,
      terrainPlatformThickness: spec.terrainPlatformThickness,
      // Reference images enter as their bytes' hashes, never their paths.
      // The starting image by its bytes, with its strength only when set.
      initImage: spec.initImage ? { sha256: spec.initImage.sha256, strength: spec.initImage.strength } : undefined,
      terrainReferences: spec.terrainReferences && Object.keys(spec.terrainReferences).length
        ? Object.fromEntries(
            (["lower", "upper", "transition"] as const).flatMap((side) => {
              const reference = spec.terrainReferences![side]
              return reference ? [[side, reference.sha256]] : []
            }),
          )
        : undefined,
      // "top-down" is the default and draws the same set as leaving it out.
      terrainOrientation: spec.terrainOrientation === "sidescroller" ? spec.terrainOrientation : undefined,
      // Which set and which of its terrains, not that terrain's id: the id
      // is in the lockfile, and the plan compares it there (like a mirror).
      terrainConnect: spec.terrainConnect
        ? Object.fromEntries(
            (["lower", "upper"] as const).flatMap((side) => {
              const link = spec.terrainConnect![side]
              return link ? [[side, { of: link.assetId, terrain: link.terrain }]] : []
            }),
          )
        : undefined,
      // Scene and mask enter as their bytes' hashes, never their paths.
      scene: spec.scene
        ? {
            image: spec.scene.sha256,
            placement: spec.scene.placement.type === "mask"
              ? { type: "mask", mask: spec.scene.placement.sha256 }
              : spec.scene.placement,
          }
        : undefined,
      styleTraits: spec.styleTraits,
      styleImages: styleImageHashes,
      // A character family: the engine and rotations of a base, the parent's
      // generated bytes for a state or animation (so a regenerated parent
      // makes its children stale), and each shape's own settings.
      character: spec.character
        ? {
            kind: spec.character.kind,
            mode: spec.character.mode,
            directions: spec.character.directions,
            template: spec.character.template,
            parent: spec.character.parentAssetId,
            parentSha256: spec.character.parentSha256 ?? null,
            // Which loop leads, not its group: the group is in the lockfile,
            // and the plan compares it there. Absent for every loop that
            // shares nothing, so no existing hash moves.
            motionFrom: spec.character.motionLeader?.assetId,
            state: spec.character.state,
            // Pose images enter as their hashes, never their paths.
            animation: spec.character.animation
              ? {
                  ...spec.character.animation,
                  // Applied to downloaded bytes and tracked by the lock's
                  // `postprocess` record, so it is not part of what is generated.
                  clean: undefined,
                  startFrame: spec.character.animation.startFrame?.sha256,
                  endFrame: spec.character.animation.endFrame?.sha256,
                }
              : undefined,
            // Absent keys keep the hashes of manifests that never set these.
            proportions: spec.character.proportions,
            textGuidanceScale: spec.character.textGuidanceScale,
            isometric: spec.character.isometric,
            enhancePrompt: spec.character.enhancePrompt,
            styleTraits: spec.character.styleTraits,
            reference: spec.character.reference
              ? Object.fromEntries(Object.entries(spec.character.reference).map(([direction, image]) => [direction, image.sha256]))
              : undefined,
            concept: spec.character.concept?.sha256,
            styleAnchor: spec.character.styleAnchor
              ? { of: spec.character.styleAnchor.assetId, sha256: spec.character.styleAnchor.sha256 }
              : undefined,
            // The parent's own bytes come from its recorded outputs; the plan
            // compares those directly (like a mirror), so only the choice of
            // parent, the reference image's bytes, and any extra guidance
            // are identity here.
            // A layer's sources' bytes are compared in the plan, like an
            // outfit's; which assets, in which order, and how the sheet is
            // prepared are identity here. The prompt is hashed with the spec.
            layer: spec.character.layer
              ? {
                  of: spec.character.layer.sources.map((source) => source.assetId),
                  mask: spec.character.layer.mask?.sha256,
                  keyed: spec.character.layer.keyed?.sha256,
                  skin: spec.character.layer.skin?.map(normalizeHex),
                  key: spec.character.layer.key ? normalizeHex(spec.character.layer.key) : undefined,
                  // Omitted unless set so a layer made before it existed keeps its identity.
                  cover: spec.character.layer.cover,
                  clean: spec.character.layer.clean,
                  columns: spec.character.layer.columns,
                  // Omitted at their defaults so a layer made before these existed keeps its identity.
                  region: spec.character.layer.region === "body" ? undefined : spec.character.layer.region,
                  padding: spec.character.layer.padding || undefined,
                  // Which layer it follows and which of its frames guide it; the
                  // anchor's own bytes are compared in the plan, like a source's.
                  anchor: spec.character.layer.anchor
                    ? { of: spec.character.layer.anchor.assetId, frames: spec.character.layer.anchor.frames }
                    : undefined,
                  // On a drawn layer the offset is post-processing, re-applied by fetch; on a
                  // held item it is where the item sits, which is identity.
                  offset: spec.character.layer.attach ? spec.character.layer.offset : undefined,
                  // A held item's identity is its files' bytes and how it is placed.
                  attach: spec.character.layer.attach
                    ? {
                        item: spec.character.layer.attach.item.map((file) => [file.direction, file.sha256]),
                        anchors: spec.character.layer.attach.anchors.sha256,
                        joint: spec.character.layer.attach.joint,
                        grip: spec.character.layer.attach.grip,
                        // Omitted at 1 so an item placed before scale existed keeps its identity.
                        scale: spec.character.layer.attach.scale === 1 ? undefined : spec.character.layer.attach.scale,
                        tilt: spec.character.layer.attach.tilt,
                        lean: spec.character.layer.attach.lean,
                        depth: spec.character.layer.attach.depth,
                        grasp: spec.character.layer.attach.grasp?.radius,
                      }
                    : undefined,
                }
              : undefined,
            // An item put on a loop is drawn from that item and that loop as
            // PixelLab holds them, so both specs' identities are its own.
            equipment: spec.character.equipment
              ? {
                  slot: spec.character.equipment.slot,
                  taken: spec.character.equipment.taken,
                  item: spec.character.equipment.item
                    ? { of: spec.character.equipment.item.assetId, spec: embedded(spec.character.equipment.item.spec) }
                    : undefined,
                  loop: spec.character.equipment.item ? embedded(spec.character.parentSpec) : undefined,
                }
              : undefined,
            outfit: spec.character.outfit
              ? {
                  of: spec.character.parentAssetId,
                  reference: spec.character.outfit.reference.sha256,
                  additionalInstructions: spec.character.outfit.additionalInstructions,
                }
              : undefined,
          }
        : undefined,
      // An objectPro family: same shape as character above, minus the
      // fields it has none of (mode/template/proportions/isometric/concept/
      // styleAnchor) — see ResolvedObjectPro.
      objectPro: spec.objectPro
        ? {
            kind: spec.objectPro.kind,
            directions: spec.objectPro.directions,
            parent: spec.objectPro.parentAssetId,
            parentSha256: spec.objectPro.parentSha256 ?? null,
            state: spec.objectPro.state,
            animation: spec.objectPro.animation
              ? {
                  ...spec.objectPro.animation,
                  startFrame: spec.objectPro.animation.startFrame?.sha256,
                  endFrame: spec.objectPro.animation.endFrame?.sha256,
                }
              : undefined,
            styleTraits: spec.objectPro.styleTraits,
            reference: spec.objectPro.reference?.sha256,
          }
        : undefined,
      // A recipe and a local sprite enter as their contents' hashes, never
      // their paths; the My effects name is not identity. `description` and
      // `artist` exist only for the paid VFX artist and stay absent for a
      // workbench effect, so its hash is the one it always had.
      vfx: spec.vfx
        ? {
            preset: spec.vfx.preset,
            recipe: spec.vfx.recipe?.sha256,
            parts: spec.vfx.parts,
            fps: spec.vfx.fps,
            sprite: spec.vfx.sprite
              ? "reference" in spec.vfx.sprite ? spec.vfx.sprite.reference : spec.vfx.sprite.sha256
              : undefined,
            description: spec.vfx.description,
            artist: spec.vfx.description ? spec.vfx.artist : undefined,
            // Absent for a still sprite, so every effect made before strips
            // existed keeps its hash.
            spriteFrames: spec.vfx.spriteFrames,
            spriteFps: spec.vfx.spriteFps,
          }
        : undefined,
      // A mirror's bytes come from its source's recorded outputs; the plan
      // compares those directly, so only the choice of source is identity.
      mirror: spec.mirror ? { of: spec.mirror.sourceAssetId } : undefined,
      // A derived asset's identity is its transform and what it reads: the
      // file source by its bytes' hash, an asset source by id (the plan
      // compares that asset's current output with the one recorded).
      derive: spec.derive
        ? {
            transform: spec.derive.transform,
            map: spec.derive.map
              ? Object.entries(spec.derive.map)
                  .map(([from, to]) => [normalizeHex(from), normalizeHex(to)])
                  .sort(([a], [b]) => a!.localeCompare(b!))
              : undefined,
            palette: spec.derive.palette?.map(normalizeHex),
            degrees: spec.derive.degrees,
            hue: spec.derive.hue,
            saturation: spec.derive.saturation,
            brightness: spec.derive.brightness,
            width: spec.derive.width,
            height: spec.derive.height,
            mode: spec.derive.transform === "scale" ? spec.derive.mode ?? "nearest" : undefined,
            skin: spec.derive.skin?.map(normalizeHex),
            key: spec.derive.key ? normalizeHex(spec.derive.key) : undefined,
            tolerance: spec.derive.tolerance,
            reference: spec.derive.reference?.map((still) => still.sha256),
            from: spec.derive.source.kind === "asset" ? spec.derive.source.assetId : undefined,
            fileSha256: spec.derive.source.kind === "file" ? spec.derive.source.sha256 : undefined,
          }
        : undefined,
      // An external asset: the builder text and each declared input's path
      // and bytes. The built file itself is checked by the plan.
      external: spec.external
        ? { builder: spec.external.builder, inputs: spec.external.inputs.length ? spec.external.inputs : undefined }
        : undefined,
      // The whole group's ordered descriptions, not just this asset's own —
      // any sibling's prompt changing, or a member being added or removed,
      // must mark every member stale together, since they all ride on one
      // submitted job with no way to amend it after the fact.
      batch: spec.batch ? { role: spec.batch.role, itemDescriptions: spec.batch.itemDescriptions, index: spec.batch.index } : undefined,
      revision: spec.revision
        ? {
            mode: spec.revision.mode,
            from: spec.revision.sourceAssetId,
            fromStyle: spec.revision.sourceStyleId,
            sourceSha256: spec.revision.sourceSha256,
            maskSha256: spec.revision.maskSha256,
            strength: spec.revision.strength,
            numColors: spec.revision.numColors,
            paletteImageSha256: spec.revision.paletteImageSha256,
            dithering: spec.revision.dithering,
            ditheringStrength: spec.revision.ditheringStrength,
            frames: spec.revision.frames,
            fps: spec.revision.fps,
            lastFrameSha256: spec.revision.lastFrameSha256,
            direction: spec.revision.direction,
            enhancePrompt: spec.revision.enhancePrompt,
            keypointsSha256: spec.revision.keypointsSha256,
            skeletonTemplate: spec.revision.skeletonTemplate,
            // Only when set, so revisions made before it keep their hash.
            writeMotionFrames: spec.revision.writeMotionFrames,
            description: spec.revision.description,
            removalTask: spec.revision.removalTask,
            convention: spec.revision.convention,
            // Each only when set, so normal-map revisions made before them keep their hash.
            normalMapMode: spec.revision.normalMapMode,
            normalMapKind: spec.revision.normalMapKind,
            normalMapStrength: spec.revision.normalMapStrength,
            outlineRounding: spec.revision.outlineRounding,
            partShapes: spec.revision.partShapes,
            surfaceDetail: spec.revision.surfaceDetail,
            detailSoftness: spec.revision.detailSoftness,
            driftThreshold: spec.revision.driftThreshold,
            subjectDescription: spec.revision.subjectDescription,
            initialPose: spec.revision.initialPose,
            engine: spec.revision.engine,
          }
        : undefined,
    }),
  )
}

/**
 * What a terrain set's request carries that specHash leaves out, recorded on
 * its lock entry at submit and compared by the plan. Each key is present
 * only when the manifest sets it: an explicitly written API default (say
 * `terrainMode: "standard"`) counts as a change from leaving it out, the
 * way specHash treats every other written default. The descriptions are
 * the prompt wrapped in the style's prefix and suffix, which the prompt in
 * specHash does not include. `terrainTileSize` is absent because width and
 * height already hash it. Undefined for every other generator, so their
 * entries never gain the key.
 */
export function terrainSettings(spec: ResolvedSpec): LockTerrainSettings | undefined {
  if (spec.generator !== "terrain") return undefined
  const settings: LockTerrainSettings = {
    terrainMode: spec.terrainMode,
    terrainShapeStyle: spec.terrainShapeStyle,
    terrainSpreadX: spec.terrainSpreadX,
    terrainSlopeSize: spec.terrainSlopeSize,
    terrainRaggedness: spec.terrainRaggedness,
    terrainTransitionSize: spec.terrainTransitionSize,
    terrainView: spec.terrainView,
    terrainLowerDescription: spec.terrainLowerDescription,
    terrainUpperDescription: spec.terrainUpperDescription,
    terrainTransitionDescription: spec.terrainTransitionDescription,
  }
  return Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined))
}
