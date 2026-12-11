import { EQUIPMENT_SLOTS } from "./equipment-slots.ts"
import { z } from "zod"
import type { SkeletonSet } from "./skeleton.ts"

const MediaTypeSchema = z.enum(["image/png", "image/gif"])

/**
 * Which provider capability produces the asset. The choice is mostly about cost,
 * and the gap is enormous. All figures were measured against a live account.
 *
 *   map   POST /map-objects. THE DEFAULT.
 *         A flat 1 generation at any size. Purpose-built for standalone props
 *         with transparent backgrounds, which is what an icon or a prop is.
 *         Arbitrary width x height. Returns exactly one result, so there is no
 *         selection step: if you dislike it, re-roll for 1 more.
 *
 *   1dir  POST /create-1-direction-object. 10-25 generations (20-40 before
 *         PixelLab's October 2026 Pro price cut).
 *         The single-facing sibling of create-8-direction-object, meant for
 *         objects you may later want rotations or animations of. Square only.
 *         Returns 4-64 candidates for its one fixed price, which is genuinely
 *         useful when you want to compare options side by side, but at 10-25x
 *         the cost of a map object, re-rolling a map object that many times is
 *         the same money. Reach for this when you need rotations, or when the
 *         extra rendering detail is worth it.
 *
 * Rule of thumb: if the asset is a standalone image and you are not going to
 * animate or rotate it, `map` is the right call. Generating 65 icons costs 65
 * generations that way and 650-1,625 the other.
 *
 * Not yet implemented, but measured and worth knowing (see README):
 *   POST /create-image-pixflux also costs 1 generation, returns the image
 *   INLINE with no polling, and accepts `color_image`, a forced palette that
 *   constrains output to exact hex values. Verified: a four-colour Game Boy
 *   swatch produced output containing precisely those four colours. The same
 *   parameter on /map-objects returns a 500, so the palette lock is
 *   pixflux-only. Its rendering is flatter than 1dir's.
 */
export const GeneratorSchema = z.enum(["1dir", "map", "pixflux", "tiles", "animation", "frames", "character", "terrain", "imagePro", "isometricTile", "objectPro", "uiAsset", "uiElement", "imageProFlash", "vfx"])
export type Generator = z.infer<typeof GeneratorSchema>

/**
 * Generators with a PixelLab route that takes `target_palette`, so a style may
 * set `paletteName` and `maxColors` for them. Whether a given asset's call
 * sends it also depends on its mode (a standard terrain set and a standard
 * character base keep their own mechanism); the provider decides that.
 */
export const TARGET_PALETTE_GENERATORS: readonly Generator[] = [
  "imagePro", "imageProFlash", "objectPro", "1dir", "character", "tiles", "terrain", "uiAsset", "uiElement",
]

export const GridConfidenceSchema = z.enum(["low", "medium", "high"])
export type GridConfidence = z.infer<typeof GridConfidenceSchema>

export const RevisionModeSchema = z.enum([
  "image-to-image", "inpaint", "outpaint", "reduce-colors", "correct-pixelart", "remove-background", "animate",
  "animate-pixminimax", "animate-skeleton", "interpolate", "edit-animation", "normal-map",
])

/** `normal-map`'s green-channel convention: `opengl` is green up (Godot, Unity, Phaser), `directx` green down (Unreal). */
export const NormalMapConventionSchema = z.enum(["opengl", "directx"])
export type RevisionMode = z.infer<typeof RevisionModeSchema>

/** A decoded style reference ready for a provider-specific request body. */
export interface ResolvedStyleImage {
  base64: string
  width: number
  height: number
  format: "png" | "jpeg"
}

/**
 * `tiles` is the odd one out: the unit of work is a *set*, not a sprite.
 *
 * POST /create-tiles-pro draws tile shape outlines and fills them, returning
 * many variations from one call. Independent variations land in the same
 * review-then-pick flow as `1dir`; connectable features are structural sets
 * and every returned storage URL is retained. There is no select-frames step
 * to run for either form.
 *
 * Two properties make it worth a generator of its own rather than a flag on
 * `1dir`:
 *
 *   - **Style mode overrides geometry.** Passing `styleImages` makes the API
 *     copy tile shape and dimensions from the reference and ignore
 *     `tileType`/`tileView` entirely. For an existing tileset that is the
 *     point: it is the only way to land new art on the same ground plane as
 *     the tiles already in the sheet.
 *   - **`tileFeature` generates connectable sets.** `"tileset"` returns a
 *     16-tile Wang corner set for a terrain transition, `"roads"` an
 *     18-configuration path set. Those are structural outputs; a consumer
 *     slices them by index, not by eye.
 */

/**
 * Variations a `tiles` call returns. The API derives this from the tile size
 * and how many numbered descriptions the prompt contains; observed at 4 per
 * numbered description for 32px isometric tiles. Clamped so a prompt with no
 * numbering still reports at least one.
 */
export function tileVariationCount(descriptions: number): number {
  return Math.max(1, descriptions) * 4
}

/** Known structural output counts for connectable tile features. */
export function tileFeatureOutputCount(feature: string | undefined): number | null {
  if (feature === "roads") return 18
  if (feature === "tileset") return 16
  // PixelLab does not document a stable count for the building kit. Its
  // returned storage URLs remain authoritative at download time.
  return null
}

/**
 * Numbered items in a `tiles` prompt. The endpoint documents `"1). grass
 * 2). dirt"` as the way to control what comes back, and returns a group of
 * variations per number.
 */
export function countNumberedDescriptions(prompt: string): number {
  return (prompt.match(/\d+\s*\)\s*\./g) ?? []).length
}

/** Candidate frames returned per call, derived from size. Extra candidates are free. */
export function candidateCount(size: number): number {
  if (size <= 42) return 64
  if (size <= 85) return 16
  if (size <= 170) return 4
  return 1
}

/**
 * Candidates `/generate-ui-v2` returns, by the longer side of the request.
 * It is the same size-tiered grid as `/generate-image-v2`, but finer than
 * `candidateCount`'s three bands: a live 32x32 call returned 64 candidates
 * (docs/ENDPOINTS.md); the other bands are PixelLab's published grid, not
 * re-measured here. Candidates cost nothing extra, so this only shapes the
 * plan output and review routing.
 */
export function uiElementCandidateCount(size: number): number {
  if (size <= 32) return 64
  if (size <= 35) return 49
  if (size <= 41) return 36
  if (size <= 50) return 25
  if (size <= 64) return 16
  if (size <= 84) return 9
  if (size === 85) return 16
  if (size <= 170) return 4
  return 1
}

/**
 * Generation cost per call. Measured against a live account, not inferred.
 *
 * The two generators are priced completely differently, and the gap is wide
 * enough to change which one you should reach for:
 *
 *   map   FLAT 1 generation, any size. Verified: a 32x36 and a 64x96 map object
 *         each cost exactly 1 (balance 4751 → 4750 → 4749). Single result.
 *
 *   1dir  10-25 by canvas tier (1K=10, 2K=15, 4K=25), returning 4-64
 *         candidates for that one price. PixelLab cut every Pro tier in
 *         October 2026 (release 0.4.128) from 20/25/40 to 10/15/25;
 *         re-measuring `inpaint-v3` showed the breakpoints did not move
 *         (see `proTierCost`).
 *
 *   tiles 10-25 on the same canvas tiers as `1dir`, but the canvas is picked
 *         from tile size x variation count rather than a single sprite, so a
 *         small tile in a large set can still reach the top tier. Reported by
 *         the API at submit time; estimated here from the widest canvas the
 *         request can produce, which is the honest direction to be wrong in
 *         for a `--budget` check.
 *
 *   imagePro Tiered since October 2026, see `proTierCost`. It was a flat 40
 *         at any size before PixelLab's 0.4.128 price cut; a 64x64 call
 *         billed exactly 10 after it (docs/ENDPOINTS.md, "Single-image
 *         generators, measured"). `/generate-image-v2`, the Pro image tier:
 *         unlike `pixflux`, it reaches non-square canvases up to 792x688
 *         and does real style transfer.
 *
 *   uiAsset Confirmed live at one data point, and it disproved the borrowed
 *         formula: a real 256x192 (49152px²) call billed exactly 20
 *         generations (balance 4979.8 → 4959.8) under the old prices, the
 *         low end of the `create_ui_asset` MCP tool's then "20-40
 *         generations" claim (10 at today's floor). No
 *         dedicated branch exists here, so it still falls through to the
 *         same canvas-tier formula as `1dir`/`tiles` below, which — given
 *         uiAsset's 192px-per-side floor (36864px²) already past the
 *         2048px² top tier — always predicts the 25 ceiling. That
 *         prediction is now known wrong: 49152px² sits well above where
 *         `1dir`/`tiles` would bill 40, yet this billed the floor price.
 *         Left unpatched from one data point, which keeps `--budget` an
 *         over-read rather than a guess in the other direction, but a real
 *         call likely costs about half of what this reports.
 *
 *   imageProFlash PixelLab's Pro Flash image tier, read from its own cost
 *         endpoint (`/pro-flash/cost`, provisional quotes, not a bill): 5
 *         generations up to 96px on the longer side, 6 up to 208px, 9
 *         beyond. Priced by the adapter, not by this table; see
 *         `proFlashImageCost` in providers/pixellab.ts.
 *
 *   uiElement `/generate-ui-v2` ("Generate UI (Pro)"): a 32x32 call billed
 *         exactly 10 live (November 2026) and returned 64 candidates (see
 *         `uiElementCandidateCount`). It falls through to the same canvas
 *         tiers as `1dir`/`tiles`; other sizes are unmeasured.
 *
 * So `1dir` buys candidate variety at 10-25x the price, and `map` buys
 * arbitrary (non-square) dimensions nearly free. For a single-result asset,
 * ten to twenty-five re-rolls of a map object cost the same as one 1dir call.
 */
export function generationCost(
  width: number,
  height: number,
  generator: Generator = "map",
): number {
  if (generator === "vfx") return 0
  if (generator === "map" || generator === "pixflux") return 1
  if (generator === "imagePro") return proTierCost(width, height)
  const px = width * height
  if (px <= 1024) return PRO_TIER_PRICES[0]
  if (px <= 2048) return PRO_TIER_PRICES[1]
  return PRO_TIER_PRICES[2]
}

/**
 * PixelLab's Pro price ladder, floor to ceiling, in generations. PixelLab's
 * release 0.4.128 (October 2026) cut it from 20/25/40 to 10/15/25 across
 * every Pro tool: images, edits, inpaints, objects, Pro characters, states,
 * and Pro animations. PixelLab's own OpenAPI now quotes "10-25 generations"
 * for objects, Pro characters, and Pro animations.
 */
export const PRO_TIER_PRICES = [10, 15, 25] as const

/**
 * One Pro call on a canvas whose size is known, at the breakpoints measured
 * on `/inpaint-v3` (docs/ENDPOINTS.md): up to 256x256 (65536px²) is the
 * floor, up to 320x320 (102400px²) the middle tier, anything larger the
 * top. PixelLab's release notes describe the new tiers as 16-256, 256-384,
 * and 384-512 per side, but re-measured after the cut, 256x256 billed 10,
 * 288x288 15, and both 352x352 and 384x384 billed 25: the breakpoints did
 * not move, only the prices.
 */
export function proTierCost(width: number, height: number): number {
  const px = width * height
  if (px <= 65536) return PRO_TIER_PRICES[0]
  if (px <= 102400) return PRO_TIER_PRICES[1]
  return PRO_TIER_PRICES[2]
}

/**
 * Cost of one PixMiniMax clip, as `/animate-pixminimax` (the revision) or
 * `/animate-character` with `mode: "pixminimax"` (a character loop) runs it,
 * per direction. PixelLab's published rule for both: the model works on an
 * UPSCALED canvas, the longer side x4 up to 64px, x2 up to 128px, x1 above,
 * so 64, 128 and 256 price identically, and at those sizes 4-8 frames = 1
 * generation, 12-16 = 2, 20-24 = 3, 28 = 4, 32-36 = 5, 40 = 6 (the ceiling).
 *
 * Read here as frames at the 256px reference: e = frames x (upscaled side /
 * 256)^2, rounded up to the next multiple of 4 and looked up in that table.
 * The upscaled side is the longer one, squared, so a non-square canvas reads
 * as its bounding square, an over-read if anything. It lands on every
 * published anchor (80x80 at 8 = 1, 132x132 at 40 = 2, 32px up to 28 frames
 * = 1) and on every bill taken: 64x64 at 8 and 16 frames billed 1 and 2
 * through the revision, and a 256px character loop at 16 frames billed 2
 * through PixelLab's MCP. `enhance_prompt` adds its documented 0.05.
 */
const PIXMINIMAX_STEPS: readonly number[] = [1, 1, 2, 2, 3, 3, 4, 5, 5, 6]

export function pixMiniMaxCost(width: number, height: number, frames: number, enhancePrompt = false): number {
  const side = Math.max(1, width, height)
  const upscaled = side * (side <= 64 ? 4 : side <= 128 ? 2 : 1)
  const reference = (Math.max(1, frames) * upscaled * upscaled) / 65536
  const step = Math.max(1, Math.ceil(reference / 4 - 1e-9))
  const base = PIXMINIMAX_STEPS[Math.min(step, PIXMINIMAX_STEPS.length) - 1]!
  return enhancePrompt ? base + 0.05 : base
}

/**
 * Cost of one `tiles` call. Same canvas tiers as `1dir`, but the canvas is the
 * sheet the API lays the variations out on, not one tile, so tile size alone
 * under-reads it badly (a 32px tile is 1024px on its own and would always
 * price at the floor).
 *
 * Estimated from tileSize^2 x variations, which is the area actually drawn.
 * `plan` prints this before anything is spent and `--budget` refuses on it, so
 * over-reading is the safe direction: a call that comes in cheaper than
 * budgeted is a pleasant surprise, one that comes in dearer is an overspend.
 */
export function tilesCost(tileSize: number, variations: number): number {
  const px = tileSize * tileSize * Math.max(1, variations)
  if (px <= 1024) return PRO_TIER_PRICES[0]
  if (px <= 2048) return PRO_TIER_PRICES[1]
  return PRO_TIER_PRICES[2]
}

/**
 * Cost of one `/create-isometric-tile` call, in generations. PixelLab's own
 * OpenAPI response schema example is `{ type: "usd", usd: 0.02 }`, which
 * reads as billing in real dollars rather than subscription generations —
 * but a real call against a live subscription account (Tier 2, "generations"
 * balance) billed exactly 1 generation, matching `usage: { type:
 * "generations", generations: 1 }`, not the documented "usd" shape at all.
 * Treated here the same as `map`/`pixflux`: flat 1 regardless of canvas or
 * tile size. Only one size/shape combination (32px canvas, "block") has
 * actually been measured; the API's own docs give no size-tiering formula
 * for this endpoint the way they do for `1dir`/`tiles`, so this assumes flat
 * pricing across the 16-64px range rather than guessing a tier.
 */
export function isometricTileCost(): number {
  return 1
}

/**
 * Tiles returned by one `/create-tileset` call: 16 for a Wang corner set, or
 * 25 in the tall layout. Standard switches to 25 only when `transitionSize`
 * is exactly 1.0 (the cliff layout, which adds a third "transition" corner
 * value). Pro reads `transitionSize` as wall height and switches above 0.4,
 * so a Pro set at 0.5 is 25 tiles too. `shapeStyle` accepts any
 * transitionSize and switches to an extended 32-tile layout above 0.5, which
 * this adapter does not model; `validate()` rejects that combination rather
 * than under-count it here.
 *
 * A sidescroller set (`/create-tileset-sidescroller`) came back as 16 tiles
 * at transitionSize 0.25, the one size measured; it is counted as 16 at
 * every size until another is.
 */
export function terrainTileCount(
  transitionSize: number | undefined,
  mode?: string,
  orientation?: string,
): number {
  if (orientation === "sidescroller") return 16
  if (mode === "pro") return transitionSize != null && transitionSize > 0.4 ? 25 : 16
  return transitionSize === 1 ? 25 : 16
}

/**
 * Cost of one terrain set, in generations. Flat per set, not tiered by the
 * canvas the way `tiles` is:
 *
 *   sidescroller  1 on standard (the default), 15 on pro. PixelLab retired
 *                 the model this endpoint ran until November 2026, which
 *                 billed 3 for a 16px set; see docs/ENDPOINTS.md
 *   pro           15 for tiles up to 32px, 25 at 64px, PixelLab's own quote
 *   standard      4, the top of PixelLab's quoted 1-4 (mean 3.1), so the
 *                 plan never under-reads
 *
 * The top-down prices are PixelLab's MCP tool description, not measurements.
 */
export function terrainCost(mode: string | undefined, tileSize: number, orientation?: string): number {
  if (orientation === "sidescroller") return mode === "pro" ? 15 : 1
  if (mode === "pro") return tileSize <= 32 ? 15 : 25
  return 4
}

/**
 * `/create-tileset` takes `lower_description` and `upper_description` (and
 * an optional `transition_description`) as separate fields, unlike `tiles`'s
 * single `description` that the API itself splits by number. So a `terrain`
 * asset's prompt is parsed client-side using the same numbered convention
 * `tiles` already asks for: "1). deep ocean water 2). golden sand 3). wet
 * sand with foam". Returns null when fewer than two numbered groups are
 * found, which the caller turns into a manifest-time error.
 *
 * A sidescroller set reads the same groups differently: 1). is the platform
 * body (`lower_description`) and 2). the top layer on it
 * (`transition_description`). The caller does that mapping.
 */
export function parseTerrainDescriptions(
  prompt: string,
): { lower: string; upper: string; transition?: string } | null {
  const parts = prompt
    .split(/\d+\s*\)\s*\./)
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length < 2) return null
  return { lower: parts[0]!, upper: parts[1]!, transition: parts[2] }
}

const StyleImageSchema = z.object({
  /** Path to a PNG/JPEG, relative to the manifest; the active provider validates limits. */
  path: z.string(),
})

