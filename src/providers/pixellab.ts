import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { randomUUID } from "node:crypto"
import os from "node:os"
import path from "node:path"
import { readZip } from "../zip.ts"
import { PixelLabClient, PixelLabError, clientFromEnv, type PixelLabClientOptions, type Base64Image, type PixelLabEquipment, type TargetPaletteArg, type ProFlashCostOperation, type PixelLabCharacter, type PixelLabObject, type PixelLabUsage } from "../client.ts"
import { sha256 } from "../hash.ts"
import { mcpClientFromEnv, PixelLabMcpClient } from "../pixellab-mcp.ts"
import {
  parseVfxArtistResult,
  readSavedVfxRecipe,
  runVfxWorkbench,
  sliceVfxSheet,
  VFX_ARTIST_MAX_SPRITE,
  vfxArtistCeiling,
  vfxArtistFrameFacts,
  vfxArtistQuote,
  vfxArtistSprite,
  vfxJobFailure,
  vfxRecipeSha256,
  type VfxExport,
} from "../pixellab-vfx.ts"
import { shouldPersistSourceUrl } from "../source-url.ts"
import { imageMetadata } from "../media.ts"
import { normalMapCost, NORMAL_MAP_MAX_FRAMES, normalMapResultPng, normalMapSizeProblem } from "../pixellab-utils.ts"
import { isDirection } from "../attach.ts"
import { buildLayerSheet, cutGraspFrames, cutLayerFrames, graspSheet, redrawSheet, LAYER_SHEET_MAX_SIDE, type LayerFrame, type LayerRegion, type LayerSheet } from "../paperdoll.ts"
import { placeHeldFrames } from "../pipeline/attach.ts"
import { decodePng, joinStripPng, paletteSwatch, splitStripPng } from "../png.ts"
import {
  CHARACTER_DIRECTIONS_4,
  CHARACTER_DIRECTIONS_8,
  MEMBER_SET_REVISION_MODES,
  PRO_TIER_PRICES,
  candidateCount,
  uiElementCandidateCount,
  pixMiniMaxCost,
  generationCost,
  proTierCost,
  type CharacterDirection,
  type Generator,
  type ResolvedCharacter,
  type ResolvedReferenceImage,
  type ResolvedSpec,
  type ResolvedStyleImage,
  type RevisionMode,
} from "../types.ts"
import type {
  BalanceInfo,
  ProviderCallOptions,
  BilledAmount,
  CostEstimate,
  JobState,
  OutputSource,
  PollContext,
  Provider,
  RateLimit,
  RefreshContext,
  RemoteAsset,
  RemoteCharacter,
  RemoteCharacterDetail,
  SubmitContext,
} from "../provider.ts"

/**
 * PixelLab, the reference implementation.
 *
 * All PixelLab-specific knowledge lives here: the three generators and their
 * very different pricing, the review/candidate flow, the fact that a map
 * object's job record expires while its image does not, and that pixflux
 * returns bytes inline instead of a job id.
 */
/**
 * Where a generation can be opened in the PixelLab web app, for a look or
 * for a hand edit in its built-in editor, after which `pixelkiln fetch
 * --refresh` pulls the changed bytes back down. A `map` or `1dir` object has
 * a page at `/create-object/<id>`; a tile set at `/maps/tiles/<set id>` (a
 * chosen variation records `<set id>#<index>`, and the page is the set's). A
 * `character` object has a page at `/create-character/<character id>` (a
 * state or animation records `<character id>#<group id>`, and the page is
 * the character's, since neither has a page of its own). pixflux returns an
 * inline image and keeps no object to open.
 */
export function pixelLabObjectUrl(generator: Generator, objectId: string | null): string | null {
  if (!objectId) return null
  if (generator === "map" || generator === "1dir") {
    return `https://www.pixellab.ai/create-object/${encodeURIComponent(objectId)}`
  }
  if (generator === "tiles") {
    const setId = objectId.split("#")[0]!
    return setId ? `https://www.pixellab.ai/maps/tiles/${encodeURIComponent(setId)}` : null
  }
  if (generator === "character") {
    const characterId = objectId.split("#")[0]!
    return characterId ? `https://www.pixellab.ai/create-character/${encodeURIComponent(characterId)}` : null
  }
  // A rendered effect records its My effects id, which opens with its sliders.
  if (generator === "vfx") return `https://pixellab.ai/create-vfx?effect=${encodeURIComponent(objectId)}`
  return null
}

/**
 * A completed background job's `usage`, as `billed` on the lock entry.
 *
 * Confirmed live (docs/ENDPOINTS.md, "Limits and billing") for a `map`
 * object and a standard character base: `GET /background-jobs/{id}` carries
 * `usage` once the job is `completed`, in the same `{type, generations|usd}`
 * shape the synchronous endpoints already return inline. Absent, null, or an
 * unrecognized `type` all mean "not known"; the submit-time `cost` estimate
 * is what a wave budget still spends against.
 */
/**
 * PixelLab's quote for a `vfx` description, a new effect every time. The
 * sprite's size picks the tier; a sprite that is another asset's output not
 * drawn yet has no size, so it is priced at the top (512px) tier.
 */
function vfxArtistSpecQuote(spec: ResolvedSpec): number {
  const sprite = spec.vfx?.sprite
  const frames = spec.vfx?.spriteFrames ?? 1
  const side = !sprite
    ? "none"
    : "file" in sprite && sprite.width != null && sprite.height != null
      ? Math.max(Math.ceil(sprite.width / frames), sprite.height)
      : "unknown"
  return vfxArtistQuote(spec.vfx?.artist ?? "lite", side, false, frames > 1)
}

/** A workbench export's spritesheet and atlas URLs, from its download folder and file names. */
function workbenchVfxUrls(exported: Pick<VfxExport, "downloadBase" | "files">): { sheet: string; atlas?: string } {
  const sheetFile = exported.files.find((file) => /\.png$/i.test(file))
  const atlasFile = exported.files.find((file) => /\.json$/i.test(file))
  if (!sheetFile) throw new Error(`PixelLab's vfx export listed no spritesheet: ${exported.files.join(", ")}`)
  return {
    sheet: `${exported.downloadBase}${encodeURIComponent(sheetFile)}`,
    ...(atlasFile ? { atlas: `${exported.downloadBase}${encodeURIComponent(atlasFile)}` } : {}),
  }
}

function billedFromUsage(usage: PixelLabUsage | null | undefined): BilledAmount | null {
  if (!usage) return null
  if (usage.type === "usd" || (usage.type === undefined && typeof usage.usd === "number")) {
    return typeof usage.usd === "number" ? { amount: usage.usd, unit: "usd" } : null
  }
  if (typeof usage.generations === "number") return { amount: usage.generations, unit: "generations" }
  return null
}

/**
 * The cost PixelLab charges for one character-family asset, in generations.
 *
 * A standard base is a flat 1. A v3 base is Pixen's 1 plus the rotation
 * pass, `ceil(s*s*8 / 65536)`; a pro-flash base is its image tier plus the
 * same rotation pass. Pro bases, every state, and a portrait are priced by
 * the Pro character tier (`proCharacterTierCost`), 10 to 25 by the canvas's
 * longest side since PixelLab's October 2026 price cut (20 to 40 before);
 * PixelLab resolves the exact tier when the job runs and reserves against
 * the floor, so this reports the tier the canvas lands in (a 16px portrait billed exactly the then 20-generation
 * floor live; docs/ENDPOINTS.md, "Characters, measured"). A template
 * animation is 1 per direction; a v3 animation scales with canvas and
 * frames, `ceil(w*h*frames / 65536)`; a pixminimax animation follows
 * PixelLab's published PixMiniMax table through `pixMiniMaxCost`, the same
 * table the `animate-pixminimax` revision is priced by; a pro animation is
 * the same Pro tier.
 */
export function characterCost(spec: ResolvedSpec): number {
  const character = spec.character
  if (!character) return generationCost(spec.width, spec.height, "1dir")
  const px = spec.width * spec.height
  if (character.kind === "animation") {
    const animation = character.animation!
    if (animation.mode === "template") return 1
    // PixelLab documents 2-4 by the template's frame count, which is not
    // known offline; the top of the range keeps --budget a ceiling. A
    // sentence loop (no template) measured exactly 3 for 8 frames at 64px;
    // it keeps the same ceiling.
    if (animation.mode === "skeleton-v3") return 4
    if (animation.mode === "v3") return Math.max(1, Math.ceil((px * animation.frames) / 65536))
    // PixelLab prices this route and `/animate-pixminimax` by the same
    // upscaled-canvas table. Not yet billed through PixelKiln on this route;
    // a 256px, 16-frame loop made through PixelLab's MCP cost 2, which the
    // table reads exactly (docs/ENDPOINTS.md).
    if (animation.mode === "pixminimax") {
      // The clip is drawn on the start frame's canvas when one is given. The
      // table is not monotonic in size (just above a step is cheaper), so the
      // dearer of the two readings keeps --budget a ceiling.
      const start = animation.startFrame
      return Math.max(
        pixMiniMaxCost(spec.width, spec.height, animation.frames, animation.enhancePrompt),
        start ? pixMiniMaxCost(start.width, start.height, animation.frames, animation.enhancePrompt) : 0,
      )
    }
    return proCharacterTierCost(spec.width, spec.height)
  }
  if (character.kind === "state" && character.state?.paperdoll) {
    // The bare state bills like any state (10 at 64px, measured), and the
    // take-apart that follows it on its own bills again: 18 for six items at
    // 64px, measured once in December 2026. Nothing quotes it beforehand, so
    // three times the state's tier stands in for it as a ceiling.
    return proCharacterTierCost(spec.width, spec.height) * 4
  }
  if (character.kind === "state" || character.kind === "portrait") return proCharacterTierCost(spec.width, spec.height)
  if (character.kind === "equipment") return equipmentCost(spec)
  if (character.kind === "outfit") {
    // Measured once, live: a 2-frame, 92x92 job billed 20 (docs/ENDPOINTS.md,
    // "Characters, measured"), the floor of the 1dir tier that number would
    // otherwise be nowhere near (92x92 alone tiers at the top). Not yet
    // measured at other frame counts or canvases, so this is a floor, not a
    // formula; `billed` reports the real amount once a job completes. The
    // floor itself fell from 20 to 10 in PixelLab's October 2026 Pro cut.
    return PRO_TIER_PRICES[0]
  }
  if (character.kind === "layer") {
    // One /inpaint-v3 call over the whole sheet, priced by the sheet's
    // canvas (10, 15 or 25). The sheet is cut to the frames' own opaque
    // bounds, which are bytes the plan does not read, so this is the top
    // tier: a ceiling for --budget. `billed` reports the real amount.
    return PRO_TIER_PRICES[2]
  }
  if (character.mode === "standard") return 1
  if (character.mode === "v3") {
    // PixelLab's documented pricing: from text, the drawn south sprite (1)
    // plus the rotations; from the author's own sprite, the rotations alone,
    // on that sprite's canvas.
    const south = character.reference?.south
    if (south) return Math.max(1, Math.ceil((south.width * south.height * 8) / 65536))
    return 1 + Math.max(1, Math.ceil((px * 8) / 65536))
  }
  if (character.mode === "pro-flash") {
    // From a sprite, the canvas is the sprite's, padded square; only the rotations are billed.
    const south = character.reference?.south
    return south ? proFlashCharacterCost(south.width, south.height, true) : proFlashCharacterCost(spec.width, spec.height, false)
  }
  return proCharacterTierCost(spec.width, spec.height)
}

/**
 * What an equipment asset is planned at. PixelLab quotes each paid step for
 * free (`estimate`), and submit refuses a quote above this figure, so it is a
 * ceiling the run cannot exceed:
 *
 * - An item taken from a paperdoll base's outfit: 0 (the take-apart paid).
 * - A drawn item: four fifths of the Pro character tier of the canvas (8 at
 *   64px). Measured at 64px, December 2026: a helmet three times and full
 *   trousers once, each quoted and billed 6.
 * - An item put on a loop: the same, for every 8 frames. Measured: 9 for a
 *   two-direction, 8-frame walk at 100px (4.5 a direction); 6 for one
 *   direction of an 8-frame walk at 96px; 6 for each cloth item on one
 *   direction of a 6-frame walk at 100px, sixteen times; 0 for a helmet,
 *   which PixelLab moves with the frames instead of drawing.
 *
 * The canvas a head, hair, or back item grows to (100px) is not known when
 * planning, so the tier is the planned canvas's; at 64px it is 10, and the
 * ceiling 8 is still above every price measured at 100px.
 */
export function equipmentCost(spec: ResolvedSpec): number {
  const equipment = spec.character?.equipment
  if (!equipment || equipment.taken) return 0
  const ceiling = Math.ceil(proCharacterTierCost(spec.width, spec.height) * 0.8)
  if (!equipment.item) return ceiling
  return ceiling * Math.max(1, Math.ceil((spec.character!.animation?.frames ?? 8) / 8))
}

/**
 * The Pro character tier, by the canvas's longest side: 10 up to 85px, 15 up
 * to 113px, 25 up to 128px (PixelLab's MCP description of `create_character`
 * mode pro). It prices a pro base, every state and portrait, and a `pro`
 * loop. Measured November 2026 at 64px: a pro base, its state, and a `pro`
 * loop each billed exactly 10. The `1dir` area tiers this replaced read a
 * 64×64 canvas as 25.
 */
export function proCharacterTierCost(width: number, height: number): number {
  const side = Math.max(width, height)
  if (side <= 85) return PRO_TIER_PRICES[0]
  if (side <= 113) return PRO_TIER_PRICES[1]
  return PRO_TIER_PRICES[2]
}

/**
 * Pro Flash prices the south image and the v3 rotations separately; the
 * rotation pass is v3's formula on the square canvas the sprite is padded
 * to, and the image is a size tier read from PixelLab's cost endpoint in
 * September 2026 (5 up to 96px, 6 up to 208px, 9 beyond). A base drawn
 * from the author's own sprite pays the rotations only.
 */
export function proFlashCharacterCost(width: number, height: number, fromReference: boolean): number {
  const side = Math.max(32, Math.ceil(Math.max(width, height) / 4) * 4)
  const rotations = Math.max(1, Math.ceil((side * side * 8) / 65536))
  if (fromReference) return rotations
  return proFlashImageCost(side, side) + rotations
}

/**
 * One Pro Flash image (create, edit, or inpaint), by its longer side: 5
 * generations up to 96px, 6 up to 208px, 9 beyond. Read from PixelLab's own
 * `/pro-flash/cost` quotes in September 2026 (32 and 64px create quoted 5,
 * 256px 9, a 128px inpaint 6), which PixelLab itself calls provisional; the
 * billed amount on a finished job is what the lock records.
 */
export function proFlashImageCost(width: number, height: number): number {
  const side = Math.max(width, height)
  return side <= 96 ? 5 : side <= 208 ? 6 : 9
}

/** What `/pro-flash/cost` is asked for one spec, and which part of its answer the spec pays. */
export interface ProFlashQuoteQuery {
  operation: ProFlashCostOperation
  width: number
  height: number
  nDirections?: number
  /** A base drawn from the author's own sprite pays the rotations alone. */
  part: "total" | "rotations"
}

/**
 * The Pro Flash quote a spec is priced by, or null for a spec PixelLab does
 * not draw on its Pro Flash model. Follows the same paths the offline
 * estimate does: `imageProFlash` stills, pro-flash edits and inpaints, and
 * pro-flash character and objectPro bases. A mirror is made locally and
 * never quoted.
 */
export function proFlashQuoteQuery(spec: ResolvedSpec): ProFlashQuoteQuery | null {
  if (spec.provider !== "pixellab" || spec.mirror) return null
  if (spec.revision) {
    if (spec.revision.engine !== "pro-flash") return null
    return {
      operation: spec.revision.mode === "inpaint" ? "inpaint" : "edit",
      width: spec.revision.sourceWidth ?? spec.width,
      height: spec.revision.sourceHeight ?? spec.height,
      part: "total",
    }
  }
  if (spec.generator === "imageProFlash") return { operation: "create", width: spec.width, height: spec.height, part: "total" }
  const character = spec.character
  if (spec.generator === "character" && character?.kind === "base" && character.mode === "pro-flash") {
    const south = character.reference?.south
    return south
      ? { operation: "character", width: south.width, height: south.height, nDirections: 8, part: "rotations" }
      : { operation: "character", width: spec.width, height: spec.height, nDirections: 8, part: "total" }
  }
  const object = spec.objectPro
  if (spec.generator === "objectPro" && object?.kind === "base") {
    const south = object.reference
    return south
      ? { operation: "object", width: south.width, height: south.height, nDirections: object.directions, part: "rotations" }
      : { operation: "object", width: spec.width, height: spec.height, nDirections: object.directions, part: "total" }
  }
  return null
}

/**
 * Live Pro Flash prices for specs, from PixelLab's free cost endpoint. Each
 * distinct question is asked once per `ttlMs` (a draft is re-priced on
 * every keystroke), and a failed answer is forgotten so the next try asks
 * again. Returns null for a spec that has no Pro Flash quote.
 */
export function createProFlashQuoter(
  client: Pick<PixelLabClient, "proFlashCost">,
  opts: { ttlMs?: number; timeoutMs?: number; now?: () => number } = {},
): (spec: ResolvedSpec) => Promise<number | null> {
  const ttl = opts.ttlMs ?? 10 * 60_000
  const timeoutMs = opts.timeoutMs ?? 5_000
  const now = opts.now ?? Date.now
  const cache = new Map<string, { at: number; answer: ReturnType<PixelLabClient["proFlashCost"]> }>()
  return async (spec) => {
    const query = proFlashQuoteQuery(spec)
    if (!query) return null
    const key = `${query.operation}:${query.width}x${query.height}:${query.nDirections ?? ""}`
    let hit = cache.get(key)
    if (!hit || now() - hit.at > ttl) {
      // A price is a courtesy to the form; never let a slow answer hold it up.
      let timer: ReturnType<typeof setTimeout> | undefined
      const answer = Promise.race([
        client.proFlashCost({
          operation: query.operation,
          width: query.width,
          height: query.height,
          ...(query.nDirections !== undefined ? { nDirections: query.nDirections } : {}),
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`PixelLab's Pro Flash quote did not answer within ${timeoutMs / 1000}s`)), timeoutMs)
        }),
      ]).finally(() => clearTimeout(timer))
      hit = { at: now(), answer }
      cache.set(key, hit)
      answer.catch(() => { if (cache.get(key) === hit) cache.delete(key) })
    }
    const quote = await hit.answer
    if (query.part === "total") return quote.total
    if (quote.rotations === null) throw new Error("PixelLab's Pro Flash quote gave no rotations figure for a base drawn from a sprite")
    return quote.rotations
  }
}

/** The name PixelKiln gives an animation upstream, so a re-roll can find and replace it. */
export function characterAnimationName(spec: Pick<ResolvedSpec, "styleId" | "assetId">): string {
  return `pixelkiln:${spec.styleId}/${spec.assetId}`
}

/** Same name PixelKiln gives an objectPro animation upstream, so a re-roll can find it. */
export function objectAnimationName(spec: Pick<ResolvedSpec, "styleId" | "assetId">): string {
  return `pixelkiln:${spec.styleId}/${spec.assetId}`
}

/**
 * `/create-object-pro-flash`'s own image/rotation pricing has not been
 * measured against a live account -- this assumes it is identical to
 * `proFlashCharacterCost`'s measured formula (the request bodies are
 * near-identical, minus `template_id`), parameterized by `directions` (1 or
 * 8) rather than character's fixed 8, since a 1-direction object only pays
 * for one rotation.
 */
export function proFlashObjectCost(width: number, height: number, directions: 1 | 8, fromReference: boolean): number {
  const side = Math.max(32, Math.ceil(Math.max(width, height) / 4) * 4)
  const rotations = Math.max(1, Math.ceil((side * side * directions) / 65536))
  if (fromReference) return rotations
  const image = side <= 96 ? 5 : side <= 208 ? 6 : 9
  return image + rotations
}

/** Same shape as `characterCost`, minus the modes/template concept objects have none of. */
export function objectProCost(spec: ResolvedSpec): number {
  const object = spec.objectPro
  if (!object) return generationCost(spec.width, spec.height, "1dir")
  const px = spec.width * spec.height
  if (object.kind === "animation") {
    const animation = object.animation!
    if (animation.mode === "pro") return generationCost(spec.width, spec.height, "1dir")
    return Math.max(1, Math.ceil((px * animation.frames) / 65536))
  }
  if (object.kind === "state") return generationCost(spec.width, spec.height, "1dir")
  const south = object.reference
  return south ? proFlashObjectCost(south.width, south.height, object.directions, true) : proFlashObjectCost(spec.width, spec.height, object.directions, false)
}

/**
 * `/animate-with-skeleton-v3`'s own documented anchors (its MCP tool
 * schema): 3 frames = 2 generations, 8 = 3, 15 = 4. No in-between value is
 * confirmed live, so this piecewise-linearly interpolates between the
 * nearest two anchors — closer to the real (unknown) curve than a flat
 * per-bucket tier would be, without claiming precision this codebase
 * doesn't have. Never called below 3 or above 15; both ends are exact.
 */
function animateSkeletonCost(frames: number): number {
  const anchors: Array<[frames: number, generations: number]> = [[3, 2], [8, 3], [15, 4]]
  for (let i = 0; i < anchors.length - 1; i++) {
    const [lowFrames, lowCost] = anchors[i]!
    const [highFrames, highCost] = anchors[i + 1]!
    if (frames >= lowFrames && frames <= highFrames) {
      const t = (frames - lowFrames) / (highFrames - lowFrames)
      return lowCost + t * (highCost - lowCost)
    }
  }
  return frames <= anchors[0]![0] ? anchors[0]![1] : anchors[anchors.length - 1]![1]
}

const CHARACTER_TEMPLATES = ["mannequin", "bear", "cat", "dog", "horse", "lion"] as const
/** Pro Flash also fits a skeleton to whatever the image shows. */
const PRO_FLASH_TEMPLATES = [...CHARACTER_TEMPLATES, "custom"] as const

interface AnimationJob {
  characterId: string
  name: string
  direction: CharacterDirection
  jobIds: string[]
  /** The animation group the submit answered with, when it named one. */
  groupId?: string
}

/** A poll handle that carries what a later run needs to find the animation upstream. */
/**
 * An equipment asset's job: the character and item, the paid job when there
 * is one (none for an item taken from the outfit, or one already on a loop),
 * and for an item put on a loop, its animation group and direction.
 */
interface EquipmentJob {
  characterId: string
  itemId: string
  jobId?: string
  animationGroupId?: string
  direction?: string
}

function encodeEquipmentJob(job: EquipmentJob): string {
  return `character-equipment:${Buffer.from(JSON.stringify(job)).toString("base64url")}`
}

function decodeEquipmentJob(jobId: string): EquipmentJob | null {
  if (!jobId.startsWith("character-equipment:")) return null
  try {
    const value = JSON.parse(Buffer.from(jobId.slice("character-equipment:".length), "base64url").toString("utf8"))
    if (typeof value?.characterId === "string" && typeof value.itemId === "string") return value as EquipmentJob
  } catch {
    // Not one of ours.
  }
  return null
}

/**
 * One item's frames on one direction of one animation, from PixelLab's
 * equipment export: `outfit.json` names the item's folder and the
 * animation's, and the frames are `frame_NNN.png` beneath them.
 */
export function equipmentLoopFrames(zip: Buffer, job: Pick<EquipmentJob, "itemId" | "animationGroupId" | "direction">): Buffer[] {
  const files = readZip(zip)
  const manifest = files.get("outfit.json")
  if (!manifest) throw new Error("equipment export has no outfit.json")
  const outfit = JSON.parse(manifest.toString("utf8")) as {
    items?: Array<{ item_id?: string; folder?: string }>
    animations?: Array<{ animation_group_id?: string; folder?: string }>
  }
  const itemFolder = outfit.items?.find((item) => item.item_id === job.itemId)?.folder
  const animationFolder = outfit.animations?.find((animation) => animation.animation_group_id === job.animationGroupId)?.folder
  if (!itemFolder || !animationFolder) {
    throw new Error(`equipment export has no ${itemFolder ? "animation" : "item"} folder for ${itemFolder ? job.animationGroupId : job.itemId}`)
  }
  const prefix = `${itemFolder}/animations/${animationFolder}/${job.direction}/`
  const frames = [...files.keys()]
    .filter((name) => name.startsWith(prefix) && /^frame_\d+\.png$/.test(name.slice(prefix.length)))
    .sort()
  if (!frames.length) throw new Error(`equipment export has no frames at ${prefix}`)
  return frames.map((name) => files.get(name)!)
}

/** Refuse a paid equipment step PixelLab quotes above what the plan budgeted. Nothing is charged for a quote. */
function requireQuoteWithinPlan(spec: ResolvedSpec, quoted: number, what: string): void {
  if (quoted > spec.cost) {
    throw new Error(
      `${spec.styleId}/${spec.assetId}: PixelLab quotes ${quoted} generations to ${what}, above the ${spec.cost} the plan ` +
        "budgeted, so it was not sent. Nothing was charged; report the quote so the estimate can be corrected",
    )
  }
}

function encodeAnimationJob(job: AnimationJob): string {
  return `character-animation:${Buffer.from(JSON.stringify(job)).toString("base64url")}`
}

function decodeAnimationJob(jobId: string): AnimationJob | null {
  if (!jobId.startsWith("character-animation:")) return null
  try {
    const value = JSON.parse(Buffer.from(jobId.slice("character-animation:".length), "base64url").toString("utf8"))
    if (typeof value?.characterId === "string" && typeof value.name === "string" && typeof value.direction === "string") {
      return {
        characterId: value.characterId,
        name: value.name,
        direction: value.direction,
        jobIds: Array.isArray(value.jobIds) ? value.jobIds : [],
        ...(typeof value.groupId === "string" && value.groupId ? { groupId: value.groupId } : {}),
      }
    }
  } catch {
    // fall through
  }
  return null
}

/**
 * One direction's animation job. Unlike `AnimationJob`, `jobId` is a single
 * nullable id, not an array: `/objects/{id}/animations` always returns
 * exactly one `DirectionSubmission` per requested direction, and it can be
 * null outright when that submission came back `rate_limited`.
 */