const HexColorSchema = z.string().regex(/^#?[0-9a-f]{6}$/i, "expected a six-digit hex colour")

/** Required derived-art policy for one style's single-image outputs. */
const QualityProfileObjectSchema = z
  .object({
    /** Output root for approved refined art, relative to the manifest. */
    outDir: z.string().min(1),
    /** Closed final palette applied after native-grid recovery, without dithering. */
    palette: z.array(HexColorSchema).min(2).max(256),
    /** Minimum Pixel Art Fixer detector confidence accepted by the mechanical gate. */
    minGridConfidence: GridConfidenceSchema.default("high"),
    /** Optional alpha requirement for isolated assets. */
    minTransparency: z.number().min(0).max(1).optional(),
    /** Pixel Art Fixer revision written into the quality record. */
    fixerRevision: z.string().min(1).optional(),
    /** Python executable containing Pixel Art Fixer, relative to the manifest unless absolute. */
    fixerPython: z.string().min(1).optional(),
    /** Playback rate recorded for an ordered frame set. */
    fps: z.number().int().min(1).max(60).optional(),
  })
  .strict()

export const QualityProfileSchema = QualityProfileObjectSchema
  .refine(
    (profile) =>
      new Set(profile.palette.map((color) => color.replace(/^#/, "").toLowerCase())).size ===
      profile.palette.length,
    { message: "quality palette colors must be unique", path: ["palette"] },
  )

export type QualityProfile = z.infer<typeof QualityProfileSchema>

export interface ResolvedQualityProfile {
  outFile: string
  palette: string[]
  minGridConfidence: GridConfidence
  minTransparency?: number
  fixerRevision?: string
  /** Absolute local executable path resolved from the manifest. */
  fixerPython?: string
  fps?: number
}

/**
 * PixelLab characters: one `character` generator, three asset shapes that
 * share a PixelLab character behind the scenes.
 *
 * A base character is a prompt; PixelLab draws it facing 4 or 8 directions.
 * A state is a text edit of an existing character (a pose, an outfit) that
 * PixelLab applies to every direction at once and stores as a sibling
 * character. An animation is a short loop of one character in one
 * direction. States and animations depend on their parent the way a
 * revision does: the parent must be downloaded and current before the child
 * can be submitted, and regenerating the parent makes the child stale.
 */
export const CharacterDirectionSchema = z.enum([
  "south", "south-east", "east", "north-east", "north", "north-west", "west", "south-west",
])
export type CharacterDirection = z.infer<typeof CharacterDirectionSchema>

/** Output order for a base or state: clockwise from south. */
export const CHARACTER_DIRECTIONS_8: readonly CharacterDirection[] = [
  "south", "south-east", "east", "north-east", "north", "north-west", "west", "south-west",
]
/** PixelLab's 4-direction set. South first, so the primary file is the same either way. */
export const CHARACTER_DIRECTIONS_4: readonly CharacterDirection[] = ["south", "west", "east", "north"]

/**
 * The direction a sprite faces after a left-to-right flip. South and north
 * map onto themselves, which is why a mirror of either is refused: it would
 * be the same direction with its asymmetries swapped, not a new one.
 */
export const MIRRORED_DIRECTION: Readonly<Record<CharacterDirection, CharacterDirection>> = {
  south: "south",
  "south-east": "south-west",
  east: "west",
  "north-east": "north-west",
  north: "north",
  "north-west": "north-east",
  west: "east",
  "south-west": "south-east",
}

export const CharacterModeSchema = z.enum(["standard", "v3", "pro", "pro-flash"])
export type CharacterMode = z.infer<typeof CharacterModeSchema>

export const CHARACTER_PROPORTION_PRESETS = ["default", "chibi", "cartoon", "stylized", "realistic_male", "realistic_female", "heroic"] as const
/**
 * Body proportions for a `standard` humanoid base: one of PixelLab's presets,
 * or multipliers on the mannequin (0.5 to 2; PixelLab recommends heads no
 * larger than 1.7). Quadruped templates and the v3 and pro engines have no
 * proportions to set.
 */
export const CharacterProportionsSchema = z.union([
  z.enum(CHARACTER_PROPORTION_PRESETS),
  z
    .object({
      headSize: z.number().min(0.5).max(2).optional(),
      armsLength: z.number().min(0.5).max(2).optional(),
      legsLength: z.number().min(0.5).max(2).optional(),
      shoulderWidth: z.number().min(0.5).max(2).optional(),
      hipWidth: z.number().min(0.5).max(2).optional(),
    })
    .strict(),
])
export type CharacterProportions = z.infer<typeof CharacterProportionsSchema>
/**
 * `template`: a PixelLab template drawn frame by frame, 1 generation.
 * `skeleton-v3`: the same template posed onto the character by PixelLab's
 * skeleton video model, which moves the character instead of redrawing it,
 * for steadier identity and colours (2-4 generations and 3-5 minutes per
 * direction; beta, Tier 1 subscriptions and up).
 * `v3`: frames drawn from the action text. `pixminimax`: the same from text
 * on PixelLab's PixMiniMax engine (beta), a multiple of 4 frames up to 40,
 * priced by canvas and frames (`pixMiniMaxCost`); it keeps a prop drawn into
 * `startFrame` where v3 bends or drops it. `pro`: the sequential engine.
 */
export const CharacterAnimationModeSchema = z.enum(["template", "skeleton-v3", "v3", "pixminimax", "pro"])
export type CharacterAnimationMode = z.infer<typeof CharacterAnimationModeSchema>

/**
 * A `uiAsset` panel's shape template: precise, labelled regions on a virtual
 * editor canvas (longer side 0–512, shorter side scaled to the output
 * aspect — the coordinate space, not the output pixel size) that
 * `/create-ui-asset` composites into one panel image. Omit entirely for a
 * default full-canvas rounded-rect panel.
 */
export const UiPieceSchema = z.discriminatedUnion("kind", [
  z
    .object({
      id: z.string().min(1),
      kind: z.literal("rounded_rect"),
      label: z.string().optional(),
      x: z.number(),
      y: z.number(),
      w: z.number(),
      h: z.number(),
      radius: z.number().min(0).optional(),
    })
    .strict(),
  z
    .object({
      id: z.string().min(1),
      kind: z.literal("circle"),
      label: z.string().optional(),
      x: z.number(),
      y: z.number(),
      r: z.number(),
    })
    .strict(),
  z
    .object({
      id: z.string().min(1),
      kind: z.literal("polygon"),
      label: z.string().optional(),
      x: z.number(),
      y: z.number(),
      r: z.number(),
      sides: z.number().int().min(3),
      phase: z.number().optional(),
    })
    .strict(),
])
export type UiPiece = z.infer<typeof UiPieceSchema>

/**
 * A `uiAsset` panel's named element scaffolds — auto-positioned, no
 * coordinates needed. Combine with `pieces` for a mix of precise and named
 * shapes; omit both for a default full-canvas panel.
 */
export const UiElementSchema = z.enum([
  "button", "icon_button", "toolbar", "tab", "panel", "window",
  "health_bar", "avatar", "triangle", "pentagon", "hexagon", "octagon",
])
export type UiElement = z.infer<typeof UiElementSchema>

/**
 * A member of a `1dir` batch: `/create-1-direction-object`'s
 * `item_descriptions` field asks for several *distinct* described objects
 * in one call instead of several candidates of the same one. The leader is
 * an ordinary `1dir` asset (its own `prompt` is `item_descriptions[0]`);
 * each member names the leader and its 1-based slot in the batch.
 */
export const AssetBatchSchema = z
  .object({
    /** The batch leader: another `1dir` asset in the same style. */
    of: z.string().min(1),
    /** 1-based slot in the batch (the leader is implicitly slot 0). Unique and contiguous among siblings. */
    index: z.number().int().min(1),
  })
  .strict()
export type AssetBatch = z.infer<typeof AssetBatchSchema>

/** A pose or outfit of an existing character, applied to every direction. */
export const CharacterStateSchema = z
  .object({
    /** The base character, or another state, in the same style. */
    of: z.string().min(1),
    /** Snap the edited rotations to the parent's colours. Off when the edit adds colours. */
    paletteFromReference: z.boolean().default(false),
    /** A larger canvas when the edit adds something big. Multiples of 4, no smaller than the parent. */
    canvas: z
      .object({
        width: z.number().int().min(16).max(256),
        height: z.number().int().min(16).max(256),
      })
      .strict()
      .optional(),
    /**
     * PixelLab only: make a paperdoll base for equipment, the parent with its
     * clothes, hair and shoes taken off (a new character on PixelLab), and
     * take the parent's outfit apart into items it wears. The asset takes no
     * prompt. See `CharacterEquipmentSchema`.
     */
    paperdoll: z.literal(true).optional(),
  })
  .strict()
  .superRefine((state, context) => {
    if (state.paperdoll && (state.canvas || state.paletteFromReference)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "a paperdoll base keeps its parent's canvas and colours; remove canvas and paletteFromReference",
        path: [state.canvas ? "canvas" : "paletteFromReference"],
      })
    }
  })
export type CharacterState = z.infer<typeof CharacterStateSchema>

export { EQUIPMENT_SLOTS }
export const EquipmentSlotSchema = z.enum(EQUIPMENT_SLOTS)
export type EquipmentSlot = z.infer<typeof EquipmentSlotSchema>

/**
 * PixelLab's equipment draw order, bottom to top, from its own export
 * (`outfit.json`'s `slot_order_reference`, December 2026). Stacking item
 * layers in this order over the bare base rebuilds the dressed character.
 */
export const EQUIPMENT_DRAW_ORDER = [
  "bottoms", "shoes", "knees", "top", "dress", "waist", "back", "hands", "arms", "shoulders", "hair", "head", "held",
  "legwear", "barding", "saddle", "tack",
] as const

/**
 * `character` styles, PixelLab only: a swappable item, its own transparent
 * layer on every direction (and, put on a loop, every frame), aligned with
 * the character's own sprites.
 *
 * - `of` a base or state, with `slot`: the item. With a prompt, PixelLab
 *   draws it (paid). With no prompt, it is the item a paperdoll base's
 *   take-apart left in that slot (free).
 * - `of` a loop, with `item`: that loop's frames of an item made above,
 *   drawn onto its motion (paid; a rigid item such as a helmet can be free).
 */
export const CharacterEquipmentSchema = z
  .object({
    of: z.string().min(1),
    slot: EquipmentSlotSchema.optional(),
    item: z.string().min(1).optional(),
  })
  .strict()
  .superRefine((equipment, context) => {
    if (Boolean(equipment.slot) === Boolean(equipment.item)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "equipment takes slot (an item of a base or state) or item (that item on a loop), not both or neither",
        path: [equipment.slot ? "item" : "slot"],
      })
    }
  })
export type CharacterEquipment = z.infer<typeof CharacterEquipmentSchema>

/** One of a terrain set's two terrains. */
export const TerrainSideSchema = z.enum(["lower", "upper"])
export type TerrainSide = z.infer<typeof TerrainSideSchema>

/** Another terrain set's terrain, which this set's own terrain is. */
export const TerrainLinkSchema = z
  .object({
    /** A terrain asset in the same style. */
    of: z.string().min(1),
    /** Which of that set's terrains: its `lower` or its `upper`. */
    terrain: TerrainSideSchema,
  })
  .strict()
export type TerrainLink = z.infer<typeof TerrainLinkSchema>

/**
 * `terrain` styles: this set shares a terrain with another set, so the two
 * paint on one map. Keyed by this set's own side: `{ "lower": { "of":
 * "coast", "terrain": "upper" } }` makes this set's lower terrain the very
 * terrain that is `coast`'s upper (sand, say, under a sand-to-grass set).
 * PixelLab draws it from that terrain's base tile, sent as
 * `lower_base_tile_id`/`upper_base_tile_id`. The other set is generated
 * first; regenerating it makes this one stale.
 */
export const TerrainConnectSchema = z
  .object({
    lower: TerrainLinkSchema.optional(),
    upper: TerrainLinkSchema.optional(),
  })
  .strict()
  .refine((connect) => connect.lower || connect.upper, { message: "connect needs lower, upper, or both" })
export type TerrainConnect = z.infer<typeof TerrainConnectSchema>

/** PixelLab's fixed `portrait-character-pro` result sizes; 128 and 160 render at 2K and cost more. */
export const CharacterPortraitSizeSchema = z.union([
  z.literal(16),
  z.literal(32),
  z.literal(48),
  z.literal(64),
  z.literal(128),
  z.literal(160),
])
export type CharacterPortraitSize = z.infer<typeof CharacterPortraitSizeSchema>

/** A bust portrait of an existing base or state's south sprite. */
export const CharacterPortraitSchema = z
  .object({
    /** The base or state to portray, in the same style. */
    of: z.string().min(1),
    size: CharacterPortraitSizeSchema.default(64),
    /**
     * Refused when set. Given a seed, PixelLab ignores the character image and
     * draws a generic face, so a portrait is never sent one; the key stays so
     * the refusal can say why instead of "unrecognized key".
     */
    seed: z.number().int().min(0).optional(),
    /**
     * Attach the drawn portrait to the parent's PixelLab character record, as
     * PixelLab's own app shows it (the default). `false` leaves that record as
     * it is, for a character used elsewhere. Not part of the portrait's identity.
     */
    attach: z.boolean().optional(),
  })
  .strict()
export type CharacterPortrait = z.infer<typeof CharacterPortraitSchema>

/**
 * `map` assets only: draw the object in the style of an existing scene
 * (PixelLab's `/map-objects` style matching). `image` is the scene; the
 * placement says which part of it the object is generated into. An oval or
 * a rectangle is PixelLab's own auto-generated region, sized as a fraction
 * of the scene; a mask is a manifest-relative PNG the size of the scene,
 * white where the object goes and black where the scene is kept as context.
 * Omitting `placement` means `{ "oval": 0.3 }`, PixelLab's own default.
 */
export const MapScenePlacementSchema = z.union([
  z.object({ oval: z.number().min(0.05).max(0.95) }).strict(),
  z.object({ rectangle: z.number().min(0.05).max(0.95) }).strict(),
  z.object({ mask: z.string().min(1) }).strict(),
])
export type MapScenePlacement = z.infer<typeof MapScenePlacementSchema>

export const MapSceneSchema = z
  .object({
    /** Manifest-relative PNG of the scene. Any earlier asset's output file works. */
    image: z.string().min(1),
    placement: MapScenePlacementSchema.default({ oval: 0.3 }),
  })
  .strict()
export type MapScene = z.infer<typeof MapSceneSchema>

/** One part added to a `vfx` effect: the part's name plus its placement and slider options, sent as given. */
export const VfxPartSchema = z.object({ name: z.string().min(1) }).catchall(z.unknown())

/**
 * `vfx` assets only: an animated effect rendered by PixelLab's VFX workbench.
 * Start from a whole-effect `preset` or a `recipe` file (a bare recipe or a
 * `.vfx.json` record from `pixelkiln vfx`), not both, and add `parts` on
 * top; parts alone also start an effect. `sprite` is the character the
 * effect is built around: a manifest-relative PNG or JPEG (any earlier
 * asset's output file works) or a PixelLab reference. `name` is the effect's
 * name in the account's My effects and is not part of its identity.
 *
 * `description` instead asks PixelLab's paid VFX artist (`POST /vfx`) to
 * build the effect from plain words, with `artist` picking lite or pro. It
 * replaces the workbench's preset, recipe, parts, and fps, and its sprite
 * must be a local PNG: the endpoint takes pixels, not a PixelLab reference.
 * `spriteFrames` says that PNG is a horizontal strip of that many equal
 * frames, so the effect follows the animation, and `spriteFps` how fast it
 * plays (PixelLab's default is 12).
 */
export const AssetVfxSchema = z
  .object({
    preset: z.string().min(1).optional(),
    recipe: z.string().min(1).optional(),
    parts: z.array(VfxPartSchema).optional(),
    sprite: z.string().min(1).optional(),
    fps: z.number().int().min(1).max(60).optional(),
    name: z.string().min(1).optional(),
    description: z.string().trim().min(1).max(8000).optional(),
    artist: z.enum(["lite", "pro"]).optional(),
    spriteFrames: z.number().int().min(1).max(32).optional(),
    spriteFps: z.number().int().min(1).max(60).optional(),
  })
  .strict()
  .superRefine((vfx, context) => {
    for (const key of ["spriteFrames", "spriteFps"] as const) {
      if (vfx[key] === undefined) continue
      if (vfx.description === undefined) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: `${key} describes the sprite sent to PixelLab's VFX artist; add a description`, path: [key] })
      } else if (!vfx.sprite) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: `${key} describes a sprite strip; add a sprite`, path: [key] })
      }
    }
    if (vfx.spriteFps !== undefined && vfx.sprite && vfx.description !== undefined && (vfx.spriteFrames ?? 1) < 2) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "spriteFps is the speed of a sprite strip; set spriteFrames to 2 or more", path: ["spriteFps"] })
    }
    if (vfx.description !== undefined) {
      // The artist builds the whole effect from the words. Nothing of the
      // workbench's reaches it, so a mix would hash settings that never render.
      for (const key of ["preset", "recipe", "parts", "fps"] as const) {
        if (vfx[key] !== undefined) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message: `a vfx description goes to PixelLab's VFX artist, which takes no ${key}; use a description or the workbench's preset/recipe/parts/fps, not both`,
            path: [key],
          })
        }
      }
      if (vfx.sprite && /^(character|object|gallery):/.test(vfx.sprite)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "the VFX artist takes a sprite's pixels, not a PixelLab reference; point sprite at a PNG file (another asset's output works)",
          path: ["sprite"],
        })
      }
      if (vfx.name && vfx.name.length > 80) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: "the VFX artist takes a name of at most 80 characters", path: ["name"] })
      }
    } else if (vfx.artist) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "artist picks who draws a vfx description; add a description", path: ["artist"] })
    }
    if (vfx.preset && vfx.recipe) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "start a vfx from a preset or a recipe, not both", path: ["recipe"] })
    }
    if (vfx.description === undefined && !vfx.preset && !vfx.recipe && !vfx.parts?.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "a vfx needs a preset, a recipe, or at least one part, or a description", path: ["preset"] })
    }
    if (vfx.sprite && /^(https?|data):/i.test(vfx.sprite)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "a vfx sprite is a manifest-relative image or a character:/object:/gallery: reference; a URL has no content to track",
        path: ["sprite"],
      })
    }
  })
export type AssetVfx = z.infer<typeof AssetVfxSchema>

/** Applies a reference outfit to an existing loop's frames (PixelLab's `transfer-outfit-v2`). */
export const CharacterOutfitSchema = z
  .object({
    /** The loop (a character animation asset) to re-clothe, in the same style. */
    of: z.string().min(1),
    /** Manifest-relative image of the outfit to transfer. */
    reference: z.string().min(1),
    /** Extra guidance PixelLab passes through as written, e.g. view/direction hints. */
    additionalInstructions: z.string().max(2000).optional(),
  })
  .strict()
export type CharacterOutfit = z.infer<typeof CharacterOutfitSchema>

const LayerOffsetPairSchema = z.tuple([z.number().int().min(-32).max(32), z.number().int().min(-32).max(32)])

/** A layer's nudge once resolved: the pair for every frame, and any per-asset pairs over it. */
export interface LayerOffset {
  x: number
  y: number
  per?: Record<string, { x: number; y: number }>
}

/** The pair that applies to one source asset's frames. */
export function layerOffsetFor(offset: LayerOffset | undefined, assetId: string): { x: number; y: number } {
  return offset?.per?.[assetId] ?? { x: offset?.x ?? 0, y: offset?.y ?? 0 }
}

export const ATTACH_JOINTS = ["right-hand", "left-hand"] as const
export type AttachJoint = (typeof ATTACH_JOINTS)[number]

const PixelPointSchema = z.tuple([z.number(), z.number()])

/**
 * A held item: a rigid sprite (a sword, a shield, a lantern) pinned to a hand
 * in every frame of the layer's `of` assets. The item is drawn once and
 * placed, never redrawn, so it is the same pixels in every frame and cannot
 * change hands. See `src/attach.ts` and docs/PAPERDOLL.md.
 */