interface ObjectAnimationJob {
  objectId: string
  name: string
  direction: string
  jobId: string | null
}

function encodeObjectAnimationJob(job: ObjectAnimationJob): string {
  return `object-animation:${Buffer.from(JSON.stringify(job)).toString("base64url")}`
}

function decodeObjectAnimationJob(jobId: string): ObjectAnimationJob | null {
  if (!jobId.startsWith("object-animation:")) return null
  try {
    const value = JSON.parse(Buffer.from(jobId.slice("object-animation:".length), "base64url").toString("utf8"))
    if (typeof value?.objectId === "string" && typeof value.name === "string" && typeof value.direction === "string") {
      return { objectId: value.objectId, name: value.name, direction: value.direction, jobId: typeof value.jobId === "string" ? value.jobId : null }
    }
  } catch {
    // fall through
  }
  return null
}

/** /inpaint-v3 takes 32 to 512px a side (docs/REVISIONS.md). */
export { LAYER_SHEET_MAX_SIDE } from "../paperdoll.ts"

/** What submit records about a layer's sheet for the download step to cut against. */
interface LayerLayout {
  jobId: string
  width: number
  height: number
  key?: string
  region?: LayerRegion
  keyedSha256: string
  maskSha256: string
  frames: LayerFrame[]
  /** Set for a grip pass: the layer is each placed frame with its hand's disc redrawn. */
  grasp?: { radius: number; hands: number }
  /** Cells at the start of the sheet that are an anchor's guides, cut from nothing. */
  guides?: number
}

/**
 * What a grip pass asks for when the asset has no prompt of its own. The
 * item is already on the sheet; only the fist is to be drawn.
 */
const GRASP_PROMPT =
  "Every cyan mannequin on this spritesheet carries the same item. In each small masked area, draw that figure's " +
  "cyan hand closed in a fist around the item's handle, with cyan fingers wrapped over the handle, and join the " +
  "handle cleanly to the rest of the item, which is already there. Keep the item exactly where it is and the same " +
  "in every cell. Keep the skin cyan. Do not add anything else: no clothes, gloves, extra items, effects, " +
  "backgrounds or text. Keep the transparent background and crisp pixel-art style with a black outline."

/**
 * Where a layer's intermediate files live: `sheet.png` (the frames as they
 * are, cleaned), `keyed.png` and `mask.png` (what the provider was sent),
 * `result.png` (what it returned), and `layout.json`.
 */
export function layerWorkDir(spec: Pick<ResolvedSpec, "root" | "styleId" | "assetId">): string {
  return path.join(spec.root, ".pixelkiln", "layers", spec.styleId, spec.assetId)
}

/**
 * The sheet, keyed sheet and mask a drawn layer sends: what submit inpaints,
 * and what `layer preview` writes without sending. `outputs` are every frame
 * of every source, in `of` order, after any anchor's guides, as
 * `layerSourceOutputs` lists them.
 */
export function layerSheetFor(spec: ResolvedSpec, outputs: NonNullable<SubmitContext["parentOutputs"]>): LayerSheet {
  const character = spec.character!
  const layer = character.layer!
  const label = `${spec.styleId}/${spec.assetId}`
  if (!outputs.length) throw new Error(`${label}: its layer sources have no downloaded frames`)
  const sources = outputs.map((output) => ({
    assetId: output.assetId ?? character.parentAssetId!,
    ...(output.role ? { role: output.role } : {}),
    png: readFileSync(output.path),
    still: output.still === true,
  }))
  const supplied = (name: string, file: { path: string; sha256: string | null } | undefined) => {
    if (!file) return undefined
    const bytes = readFileSync(file.path)
    if (sha256(bytes) !== file.sha256) throw new Error(`${label}: layer ${name} changed after the manifest was resolved: ${file.path}`)
    return bytes
  }
  const built = buildLayerSheet(sources, {
    minSide: 32,
    maxSide: LAYER_SHEET_MAX_SIDE,
    columns: layer.columns,
    region: layer.region,
    padding: layer.padding,
    key: layer.key,
    skin: layer.skin,
    cover: layer.cover,
    reference: layer.clean ? sources.filter((source) => source.still).map((source) => source.png) : [],
    mask: supplied("mask", layer.mask),
    keyed: supplied("keyed sheet", layer.keyed),
  })
  // An anchor's guides (first, as layerSourceOutputs lists them) go on dressed
  // and masked shut, the way redraw shows a loop's finished frames.
  if (!outputs.some((output) => output.guide)) return built
  return { ...built, ...redrawSheet(built, outputs.map((output) => output.guide ?? null), outputs.map((output) => !output.guide)) }
}

/** Everything `new PixelLabProvider(options)` needs, with no environment read beyond `PIXELLAB_API_BASE` as the default base URL. */
export interface PixelLabProviderOptions extends PixelLabClientOptions {
  /** PixelLab API key; `Bearer ` is added when missing. */
  apiKey: string
  /**
   * The MCP client behind the VFX workbench. Defaults to one built from
   * `apiKey` that sends through `fetch`.
   */
  mcp?: Pick<PixelLabMcpClient, "callTool">
}

export class PixelLabProvider implements Provider {
  readonly id = "pixellab"
  private readonly client: PixelLabClient
  private readonly mcp?: Pick<PixelLabMcpClient, "callTool">

  /**
   * Built from an options object (`{ apiKey, baseUrl, fetch, retry }`) or,
   * as before, from a `PixelLabClient` and an optional MCP client.
   *
   * `mcp` reaches the tools PixelLab offers only over MCP (the VFX
   * workbench). Offline and download-only providers have none, and a `vfx`
   * submission through one says so.
   */
  constructor(options: PixelLabProviderOptions)
  constructor(client: PixelLabClient, mcp?: Pick<PixelLabMcpClient, "callTool">)
  constructor(
    clientOrOptions: PixelLabClient | PixelLabProviderOptions,
    mcp?: Pick<PixelLabMcpClient, "callTool">,
  ) {
    if (isProviderOptions(clientOrOptions)) {
      const { apiKey, mcp: suppliedMcp, ...clientOptions } = clientOrOptions
      this.client = new PixelLabClient(apiKey, clientOptions)
      this.mcp = suppliedMcp ?? new PixelLabMcpClient(apiKey, { ...(clientOptions.fetch ? { fetch: clientOptions.fetch } : {}) })
    } else {
      this.client = clientOrOptions
      this.mcp = mcp
    }
  }

  /**
   * The same provider with every PixelLab request (REST and MCP) cancelled
   * by `signal`. Entry points that take `ProviderCallOptions` run their whole
   * body on this view, so no helper below them needs to pass the signal on.
   */
  private scoped(options: ProviderCallOptions | undefined): PixelLabProvider | null {
    const signal = options?.signal
    if (!signal) return null
    signal.throwIfAborted()
    const client = typeof this.client.withSignal === "function" ? this.client.withSignal(signal) : this.client
    const mcp = this.mcp && typeof (this.mcp as Partial<PixelLabMcpClient>).withSignal === "function"
      ? (this.mcp as PixelLabMcpClient).withSignal(signal)
      : this.mcp
    return new PixelLabProvider(client, mcp)
  }

  static fromEnv(): PixelLabProvider {
    return new PixelLabProvider(clientFromEnv(), mcpClientFromEnv())
  }

  /** Public storage URLs and the local content cache do not require API auth. */
  static forDownloads(): PixelLabProvider {
    return PixelLabProvider.forOffline()
  }

  /** Capability and cost estimation only; makes no network request itself. */
  static forOffline(): PixelLabProvider {
    return new PixelLabProvider(new PixelLabClient("download-only"))
  }

  supports(generator: Generator): boolean {
    return (
      generator === "1dir" ||
      generator === "map" ||
      generator === "pixflux" ||
      generator === "tiles" ||
      generator === "terrain" ||
      generator === "imagePro" ||
      generator === "character" ||
      generator === "isometricTile" ||
      generator === "objectPro" ||
      generator === "uiAsset" ||
      generator === "uiElement" ||
      generator === "imageProFlash" ||
      generator === "vfx"
    )
  }

  /** `/map-objects` style matching: `background_image` plus `inpainting`. */
  readonly supportsMapScene = true

  /**
   * `inpaint` (`/inpaint-v3`, a mask) and `image-to-image` (`/edit-images-v2`,
   * no mask) both exist on PixelLab, and so do `reduce-colors`
   * (`/reduce-colors`) and `correct-pixelart` (`/correct-pixelart`) — PixelLab's
   * "Cleanup" tier, a mechanical post-process on the source's own pixels
   * rather than a described edit — and `animate`/`animate-pixminimax`
   * (`/animate-with-text-v3`, `/animate-pixminimax`), which animate any loose
   * image from a text description with no character/object resource
   * required — `animate-skeleton` (`/animate-with-skeleton-v3`, posing the
   * source from a supplied per-frame skeleton instead of a text description)
   * — and `interpolate` (`/interpolation-v2`, the in-betweens
   * from one keyframe to another) and `edit-animation`
   * (`/edit-animation-v2`, one text edit applied across a whole frame set),
   * and `normal-map` (`/normal-map`, lighting data for a sprite or a loop).
   * `outpaint` does not: there is no canvas-expansion endpoint in the API,
   * matching docs/REVISIONS.md's note that no provider ships a tested
   * outpaint path yet.
   */
  supportsRevision(mode: RevisionMode): boolean {
    return (
      mode === "inpaint" || mode === "image-to-image" || mode === "reduce-colors" || mode === "correct-pixelart" ||
      mode === "remove-background" || mode === "normal-map" ||
      mode === "animate" || mode === "animate-pixminimax" || mode === "animate-skeleton" ||
      mode === "interpolate" || mode === "edit-animation"
    )
  }

  /** PixelLab's own constraints: submissions must be >2s apart, and
   *  background jobs in flight are capped by subscription tier (Tier 1=8,
   *  Tier 2=10, Tier 3=20); 8 is the safe floor across every tier. */
  rateLimit(): RateLimit {
    return { spacingMs: 2500, maxInFlight: 8 }
  }

  /**
   * Where synchronous pixflux results (or an outfit transfer's inline
   * frames) are parked between `submit`/poll and `fetch`.
   *
   * pixflux returns the PNG inline rather than a job id, and an outfit
   * transfer's completed job returns its frames inline too, but the
   * pipeline is built around submit → poll → fetch running as separate
   * commands. Writing the bytes to a known path keeps that model intact:
   * the id is the filename, polling is an existence check, and downloading
   * is a file read.
   */
  private static cacheDir(namespace: "pixflux" | "outfit" | "vfx" | "layer" | "equipment" = "pixflux"): string {
    const dir = path.join(os.tmpdir(), `pixelkiln-${namespace}`)
    mkdirSync(dir, { recursive: true })
    return dir
  }

  estimate(spec: ResolvedSpec): CostEstimate {
    // The VFX artist is priced by PixelLab's published table and bills up to
    // twice its quote; the plan counts that ceiling (see vfxArtistCeiling).
    if (spec.vfx?.description) return { unit: "generations", amount: vfxArtistCeiling(vfxArtistSpecQuote(spec)), candidates: 1 }
    // The VFX workbench renders a recipe and bills nothing on a subscription.
    // Still in generations: one provider's plan never mixes cost units.
    if (spec.vfx) return { unit: "generations", amount: 0, candidates: 1 }
    if (spec.batch?.role === "member") {
      // The leader's single submission already covers every member; a
      // member reports zero so `--budget` never double-counts one call's
      // cost across N lock entries.
      return { unit: "generations", amount: 0, candidates: 1 }
    }
    if (spec.revision?.mode === "remove-background") {
      // Measured at 1 generation on a 64x64 source (docs/ENDPOINTS.md,
      // "Post-processing utilities"), not the schema example's $0.01.
      return { unit: "generations", amount: 1, candidates: 1 }
    }
    if (spec.revision?.mode === "normal-map") {
      // PixelLab's documented flat price, per call: a loop's frames go as one
      // strip, so a whole loop costs the same as one sprite. Not yet measured.
      return { unit: "generations", amount: normalMapCost(spec.revision.normalMapMode), candidates: 1 }
    }
    if (spec.revision?.mode === "reduce-colors" || spec.revision?.mode === "correct-pixelart") {
      // Confirmed live: a flat 0.1 generations for both, on a 32x32 source,
      // on a Tier 2 subscription account (docs/REVISIONS.md). The OpenAPI
      // response schema's own example is dollar-denominated (`usage:
      // {type: "usd", usd: 0.005}` for reduce-colors, `0.01` for
      // correct-pixelart), which this codebase has repeatedly found does not
      // predict real subscription billing (isometricTile, objectPro) — the
      // real account balance moved by exactly 0.1 generations per call
      // instead, matching PixelLab's own MCP tool descriptions. Only
      // confirmed at this one size, and only for one image per call; whether
      // it stays flat at larger canvases, or for a whole member set sent
      // together (still one call), is unknown.
      return { unit: "generations", amount: 0.1, candidates: 1 }
    }
    if (spec.revision?.mode === "animate-skeleton") {
      // PixelLab's own tool docs give three real anchors — 3 frames=2,
      // 8=3, 15=4 generations — cost barely moving with length, unlike
      // animate/animate-pixminimax's canvas-area formula. No in-between
      // value is confirmed live, so this interpolates between the nearest
      // two anchors and ceilings — the safe direction for --budget — rather
      // than borrow an unrelated formula. `frames` is null until the
      // keypoints file exists (see manifest.ts); estimate defaults to the
      // 8-frame anchor in that case, same "assume a mid-size default"
      // convention `animate`'s own `frames ?? 8` fallback already uses.
      const frames = spec.revision.frames ?? 8
      return { unit: "generations", amount: Math.ceil(animateSkeletonCost(frames)), candidates: 1 }
    }
    if (spec.revision?.mode === "interpolate" || spec.revision?.mode === "edit-animation") {
      // Both are "(Pro)" endpoints priced on the canvas tiers, 10 up to
      // 65536px^2, 15 up to 102400px^2, 25 above (`proTierCost`). Measured
      // live (November 2026, Tier 3): a 64x64 interpolate with a lastFrame
      // keyframe billed 10, and edit-animation of a 9-frame 64x64 set billed
      // 10; this used to plan 25 for both, a 2.5x over-read from pricing
      // them on the old 1dir area bands. Larger canvases and frame sets stay
      // on the same tier ladder, unmeasured, so they read at or above what
      // those measured points imply. edit-animation packs every frame into
      // one square-ish grid before editing (its own docs), so the canvas it
      // prices against is that grid, not one frame.
      const width = spec.revision.sourceWidth ?? spec.width
      const height = spec.revision.sourceHeight ?? spec.height
      const side = spec.revision.mode === "edit-animation"
        ? Math.ceil(Math.sqrt(Math.max(1, spec.revision.sourceMembers?.length ?? 1)))
        : 1
      return { unit: "generations", amount: proTierCost(width * side, height * side), candidates: 1 }
    }
    if (spec.revision?.mode === "animate" || spec.revision?.mode === "animate-pixminimax") {
      // `animate` (`/animate-with-text-v3`) borrows the character v3 text
      // loop's formula, `ceil(width*height*frames / 65536)`; one live call
      // (64x64, 4 frames) billed 1, as read. `animate-pixminimax` has its own
      // published table that formula under-read (16 frames billed 2, it said
      // 1), so it prices through `pixMiniMaxCost`. `enhance_prompt` costs its
      // own documented +0.05 generations.
      const width = spec.revision.sourceWidth ?? spec.width
      const height = spec.revision.sourceHeight ?? spec.height
      const frames = spec.revision.frames ?? 8
      if (spec.revision.mode === "animate-pixminimax") {
        return { unit: "generations", amount: pixMiniMaxCost(width, height, frames, spec.revision.enhancePrompt), candidates: 1 }
      }
      const base = Math.max(1, Math.ceil((width * height * frames) / 65536))
      return { unit: "generations", amount: spec.revision.enhancePrompt ? base + 0.05 : base, candidates: 1 }
    }
    if (spec.revision?.engine === "pro-flash") {
      return {
        unit: "generations",
        amount: proFlashImageCost(spec.revision.sourceWidth ?? spec.width, spec.revision.sourceHeight ?? spec.height),
        candidates: 1,
      }
    }
    if (spec.revision) {
      // Prices below were measured before PixelLab's October 2026 Pro cut
      // (20/25/40 then, 10/15/25 now); the breakpoints are what carries over.
      // /inpaint-v3 and /edit-images-v2 are both documented "Pro" endpoints,
      // like /generate-with-style-v2 and /generate-image-v2. Live calls to
      // inpaint-v3 confirm its floor (32x32, 1024px², billed 20) and
      // ceiling (512x512, billed 40) match this borrowed tiering exactly,
      // and confirm a real middle (25-generation) tier exists -- 288x288
      // (82944px²) and 320x320 (102400px²) both billed 25 -- but at
      // breakpoints nowhere near this tiering's 1024px²/2048px²: 40x40,
      // 128x128, and 256x256 (up to 65536px²) all still billed 20, and
      // 352x352 (123904px²) and 384x384 (147456px²) already billed 40.
      // Both real breakpoints are now tightly bracketed: 20->25 in
      // (65536px², 82944px²], 25->40 in (102400px², 123904px²]
      // (docs/ENDPOINTS.md). `proTierCost` uses exactly those measured
      // breakpoints, at their upper ends, so it never under-reads a point
      // measured so far. edit-images-v2 above its own 32x32 floor is
      // unmeasured; it shares the endpoint family and the floor, so it
      // borrows the same breakpoints. The image actually sent is the
      // parent's own size, not the child's declared width/height, so size
      // against that when it is known.
      const width = spec.revision.sourceWidth ?? spec.width
      const height = spec.revision.sourceHeight ?? spec.height
      return { unit: "generations", amount: proTierCost(width, height), candidates: 1 }
    }
    // `tiles` and `terrain` both price and count off the whole set, both of
    // which the manifest layer already worked out; see tilesCost /
    // tileVariationCount / terrainCost / terrainTileCount. A terrain set is
    // flat per set by mode (PixelLab's own quote for top-down, measured for
    // a sidescroller), not canvas-tiered. `isometricTile` is a real measured
    // flat 1 generation; see isometricTileCost().
    if (spec.generator === "tiles" || spec.generator === "terrain" || spec.generator === "isometricTile") {
      return { unit: "generations", amount: spec.cost, candidates: spec.candidates }
    }
    if (spec.generator === "character") {
      return { unit: "generations", amount: characterCost(spec), candidates: 1 }
    }
    if (spec.generator === "objectPro") {
      return { unit: "generations", amount: objectProCost(spec), candidates: 1 }
    }
    if (spec.generator === "imageProFlash") {
      return { unit: "generations", amount: proFlashImageCost(spec.width, spec.height), candidates: 1 }
    }
    return {
      unit: "generations",
      amount: generationCost(spec.width, spec.height, spec.generator),
      candidates:
        spec.generator === "1dir" || spec.generator === "imagePro"
          ? candidateCount(spec.size)
          : spec.generator === "uiElement"
            ? uiElementCandidateCount(spec.size)
            : 1,
    }
  }

  validate(spec: ResolvedSpec, styleImages: ResolvedStyleImage[]): void {
    if (spec.generator === "vfx" && styleImages.length) {
      throw new Error("PixelLab vfx takes no style images; an effect's look comes from its preset, parts, or recipe")
    }
    const sprite = spec.vfx?.description ? spec.vfx.sprite : undefined
    if (sprite && "reference" in sprite) {
      throw new Error("PixelLab's VFX artist takes a sprite's pixels, not a PixelLab reference; point vfx.sprite at a PNG file")
    }
    if (sprite?.width != null && sprite.height != null && Math.max(sprite.width, sprite.height) > VFX_ARTIST_MAX_SPRITE) {
      throw new Error(
        `vfx sprite ${sprite.file} is ${sprite.width}x${sprite.height}; PixelLab's VFX artist takes up to ` +
          `${VFX_ARTIST_MAX_SPRITE}x${VFX_ARTIST_MAX_SPRITE} (crop or pad it; never rescale pixel art)`,
      )
    }
    if (spec.generator === "tiles") this.validateTileOptions(spec)
    const members = spec.revision?.sourceMembers
    if (spec.revision && members && !MEMBER_SET_REVISION_MODES.includes(spec.revision.mode)) {
      throw new Error(
        `PixelLab ${spec.revision.mode} reads one source image; ${spec.revision.sourceAssetId} is a ` +
          `${members.length}-member set (${members[0]!.role}, ...). Revise one member through a declared ` +
          "source, or use reduce-colors, correct-pixelart, edit-animation, or normal-map, which take the whole set",
      )
    }
    if (spec.revision?.mode === "normal-map") {
      const { sourceWidth: width, sourceHeight: height, sourceFormat, sourceAssetId } = spec.revision
      // A loop goes as one strip so PixelLab plans the shape once and the
      // light holds steady across frames. Directions are separate views,
      // not frames of one motion: sent as a strip they would all be shaped
      // from the first, and one call per direction would put several paid
      // jobs behind one lock entry. Each direction gets its own revision.
      if (members && !members.every((member) => member.role.startsWith("frame-"))) {
        throw new Error(
          `PixelLab normal-map reads one sprite or one animation loop; ${sourceAssetId} is a set of directions ` +
            `(${members.map((member) => member.role).join(", ")}). Make one normal-map revision per direction, ` +
            "each from an asset whose `source` is that direction's file",
        )
      }
      if (members && members.length > NORMAL_MAP_MAX_FRAMES) {
        throw new Error(
          `PixelLab normal-map takes at most ${NORMAL_MAP_MAX_FRAMES} frames in one strip; ${sourceAssetId} has ${members.length}`,
        )
      }
      if (sourceFormat === "jpeg") {
        throw new Error(`PixelLab normal-map reads a PNG, whose alpha marks where the sprite is; ${sourceAssetId} is a JPEG`)
      }
      const frames = members?.length ?? 1
      const problem = width != null && height != null ? normalMapSizeProblem(width * frames, height, frames) : null
      if (problem) throw new Error(`PixelLab normal-map source ${sourceAssetId}: ${problem}`)
    }
    if (spec.revision?.engine === "pro-flash") {
      const { sourceWidth: width, sourceHeight: height, mode } = spec.revision
      if (width != null && height != null && (width < 32 || height < 32 || width > 256 || height > 256 || width % 4 || height % 4)) {
        throw new Error(
          `PixelLab pro-flash ${mode} source is ${width}x${height}; the API takes 32 to 256 pixels per side, in multiples of 4`,
        )
      }
      if (spec.revision.strength != null) {
        throw new Error(`PixelLab pro-flash ${mode} takes no strength; the edit applies in full`)
      }
    } else if (spec.revision?.mode === "inpaint") {
      const { sourceWidth: width, sourceHeight: height } = spec.revision
      if (width != null && height != null && (width < 32 || height < 32 || width > 512 || height > 512)) {
        throw new Error(`PixelLab inpaint source is ${width}x${height}; the API takes 32 to 512 pixels per side`)
      }
    }
    if (spec.revision?.mode === "reduce-colors") {
      const { sourceWidth: width, sourceHeight: height } = spec.revision
      const count = members?.length ?? 1
      if (width != null && height != null && width * height * count > 512 * 512) {
        throw new Error(
          `PixelLab reduce-colors source is ${count > 1 ? `${count} frames of ` : ""}${width}x${height} ` +
            `(${width * height * count}px² in all); the API takes at most 512x512 worth of pixels per call`,
        )
      }
    }
    if (spec.revision?.mode === "correct-pixelart") {
      const { sourceWidth: width, sourceHeight: height } = spec.revision
      if (width != null && height != null && (width > 1024 || height > 1024)) {
        throw new Error(`PixelLab correct-pixelart source is ${width}x${height}; the API takes at most 1024 pixels per side`)
      }
    }
    if (spec.revision?.mode === "remove-background") {
      const { sourceWidth: width, sourceHeight: height } = spec.revision
      if (width != null && height != null && (width > 400 || height > 400)) {
        throw new Error(`PixelLab remove-background source is ${width}x${height}; the API takes at most 400x400`)
      }
    }
    if (spec.revision?.mode === "animate-skeleton") {
      const { sourceWidth: width, sourceHeight: height, frames, skeletonTemplate } = spec.revision
      if (width != null && height != null && (width > 256 || height > 256)) {
        throw new Error(`PixelLab animate-skeleton source is ${width}x${height}; the API takes at most 256 pixels per side`)
      }
      // `frames` is null until the keypoints file exists (manifest.ts) —
      // that is a "not ready yet" state `plan` must still show, not a
      // validation failure, same as a not-yet-drawn mask never fails here.
      // A custom rig may redraw a single frame; the 18 joints need 3.
      const rig = spec.revision.skeleton?.rig
      const fewest = rig && spec.revision.writeMotionFrames == null ? 1 : 3
      if (frames != null && (frames < fewest || frames > 15)) {
        throw new Error(
          spec.revision.skeleton && frames === 0 && spec.revision.writeMotionFrames == null
            ? `${spec.styleId}/${spec.assetId}: the keypoints file has no frames; add the motion's poses, or set revision.writeMotionFrames to have PixelLab write them`
            : `PixelLab animate-skeleton takes ${fewest} to 15 frames; the keypoints file has ${frames}`,
        )
      }
      if (skeletonTemplate && !CHARACTER_TEMPLATES.includes(skeletonTemplate as (typeof CHARACTER_TEMPLATES)[number])) {
        throw new Error(`PixelLab animate-skeleton template "${skeletonTemplate}" is not one of ${CHARACTER_TEMPLATES.join(", ")}`)
      }
      // Measured: /animate-with-skeleton-v3 answers 422 `description: Field
      // required` without a description, and `action` (the asset's prompt) is
      // the motion label. Both are optional on the wire in this client, so the
      // check lives here, where `plan` and `gen` both reach it.
      if (!spec.revision.description?.trim()) {
        throw new Error(
          `${spec.styleId}/${spec.assetId}: an animate-skeleton revision needs revision.description, what the character looks like ` +
            `(for example "a knight in steel armour holding a sword"); PixelLab refuses the request without it`,
        )
      }
      if (!spec.prompt.trim()) {
        throw new Error(
          `${spec.styleId}/${spec.assetId}: an animate-skeleton revision needs a prompt, a short motion label (for example "swinging the sword")`,
        )
      }
    }
    if (spec.revision?.mode === "animate" || spec.revision?.mode === "animate-pixminimax") {
      const { sourceWidth: width, sourceHeight: height, mode, frames, lastFrameWidth, lastFrameHeight } = spec.revision
      if (width != null && height != null && (width > 256 || height > 256)) {
        throw new Error(`PixelLab ${mode} source is ${width}x${height}; the API takes at most 256 pixels per side`)
      }
      if (mode === "animate" && frames != null && frames > 16) {
        throw new Error(`PixelLab animate takes 4 to 16 frames; ${frames} is too many (use animate-pixminimax for up to 40)`)
      }
      if (mode === "animate-pixminimax" && frames != null && frames % 4 !== 0) {
        throw new Error(`PixelLab animate-pixminimax takes a multiple of 4 frames (4 to 40); ${frames} is not one`)
      }
      if (
        lastFrameWidth != null && lastFrameHeight != null && width != null && height != null &&
        (lastFrameWidth !== width || lastFrameHeight !== height)
      ) {
        throw new Error(
          `PixelLab ${mode} lastFrame is ${lastFrameWidth}x${lastFrameHeight}; source is ${width}x${height} — they must match`,
        )
      }
    }
    if (spec.revision?.mode === "interpolate") {
      const { sourceWidth: width, sourceHeight: height, lastFrameWidth, lastFrameHeight } = spec.revision
      if (width != null && height != null && (width < 16 || height < 16 || width > 128 || height > 128)) {
        throw new Error(`PixelLab interpolate keyframes are ${width}x${height}; the API takes 16 to 128 pixels per side`)
      }
      if (
        lastFrameWidth != null && lastFrameHeight != null && width != null && height != null &&
        (lastFrameWidth !== width || lastFrameHeight !== height)
      ) {
        throw new Error(
          `PixelLab interpolate lastFrame is ${lastFrameWidth}x${lastFrameHeight}; the start keyframe is ${width}x${height} — they must match`,
        )
      }
    }
    if (spec.revision?.mode === "edit-animation") {
      const { sourceWidth: width, sourceHeight: height, sourceAssetId } = spec.revision
      if (width != null && height != null) {
        if (!members || members.length < 2) {
          throw new Error(
            `PixelLab edit-animation needs a frame set to edit; ${sourceAssetId} is a single image ` +
              "(revise an animation, a character's directions, or another frame-set revision)",
          )
        }
        if (width < 16 || height < 16 || width > 256 || height > 256) {
          throw new Error(`PixelLab edit-animation frames are ${width}x${height}; the API takes 16 to 256 pixels per side`)
        }
        const ceiling = editAnimationFrameCeiling(width, height)
        if (members.length > ceiling) {
          throw new Error(
            `PixelLab edit-animation takes at most ${ceiling} frames at ${width}x${height} (every frame is packed ` +
              `into one grid); ${sourceAssetId} has ${members.length}`,
          )
        }
      }
    }
    if (spec.generator === "1dir" && (spec.width < 32 || spec.width > 256)) {
      throw new Error("PixelLab 1dir dimensions must be between 32 and 256 pixels")
    }
    if (
      (spec.generator === "map" || spec.generator === "pixflux") &&
      (spec.width < 16 || spec.height < 16 || spec.width > 400 || spec.height > 400)
    ) {
      throw new Error(`PixelLab ${spec.generator} dimensions must be between 16 and 400 pixels`)
    }
    if (
      spec.generator === "imagePro" &&
      (spec.width < 16 || spec.height < 16 || spec.width > 792 || spec.height > 688)
    ) {
      throw new Error(
        `PixelLab imagePro is ${spec.width}x${spec.height}; the API takes 16 to 792 wide and ` +
          "16 to 688 tall (the exact ceiling also depends on aspect ratio)",
      )
    }
    if (spec.palette.length && (spec.palette.length < 2 || spec.palette.length > 256) && sendsTargetPalette(spec)) {
      throw new Error(`PixelLab ${spec.generator}'s target palette takes 2 to 256 colours; the style's palette has ${spec.palette.length}`)
    }
    if (
      spec.generator === "uiAsset" &&
      (spec.width < 192 || spec.height < 192 || spec.width > 688 || spec.height > 688)
    ) {
      throw new Error(
        `PixelLab uiAsset is ${spec.width}x${spec.height}; the API takes 192 to 688 pixels per side ` +
          "(the exact ceiling also depends on aspect ratio — square tops out at 512, 16:9 at 688x384, " +
          "9:16 at 384x688, 4:3 at 600x448, 3:4 at 448x600)",
      )
    }
    if (spec.generator === "imageProFlash") {
      if (spec.width < 16 || spec.height < 16 || spec.width > 256 || spec.height > 256 || spec.width % 4 || spec.height % 4) {
        throw new Error(
          `PixelLab imageProFlash is ${spec.width}x${spec.height}; the API takes 16 to 256 pixels per side, in multiples of 4`,
        )
      }
      if (styleImages.length > 1) {
        throw new Error("PixelLab imageProFlash takes one style image; list at most one styleImages entry")
      }
      if (spec.styleTraits && !styleImages.length) {
        throw new Error("PixelLab imageProFlash: styleTraits choose what a style image lends; add a styleImages entry or drop them")
      }
    }
    if (
      spec.generator === "uiElement" &&
      (spec.width < 16 || spec.height < 16 || spec.width > 792 || spec.height > 688)
    ) {
      throw new Error(
        `PixelLab uiElement is ${spec.width}x${spec.height}; the API takes 16 to 792 wide and 16 to 688 tall ` +
          "(the exact ceiling depends on aspect ratio — square tops out at 512, 16:9 at 688x384)",
      )
    }
    if (spec.generator === "uiElement" && styleImages.length > 1) {
      throw new Error("PixelLab uiElement takes one concept image; list at most one styleImages entry")
    }
    if (spec.generator === "map") {
      requirePixelLabOption("map", "view", spec.view, ["low top-down", "high top-down", "side"])
      requirePixelLabOption("map", "outline", spec.outline, [
        "single color outline", "selective outline", "lineless",
      ])
      requirePixelLabOption("map", "shading", spec.shading, [
        "flat shading", "basic shading", "medium shading", "detailed shading",
      ])
      requirePixelLabOption("map", "detail", spec.detail, [
        "low detail", "medium detail", "high detail",
      ])
    }
    if (spec.generator === "pixflux") {
      // These were hashed but never sent until November 2026; a value the
      // endpoint does not know is refused here rather than as a paid-path 422.
      requirePixelLabOption("pixflux", "outline", spec.outline, [
        "single color black outline", "single color outline", "selective outline", "lineless",
      ])
      requirePixelLabOption("pixflux", "shading", spec.shading, [
        "flat shading", "basic shading", "medium shading", "detailed shading", "highly detailed shading",
      ])
      requirePixelLabOption("pixflux", "detail", spec.detail, ["low detail", "medium detail", "highly detailed"])
      requirePixelLabOption("pixflux", "view", spec.styleView, ["side", "low top-down", "high top-down"])
    }
    if (spec.generator === "terrain") {
      if (spec.outline) {
        requirePixelLabOption("terrain", "outline", spec.outline, [
          "single color black outline", "single color outline", "selective outline", "lineless",
        ])
      }
      if (spec.shading) {
        requirePixelLabOption("terrain", "shading", spec.shading, [
          "flat shading", "basic shading", "medium shading", "detailed shading", "highly detailed shading",
        ])
      }
      if (spec.detail) {
        requirePixelLabOption("terrain", "detail", spec.detail, ["low detail", "medium detail", "highly detailed"])
      }
      if (spec.terrainOrientation === "sidescroller") this.validateSidescrollerTerrain(spec)
      else this.validateTopDownTerrain(spec)
    }
    if (spec.generator === "isometricTile") {
      if (spec.outline) {
        requirePixelLabOption("isometricTile", "outline", spec.outline, [
          "single color outline", "selective outline", "lineless",
        ])
      }
      if (spec.shading) {
        requirePixelLabOption("isometricTile", "shading", spec.shading, [
          "flat shading", "basic shading", "medium shading", "detailed shading", "highly detailed shading",
        ])
      }
      if (spec.detail) {
        requirePixelLabOption("isometricTile", "detail", spec.detail, ["low detail", "medium detail", "highly detailed"])
      }
      if (spec.width < 16 || spec.width > 64) {
        throw new Error(`PixelLab isometricTile: size must be 16 to 64 pixels, got ${spec.width}`)
      }
    }
    if (spec.generator === "character" && !spec.revision) this.validateCharacter(spec, styleImages)
    if (spec.generator === "objectPro" && !spec.revision) this.validateObjectPro(spec, styleImages)
    if ((spec.generator === "map" || spec.generator === "pixflux") && styleImages.length) {
      throw new Error(`PixelLab ${spec.generator} does not support style images`)
    }
    if (spec.generator === "terrain" && styleImages.length) {
      throw new Error(
        "PixelLab terrain does not support style images yet; use color_image/reference " +
          "images directly against /create-tileset if this becomes a real need",
      )
    }
    if (spec.generator === "imagePro" && styleImages.length) {
      throw new Error(
        "PixelLab imagePro does not support style images yet; /generate-image-v2's own " +
          "reference_images and style_image are not modeled here",
      )
    }
    if (spec.generator === "isometricTile" && styleImages.length) {
      throw new Error(
        "PixelLab isometricTile does not support style images; /create-isometric-tile has no " +
          "such field (its own init_image/color_image are not modeled here yet)",
      )
    }
    for (const image of styleImages) {
      if (image.width > 256 || image.height > 256) {
        throw new Error(
          `Style image exceeds PixelLab's 256x256 limit (${image.width}x${image.height})`,
        )
      }
    }
    if (spec.tags.length > 20) {
      throw new Error(
        `${spec.styleId}/${spec.assetId} resolves to ${spec.tags.length} tags, ` +
          `but PixelLab allows at most 20`,
      )
    }
  }

  /** Where `/create-tiles-pro`'s newer shape options apply; elsewhere the API ignores or refuses them. */
  private validateTileOptions(spec: ResolvedSpec): void {
    const tilesetOnly = {
      tileElevation: spec.tileElevation,
      tileStepSlope: spec.tileStepSlope,
      tileBoundaryAmplitude: spec.tileBoundaryAmplitude,
      tileBoundarySeed: spec.tileBoundarySeed,
    }
    const set = Object.entries(tilesetOnly).filter(([, value]) => value != null).map(([field]) => field)
    if (set.length && spec.tileFeature !== "tileset") {
      throw new Error(`PixelLab tiles: ${set.join(", ")} shape a connectable terrain set; set tileFeature: "tileset"`)
    }
    if (spec.tileElevation != null && spec.tileElevation > 0 && spec.tileType && !["square_topdown", "isometric", "oblique"].includes(spec.tileType)) {
      throw new Error(`PixelLab tiles: tileElevation raises a plateau on square_topdown, isometric or oblique tiles, not "${spec.tileType}"`)
    }
    if (spec.tileStepSlope != null && !(spec.tileElevation != null && spec.tileElevation > 0)) {
      throw new Error("PixelLab tiles: tileStepSlope spreads the drop of a raised terrain; set tileElevation above 0")
    }
    if (spec.tileBoundarySeed != null && spec.tileBoundaryAmplitude == null) {
      throw new Error("PixelLab tiles: tileBoundarySeed picks tileBoundaryAmplitude's meander; set both or neither")
    }
    if (spec.buildingRoofProfile && !(spec.tileFeature === "building" && spec.buildingLayout === "materials")) {
      throw new Error('PixelLab tiles: buildingRoofProfile shapes a building kit\'s roof pieces; set tileFeature: "building" with buildingLayout: "materials"')
    }
  }

  /** `/create-tileset`'s own rules, beyond the enums both terrain endpoints share. */
  private validateTopDownTerrain(spec: ResolvedSpec): void {
    // Real API rejections, not soft defaults: shape_style is standard-only,
    // and a 64px tile needs the pro pipeline.
    if (spec.terrainShapeStyle && spec.terrainMode === "pro") {
      throw new Error(
        "PixelLab terrain: terrainShapeStyle is standard-mode only; pro's own shape controls " +
          "are terrainRaggedness/terrainRoundness/terrainBoundaryAmplitude/terrainStepSlope",
      )
    }
    const pro = spec.terrainMode === "pro"
    if (spec.terrainRoundness != null && !pro && !spec.terrainShapeStyle) {
      throw new Error('PixelLab terrain: terrainRoundness needs terrainMode: "pro" or a terrainShapeStyle')
    }
    if (spec.terrainRoundness != null && spec.terrainRoundness > 1 && !pro) {
      throw new Error('PixelLab terrain: terrainRoundness above 1 (corners cut toward 45°) needs terrainMode: "pro"')
    }
    if (spec.terrainBoundaryAmplitude != null && !pro && !spec.terrainShapeStyle) {
      throw new Error('PixelLab terrain: terrainBoundaryAmplitude needs terrainMode: "pro" or a terrainShapeStyle')
    }
    if (spec.terrainBoundarySeed != null && spec.terrainBoundaryAmplitude == null) {
      throw new Error("PixelLab terrain: terrainBoundarySeed shapes terrainBoundaryAmplitude's border; set both or neither")
    }
    if (spec.terrainStepSlope != null && !(pro && spec.terrainTransitionSize === 0.25)) {
      throw new Error('PixelLab terrain: terrainStepSlope needs terrainMode: "pro" with terrainTransitionSize 0.25')
    }
    if (spec.terrainConnectDiagonals != null && !pro) {
      throw new Error('PixelLab terrain: terrainConnectDiagonals needs terrainMode: "pro"')
    }
    if (spec.terrainTileSize === 64 && spec.terrainMode !== "pro") {
      throw new Error('PixelLab terrain: a 64px tile needs terrainMode: "pro"')
    }
    const standardOnly = {
      terrainShapeSeed: spec.terrainShapeSeed,
      terrainSideWallThickness: spec.terrainSideWallThickness,
      terrainSideWallPlacement: spec.terrainSideWallPlacement,
      terrainEnhance: spec.terrainEnhance,
    }
    const proSet = Object.entries(standardOnly).filter(([, value]) => value != null).map(([field]) => field)
    if (pro && proSet.length) {
      throw new Error(`PixelLab terrain: ${proSet.join(", ")} shape a standard set; terrainMode: "pro" ignores them`)
    }
    if (
      (spec.terrainSideWallThickness != null || spec.terrainSideWallPlacement != null) &&
      !(spec.terrainTransitionSize != null && spec.terrainTransitionSize > 0)
    ) {
      throw new Error("PixelLab terrain: terrainSideWallThickness and terrainSideWallPlacement shape the wall, which needs a terrainTransitionSize above 0")
    }
    if (spec.terrainPlatformThickness != null) {
      throw new Error("PixelLab terrain: terrainPlatformThickness is a sidescroller control")
    }
    this.requireTerrainReferences(spec)
    if (
      spec.terrainShapeStyle &&
      spec.terrainTransitionSize != null &&
      spec.terrainTransitionSize > 0.5
    ) {
      throw new Error(
        "PixelLab terrain: terrainShapeStyle with terrainTransitionSize above 0.5 uses an " +
          "extended 32-tile layout pixelkiln does not model; use 0, 0.25, or 0.5",
      )
    }
    if (
      !spec.terrainShapeStyle &&
      spec.terrainTransitionSize != null &&
      ![0, 0.25, 0.5, 1].includes(spec.terrainTransitionSize)
    ) {
      throw new Error(
        "PixelLab terrain: terrainTransitionSize must be 0, 0.25, 0.5, or 1 unless terrainShapeStyle is set",
      )
    }
  }

  /**
   * `/create-tileset-sidescroller` takes a platform, its top layer, and the
   * layer's height, and nothing of the top-down endpoint's mode, camera, or
   * shape controls; sending one would be silently dropped, so it is refused.
   */
  private validateSidescrollerTerrain(spec: ResolvedSpec): void {
    const topDownOnly = {
      terrainShapeStyle: spec.terrainShapeStyle,
      terrainView: spec.terrainView,
      terrainSpreadX: spec.terrainSpreadX,
      terrainSlopeSize: spec.terrainSlopeSize,
      terrainRaggedness: spec.terrainRaggedness,
      terrainRoundness: spec.terrainRoundness,
      terrainBoundaryAmplitude: spec.terrainBoundaryAmplitude,
      terrainBoundarySeed: spec.terrainBoundarySeed,
      terrainStepSlope: spec.terrainStepSlope,
      terrainConnectDiagonals: spec.terrainConnectDiagonals,
      terrainShapeSeed: spec.terrainShapeSeed,
      terrainSideWallThickness: spec.terrainSideWallThickness,
      terrainSideWallPlacement: spec.terrainSideWallPlacement,
      terrainLowerWalkable: spec.terrainLowerWalkable,
      terrainUpperWalkable: spec.terrainUpperWalkable,
    }
    const set = Object.entries(topDownOnly).filter(([, value]) => value != null).map(([field]) => field)
    if (set.length) {
      throw new Error(`PixelLab terrain: a sidescroller set takes no ${set.join(", ")}; those are top-down controls`)
    }
    if (spec.terrainTileSize !== 16 && spec.terrainTileSize !== 32) {
      throw new Error(`PixelLab terrain: a sidescroller set's tiles are 16 or 32px, got ${spec.terrainTileSize}`)
    }
    // Since November 2026 both sidescroller pipelines stop at half a tile.
    if (spec.terrainTransitionSize != null && ![0, 0.25, 0.5].includes(spec.terrainTransitionSize)) {
      throw new Error("PixelLab terrain: a sidescroller set's terrainTransitionSize must be 0, 0.25, or 0.5 (the top layer stops at half a tile)")
    }
    const pro = spec.terrainMode === "pro"
    if (pro && (spec.terrainEnhance != null || spec.terrainPlatformThickness != null)) {
      throw new Error('PixelLab terrain: terrainEnhance and terrainPlatformThickness shape a standard sidescroller set; terrainMode: "pro" ignores them')
    }
    if (spec.terrainConnect?.lower && !pro) {
      throw new Error('PixelLab terrain: a sidescroller set connects to another set\'s platform only with terrainMode: "pro"')
    }
    if (spec.terrainReferences?.upper) {
      throw new Error("PixelLab terrain: a sidescroller set's upper terrain is empty air; it takes no upper reference")
    }
    if (spec.terrainReferences?.lower && !pro) {
      throw new Error('PixelLab terrain: a sidescroller set keeps a lower (platform body) reference only with terrainMode: "pro"')
    }
    if (spec.terrainReferences?.transition && pro) {
      throw new Error('PixelLab terrain: a sidescroller set textures its top layer from a transition reference only on standard mode; drop it or terrainMode: "pro"')
    }
    this.requireTerrainReferences(spec, spec.terrainTileSize)
    if (spec.terrainConnect?.upper) {
      throw new Error(
        "PixelLab terrain: a sidescroller set's upper terrain is empty air; only its lower (platform) terrain can connect",
      )
    }
    // A connected set shares this one's style, so it is a sidescroller too.
    const link = spec.terrainConnect?.lower
    if (link?.terrain === "upper") {
      throw new Error(
        `PixelLab terrain: ${link.assetId}'s upper terrain is empty air; connect to its lower (platform) terrain`,
      )
    }
  }

  /** Reference files must exist; a sidescroller's must be a square PNG of the tile size. */
  private requireTerrainReferences(spec: ResolvedSpec, tileSize?: number): void {
    for (const [side, reference] of Object.entries(spec.terrainReferences ?? {})) {
      if (!reference?.sha256) {
        throw new Error(`PixelLab terrain: the ${side} reference is missing or not a PNG: ${reference?.file}`)
      }
      if (tileSize != null && (reference.width !== tileSize || reference.height !== tileSize)) {
        throw new Error(
          `PixelLab terrain: a sidescroller set's ${side} reference must be a ${tileSize}x${tileSize} PNG; ${reference.file} is ${reference.width}x${reference.height}`,
        )
      }
    }
  }

  private validateCharacter(spec: ResolvedSpec, styleImages: ResolvedStyleImage[] = []): void {
    const character = spec.character
    if (!character) throw new Error(`${spec.styleId}/${spec.assetId} has no character shape`)
    const label = `${spec.styleId}/${spec.assetId}`
    if (character.kind === "outfit") {
      const reference = character.outfit!.reference
      if (reference.width < 32 || reference.width > 256 || reference.height < 32 || reference.height > 256) {
        throw new Error(`${label}: outfit reference is ${reference.width}x${reference.height}; PixelLab transfer-outfit-v2 takes 32 to 256px per side`)
      }
    }
    if (character.kind === "base" && character.proportions !== undefined) {
      if (character.mode !== "standard") {
        throw new Error(`${label}: proportions apply to standard bases; the ${character.mode} engine has none to set`)
      }
      if (character.template !== "mannequin") {
        throw new Error(`${label}: proportions apply to the mannequin template; ${character.template} is a quadruped`)
      }
    }
    if (character.kind === "base" && character.enhancePrompt !== undefined && character.mode !== "v3") {
      throw new Error(`${label}: enhancePrompt applies to v3 bases; the ${character.mode} engine does not take it`)
    }
    if (character.animation && character.kind !== "outfit") {
      const { startFrame, endFrame } = character.animation
      for (const [name, image] of [["start frame", startFrame], ["end frame", endFrame]] as const) {
        if (image && (image.width > 256 || image.height > 256)) {
          throw new Error(`${label}: ${name} is ${image.width}x${image.height}; PixelLab ${character.animation.mode} takes up to 256px`)
        }
      }
      if (endFrame) {
        // The end frame must match the start frame: the given one, or the
        // parent's rotation when that is on disk to compare with.
        const start = startFrame ?? (character.parentFile && existsSync(character.parentFile)
          ? imageMetadata(readFileSync(character.parentFile))
          : null)
        if (start && (start.width !== endFrame.width || start.height !== endFrame.height)) {
          throw new Error(
            `${label}: end frame is ${endFrame.width}x${endFrame.height} but the ${startFrame ? "start frame" : "character's rotation"} ` +
              `is ${start.width}x${start.height}; PixelLab interpolates between frames of one size`,
          )
        }
      }
    }
    if (character.concept) {
      if (character.mode !== "pro") throw new Error(`${label}: a concept image is a pro input; the ${character.mode} engine draws from text or a reference`)
      if (character.concept.width > 1024 || character.concept.height > 1024) {
        throw new Error(`${label}: concept image is ${character.concept.width}x${character.concept.height}; PixelLab pro takes up to 1024px`)
      }
    }
    if (character.styleAnchor) {
      if (character.mode !== "pro") throw new Error(`${label}: styleCharacter is a pro input; the ${character.mode} engine has no style anchor`)
      if (character.reference) throw new Error(`${label}: a pro base rotating its own reference takes no styleCharacter`)
      if (character.styleAnchor.spec.character?.directions !== 8) {
        throw new Error(`${label}: styleCharacter ${character.styleAnchor.assetId} has ${character.styleAnchor.spec.character?.directions} directions; PixelLab wants an 8-direction anchor`)
      }
    }
    if (character.reference) {
      const given = Object.keys(character.reference) as CharacterDirection[]
      if (!character.reference.south) throw new Error(`${label}: a reference needs a south-facing sprite`)
      if (character.mode !== "standard") {
        if (given.length > 1) throw new Error(`${label}: PixelLab ${character.mode} rotates one south-facing reference; drop the other directions`)
        const limit = character.mode === "pro" ? 168 : 256
        const south = character.reference.south
        if (south.width > limit || south.height > limit) {
          throw new Error(`${label}: reference is ${south.width}x${south.height}; PixelLab ${character.mode} takes up to ${limit}px`)
        }
      } else {
        const allowed = character.directions === 4 ? CHARACTER_DIRECTIONS_4 : CHARACTER_DIRECTIONS_8
        for (const direction of given) {
          if (!allowed.includes(direction)) {
            throw new Error(`${label}: reference "${direction}" is not one of this character's ${character.directions} directions`)
          }
          const image = character.reference[direction]!
          if (image.width !== spec.width || image.height !== spec.height) {
            throw new Error(
              `${label}: reference (${direction}) is ${image.width}x${image.height}; ` +
                `standard mode wants each image at the style's size, ${spec.width}x${spec.height}`,
            )
          }
        }
        if (character.template !== "mannequin" && !character.reference.east) {
          throw new Error(`${label}: a ${character.template} reference needs south and east images`)
        }
      }
    }
    if (styleImages.length) {
      if (character.mode !== "pro" && character.mode !== "pro-flash") {
        throw new Error(
          `PixelLab ${character.mode} characters take no style images; ` +
            "give a base its own sprite with `reference`, or use mode pro or pro-flash for a style anchor",
        )
      }
      if (styleImages.length > 1) throw new Error(`PixelLab ${character.mode} characters take one style image`)
      if (character.kind === "base" && character.reference) {
        throw new Error(`${label}: a ${character.mode} base rotating its own reference takes no style image`)
      }
      const image = styleImages[0]!
      const limit = character.mode === "pro" ? 168 : 256
      if (image.width > limit || image.height > limit) {
        throw new Error(`PixelLab ${character.mode} character style image is ${image.width}x${image.height}; the limit is ${limit}px`)
      }
      // Pro Flash lays the style image on the canvas it draws; one that
      // does not fit is refused upstream ("crop the reference or choose a
      // larger supported canvas").
      if (character.mode === "pro-flash" && (image.width > spec.width || image.height > spec.height)) {
        throw new Error(
          `PixelLab pro-flash style image is ${image.width}x${image.height} but the character is ${spec.width}x${spec.height}; ` +
            "crop the image to its subject or raise the style's size",
        )
      }
    }
    if (character.styleTraits && character.mode !== "pro-flash") {
      throw new Error(`${label}: styleTraits choose what a pro-flash style image lends; the ${character.mode} engine does not take them`)
    }
    // A portrait's size is PixelLab's own fixed result_size enum (already
    // enforced by the manifest schema), not the base engine's canvas limit.
    if (character.kind !== "portrait") {
      const maxSize = character.mode === "v3" || character.mode === "pro-flash" ? 256 : 128
      if (spec.width < 16 || spec.height < 16 || spec.width > maxSize || spec.height > maxSize) {
        throw new Error(`PixelLab ${character.mode} characters must be between 16 and ${maxSize} pixels`)
      }
    }
    if (character.mode === "pro-flash" && character.kind === "base" && (spec.width % 4 || spec.height % 4)) {
      throw new Error(`PixelLab pro-flash characters are sized in multiples of 4 pixels; ${spec.width}x${spec.height} is not`)
    }
    const templates: readonly string[] = character.mode === "pro-flash" ? PRO_FLASH_TEMPLATES : CHARACTER_TEMPLATES
    if (!templates.includes(character.template)) {
      throw new Error(`PixelLab ${character.mode} character template must be one of: ${templates.join(", ")}`)
    }
    // A portrait takes `portrait-character-pro`'s own view enum, a subset of
    // the base engine's, regardless of the parent's mode.
    const views = character.kind === "portrait"
      ? ["low top-down", "high top-down", "side"]
      : character.mode === "standard"
        ? ["low top-down", "high top-down", "side", "perspective", "oblique"]
        : ["low top-down", "high top-down", "side"]
    if (!views.includes(spec.view)) {
      throw new Error(
        character.kind === "portrait"
          ? `PixelLab portrait view must be one of: ${views.join(", ")}`
          : `PixelLab ${character.mode} character view must be one of: ${views.join(", ")}`,
      )
    }
    if (spec.view === "oblique" && character.directions !== 4) {
      throw new Error("PixelLab oblique characters are 4-direction only")
    }
    if (character.kind !== "base" && !character.parentAssetId) {
      throw new Error(`${spec.styleId}/${spec.assetId} is a ${character.kind} with no parent`)
    }
    if (character.animation && character.kind !== "outfit") {
      const allowed = character.directions === 4 ? CHARACTER_DIRECTIONS_4 : CHARACTER_DIRECTIONS_8
      if (!allowed.includes(character.animation.direction)) {
        throw new Error(
          `${spec.styleId}/${spec.assetId} animates "${character.animation.direction}", ` +
            `but its character has ${character.directions} directions: ${allowed.join(", ")}`,
        )
      }
      // skeleton-v3 without a template animates the prompt as a sentence.
      const sentence = character.animation.mode === "skeleton-v3" && !character.animation.template
      if (character.animation.mode !== "template" && (character.animation.mode !== "skeleton-v3" || sentence) && !spec.prompt.trim()) {
        throw new Error(
          `${spec.styleId}/${spec.assetId} needs a prompt describing the motion, or a template` +
            (sentence ? ' (a skeleton-v3 loop with no template animates its prompt, e.g. "swinging a sword in a wide arc")' : ""),
        )
      }
      if (character.animation.mode === "pixminimax" && (character.animation.frames % 4 !== 0 || character.animation.frames < 4 || character.animation.frames > 40)) {
        throw new Error(`${spec.styleId}/${spec.assetId}: a pixminimax loop takes a multiple of 4 frames, 4 to 40; ${character.animation.frames} is not one`)
      }
      if (sentence && (character.animation.frames < 3 || character.animation.frames > 15)) {
        throw new Error(`${spec.styleId}/${spec.assetId}: a skeleton-v3 loop from a sentence takes 3 to 15 frames; ${character.animation.frames} is out of range`)
      }
      // Measured: PixelLab answers a skeleton-v3 loop on a standard base with
      // a bare 500 ("Failed to start any animation jobs", nothing billed),
      // because only a v3 base stores the 3D skeleton the template is posed
      // onto. pro and pro-flash bases are unverified, so they pass.
      if (character.animation.mode === "skeleton-v3" && character.mode === "standard") {
        throw new Error(
          sentence
            ? `${spec.styleId}/${spec.assetId}: a skeleton-v3 loop from a sentence writes the motion onto a 3D skeleton, which a ${character.mode} character has none of; ` +
                `use a v3 base (style mode: "v3"), or mode: "template" with a template for this loop`
            : `${spec.styleId}/${spec.assetId}: skeleton-v3 poses a template onto a 3D skeleton, which a ${character.mode} character has none of; ` +
                `use a v3 base (style mode: "v3"), or mode: "template" for this loop`,
        )
      }
    }
  }