export const CharacterAttachSchema = z
  .object({
    /**
     * Manifest-relative PNG of the item. With `{direction}` in the path, one
     * file per direction the frames face (an 8-direction object's rotations);
     * without it, the same image in every direction.
     */
    item: z.string().min(1),
    /**
     * Manifest-relative anchors file: every frame's skeleton, which is where
     * its hands are. `pixelkiln anchors <asset>` writes it; one file serves
     * every item the character holds.
     */
    anchors: z.string().min(1),
    /** Which hand holds it. Default `right-hand`. */
    joint: z.enum(ATTACH_JOINTS).optional(),
    /**
     * The point of the item the hand holds: `"center"` (a shield), or item
     * pixels as drawn, one `[x, y]` for every direction or one per direction.
     * Default: the middle of the item's lowest fifth, which is the handle of
     * anything drawn handle-down.
     */
    grip: z.union([z.literal("center"), PixelPointSchema, z.record(CharacterDirectionSchema, PixelPointSchema)]).optional(),
    /**
     * Resize the item by this factor before placing it, nearest neighbour.
     * An object generator fills its canvas, so an item often comes back
     * larger than the hand it goes in. Default 1.
     */
    scale: z.number().min(0.1).max(4).optional(),
    /**
     * Degrees to lean an upright item the way the figure faces, turned
     * locally. Shows from the side, not from the front or back. Default 0:
     * the item is used as drawn, which is right for one drawn already leaning.
     */
    tilt: z.number().min(-180).max(180).optional(),
    /** Degrees to tip an upright item outward from the body, seen from the front and back. Default 0. */
    lean: z.number().min(-180).max(180).optional(),
    /**
     * Whether the body covers the item. `auto` (default) follows each frame's
     * skeleton: the item goes behind the figure when its hand is.
     */
    depth: z.enum(["auto", "front", "behind"]).optional(),
    /**
     * Redraw the hand around the item so it is held, not resting on the
     * hand: one inpaint over a small disc at each hand, the rest of the item
     * untouched. `true`, or `{ "radius": 9 }` for the disc in pixels. This
     * makes the layer a paid one (one inpaint, priced by the sheet); the
     * asset's `prompt`, when it has one, tells the provider what the item is.
     */
    grasp: z.union([z.boolean(), z.object({ radius: z.number().int().min(2).max(32).optional() }).strict()]).optional(),
  })
  .strict()
export type CharacterAttach = z.infer<typeof CharacterAttachSchema>

/**
 * A paperdoll layer: the asset's prompt, drawn as clothing over existing
 * frames and returned as transparent PNGs that sit on top of them. Every
 * frame of every `of` asset is repainted in one inpaint, on one sheet, which
 * is what keeps the outfit the same from frame to frame. See
 * `src/paperdoll.ts` for the steps and docs/CHARACTERS.md for the workflow.
 */
export const CharacterLayerSchema = z
  .object({
    /** The assets to dress, in the same style: a base, its states, its loops. Their frames share one sheet, in this order. */
    of: z.union([z.string().min(1), z.array(z.string().min(1)).min(1).max(64)]),
    /**
     * Manifest-relative black-and-white PNG the size of the sheet, replacing
     * the computed mask (white below each figure's neck). The escape hatch for
     * hair, hats and raised arms, where the neck is not the narrowest row.
     */
    mask: z.string().min(1).optional(),
    /** Manifest-relative PNG the size of the sheet, replacing the computed keyed sheet. */
    keyed: z.string().min(1).optional(),
    /** The colours that are skin. Omit on a bare base, where everything that is not outline is skin. */
    skin: z.array(HexColorSchema).min(1).max(64).optional(),
    /** The stand-in colour skin is painted before the provider sees it. Default cyan. */
    key: HexColorSchema.optional(),
    /**
     * Key every opaque pixel inside the mask, whatever its colour, not only
     * skin. For a base that wears underwear (or anything else it cannot be
     * drawn without): what it wears is body to dress over, so the outfit
     * covers it instead of being drawn around it. Default false.
     */
    cover: z.boolean().optional(),
    /**
     * Remove animation ghosts from the loops before dressing them, judged
     * against the stills among `of` (bases and states). Default true; it has
     * nothing to judge against, and is skipped, when `of` holds no still.
     */
    clean: z.boolean().optional(),
    /** Sheet columns. Chosen to fit the provider's limit in the smallest area when omitted. */
    columns: z.number().int().min(1).max(64).optional(),
    /**
     * Which part of each figure may be repainted. `body` (default): the
     * figure's own pixels below the neck, for clothing. `head`: everything
     * from the top of the cell to the neck, for hats, hair and helmets.
     * `around`: everything below the neck, empty space included, for held
     * items, capes and packs.
     */
    region: z.enum(["body", "head", "around"]).optional(),
    /**
     * Empty pixels added around every figure on the sheet, for a layer that
     * reaches past it. Each layer frame comes back on its source frame's
     * canvas grown by this much on every side. Default 0 for `body`, 8 otherwise.
     */
    padding: z.number().int().min(0).max(64).optional(),
    /**
     * Nudge the layer by `[x, y]` pixels, x to the right and y down: a hat a
     * pixel or two higher, a mask lower on the face. One pair moves every
     * frame; an object moves the frames of each `of` asset it names by that
     * asset's own pair, with `"*"` for the rest, since a provider can seat a
     * hat a little differently on a walk than on the stills. On a drawn layer
     * it is applied at download and changing it costs nothing; on a held item
     * it moves the item on the hand.
     */
    offset: z.union([LayerOffsetPairSchema, z.record(z.string().min(1), LayerOffsetPairSchema)]).optional(),
    /**
     * Hide the fringe of base the layer leaves bare. A provider draws the
     * clothes in nearly the same place on every frame, so where the figure
     * sways a strip of the body 1 to 3 pixels wide stays uncovered along one
     * edge. `true` hides, below the neck, runs of bare base up to 4 pixels
     * wide between the layer and empty space, then islands of up to 45
     * pixels that touch both; `{ "run": 4, "island": 45 }` sets the limits.
     * The layer's own frames are untouched: `pack` records each frame's cut
     * in the atlas, and `pack --flatten` and `layer preview` apply it. Free,
     * and changing it never makes the layer stale.
     */
    trim: z
      .union([
        z.boolean(),
        z.object({ run: z.number().int().min(0).max(16).optional(), island: z.number().int().min(0).max(4096).optional() }).strict(),
      ])
      .optional(),
    /**
     * Draw this layer to match another, already made: the layer whose frames
     * a split outfit continues. Its dressed frame over the base's south
     * rotation (or the frames named, by that layer's own role names, such as
     * `"hero.south"`) goes on this layer's sheet as a guide the provider may
     * not repaint, so the clothes it draws on the rest follow it. Each guide
     * takes one cell of the sheet. The anchor must share this layer's
     * `padding`; when it is regenerated this layer goes stale.
     */
    anchor: z
      .union([
        z.string().min(1),
        z.object({ layer: z.string().min(1), frames: z.array(z.string().min(1)).min(1).max(8).optional() }).strict(),
      ])
      .optional(),
    /**
     * Make this layer a held item instead of an inpaint: a sprite you already
     * have, pinned to a hand in every frame. Free and local. See
     * CharacterAttachSchema.
     */
    attach: CharacterAttachSchema.optional(),
  })
  .strict()
  .superRefine((layer, context) => {
    if (!layer.attach) return
    for (const field of ["mask", "keyed", "skin", "key", "cover", "clean", "region", "trim", "anchor"] as const) {
      if (layer[field] !== undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `a held item is placed, not inpainted; ${field} has nothing to act on`,
          path: [field],
        })
      }
    }
  })
export type CharacterLayer = z.infer<typeof CharacterLayerSchema>

/** A loop of one character in one direction. One asset per direction. */
export const CharacterAnimationSchema = z
  .object({
    /** The character to animate: a base or a state in the same style. */
    of: z.string().min(1),
    /** A PixelLab template id (`walk`, `breathing-idle`, ...). Costs 1 generation; frame count is the template's. */
    template: z.string().min(1).optional(),
    /** Direction to animate. */
    direction: CharacterDirectionSchema.default("south"),
    /**
     * Shorthand for one loop in several directions, instead of `direction`.
     * Expanded when the manifest loads into one loop per named direction
     * (`<id>.<direction>`) plus a mirror for each direction whose flip is
     * not named, exactly as if each had been written out. See
     * `src/loop-directions.ts`.
     */
    directions: z.array(CharacterDirectionSchema).min(1).optional(),
    /**
     * A sentence loop (`mode: "skeleton-v3"`, no `template`) of another
     * direction whose motion this one shares: the asset id of the loop that
     * leads. This loop is then submitted after it, into its animation group,
     * so PixelLab draws it from the same 3D motion. Written for you when
     * `directions` expands (the first direction leads); set by hand only when
     * declaring the loops explicitly.
     */
    motionFrom: z.string().min(1).optional(),
    /**
     * Frames to generate without a template. A v3 loop takes an even 4 to 16;
     * a pixminimax loop a multiple of 4 from 4 to 40; a sentence loop
     * (`mode: "skeleton-v3"` with no `template`) takes 3 to 15.
     */
    frames: z.number().int().min(3).max(40).optional(),
    /** Playback rate recorded with the frames; PixelLab does not store one. */
    fps: z.number().int().min(1).max(60).default(8),
    /** v3 and pixminimax: keep the resting pose as frame 0, so `frames` generated frames land as `frames + 1` files. */
    keepFirstFrame: z.boolean().default(true),
    /**
     * `character` loops: strip the ghost pixels an animation model leaves
     * around a figure (pale arcs beside the head, fragments off a limb) from
     * each frame as it is downloaded, judged against the parent's rotations.
     * Applied to the downloaded bytes, so turning it on or off re-processes
     * the frames without generating them again.
     */
    clean: z.boolean().optional(),
    /**
     * `template` when a template is named, otherwise `v3`; `skeleton-v3`
     * poses a template with PixelLab's skeleton model instead, or, with no
     * template, animates the asset's prompt as a sentence written into one 3D
     * motion (a v3 base; 3-15 `frames`); `pixminimax` draws from the
     * prompt on PixelLab's PixMiniMax engine (4 to 40 `frames`, a multiple
     * of 4); `pro` for the sequential high-quality engine.
     */
    mode: CharacterAnimationModeSchema.optional(),
    /**
     * v3 and pixminimax: a manifest-relative image of the pose to start from,
     * instead of the character's rotation for this direction. Up to 256px.
     */
    startFrame: z.string().min(1).optional(),
    /**
     * v3 and pixminimax: a pose to animate toward. The loop then interpolates
     * from the start frame (the rotation, or `startFrame`) to this image,
     * which must be the same size as the start frame. The same image as
     * `startFrame` closes a loop.
     */
    endFrame: z.string().min(1).optional(),
    /**
     * What is being animated, when the character's own description would
     * mislead the model. On a pixminimax loop it is PixelLab's
     * `subject_description`, one noun phrase of up to 300 characters; left
     * out, PixelLab reads it off the start frame.
     */
    subject: z.string().min(1).optional(),
    /**
     * pixminimax only: the pose the start frame shows, up to 300 characters
     * ("standing beside the pole, one hand on it"). Left out, PixelLab reads
     * it off the image.
     */
    initialPose: z.string().min(1).max(300).optional(),
    /** Template mode only: style hints for this loop, over the character's own. */
    outline: z.string().min(1).optional(),
    shading: z.string().min(1).optional(),
    detail: z.string().min(1).optional(),
    /** v3 and pixminimax text loops only: let PixelLab expand the action into a fuller motion description first. */
    enhancePrompt: z.boolean().optional(),
  })
  .strict()
  .superRefine((animation, context) => {
    if (animation.directions !== undefined) {
      // Only reachable when a manifest is validated without being loaded
      // (loading expands the shorthand before validation ever sees it).
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "directions is expanded when the manifest loads; validate the loaded manifest, not the raw file",
        path: ["directions"],
      })
    }
    const sentence = animation.mode === "skeleton-v3" && !animation.template
    const pixminimax = animation.mode === "pixminimax"
    // A sentence loop's frame count is PixelLab's own 3 to 15, odd allowed;
    // the v3 engine draws an even 4 to 16; PixMiniMax a multiple of 4 up to
    // 40. A pro object loop takes the counts its canvas allows (9 included),
    // checked when the parent's size is known; a pro character loop sends no
    // frame count at all.
    if (animation.frames !== undefined && pixminimax) {
      if (animation.frames % 4 !== 0 || animation.frames < 4) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: "a pixminimax loop takes a multiple of 4 frames, 4 to 40", path: ["frames"] })
      }
    } else if (animation.frames !== undefined && !sentence && animation.mode !== "pro") {
      if (animation.frames % 2 !== 0) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: "frames must be even", path: ["frames"] })
      } else if (animation.frames < 4 || animation.frames > 16) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: "frames must be 4 to 16 (a pixminimax loop takes up to 40)", path: ["frames"] })
      }
    } else if (animation.frames !== undefined && animation.mode === "pro" && animation.frames > 16) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "frames must be 16 or fewer", path: ["frames"] })
    }
    if (animation.frames !== undefined && sentence && animation.frames > 15) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "a skeleton-v3 loop from a sentence takes 3 to 15 frames", path: ["frames"] })
    }
    const mode = animation.mode ?? (animation.template ? "template" : "v3")
    for (const key of ["startFrame", "endFrame", "enhancePrompt"] as const) {
      if (animation[key] !== undefined && mode !== "v3" && mode !== "pixminimax") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${key} is for v3 and pixminimax loops; a ${mode} loop ${mode === "template" || mode === "skeleton-v3" ? `starts from the character's rotation and ${animation.template ? "follows its template" : "animates its sentence"}` : "takes neither"}`,
          path: [key],
        })
      }
    }
    for (const key of ["outline", "shading", "detail"] as const) {
      if (animation[key] !== undefined && mode !== "template") {
        context.addIssue({ code: z.ZodIssueCode.custom, message: `${key} overrides apply to template loops only`, path: [key] })
      }
    }
    if (animation.initialPose !== undefined && mode !== "pixminimax") {
      context.addIssue({ code: z.ZodIssueCode.custom, message: `initialPose is for pixminimax loops; PixelLab's ${mode} engine takes no pose caption`, path: ["initialPose"] })
    }
    if (pixminimax && animation.subject !== undefined && animation.subject.length > 300) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "a pixminimax loop's subject is one noun phrase of up to 300 characters", path: ["subject"] })
    }
    if (animation.template && animation.mode && animation.mode !== "template" && animation.mode !== "skeleton-v3") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `a template animation cannot use mode "${animation.mode}"; use "template" or "skeleton-v3"`,
        path: ["mode"],
      })
    }
    if (animation.template && animation.frames !== undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "a template decides its own frame count; drop frames",
        path: ["frames"],
      })
    }
    if (!animation.template && animation.mode === "template") {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "template mode needs a template", path: ["template"] })
    }
    if (animation.motionFrom !== undefined && !sentence) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "motionFrom applies to a skeleton-v3 loop from a sentence (no template)", path: ["motionFrom"] })
    }
    // mode: "skeleton-v3" with no template animates the asset's prompt as a
    // sentence; whether that request takes PixelLab's description field is unverified.
    if (sentence && animation.subject !== undefined) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "subject does not apply to a skeleton-v3 loop from a sentence; describe the motion in the prompt", path: ["subject"] })
    }
  })
export type CharacterAnimation = z.infer<typeof CharacterAnimationSchema>

/** One of a base's reference sprites, read when the manifest is resolved; its hash is part of the spec's identity. */
export interface ResolvedReferenceImage {
  /** Absolute path. */
  path: string
  sha256: string
  width: number
  height: number
  format: "png" | "jpeg"
}

/** A pro base's style anchor: another character in the style, resolved so its identity and readiness can be checked. */
export interface ResolvedStyleAnchor {
  assetId: string
  spec: ResolvedSpec
  /** The anchor's south-facing generated file, and its hash when it exists. A change makes this spec stale. */
  file: string
  sha256: string | null
}

/** How a resolved spec describes its place in a character family. */
export interface ResolvedCharacter {
  kind: "base" | "state" | "animation" | "portrait" | "outfit" | "layer" | "equipment"
  /** Creation engine for a base; states inherit the parent's. */
  mode: CharacterMode
  /** Rotations a base or state has. */
  directions: 4 | 8
  /** PixelLab body template: `mannequin`, or a quadruped such as `cat`. */
  template: string
  /** `standard` humanoid bases only. */
  proportions?: CharacterProportions
  /** `standard` bases and template loops. */
  textGuidanceScale?: number
  /** `standard` bases and every loop. */
  isometric?: boolean
  /** `v3` bases. */
  enhancePrompt?: boolean
  /** `pro-flash` bases with a style image: the traits it lends. */
  styleTraits?: { palette?: boolean; outline?: boolean; detail?: boolean; shading?: boolean }
  /** A base drawn by rotating the author's own sprite(s), keyed by the direction each shows. */
  reference?: Partial<Record<CharacterDirection, ResolvedReferenceImage>>
  /** `pro` bases: a concept image the design is seeded from. */
  concept?: ResolvedReferenceImage
  /** `pro` bases: the generated character in this style whose look this one follows. */
  styleAnchor?: ResolvedStyleAnchor
  /** For a state or animation: the parent asset in the same style. */
  parentAssetId?: string
  parentSpec?: ResolvedSpec
  /** The parent's south-facing generated file, and its hash when it exists. A change makes this spec stale. */
  parentFile?: string
  parentSha256?: string | null
  /**
   * A sentence loop that shares another direction's motion: the loop that
   * leads. This one is submitted after it, into its animation group.
   */
  motionLeader?: { assetId: string; spec: ResolvedSpec }
  /**
   * For a loop: the drawn head, hair, and back items of the same character.
   * Each grows the canvas before it is drawn, so the loop waits for them
   * rather than being drawn at the old size. Order only; not part of the hash.
   */
  canvasWaitsFor?: Array<{ assetId: string; spec: ResolvedSpec }>
  state?: {
    paletteFromReference: boolean
    canvas?: { width: number; height: number }
    /** A paperdoll base for equipment; absent on every other state, so their hashes do not move. */
    paperdoll?: true
  }
  /**
   * For an equipment item: its slot, and whether it is drawn from the prompt
   * or taken from a paperdoll base's outfit. For an item put on a loop: the
   * item's asset and spec (the loop is the parent).
   */
  equipment?: {
    slot: EquipmentSlot
    taken?: true
    item?: { assetId: string; spec: ResolvedSpec }
  }
  portrait?: {
    size: CharacterPortraitSize
    /** Attach the result to the parent's character record. */
    attach: boolean
  }
  /** For an outfit: the reference image to transfer, and any extra guidance. */
  outfit?: {
    reference: ResolvedReferenceImage
    additionalInstructions?: string
  }
  /** For a layer: the assets whose frames it dresses, and how the sheet is prepared. */
  layer?: {
    sources: Array<{ assetId: string; spec: ResolvedSpec }>
    /** Absolute path and hash of a mask the author supplied; null hash while the file does not exist. */
    mask?: { path: string; sha256: string | null }
    keyed?: { path: string; sha256: string | null }
    skin?: string[]
    key?: string
    /** Key everything inside the mask; absent unless set, so a layer made before it existed keeps its identity. */
    cover?: true
    clean: boolean
    columns?: number
    region: "body" | "head" | "around"
    padding: number
    /** Pixels the layer's frames are moved by; absent when none are. */
    offset?: LayerOffset
    /** How much bare base to hide under it at compose time; absent unless `trim` is set. Not part of the spec's identity. */
    trim?: { run: number; island: number }
    /** The made layer this one is drawn to match, and which of its frames go on the sheet as guides (its own role names); absent unless set. */
    anchor?: { assetId: string; spec: ResolvedSpec; frames?: string[] }
    /** For a held item: its files, the anchors file, and how it is turned. Hashes are null while a file does not exist. */
    attach?: {
      item: Array<{ direction: CharacterDirection; path: string; sha256: string | null }>
      anchors: { path: string; sha256: string | null }
      joint: AttachJoint
      grip?: "center" | [number, number] | Partial<Record<CharacterDirection, [number, number]>>
      scale: number
      tilt: number
      lean: number
      depth: "auto" | "front" | "behind"
      /** Set when the hand is redrawn around the item; the disc's radius in pixels. */
      grasp?: { radius: number }
    }
  }
  animation?: {
    mode: CharacterAnimationMode
    template?: string
    direction: CharacterDirection
    /** Frames asked for; a template ignores it. */
    frames: number
    fps: number
    keepFirstFrame: boolean
    /** Strip animation ghosts from each frame at download, judged against the parent's rotations. */
    clean?: boolean
    /** v3 and pixminimax: the pose to start from, and the pose to reach. */
    startFrame?: ResolvedReferenceImage
    endFrame?: ResolvedReferenceImage
    subject?: string
    /** pixminimax only: the pose the start frame shows. Absent on every other mode, so their spec hashes do not move. */
    initialPose?: string
    /** Template mode: this loop's style hints. */
    outline?: string
    shading?: string
    detail?: string
    enhancePrompt?: boolean
  }
}

/**
 * The resolved shape of an `objectPro` asset: PixelLab's non-skeleton
 * `/create-object-pro-flash` entity family. Deliberately reuses
 * `CharacterState`/`CharacterAnimation`'s authoring schema (`AssetSchema.state`/
 * `.animation`) rather than inventing a parallel one, since an object's state
 * is a strict subset of a character's (no `paletteFromReference`/`canvas`
 * equivalent on the API) and its animation drops only the template/skeleton
 * concept objects have none of — `template`/`subject`/`outline`/`shading`/
 * `detail` on an `objectPro` animation are rejected at resolution time
 * instead of silently ignored.
 */
export interface ResolvedObjectPro {
  kind: "base" | "state" | "animation"
  /** Rotations a base or state has: 1, or the full 8. */
  directions: 1 | 8
  /** A base drawn by rotating the author's own south-facing sprite instead of the prompt. */
  reference?: ResolvedReferenceImage
  /** A style-image base only: the traits it lends. */
  styleTraits?: { palette?: boolean; outline?: boolean; detail?: boolean; shading?: boolean }
  /** For a state or animation: the parent asset in the same style. */
  parentAssetId?: string
  parentSpec?: ResolvedSpec
  /** The parent's south-facing generated file, and its hash when it exists. A change makes this spec stale. */
  parentFile?: string
  parentSha256?: string | null
  state?: NonNullable<ResolvedCharacter["state"]>
  animation?: NonNullable<ResolvedCharacter["animation"]>
}

/** A provider generation whose visual starting point is another manifest asset. */
export const RevisionDitheringSchema = z.enum(["none", "2x2", "4x4", "8x8"])
export type RevisionDithering = z.infer<typeof RevisionDitheringSchema>