  private validateObjectPro(spec: ResolvedSpec, styleImages: ResolvedStyleImage[] = []): void {
    const object = spec.objectPro
    if (!object) throw new Error(`${spec.styleId}/${spec.assetId} has no objectPro shape`)
    const label = `${spec.styleId}/${spec.assetId}`
    if (object.kind === "base" && object.reference && styleImages.length) {
      throw new Error(`${label}: a base rotating its own reference sprite takes no style image`)
    }
    if (object.reference && (object.reference.width > 256 || object.reference.height > 256)) {
      throw new Error(`${label}: reference is ${object.reference.width}x${object.reference.height}; PixelLab objectPro takes up to 256px`)
    }
    if (styleImages.length) {
      if (styleImages.length > 1) throw new Error(`PixelLab objectPro takes one style image`)
      const image = styleImages[0]!
      if (image.width > 256 || image.height > 256) {
        throw new Error(`PixelLab objectPro style image is ${image.width}x${image.height}; the limit is 256px`)
      }
      // Pro Flash lays the style image on the canvas it draws, same as character pro-flash.
      if (image.width > spec.width || image.height > spec.height) {
        throw new Error(
          `PixelLab objectPro style image is ${image.width}x${image.height} but the object is ${spec.width}x${spec.height}; ` +
            "crop the image to its subject or raise the style's size",
        )
      }
    }
    if (object.kind === "base" && (spec.width < 16 || spec.height < 16 || spec.width > 256 || spec.height > 256)) {
      throw new Error(`PixelLab objectPro bases must be between 16 and 256 pixels`)
    }
    if (object.kind === "base" && (spec.width % 4 || spec.height % 4)) {
      throw new Error(`PixelLab objectPro bases are sized in multiples of 4 pixels; ${spec.width}x${spec.height} is not`)
    }
    if (object.kind !== "base" && !object.parentAssetId) {
      throw new Error(`${spec.styleId}/${spec.assetId} is a ${object.kind} with no parent`)
    }
    if (object.animation) {
      const allowed = object.directions === 1 ? (["south"] as const) : CHARACTER_DIRECTIONS_8
      if (!allowed.includes(object.animation.direction as never)) {
        throw new Error(
          `${label} animates "${object.animation.direction}", but its object has ${object.directions} direction${object.directions === 1 ? "" : "s"}: ${allowed.join(", ")}`,
        )
      }
      if (!spec.prompt.trim()) {
        throw new Error(`${label} needs a prompt describing the motion`)
      }
      const { startFrame, endFrame } = object.animation
      for (const [name, image] of [["start frame", startFrame], ["end frame", endFrame]] as const) {
        if (image && (image.width > 256 || image.height > 256)) {
          throw new Error(`${label}: ${name} is ${image.width}x${image.height}; PixelLab v3 takes up to 256px`)
        }
      }
      if (endFrame) {
        const start = startFrame ?? (object.parentFile && existsSync(object.parentFile) ? imageMetadata(readFileSync(object.parentFile)) : null)
        if (start && (start.width !== endFrame.width || start.height !== endFrame.height)) {
          throw new Error(
            `${label}: end frame is ${endFrame.width}x${endFrame.height} but the ${startFrame ? "start frame" : "object's rotation"} ` +
              `is ${start.width}x${start.height}; PixelLab interpolates between frames of one size`,
          )
        }
      }
    }
  }

  /**
   * A base is one request that answers with the character id; a state is
   * the same with the parent's id; an animation names itself after the
   * asset so a later run can find it, and clears its own earlier take for
   * that direction first, since PixelLab skips a direction that exists.
   */
  private async submitCharacter(spec: ResolvedSpec, styleImages: ResolvedStyleImage[], context?: SubmitContext): Promise<{ jobId: string; metadata?: Record<string, unknown> }> {
    const character = spec.character!
    if (character.kind === "base") {
      const swatch = spec.palette.length && character.mode === "standard"
        ? paletteSwatch(spec.palette).toString("base64")
        : undefined
      const styleImage = styleImages[0]
      const res = await this.client.createCharacter({
        mode: character.mode,
        description: spec.prompt,
        size: spec.width,
        directions: character.directions,
        view: spec.view,
        template: character.template,
        outline: spec.outline,
        shading: spec.shading,
        detail: spec.detail,
        seed: spec.seed,
        noBackground: spec.noBackground,
        paletteSwatchBase64: swatch,
        proportions: character.proportions,
        textGuidanceScale: character.textGuidanceScale,
        isometric: character.isometric,
        reference: character.reference ? readReference(spec, character.reference) : undefined,
        styleReference: styleImage ? { base64: styleImage.base64, format: styleImage.format } : undefined,
        enhancePrompt: character.enhancePrompt,
        concept: character.concept ? readPose(spec, "concept image", character.concept) : undefined,
        styleCharacterId: character.styleAnchor ? requireStyleObjectId(spec, context) : undefined,
        styleReferenceSize: styleImage ? { width: styleImage.width, height: styleImage.height } : undefined,
        styleTraits: character.styleTraits,
        sourceImageId: character.mode === "pro-flash" ? context?.referenceSourceImageId : undefined,
        targetPalette: targetPaletteFor(spec),
      })
      return { jobId: res.character_id, metadata: { character: { kind: "base", characterId: res.character_id, mode: character.mode, directions: character.directions, backgroundJobId: res.background_job_id } } }
    }
    if (character.kind === "outfit") {
      // Reads the parent loop's own downloaded frames, not its character
      // record: transfer-outfit-v2 works on bytes PixelKiln already holds.
      const parentOutputs = context?.parentOutputs ?? []
      if (parentOutputs.length < 2) {
        throw new Error(
          `${spec.styleId}/${spec.assetId} is an outfit of ${character.parentAssetId}, which has ` +
            `${parentOutputs.length} downloaded frame(s); PixelLab transfer-outfit-v2 needs 2 to 16`,
        )
      }
      const frames = parentOutputs.slice(0, 16).map((output) => {
        const bytes = readFileSync(output.path)
        const dims = imageMetadata(bytes)
        if (!dims) throw new Error(`${spec.styleId}/${spec.assetId}: outfit source frame is not a readable PNG: ${output.path}`)
        return { base64: bytes.toString("base64"), format: "png" as const, width: dims.width, height: dims.height }
      })
      const outfit = character.outfit!
      const referenceBytes = readFileSync(outfit.reference.path)
      if (sha256(referenceBytes) !== outfit.reference.sha256) {
        throw new Error(`${spec.styleId}/${spec.assetId}: outfit reference changed after the manifest was resolved: ${outfit.reference.path}`)
      }
      const res = await this.client.transferOutfitV2({
        referenceImage: { base64: referenceBytes.toString("base64"), format: "png", width: outfit.reference.width, height: outfit.reference.height },
        frames,
        imageSize: { width: spec.width, height: spec.height },
        seed: spec.seed,
        noBackground: spec.noBackground,
        additionalInstructions: outfit.additionalInstructions,
        targetPalette: targetPaletteFor(spec),
      })
      return {
        jobId: res.background_job_id,
        metadata: {
          character: {
            kind: "outfit",
            backgroundJobId: res.background_job_id,
            frameRoles: parentOutputs.slice(0, 16).map((output) => output.role ?? null),
          },
        },
      }
    }
    if (character.kind === "layer") {
      // Dresses frames PixelKiln already holds, like an outfit, but as one
      // masked inpaint over a sheet of all of them (see src/paperdoll.ts).
      const layer = character.layer!
      const label = `${spec.styleId}/${spec.assetId}`
      const outputs = context?.parentOutputs ?? []
      const built = layerSheetFor(spec, outputs)
      // An anchor's guides lead the sheet, already dressed and masked shut.
      const guides = outputs.filter((output) => output.guide).length
      const dir = layerWorkDir(spec)
      mkdirSync(dir, { recursive: true })
      let prepared = built
      let grasp: LayerLayout["grasp"]
      if (layer.attach?.grasp) {
        // A grip pass: place the item on every frame as a free held item is,
        // put it on the sheet, and open only a disc at each hand that shows.
        const placed = await placeHeldFrames(spec, outputs.map((output, index) => {
          const assetId = output.assetId ?? character.parentAssetId!
          const direction = isDirection(output.role)
            ? output.role
            : layer.sources.find((source) => source.assetId === assetId)?.spec.character?.animation?.direction
          if (!direction) throw new Error(`${label}: cannot tell which way ${assetId} frame ${output.role ?? index} faces`)
          return { assetId, role: built.frames[index]!.role ?? String(index).padStart(2, "0"), direction, file: output.path }
        }))
        const hands = placed.map((frame) => (frame.behind ? null : frame.hand))
        const held = hands.filter(Boolean).length
        if (!held) throw new Error(`${label}: the body covers the hand in every frame, so there is no grip to draw; drop grasp`)
        const gripped = graspSheet(built, placed.map((frame) => frame.png), hands, layer.attach.grasp.radius)
        // The sheet as keyed, before the item went on it: where each figure's skin colours are read from at download.
        writeFileSync(path.join(dir, "keyed-bare.png"), built.keyed)
        mkdirSync(path.join(dir, "placed"), { recursive: true })
        placed.forEach((frame, index) => writeFileSync(path.join(dir, "placed", `${String(index).padStart(3, "0")}.png`), frame.png))
        prepared = { ...built, keyed: gripped.keyed, mask: gripped.mask }
        grasp = { radius: layer.attach.grasp.radius, hands: held }
      }
      // Every step's file is kept beside the project so a poor result can be
      // traced to the step that caused it, and so the download step, which
      // may run in another process, can cut the layer from the same inputs.
      writeFileSync(path.join(dir, "sheet.png"), prepared.sheet)
      writeFileSync(path.join(dir, "keyed.png"), prepared.keyed)
      writeFileSync(path.join(dir, "mask.png"), prepared.mask)
      const { width, height } = decodePng(prepared.keyed)
      const res = await this.client.inpaintV3({
        description: grasp
          ? (spec.prompt ? `The item each figure carries: ${spec.prompt}. ${GRASP_PROMPT}` : GRASP_PROMPT)
          : guides
            ? `${spec.prompt}. The first ${guides === 1 ? "figure already wears" : `${guides} figures already wear`} it. ` +
              "Dress every other figure in exactly the same thing, the same colours and details, seen from the side each figure faces."
            : spec.prompt,
        image: { base64: prepared.keyed.toString("base64"), format: "png" },
        width,
        height,
        maskImage: { base64: prepared.mask.toString("base64"), format: "png" },
        // The frames are transparent sprites; without this the masked area comes back on an opaque box.
        noBackground: true,
        seed: spec.seed,
      })
      const layout: LayerLayout = {
        jobId: res.background_job_id,
        width,
        height,
        ...(layer.key ? { key: layer.key } : {}),
        region: layer.region,
        keyedSha256: sha256(prepared.keyed),
        maskSha256: sha256(prepared.mask),
        frames: prepared.frames,
        ...(grasp ? { grasp } : {}),
        ...(guides ? { guides } : {}),
      }
      writeFileSync(path.join(dir, "layout.json"), `${JSON.stringify(layout, null, 2)}\n`)
      return {
        jobId: res.background_job_id,
        metadata: {
          character: {
            kind: "layer",
            backgroundJobId: res.background_job_id,
            sheet: {
              width,
              height,
              frames: prepared.frames.length,
              cleanedPixels: prepared.cleaned,
              ...(guides ? { guides } : {}),
              // Each frame's neck row in its cell, and the frames whose own narrowest row was overruled; submit prints both.
              ...(prepared.necks ? { necks: prepared.necks.map((neck) => neck?.row ?? null) } : {}),
              ...(prepared.necks?.some((neck) => neck?.corrected)
                ? { neckCorrected: prepared.necks.flatMap((neck, index) => (neck?.corrected ? [index] : [])) }
                : {}),
            },
          },
        },
      }
    }
    if (character.kind === "equipment" && character.equipment?.item) return this.submitEquipmentOnLoop(spec, context)
    const parentId = context?.parentObjectId
    if (!parentId) {
      throw new Error(
        `${spec.styleId}/${spec.assetId} is a ${character.kind} of ${character.parentAssetId}, ` +
          "which has no PixelLab character id in the lockfile yet; generate the parent first",
      )
    }
    if (character.kind === "state") {
      const paperdoll = character.state?.paperdoll === true
      const res = await this.client.createCharacterState({
        characterId: parentId,
        editDescription: spec.prompt,
        stateName: spec.assetId.slice(0, 50),
        paletteFromReference: character.state?.paletteFromReference,
        canvas: character.state?.canvas,
        seed: spec.seed,
        noBackground: spec.noBackground,
        targetPalette: targetPaletteFor(spec),
        ...(paperdoll ? { paperdollBase: true } : {}),
      })
      return {
        jobId: res.character_id,
        metadata: {
          character: {
            kind: "state",
            characterId: res.character_id,
            parentCharacterId: parentId,
            mode: character.mode,
            directions: character.directions,
            backgroundJobId: res.background_job_id,
            ...(paperdoll ? { paperdoll: true } : {}),
          },
        },
      }
    }
    if (character.kind === "equipment") return this.submitEquipment(spec, parentId)
    if (character.kind === "portrait") {
      // The parent's own local south file, not the character record: the
      // endpoint converts an arbitrary image, unrelated to createCharacter.
      const parentFile = character.parentFile!
      const bytes = readFileSync(parentFile)
      if (character.parentSha256 && sha256(bytes) !== character.parentSha256) {
        throw new Error(`${spec.styleId}/${spec.assetId}: portrait source changed after the manifest was resolved: ${parentFile}`)
      }
      const res = await this.client.createPortraitCharacterPro({
        direction: "character_to_portrait",
        image: { base64: bytes.toString("base64"), format: "png" },
        view: spec.view,
        resultSize: character.portrait!.size,
        // No seed, ever, not even the style's: given one, PixelLab draws a generic face
        // and ignores the character image (measured, docs/ENDPOINTS.md, "Portrait seeds").
        targetPalette: targetPaletteFor(spec),
      })
      return {
        jobId: res.background_job_id,
        metadata: {
          character: {
            kind: "portrait",
            parentCharacterId: parentId,
            backgroundJobId: res.background_job_id,
            ...(character.portrait!.attach ? {} : { attach: false }),
          },
        },
      }
    }
    const animation = character.animation!
    const ownName = characterAnimationName(spec)
    // A later direction of a sentence loop is added to its leader's group, and
    // PixelLab does not inherit the group's name: sending any other would make
    // the group appear renamed.
    const shared = context?.motionGroup
    const name = shared?.animationName ?? ownName
    // PixelLab skips a direction that already exists on the character, so an
    // earlier take of this asset's direction goes first. It is found by the
    // group id the last poll recorded, or by the name PixelKiln gave it, or by
    // the animation id in its frame URLs; nothing else on the character is
    // touched.
    const replaced = (context?.replacedMetadata?.character ?? {}) as { animationGroupId?: string | null; animationId?: string | null }
    const existing = await this.client.getCharacter(parentId)
    if (shared && !existing.animations.some((group) =>
      group.animation_group_id === shared.animationGroupId && group.directions.some((d) => d.direction !== animation.direction))
    ) {
      throw new Error(
        `${spec.styleId}/${spec.assetId} shares the motion of an animation group (${shared.animationGroupId}) that is no longer on ` +
          "the character; regenerate the leading direction first",
      )
    }
    // Only this asset's own direction is ever deleted, from the group it was in
    // (a name match is not enough to touch another direction), so replacing a
    // later direction never removes the leader's animation or the reverse.
    for (const group of existing.animations) {
      const ours = group.animation_group_id && (
        group.animation_group_id === replaced.animationGroupId ||
        group.display_name === name || group.display_name === ownName ||
        (replaced.animationId && group.directions.some((d) => d.frames.some((url) => url.includes(`/animations/${replaced.animationId}/`))))
      )
      if (!ours || !group.animation_group_id) continue
      if (group.directions.some((d) => d.direction === animation.direction)) {
        await this.client.deleteCharacterAnimations(parentId, { animationGroupId: group.animation_group_id }, animation.direction)
      }
    }
    const res = await this.client.animateCharacter({
      characterId: parentId,
      animationName: name,
      actionDescription: spec.prompt.trim() || undefined,
      template: animation.template,
      mode: animation.mode,
      frameCount: animation.frames,
      keepFirstFrame: animation.keepFirstFrame,
      directions: [animation.direction],
      ...(shared ? { animationGroupId: shared.animationGroupId } : {}),
      seed: spec.seed,
      textGuidanceScale: character.textGuidanceScale,
      isometric: character.isometric,
      startFrame: animation.startFrame ? readPose(spec, "start frame", animation.startFrame) : undefined,
      endFrame: animation.endFrame ? readPose(spec, "end frame", animation.endFrame) : undefined,
      // PixMiniMax captions its start frame with its own two fields; the
      // other engines take `subject` as the general `description`.
      ...(animation.mode === "pixminimax"
        ? { subjectDescription: animation.subject, initialPose: animation.initialPose }
        : { description: animation.subject }),
      outline: animation.outline,
      shading: animation.shading,
      detail: animation.detail,
      enhancePrompt: animation.enhancePrompt,
      paletteSwatchBase64: spec.palette.length ? paletteSwatch(spec.palette).toString("base64") : undefined,
    })
    const groupId = res.animation_group_id ?? shared?.animationGroupId
    const job: AnimationJob = { characterId: parentId, name, direction: animation.direction, jobIds: res.background_job_ids, ...(groupId ? { groupId } : {}) }
    return {
      jobId: encodeAnimationJob(job),
      metadata: { character: { kind: "animation", characterId: parentId, animationName: name, direction: animation.direction, mode: animation.mode, backgroundJobIds: res.background_job_ids, ...(groupId ? { animationGroupId: groupId } : {}) } },
    }
  }

  /**
   * Same shape as `submitCharacter`, minus the mode branching (objectPro has
   * exactly one base-creation path) and minus the client-side "find and
   * delete the prior take" dance for animation: `/objects/{id}/animations`
   * has its own `replace_existing` flag, so this always passes it rather
   * than fetching the object first to check.
   */
  private async submitObjectPro(spec: ResolvedSpec, styleImages: ResolvedStyleImage[], context?: SubmitContext): Promise<{ jobId: string; metadata?: Record<string, unknown> }> {
    const object = spec.objectPro!
    if (object.kind === "base") {
      const styleImage = styleImages[0]
      const res = await this.client.createObjectProFlash({
        description: spec.prompt,
        directions: object.directions,
        size: spec.width,
        view: spec.view,
        seed: spec.seed,
        reference: object.reference ? readPose(spec, "reference sprite", object.reference) : undefined,
        styleReference: styleImage ? { base64: styleImage.base64, format: styleImage.format } : undefined,
        styleReferenceSize: styleImage ? { width: styleImage.width, height: styleImage.height } : undefined,
        styleTraits: object.styleTraits,
        sourceImageId: context?.referenceSourceImageId,
        targetPalette: targetPaletteFor(spec),
      })
      return { jobId: res.object_id, metadata: { objectPro: { kind: "base", objectId: res.object_id, directions: object.directions, backgroundJobId: res.background_job_id } } }
    }
    const parentId = context?.parentObjectId
    if (!parentId) {
      throw new Error(
        `${spec.styleId}/${spec.assetId} is a ${object.kind} of ${object.parentAssetId}, ` +
          "which has no PixelLab object id in the lockfile yet; generate the parent first",
      )
    }
    if (object.kind === "state") {
      const res = await this.client.createObjectProState({
        objectId: parentId,
        editDescription: spec.prompt,
        stateName: spec.assetId.slice(0, 50),
        seed: spec.seed,
        targetPalette: targetPaletteFor(spec),
      })
      return { jobId: res.object_id, metadata: { objectPro: { kind: "state", objectId: res.object_id, parentObjectId: parentId, directions: object.directions, backgroundJobId: res.background_job_id } } }
    }
    const animation = object.animation!
    const name = objectAnimationName(spec)
    const res = await this.client.animateObject({
      objectId: parentId,
      directions: object.directions,
      direction: animation.direction,
      animationDescription: spec.prompt.trim() || undefined,
      displayName: name,
      mode: animation.mode === "pro" ? "pro" : "v3",
      frameCount: animation.frames,
      keepFirstFrame: animation.keepFirstFrame,
      startFrame: animation.startFrame ? readPose(spec, "start frame", animation.startFrame) : undefined,
      endFrame: animation.endFrame ? readPose(spec, "end frame", animation.endFrame) : undefined,
      enhancePrompt: animation.enhancePrompt,
      replaceExisting: true,
      targetPalette: targetPaletteFor(spec),
    })
    const submission = res.submissions.find((s) => s.direction === animation.direction) ?? res.submissions[0]
    const job: ObjectAnimationJob = { objectId: parentId, name, direction: animation.direction, jobId: submission?.background_job_id ?? null }
    return {
      jobId: encodeObjectAnimationJob(job),
      metadata: {
        objectPro: {
          kind: "animation",
          objectId: parentId,
          animationName: name,
          direction: animation.direction,
          mode: animation.mode,
          animationGroupId: res.animation_group_id,
          animationId: submission?.animation_id ?? null,
        },
      },
    }
  }

  /**
   * An item of a base or state. Taken from a paperdoll base's outfit, it is
   * found by slot and costs nothing; drawn, it is quoted first and refused
   * above the plan, then made. Either way the item's id is what the
   * lockfile keeps.
   */
  private async submitEquipment(spec: ResolvedSpec, characterId: string): Promise<{ jobId: string; metadata?: Record<string, unknown> }> {
    const equipment = spec.character!.equipment!
    const label = `${spec.styleId}/${spec.assetId}`
    if (equipment.taken) {
      const state = await this.client.getEquipment(characterId)
      const inSlot = state.items.filter((item) => item.slot === equipment.slot && item.status !== "failed")
      const item = inSlot.find((candidate) => candidate.worn) ?? inSlot[0]
      if (!item) {
        const slots = [...new Set(state.items.map((candidate) => candidate.slot))]
        throw new Error(
          `${label}: ${spec.character!.parentAssetId} has no ${equipment.slot} item to take` +
            (state.running.length ? " yet; its outfit is still being taken apart, so run gen again shortly" : "") +
            (slots.length ? `. Its items are in: ${slots.join(", ")}` : ". Give the asset a prompt to draw one instead"),
        )
      }
      return {
        jobId: encodeEquipmentJob({ characterId, itemId: item.item_id }),
        metadata: { character: { kind: "equipment", characterId, itemId: item.item_id, slot: equipment.slot, taken: true, quoted: 0 } },
      }
    }
    const quote = await this.client.makeEquipmentItem(characterId, { slot: equipment.slot, description: spec.prompt, estimate: true })
    requireQuoteWithinPlan(spec, quote.generations, `draw this ${equipment.slot} item`)
    const res = await this.client.makeEquipmentItem(characterId, { slot: equipment.slot, description: spec.prompt, name: spec.assetId })
    if (!res.item_id) throw new Error(`${label}: PixelLab accepted the item but returned no item id`)
    return {
      jobId: encodeEquipmentJob({ characterId, itemId: res.item_id, ...(res.job_id ? { jobId: res.job_id } : {}) }),
      metadata: {
        character: {
          kind: "equipment",
          characterId,
          itemId: res.item_id,
          slot: equipment.slot,
          quoted: res.generations,
          ...(res.job_id ? { backgroundJobId: res.job_id } : {}),
          ...(res.canvas_grown ? { canvasGrown: res.canvas_grown } : {}),
        },
      },
    }
  }

  /**
   * An item put on a loop. PixelLab draws it onto every direction of the
   * loop's animation it is missing from, so a direction a sibling asset
   * already dressed costs nothing and sends no job.
   */
  private async submitEquipmentOnLoop(spec: ResolvedSpec, context?: SubmitContext): Promise<{ jobId: string; metadata?: Record<string, unknown> }> {
    const link = context?.equipment
    const label = `${spec.styleId}/${spec.assetId}`
    if (!link) {
      throw new Error(
        `${label}: the lockfile has no PixelLab character, animation group, or item id for ${spec.character!.parentAssetId} ` +
          `and ${spec.character!.equipment!.item!.assetId}; generate both first`,
      )
    }
    const direction = spec.character!.animation!.direction
    const state = await this.client.getEquipment(link.characterId)
    const group = state.animations.find((candidate) => candidate.animation_group_id === link.animationGroupId)
    const already = group?.items[link.itemId]?.on.includes(direction) ?? false
    const base: EquipmentJob = { characterId: link.characterId, itemId: link.itemId, animationGroupId: link.animationGroupId, direction }
    let jobId: string | undefined
    let quoted = 0
    if (!already) {
      const quote = await this.client.dressEquipmentAnimation(link.characterId, link.animationGroupId, { itemIds: [link.itemId], estimate: true })
      requireQuoteWithinPlan(spec, quote.generations, "put this item on the loop")
      const res = await this.client.dressEquipmentAnimation(link.characterId, link.animationGroupId, { itemIds: [link.itemId] })
      jobId = res.job_id
      quoted = res.generations
    }
    return {
      jobId: encodeEquipmentJob({ ...base, ...(jobId ? { jobId } : {}) }),
      metadata: {
        character: {
          kind: "equipment",
          characterId: link.characterId,
          itemId: link.itemId,
          animationGroupId: link.animationGroupId,
          direction,
          quoted,
          ...(jobId ? { backgroundJobId: jobId } : {}),
        },
      },
    }
  }

  /**
   * An equipment job is done when its paid job is (if it has one). An item's
   * layers are then read from the equipment record, one per direction; a
   * loop's frames from PixelLab's free equipment export, which holds every
   * item's layer for every animation frame.
   */
  private async pollEquipment(job: EquipmentJob, context?: PollContext): Promise<JobState> {
    let billed: BilledAmount | null = null
    if (job.jobId) {
      const status = await this.client.getBackgroundJob(job.jobId).catch((err: unknown) => {
        if (err instanceof PixelLabError && err.status === 404) return null
        throw err
      })
      if (status?.status === "failed") return { status: "failed", error: "equipment job failed upstream" }
      if (status && status.status !== "completed") return { status: "processing" }
    }
    // The reply's own `usage` reads 0 USD; the quote is what was charged
    // (a helmet quoted 6, and the balance fell by 6).
    const quoted = (context?.metadata?.character as { quoted?: unknown } | undefined)?.quoted
    if (typeof quoted === "number") billed = { amount: quoted, unit: "generations" }
    const state = await this.client.getEquipment(job.characterId)
    const item = state.items.find((candidate) => candidate.item_id === job.itemId)
    if (!item) return { status: "failed", error: `equipment item ${job.itemId} is no longer on character ${job.characterId}` }
    if (item.status === "failed") return { status: "failed", error: `equipment item failed upstream${item.error ? `: ${item.error}` : ""}` }
    if (item.status && item.status !== "ready") return { status: "processing" }
    const canvas = state.canvas ? { width: state.canvas.width, height: state.canvas.height } : null
    const metadata = {
      character: {
        ...((context?.metadata?.character as Record<string, unknown> | undefined) ?? {}),
        kind: "equipment",
        characterId: job.characterId,
        itemId: job.itemId,
        slot: item.slot,
        name: item.name ?? null,
        description: item.description ?? null,
        canvas,
      },
    }
    if (!job.animationGroupId) {
      const layers = item.layers ?? {}
      const directions = context?.spec?.character?.directions === 4 ? CHARACTER_DIRECTIONS_4 : CHARACTER_DIRECTIONS_8
      const missing = directions.filter((direction) => !layers[direction])
      if (missing.length) return { status: "failed", error: `equipment item has no layer for ${missing.join(", ")}` }
      const sources = directions.map((direction) => ({ url: layers[direction]!, role: direction }))
      return { status: "ready", objectId: `${job.characterId}#${job.itemId}`, sourceUrl: sources[0]!.url, sources, metadata, billed }
    }
    const group = state.animations.find((candidate) => candidate.animation_group_id === job.animationGroupId)
    const on = group?.items[job.itemId]
    if (on?.working.includes(job.direction!)) return { status: "processing" }
    if (!on?.on.includes(job.direction!)) {
      return { status: "failed", error: `equipment item ${job.itemId} is not on the ${job.direction} direction of animation ${job.animationGroupId}` }
    }
    const frames = equipmentLoopFrames(await this.client.exportEquipment(job.characterId), job)
    const dir = PixelLabProvider.cacheDir("equipment")
    const sources: OutputSource[] = frames.map((png, index) => {
      const file = path.join(dir, `${job.characterId}-${job.itemId.replace(/[^A-Za-z0-9-]/g, "_")}-${job.animationGroupId}-${job.direction}-${index}.png`)
      writeFileSync(file, png)
      return { url: `file://${file}`, role: `frame-${String(index).padStart(2, "0")}` }
    })
    return {
      status: "ready",
      objectId: `${job.characterId}#${job.animationGroupId}#${job.itemId}`,
      sourceUrl: sources[0]!.url,
      sources,
      metadata: { ...metadata, frameSet: { fps: context?.spec?.character?.animation?.fps ?? 8, count: sources.length } },
      billed,
    }
  }

  /**
   * A paperdoll base is a new character whose outfit PixelLab takes apart
   * once the bare sprite is drawn, as a second job. It is not finished, and
   * its items are not there to take, until that job is done too.
   */
  private async paperdollPending(characterId: string): Promise<{ pending: boolean; equipment: PixelLabEquipment | null }> {
    const equipment = await this.client.getEquipment(characterId)
    const wore = (equipment as { wore_nothing?: unknown }).wore_nothing === true
    return { pending: equipment.running.length > 0 || (!equipment.items.length && !wore), equipment }
  }

  private async pollCharacter(jobId: string, context?: PollContext): Promise<JobState> {
    const animation = decodeAnimationJob(jobId)
    if (animation) return this.pollCharacterAnimation(animation, context)
    const equipmentJob = decodeEquipmentJob(jobId)
    if (equipmentJob) return this.pollEquipment(equipmentJob, context)
    // Metadata carries this once the pipeline's own poll.ts records it, but a
    // submission batch's own in-flight check polls with only `spec` (no
    // metadata yet on a job's first look); check both so neither caller misses it.
    const kind = (context?.metadata?.character as { kind?: string } | undefined)?.kind ?? context?.spec?.character?.kind
    if (kind === "portrait") return this.pollCharacterPortrait(jobId, context)
    if (kind === "outfit") return this.pollCharacterOutfit(jobId, context)
    if (kind === "layer") return this.pollCharacterLayer(jobId, context)
    const character = await this.client.getCharacter(jobId)
    if (character.status === "failed") return { status: "failed", error: "character generation failed upstream" }
    if (character.status !== "completed" || !character.rotation_urls) return { status: "processing" }
    const sources = rotationSources(character)
    if (!sources.length) return { status: "failed", error: "character completed with no rotation images" }
    const recorded = context?.metadata?.character as { backgroundJobId?: string; paperdoll?: boolean } | undefined
    const backgroundJobId = recorded?.backgroundJobId
    const paperdoll = recorded?.paperdoll === true || context?.spec?.character?.state?.paperdoll === true
    let outfit: Array<{ itemId: string; slot: string; description: string | null }> | undefined
    if (paperdoll) {
      const { pending, equipment } = await this.paperdollPending(character.id)
      if (pending) return { status: "processing" }
      outfit = (equipment?.items ?? []).map((item) => ({ itemId: item.item_id, slot: item.slot, description: item.description ?? null }))
    }
    // The take-apart PixelLab starts by itself bills apart from the state,
    // and no reply carries its bill. Its quote, asked once it has finished,
    // is no stand-in: 26 quoted against 10 billed (December 2026).
    const billed = await this.billedForJob(backgroundJobId)
    return {
      status: "ready",
      objectId: character.id,
      sourceUrl: sources[0]!.url,
      sources,
      metadata: {
        character: {
          characterId: character.id,
          groupId: character.group_id ?? null,
          name: character.name,
          stateName: character.state_name ?? null,
          directions: character.directions,
          size: character.size,
          updatedAt: character.updated_at ?? null,
          // Kept: this metadata replaces the submit-time `character` entry,
          // and the job id is the only way to read the bill again later.
          ...(backgroundJobId ? { backgroundJobId } : {}),
          // What the take-apart left, slot by slot, for equipment assets to take.
          ...(outfit ? { paperdoll: true, outfit } : {}),
        },
      },
      billed,
    }
  }

  /**
   * `jobId` here is `portrait-character-pro`'s own background job id, not a
   * character id: the endpoint converts an arbitrary image and never touches
   * the character record. Once the portrait itself is drawn, this also
   * attaches it to the parent's character record with `SetPortrait` — a
   * separate, free call PixelLab does not make automatically (docs/PIXELLAB.md).
   */
  private async pollCharacterPortrait(jobId: string, context?: PollContext): Promise<JobState> {
    const meta = context?.metadata?.character as
      | { parentCharacterId?: string; backgroundJobId?: string; seed?: number; attach?: boolean }
      | undefined
    try {
      const job = await this.client.getPortraitCharacterJob(jobId)
      if (job.status === "failed") return { status: "failed", error: "portrait generation failed upstream" }
      if (job.status !== "completed" || !job.download_url) return { status: "processing" }
      const attach = meta?.parentCharacterId && meta.attach !== false ? meta.parentCharacterId : null
      if (attach) {
        const bytes = await this.client.download(job.download_url)
        await this.client.setCharacterPortrait(attach, { base64: bytes.toString("base64"), format: "png" })
      }
      const { billed, lastResponse } = await this.readFinishedJob(meta?.backgroundJobId)
      // The seed the job reports, kept for the record. It cannot redraw the portrait: sending
      // a seed back makes PixelLab ignore the character (docs/ENDPOINTS.md, "Portrait seeds").
      const seed = typeof lastResponse?.seed === "number" ? lastResponse.seed : undefined
      return {
        status: "ready",
        objectId: jobId,
        sourceUrl: job.download_url,
        sources: [{ url: job.download_url }],
        billed,
        ...(seed != null ? { metadata: { character: { ...meta, seed } } } : {}),
        ...(attach ? { note: `attached to character ${attach} on PixelLab` } : {}),
      }
    } catch (err) {
      // Like tiles and map objects, still drawing answers 423.
      if (err instanceof PixelLabError && err.status === 423) return { status: "processing" }
      throw err
    }
  }

  /**
   * No dedicated status endpoint exists for `transfer-outfit-v2`, unlike
   * portraits and tiles: the background job is the only place to poll. A
   * completed job returns its frames inline as base64
   * (`last_response.quantized_images`), not as storage URLs, so they are
   * cached locally the way a synchronous pixflux result is, and matched back
   * to the source frames' own roles recorded at submit time.
   */
  private async pollCharacterOutfit(jobId: string, context?: PollContext): Promise<JobState> {
    const meta = context?.metadata?.character as { backgroundJobId?: string; frameRoles?: (string | null)[] } | undefined
    const job = await this.client.getBackgroundJob(jobId)
    if (job.status === "failed") return { status: "failed", error: "outfit transfer failed upstream" }
    if (job.status !== "completed") return { status: "processing" }
    const images = (job.last_response as { quantized_images?: { base64?: string }[] } | null | undefined)?.quantized_images
    if (!images?.length) return { status: "failed", error: "outfit transfer completed with no result frames" }
    const dir = PixelLabProvider.cacheDir("outfit")
    const sources: OutputSource[] = images.map((image, index) => {
      if (!image.base64) throw new Error(`outfit transfer frame ${index} has no image data`)
      const role = meta?.frameRoles?.[index] ?? undefined
      const file = path.join(dir, `${jobId}-${index}.png`)
      writeFileSync(file, Buffer.from(image.base64, "base64"))
      return { url: `file://${file}`, ...(role ? { role } : {}) }
    })
    return {
      status: "ready",
      objectId: jobId,
      sourceUrl: sources[0]!.url,
      sources,
      billed: await this.billedForJob(meta?.backgroundJobId),
    }
  }

  /**
   * A layer's job is a plain /inpaint-v3 background job returning the
   * repainted sheet. The layer is cut from it here, against the keyed sheet
   * and mask that submit left in the layer's work folder, and each frame is
   * cached under its source asset and role so fetch names the files after
   * the frames they sit over.
   */
  private async pollCharacterLayer(jobId: string, context?: PollContext): Promise<JobState> {
    const state = await this.pollRevision(jobId)
    if (state.status !== "ready") return state
    const spec = context?.spec
    if (!spec) return { status: "failed", error: `layer job ${jobId} was polled without its spec, so its work folder cannot be found` }
    const dir = layerWorkDir(spec)
    const layoutFile = path.join(dir, "layout.json")
    if (!existsSync(layoutFile)) {
      return { status: "failed", error: `layer work folder is missing ${layoutFile}; the keyed sheet and mask this job was cut against are gone, so generate the layer again` }
    }
    const layout = JSON.parse(readFileSync(layoutFile, "utf8")) as LayerLayout
    const keyed = readFileSync(path.join(dir, "keyed.png"))
    const mask = readFileSync(path.join(dir, "mask.png"))
    if (layout.jobId !== jobId || sha256(keyed) !== layout.keyedSha256 || sha256(mask) !== layout.maskSha256) {
      return { status: "failed", error: `layer work folder ${dir} no longer holds the sheet job ${jobId} was submitted with; generate the layer again` }
    }
    const result = await this.download(state.sourceUrl!)
    const size = decodePng(result)
    if (size.width !== layout.width || size.height !== layout.height) {
      return { status: "failed", error: `layer job ${jobId} returned a ${size.width}x${size.height} image for a ${layout.width}x${layout.height} sheet` }
    }
    writeFileSync(path.join(dir, "result.png"), result)
    let frames: Buffer[]
    if (layout.grasp) {
      const bare = path.join(dir, "keyed-bare.png")
      const placed = layout.frames.map((_frame, index) => path.join(dir, "placed", `${String(index).padStart(3, "0")}.png`))
      const missing = [path.join(dir, "sheet.png"), bare, ...placed].find((file) => !existsSync(file))
      if (missing) return { status: "failed", error: `layer work folder is missing ${missing}; generate the layer again` }
      frames = cutGraspFrames(
        result,
        { sheet: readFileSync(path.join(dir, "sheet.png")), keyed: readFileSync(bare), mask, frames: layout.frames },
        placed.map((file) => readFileSync(file)),
        { key: layout.key },
      )
    } else {
      frames = cutLayerFrames(result, { keyed, mask, frames: layout.frames }, { key: layout.key, region: layout.region })
    }
    const cache = PixelLabProvider.cacheDir("layer")
    const counters = new Map<string, number>()
    const guideCells = layout.guides ?? 0
    const sources: OutputSource[] = frames.slice(guideCells).map((png, kept) => {
      const index = kept + guideCells
      const frame = layout.frames[index]!
      const ordinal = counters.get(frame.assetId) ?? 0
      counters.set(frame.assetId, ordinal + 1)
      const file = path.join(cache, `${jobId}-${index}.png`)
      writeFileSync(file, png)
      return { url: `file://${file}`, role: `${frame.assetId}.${frame.role ?? String(ordinal).padStart(2, "0")}` }
    })
    return { status: "ready", objectId: jobId, sourceUrl: sources[0]!.url, sources, billed: state.billed }
  }

  /**
   * The background job is the authoritative record of one direction: it
   * completes with the frame URLs, the animation id, and the direction, and
   * it reports a failure. The character's own animation list is the
   * fallback once PixelLab has cleaned the job up, and the place the group
   * id (what a later delete needs) is read from.
   */
  private async pollCharacterAnimation(job: AnimationJob, context?: PollContext): Promise<JobState> {
    const fps = context?.spec?.character?.animation?.fps ?? 8
    const review = (frames: string[], animationId: string | null, groupId: string | null, billed: BilledAmount | null): JobState => ({
      status: "review-set",
      objectId: `${job.characterId}#${groupId ?? animationId ?? job.name}`,
      frameUrls: frames,
      sources: frames.map((url, index) => ({ url, role: `frame-${String(index).padStart(2, "0")}` })),
      fps,
      metadata: {
        frameSet: { fps, count: frames.length },
        character: {
          kind: "animation",
          characterId: job.characterId,
          animationId,
          animationGroupId: groupId,
          animationName: job.name,
          direction: job.direction,
        },
      },
      billed,
    })

    let cleanedUp = job.jobIds.length === 0
    for (const id of job.jobIds) {
      const status = await this.client.getBackgroundJob(id).catch((err: unknown) => {
        if (err instanceof PixelLabError && err.status === 404) return null
        throw err
      })
      if (!status) {
        cleanedUp = true
        continue
      }
      if (status.status === "failed") return { status: "failed", error: "animation generation failed upstream" }
      if (status.status !== "completed") return { status: "processing" }
      const done = status.last_response ?? {}
      const frames = (done.storage_urls as { frames?: unknown } | undefined)?.frames
      const animationId = typeof done.animation_id === "string" ? done.animation_id : null
      if (Array.isArray(frames) && frames.length && frames.every((f) => typeof f === "string")) {
        const character = await this.client.getCharacter(job.characterId)
        const group = findAnimation(character, job.name, job.direction, animationId, job.groupId)
        return review(frames as string[], animationId, group?.groupId ?? job.groupId ?? null, billedFromUsage(status.usage))
      }
    }
    // No job told us; the animation list is what is left, searched by name
    // or by the animation id an earlier poll recorded.
    const recorded = (context?.metadata?.character as { animationId?: string | null } | undefined)?.animationId ?? null
    const character = await this.client.getCharacter(job.characterId)
    const found = findAnimation(character, job.name, job.direction, recorded, job.groupId)
    if (found) return review(found.frames, found.animationId, found.groupId, null)
    return cleanedUp
      ? { status: "failed", error: `animation job is gone upstream and no "${job.name}" ${job.direction} animation exists on the character` }
      : { status: "processing" }
  }

  private async pollObjectPro(jobId: string, context?: PollContext): Promise<JobState> {
    const animation = decodeObjectAnimationJob(jobId)
    if (animation) return this.pollObjectProAnimation(animation, context)
    const object = await this.client.getObject(jobId)
    if (object.status === "failed") return { status: "failed", error: "object generation failed upstream" }
    if (object.status !== "completed" || !object.rotation_urls) return { status: "processing" }
    const sources = objectRotationSources(object)
    if (!sources.length) return { status: "failed", error: "object completed with no rotation images" }
    const backgroundJobId = (context?.metadata?.objectPro as { backgroundJobId?: string } | undefined)?.backgroundJobId
    return {
      status: "ready",
      objectId: object.id,
      sourceUrl: sources[0]!.url,
      sources,
      metadata: {
        objectPro: {
          objectId: object.id,
          groupId: object.group_id ?? null,
          name: object.name,
          stateName: object.state_name ?? null,
          directions: object.directions,
          size: object.size,
        },
      },
      billed: await this.billedForJob(backgroundJobId),
    }
  }

  /**
   * Same resilience shape as `pollCharacterAnimation`: the background job is
   * the authoritative record while it lasts, the object's own `animations`
   * list (matched by the `pixelkiln:` display name this asset submitted, or
   * a recorded animation id) is the fallback once PixelLab cleans the job
   * up. Never declares failure from absence alone -- a `rate_limited`
   * `DirectionSubmission` has no background job id at all, so this keeps
   * reporting "processing" rather than guessing a job that never existed
   * has failed.
   */
  private async pollObjectProAnimation(job: ObjectAnimationJob, context?: PollContext): Promise<JobState> {
    const fps = context?.spec?.objectPro?.animation?.fps ?? 8
    const review = (frames: string[], animationId: string | null, groupId: string | null, billed: BilledAmount | null): JobState => ({
      status: "review-set",
      objectId: `${job.objectId}#${groupId ?? animationId ?? job.name}`,
      frameUrls: frames,
      sources: frames.map((url, index) => ({ url, role: `frame-${String(index).padStart(2, "0")}` })),
      fps,
      metadata: {
        frameSet: { fps, count: frames.length },
        objectPro: {
          kind: "animation",
          objectId: job.objectId,
          animationId,
          animationGroupId: groupId,
          animationName: job.name,
          direction: job.direction,
        },
      },
      billed,
    })

    if (job.jobId) {
      const status = await this.client.getBackgroundJob(job.jobId).catch((err: unknown) => {
        if (err instanceof PixelLabError && err.status === 404) return null
        throw err
      })
      if (status) {
        if (status.status === "failed") return { status: "failed", error: "animation generation failed upstream" }
        if (status.status !== "completed") return { status: "processing" }
        const done = status.last_response ?? {}
        const frames = (done.storage_urls as { frames?: unknown } | undefined)?.frames
        const animationId = typeof done.animation_id === "string" ? done.animation_id : null
        if (Array.isArray(frames) && frames.length && frames.every((f) => typeof f === "string")) {
          const object = await this.client.getObject(job.objectId)
          const group = findObjectAnimation(object, job.name, job.direction, animationId)
          return review(frames as string[], animationId, group?.groupId ?? null, billedFromUsage(status.usage))
        }
      }
    }
    // No job told us, or none was ever assigned (rate-limited at submit
    // time): the animation list is what is left, searched by name or by the
    // animation id an earlier poll recorded.
    const recorded = (context?.metadata?.objectPro as { animationId?: string | null } | undefined)?.animationId ?? null
    const object = await this.client.getObject(job.objectId)
    const found = findObjectAnimation(object, job.name, job.direction, recorded)
    if (found) return review(found.frames, found.animationId, found.groupId, null)
    return { status: "processing" }
  }