export const RevisionSchema = z
  .object({
    /** What kind of controlled change the provider workflow performs. */
    mode: RevisionModeSchema,
    /** Parent asset id. It lives in this asset's own style unless `fromStyle` names another. */
    from: z.string().min(1),
    /**
     * The style the parent lives in, when it is not this asset's own. The
     * parent is generated by that style's provider and model, and this
     * revision starts from its output file, so a chain (generate with one
     * model, clean up with another) is declared instead of restated by hand.
     * Styles may depend on one another but not in a cycle.
     */
    fromStyle: z.string().min(1).optional(),
    /** Manifest-relative black/white PNG. Required only for masked inpainting. */
    mask: z.string().min(1).optional(),
    /** Provider-neutral edit strength. The active adapter must bind it explicitly. */
    strength: z.number().min(0).max(1).optional(),
    /** `reduce-colors` only: target color count. Mutually exclusive with `paletteImage`. */
    numColors: z.number().int().min(2).max(256).optional(),
    /** `reduce-colors` only: manifest-relative image whose colors become the palette. Mutually exclusive with `numColors`. */
    paletteImage: z.string().min(1).optional(),
    /** `reduce-colors` only: ordered dithering matrix size. */
    dithering: RevisionDitheringSchema.optional(),
    /** `reduce-colors` only: dithering intensity; ignored when `dithering` is "none" or unset. */
    ditheringStrength: z.number().min(0).max(10).optional(),
    /**
     * `animate`/`animate-pixminimax` only: frames to generate, even, 4 to 40
     * (the provider-specific ceiling — 16 for `animate` — is enforced at
     * the provider layer, since it differs by mode).
     */
    frames: z.number().int().min(4).max(40).optional(),
    /** `animate`/`animate-pixminimax`/`interpolate`/`edit-animation` only: playback rate recorded with the frames; PixelLab does not store one. */
    fps: z.number().int().min(1).max(60).optional(),
    /**
     * `animate`/`animate-pixminimax`: manifest-relative image pinning where
     * the motion ends (interpolation instead of open-ended animation).
     * `interpolate`: required, the ending keyframe; the parent is the start.
     */
    lastFrame: z.string().min(1).optional(),
    /**
     * `animate`/`animate-pixminimax` only: colour de-flicker sensitivity.
     * Frames whose foreground drifts from the first frame beyond this are
     * corrected toward it; 0 corrects every frame and higher values correct
     * fewer. Omit for PixelLab's default.
     */
    driftThreshold: z.number().min(0).optional(),
    /**
     * `animate-pixminimax` only: one noun phrase for what the parent shows.
     * PixelLab reads it off the image when omitted, and can decline some
     * images, failing the job until it is sent.
     */
    subjectDescription: z.string().min(1).max(300).optional(),
    /** `animate-pixminimax` only: the pose the parent is in, read off the image by PixelLab when omitted. */
    initialPose: z.string().min(1).max(300).optional(),
    /** `animate-pixminimax` only: facing direction, one of the model's caption fields, so it also holds the sprite's facing. */
    direction: CharacterDirectionSchema.optional(),
    /** `animate`/`animate-pixminimax` only: let PixelLab expand the action into a fuller motion description first. */
    enhancePrompt: z.boolean().optional(),
    /**
     * `animate-skeleton` only: manifest-relative path to a committed
     * `SkeletonSet` JSON file (see `src/skeleton.ts`) — the pose the parent
     * image is already in, plus 3-15 per-frame poses for the motion.
     * Authored via `pixelkiln estimate-skeleton`, then hand-tweaked; never
     * inline in the manifest, the same reasoning `mask`/`lastFrame` are
     * committed files rather than inline pixel data.
     */
    keypointsFile: z.string().min(1).optional(),
    /**
     * `animate-skeleton` only: have PixelLab write this many frames (3-15) of
     * motion from the asset's prompt, starting from the keypoints file's
     * `firstFrameKeypoints`, instead of posing every frame in the file. Works
     * with the 18 joints or a custom rig; the file's `frames` may then be empty.
     */
    writeMotionFrames: z.number().int().min(3).max(15).optional(),
    /**
     * `animate-skeleton` only: the body a joint's missing `depth` is taken
     * from. PixelLab's default is `mannequin`; free string like `character`'s
     * own `template` field, validated at the provider layer against the
     * same `mannequin`/`bear`/`cat`/`dog`/`horse`/`lion` vocabulary.
     */
    skeletonTemplate: z.string().min(1).optional(),
    /** `remove-background` only: `simple` is faster and suits flat backgrounds; `complex` handles detailed edges. PixelLab defaults to `simple`. */
    removalTask: z.enum(["simple", "complex"]).optional(),
    /** `normal-map` only: `opengl` (green up; PixelLab's default) or `directx` (green down, for Unreal). */
    convention: NormalMapConventionSchema.optional(),
    /**
     * `normal-map` only: `lite` (PixelLab's default, 0.1 generation) makes the
     * map from the art alone; `pro` (0.5) plans each part's shape, what is in
     * front and what is sunk.
     */
    normalMapMode: z.enum(["lite", "pro"]).optional(),
    /** `normal-map` only: what the picture is. Left out, PixelLab reads it from the picture; set it for sidescroller, isometric and UI art. */
    normalMapKind: z.enum(["character", "object", "topdown", "side", "iso", "ui"]).optional(),
    /** `normal-map` only: how far every pixel tilts away from facing the viewer, 0 to 2 (the API refuses more). */
    normalMapStrength: z.number().min(0).max(2).optional(),
    /** `normal-map` only: how much the outline rounds off, 0 to 3; 0 keeps it flat to the edge. */
    outlineRounding: z.number().min(0).max(3).optional(),
    /** `normal-map` only: how much the sprite's 3D parts (a round head, an arm) add, 0 to 2. */
    partShapes: z.number().min(0).max(2).optional(),
    /** `normal-map` only: the art's own light and dark as bumps, 0 to 2; 0 for a smooth surface. */
    surfaceDetail: z.number().min(0).max(2).optional(),
    /** `normal-map` only: how far that detail is blurred, 0.6 to 3 px. */
    detailSoftness: z.number().min(0.6).max(3).optional(),
    /**
     * `animate-skeleton`: what the character *looks like*, a noun
     * phrase (colours, clothing, held items) — distinct from the asset's
     * own `prompt`, which this mode sends as the motion's short label
     * (PixelLab's `action`), the same `prompt`-as-motion convention
     * `animate`/`animate-pixminimax` already use. `remove-background`: a
     * short description of the foreground, which PixelLab uses as a hint.
     */
    description: z.string().min(1).optional(),
    /**
     * `image-to-image`/`inpaint` only: which provider engine draws the
     * edit. `pro-flash` selects PixelLab's Pro Flash edit and inpaint tier
     * (`/edit-image-pro-flash`, `/inpaint-image-pro-flash`) instead of the
     * default Pro endpoints; omit it for the default.
     */
    engine: z.enum(["pro-flash"]).optional(),
  })
  .strict()
  .superRefine((revision, context) => {
    if (revision.engine !== undefined && revision.mode !== "image-to-image" && revision.mode !== "inpaint") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "engine applies to image-to-image and inpaint revisions only",
        path: ["engine"],
      })
    }
    if (revision.mode === "inpaint" && !revision.mask) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "inpaint revisions require a mask",
        path: ["mask"],
      })
    }
    if (revision.mode !== "inpaint" && revision.mask) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${revision.mode} revisions do not accept a mask`,
        path: ["mask"],
      })
    }
    if (revision.numColors !== undefined && revision.paletteImage !== undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "numColors and paletteImage are mutually exclusive",
        path: ["numColors"],
      })
    }
    for (const field of ["numColors", "paletteImage", "dithering", "ditheringStrength"] as const) {
      if (revision[field] !== undefined && revision.mode !== "reduce-colors") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${field} applies to reduce-colors revisions only`,
          path: [field],
        })
      }
    }
    if (revision.strength !== undefined && revision.mode === "reduce-colors") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "reduce-colors revisions do not take a strength; use dithering/ditheringStrength",
        path: ["strength"],
      })
    }
    const generative = revision.mode === "animate" || revision.mode === "animate-pixminimax" ||
      revision.mode === "interpolate" || revision.mode === "edit-animation"
    if (revision.strength !== undefined && generative) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: revision.mode === "animate" || revision.mode === "animate-pixminimax"
          ? `${revision.mode} revisions do not take a strength; use enhancePrompt`
          : `${revision.mode} revisions do not take a strength`,
        path: ["strength"],
      })
    }
    for (const field of ["frames", "enhancePrompt"] as const) {
      if (revision[field] !== undefined && revision.mode !== "animate" && revision.mode !== "animate-pixminimax") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${field} applies to animate/animate-pixminimax revisions only`,
          path: [field],
        })
      }
    }
    if (revision.lastFrame !== undefined && revision.mode !== "animate" && revision.mode !== "animate-pixminimax" && revision.mode !== "interpolate") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "lastFrame applies to animate/animate-pixminimax/interpolate revisions only",
        path: ["lastFrame"],
      })
    }
    if (revision.mode === "interpolate" && revision.lastFrame === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "interpolate revisions require lastFrame: the ending keyframe to interpolate toward",
        path: ["lastFrame"],
      })
    }
    if (revision.fps !== undefined && !generative) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "fps applies to animate/animate-pixminimax/interpolate/edit-animation revisions only",
        path: ["fps"],
      })
    }
    if (revision.direction !== undefined && revision.mode !== "animate-pixminimax" && revision.mode !== "animate-skeleton") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "direction applies to animate-pixminimax/animate-skeleton revisions only",
        path: ["direction"],
      })
    }
    if (revision.mode === "animate-skeleton" && revision.direction === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "animate-skeleton revisions require a direction",
        path: ["direction"],
      })
    }
    if (revision.frames !== undefined && revision.frames % 2 !== 0) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "frames must be even", path: ["frames"] })
    }
    if (revision.mode === "animate-skeleton" && !revision.keypointsFile) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "animate-skeleton revisions require keypointsFile",
        path: ["keypointsFile"],
      })
    }
    if (revision.driftThreshold !== undefined && revision.mode !== "animate" && revision.mode !== "animate-pixminimax") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "driftThreshold applies to animate/animate-pixminimax revisions only",
        path: ["driftThreshold"],
      })
    }
    for (const field of ["subjectDescription", "initialPose"] as const) {
      if (revision[field] !== undefined && revision.mode !== "animate-pixminimax") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${field} applies to animate-pixminimax revisions only`,
          path: [field],
        })
      }
    }
    if (revision.removalTask !== undefined && revision.mode !== "remove-background") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "removalTask applies to remove-background revisions only",
        path: ["removalTask"],
      })
    }
    if (revision.strength !== undefined && (revision.mode === "remove-background" || revision.mode === "normal-map")) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${revision.mode} revisions do not take a strength`,
        path: ["strength"],
      })
    }
    if (revision.convention !== undefined && revision.mode !== "normal-map") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "convention applies to normal-map revisions only",
        path: ["convention"],
      })
    }
    for (const field of ["normalMapMode", "normalMapKind", "normalMapStrength", "outlineRounding", "partShapes", "surfaceDetail", "detailSoftness"] as const) {
      if (revision[field] !== undefined && revision.mode !== "normal-map") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${field} applies to normal-map revisions only`,
          path: [field],
        })
      }
    }
    if (revision.description !== undefined && revision.mode !== "animate-skeleton" && revision.mode !== "remove-background") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "description applies to animate-skeleton/remove-background revisions only",
        path: ["description"],
      })
    }
    for (const field of ["keypointsFile", "skeletonTemplate", "writeMotionFrames"] as const) {
      if (revision[field] !== undefined && revision.mode !== "animate-skeleton") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${field} applies to animate-skeleton revisions only`,
          path: [field],
        })
      }
    }
  })

export type Revision = z.infer<typeof RevisionSchema>

/** Modes whose output is an ordered frame set rather than one image. */
export const FRAME_SET_REVISION_MODES: readonly RevisionMode[] = ["animate", "animate-pixminimax", "animate-skeleton", "interpolate", "edit-animation"]

/**
 * Modes that can read a whole member set from their parent (a character's
 * directions, an animation's frames) in one call, rather than one image.
 * `edit-animation` needs one; the two Cleanup-tier modes process a set
 * together so every member lands on one shared palette or cleanup pass.
 * `normal-map` takes an animation's frames only, as one strip, so the light
 * stays steady across them; the provider refuses a set of directions.
 */
export const MEMBER_SET_REVISION_MODES: readonly RevisionMode[] = ["reduce-colors", "correct-pixelart", "edit-animation", "normal-map"]

/** One file of a revision parent that is a member set rather than a single image. */
export interface ResolvedRevisionMember {
  /** The output role it was written under: a direction or `frame-NN`. */
  role: string
  file: string
  sha256: string
  width: number
  height: number
  format: "png" | "jpeg"
}

/** Resolved immutable inputs supplied to a revision-capable provider. */
export interface ResolvedRevision {
  mode: RevisionMode
  sourceAssetId: string
  /** Set only when the parent lives in another style than this asset's own. */
  sourceStyleId?: string
  /** Absolute path selected from the parent asset's approved/final output. */
  sourceFile: string
  /** Null keeps planning possible while the parent is not ready. */
  sourceSha256: string | null
  sourceWidth: number | null
  sourceHeight: number | null
  sourceFormat: "png" | "jpeg" | null
  /** Full parent intent used to prove the dependency is current before spending. */
  sourceSpec: ResolvedSpec
  /**
   * Present when the parent is a member set (`<stem>-south.png`, ...,
   * or `<stem>-frame-00.png`, ...) instead of one file. `sourceFile` and
   * the size fields then describe the first member, and `sourceSha256`
   * is a hash over every member's hash in order, the same formula a
   * mirror records over its source's outputs.
   */
  sourceMembers?: ResolvedRevisionMember[]
  /** A frame-set parent's playback rate, carried onto a set-to-set revision's frames. */
  sourceFps?: number
  maskFile?: string
  maskSha256?: string | null
  maskWidth?: number | null
  maskHeight?: number | null
  maskFormat?: "png" | "jpeg" | null
  strength?: number
  numColors?: number
  paletteImageFile?: string
  paletteImageSha256?: string | null
  paletteImageWidth?: number | null
  paletteImageHeight?: number | null
  paletteImageFormat?: "png" | "jpeg" | null
  dithering?: RevisionDithering
  ditheringStrength?: number
  frames?: number
  fps?: number
  lastFrameFile?: string
  lastFrameSha256?: string | null
  lastFrameWidth?: number | null
  lastFrameHeight?: number | null
  lastFrameFormat?: "png" | "jpeg" | null
  direction?: CharacterDirection
  enhancePrompt?: boolean
  keypointsFile?: string
  /** Null keeps planning possible before the keypoints file is authored. */
  keypointsSha256?: string | null
  skeleton?: SkeletonSet | null
  /** PixelLab writes this many frames of motion instead of the keypoints file's `frames`. */
  writeMotionFrames?: number
  skeletonTemplate?: string
  description?: string
  removalTask?: "simple" | "complex"
  convention?: "opengl" | "directx"
  normalMapMode?: "lite" | "pro"
  normalMapKind?: "character" | "object" | "topdown" | "side" | "iso" | "ui"
  normalMapStrength?: number
  outlineRounding?: number
  partShapes?: number
  surfaceDetail?: number
  detailSoftness?: number
  driftThreshold?: number
  subjectDescription?: string
  initialPose?: string
  engine?: "pro-flash"
}

const StyleObjectSchema = z
  .object({
    /** Generation backend for this style. Omit to inherit the manifest default. */
    provider: z.string().min(1).optional(),
    // `map` is the default because it is 10-25x cheaper and correct for any
    // asset that is not going to be rotated or animated.
    generator: GeneratorSchema.default("map"),
    /** Square edge length. The active provider owns its exact limit. */
    size: z.number().int().min(16).max(8192).optional(),
    view: z.string().optional(),
    /** Appended to every asset prompt in this style. Where the look is defined. */
    promptSuffix: z.string().default(""),
    /** Prepended to every asset prompt in this style. */
    promptPrefix: z.string().default(""),
    /** Style reference images. */
    styleImages: z.array(StyleImageSchema).default([]),
    /** Output root for this style, relative to the manifest. */
    outDir: z.string(),
    /** `map` generator only. */
    outline: z.string().optional(),
    shading: z.string().optional(),
    detail: z.string().optional(),
    /**
     * `tiles` generator only. Edge length of one tile, 16-128 (the API's own
     * range; connectable sets narrow it further per shape, e.g. square
     * top-down roads are fixed at 32).
     *
     * Ignored when `styleImages` is set: style mode takes the tile's shape
     * and dimensions from the reference image, which is the whole reason to
     * use it against an existing sheet.
     */
    tileSize: z.number().int().min(16).max(128).optional(),
    /** `tiles` generator only. Height in pixels (16-256) for a non-square
     *  tile (e.g. a tall building wall); omit to compute it from `tileType`
     *  geometry and the view angle. */
    tileHeight: z.number().int().min(16).max(256).optional(),
    /** `tiles` generator only. Defaults to the API's `isometric`. */
    tileType: z
      .enum(["hex", "hex_pointy", "isometric", "oblique", "octagon", "square_topdown"])
      .optional(),
    /** `tiles` generator only. Defaults to the API's `low top-down`. */
    tileView: z.enum(["top-down", "high top-down", "low top-down", "side"]).optional(),
    /** `tiles` generator only. Continuous view angle in degrees (0 = side,
     *  90 = top-down), overriding `tileView` when set. */
    tileViewAngle: z.number().min(0).max(90).optional(),
    /** `tiles` generator only. Tile depth/thickness as a ratio (0-1) of the
     *  tile's height, overriding the default the API computes from the
     *  view. This is the tutorials' "thickness" control. */
    tileDepthRatio: z.number().min(0).max(1).optional(),
    /** `tiles` generator only, `tileType: "isometric"`. Top/bottom cap
     *  width in pixels: 2 for the classic look, 4 for a more modern one. */
    tileFlatTopPx: z.number().int().min(2).max(8).optional(),
    /** `tiles` generator only, `tileType: "oblique"` (ground tiles or
     *  building walls). Horizontal shear per pixel of height (0-1); 0.5 is
     *  a classic cabinet projection (~27°), 1.0 a full 45° diagonal. */
    obliqueLean: z.number().min(0).max(1).optional(),
    /**
     * `tiles` generator only. Asks for a connectable set instead of
     * independent variations:
     *
     *   roads    18-configuration path set
     *   tileset  16-tile Wang corner set for a terrain transition. Describe
     *            the asset as the transition itself ("fairway grass to rough
     *            meadow"), not as one terrain
     *   building floor/wall/doorway construction kit
     *
     * A consumer slices these by index, so the order the API returns them in
     * is load-bearing; do not sort a connectable set by anything else.
     */
    tileFeature: z.enum(["roads", "tileset", "building"]).optional(),
    /** `tileFeature: "building"` only. Wall height in tiles (1-3); the API
     *  defaults to 2. */
    buildingWallTiles: z.number().int().min(1).max(3).optional(),
    /** `tileFeature: "building"` only. `"grid"` paints each shaped piece
     *  individually (richer, the isometric default); `"materials"` paints
     *  flat swatches and renders pieces from them (more consistent for
     *  square top-down building kits). */
    buildingLayout: z.enum(["grid", "materials"]).optional(),
    /** `tileFeature: "building"` only. Wall material, e.g. "stone brick
     *  walls" — more reliable than relying on the main `prompt` being split
     *  into wall/floor parts. */
    buildingWallDescription: z.string().min(1).max(500).optional(),
    /** `tileFeature: "building"` only. Floor material, e.g. "wooden plank
     *  floor". */
    buildingFloorDescription: z.string().min(1).max(500).optional(),
    /** `tileFeature: "building"` only. Upper-storey or roof surface;
     *  defaults to the wall material when omitted. */
    buildingFloor2Description: z.string().min(1).max(500).optional(),
    /** `tileFeature: "building"` with `tileType: "square_topdown"` only.
     *  Wall storey height as its own camera angle in degrees (5-90),
     *  decoupled from the ground's pitch. */
    buildingWallAngle: z.number().min(5).max(90).optional(),
    /**
     * `tileFeature: "building"` with `buildingLayout: "materials"` only. The
     * shape of the roof pieces' edges: `gable` (a straight slope, the API
     * default) or `round` (curved).
     */
    buildingRoofProfile: z.enum(["gable", "round"]).optional(),
    /**
     * `tileFeature: "tileset"` on square_topdown, isometric or oblique tiles.
     * Terrain height in pixels, 0 to 12: raises the first terrain into a
     * plateau with a cliff face down to the second. The API refuses a height
     * that does not fit the tile's top face and wall at its size and view.
     */
    tileElevation: z.number().int().min(0).max(12).optional(),
    /**
     * `tileFeature: "tileset"` with `tileElevation` above 0. How far the drop
     * spreads sideways: 0 a cliff straight down (the default) to 2 a gentle
     * slope.
     */
    tileStepSlope: z.number().min(0).max(2).optional(),
    /**
     * `tileFeature: "tileset"` only. How far the border between the terrains
     * meanders instead of running straight, 0 (the default) to 0.3. Tiles
     * still connect seamlessly.
     */
    tileBoundaryAmplitude: z.number().min(0).max(0.3).optional(),
    /** `tileFeature: "tileset"` with `tileBoundaryAmplitude`. Which meander: another number gives a different border. */
    tileBoundarySeed: z.number().int().min(0).optional(),
    /**
     * `tiles` generator only. How tile edges are drawn.
     *
     * The API default is `outline`, which draws a dark border around every
     * tile. That is right for tiles meant to read as discrete objects and
     * wrong for ground: laid on a grid, the per-tile borders turn a continuous
     * surface into visible quilting, with a dark seam at every cell edge.
     * `segmentation` omits them and the same set tiles seamlessly.
     *
     * Measured on a fairway-to-rough terrain set, where the difference decided
     * whether the art was usable at all, so it is worth setting deliberately
     * rather than inheriting.
     */
    outlineMode: z.enum(["outline", "segmentation"]).optional(),
    /**
     * `terrain` generator only. Edge length of one tile in pixels. 16 or 32
     * work in both modes; 64 needs `terrainMode: "pro"`. The API default is
     * 16. See `parseTerrainDescriptions` for how an asset's `prompt` becomes
     * the lower/upper/transition terrain descriptions this endpoint wants.
     */
    terrainTileSize: z.union([z.literal(16), z.literal(32), z.literal(64)]).optional(),
    /**
     * `terrain` generator only. `standard` is the classic Wang tileset
     * pipeline; `pro` is a newer pipeline with its own shape controls
     * (`terrainRaggedness`, `terrainRoundness`, `terrainBoundaryAmplitude`,
     * `terrainStepSlope`, `terrainConnectDiagonals`) in place of
     * `terrainShapeStyle`. The API default is `standard`.
     */
    terrainMode: z.enum(["standard", "pro"]).optional(),
    /**
     * `uiAsset` and `uiElement` generators only. A natural-language palette hint sent as-is
     * (e.g. "brown and gold"), distinct from `palette`'s hex-color array —
     * this is a prompt-level steer, not a local quantization target.
     */
    uiColorPalette: z.string().max(200).optional(),
    /**
     * `terrain` generator only, `terrainMode: "standard"`. Procedural
     * boundary geometry: `square` or `round`, 16px or 32px tiles only.
     * Rejected together with `terrainMode: "pro"`, which has its own shape
     * controls.
     */
    terrainShapeStyle: z.enum(["square", "round"]).optional(),
    /**
     * Deprecated: no effect. PixelLab's Pro pipeline no longer reads
     * `spread_x`; the API keeps accepting it so existing calls work, and so
     * does pixelkiln. Use `terrainBoundaryAmplitude` or `terrainStepSlope`.
     */
    terrainSpreadX: z.number().min(0).max(1).optional(),
    /**
     * Deprecated: no effect. PixelLab's Pro pipeline no longer reads
     * `slope_size`; the API keeps accepting it so existing calls work, and
     * so does pixelkiln. `terrainStepSlope` is the slope control now.
     */
    terrainSlopeSize: z.number().min(0).max(1).optional(),
    /** `terrain` generator only, `terrainMode: "pro"`. Terrain boundary
     *  noise (0 = smooth, 1 = rough), half strength on tall sets
     *  (`terrainTransitionSize` above 0.4). API default 0. */
    terrainRaggedness: z.number().min(0).max(1).optional(),
    /**
     * `terrain` generator only, `terrainMode: "pro"` or `terrainShapeStyle`.
     * Corner shape of the border between the terrains: 0 square, 1 round,
     * 2 corners cut at 45° (values between blend). Above 1 needs pro. The API
     * default is 0.85 on pro and 0.6 with a shape style. With
     * `terrainConnectDiagonals`, 2 is the fix for 45° paths and coastlines
     * that otherwise break into one island per step.
     */
    terrainRoundness: z.number().min(0).max(2).optional(),
    /**
     * `terrain` generator only, `terrainMode: "pro"` (any transition size)
     * or `terrainShapeStyle` (transition size up to 0.5). How far the border
     * meanders instead of running straight: 0 straight (the default) to 0.3.
     * Tiles still connect seamlessly.
     */
    terrainBoundaryAmplitude: z.number().min(0).max(0.3).optional(),
    /**
     * `terrain` generator only, with `terrainBoundaryAmplitude`. Picks the
     * meander's shape: another number gives a different border at the same
     * amplitude, the same number the same border. API default 0.
     */
    terrainBoundarySeed: z.number().int().min(0).optional(),
    /**
     * `terrain` generator only, `terrainMode: "pro"` with
     * `terrainTransitionSize: 0.25`. How the bank between the terrains
     * falls: 0 a straight cliff (the default) to 2 a gentle slope spread
     * over more ground.
     */
    terrainStepSlope: z.number().min(0).max(2).optional(),
    /**
     * `terrain` generator only, `terrainMode: "pro"`. On the two diagonal
     * tiles (upper terrain in opposite corners), true joins the upper
     * corners through the middle into one area; false (the default) runs the
     * lower terrain between them.
     */
    terrainConnectDiagonals: z.boolean().optional(),
    /**
     * `terrain` generator only, standard mode, top-down. Which ragged border
     * `terrainRaggedness` draws, 0 to 99 (the website's Reshuffle): another
     * number gives a different boundary at the same raggedness. API default 0.
     */
    terrainShapeSeed: z.number().int().min(0).max(99).optional(),
    /**
     * `terrain` generator only, standard mode, top-down, with
     * `terrainTransitionSize` above 0. How thick the wall reads on the top
     * rim and down both sides of the front face, 0 to 1. The website starts
     * at 0.1.
     */
    terrainSideWallThickness: z.number().min(0).max(1).optional(),
    /**
     * `terrain` generator only, standard mode, top-down, with
     * `terrainTransitionSize` above 0. Which side of the border the wall sits
     * on: 0 sticks out past the terrain (the API default), 1 is carved into
     * it so the shape stays put. The website starts at 0.5.
     */
    terrainSideWallPlacement: z.number().min(0).max(1).optional(),
    /**
     * `terrain` generator only, standard mode. PixelLab rewrites the terrain
     * descriptions and picks base colors before drawing unless this is
     * false. On by default upstream; set false to have your wording used as
     * written.
     */
    terrainEnhance: z.boolean().optional(),
    /**
     * `terrain` generator only, a standard sidescroller set. How thick the
     * platform body is, 0 thin to 1 thick. Left out, PixelLab fits it to
     * `terrainTransitionSize`.
     */
    terrainPlatformThickness: z.number().min(0).max(1).optional(),
    /**
     * `terrain` generator only, top-down. Whether each terrain can be walked
     * on, stored with the set for PixelLab's maps and engine exports (left
     * out, those guess from the terrain's name). They change no pixel, so
     * they are sent when the set is generated and are not part of its
     * identity: changing one later does not make the set stale.
     */
    terrainLowerWalkable: z.boolean().optional(),
    terrainUpperWalkable: z.boolean().optional(),
    /**
     * `terrain` generator only. Visual height of the step between lower and
     * upper terrain. Without `terrainShapeStyle`, only 0, 0.25, 0.5, or 1 are
     * accepted. Standard switches to the 25-tile cliff layout at 1, where
     * corners take a third "transition" value; Pro reads it as wall height
     * and switches to the 25-tile tall-wall layout above 0.4, so 0.5 is
     * already 25 tiles there. With `terrainShapeStyle`, any value from 0 to 1
     * works, but above 0.5 switches to an extended 32-tile layout this
     * adapter does not model. API default 0.
     */
    terrainTransitionSize: z.number().min(0).max(1).optional(),
    /** `terrain` generator only. Camera angle; the API default is `high
     *  top-down`. */
    terrainView: z.enum(["low top-down", "high top-down"]).optional(),
    /**
     * `terrain` generator only. `top-down` (the default) is a two-terrain
     * map set from `/create-tileset`; `sidescroller` is a platform set from
     * `/create-tileset-sidescroller`, seen from the side: the prompt's 1).
     * is the platform body and 2). the top layer on it (grass, snow, moss),
     * and the set's other terrain is empty air. 16 or 32px tiles,
     * `terrainTransitionSize` 0, 0.25, 0.5, or 1 (the top layer's height),
     * and none of the top-down mode, view, or shape controls.
     */
    terrainOrientation: z.enum(["top-down", "sidescroller"]).optional(),
    /**
     * `isometricTile` generator only. `/create-isometric-tile`'s own tile
     * grid size, distinct from `size` (the generation canvas, 16-64px — the
     * API's own guidance is that sizes above 24px "often produce better
     * quality results"). The API default is 16.
     */
    isometricTileSize: z.union([z.literal(16), z.literal(32)]).optional(),
    /**
     * `isometricTile` generator only. Vertical thickness, i.e. how much
     * height/elevation variation the tile can represent on a map: `"thin
     * tile"` (~15% of canvas height), `"thick tile"` (~25%), or `"block"`
     * (~50%, the API default).
     */
    isometricTileShape: z.enum(["thin tile", "thick tile", "block"]).optional(),
    /**
     * `objectPro` generator only. Rotations captured for a base: 1 (the API
     * still draws and stores a single facing) or the full 8. The API default
     * is 8. Unlike `character`, `objectPro` has no skeleton/template modes
     * and so no `mode`/`template` fields of its own — `/create-object-pro-flash`
     * is the only base-creation path.
     */
    objectDirections: z.union([z.literal(1), z.literal(8)]).optional(),
    /**
     * `pixflux` only. Whether to strip the generated background.
     *
     * Defaults to true, which is right for the sprites this tool was built
     * for; a prop or an icon wants to sit on whatever is behind it. It is
     * wrong for anything that IS a scene: a cover banner, a splash, a
     * backdrop. The API's own default is false; forcing it true unconditionally
     * meant a full-bleed image came back as a small subject floating in a
     * mostly-empty frame, and prose asking for an "opaque background" does not
     * override it.
     */
    noBackground: z.boolean().default(true),
    /**
     * `character` only. `standard` draws from a skeleton template for 1
     * generation; `v3` is the highest quality at 2 to 9 by size; `pro` is a
     * reference-based engine at 20 to 40 by size; `pro-flash` draws a
     * south sprite with PixelLab's newest image model and rotates it with
     * v3, 6 to 17 by size, or the rotations alone (1 at 64px) from a
     * `reference`. States inherit the parent's engine; animations choose
     * their own.
     */
    mode: CharacterModeSchema.optional(),
    /** `character` only. Rotations per base or state. Every engine but `standard` draws 8. */
    directions: z.union([z.literal(4), z.literal(8)]).optional(),
    /** `character` only. Body template: `mannequin` (default), a quadruped (`bear`, `cat`, `dog`, `horse`, `lion`), or `custom` for `pro-flash`. */
    template: z.string().min(1).optional(),
    /**
     * `character` `pro-flash` bases and `imageProFlash` styles, with a
     * style image: which traits the style image lends. Each defaults to true.
     */
    styleTraits: z
      .object({
        palette: z.boolean().optional(),
        outline: z.boolean().optional(),
        detail: z.boolean().optional(),
        shading: z.boolean().optional(),
      })
      .strict()
      .optional(),
    /** `character` only, `standard` humanoid bases. A preset or multipliers; an asset may override it. */
    proportions: CharacterProportionsSchema.optional(),
    /**
     * `character` and `pixflux`. How closely a `standard` character base
     * and a template loop, or a `pixflux` image, follow their text, 1 to 20;
     * PixelLab's default is 8. The v3 and pro character engines do not take
     * it. Part of a `pixflux` asset's identity only when set.
     */
    textGuidanceScale: z.number().min(1).max(20).optional(),
    /**
     * `character` and `pixflux`. Draw `standard` character bases and every
     * loop, or a `pixflux` image, in isometric view. PixelLab calls it weakly
     * guiding on `pixflux`. Part of a `pixflux` asset's identity only when true.
     */
    isometric: z.boolean().optional(),
    /**
     * `pixflux` only, with `noBackground`: how the background is cut away.
     * `simple` is PixelLab's default and faster; `complex` handles fine or
     * busy edges better. Part of the asset's identity only when set.
     */
    backgroundRemoval: z.enum(["simple", "complex"]).optional(),
    /** `character` only, `v3` bases: let PixelLab expand the prompt into a fuller one before drawing. */
    enhancePrompt: z.boolean().optional(),
    /**
     * `character` only, `pro` bases: the asset id of a generated 8-direction
     * character in this style whose look every base drawn from text or a
     * concept follows. An asset may override it; the anchor itself ignores it.
     */
    styleCharacter: z.string().min(1).optional(),
    /** Fixed seed for reproducibility where the endpoint supports it. */
    seed: z.number().int().optional(),
    /**
     * Forced palette, as `#rrggbb` values. Sent as a swatch to `pixflux`
     * and the generators that take one, and as `target_palette.colors` (2 to
     * 256 colours) to every PixelLab call that takes it (`TARGET_PALETTE_GENERATORS`).
     *
     * Unlike prose, this is a hard constraint. The API is handed a swatch
     * image and the output is limited to those colours. Verified: a four-colour
     * Game Boy palette produced output containing exactly those four values.
     * Prose asking for the same thing does not reliably hold, which is why the
     * map-generated monochrome sets came back with a yellow star and a brown
     * chocolate bar.
     */
    palette: z
      .array(HexColorSchema)
      .default([]),
    /**
     * The palette as a file instead of inline colours, relative to the
     * manifest: a Lospec `.hex`, a GIMP `.gpl`, or a Paint.NET `.txt`.
     * `loadManifest` reads it into `palette` before validation, so a file
     * palette hashes the same as the same colours written inline, and editing
     * the file makes the style's assets stale. Not with `palette` on the same
     * style; a child style's own `palette` or `paletteFile` replaces its
     * parent's.
     */
    paletteFile: z.string().min(1).optional(),
    /** `target_palette.name` ("Game Boy", "PICO-8"), which PixelLab uses to help the look. Needs `palette`; generators in `TARGET_PALETTE_GENERATORS` only. */
    paletteName: z.string().min(1).max(100).optional(),
    /** `target_palette.max_colors`: at most this many colours in each image, 2 to 64 (drawn from `palette` when one is set). Generators in `TARGET_PALETTE_GENERATORS` only. */
    maxColors: z.number().int().min(2).max(64).optional(),
    /**
     * Snap every visible pixel of the downloaded art to the nearest `palette`
     * colour, without dithering. The palette is sent to providers that take
     * one, and most honour it most of the time; this makes it a guarantee
     * for every generator, including the ones with no palette parameter.
     * Applied by `fetch` as the file is written and recorded on the lock
     * entry, so a restore reproduces the same bytes. Turning it on or off
     * does not change the spec hash: `plan` reports the entry as recoverable
     * and the next `fetch` or `restore` re-applies it from the art already
     * on disk or in the cache, spending nothing.
     */
    enforcePalette: z.boolean().default(false),
    /** Fail-closed native-grid, palette, and human-approval policy for derived art. */
    quality: QualityProfileSchema.optional(),
    /**
     * Composites this style's assets into declared cells of a sheet, rather
     * than letting `pack` derive a layout. Use it when the atlas coordinates
     * are already load-bearing somewhere else, a tile engine naming tiles by
     * cell or saved data storing cell indices, since `pack`'s id-sorted grid
     * moves every position when an asset is added or renamed.
     *
     * Assets in a mounted style declare their own `cell`; ones that do not are
     * left out of the sheet.
     */
    mount: z
      .object({
        /**
         * Existing sheet to composite into, relative to the manifest. Every
         * pixel outside a declared cell survives byte-for-byte, so a
         * hand-authored sheet can be part generated and part drawn. Omit to
         * start from transparent.
         */
        base: z.string().optional(),
        cellWidth: z.number().int().positive(),
        cellHeight: z.number().int().positive(),
        /** Where the composited sheet is written, relative to the manifest. */
        out: z.string(),
      })
      .strict()
      .optional(),
    /** Tags applied to every object generated in this style, for server-side filtering. */
    tags: z.array(z.string()).default([]),
    /** Adapter-owned settings, keyed by provider id. */
    providerOptions: z.record(z.record(z.unknown())).default({}),
  })
  .strict()