  async submit(spec: ResolvedSpec, styleImages: ResolvedStyleImage[], context?: SubmitContext, options?: ProviderCallOptions): Promise<{ jobId: string; metadata?: Record<string, unknown> }> {
    const scoped = this.scoped(options)
    if (scoped) return scoped.submit(spec, styleImages, context)
    this.validate(spec, styleImages)
    if (spec.revision) return this.submitRevision(spec)
    if (spec.vfx) return this.submitVfx(spec, context)
    if (spec.generator === "character") return this.submitCharacter(spec, styleImages, context)
    if (spec.generator === "objectPro") return this.submitObjectPro(spec, styleImages, context)
    if (spec.generator === "uiAsset") {
      const res = await this.client.createUiAsset({
        description: spec.prompt,
        width: spec.width,
        height: spec.height,
        pieces: spec.uiPieces,
        elements: spec.uiElements,
        styleImage: styleImages[0] ? { base64: styleImages[0].base64, format: styleImages[0].format } : undefined,
        colorPalette: spec.uiColorPalette,
        noBackground: spec.noBackground,
        seed: spec.seed,
        targetPalette: targetPaletteFor(spec),
      })
      return { jobId: res.ui_asset_id, metadata: { backgroundJobId: res.background_job_id } }
    }
    if (spec.generator === "imageProFlash") {
      const style = styleImages[0]
      const res = await this.client.createImageProFlash({
        description: spec.prompt,
        width: spec.width,
        height: spec.height,
        noBackground: spec.noBackground,
        seed: spec.seed,
        styleImage: style
          ? { image: { base64: style.base64, format: style.format }, width: style.width, height: style.height }
          : undefined,
        styleTraits: spec.styleTraits,
        targetPalette: targetPaletteFor(spec),
      })
      return { jobId: res.background_job_id, metadata: { imageProFlash: proFlashRecord(res) } }
    }
    if (spec.generator === "uiElement") {
      const concept = styleImages[0]
      const res = await this.client.generateUiV2({
        description: spec.prompt,
        width: spec.width,
        height: spec.height,
        conceptImage: concept
          ? { image: { base64: concept.base64, format: concept.format }, width: concept.width, height: concept.height }
          : undefined,
        colorPalette: spec.uiColorPalette,
        noBackground: spec.noBackground,
        seed: spec.seed,
        targetPalette: targetPaletteFor(spec),
      })
      return { jobId: res.background_job_id }
    }

    if (spec.generator === "pixflux") {
      const swatch = spec.palette.length
        ? paletteSwatch(spec.palette).toString("base64")
        : undefined
      const { png } = await this.client.createImagePixflux({
        description: spec.prompt,
        width: spec.width,
        height: spec.height,
        noBackground: spec.noBackground,
        paletteSwatchBase64: swatch,
        outline: spec.outline,
        shading: spec.shading,
        detail: spec.detail,
        // Only a view the style states: the resolved default would steer every scene and banner top-down.
        view: spec.styleView,
        textGuidanceScale: spec.textGuidanceScale,
        direction: spec.subjectDirection,
        isometric: spec.isometric,
        backgroundRemoval: spec.backgroundRemoval,
        seed: spec.seed,
        ...(await initImageArgs(spec)),
      })
      const jobId = randomUUID()
      writeFileSync(path.join(PixelLabProvider.cacheDir(), `${jobId}.png`), png)
      return { jobId }
    }

    if (spec.generator === "tiles") {
      const res = await this.client.createTilesPro({
        description: spec.prompt,
        tileSize: spec.tileSize,
        tileHeight: spec.tileHeight,
        tileType: spec.tileType,
        tileView: spec.tileView,
        tileViewAngle: spec.tileViewAngle,
        tileDepthRatio: spec.tileDepthRatio,
        tileFlatTopPx: spec.tileFlatTopPx,
        obliqueLean: spec.obliqueLean,
        tileFeature: spec.tileFeature,
        buildingWallTiles: spec.buildingWallTiles,
        buildingLayout: spec.buildingLayout,
        buildingWallDescription: spec.buildingWallDescription,
        buildingFloorDescription: spec.buildingFloorDescription,
        buildingFloor2Description: spec.buildingFloor2Description,
        buildingWallAngle: spec.buildingWallAngle,
        roofProfile: spec.buildingRoofProfile,
        elevation: spec.tileElevation,
        stepSlope: spec.tileStepSlope,
        boundaryAmplitude: spec.tileBoundaryAmplitude,
        boundarySeed: spec.tileBoundarySeed,
        outlineMode: spec.outlineMode,
        seed: spec.seed,
        // TilesProStyleImage is flat and wants the reference's real dimensions,
        // unlike 1dir's {type, base64, format} payload.
        styleImages: styleImages.map(({ base64, width, height }) => ({ base64, width, height })),
        targetPalette: targetPaletteFor(spec),
      })
      return { jobId: res.tile_id, metadata: { backgroundJobId: res.background_job_id } }
    }

    if (spec.generator === "terrain" && spec.terrainOrientation === "sidescroller") {
      const baseTileIds = await this.terrainBaseTileIds(context?.terrainLinks)
      const res = await this.client.createTilesetSidescroller({
        lowerDescription: spec.terrainLowerDescription!,
        transitionDescription: spec.terrainTransitionDescription,
        lowerBaseTileId: baseTileIds.lower,
        tileSize: spec.terrainTileSize,
        transitionSize: spec.terrainTransitionSize,
        outline: spec.outline,
        shading: spec.shading,
        detail: spec.detail,
        seed: spec.seed,
        mode: spec.terrainMode,
        enhance: spec.terrainEnhance,
        platformThickness: spec.terrainPlatformThickness,
        lowerReferenceImage: await terrainReferenceImage(spec, "lower"),
        transitionReferenceImage: await terrainReferenceImage(spec, "transition"),
      })
      return {
        jobId: res.tileset_id,
        metadata: {
          backgroundJobId: res.background_job_id,
          ...(Object.keys(baseTileIds).length ? { baseTileIds } : {}),
        },
      }
    }

    if (spec.generator === "terrain") {
      const baseTileIds = await this.terrainBaseTileIds(context?.terrainLinks)
      const res = await this.client.createTileset({
        lowerDescription: spec.terrainLowerDescription!,
        upperDescription: spec.terrainUpperDescription!,
        transitionDescription: spec.terrainTransitionDescription,
        lowerBaseTileId: baseTileIds.lower,
        upperBaseTileId: baseTileIds.upper,
        tileSize: spec.terrainTileSize,
        mode: spec.terrainMode,
        shapeStyle: spec.terrainShapeStyle,
        spreadX: spec.terrainSpreadX,
        slopeSize: spec.terrainSlopeSize,
        raggedness: spec.terrainRaggedness,
        roundness: spec.terrainRoundness,
        boundaryAmplitude: spec.terrainBoundaryAmplitude,
        boundarySeed: spec.terrainBoundarySeed,
        stepSlope: spec.terrainStepSlope,
        connectDiagonals: spec.terrainConnectDiagonals,
        transitionSize: spec.terrainTransitionSize,
        view: spec.terrainView,
        outline: spec.outline,
        shading: spec.shading,
        detail: spec.detail,
        seed: spec.seed,
        targetPalette: targetPaletteFor(spec),
        shapeSeed: spec.terrainShapeSeed,
        sideWallThickness: spec.terrainSideWallThickness,
        sideWallPlacement: spec.terrainSideWallPlacement,
        enhance: spec.terrainEnhance,
        lowerWalkable: spec.terrainLowerWalkable,
        upperWalkable: spec.terrainUpperWalkable,
        lowerReferenceImage: await terrainReferenceImage(spec, "lower"),
        upperReferenceImage: await terrainReferenceImage(spec, "upper"),
        transitionReferenceImage: await terrainReferenceImage(spec, "transition"),
      })
      return {
        jobId: res.tileset_id,
        metadata: {
          backgroundJobId: res.background_job_id,
          ...(Object.keys(baseTileIds).length ? { baseTileIds } : {}),
        },
      }
    }

    if (spec.generator === "isometricTile") {
      const res = await this.client.createIsometricTile({
        description: spec.prompt,
        imageWidth: spec.width,
        imageHeight: spec.height,
        tileSize: spec.isometricTileSize,
        tileShape: spec.isometricTileShape,
        outline: spec.outline,
        shading: spec.shading,
        detail: spec.detail,
        seed: spec.seed,
        ...(await initImageArgs(spec)),
      })
      return { jobId: res.tile_id, metadata: { backgroundJobId: res.background_job_id } }
    }

    if (spec.generator === "imagePro") {
      const res = await this.client.createImagePro({
        description: spec.prompt,
        width: spec.width,
        height: spec.height,
        noBackground: spec.noBackground,
        seed: spec.seed,
        targetPalette: targetPaletteFor(spec),
      })
      // Like a revision, jobId is the background_job_id itself: there is no
      // separate resource id to poll, so pollImagePro polls it directly.
      return { jobId: res.background_job_id }
    }

    if (spec.generator === "1dir") {
      // A batch member never submits on its own — the pipeline (submit.ts)
      // fans the leader's single job out to every member's lock entry
      // directly. Reaching this with a member spec would double-submit the
      // whole batch, so refuse loudly rather than silently duplicate spend.
      if (spec.batch?.role === "member") {
        throw new Error(`${spec.styleId}/${spec.assetId}: a batch member cannot submit on its own`)
      }
      const res = await this.client.create1Direction({
        description: spec.prompt,
        size: spec.size,
        view: spec.view === "sidescroller" ? "sidescroller" : "top-down",
        styleImages,
        // The leader's own subject is item_descriptions[0], so `description`
        // matches it exactly. Confirmed live: item_descriptions[0] owns
        // candidate slot 0 (a 3-item batch returned exactly the declared
        // items at frames 0/1/2, in order; docs/GENERATORS.md#1dir), so
        // sending the same text as `description` too is redundant but
        // harmless, not a hedge against ambiguity.
        itemDescriptions: spec.batch?.role === "leader" ? spec.batch.itemDescriptions : undefined,
        targetPalette: targetPaletteFor(spec),
      })
      return { jobId: res.object_id, metadata: { backgroundJobId: res.background_job_id } }
    }
    const res = await this.client.createMapObject({
      description: spec.prompt,
      width: spec.width,
      height: spec.height,
      view: spec.view,
      outline: spec.outline,
      shading: spec.shading,
      detail: spec.detail,
      seed: spec.seed,
      ...(await initImageArgs(spec)),
      scene: spec.scene ? mapScenePayload(spec) : undefined,
    })
    return { jobId: res.object_id, metadata: { backgroundJobId: res.background_job_id } }
  }

  /**
   * `inpaint` reads the mask as PixelLab's own convention: white marks the
   * area to generate, black the area to preserve (`InpaintV3Request`'s own
   * field description). Unlike ComfyUI's revision graph, there is no
   * configurable side to this — document it as fixed rather than leave an
   * agent to guess, the way docs/REVISIONS.md tells a ComfyUI author to test
   * their own graph.
   */
  private async submitRevision(spec: ResolvedSpec): Promise<{ jobId: string; metadata?: Record<string, unknown> }> {
    const revision = spec.revision!
    if (!revision.sourceSha256 || !revision.sourceFormat || revision.sourceWidth == null || revision.sourceHeight == null) {
      throw new Error(`${spec.styleId}/${spec.assetId}: revision source is not ready`)
    }
    // A member-set source sends every member, in role order; a single
    // source sends its one file. Either way each file's bytes are proven to
    // be what the spec's identity hashed before any of them is spent on.
    const sourceFiles = revision.sourceMembers ?? [{ file: revision.sourceFile, sha256: revision.sourceSha256, format: revision.sourceFormat }]
    const images: Base64Image[] = sourceFiles.map((member) => {
      const bytes = readFileSync(member.file)
      if (sha256(bytes) !== member.sha256) {
        throw new Error(`${spec.styleId}/${spec.assetId}: revision source changed after the manifest was resolved`)
      }
      return { base64: bytes.toString("base64"), format: member.format }
    })
    const image = images[0]!
    const width = revision.sourceWidth
    const height = revision.sourceHeight
    const roles = revision.sourceMembers?.map((member) => member.role)

    // Pro Flash edit and inpaint: the same model the character/object
    // pro-flash engine uses, at a fraction of the Pro endpoints' price.
    if (revision.engine === "pro-flash") {
      if (revision.mode === "inpaint") {
        if (!revision.maskFile || !revision.maskSha256 || !revision.maskFormat) {
          throw new Error(`${spec.styleId}/${spec.assetId}: revision mask is not ready`)
        }
        const maskBytes = readFileSync(revision.maskFile)
        if (sha256(maskBytes) !== revision.maskSha256) {
          throw new Error(`${spec.styleId}/${spec.assetId}: revision mask changed after the manifest was resolved`)
        }
        const res = await this.client.inpaintImageProFlash({
          image,
          maskImage: { base64: maskBytes.toString("base64"), format: revision.maskFormat },
          description: spec.prompt,
          noBackground: spec.noBackground,
          seed: spec.seed,
        })
        return { jobId: res.background_job_id, metadata: { imageProFlash: proFlashRecord(res) } }
      }
      const res = await this.client.editImageProFlash({
        image,
        description: spec.prompt,
        noBackground: spec.noBackground,
        seed: spec.seed,
      })
      return { jobId: res.background_job_id, metadata: { imageProFlash: proFlashRecord(res) } }
    }

    if (revision.mode === "inpaint") {
      if (!revision.maskFile || !revision.maskSha256 || !revision.maskFormat) {
        throw new Error(`${spec.styleId}/${spec.assetId}: revision mask is not ready`)
      }
      const maskBytes = readFileSync(revision.maskFile)
      if (sha256(maskBytes) !== revision.maskSha256) {
        throw new Error(`${spec.styleId}/${spec.assetId}: revision mask changed after the manifest was resolved`)
      }
      const res = await this.client.inpaintV3({
        description: spec.prompt,
        image,
        width,
        height,
        maskImage: { base64: maskBytes.toString("base64"), format: revision.maskFormat },
        noBackground: spec.noBackground,
        seed: spec.seed,
      })
      return { jobId: res.background_job_id }
    }

    // reduce-colors and correct-pixelart are PixelLab's "Cleanup" tier: both
    // are ordinary synchronous REST calls with no background_job_id, exactly
    // like pixflux's own /create-image-pixflux — the result is already in
    // hand when this function returns, so it is cached locally under a fresh
    // id the same way pixflux's is, and `poll()` below just checks the file
    // exists. `spec.prompt` describes nothing to either endpoint (there is no
    // text instruction here); it stays a manifest-only label.
    if (revision.mode === "reduce-colors") {
      let paletteImage: Base64Image | undefined
      if (revision.paletteImageFile) {
        if (!revision.paletteImageSha256 || !revision.paletteImageFormat) {
          throw new Error(`${spec.styleId}/${spec.assetId}: revision palette image is not ready`)
        }
        const paletteBytes = readFileSync(revision.paletteImageFile)
        if (sha256(paletteBytes) !== revision.paletteImageSha256) {
          throw new Error(`${spec.styleId}/${spec.assetId}: revision palette image changed after the manifest was resolved`)
        }
        paletteImage = { base64: paletteBytes.toString("base64"), format: revision.paletteImageFormat }
      }
      const res = await this.client.reduceColors({
        images,
        numColors: revision.numColors,
        paletteImage,
        dithering: revision.dithering,
        ditheringStrength: revision.ditheringStrength,
      })
      return this.cacheCleanupResult(res.pngs, res.usage, roles, revision.sourceFps)
    }
    if (revision.mode === "correct-pixelart") {
      const res = await this.client.correctPixelart({ images, strength: revision.strength })
      return this.cacheCleanupResult(res.pngs, res.usage, roles, revision.sourceFps)
    }
    if (revision.mode === "remove-background") {
      if (width == null || height == null) throw new Error(`${spec.styleId}/${spec.assetId}: remove-background needs the source's size`)
      const res = await this.client.removeBackground({
        image,
        width,
        height,
        task: revision.removalTask,
        text: revision.description,
        seed: spec.seed,
      })
      return this.cacheCleanupResult([res.png], res.usage, roles, revision.sourceFps)
    }
    // normal-map is a background job; a loop's frames go left to right as one
    // strip, and the roles ride in the metadata so `pollNormalMap` can cut
    // the returned strip back into the same files.
    if (revision.mode === "normal-map") {
      const strip: Base64Image = roles
        ? { base64: joinStripPng(images.map((member) => Buffer.from(member.base64, "base64"))).toString("base64"), format: "png" }
        : image
      const res = await this.client.normalMap({
        image: strip,
        frames: roles?.length ?? 1,
        convention: revision.convention,
        mode: revision.normalMapMode,
        kind: revision.normalMapKind,
        shape: {
          strength: revision.normalMapStrength,
          outlineRounding: revision.outlineRounding,
          partShapes: revision.partShapes,
          surfaceDetail: revision.surfaceDetail,
          detailSoftness: revision.detailSoftness,
        },
      })
      return {
        jobId: res.background_job_id,
        metadata: roles
          ? { revisionMembers: roles, ...(revision.sourceFps != null ? { revisionFps: revision.sourceFps } : {}) }
          : {},
      }
    }

    // interpolate and edit-animation are background jobs that complete with
    // a frame list, like animate below, and land in the same review.
    if (revision.mode === "interpolate") {
      const lastFrame = this.readLastFrame(spec)
      if (!lastFrame) throw new Error(`${spec.styleId}/${spec.assetId}: interpolate needs lastFrame, the ending keyframe`)
      const res = await this.client.interpolationV2({
        startImage: image,
        endImage: lastFrame,
        width,
        height,
        action: spec.prompt,
        seed: spec.seed,
        noBackground: spec.noBackground,
        targetPalette: targetPaletteFor(spec),
      })
      return { jobId: res.background_job_id }
    }
    if (revision.mode === "edit-animation") {
      const res = await this.client.editAnimationV2({
        frames: images,
        width,
        height,
        description: spec.prompt,
        seed: spec.seed,
        noBackground: spec.noBackground,
        targetPalette: targetPaletteFor(spec),
      })
      return { jobId: res.background_job_id }
    }

    // animate and animate-pixminimax are real async jobs, unlike the two
    // Cleanup-tier modes above — PixelLab generates new frames rather than
    // transforming the source in place, so this is a plain background job
    // like inpaint/image-to-image, not a locally-cached synchronous result.
    if (revision.mode === "animate" || revision.mode === "animate-pixminimax") {
      const lastFrame = this.readLastFrame(spec)
      if (revision.mode === "animate") {
        const res = await this.client.animateWithTextV3({
          firstFrame: image,
          lastFrame,
          action: spec.prompt,
          frameCount: revision.frames,
          seed: spec.seed,
          noBackground: spec.noBackground,
          enhancePrompt: revision.enhancePrompt,
          driftThreshold: revision.driftThreshold,
        })
        return { jobId: res.background_job_id }
      }
      const res = await this.client.animatePixminimax({
        firstFrame: image,
        lastFrame,
        description: spec.prompt,
        frameCount: revision.frames,
        seed: spec.seed,
        noBackground: spec.noBackground,
        enhancePrompt: revision.enhancePrompt,
        direction: revision.direction,
        ...(spec.view === "side" || spec.view === "low top-down" || spec.view === "high top-down" ? { view: spec.view } : {}),
        subjectDescription: revision.subjectDescription,
        initialPose: revision.initialPose,
        driftThreshold: revision.driftThreshold,
      })
      return { jobId: res.background_job_id }
    }

    // animate-skeleton poses `image` frame-by-frame from a supplied
    // skeleton per frame, rather than a text motion description alone —
    // still a plain async background job, same family as animate/
    // animate-pixminimax above. Deliberately does NOT call
    // `client.estimateSkeleton()` anywhere in this path (see that method's
    // own doc comment): the keypoints file is read and verified exactly
    // like every other auxiliary revision input (mask/lastFrame/
    // paletteImage), never derived from a live call at submit time.
    if (revision.mode === "animate-skeleton") {
      if (!revision.keypointsFile || !revision.keypointsSha256 || !revision.skeleton) {
        throw new Error(`${spec.styleId}/${spec.assetId}: revision keypoints are not ready`)
      }
      const keypointsBytes = readFileSync(revision.keypointsFile)
      if (sha256(keypointsBytes) !== revision.keypointsSha256) {
        throw new Error(`${spec.styleId}/${spec.assetId}: revision keypoints changed after the manifest was resolved`)
      }
      // PixelLab's advice for a custom rig: `dog` for a four-legged body, `mannequin` for the rest.
      const rig = revision.skeleton.rig
      const templateId = revision.skeletonTemplate ?? (rig ? (revision.skeleton.kind === "four-legged" ? "dog" : "mannequin") : undefined)
      const res = await this.client.animateWithSkeletonV3({
        firstFrame: image,
        firstFrameKeypoints: revision.skeleton.firstFrameKeypoints,
        keypoints: revision.skeleton.frames,
        ...(rig ? { rig } : {}),
        ...(revision.writeMotionFrames != null ? { writeMotionFrames: revision.writeMotionFrames } : {}),
        direction: revision.direction!,
        // The style's camera, when it is one this endpoint knows; its enum is
        // narrower than a style's free-string `view`.
        ...(spec.view === "side" || spec.view === "low top-down" || spec.view === "high top-down" ? { view: spec.view } : {}),
        templateId,
        action: spec.prompt,
        description: revision.description,
        seed: spec.seed,
        noBackground: spec.noBackground,
      })
      return { jobId: res.background_job_id }
    }

    // image-to-image: PixelLab has no denoise-strength knob on this
    // endpoint, so a declared `strength` has nowhere to go. Refuse rather
    // than silently drop what the manifest asked for.
    if (revision.strength != null) {
      throw new Error(
        `${spec.styleId}/${spec.assetId}: PixelLab image-to-image revisions take no strength; ` +
          "edit-images-v2 always applies the full instruction",
      )
    }
    const res = await this.client.editImagesV2({
      description: spec.prompt,
      image,
      width,
      height,
      noBackground: spec.noBackground,
      seed: spec.seed,
    })
    return { jobId: res.background_job_id }
  }

  /** A revision's pinned ending frame, proven to be the bytes the spec hashed; undefined when none is declared. */
  private readLastFrame(spec: ResolvedSpec): Base64Image | undefined {
    const revision = spec.revision!
    if (!revision.lastFrameFile) return undefined
    if (!revision.lastFrameSha256 || !revision.lastFrameFormat) {
      throw new Error(`${spec.styleId}/${spec.assetId}: revision last frame is not ready`)
    }
    const bytes = readFileSync(revision.lastFrameFile)
    if (sha256(bytes) !== revision.lastFrameSha256) {
      throw new Error(`${spec.styleId}/${spec.assetId}: revision last frame changed after the manifest was resolved`)
    }
    return { base64: bytes.toString("base64"), format: revision.lastFrameFormat }
  }

  /**
   * Park a synchronous Cleanup-tier result the way pixflux parks its own:
   * one `<id>.png` for a single image, or `<id>-<n>.png` per member with the
   * member roles recorded so `pollCachedRevision` hands them back under the
   * same names the parent's set used.
   */
  private cacheCleanupResult(
    pngs: Buffer[],
    usage: unknown,
    roles: string[] | undefined,
    fps: number | undefined,
  ): { jobId: string; metadata: Record<string, unknown> } {
    const jobId = randomUUID()
    if (!roles) {
      writeFileSync(path.join(PixelLabProvider.cacheDir(), `${jobId}.png`), pngs[0]!)
      return { jobId, metadata: { revisionUsage: usage } }
    }
    for (const [index, png] of pngs.entries()) {
      writeFileSync(path.join(PixelLabProvider.cacheDir(), `${jobId}-${index}.png`), png)
    }
    return { jobId, metadata: { revisionUsage: usage, revisionMembers: roles, ...(fps != null ? { revisionFps: fps } : {}) } }
  }

  /**
   * What a background job actually billed, once its own record is still
   * around to ask; see `billedFromUsage`. A stale or already-cleaned-up job
   * (a map object's record expires in hours; see `pollMap`) means "not
   * known", not a failure worth surfacing.
   */
  private async billedForJob(backgroundJobId: string | null | undefined): Promise<BilledAmount | null> {
    return (await this.readFinishedJob(backgroundJobId)).billed
  }

  /** A finished background job's bill (see `billedForJob`) and its `last_response`, read once. */
  private async readFinishedJob(
    backgroundJobId: string | null | undefined,
  ): Promise<{ billed: BilledAmount | null; lastResponse: Record<string, unknown> | null }> {
    if (!backgroundJobId) return { billed: null, lastResponse: null }
    try {
      const job = await this.client.getBackgroundJob(backgroundJobId)
      const lastResponse = (job.last_response as Record<string, unknown> | null | undefined) ?? null
      // The job's `usage` can be the schema's dollar-shaped example with a
      // zero (a v3 base read `{usd: 0}` against an estimate of 2
      // generations); its copy at `last_response.billing_usage` is tried
      // next, and a zero in dollars is "not known", never a bill of nothing.
      const nested = (job.last_response as { billing_usage?: PixelLabUsage | null } | null | undefined)?.billing_usage
      for (const usage of [job.usage, nested]) {
        const billed = billedFromUsage(usage)
        if (billed && !(billed.unit === "usd" && billed.amount === 0)) return { billed, lastResponse }
      }
      return { billed: null, lastResponse }
    } catch {
      return { billed: null, lastResponse: null }
    }
  }

  async poll(jobId: string, generator: Generator, context?: PollContext, options?: ProviderCallOptions): Promise<JobState> {
    const scoped = this.scoped(options)
    if (scoped) return scoped.poll(jobId, generator, context)
    // A revision has no resource-specific status endpoint the way a map
    // object, tile set, or character does: /inpaint-v3 and /edit-images-v2
    // both hand back a plain background job, so jobId here already *is* the
    // background_job_id. `generator` alone cannot tell a revision apart from
    // an ordinary submission of the same base generator, which is why this
    // checks the spec the pipeline threads through PollContext instead.
    const revisionMode = context?.spec?.revision?.mode
    if (revisionMode === "reduce-colors" || revisionMode === "correct-pixelart" || revisionMode === "remove-background") {
      return this.pollCachedRevision(jobId, context)
    }
    if (revisionMode === "normal-map") return this.pollNormalMap(jobId, context)
    if (
      revisionMode === "animate" || revisionMode === "animate-pixminimax" || revisionMode === "animate-skeleton" ||
      revisionMode === "interpolate" || revisionMode === "edit-animation"
    ) {
      return this.pollAnimateRevision(jobId, context)
    }
    if (context?.spec?.revision) return this.pollRevision(jobId)
    if (generator === "vfx") return this.pollVfx(jobId, context)
    // A Pro Flash image is a plain background job completing with one
    // image, the same as an image-to-image revision; its ids were recorded
    // at submit.
    if (generator === "imageProFlash") return this.pollRevision(jobId)
    if (generator === "pixflux") {
      const file = path.join(PixelLabProvider.cacheDir(), `${jobId}.png`)
      if (existsSync(file)) {
        const sourceUrl = `file://${file}`
        return { status: "ready", objectId: jobId, sourceUrl, sources: [{ url: sourceUrl }] }
      }
      // The bytes only ever lived here, so a missing file means the temp dir
      // was cleared. Nothing to recover from upstream, so say so plainly.
      return {
        status: "failed",
        error: "pixflux result is no longer cached locally; re-run submit for this asset",
      }
    }
    if (generator === "map") return this.pollMap(jobId, context)
    if (generator === "tiles") return this.pollTiles(jobId, Boolean(context?.tileFeature), context)
    if (generator === "terrain") return this.pollTerrain(jobId, context)
    if (generator === "isometricTile") return this.pollIsometricTile(jobId, context)
    if (generator === "imagePro") return this.pollImagePro(jobId)
    if (generator === "character") return this.pollCharacter(jobId, context)
    if (generator === "objectPro") return this.pollObjectPro(jobId, context)
    if (generator === "uiAsset") return this.pollUiAsset(jobId, context)
    if (generator === "uiElement") return this.pollUiElement(jobId)

    const backgroundJobId = context?.metadata?.backgroundJobId as string | undefined
    const obj = await this.client.getObject(jobId)
    if (obj.status === "review") {
      return { status: "review", candidateUrls: obj.frame_urls ?? [], billed: await this.billedForJob(backgroundJobId) }
    }
    if (obj.status === "completed") {
      const url = firstUrl(obj.rotation_urls) ?? obj.preview_url ?? null
      return { status: "ready", objectId: obj.id, sourceUrl: url, sources: url ? [{ url }] : [], billed: await this.billedForJob(backgroundJobId) }
    }
    if (obj.status === "failed") return { status: "failed", error: "generation failed upstream" }
    return {
      status: "processing",
      progressPercent: obj.progress_percent ?? null,
      etaSeconds: obj.eta_seconds ?? null,
    }
  }

  /**
   * `reduce-colors` and `correct-pixelart` results are already on disk by
   * the time `poll` is first called — `submitRevision` wrote them
   * synchronously, the same way `pixflux`'s poll branch above checks its own
   * cache file rather than a provider resource. The billed amount, if any,
   * travels through `context.metadata.revisionUsage` since there is no
   * background job to ask afterwards the way `billedForJob` does for async
   * work.
   */
  /**
   * Render a `vfx` asset with the VFX workbench, which is synchronous and
   * free. The frames are cut from the exported sheet and parked in the
   * cache like pixflux's bytes; the export's download folder is recorded so
   * `poll` can cut them again if the cache is cleared.
   *
   * A regeneration exports over the effect this asset rendered last time, so
   * My effects keeps one entry per asset, unless that effect has changed on
   * pixellab.ai since (someone moved its sliders) or is gone. Then a new
   * effect is saved and the edited one is left alone.
   */
  private async submitVfx(spec: ResolvedSpec, context?: SubmitContext): Promise<{ jobId: string; metadata?: Record<string, unknown> }> {
    const vfx = spec.vfx!
    if (vfx.description) return this.submitVfxArtist(spec, context)
    if (!this.mcp) throw new Error("PixelLab vfx renders over PixelLab's MCP server, which this provider was built without")
    let sprite: string | undefined
    if (vfx.sprite && "reference" in vfx.sprite) {
      sprite = vfx.sprite.reference
    } else if (vfx.sprite) {
      const { file } = vfx.sprite
      if (!existsSync(file)) throw new Error(`vfx sprite does not exist yet: ${file}`)
      const bytes = readFileSync(file)
      if (sha256(bytes) !== vfx.sprite.sha256) {
        throw new Error(`vfx sprite changed after the manifest was resolved: ${file}; run the command again`)
      }
      const format = imageMetadata(bytes)?.format ?? "png"
      sprite = `data:image/${format};base64,${bytes.toString("base64")}`
    }

    const previous = (context?.replacedMetadata?.vfx ?? context?.lastGenerationMetadata?.vfx) as
      | { effectId?: string; recipe?: Record<string, unknown> | null }
      | undefined
    let replace: string | undefined
    let newEffect: string | undefined
    if (previous?.effectId) {
      const upstream = await readSavedVfxRecipe(this.mcp, previous.effectId)
      if (!upstream) newEffect = `effect ${previous.effectId} is no longer in My effects`
      else if (!previous.recipe || vfxRecipeSha256(upstream) !== vfxRecipeSha256(previous.recipe)) {
        newEffect = `effect ${previous.effectId} changed on pixellab.ai since it was rendered; it was kept`
      } else replace = previous.effectId
    }

    const jobId = randomUUID()
    const facts = (exported: VfxExport, name: string) => ({
      effectId: exported.effectId,
      editUrl: exported.editUrl,
      name,
      imageId: exported.imageId,
      width: exported.width,
      height: exported.height,
      frames: exported.frames,
      fps: exported.fps,
      loop: exported.loop,
      anchor: exported.anchor,
      downloadBase: exported.downloadBase,
      files: exported.files,
      replaced: replace ?? null,
      ...(newEffect ? { newEffect } : {}),
    })
    const { exported, recipe, name } = await runVfxWorkbench(this.mcp, {
      preset: vfx.preset,
      recipe: vfx.recipe?.recipe,
      parts: vfx.parts,
      sprite,
      fps: vfx.fps,
      name: vfx.name,
      defaultName: vfx.name,
      replace,
      notes: `pixelkiln ${spec.styleId}/${spec.assetId}`,
      // The effect exists from here on; record it before anything else can fail.
      onExported: (done, effectName) => context?.checkpoint({ jobId, complete: true, metadata: { vfx: facts(done, effectName) } }),
    })
    await this.cacheVfxFrames(jobId, exported, workbenchVfxUrls(exported))
    return { jobId, metadata: { vfx: { ...facts(exported, name), recipe } } }
  }

  /**
   * Ask PixelLab's VFX artist (`POST /vfx`) for a `vfx` description: a
   * plain background job, polled by `pollVfxArtist`. Every submission is a
   * new effect. The manifest's description is the whole effect, not a change
   * to an earlier one, so it is never sent with `effect_id`; the effect this
   * asset made last time stays in My effects and its id is recorded here.
   */
  private async submitVfxArtist(spec: ResolvedSpec, context?: SubmitContext): Promise<{ jobId: string; metadata?: Record<string, unknown> }> {
    const vfx = spec.vfx!
    let sprite: { base64: string; format: "png" } | undefined
    if (vfx.sprite && "reference" in vfx.sprite) {
      throw new Error("PixelLab's VFX artist takes a sprite's pixels, not a PixelLab reference; point vfx.sprite at a PNG file")
    } else if (vfx.sprite) {
      const { file } = vfx.sprite
      if (!existsSync(file)) throw new Error(`vfx sprite does not exist yet: ${file}`)
      const bytes = readFileSync(file)
      if (sha256(bytes) !== vfx.sprite.sha256) {
        throw new Error(`vfx sprite changed after the manifest was resolved: ${file}; run the command again`)
      }
      const taken = vfxArtistSprite(bytes, `vfx sprite ${file}`, vfx.spriteFrames ?? 1).image
      // The manifest tracks a PNG; a GIF renamed .png would bring frames the plan never priced.
      if (taken.format !== "png") throw new Error(`vfx sprite must be a PNG: ${file}`)
      sprite = { base64: taken.base64, format: "png" }
    }
    const previous = (context?.replacedMetadata?.vfx ?? context?.lastGenerationMetadata?.vfx) as { effectId?: unknown } | undefined
    const artist = vfx.artist ?? "lite"
    const submitted = await this.client.createVfx({
      description: vfx.description!,
      artist,
      sprite,
      spriteFrames: vfx.spriteFrames,
      spriteFps: vfx.spriteFps,
      name: vfx.name,
    })
    return {
      jobId: submitted.background_job_id,
      metadata: {
        vfx: {
          artist,
          quotedGenerations: submitted.quoted_generations ?? null,
          ...(typeof previous?.effectId === "string" ? { previousEffect: previous.effectId } : {}),
        },
      },
    }
  }

  /** Cut an export's sheet into frames, with a sidecar `poll` reads without any lock metadata. */
  private async cacheVfxFrames(
    jobId: string,
    facts: { effectId: string; width: number; height: number; frames: number; fps: number; loop: boolean },
    urls: { sheet: string; atlas?: string },
    atlas?: unknown,
  ): Promise<void> {
    const sheet = await this.client.download(urls.sheet)
    const frameAtlas = atlas ?? (urls.atlas ? JSON.parse((await this.client.download(urls.atlas)).toString("utf8")) : undefined)
    const frames = sliceVfxSheet(sheet, facts, frameAtlas)
    const dir = PixelLabProvider.cacheDir("vfx")
    frames.forEach((frame, index) => writeFileSync(path.join(dir, `${jobId}-${index}.png`), frame))
    writeFileSync(
      path.join(dir, `${jobId}.json`),
      JSON.stringify({ effectId: facts.effectId, count: frames.length, fps: facts.fps, loop: facts.loop }),
    )
  }

  private async pollVfx(jobId: string, context?: PollContext): Promise<JobState> {
    const dir = PixelLabProvider.cacheDir("vfx")
    const sidecar = path.join(dir, `${jobId}.json`)
    const cached = () => {
      if (!existsSync(sidecar)) return null
      const facts = JSON.parse(readFileSync(sidecar, "utf8")) as { effectId: string; count: number; fps: number; loop: boolean }
      const files = Array.from({ length: facts.count }, (_, index) => path.join(dir, `${jobId}-${index}.png`))
      return files.every((file) => existsSync(file)) ? { facts, files } : null
    }
    let found = cached()
    const recorded = context?.metadata?.vfx as
      | (Partial<Parameters<PixelLabProvider["cacheVfxFrames"]>[1]> & {
          artist?: string
          downloadBase?: string
          files?: unknown
          fileUrls?: { sheet?: string; atlas?: string }
        })
      | undefined
    let artistDone: { vfx: Record<string, unknown>; billed: BilledAmount | null } | undefined
    if (!found && recorded?.artist) {
      if (recorded.fileUrls?.sheet && recorded.effectId) {
        // Delivered before and the cache was cleared; the files are still downloadable.
        await this.cacheVfxFrames(jobId, recorded as Parameters<PixelLabProvider["cacheVfxFrames"]>[1], {
          sheet: recorded.fileUrls.sheet,
          atlas: recorded.fileUrls.atlas,
        })
      } else {
        const job = await this.client.getBackgroundJob(jobId)
        if (job.status === "failed") return { status: "failed", error: `vfx job failed upstream${vfxJobFailure(job.last_response)}` }
        if (job.status !== "completed") return { status: "processing" }
        try {
          artistDone = await this.cacheVfxArtistResult(jobId, job.last_response ?? {}, recorded)
        } catch (error) {
          // An unrecognized result is not transient; polling again would see the same.
          return { status: "failed", error: error instanceof Error ? error.message : String(error) }
        }
        artistDone.billed = billedFromUsage(job.usage)
      }
      found = cached()
    } else if (!found && recorded?.downloadBase && Array.isArray(recorded.files)) {
      // The cache was cleared; the export's files are still downloadable.
      const exported = recorded as Parameters<PixelLabProvider["cacheVfxFrames"]>[1] & Pick<VfxExport, "downloadBase" | "files">
      await this.cacheVfxFrames(jobId, exported, workbenchVfxUrls(exported))
      found = cached()
    }
    if (!found) {
      return {
        status: "failed",
        error: recorded?.artist
          ? "vfx frames are no longer cached locally and their download links were not recorded; re-run submit for this asset (paid)"
          : "vfx frames are no longer cached locally; re-run submit for this asset (free)",
      }
    }
    const { facts, files } = found
    const sources = files.length === 1
      ? [{ url: `file://${files[0]}` }]
      : files.map((file, index) => ({ url: `file://${file}`, role: `frame-${String(index).padStart(2, "0")}` }))
    const metadata = {
      ...(files.length > 1 ? { frameSet: { fps: facts.fps, count: files.length, loop: facts.loop } } : {}),
      ...(artistDone ? { vfx: artistDone.vfx } : {}),
    }
    return {
      status: "ready",
      objectId: facts.effectId,
      sourceUrl: sources[0]!.url,
      sources,
      ...(Object.keys(metadata).length ? { metadata } : {}),
      billed: artistDone?.billed ?? null,
    }
  }

  /**
   * A delivered VFX artist job: cut its sheet into the cache and return the
   * effect's facts, merged over what submit recorded (poll replaces the
   * whole `vfx` key). Download links are kept only when they carry no
   * credential, so a committed lockfile never holds a signed URL.
   */
  private async cacheVfxArtistResult(
    jobId: string,
    done: Record<string, unknown>,
    recorded: Record<string, unknown> | undefined,
  ): Promise<{ vfx: Record<string, unknown>; billed: BilledAmount | null }> {
    const result = parseVfxArtistResult(done, jobId)
    const atlas = result.atlas ? JSON.parse((await this.client.download(result.atlas.url)).toString("utf8")) : undefined
    const size = vfxArtistFrameFacts(result, atlas)
    // PixelLab documents fps and loop on every result; these stand in only if
    // one is missing: its sprite default and a one-shot effect.
    const facts = { effectId: result.effectId, ...size, fps: result.fps ?? 12, loop: result.loop ?? false }
    await this.cacheVfxFrames(jobId, facts, { sheet: result.sheet.url }, atlas)
    const urls = [result.sheet.url, ...(result.atlas ? [result.atlas.url] : [])]
    return {
      vfx: {
        ...recorded,
        ...facts,
        editUrl: result.editUrl,
        name: result.name,
        message: result.message,
        anchor: result.anchor,
        parts: result.parts,
        files: result.files.map((file) => file.name),
        ...(urls.every(shouldPersistSourceUrl)
          ? { fileUrls: { sheet: result.sheet.url, ...(result.atlas ? { atlas: result.atlas.url } : {}) } }
          : {}),
      },
      billed: null,
    }
  }

  private async pollCachedRevision(jobId: string, context?: PollContext): Promise<JobState> {
    const usage = context?.metadata?.revisionUsage as PixelLabUsage | undefined
    const roles = context?.metadata?.revisionMembers
    const gone: JobState = {
      status: "failed",
      error: "revision result is no longer cached locally; re-run submit for this asset",
    }
    if (Array.isArray(roles) && roles.length) {
      const sources = roles.map((role, index) => ({
        url: `file://${path.join(PixelLabProvider.cacheDir(), `${jobId}-${index}.png`)}`,
        role: String(role),
      }))
      if (sources.some((source) => !existsSync(source.url.slice("file://".length)))) return gone
      // A frame set keeps its playback rate so pack and the gallery still
      // treat the cleaned frames as the loop they came from.
      const fps = context?.metadata?.revisionFps
      const frames = sources.every((source) => source.role.startsWith("frame-"))
      return {
        status: "ready",
        objectId: jobId,
        sourceUrl: sources[0]!.url,
        sources,
        ...(frames && typeof fps === "number" ? { metadata: { frameSet: { fps, count: sources.length } } } : {}),
        billed: billedFromUsage(usage),
      }
    }
    const file = path.join(PixelLabProvider.cacheDir(), `${jobId}.png`)
    if (!existsSync(file)) return gone
    const sourceUrl = `file://${file}`
    return { status: "ready", objectId: jobId, sourceUrl, sources: [{ url: sourceUrl }], billed: billedFromUsage(usage) }
  }

  /**
   * A `normal-map` revision: a background job whose map is
   * `last_response.image`. A loop's map comes back as the strip it was sent
   * as, and is cut into one file per frame under the parent's roles. Nothing
   * downstream palette-snaps it: the manifest refuses a normal map in a
   * style with `enforcePalette` or `quality`.
   */
  private async pollNormalMap(jobId: string, context?: PollContext): Promise<JobState> {
    const job = await this.client.getBackgroundJob(jobId)
    if (job.status === "failed") return { status: "failed", error: "normal-map job failed upstream" }
    if (job.status !== "completed") return { status: "processing" }
    const billed = billedFromUsage(job.usage)
    const png = normalMapResultPng(job.last_response)
    if (!png) {
      return {
        status: "failed",
        error:
          `Invalid PixelLab response for normal-map job ${jobId}: completed with no image at last_response.image ` +
          `(got: ${Object.keys(job.last_response ?? {}).join(", ") || "no keys"})`,
      }
    }
    const roles = context?.metadata?.revisionMembers
    if (Array.isArray(roles) && roles.length) {
      let frames: Buffer[]
      try {
        frames = splitStripPng(png, roles.length)
      } catch (error) {
        return { status: "failed", error: `normal-map job ${jobId}: ${(error as Error).message}` }
      }
      const sources = frames.map((frame, index) => {
        const file = path.join(PixelLabProvider.cacheDir(), `${jobId}-${index}.png`)
        writeFileSync(file, frame)
        return { url: `file://${file}`, role: String(roles[index]) }
      })
      const fps = context?.metadata?.revisionFps
      return {
        status: "ready",
        objectId: jobId,
        sourceUrl: sources[0]!.url,
        sources,
        ...(typeof fps === "number" ? { metadata: { frameSet: { fps, count: sources.length } } } : {}),
        billed,
      }
    }
    const file = path.join(PixelLabProvider.cacheDir(), `${jobId}.png`)
    writeFileSync(file, png)
    const sourceUrl = `file://${file}`
    return { status: "ready", objectId: jobId, sourceUrl, sources: [{ url: sourceUrl }], billed }
  }

  /**
   * `animate`/`animate-pixminimax` revisions: a plain background job, like
   * `pollRevision` above, but completing with an ORDERED FRAME LIST instead
   * of a single image — the same `review-set` shape `pollCharacterAnimation`
   * returns, minus any character/object resource to look the result up on
   * (there is none; this operates on a loose image). Both
   * `/animate-with-text-v3` and `/animate-pixminimax` have run live
   * (November 2026) and the completed jobs were read correctly. The checks
   * below stay defensive (hosted URLs under a plausible key name, the same
   * `storage_urls.frames` shape character animations use, or inline base64
   * per frame, decoded to a local cache file the same way `pollRevision`'s
   * single-image case is) and fail loudly, naming the keys actually
   * received, if a shape ever differs. PixMiniMax includes the input frame,
   * so a set holds the requested count plus one.
   */
  private async pollAnimateRevision(jobId: string, context?: PollContext): Promise<JobState> {
    const job = await this.client.getBackgroundJob(jobId)
    if (job.status === "failed") return { status: "failed", error: "animation job failed upstream" }
    if (job.status !== "completed") return { status: "processing" }
    const billed = billedFromUsage(job.usage)
    const done = (job.last_response ?? {}) as Record<string, unknown>
    const revision = context?.spec?.revision
    const fps = revision?.fps ?? revision?.sourceFps ?? 8
    // edit-animation hands back the set it was given, edited: when the count
    // matches, its members keep the parent's own roles (a character's
    // directions stay directions), otherwise they are numbered frames.
    const memberRoles = revision?.mode === "edit-animation" ? revision.sourceMembers?.map((member) => member.role) : undefined

    const review = (frameUrls: string[]): JobState => {
      const roles = memberRoles?.length === frameUrls.length
        ? memberRoles
        : frameUrls.map((_, index) => `frame-${String(index).padStart(2, "0")}`)
      return {
        status: "review-set",
        objectId: jobId,
        frameUrls,
        sources: frameUrls.map((url, index) => ({ url, role: roles[index]! })),
        fps,
        metadata: roles.every((role) => role.startsWith("frame-")) ? { frameSet: { fps, count: frameUrls.length } } : {},
        billed,
      }
    }

    for (const key of ["frame_urls", "frames", "images"]) {
      const list = done[key]
      if (!Array.isArray(list) || !list.length) continue
      const urls: string[] = []
      for (const [index, item] of list.entries()) {
        if (typeof item === "string" && item) {
          urls.push(item)
          continue
        }
        const url = (item as Record<string, unknown> | undefined)?.url
        if (typeof url === "string" && url) {
          urls.push(url)
          continue
        }
        const base64 = extractBase64(item)
        if (base64) {
          const file = path.join(PixelLabProvider.cacheDir(), `${jobId}-${index}.png`)
          writeFileSync(file, Buffer.from(base64, "base64"))
          urls.push(`file://${file}`)
          continue
        }
        break
      }
      if (urls.length === list.length) return review(urls)
    }
    const storageFrames = (done.storage_urls as { frames?: unknown } | undefined)?.frames
    if (Array.isArray(storageFrames) && storageFrames.length && storageFrames.every((f) => typeof f === "string")) {
      return review(storageFrames as string[])
    }
    return {
      status: "failed",
      error:
        `Invalid PixelLab response for ${revision?.mode ?? "animate"} job ${jobId}: completed with no recognized frame list ` +
        `(got: ${Object.keys(done).join(", ") || "no keys"}); update pollAnimateRevision in src/providers/pixellab.ts with the real shape`,
    }
  }

  /**
   * `/inpaint-v3` and `/edit-images-v2` both hand back a plain background
   * job with no resource of its own, polled generically at
   * `GET /background-jobs/{id}`. Confirmed live for both, and the two do not
   * match: a completed `inpaint-v3` job's `last_response.image` is a single
   * `{type: "base64", base64, width, height}`, matched by the `imageKeys`
   * branch below; a completed `edit-images-v2` job's is `last_response.images`,
   * an *array* of that same shape, matched by the `done.images` branch below
   * instead — exactly why both branches exist rather than just the first one
   * (docs/ENDPOINTS.md, docs/REVISIONS.md). Beyond these two confirmed
   * shapes, this also checks a nested `{image: {base64, format}}` and a
   * hosted URL under a handful of plausible keys, and fails loudly, naming
   * the keys it actually got, rather than guess wrong silently, for whatever
   * shape still isn't covered.
   */
  private async pollRevision(jobId: string): Promise<JobState> {
    const job = await this.client.getBackgroundJob(jobId)
    if (job.status === "failed") return { status: "failed", error: "revision job failed upstream" }
    if (job.status !== "completed") return { status: "processing" }
    const billed = billedFromUsage(job.usage)
    const done = (job.last_response ?? {}) as Record<string, unknown>

    const urlKeys = ["image_url", "download_url", "url", "output_url"]
    for (const key of urlKeys) {
      const url = done[key]
      if (typeof url === "string" && url) {
        return { status: "ready", objectId: jobId, sourceUrl: url, sources: [{ url }], billed }
      }
    }
    const imageKeys = ["image", "output_image", "result_image", "edited_image"]
    for (const key of imageKeys) {
      const candidate = done[key]
      const base64 = extractBase64(candidate)
      if (base64) {
        const file = path.join(PixelLabProvider.cacheDir(), `${jobId}.png`)
        writeFileSync(file, Buffer.from(base64, "base64"))
        const sourceUrl = `file://${file}`
        return { status: "ready", objectId: jobId, sourceUrl, sources: [{ url: sourceUrl }], billed }
      }
    }
    if (Array.isArray(done.images) && done.images.length) {
      const base64 = extractBase64(done.images[0])
      if (base64) {
        const file = path.join(PixelLabProvider.cacheDir(), `${jobId}.png`)
        writeFileSync(file, Buffer.from(base64, "base64"))
        const sourceUrl = `file://${file}`
        return { status: "ready", objectId: jobId, sourceUrl, sources: [{ url: sourceUrl }], billed }
      }
    }
    // The pipeline's poll loop treats a thrown error as transient and
    // retries it forever (nothing here would ever change): an unrecognized
    // shape is not transient, so it must come back as `failed`, the same as
    // every other unrecoverable poll outcome in this file.
    return {
      status: "failed",
      error:
        `Invalid PixelLab response for revision job ${jobId}: completed with no recognized image field ` +
        `(got: ${Object.keys(done).join(", ") || "no keys"}); update pollRevision in src/providers/pixellab.ts with the real shape`,
    }
  }

  /**
   * `/generate-image-v2` hands back a plain background job, the same as a
   * revision, but a completed one carries several candidate images to
   * review rather than a single result: the Python client's own usage
   * sample reads `response.images`, and `edit-images-v2` (a sibling Pro
   * endpoint) confirmed live that its own array lands at
   * `last_response.images` with each entry `extractBase64`-shaped, so this
   * assumes the same field name and shape here. That assumption is
   * UNVERIFIED for this specific endpoint — no live call has been made to
   * it — so an unrecognized response still fails loudly rather than
   * guessing, exactly like pollRevision.
   */
  private async pollImagePro(jobId: string): Promise<JobState> {
    const job = await this.client.getBackgroundJob(jobId)
    if (job.status === "failed") return { status: "failed", error: "imagePro job failed upstream" }
    if (job.status !== "completed") return { status: "processing" }
    const billed = billedFromUsage(job.usage)
    const done = (job.last_response ?? {}) as Record<string, unknown>
    if (Array.isArray(done.images) && done.images.length) {
      const urls: string[] = []
      for (const [index, candidate] of done.images.entries()) {
        const base64 = extractBase64(candidate)
        if (!base64) continue
        const file = path.join(PixelLabProvider.cacheDir(), `${jobId}-${index}.png`)
        writeFileSync(file, Buffer.from(base64, "base64"))
        urls.push(`file://${file}`)
      }
      if (urls.length) return { status: "review", candidateUrls: urls, billed }
    }
    return {
      status: "failed",
      error:
        `Invalid PixelLab response for imagePro job ${jobId}: completed with no recognized images array ` +
        `(got: ${Object.keys(done).join(", ") || "no keys"}); ` +
        "update pollImagePro in src/providers/pixellab.ts with the real shape",
    }
  }

  /**
   * `/generate-ui-v2` completes a plain background job whose
   * `last_response.images` (per its own docs and Python client) holds the
   * result. One image is the expected case and goes straight to selected;
   * should the endpoint ever return several, they go to review like
   * imagePro's candidates, decoded to the same local cache. The shape has
   * not been observed live, so anything else fails naming the keys received.
   */
  private async pollUiElement(jobId: string): Promise<JobState> {
    const job = await this.client.getBackgroundJob(jobId)
    if (job.status === "failed") return { status: "failed", error: "UI element job failed upstream" }
    if (job.status !== "completed") return { status: "processing" }
    const billed = billedFromUsage(job.usage)
    const done = (job.last_response ?? {}) as Record<string, unknown>
    const images = Array.isArray(done.images) ? done.images : done.image ? [done.image] : []
    const urls: string[] = []
    for (const [index, candidate] of images.entries()) {
      const base64 = extractBase64(candidate)
      if (!base64) continue
      const file = path.join(PixelLabProvider.cacheDir(), `${jobId}-${index}.png`)
      writeFileSync(file, Buffer.from(base64, "base64"))
      urls.push(`file://${file}`)
    }
    if (urls.length === 1) return { status: "ready", objectId: jobId, sourceUrl: urls[0]!, sources: [{ url: urls[0]! }], billed }
    if (urls.length > 1) return { status: "review", candidateUrls: urls, billed }
    return {
      status: "failed",
      error:
        `Invalid PixelLab response for uiElement job ${jobId}: completed with no recognized image ` +
        `(got: ${Object.keys(done).join(", ") || "no keys"}); update pollUiElement in src/providers/pixellab.ts with the real shape`,
    }
  }

  /**
   * Map objects need their own path because the `/map-objects/{id}` record is
   * deleted upstream roughly 8 hours after creation while the image survives in
   * the objects collection. Verified: a March 2026 sprite still resolves from
   * `/objects` four months on, with `/map-objects` returning 404 for the same
   * id. So a 404 here is not evidence the work is lost.
   */
  private async pollMap(jobId: string, context?: PollContext): Promise<JobState> {
    const backgroundJobId = context?.metadata?.backgroundJobId as string | undefined
    try {
      const obj = await this.client.getMapObject(jobId)
      if (obj.status === "completed" && obj.download_url) {
        return {
          status: "ready",
          objectId: jobId,
          sourceUrl: obj.download_url,
          sources: [{ url: obj.download_url }],
          billed: await this.billedForJob(backgroundJobId),
        }
      }
      if (obj.status === "failed") return { status: "failed", error: "generation failed upstream" }
      return { status: "processing" }
    } catch (err) {
      // Like tiles, a map object answers 423 while it is still being drawn.
      if (err instanceof PixelLabError && err.status === 423) return { status: "processing" }
      if (!(err instanceof PixelLabError) || err.status !== 404) throw err
      const survivor = await this.client.getObject(jobId).catch(() => null)
      const url = firstUrl(survivor?.rotation_urls) ?? survivor?.preview_url ?? null
      if (survivor?.status === "completed" && url) {
        // The job record is exactly what expired to produce this 404 path,
        // so there is nothing left to ask for a billed amount.
        return { status: "ready", objectId: survivor.id, sourceUrl: url, sources: [{ url }], billed: null }
      }
      return {
        status: "failed",
        error: "map object record deleted upstream and no surviving image found",
      }
    }
  }