export const StyleSchema = StyleObjectSchema
  /**
   * The API rejects a connectable set combined with style tiles:
   * "Connectable features (roads/tileset/building) cannot be combined with
   * style tiles". Catching it here means `plan` reports it for free rather
   * than a `submit` discovering it after the run has started. The two
   * are individually the best reasons to use this generator, so reaching for
   * both at once is an easy mistake to make.
   */
  .refine((s) => !(s.tileFeature && s.styleImages.length), {
    message:
      "tileFeature and styleImages cannot be combined; a connectable set " +
      "derives its own tile geometry, so remove one or the other",
    path: ["tileFeature"],
  })
  .superRefine((style, ctx) => {
    if (style.backgroundRemoval !== undefined && style.generator !== "pixflux") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `backgroundRemoval is taken by pixflux styles; this one uses "${style.generator}"`,
        path: ["backgroundRemoval"],
      })
    }
    if (style.backgroundRemoval !== undefined && !style.noBackground) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "backgroundRemoval chooses how the background is cut away; this style keeps its background (noBackground is false)",
        path: ["backgroundRemoval"],
      })
    }
    if (style.quality && (style.generator === "tiles" || style.generator === "terrain" || style.generator === "animation" || style.generator === "vfx")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "quality profiles currently support single-image generators only",
        path: ["quality"],
      })
    }
    for (const field of ["paletteName", "maxColors"] as const) {
      if (style[field] !== undefined && !TARGET_PALETTE_GENERATORS.includes(style.generator)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${field} applies to the ${TARGET_PALETTE_GENERATORS.join(", ")} generators only`,
          path: [field],
        })
      }
    }
    if (style.paletteName !== undefined && style.palette.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "paletteName names the palette's colours; set palette too",
        path: ["paletteName"],
      })
    }
    if (style.enforcePalette && style.palette.length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "enforcePalette needs a palette of at least two colours to snap to",
        path: ["enforcePalette"],
      })
    }
    if (style.generator !== "character") {
      for (const field of ["mode", "directions", "template"] as const) {
        if (style[field] !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${field} applies to the character generator only`,
            path: [field],
          })
        }
      }
    } else if (style.mode && style.mode !== "standard" && style.directions === 4) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${style.mode} characters always have 8 directions`,
        path: ["directions"],
      })
    }
  })

/**
 * Hand-authored child style before inheritance is resolved. Defaults must not
 * run here: an omitted value means "inherit", not "reset to the default".
 */
export const InheritedStyleSchema = StyleObjectSchema.partial()
  .extend({
    extends: z.string().min(1),
    /** Children own their destination; sharing a parent's output is never implicit. */
    outDir: z.string(),
    /** A child may override only part of the inherited final-art policy. */
    quality: QualityProfileObjectSchema.partial().optional(),
  })
  .strict()

export const StyleInputSchema = z.union([StyleSchema, InheritedStyleSchema])
export type StyleInput = z.infer<typeof StyleInputSchema>

/**
 * An asset made from existing pixels by one local transform: no provider, no
 * generation cost. The source is another asset of the same style (`from`) or a
 * committed PNG (`file`), never both. The transform's own fields depend on
 * which one it is; a field that belongs to another transform is refused.
 */
export const AssetDeriveSchema = z
  .object({
    /** Another asset in the same style whose output is the input. */
    from: z.string().min(1).optional(),
    /** A committed PNG, relative to the manifest, as the input. */
    file: z.string().min(1).optional(),
    transform: z.enum(["recolor", "palette-snap", "hue-shift", "scale", "key-skin", "despeckle"]),
    /** hue-shift: degrees to turn each pixel's hue by, -180 to 180. */
    degrees: z.number().min(-180).max(180).optional(),
    /**
     * hue-shift: only pixels whose hue lies in this window, `[from, to]` in
     * degrees going clockwise (so `[330, 30]` is the reds), are changed.
     * Everything is, when omitted. Greys and near-blacks have no hue to speak
     * of and are left alone either way.
     */
    hue: z.tuple([z.number().min(0).max(360), z.number().min(0).max(360)]).optional(),
    /** hue-shift: multiply saturation by this, 0 to 4. Default 1. */
    saturation: z.number().min(0).max(4).optional(),
    /** hue-shift: multiply brightness by this, 0 to 4. Default 1. */
    brightness: z.number().min(0).max(4).optional(),
    /** recolor: exact replacements, `#rrggbb` to `#rrggbb`. Unmapped colors and every alpha value stay. */
    map: z.record(HexColorSchema, HexColorSchema).optional(),
    /** palette-snap: the closed palette every visible pixel moves to. */
    palette: z.array(HexColorSchema).min(2).max(256).optional(),
    /** scale: the output size. */
    width: z.number().int().min(1).max(4096).optional(),
    height: z.number().int().min(1).max(4096).optional(),
    /** scale: `nearest` (default) keeps hard edges; `box` averages the covered pixels. */
    mode: z.enum(["nearest", "box"]).optional(),
    /** key-skin: the colours that are skin; every pixel that is not outline when omitted. */
    skin: z.array(HexColorSchema).min(1).max(64).optional(),
    /** key-skin: the stand-in colour. Default cyan. */
    key: HexColorSchema.optional(),
    /**
     * despeckle: committed PNGs, relative to the manifest, whose colours are known good (the character's stills).
     * hue-shift: only pixels in a colour one of these PNGs uses are changed, which
     * is how skin on a layer (the fingers of a grip) is told from the item in it.
     */
    reference: z.array(z.string().min(1)).min(1).max(64).optional(),
    /** key-skin: how far a pixel may sit from a `skin` colour. despeckle: how near a reference colour must be to vouch for a pixel. */
    tolerance: z.number().min(0).max(442).optional(),
  })
  .strict()
  .superRefine((derive, context) => {
    const issue = (message: string, path: string) =>
      context.addIssue({ code: z.ZodIssueCode.custom, message, path: [path] })
    if (Boolean(derive.from) === Boolean(derive.file)) {
      issue("name exactly one source: `from` (an asset in this style) or `file` (a committed PNG)", derive.from ? "file" : "from")
    }
    const own = {
      recolor: ["map"],
      "palette-snap": ["palette"],
      "hue-shift": ["degrees", "hue", "saturation", "brightness", "reference"],
      scale: ["width", "height", "mode"],
      "key-skin": ["skin", "key", "tolerance"],
      despeckle: ["reference", "tolerance"],
    }[derive.transform]
    for (const field of ["map", "palette", "degrees", "hue", "saturation", "brightness", "width", "height", "mode", "skin", "key", "reference", "tolerance"] as const) {
      if (derive[field] !== undefined && !own.includes(field)) {
        issue(`${field} does not apply to ${derive.transform}`, field)
      }
    }
    if (derive.transform === "recolor" && !Object.keys(derive.map ?? {}).length) issue("recolor needs a non-empty map", "map")
    if (derive.transform === "palette-snap" && !derive.palette) issue("palette-snap needs a palette", "palette")
    if (derive.transform === "hue-shift" && derive.degrees === undefined && derive.saturation === undefined && derive.brightness === undefined) {
      issue("hue-shift needs degrees, saturation or brightness", "degrees")
    }
    if (derive.transform === "scale" && (!derive.width || !derive.height)) issue("scale needs width and height", "width")
    if (derive.transform === "despeckle" && !derive.reference) issue("despeckle needs reference stills to judge colours against", "reference")
  })
export type AssetDerive = z.infer<typeof AssetDeriveSchema>

/**
 * An asset a script or tool outside pixelkiln produces. pixelkiln never runs
 * the builder: it records the command, hashes the file (and any inputs), and
 * reports the asset as changed when either moves. Record the built file with
 * `adopt --local`.
 */
export const AssetExternalSchema = z
  .object({
    /** The command that rebuilds the file. Documentation and identity; never executed. */
    builder: z.string().min(1),
    /** Files the builder reads, relative to the manifest. Their hashes are part of the asset's identity. */
    inputs: z.array(z.string().min(1)).optional(),
  })
  .strict()
export type AssetExternal = z.infer<typeof AssetExternalSchema>