  /**
   * Tiles report progress through the HTTP status: 423 while drawing, 200 with
   * `storage_urls` once finished. There is no `status` field to read and no
   * progress percentage on offer, so "processing" here carries no ETA.
   */
  private async pollTiles(tileId: string, connectable: boolean, context?: PollContext): Promise<JobState> {
    try {
      const set = await this.client.getTilesPro(tileId)
      const tiles = tilesInIndexOrder(set.storage_urls)
      if (!tiles.length) return { status: "failed", error: "tiles job returned no storage urls" }
      const backgroundJobId = context?.metadata?.backgroundJobId as string | undefined
      const billed = await this.billedForJob(backgroundJobId)
      if (!connectable) return { status: "review", candidateUrls: tiles.map((tile) => tile.url), billed }
      return {
        status: "ready",
        objectId: tileId,
        sourceUrl: tiles[0]?.url ?? null,
        sources: tiles.map((tile) => ({
          url: tile.url,
          role: `tile-${String(tile.index).padStart(2, "0")}`,
        })),
        metadata: {
          tileKind: set.kind,
          ...(set.tile_rules ? { tileRules: set.tile_rules } : {}),
        },
        billed,
      }
    } catch (err) {
      if (err instanceof PixelLabError && err.status === 423) return { status: "processing" }
      throw err
    }
  }

  /**
   * The base tile id of each terrain a connected set shares: the other
   * set's recorded `terrainIds`, or, for a set downloaded before pixelkiln
   * recorded them, read from PixelLab's own record of it (a free GET).
   */
  private async terrainBaseTileIds(
    links: SubmitContext["terrainLinks"],
  ): Promise<Partial<Record<"lower" | "upper", string>>> {
    const ids: Partial<Record<"lower" | "upper", string>> = {}
    for (const side of ["lower", "upper"] as const) {
      const link = links?.[side]
      if (!link) continue
      const id = link.terrainId ?? (await this.client.getTileset(link.objectId)).metadata.terrainIds[link.terrain]
      if (!id) {
        throw new Error(
          `PixelLab terrain: tileset ${link.objectId} has no ${link.terrain} terrain id to connect this set's ${side} terrain to`,
        )
      }
      ids[side] = id
    }
    return ids
  }

  /**
   * `/create-tileset` reports progress the same way `tiles` does (423 while
   * drawing, 200 once finished), but each tile's image comes back embedded
   * as base64 rather than a `storage_urls` link, so it is decoded straight
   * to a cache file the same way a revision result is (`pollRevision`). A
   * terrain set is always a connectable Wang tileset, never independent
   * candidates to review, so this goes straight to "ready" like a connectable
   * `tiles` set does.
   */
  private async pollTerrain(tilesetId: string, context?: PollContext): Promise<JobState> {
    try {
      const { tileset, usage, metadata } = await this.client.getTileset(tilesetId)
      // A sidescroller set names its terrains "central"/"background", but
      // its corners still say "lower" (the platform) and "upper" (empty
      // air). Exporters match corners against terrainTypes, so they get the
      // corner vocabulary and the provider's names are kept beside it.
      const sidescroller = metadata.view === "side" || context?.spec?.terrainOrientation === "sidescroller"
      const backgroundJobId = context?.metadata?.backgroundJobId as string | undefined
      const billed = billedFromUsage(usage) ?? (await this.billedForJob(backgroundJobId))
      const sources: OutputSource[] = []
      const terrainTiles: Record<string, unknown>[] = []
      for (const [index, tile] of tileset.tiles.entries()) {
        const slug = tile.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "tile"
        const role = `tile-${String(index).padStart(2, "0")}-${slug}`
        const file = path.join(PixelLabProvider.cacheDir(), `${tilesetId}-${index}.png`)
        writeFileSync(file, Buffer.from(tile.image.base64, "base64"))
        sources.push({ url: `file://${file}`, role })
        terrainTiles.push({ role, corners: tile.corners, pattern4x4: tile.pattern_4x4 })
      }
      return {
        status: "ready",
        objectId: tilesetId,
        sourceUrl: sources[0]?.url ?? null,
        sources,
        metadata: {
          terrainTypes: sidescroller ? ["lower", "upper"] : tileset.terrain_types,
          ...(sidescroller ? { providerTerrainTypes: tileset.terrain_types, view: "side" } : {}),
          terrainTiles,
          // Each terrain's base tile id, which a connected set sends.
          ...(Object.keys(metadata.terrainIds).length ? { terrainIds: metadata.terrainIds } : {}),
        },
        billed,
      }
    } catch (err) {
      if (err instanceof PixelLabError && err.status === 423) return { status: "processing" }
      throw err
    }
  }

  /**
   * `/create-isometric-tile` reports progress the same way `/create-tileset`
   * does (423 while drawing, 200 once finished, no `status` field to poll),
   * and its image also comes back embedded as base64 rather than a
   * `storage_urls` link. One call is one tile with nothing to review, so
   * this goes straight to "ready" like a connectable `tiles`/`terrain` set.
   */
  private async pollIsometricTile(tileId: string, context?: PollContext): Promise<JobState> {
    try {
      const { image, usage } = await this.client.getIsometricTile(tileId)
      const backgroundJobId = context?.metadata?.backgroundJobId as string | undefined
      const billed = billedFromUsage(usage) ?? (await this.billedForJob(backgroundJobId))
      const file = path.join(PixelLabProvider.cacheDir(), `${tileId}.png`)
      writeFileSync(file, Buffer.from(image.base64, "base64"))
      return {
        status: "ready",
        objectId: tileId,
        sourceUrl: `file://${file}`,
        billed,
      }
    } catch (err) {
      if (err instanceof PixelLabError && err.status === 423) return { status: "processing" }
      throw err
    }
  }

  /**
   * `/ui-assets/{id}` reports progress with its own `status` field
   * ("processing"/"completed"/"failed") rather than a 423, and its result is
   * one flat composited image at a hosted `image_url` — no per-piece
   * sub-images, no nine-slice metadata, confirmed absent from the response
   * schema. There is nothing to review: one job is one ready image, like
   * `isometricTile`.
   */
  private async pollUiAsset(uiAssetId: string, context?: PollContext): Promise<JobState> {
    const asset = await this.client.getUiAsset(uiAssetId)
    if (asset.status === "failed") return { status: "failed", error: "UI asset generation failed upstream" }
    if (asset.status !== "completed" || !asset.imageUrl) {
      return { status: "processing", progressPercent: asset.progressPercent, etaSeconds: asset.etaSeconds }
    }
    const backgroundJobId = context?.metadata?.backgroundJobId as string | undefined
    return {
      status: "ready",
      objectId: uiAssetId,
      sourceUrl: asset.imageUrl,
      sources: [{ url: asset.imageUrl }],
      billed: await this.billedForJob(backgroundJobId),
    }
  }

  async selectCandidate(
    jobId: string,
    index: number,
    commonTag?: string,
    generator?: Generator,
  ): Promise<{ objectId: string; sourceUrl: string | null }> {
    // A tiles variation is already a finished image at a stable URL; there is
    // no frame to promote and no new account object to create. The identity we
    // record is the job plus the index, which is what actually reproduces it.
    if (generator === "tiles") {
      const set = await this.client.getTilesPro(jobId)
      const url = tilesInIndexOrder(set.storage_urls)[index]?.url
      if (!url) throw new Error(`tiles job ${jobId} has no variation at index ${index}`)
      return { objectId: `${jobId}#${index}`, sourceUrl: url }
    }
    // imagePro's candidates were decoded to local files at poll time
    // (pollImagePro); there is no PixelLab account object to promote, the
    // same as pixflux never having one.
    if (generator === "imagePro" || generator === "uiElement") {
      const file = path.join(PixelLabProvider.cacheDir(), `${jobId}-${index}.png`)
      if (!existsSync(file)) throw new Error(`${generator} job ${jobId} has no cached candidate at index ${index}`)
      return { objectId: `${jobId}#${index}`, sourceUrl: `file://${file}` }
    }
    const promoted = await this.client.selectFrames(jobId, [index], commonTag)
    const objectId = promoted.created_object_ids?.[0]
    if (!objectId) {
      // The review parent is transient; recording its id would leave a mapping
      // that breaks once the parent is emptied. Fail loudly instead.
      throw new Error(`select-frames returned no created_object_ids for job ${jobId}`)
    }
    const obj = await this.client.getObject(objectId).catch(() => null)
    return { objectId, sourceUrl: firstUrl(obj?.rotation_urls) ?? obj?.preview_url ?? null }
  }

  async download(url: string, options?: ProviderCallOptions): Promise<Buffer> {
    const client = this.scoped(options)?.client ?? this.client
    if (url.startsWith("file://")) return readFileSync(url.slice("file://".length))
    return client.download(url)
  }

  /**
   * One masked inpaint over a sheet, outside the plan and the lockfile: what
   * `redraw` uses to draw single frames of a layer again. `paintedSheet`
   * reads the job, and returns the repainted sheet once it has landed.
   */
  async paintSheet(args: { description: string; keyed: Buffer; mask: Buffer; seed?: number }): Promise<string> {
    const { width, height } = decodePng(args.keyed)
    const res = await this.client.inpaintV3({
      description: args.description,
      image: { base64: args.keyed.toString("base64"), format: "png" },
      width,
      height,
      maskImage: { base64: args.mask.toString("base64"), format: "png" },
      noBackground: true,
      ...(args.seed != null ? { seed: args.seed } : {}),
    })
    return res.background_job_id
  }

  async paintedSheet(jobId: string): Promise<
    { status: "processing" } | { status: "failed"; error: string } | { status: "ready"; png: Buffer; billed: BilledAmount | null }
  > {
    const state = await this.pollRevision(jobId)
    if (state.status === "failed") return { status: "failed", error: state.error ?? "the job failed upstream" }
    if (state.status !== "ready") return { status: "processing" }
    return { status: "ready", png: await this.download(state.sourceUrl!), billed: state.billed ?? null }
  }

  async balance(options?: ProviderCallOptions): Promise<BalanceInfo> {
    const b = await (this.scoped(options)?.client ?? this.client).balance()
    return { unit: "generations", remaining: b.generations, total: b.total, plan: b.plan }
  }

  async setTags(objectId: string, tags: string[], generator?: Generator): Promise<void> {
    if (generator === "character") {
      // An animation records `<character>#<group>`; the tags belong to the character.
      await this.client.setCharacterTags(objectId.split("#")[0]!, tags.slice(0, 20))
      return
    }
    await this.client.setTags(objectId, tags.slice(0, 20))
  }

  async *list(): AsyncGenerator<RemoteAsset> {
    for await (const obj of this.client.iterateObjects(100)) {
      yield {
        id: obj.id,
        prompt: obj.prompt ?? "",
        width: obj.size.width,
        height: obj.size.height,
        createdAt: obj.created_at,
        previewUrl: obj.preview_url ?? null,
        tags: obj.tags ?? [],
        status: obj.status ?? "unknown",
      }
    }
  }

  async delete(assetId: string): Promise<void> {
    await this.client.deleteObject(assetId)
  }

  async deleteCharacter(id: string): Promise<void> {
    await this.client.deleteCharacter(id)
  }

  async *listCharacters(): AsyncGenerator<RemoteCharacter> {
    for await (const character of this.client.iterateCharacters(100)) {
      yield remoteCharacter(character)
    }
  }

  async getCharacter(id: string): Promise<RemoteCharacterDetail> {
    const character = await this.client.getCharacter(id)
    const order = character.directions === 4 ? CHARACTER_DIRECTIONS_4 : CHARACTER_DIRECTIONS_8
    const rotations: OutputSource[] = []
    for (const direction of order) {
      const url = character.rotation_urls?.[direction]
      if (url) rotations.push({ url, role: direction })
    }
    return {
      ...remoteCharacter(character),
      rotations,
      animations: character.animations.flatMap((group) =>
        group.directions.map((d) => ({
          groupId: group.animation_group_id ?? null,
          name: group.display_name ?? null,
          type: group.animation_type,
          direction: d.direction,
          frames: d.frames,
        }))),
    }
  }

  /**
   * A character's rotation and frame URLs carry its last edit time as a
   * cache-buster, so the record's URLs can name bytes a cache still holds
   * after an edit in PixelLab's editor. Objects keep stable URLs.
   */
  async refreshSources(objectId: string, context: RefreshContext): Promise<OutputSource[] | null | undefined> {
    if (context.generator !== "character") return undefined
    const [characterId, groupId] = objectId.split("#") as [string, string | undefined]
    const character = await this.client.getCharacter(characterId).catch((err: unknown) => {
      if (err instanceof PixelLabError && err.status === 404) return null
      throw err
    })
    if (!character) return null
    if (!groupId) return character.status === "completed" ? rotationSources(character) : undefined
    const recorded = (context.metadata?.character ?? {}) as { direction?: string; animationName?: string; animationId?: string | null }
    const direction = recorded.direction ?? "south"
    const group = character.animations.find((g) => g.animation_group_id === groupId)
    const frames = group?.directions.find((d) => d.direction === direction && d.frames.length)?.frames
      ?? (recorded.animationName ? findAnimation(character, recorded.animationName, direction, recorded.animationId ?? null)?.frames : undefined)
    if (!frames) return null
    return frames.map((url, index) => ({ url, role: `frame-${String(index).padStart(2, "0")}` }))
  }
}

/** An options object, as opposed to a `PixelLabClient` or a test's stand-in for one. */
function isProviderOptions(value: PixelLabClient | PixelLabProviderOptions): value is PixelLabProviderOptions {
  return !(value instanceof PixelLabClient) && typeof (value as { apiKey?: unknown })?.apiKey === "string"
}

function remoteCharacter(character: PixelLabCharacter): RemoteCharacter {
  return {
    id: character.id,
    name: character.name,
    stateName: character.state_name ?? null,
    prompt: character.prompt,
    groupId: character.group_id ?? null,
    directions: character.directions,
    width: character.size.width,
    height: character.size.height,
    createdAt: character.created_at,
    previewUrl: character.preview_url ?? character.rotation_urls?.south ?? null,
    tags: character.tags,
    status: character.status,
    animationCount: character.animation_count,
  }
}

/**
 * Whether this spec's PixelLab call carries the beta `target_palette`
 * (PixelLab 0.4.130), so PixelLab draws with the style's palette instead of
 * relying on local snapping. Only where nothing palette-shaped is sent today,
 * or the endpoint documents it for the mode in use:
 *
 * - `character` standard bases keep their `color_image` + `force_colors`
 *   swatch (verified; the schema does not say it combines with a palette), v3
 *   bases and `/create-character-v3` have no such field, and animations keep
 *   the same swatch on every mode; the rest of the character kinds send it.
 * - `terrain` sends it for top-down `pro` sets only ("mode='pro' only"); a
 *   standard set and `/create-tileset-sidescroller` take none.
 * - `objectPro` animations send it for `pro` only; the v3 call takes none.
 * - `pixflux` keeps its swatch; `animate`, `animate-pixminimax` and
 *   `animate-skeleton` revisions call endpoints with no such field.
 */
export function sendsTargetPalette(spec: ResolvedSpec): boolean {
  if (spec.revision) return spec.revision.mode === "interpolate" || spec.revision.mode === "edit-animation"
  if (spec.vfx) return false
  switch (spec.generator) {
    case "imagePro":
    case "imageProFlash":
    case "1dir":
    case "tiles":
    case "uiAsset":
    case "uiElement":
      return true
    case "terrain":
      return spec.terrainOrientation !== "sidescroller" && spec.terrainMode === "pro"
    case "character": {
      const character = spec.character
      if (!character) return false
      if (character.kind === "base") return character.mode === "pro" || character.mode === "pro-flash"
      return character.kind !== "animation"
    }
    case "objectPro": {
      const object = spec.objectPro
      if (!object) return false
      return object.kind !== "animation" || object.animation?.mode === "pro"
    }
    default:
      return false
  }
}

/** The starting image and its strength as request arguments, read at submit and checked against the plan's hash. */
async function initImageArgs(spec: ResolvedSpec): Promise<{ initImage?: Base64Image; initImageStrength?: number }> {
  const init = spec.initImage
  if (!init) return {}
  if (!existsSync(init.file)) throw new Error(`init image is missing: ${init.file}`)
  const bytes = readFileSync(init.file)
  if (sha256(bytes) !== init.sha256) {
    throw new Error(`init image changed after the manifest was resolved: ${init.file}; run the command again`)
  }
  return { initImage: { base64: bytes.toString("base64"), format: "png" }, ...(init.strength == null ? {} : { initImageStrength: init.strength }) }
}

/**
 * A terrain set's reference PNG for one side, read at submit. The plan hashed
 * it when the manifest was resolved; if the file has changed since, the
 * request would not match what was planned and priced, so it is refused.
 */
async function terrainReferenceImage(spec: ResolvedSpec, side: "lower" | "upper" | "transition"): Promise<Base64Image | undefined> {
  const reference = spec.terrainReferences?.[side]
  if (!reference) return undefined
  if (!existsSync(reference.file)) throw new Error(`terrain ${side} reference is missing: ${reference.file}`)
  const bytes = readFileSync(reference.file)
  if (sha256(bytes) !== reference.sha256) {
    throw new Error(`terrain ${side} reference changed after the manifest was resolved: ${reference.file}; run the command again`)
  }
  return { base64: bytes.toString("base64"), format: "png" }
}

/** The style's palette, `paletteName` and `maxColors` as the one `target_palette` every wrapped endpoint takes; undefined when the route sends none or the style sets none. */
export function targetPaletteFor(spec: ResolvedSpec): TargetPaletteArg | undefined {
  if (!sendsTargetPalette(spec)) return undefined
  if (!spec.palette.length && spec.maxColors == null) return undefined
  return { colors: spec.palette, name: spec.paletteName, maxColors: spec.maxColors }
}

function requirePixelLabOption(
  generator: string,
  name: string,
  value: string | undefined,
  allowed: readonly string[],
): void {
  if (value != null && !allowed.includes(value)) {
    throw new Error(`PixelLab ${generator} ${name} must be one of: ${allowed.join(", ")}`)
  }
}

/**
 * `storage_urls` is an object keyed `tile_0`, `tile_1`, and so on. JSON object order
 * is not something to rely on, and a connectable set is sliced by index, so
 * sort numerically rather than taking Object.values() as it comes.
 */
function tilesInIndexOrder(urls: Record<string, string>): Array<{ index: number; url: string }> {
  return Object.entries(urls)
    .map(([key, url]) => ({ index: Number(key.replace(/^tile_/, "")), url }))
    .filter((tile) => Number.isFinite(tile.index))
    .sort((a, b) => a.index - b.index)
}

function firstUrl(urls: Record<string, string | null> | null | undefined): string | null {
  if (!urls) return null
  return Object.values(urls).find((u): u is string => typeof u === "string") ?? null
}

/**
 * A base64 image payload in any shape seen elsewhere in this client: a bare
 * string, `{base64}`, or a nested `{image: {base64}}`. See `pollRevision`.
 */
function extractBase64(value: unknown): string | null {
  if (typeof value === "string" && value) return value
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>
    if (typeof obj.base64 === "string" && obj.base64) return obj.base64
    if (obj.image) return extractBase64(obj.image)
  }
  return null
}

/**
 * One direction of one animation on a character, if it has landed: by the
 * name PixelKiln gave it, or by the animation id in its frame URLs.
 */
/**
 * The reference sprites as the request wants them, read now rather than at
 * resolve time so a redrawn file is caught at the spending boundary.
 */
function readReference(spec: ResolvedSpec, reference: NonNullable<ResolvedCharacter["reference"]>): Partial<Record<string, Base64Image>> {
  const images: Partial<Record<string, Base64Image>> = {}
  for (const [direction, image] of Object.entries(reference)) {
    const bytes = readFileSync(image.path)
    if (sha256(bytes) !== image.sha256) {
      throw new Error(`${spec.styleId}/${spec.assetId}: reference (${direction}) changed after the manifest was resolved: ${image.path}`)
    }
    images[direction] = { base64: bytes.toString("base64"), format: image.format }
  }
  return images
}

/** The anchor character's id, which the pipeline reads from the anchor's lock entry. */
function requireStyleObjectId(spec: ResolvedSpec, context?: SubmitContext): string {
  if (!context?.styleObjectId) {
    throw new Error(
      `${spec.styleId}/${spec.assetId} anchors its style on ${spec.character!.styleAnchor!.assetId}, ` +
        "which has no PixelLab character id in the lockfile yet; generate the anchor first",
    )
  }
  return context.styleObjectId
}

/** An image read at submit time and refused if it moved since resolve. */
function readPose(spec: ResolvedSpec, what: string, image: ResolvedReferenceImage): Base64Image {
  const bytes = readFileSync(image.path)
  if (sha256(bytes) !== image.sha256) {
    throw new Error(`${spec.styleId}/${spec.assetId}: ${what} changed after the manifest was resolved: ${image.path}`)
  }
  return { base64: bytes.toString("base64"), format: image.format }
}

/** A character's directions as output sources, south first. */
/** What a Pro Flash image submission tells us to keep: its ids, and PixelLab's own provisional estimate. */
function proFlashRecord(res: { image_id: string; source_image_id: string; estimated_generations?: number | null }): Record<string, unknown> {
  return {
    imageId: res.image_id,
    sourceImageId: res.source_image_id,
    ...(res.estimated_generations != null ? { estimatedGenerations: res.estimated_generations } : {}),
  }
}

/**
 * `/edit-animation-v2` packs every frame into one fixed-size grid, so the
 * frame ceiling falls as frames grow: its own docs give 16 (a 4x4 grid) up
 * to 64px, 9 (3x3) up to 80px, and 4 (2x2) up to 256px.
 */
export function editAnimationFrameCeiling(width: number, height: number): number {
  const side = Math.max(width, height)
  if (side <= 64) return 16
  if (side <= 80) return 9
  return 4
}

function rotationSources(character: PixelLabCharacter): OutputSource[] {
  const order = character.directions === 4 ? CHARACTER_DIRECTIONS_4 : CHARACTER_DIRECTIONS_8
  const sources: OutputSource[] = []
  for (const direction of order) {
    const url = character.rotation_urls?.[direction]
    if (url) sources.push({ url, role: direction })
  }
  return sources
}

function findAnimation(
  character: PixelLabCharacter,
  name: string,
  direction: string,
  animationId: string | null,
  groupId?: string,
): { frames: string[]; groupId: string | null; animationId: string | null } | null {
  for (const group of character.animations) {
    const match = group.directions.find((d) => d.direction === direction && d.frames.length > 0)
    if (!match) continue
    // Directions drawn into one group share its name, so when the submit named
    // the group, that group is the answer and the name only the fallback.
    if (groupId && group.animation_group_id !== groupId) continue
    const byName = group.display_name === name || group.animation_type === name
    const byId = animationId !== null && match.frames.some((url) => url.includes(`/animations/${animationId}/`))
    if (!byName && !byId) continue
    const fromUrl = /\/animations\/([^/]+)\//.exec(match.frames[0]!)?.[1] ?? null
    return { frames: match.frames, groupId: group.animation_group_id ?? null, animationId: animationId ?? fromUrl }
  }
  return null
}

/** An object's directions as output sources, south first. */
function objectRotationSources(object: PixelLabObject): OutputSource[] {
  const order = object.directions === 1 ? (["south"] as const) : CHARACTER_DIRECTIONS_8
  const sources: OutputSource[] = []
  for (const direction of order) {
    const url = object.rotation_urls?.[direction]
    if (url) sources.push({ url, role: direction })
  }
  return sources
}

/**
 * Same matching rule as `findAnimation`, adapted for `ObjectAnimationGroup`'s
 * shape: frame URLs sit under each direction's `storage_urls.frames` rather
 * than a flat `frames` array, and there is no legacy `animation_type` to
 * also match by (only `display_name`, always set here to `objectAnimationName`).
 */
function findObjectAnimation(
  object: PixelLabObject,
  name: string,
  direction: string,
  animationId: string | null,
): { frames: string[]; groupId: string | null; animationId: string | null } | null {
  for (const group of object.animations) {
    const match = group.directions.find((d) => d.direction === direction)
    const frames = match ? (match.storage_urls as { frames?: unknown }).frames : undefined
    if (!match || !Array.isArray(frames) || !frames.length || !frames.every((f) => typeof f === "string")) continue
    const byName = group.display_name === name
    const byId = animationId !== null && frames.some((url) => url.includes(`/animations/${animationId}/`))
    if (!byName && !byId) continue
    const fromUrl = /\/animations\/([^/]+)\//.exec(frames[0]!)?.[1] ?? null
    return { frames, groupId: group.animation_group_id, animationId: animationId ?? fromUrl }
  }
  return null
}

/**
 * Reads the scene (and a mask placement's mask) as the spec hashed them.
 * Readiness already blocks a missing or changed file; this re-check is the
 * same last guard a revision source gets before bytes are spent on.
 */
function mapScenePayload(spec: ResolvedSpec): NonNullable<Parameters<PixelLabClient["createMapObject"]>[0]["scene"]> {
  const scene = spec.scene!
  const read = (file: string, hash: string | null, label: string): Base64Image => {
    const bytes = readFileSync(file)
    if (!hash || sha256(bytes) !== hash) {
      throw new Error(`${spec.styleId}/${spec.assetId}: ${label} changed after the manifest was resolved`)
    }
    return { base64: bytes.toString("base64"), format: "png" }
  }
  const placement = scene.placement
  return {
    image: read(scene.file, scene.sha256, "scene image"),
    placement: placement.type === "mask"
      ? { type: "mask", mask: read(placement.file, placement.sha256, "scene mask") }
      : placement,
  }
}