export const AssetSchema = z
  .object({
    /** The subject. Style wrapping comes from the style's prefix/suffix. Only a `mirror` may leave it out. */
    prompt: z.string().optional(),
    /** Subdirectory under the style's outDir. Optional. */
    category: z.string().optional(),
    /** Overrides the style default. `map`, `pixflux`, and `imagePro` only. */
    width: z.number().int().min(16).max(8192).optional(),
    height: z.number().int().min(16).max(8192).optional(),
    /** Overrides the style default. `1dir` generator only. */
    size: z.number().int().min(32).max(256).optional(),
    /** Explicit output path relative to outDir. Media-aware providers may replace its extension. */
    file: z.string().optional(),
    /**
     * Grid cell this asset owns in a mounted style, as [column, row].
     *
     * Declared rather than derived, which is the point of `mount`: the
     * coordinate is a contract with whatever already reads the sheet, so it
     * must not move when the asset set changes. Assets without one are left
     * out of the mounted sheet.
     */
    cell: z.tuple([z.number().int().min(0), z.number().int().min(0)]).optional(),
    /**
     * Path, relative to the manifest, of the art that goes on a mounted
     * sheet, when that is not the raw generated output.
     *
     * `mount` otherwise takes its pixels from the lockfile, which records
     * what the API returned. That is the wrong file whenever the art needs a
     * step pixelkiln does not perform: a palette reduction onto a sheet's
     * closed palette, a hand touch-up, an alignment shift. Without somewhere
     * to say so, the choice is to mount the unprocessed art or to abandon
     * `mount` and composite by hand, and the hand-composited sheet is
     * exactly the unreproducible artifact `mount` exists to replace.
     *
     * An asset with a `source` needs no lockfile entry at all, so art
     * generated outside pixelkiln can still be placed by cell alongside art
     * that wasn't. `prompt` still records what was asked for.
     */
    source: z.string().optional(),
    /**
     * Per-style replacement for `source`, keyed by style id.
     *
     * A hand edit belongs to one generation: the same asset generated in two
     * styles is two different pictures, so the touch-up of one must not be
     * placed for the other. `pixelkiln edit` writes here when an asset is in
     * more than one style, and to `source` when it is in exactly one.
     */
    sourceByStyle: z.record(z.string().min(1)).default({}),
    /** Controlled generation derived from another asset in the same style. */
    revision: RevisionSchema.optional(),
    /**
     * The provider's own id for art that already exists on the account, so
     * `adopt` can map it without matching bytes: an object id (an
     * `objectPro` base and state included, since they share PixelLab's
     * `/objects` identity space), a character id, or `<id>#<animation group
     * id>` for a character or `objectPro` animation. Not part of the spec's
     * identity.
     */
    remoteId: z.string().min(1).optional(),
    /**
     * `character` or `objectPro` styles: this asset is a pose or edit of
     * another asset in the same family. `objectPro` ignores
     * `paletteFromReference`/`canvas` — the API has no equivalent, and
     * always inherits the parent's exact canvas.
     */
    state: CharacterStateSchema.optional(),
    /**
     * `character` or `objectPro` styles: this asset is a loop of another
     * asset in the same family, in one direction. `objectPro` has no
     * skeleton/template concept, so `template`/`subject`/`outline`/
     * `shading`/`detail` are rejected on an `objectPro` animation rather
     * than silently ignored — describe the motion in the asset's own
     * `prompt` instead.
     */
    animation: CharacterAnimationSchema.optional(),
    /**
     * `1dir` styles only: this asset rides along on another `1dir` asset's
     * batch submission instead of generating on its own. See
     * `AssetBatchSchema`.
     */
    batch: AssetBatchSchema.optional(),
    /** `uiAsset` styles: precise shape regions the panel is composited from. Combine with `elements`; omit both for a default full-canvas panel. */
    pieces: z.array(UiPieceSchema).min(1).optional(),
    /** `uiAsset` styles: named, auto-positioned UI element scaffolds. Combine with `pieces`; omit both for a default full-canvas panel. */
    elements: z.array(UiElementSchema).min(1).optional(),
    /** `character` styles: this asset is a bust portrait of another character asset's south sprite. */
    portrait: CharacterPortraitSchema.optional(),
    /** `character` styles: this asset re-clothes an existing loop's frames with a reference outfit. */
    outfit: CharacterOutfitSchema.optional(),
    /** `character` styles: this asset's prompt, drawn as a clothing layer over existing frames. See CharacterLayerSchema. */
    layer: CharacterLayerSchema.optional(),
    /** `character` styles, PixelLab: a swappable equipment item, or one put on a loop. See CharacterEquipmentSchema. */
    equipment: CharacterEquipmentSchema.optional(),
    /** `map` styles only: draw this object in the style of a scene image. See `MapSceneSchema`. */
    scene: MapSceneSchema.optional(),
    /** `vfx` styles only: the effect to render. See `AssetVfxSchema`. */
    vfx: AssetVfxSchema.optional(),
    /** `terrain` styles only: share a terrain with another set. See `TerrainConnectSchema`. */
    connect: TerrainConnectSchema.optional(),
    /** `character` styles, `standard` humanoid bases: this character's proportions, over the style's. */
    proportions: CharacterProportionsSchema.optional(),
    /**
     * `character` or `objectPro` styles, bases only: the subject's own
     * sprite, which PixelLab rotates into the other directions instead of
     * drawing from the prompt. A manifest-relative PNG or JPEG of the
     * south-facing sprite, or an object keyed by direction (`{ "south":
     * ..., "east": ... }`); quadrupeds in `standard` character mode need
     * south and east, and only `standard` takes more than south. `objectPro`
     * only ever reads the south image, since `/create-object-pro-flash`
     * rotates from one frame. `standard` wants each image at the style's
     * size; v3 accepts up to 256px, pro up to 168px. The prompt
     * still guides the result.
     */
    reference: z.union([z.string().min(1), z.record(CharacterDirectionSchema, z.string().min(1))]).optional(),
    /**
     * `character` styles, `pro` bases only: a manifest-relative concept
     * image (a painting, a photo, a sketch; up to 1024px) that seeds the
     * design instead of the prompt alone. A style image or `styleCharacter`
     * may still anchor the look.
     */
    concept: z.string().min(1).optional(),
    /** `character` styles, `pro` bases: this base's style anchor, over the style's. */
    styleCharacter: z.string().min(1).optional(),
    /**
     * Another asset of the same style flipped left to right, made locally
     * from that asset's downloaded files at no generation cost.
     *
     * The saving is in character loops, where each direction is its own
     * generation: a walk facing west mirrored is the walk facing east, and a
     * diagonal mirrors to the other diagonal. South and north mirror onto
     * themselves and are refused. A single image or a frame set from any
     * generator can be mirrored too; a tile set cannot, since its edges
     * carry meaning. Mirroring swaps handedness, so an asymmetric character
     * (a sword hand, a parted fringe) comes out the other way round.
     */
    mirror: z.string().min(1).optional(),
    /**
     * `pixflux`, `map` and `isometricTile` styles: a PNG to start the drawing
     * from, relative to the manifest. PixelLab reworks it toward the prompt
     * instead of starting from nothing.
     */
    initImage: z.string().min(1).optional(),
    /**
     * `pixflux` styles: the way the subject faces. PixelLab calls it weakly
     * guiding, so treat it as a nudge. Part of the asset's identity only
     * when set.
     */
    direction: CharacterDirectionSchema.optional(),
    /**
     * With `initImage`: how strongly the starting image holds, 1 to 999.
     * PixelLab's default is 300.
     */
    initImageStrength: z.number().int().min(1).max(999).optional(),
    /**
     * `terrain` styles only: a PNG per terrain for PixelLab to take that
     * terrain's look from, paths relative to the manifest. Top-down sets
     * take `lower`, `upper` and `transition`. A sidescroller set takes
     * `lower` (the platform body, pro mode) or `transition` (the surface
     * layer, standard mode), each a square PNG of the tile size.
     */
    terrainReferences: z
      .object({
        lower: z.string().min(1).optional(),
        upper: z.string().min(1).optional(),
        transition: z.string().min(1).optional(),
      })
      .strict()
      .optional(),
    /** Made from existing pixels by a local transform; see AssetDeriveSchema. Free; the provider is never called. */
    derive: AssetDeriveSchema.optional(),
    /** Built by a tool outside pixelkiln; see AssetExternalSchema. Never generated. */
    external: AssetExternalSchema.optional(),
    /**
     * Generated output role to place in `cell` when this asset expands to
     * several files. Omit for ordinary single-output assets. A structural set
     * is otherwise ambiguous and `mount` refuses to guess by taking index zero.
     */
    outputRole: z.string().min(1).optional(),
    tags: z.array(z.string()).default([]),
    /** Restrict this asset to specific styles. Empty means all styles. */
    styles: z.array(z.string()).default([]),
    /**
     * Per-style replacement for `prompt`, keyed by style id.
     *
     * A style can need different wording rather than different styling. A
     * monochrome style is the clear case: prompts that name colours
     * ("green purple gold", "colorful rainbow") override the palette
     * instruction and survive into the output, while the same prompt is
     * exactly right for a colour style. Editing the shared prompt to suit one
     * style would invalidate every other style's already-generated art.
     */
    promptByStyle: z.record(z.string()).default({}),
    /**
     * Named per-asset values consumed by the active provider's declared
     * bindings. Values are JSON scalars, or a frame-set sequence of scalars;
     * adapters may interpret a string as a manifest-relative uploaded file.
     */
    providerInputs: z
      .record(z.union([
        z.string(),
        z.number().finite(),
        z.boolean(),
        z.array(z.union([z.string(), z.number().finite(), z.boolean()])).min(2).max(64),
      ]))
      .default({}),
  })
  .strict()
  .superRefine((asset, context) => {
    if ((asset.source || Object.keys(asset.sourceByStyle).length) && asset.revision) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "source and revision are mutually exclusive",
        path: ["revision"],
      })
    }
    const shapes = [asset.revision && "revision", asset.state && "state", asset.animation && "animation", asset.mirror && "mirror", asset.derive && "derive", asset.external && "external", asset.batch && "batch", asset.portrait && "portrait", asset.outfit && "outfit", asset.layer && "layer", asset.equipment && "equipment", asset.scene && "scene", asset.vfx && "vfx", asset.connect && "connect"].filter(Boolean)
    if (shapes.length > 1) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${shapes.join(" and ")} are mutually exclusive`,
        path: [shapes[1] as string],
      })
    }
    if (asset.initImageStrength !== undefined && !asset.initImage) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "initImageStrength sets how strongly initImage holds; add an initImage or drop it",
        path: ["initImageStrength"],
      })
    }
    for (const shape of ["derive", "external"] as const) {
      if (asset[shape] && (asset.source || Object.keys(asset.sourceByStyle).length)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: shape === "derive"
            ? "a derived asset is made from its derive source; it cannot also declare a source"
            : "an external asset is built outside pixelkiln; it cannot also declare a source",
          path: [shape],
        })
      }
    }
    if (asset.mirror && (asset.source || Object.keys(asset.sourceByStyle).length)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "a mirror is made from another asset's files; it cannot also declare a source",
        path: ["mirror"],
      })
    }
    // A template loop is described by its template; v3 and pro loops still
    // need the motion in words, which the provider checks.
    if (asset.prompt === undefined && !asset.mirror && !asset.derive && !asset.external && !asset.portrait && !asset.outfit && !asset.layer?.attach && !asset.animation?.template && !asset.vfx && !asset.equipment && !asset.state?.paperdoll) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Required",
        path: ["prompt"],
      })
    }
    if ((asset.derive || asset.external) && (asset.reference || asset.concept)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "a derived or external asset is not drawn by a provider, so it takes no reference or concept image",
        path: [asset.reference ? "reference" : "concept"],
      })
    }
    if (asset.reference && (asset.state || asset.animation || asset.mirror || asset.portrait || asset.outfit || asset.equipment)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "a reference sprite belongs on a base; a state, animation, mirror, portrait, or outfit takes its look from its parent",
        path: ["reference"],
      })
    }
    if (asset.concept && (asset.state || asset.animation || asset.mirror || asset.portrait || asset.outfit || asset.equipment)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "a concept image belongs on a base; a state, animation, mirror, portrait, or outfit takes its look from its parent",
        path: ["concept"],
      })
    }
    if (asset.layer && (asset.reference || asset.concept)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "a layer is drawn over the frames it dresses; it takes no reference or concept image",
        path: [asset.reference ? "reference" : "concept"],
      })
    }
    if (asset.concept && asset.reference) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "concept and reference are mutually exclusive: a concept seeds a new design, a reference is the sprite to rotate",
        path: ["concept"],
      })
    }
    if (typeof asset.reference === "object" && !Object.keys(asset.reference).length) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "a reference needs at least a south image", path: ["reference"] })
    }
  })

/** How many replaced generations a lock entry keeps, unless the environment or manifest says otherwise. */
export const DEFAULT_HISTORY_LIMIT = 5
const HistoryLimitSchema = z.number().int().min(0).max(100)

/**
 * One layer of a parallax set, far to near. Its picture is a generated asset
 * from the lockfile, a picture on disk, or flat sky bands drawn at export.
 * `speed` is the fraction of the camera's movement the layer moves, the
 * convention of Tiled, Godot and Phaser; LDtk's factor is written as 1 - speed.
 */
/** One sprite of a silhouette run: a generated asset or a picture on disk. */
export const ParallaxRunSpriteSchema = z
  .object({
    asset: z.string().min(1).optional(),
    /** The style the asset was generated under, when it was generated under more than one. */
    style: z.string().min(1).optional(),
    file: z.string().min(1).optional(),
  })
  .strict()
  .superRefine((sprite, ctx) => {
    if ((sprite.asset === undefined) === (sprite.file === undefined)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "a run sprite needs exactly one of asset or file" })
    }
    if (sprite.style !== undefined && sprite.asset === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["style"], message: "style only applies to an asset sprite" })
    }
  })

const RUN_ONLY = ["seed", "step", "gap", "jitter", "width"] as const

/** Mixes a layer's colours toward one colour, then snaps them to the set's palette. */
export const ParallaxTintSchema = z
  .object({
    color: HexColorSchema,
    /** 0 leaves the picture as it is; 1 makes every pixel the colour, snapped. */
    amount: z.number().min(0).max(1),
  })
  .strict()

/** How a whole picture is made to join smoothly when it repeats sideways. */
export const PARALLAX_LOOPS = ["cut", "crossfade", "mirror"] as const
export type ParallaxLoop = (typeof PARALLAX_LOOPS)[number]

export const ParallaxLayerSchema = z
  .object({
    /** Names the layer in exports; defaults to the asset id, the file name, or "sky". */
    name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/, "letters, digits, - and _, starting with a letter").optional(),
    /** A manifest asset, read from the lockfile once generated. */
    asset: z.string().min(1).optional(),
    /** The style the asset was generated under, when it was generated under more than one. */
    style: z.string().min(1).optional(),
    /** A picture on disk, relative to the manifest: a layer finished by hand or by script. */
    file: z.string().min(1).optional(),
    /** Flat colour bands, top to bottom, with a dithered step between neighbours. */
    sky: z.array(HexColorSchema).min(1).max(64).optional(),
    /**
     * Isolated silhouettes laid left to right in an overlapping run, each
     * flipped at random and never the same one twice in a row, so a long
     * level never shows the same stretch twice.
     */
    run: z.array(ParallaxRunSpriteSchema).min(1).max(32).optional(),
    /** Seeds a run's layout; the same seed lays the same run. Defaults to one taken from the layer's name. */
    seed: z.number().int().min(0).max(2 ** 32 - 1).optional(),
    /** How far across one sprite the next starts, as a fraction of its width; 0.72 by default. */
    step: z.number().min(0.1).max(2).optional(),
    /** Up to this many more pixels between sprites, at random; 16 by default. */
    gap: z.number().int().min(0).max(4096).optional(),
    /** Moves each sprite's foot up or down by up to this many pixels; 0 by default. */
    jitter: z.number().int().min(0).max(256).optional(),
    /** The run's length in pixels; by default as much as the camera sees of the layer. */
    width: z.number().int().min(1).max(100_000).optional(),
    speed: z.number().min(0).max(4),
    /** Vertical speed; 1, moving with the level, when the set does not climb. */
    speedY: z.number().min(0).max(4).optional(),
    /** Left edge on the set's canvas, whose origin is the view's top-left at the start. */
    x: z.number().int().min(-100_000).max(100_000).optional(),
    /** The canvas row the layer's bottom edge sits on; the view's height when absent. */
    bottom: z.number().int().min(-100_000).max(100_000).optional(),
    /**
     * Repeat the bottom row downward: true to the foot of the view, or this
     * many rows. A far range extended this way gives nearer
     * layers' feet distant land to dissolve into instead of floating.
     */
    extend: z.union([z.boolean(), z.number().int().min(1).max(4096)]).optional(),
    /** Repeat sideways (the default) so the layer loops. */
    repeat: z.boolean().optional(),
    /** Repeat vertically, for an endless climb. */
    repeatY: z.boolean().optional(),
    /**
     * Trim the picture to its opaque box, then thin out this fraction of it
     * from the bottom with a 4x4 ordered dither, so its foot dissolves into
     * what is behind it. A layer that repeats sideways keeps its width. In a
     * run, each sprite is trimmed and thinned before it is laid.
     */
    foot: z.number().gt(0).max(1).optional(),
    /** Pull the picture (each sprite of a run) toward a colour and snap it to the set's palette. Applied after `foot`. */
    tint: ParallaxTintSchema.optional(),
    /**
     * Make a picture that repeats sideways join smoothly, before `foot` and
     * `tint`: `cut` crops it to the two columns that best continue into each
     * other, `crossfade` blends its last eighth into its first and snaps the
     * blend to the picture's colours, `mirror` adds a flipped copy beside it.
     */
    loop: z.enum(PARALLAX_LOOPS).optional(),
  })
  .strict()
  .superRefine((layer, ctx) => {
    const sources = [layer.asset, layer.file, layer.sky, layer.run].filter((value) => value !== undefined).length
    if (sources !== 1) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "a layer needs exactly one of asset, file, sky, or run" })
    }
    if (layer.run === undefined) {
      for (const key of RUN_ONLY) {
        if (layer[key] !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} only applies to a run layer` })
      }
    }
    if (layer.style !== undefined && layer.asset === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["style"], message: "style only applies to an asset layer" })
    }
    if (layer.sky !== undefined) {
      for (const key of ["foot", "tint"] as const) {
        if (layer[key] !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} does not apply to a sky layer` })
      }
    }
    if (layer.loop !== undefined) {
      const why = layer.sky !== undefined ? "a sky layer is drawn to the view's width" : layer.run !== undefined ? "a run is laid as a loop already" : layer.repeat === false ? "the layer does not repeat" : undefined
      if (why) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["loop"], message: `loop does not apply: ${why}` })
    }
    if (layer.foot !== undefined && layer.extend !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["extend"], message: "extend repeats the bottom row, which foot thins out; use one or the other" })
    }
  })

/**
 * A time of day: the set's palette swapped for this one by luminance rank,
 * each palette sorted dark to light and a colour a given share of the way up
 * the first becoming the colour the same share up this one.
 */
export const ParallaxTimeSchema = z
  .object({
    /** A style id, for that style's palette, or a list of colours. */
    palette: z.union([z.string().min(1), z.array(HexColorSchema).min(2).max(256)]),
    /** Map only onto colours whose blue is at least their red, which leaves out a night palette's lamps and moon. */
    cool: z.boolean().optional(),
  })
  .strict()

/** A time's name keys a shader row and a file name, so it keeps to letters, digits, - and _. */
export const ParallaxTimeIdSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/, "a time is letters, digits, - and _, starting with a letter")

/** A parallax background: layers far to near over one view, and how far the camera travels. */
export const ParallaxSetSchema = z
  .object({
    /** The game's view in pixels, [width, height]. */
    view: z.tuple([z.number().int().min(8).max(4096), z.number().int().min(8).max(4096)]),
    /** How far the camera moves sideways across the level, in pixels. */
    travel: z.number().int().min(0).max(100_000).optional(),
    /** How far the camera climbs, in pixels. */
    climb: z.number().int().min(0).max(100_000).optional(),
    /**
     * What a layer's `tint` snaps to: a style id, for that style's palette, or
     * a list of colours. Without one, a tint snaps to the colours already in
     * the picture, so it adds none.
     */
    palette: z.union([z.string().min(1), z.array(HexColorSchema).min(2).max(256)]).optional(),
    /**
     * Other times of day for the same set, by name: each swaps the set's
     * `palette` for another by luminance rank. Godot exports carry them in
     * one shader; Tiled and LDtk get a map per time.
     */
    times: z.record(ParallaxTimeIdSchema, ParallaxTimeSchema).optional(),
    layers: z.array(ParallaxLayerSchema).min(1).max(32),
  })
  .strict()
  .superRefine((set, ctx) => {
    if (set.times && Object.keys(set.times).length && set.palette === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["times"], message: "times swap the set's palette, so the set needs a palette" })
    }
    if (set.times && Object.keys(set.times).length > 15) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["times"], message: "at most 15 times" })
    }
  })

/** A set id names output folders and a Godot node, so it keeps to letters, digits, - and _. */
export const ParallaxSetIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, "a set id is letters, digits, - and _, starting with a letter or digit")

export type ParallaxLayer = z.infer<typeof ParallaxLayerSchema>
export type ParallaxRunSprite = z.infer<typeof ParallaxRunSpriteSchema>
export type ParallaxTint = z.infer<typeof ParallaxTintSchema>
export type ParallaxSet = z.infer<typeof ParallaxSetSchema>
export type ParallaxTime = z.infer<typeof ParallaxTimeSchema>

export const ManifestSchema = z
  .object({
    $schema: z.string().optional(),
    name: z.string(),
    /** Generation backend. Existing manifests remain PixelLab by default. */
    provider: z.string().min(1).default("pixellab"),
    /** Replaced generations kept per asset for this project; overrides PIXELKILN_HISTORY. 0 keeps none. */
    history: HistoryLimitSchema.optional(),
    styles: z.record(StyleSchema),
    assets: z.record(AssetSchema),
    /** Parallax backgrounds built from the assets, by set id. */
    parallax: z.record(ParallaxSetIdSchema, ParallaxSetSchema).optional(),
  })
  .strict()

/** Manifest contract accepted from disk before style inheritance is resolved. */
export const ManifestInputSchema = z
  .object({
    $schema: z.string().optional(),
    name: z.string(),
    provider: z.string().min(1).default("pixellab"),
    history: HistoryLimitSchema.optional(),
    styles: z.record(StyleInputSchema),
    assets: z.record(AssetSchema),
    parallax: z.record(ParallaxSetIdSchema, ParallaxSetSchema).optional(),
  })
  .strict()

export type Manifest = z.infer<typeof ManifestSchema>
export type Style = z.infer<typeof StyleSchema>
export type Asset = z.infer<typeof AssetSchema>

/**
 * One line of the lockfile: the mapping from a spec to the provider work that
 * satisfies it and the file on disk that came from it. This is the record that
 * did not exist before. Without it, generated objects and downloaded files are
 * two unrelated piles.
 */
const LockOutputSchema = z.object({
  path: z.string(),
  sha256: z.string(),
  role: z.string().optional(),
  mediaType: MediaTypeSchema.optional(),
  /**
   * Hash of the provider's bytes before post-processing changed them, when
   * it did. The content cache keeps both, so the post-processing can be
   * undone or redone without contacting the provider.
   */
  raw: z.string().optional(),
})

/**
 * What `fetch` did to the provider's bytes before writing them. Recorded on
 * the entry so `plan` can tell when the manifest asks for something else
 * and `restore` can reproduce the recorded hash from the raw bytes.
 */
export const PostprocessSchema = z.object({
  /**
   * Ghost pixels were removed from each frame, judged against the rotations
   * of this asset in the same style. Which bytes those rotations held is not
   * recorded here: a regenerated parent already makes its loops stale.
   */
  despeckle: z.object({ of: z.string().min(1) }).optional(),
  /** A layer's frames were moved by this many pixels, with per-source-asset pairs over the default. */
  offset: z
    .object({
      x: z.number().int(),
      y: z.number().int(),
      per: z.record(z.string(), z.object({ x: z.number().int(), y: z.number().int() })).optional(),
    })
    .optional(),
  palette: z
    .object({
      /** Canonical lowercase `#rrggbb` values, in manifest order. */
      colors: z.array(z.string()).min(2).max(256),
      dither: z.literal("none"),
      distance: z.literal("redmean"),
    })
    .optional(),
})
export type Postprocess = z.infer<typeof PostprocessSchema>

/**
 * Where art brought in with `adopt --local` came from, beyond `imported`: the
 * tool that made it, the prompt and seed it was rolled with, the steps applied
 * afterwards (free text; pixelkiln does not run them), and the hash of the
 * unprocessed original. A separate object so `imported`, which older versions
 * read strictly, never gains keys; unknown keys here are ignored on read.
 */
export const LockOriginSchema = z.object({
  tool: z.string().min(1).optional(),
  prompt: z.string().optional(),
  seed: z.number().int().optional(),
  steps: z.array(z.string().min(1)).optional(),
  raw: z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }).optional(),
})
export type LockOrigin = z.infer<typeof LockOriginSchema>

/** What `imported` records; see LockEntrySchema.imported. */
const LockImportedSchema = z
  .object({
    source: z.string().min(1),
    note: z.string().optional(),
    importedAt: z.string(),
  })
  .strict()

const LockSourceSchema = z.object({
  url: z.string(),
  role: z.string().optional(),
  mediaType: MediaTypeSchema.optional(),
})

/** A connected terrain set's other sets, per side, as they were when it was submitted. */
const LockTerrainConnectSchema = z.record(
  TerrainSideSchema,
  z.object({ sourceAssetId: z.string().min(1), sourceObjectId: z.string().min(1) }).strict(),
)

/**
 * A sentence loop that shares another direction's motion: the loop that
 * leads, and the animation group of that loop's generation this one was drawn
 * into (null when the leader had none recorded, so this was drawn on its own).
 */
const LockMotionShareSchema = z
  .object({ sourceAssetId: z.string().min(1), animationGroupId: z.string().min(1).nullable() })
  .strict()

/**
 * The settings a terrain set was drawn with that `specHash` leaves out: the
 * older mode, shape, and camera knobs, and each terrain's description as
 * sent (the prompt wrapped in the style's prefix and suffix). Hashing them
 * would have made every terrain entry stale at once, so they are recorded
 * per entry at submit and compared by the plan instead. A key is present
 * only when the setting was written; an omitted one is the API's default.
 */
export const LockTerrainSettingsSchema = z.object({
  terrainMode: z.string().optional(),
  terrainShapeStyle: z.string().optional(),
  terrainSpreadX: z.number().optional(),
  terrainSlopeSize: z.number().optional(),
  terrainRaggedness: z.number().optional(),
  terrainTransitionSize: z.number().optional(),
  terrainView: z.string().optional(),
  terrainLowerDescription: z.string().optional(),
  terrainUpperDescription: z.string().optional(),
  terrainTransitionDescription: z.string().optional(),
})
export type LockTerrainSettings = z.infer<typeof LockTerrainSettingsSchema>

/**
 * A generation this entry replaced, kept so it can be brought back. It is the
 * retired entry's identity (object, sources, output hashes, prompt, cost)
 * without the live-state fields; `pixelkiln restore --generation` swaps it
 * back in. How many are kept is `PIXELKILN_HISTORY` or the manifest's
 * `history`, newest first.
 */
export const LockHistoryEntrySchema = z.object({
  specHash: z.string(),
  generator: GeneratorSchema,
  tileFeature: z.string().nullable().default(null),
  prompt: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  jobId: z.string().nullable().default(null),
  objectId: z.string().nullable().default(null),
  candidateIndex: z.number().int().nullable().default(null),
  sourceUrl: z.string().nullable().default(null),
  sourceUrls: z.array(LockSourceSchema).default([]),
  outputs: z.array(LockOutputSchema).default([]),
  providerMetadata: z.record(z.record(z.unknown())).default({}),
  submittedAt: z.string().nullable().default(null),
  downloadedAt: z.string().nullable().default(null),
  cost: z.number().finite().nonnegative().default(0),
  costUnit: z.string().min(1).default("generations"),
  /** What the provider actually billed, read from the completed job; null when never read. */
  billed: z.object({ amount: z.number(), unit: z.string() }).nullable().default(null),
  provider: z.string().default("pixellab"),
  postprocess: PostprocessSchema.optional(),
  /** A connected terrain set's other sets; see LockEntrySchema.terrainConnect. */
  terrainConnect: LockTerrainConnectSchema.optional(),
  /** A sentence loop that shares another direction's motion; see LockEntrySchema.motionShare. */
  motionShare: LockMotionShareSchema.optional(),
  /** A terrain set's settings outside specHash; see LockEntrySchema.terrainSettings. */
  terrainSettings: LockTerrainSettingsSchema.optional(),
  /** Imported art keeps its provenance when it is replaced and when it comes back. */
  imported: LockImportedSchema.optional(),
  origin: LockOriginSchema.optional(),
  /** When the replacement was submitted. */
  retiredAt: z.string(),
})

export const LockEntrySchema = z.object({
  styleId: z.string(),
  assetId: z.string(),
  /** sha256 of the resolved spec. Changing a prompt/size/style invalidates it. */
  specHash: z.string(),
  generator: GeneratorSchema,
  /** Connectable tiles must remain multi-output even when polling is resumed later. */
  tileFeature: z.string().nullable().default(null),
  /** The resolved prompt actually sent, kept for auditing and for adopt matching. */
  prompt: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  /** Explicit parent/input lineage for a revision generation. */
  revision: z
    .object({
      mode: RevisionModeSchema,
      sourceAssetId: z.string().min(1),
      sourceStyleId: z.string().min(1).optional(),
      sourceSha256: z.string().regex(/^[0-9a-f]{64}$/),
      maskSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
      strength: z.number().min(0).max(1).optional(),
      numColors: z.number().int().min(2).max(256).optional(),
      paletteImageSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
      dithering: RevisionDitheringSchema.optional(),
      ditheringStrength: z.number().min(0).max(10).optional(),
      // 4-40 for animate/animate-pixminimax; animate-skeleton takes 3-15, and
      // 1-15 with a custom rig, hence min(1) here.
      frames: z.number().int().min(1).max(40).optional(),
      fps: z.number().int().min(1).max(60).optional(),
      lastFrameSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
      direction: CharacterDirectionSchema.optional(),
      enhancePrompt: z.boolean().optional(),
      keypointsSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
      skeletonTemplate: z.string().min(1).optional(),
      description: z.string().min(1).optional(),
      removalTask: z.enum(["simple", "complex"]).optional(),
      convention: NormalMapConventionSchema.optional(),
      driftThreshold: z.number().min(0).optional(),
      subjectDescription: z.string().min(1).max(300).optional(),
      initialPose: z.string().min(1).max(300).optional(),
      engine: z.enum(["pro-flash"]).optional(),
    })
    .strict()
    .nullable()
    .default(null),
  /** For a mirror: the asset it flips and a hash over that asset's output hashes when this was made. */
  mirror: z
    .object({
      sourceAssetId: z.string().min(1),
      sourceSha256: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict()
    .nullable()
    .default(null),
  /** For a `1dir` batch member: which leader and slot it rode along on. */
  batch: z
    .object({
      role: z.enum(["leader", "member"]),
      leaderAssetId: z.string().min(1).optional(),
      index: z.number().int().min(1).optional(),
    })
    .strict()
    .nullable()
    .default(null),
  /**
   * For an outfit: the loop it re-clothed, a hash over that loop's output
   * hashes when this was made, and the reference image's own hash. Tracked
   * the way `mirror` is, not through `specHash`: manifest resolution has no
   * lock to hash the parent's actual current frame bytes against.
   */
  outfit: z
    .object({
      sourceAssetId: z.string().min(1),
      sourceSha256: z.string().regex(/^[0-9a-f]{64}$/),
      referenceSha256: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict()
    .nullable()
    .default(null),
  /**
   * For a layer: each asset it dressed and a hash over that asset's output
   * hashes when this was made. Tracked the way `outfit` is: the sources'
   * current frame bytes are only in the lockfile.
   */
  layer: z
    .object({
      sources: z.array(z.object({ assetId: z.string().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict()).min(1),
      /** The anchor layer and a hash over its output hashes when this was made; absent on a layer without one. */
      anchor: z.object({ assetId: z.string().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict().optional(),
    })
    .strict()
    .optional(),
  /**
   * For a connected terrain set: per side of this set, the set it shares
   * that terrain with and that set's provider id when this was submitted.
   * Tracked the way `outfit` is, not through `specHash`: the other set's
   * id lives in the lockfile, which manifest resolution does not read.
   * Absent (not null) otherwise, so other entries do not grow the key.
   */
  terrainConnect: LockTerrainConnectSchema.optional(),
  /**
   * For a sentence loop of a later direction: the loop whose motion it
   * shares and the animation group of that loop's generation this was
   * drawn into when submitted. Tracked the way `terrainConnect` is, not
   * through `specHash`: the group lives in the lockfile. A regenerated leader
   * has a new group, so the plan marks this stale. `animationGroupId` is
   * null when the leader had no group recorded and this was drawn on its own.
   * Absent otherwise.
   */
  motionShare: LockMotionShareSchema.optional(),
  /**
   * For a terrain set: the settings it was submitted with that `specHash`
   * leaves out (see LockTerrainSettingsSchema). The plan marks the entry
   * stale when the manifest's differ. Absent on entries submitted before
   * it was recorded, which are taken as current, and on every other
   * generator's entries.
   */
  terrainSettings: LockTerrainSettingsSchema.optional(),

  /**
   * Output hashes owned by the previous generation while its replacement is
   * pending. They authorize replacing only unchanged PixelKiln-owned files.
   */
  supersededOutputs: z
    .array(
      z.object({
        path: z.string(),
        sha256: z.string(),
        role: z.string().optional(),
        mediaType: MediaTypeSchema.optional(),
      }),
    )
    .optional(),

  /** Set at submit time, before the request is awaited, so a crash is recoverable. */
  jobId: z.string().nullable().default(null),
  /** False only when a provider checkpoint says more requests remain. */
  submissionComplete: z.boolean().optional(),
  /** For `1dir`: the multi-candidate parent object awaiting selection. */
  reviewObjectId: z.string().nullable().default(null),
  /** The chosen candidate's own object id, once selected. */
  objectId: z.string().nullable().default(null),
  candidateIndex: z.number().int().nullable().default(null),

  status: z
    .enum([
      "pending",
      "processing",
      "review",
      "selected",
      "downloaded",
      "download-failed",
      "failed",
    ])
    .default("pending"),
  error: z.string().nullable().default(null),

  sourceUrl: z.string().nullable().default(null),
  /** Every source in a structural multi-output result, in provider order. */
  sourceUrls: z
    .array(
      z.object({
        url: z.string(),
        role: z.string().optional(),
        mediaType: MediaTypeSchema.optional(),
      }),
    )
    .default([]),

  /**
   * Files this entry produced. A plain object generates one; asset kinds that
   * expand into many, an animated character being ~35 spritesheets plus an engine
   * resource, need the list, which is why v1's single `file` became this.
   *
   * `role` labels non-primary artifacts (e.g. "portrait", "spriteframes") so a
   * consumer can find the one it wants without pattern-matching on paths.
   */
  outputs: z.array(LockOutputSchema).default([]),

  /**
   * Provider-owned data retained for downstream consumers, namespaced by
   * provider id. PixelLab connectable sets keep their exact `tileRules` here
   * so exporters can map images to adjacency rules.
   */
  providerMetadata: z.record(z.record(z.unknown())).default({}),

  submittedAt: z.string().nullable().default(null),
  downloadedAt: z.string().nullable().default(null),
  /** Successful-submission estimate in `costUnit`; may be fractional USD. */
  cost: z.number().finite().nonnegative().default(0),
  /** Unit for `cost`. Defaults preserve pre-unit PixelLab lockfiles. */
  costUnit: z.string().min(1).default("generations"),
  /**
   * What the provider actually billed, read from the completed job rather
   * than estimated at submit time. Null until a poll reads it, and for a
   * provider or generator `poll` does not read it from at all; `cost` above
   * is still what a wave budget spends against, since the real number is
   * only known after the fact.
   */
  billed: z.object({ amount: z.number(), unit: z.string() }).nullable().default(null),
  /** Which provider produced this. Absent on entries written before providers. */
  provider: z.string().default("pixellab"),

  /** Generations this entry replaced, newest first; see LockHistoryEntrySchema. */
  history: z.array(LockHistoryEntrySchema).optional(),
  /** Post-processing applied to the recorded outputs; absent when the bytes are the provider's. */
  postprocess: PostprocessSchema.optional(),
  /**
   * Set when the entry records art made outside pixelkiln (the PixelLab MCP, a
   * hand edit, another tool) and brought in with `adopt --local`: nothing was
   * submitted, so jobId and cost are empty. Absent on generated entries.
   */
  imported: LockImportedSchema.optional(),
  /** More on imported art: tool, prompt, seed, post-process steps, raw original. See LockOriginSchema. */
  origin: LockOriginSchema.optional(),
  /**
   * For a derived asset: what it was made from, and a hash of that input when
   * this was made. Compared with the input's current bytes by the plan, so a
   * changed source re-derives it for free. Absent on every other entry.
   */
  derive: z
    .object({
      sourceAssetId: z.string().min(1).optional(),
      sourceFile: z.string().min(1).optional(),
      sourceSha256: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict()
    .optional(),
  /**
   * For an external asset: the builder command and the hashes of the declared
   * inputs when the file was recorded. Absent on every other entry.
   */
  external: z
    .object({
      builder: z.string().min(1),
      inputs: z.array(z.object({ path: z.string(), sha256: z.string().nullable() }).strict()).default([]),
    })
    .strict()
    .optional(),
})

export const LockSchema = z.object({
  version: z.literal(2),
  entries: z.record(LockEntrySchema),
})

export type LockEntry = z.infer<typeof LockEntrySchema>
export type Lock = z.infer<typeof LockSchema>
export type LockOutput = LockEntry["outputs"][number]
export type LockHistoryEntry = z.infer<typeof LockHistoryEntrySchema>

/**
 * Parses a lockfile, rejecting anything that is not v2.
 *
 * There is deliberately no migration path. Both consuming projects were
 * onboarded after v2 landed, so a v1 file would be a corruption or a
 * hand-edit rather than a legacy artifact. Better to fail loudly than to
 * quietly reinterpret it.
 */
export function parseLock(raw: unknown): Lock {
  const parsed = LockSchema.safeParse(raw)
  if (parsed.success) return parsed.data
  throw new Error(
    `Lockfile is not valid v2:\n${parsed.error.issues
      .slice(0, 5)
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n")}`,
  )
}

/** The file a consumer means when it says "the asset": the first output. */
export function primaryOutput(entry: LockEntry): LockOutput | null {
  return entry.outputs.find((o) => !o.role) ?? entry.outputs[0] ?? null
}

/** Lock entries are keyed `<styleId>/<assetId>`, which makes styles a namespace. */
export function lockKey(styleId: string, assetId: string): string {
  return `${styleId}/${assetId}`
}

/**
 * A `map` object drawn into a scene. Hashes are null until the file exists,
 * the way a revision's not-yet-drawn source is: `plan` still works, and the
 * asset is blocked until the scene (and any mask) is on disk.
 */
export interface ResolvedMapScene {
  file: string
  sha256: string | null
  width: number | null
  height: number | null
  placement:
    | { type: "oval" | "rectangle"; fraction: number }
    | { type: "mask"; file: string; sha256: string | null; width: number | null; height: number | null }
}

/**
 * A `vfx` effect as resolved for hashing and submission. The recipe is
 * read and content-hashed; a local sprite carries its content hash, null
 * until the file exists (it may be another asset's output), the way a
 * scene's does.
 */
export interface ResolvedVfx {
  preset?: string
  recipe?: { file: string; sha256: string; recipe: Record<string, unknown> }
  parts?: Array<{ name: string; [option: string]: unknown }>
  sprite?:
    | { file: string; sha256: string | null; width: number | null; height: number | null; format: "png" | "jpeg" | null }
    | { reference: string }
  fps?: number
  /** The name saved to My effects; not part of identity. */
  name: string
  /** Set when PixelLab's paid VFX artist (`POST /vfx`) builds the effect instead of the workbench. */
  description?: string
  /** The artist's tier, set with `description` only; lite unless the manifest says pro. */
  artist?: "lite" | "pro"
  /** The artist's sprite as a horizontal strip of this many frames; absent for a still. */
  spriteFrames?: number
  /** How fast that strip plays; absent leaves PixelLab's 12. */
  spriteFps?: number
}

export interface ResolvedMirror {
  sourceAssetId: string
  sourceSpec: ResolvedSpec
}

/** A derived asset: its transform, and the input it reads. */
export interface ResolvedDerive {
  transform: AssetDerive["transform"]
  map?: Record<string, string>
  palette?: string[]
  degrees?: number
  hue?: [number, number]
  saturation?: number
  brightness?: number
  width?: number
  height?: number
  mode?: "nearest" | "box"
  skin?: string[]
  key?: string
  tolerance?: number
  /** despeckle: the stills, relative to the manifest, with each one's hash when it exists. */
  reference?: Array<{ file: string; sha256: string | null }>
  source:
    | { kind: "asset"; assetId: string; spec: ResolvedSpec }
    | { kind: "file"; /** Relative to the manifest. */ file: string; sha256: string | null }
}

/** An external asset: the builder to run elsewhere and the inputs it reads, hashed now. */
export interface ResolvedExternal {
  builder: string
  /** Paths relative to the manifest; a missing input has no hash. */
  inputs: Array<{ path: string; sha256: string | null }>
}

/**
 * A `1dir` batch, leader or member. `itemDescriptions` is the full ordered
 * list (the leader's own prompt at index 0, then each member's prompt at
 * its declared `index`) and is identical across the whole group — every
 * member's identity depends on the group's full membership, so adding,
 * removing, or editing any one member's prompt marks every sibling stale
 * together, matching PixelLab having no way to add an item to an
 * already-submitted batch.
 */
export interface ResolvedBatch {
  role: "leader" | "member"
  itemDescriptions: string[]
  /** Member only: this asset's 1-based slot into `itemDescriptions`. */
  index?: number
  /** Member only: the leader asset id and its full resolved intent. */
  leaderAssetId?: string
  leaderSpec?: ResolvedSpec
  /** Leader only: every member's asset id, in `index` order. */
  memberAssetIds?: string[]
}

/** A manifest entry resolved against its style, everything needed to generate. */
export interface ResolvedSpec {
  /** Absolute directory containing the manifest; excluded from the spec hash. */
  root: string
  styleId: string
  assetId: string
  /** Backend whose request semantics and estimate produced this spec. */
  provider: string
  /** Adapter-owned settings selected from the active provider namespace. */
  providerOptions: Record<string, unknown>
  /** Adapter-resolved per-asset inputs. Their stable identity participates in the spec hash. */
  providerInputs?: Record<string, unknown>
  generator: Generator
  prompt: string
  width: number
  height: number
  view: string
  /** The style's own `view`, absent when `view` above is the generator's default. Not part of identity; `view` is. */
  styleView?: string
  size: number
  styleImagePaths: string[]
  outFile: string
  /** Derived quality output. Excluded from provider request identity and spend. */
  quality?: ResolvedQualityProfile
  /** Provider generation derived from another current manifest asset. */
  revision?: ResolvedRevision
  /** Set for every spec in a `character` style: base, state, or animation. */
  character?: ResolvedCharacter
  /** Set for every spec in an `objectPro` style: base, state, or animation. */
  objectPro?: ResolvedObjectPro
  /** A local left-to-right flip of another asset in this style; costs nothing. */
  mirror?: ResolvedMirror
  derive?: ResolvedDerive
  external?: ResolvedExternal
  /** Set for a `1dir` asset that hosts or rides along on a batch submission. */
  batch?: ResolvedBatch
  /** `map` only: the scene this object is drawn into, in that scene's style. */
  scene?: ResolvedMapScene
  /** `vfx` only: the effect to render. */
  vfx?: ResolvedVfx
  /** Provider-side id declared for adoption; excluded from the spec hash. */
  remoteId?: string
  /**
   * Manifest-relative path of committed art that stands in for generated
   * output; excluded from the spec hash. Set only when the asset declares
   * `source`, which also means it needs no lock entry.
   */
  source?: string
  tags: string[]
  specHash: string
  /**
   * The hash older releases recorded for this same spec, when it differs:
   * they hashed provider options in the order they were written. A lock
   * entry under it is current and is moved to `specHash` on the next save.
   */
  legacySpecHash?: string
  cost: number
  costUnit: import("./provider.ts").CostUnit
  candidates: number
  outline?: string
  shading?: string
  detail?: string
  seed?: number
  /** `uiAsset` generator only. See `UiPieceSchema`. */
  uiPieces?: UiPiece[]
  /** `uiAsset` generator only. See `UiElementSchema`. */
  uiElements?: UiElement[]
  /** `uiAsset`/`uiElement` generators only. Natural-language palette hint, distinct from `palette`'s hex array. */
  uiColorPalette?: string
  /** `imageProFlash` generator only: which traits the style image lends. */
  styleTraits?: { palette?: boolean; outline?: boolean; detail?: boolean; shading?: boolean }
  /** Forced palette hex values; empty unless the style sets one. */
  palette: string[]
  /** `TARGET_PALETTE_GENERATORS` only: `target_palette.name` and `.max_colors`. */
  paletteName?: string
  maxColors?: number
  /** Snap downloaded art to `palette`; excluded from the spec hash. */
  enforcePalette: boolean
  /** `pixflux` only. Strip the generated background. Defaults to true. */
  noBackground: boolean
  /** `tiles` generator only. See StyleSchema for what each one means. */
  tileSize?: number
  tileHeight?: number
  /**
   * `tiles` generator: author-set, from the style. `terrain` generator: always
   * `"square_topdown"`, set internally (not an author-facing field on
   * `terrain`) so exporters read the real tile shape instead of falling back
   * to `tiles`' own "isometric" default, which does not apply to terrain's
   * `/create-tileset` output (a rectangular vertex grid regardless of
   * `terrainView`'s camera angle).
   */
  tileType?: string
  tileView?: string
  tileViewAngle?: number
  tileDepthRatio?: number
  tileFlatTopPx?: number
  obliqueLean?: number
  tileFeature?: string
  buildingWallTiles?: number
  buildingLayout?: string
  buildingWallDescription?: string
  buildingFloorDescription?: string
  buildingFloor2Description?: string
  buildingWallAngle?: number
  buildingRoofProfile?: string
  tileElevation?: number
  tileStepSlope?: number
  tileBoundaryAmplitude?: number
  tileBoundarySeed?: number
  outlineMode?: string
  /** `terrain` generator only. See StyleSchema for what each one means. */
  terrainLowerDescription?: string
  terrainUpperDescription?: string
  terrainTransitionDescription?: string
  terrainTileSize?: number
  terrainMode?: string
  terrainShapeStyle?: string
  terrainSpreadX?: number
  terrainSlopeSize?: number
  terrainRaggedness?: number
  terrainRoundness?: number
  terrainBoundaryAmplitude?: number
  terrainBoundarySeed?: number
  terrainStepSlope?: number
  terrainConnectDiagonals?: boolean
  terrainShapeSeed?: number
  terrainSideWallThickness?: number
  terrainSideWallPlacement?: number
  terrainEnhance?: boolean
  /** `pixflux` only: prompt adherence, 1 to 20. Absent leaves PixelLab's 8. */
  textGuidanceScale?: number
  /** `pixflux` only, each absent unless the manifest sets it: the subject's facing, isometric view, and the background-removal task. */
  subjectDirection?: CharacterDirection
  isometric?: true
  backgroundRemoval?: "simple" | "complex"
  terrainPlatformThickness?: number
  terrainLowerWalkable?: boolean
  terrainUpperWalkable?: boolean
  /** `pixflux`, `map` and `isometricTile`: the image the drawing starts from, hashed at resolve time. */
  initImage?: ResolvedTerrainReference & { strength?: number }
  /** `terrain` generator only: reference PNGs per terrain, hashed at resolve time. A missing file has no hash. */
  terrainReferences?: Partial<Record<"lower" | "upper" | "transition", ResolvedTerrainReference>>
  terrainTransitionSize?: number
  terrainView?: string
  terrainOrientation?: string
  /** `terrain` generator only: the sets this one shares a terrain with, per side. */
  terrainConnect?: Partial<Record<TerrainSide, ResolvedTerrainLink>>
  /** `isometricTile` generator only. See StyleSchema for what each one means. */
  isometricTileSize?: number
  isometricTileShape?: string
}

export interface ResolvedTerrainReference {
  /** Absolute path. */
  file: string
  sha256: string | null
  width: number | null
  height: number | null
}

/** A `connect` side resolved against the other set's spec in the same style. */
export interface ResolvedTerrainLink {
  assetId: string
  terrain: TerrainSide
  spec: ResolvedSpec
}
