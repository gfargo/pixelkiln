import type { CharacterDirection, CharacterProportions, ResolvedStyleImage, UiElement, UiPiece } from "./types.ts"
import { z } from "zod"
import { ProviderError, UsageError } from "./errors.ts"
import { DEFAULT_TIMEOUT_MS, fetchWithRetry, readCapped, type RetryInit, type RetryingFetch, type RetryOptions } from "./http.ts"
import { parseJsonBody, providerFailure, withSignal } from "./provider-transport.ts"
import { RigKeypointSchema, SkeletonKeypointSchema, SkeletonRigSchema, type PoseJoint, type RigJoint, type SkeletonKeypoint } from "./skeleton.ts"
import { assertNoDotSegments } from "./url-path.ts"

/**
 * PixelLab REST client.
 *
 * Verified against https://api.pixellab.ai/v2/openapi.json. Every endpoint used
 * here was exercised against a live account before being written, so the shapes
 * are observed rather than assumed.
 *
 * Notably this needs no LLM and no MCP client. It is ordinary HTTP.
 */

const PIXELLAB_DEFAULT_BASE_URL = "https://api.pixellab.ai/v2"

export const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024
/** The retry policy now lives in http.ts and is shared by every provider; these names stay for callers that import them from here. */
export { MAX_RETRIES, backoffMs, retryAfterMs, shouldRetry } from "./http.ts"

export interface Balance {
  usd: number
  generations: number
  total: number
  plan: string
}

export interface PixelLabObject {
  id: string
  name: string | null
  /** Set for a `POST /objects/{id}/states` result; null for a base. */
  state_name?: string | null
  prompt: string
  size: { width: number; height: number }
  directions: number
  created_at: string
  view: string | null
  preview_url?: string | null
  rotation_urls?: Record<string, string | null> | null
  /** Populated only while status === "review". Index order is what select-frames expects. */
  frame_urls?: string[] | null
  tags: string[]
  status: string | null
  progress_percent?: number | null
  eta_seconds?: number | null
  /** Set once `/objects/{id}/animations` has ever completed on this object. */
  group_id?: string | null
  animations: ObjectAnimationGroup[]
}

/** One `POST /objects/{id}/animations` result, grouped across its directions. */
export interface ObjectAnimationGroup {
  animation_group_id: string
  display_name: string | null
  description: string
  frame_count: number
  directions: { direction: string; storage_urls: Record<string, unknown>; created_at: string }[]
}

/**
 * A tiles-pro job. Unlike an object or a map object there is no `status`
 * field: GET /tiles-pro/{id} answers 423 while the set is still drawing and
 * 200 with `storage_urls` once it is done, so the HTTP code IS the status.
 */
export interface TilesPro {
  /** Keyed `tile_0`, `tile_1`, ... Index order is load-bearing for a
   *  connectable set (`tile_feature`), where a consumer slices by index. */
  storage_urls: Record<string, string>
  kind: string | null
  tile_rules?: Record<string, unknown> | null
}

/**
 * A `/create-tileset` tile: unlike `TilesPro`, the image comes back embedded
 * as base64 rather than a `storage_urls` link, and each tile carries the
 * Wang-corner data (`corners`, `pattern_4x4`) a consumer needs to place it.
 */
export interface TilesetTile {
  id: string
  name: string
  image: { base64: string; format: string }
  corners: { NW: string; NE: string; SW: string; SE: string }
  pattern_4x4: { row_0: number[]; row_1: number[]; row_2: number[]; row_3: number[] }
}

/**
 * A completed tileset. Like tiles-pro, `GET /tilesets/{id}` has no `status`
 * field: it answers 423 while still generating and 200 with this shape once
 * done, so the HTTP code IS the status.
 */
export interface Tileset {
  total_tiles: number
  tile_size: { width: number; height: number }
  terrain_types: string[]
  tiles: TilesetTile[]
}

/** The parts of a tileset's top-level `metadata` pixelkiln reads. */
export interface TilesetMetadata {
  /** Base tile id per terrain (`lower`, `upper`), for connecting another set to it. */
  terrainIds: Record<string, string>
  /** `"side"` for a sidescroller set. */
  view: string | null
}

export interface MapObject {
  object_id: string
  status: string
  description: string | null
  width: number | null
  height: number | null
  download_url: string | null
}

const BalanceResponseSchema = z
  .object({
    credits: z.object({ usd: z.number() }).passthrough(),
    subscription: z
      .object({
        generations: z.number(),
        total: z.number(),
        plan: z.string().nullable().optional(),
      })
      .passthrough(),
  })
  .passthrough()

const ObjectSubmitSchema = z
  .object({
    background_job_id: z.string().min(1),
    object_id: z.string().min(1),
    status: z.string().default("queued"),
    n_frames: z.number().int().min(0),
  })
  .passthrough()
const MapSubmitSchema = z
  .object({
    background_job_id: z.string().min(1),
    object_id: z.string().min(1),
    status: z.string().default("processing"),
  })
  .passthrough()
const UsageSchema = z
  .object({
    type: z.string().optional(),
    usd: z.number().nullable().optional(),
    generations: z.number().nullable().optional(),
  })
  .passthrough()
  .nullable()
  .optional()
const TilesSubmitSchema = z
  .object({
    tile_id: z.string().min(1),
    background_job_id: z.string().min(1),
    status: z.literal("processing").default("processing"),
  })
  .passthrough()
const TilesProSchema = z
  .object({
    storage_urls: z.record(z.string()),
    kind: z.string().nullable().default(null),
    tile_rules: z.record(z.unknown()).nullable().optional(),
  })
  .passthrough()
const TilesetSubmitSchema = z
  .object({
    tileset_id: z.string().min(1),
    background_job_id: z.string().min(1),
    status: z.literal("processing").default("processing"),
  })
  .passthrough()
const TilesetTileSchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    image: z.object({ base64: z.string().min(1), format: z.string().default("png") }).passthrough(),
    corners: z
      .object({ NW: z.string(), NE: z.string(), SW: z.string(), SE: z.string() })
      .passthrough(),
    pattern_4x4: z
      .object({
        row_0: z.array(z.number()),
        row_1: z.array(z.number()),
        row_2: z.array(z.number()),
        row_3: z.array(z.number()),
      })
      .passthrough(),
  })
  .passthrough()
const TilesetGetSchema = z
  .object({
    tileset: z
      .object({
        total_tiles: z.number().int().min(1),
        tile_size: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }).passthrough(),
        terrain_types: z.array(z.string()),
        tiles: z.array(TilesetTileSchema).min(1),
      })
      .passthrough(),
    usage: UsageSchema,
    /**
     * `terrain_ids` names each terrain's base tile id: the id another set
     * sends as `lower_base_tile_id`/`upper_base_tile_id` to share that
     * terrain. A sidescroller set has only `lower` (its upper is empty air).
     */
    metadata: z
      .object({
        terrain_ids: z.record(z.string()).nullable().optional(),
        view: z.string().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough()
const IsometricTileSubmitSchema = z
  .object({
    tile_id: z.string().min(1),
    background_job_id: z.string().min(1),
    status: z.literal("processing").default("processing"),
  })
  .passthrough()
const IsometricTileGetSchema = z
  .object({
    image: z.object({ base64: z.string().min(1), format: z.string().default("png") }).passthrough(),
    usage: UsageSchema,
  })
  .passthrough()
const UiAssetSubmitSchema = z
  .object({
    ui_asset_id: z.string().min(1),
    background_job_id: z.string().min(1),
    status: z.string().default("processing"),
    usage: UsageSchema,
  })
  .passthrough()
const UiAssetGetSchema = z
  .object({
    id: z.string().min(1),
    status: z.string().nullable().default(null),
    image_url: z.string().nullable().optional(),
    progress_percent: z.number().nullable().optional(),
    eta_seconds: z.number().nullable().optional(),
  })
  .passthrough()
const CanvasChangeSchema = z
  .object({
    id: z.string(),
    previous: z.object({ width: z.number(), height: z.number() }).passthrough(),
    canvas: z.object({ width: z.number(), height: z.number() }).passthrough(),
    rotations_moved: z.number().int().default(0),
    placements_moved: z.number().int().nullable().optional(),
  })
  .passthrough()
const MirrorAnimationSchema = z
  .object({
    animation_group_id: z.string(),
    source_direction: z.string(),
    target_direction: z.string(),
    frames_created: z.number().int(),
  })
  .passthrough()
const ImportObjectSchema = z
  .object({
    object_id: z.string().min(1),
    name: z.string().nullable().optional(),
    size: z.object({ width: z.number(), height: z.number() }).passthrough(),
    image_url: z.string(),
  })
  .passthrough()
const ImportTilesetSchema = z.object({ tileset_id: z.string().min(1), status: z.string().default("completed") }).passthrough()
const ImportTilesProSchema = z.object({ tile_id: z.string().min(1), status: z.string().default("completed") }).passthrough()
const SaveToAssetSchema = z
  .object({
    action: z.enum(["saved", "added", "unchanged"]),
    target: z.string().min(1),
    kind: z.string(),
    width: z.number(),
    height: z.number(),
    frame_count: z.number(),
    changed_pixels: z.number().default(0),
    previous_frames: z.array(z.object({ base64: z.string().min(1) }).passthrough()).nullable().optional(),
    note: z.string().nullable().optional(),
    maps: z.string().nullable().optional(),
  })
  .passthrough()
const VocalAnimationSubmitSchema = z.object({ background_job_id: z.string().min(1), status: z.string().default("processing") }).passthrough()
const VocalAnimationJobSchema = z
  .object({
    status: z.string(),
    mood: z.string().optional(),
    viseme_count: z.number().optional(),
    character_id: z.string().nullable().optional(),
    completed_visemes: z.array(z.string()).default([]),
    visemes: z.record(z.string(), z.object({ base64: z.string().min(1) }).passthrough()).nullable().optional(),
    moods_on_character: z.array(z.string()).nullable().optional(),
    grid_url: z.string().nullable().optional(),
    viseme_order: z.array(z.string()).nullable().optional(),
    usage: z.unknown().optional(),
  })
  .passthrough()
const TalkingGifSchema = z
  .object({
    gif_base64: z.string().min(1),
    frames: z.number(),
    duration_ms: z.number(),
    frame_ms: z.number(),
    hold_ms: z.number(),
    width: z.number(),
    height: z.number(),
    mood: z.string().nullable().optional(),
  })
  .passthrough()
const LipSyncSchema = z
  .object({
    text: z.string(),
    total_ms: z.number(),
    viseme_order: z.array(z.string()),
    frames: z.array(z.object({ viseme: z.string(), column: z.number(), duration_ms: z.number(), text_offset: z.number() }).passthrough()),
    mood: z.string().nullable().optional(),
    grid_url: z.string().nullable().optional(),
    row: z.number().nullable().optional(),
    rows: z.number().nullable().optional(),
  })
  .passthrough()
const ExpandRotationsSchema = z
  .object({
    object_id: z.string().min(1),
    background_job_id: z.string().min(1),
    status: z.string().default("expanding"),
    min_generations: z.number(),
    max_generations: z.number(),
  })
  .passthrough()
export type PixelLabAssetKind = "object" | "character"
export type PixelLabExportFormat = "zip" | "spritesheet" | "aseprite" | "gif"
const UiNineSliceSchema = z.object({ left: z.number().int(), right: z.number().int(), top: z.number().int(), bottom: z.number().int() }).passthrough()
const UiSplitBoxSchema = z
  .object({ label: z.string().default(""), x: z.number().int(), y: z.number().int(), width: z.number().int(), height: z.number().int() })
  .passthrough()
const UiSizeSchema = z.object({ width: z.number().int(), height: z.number().int() }).passthrough()
const UiStatePartSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().nullable().optional(),
    kind: z.string().default("state"),
    size: UiSizeSchema,
    image_url: z.string(),
    nine_slice: UiNineSliceSchema.nullable().optional(),
  })
  .passthrough()
/** An element split from a template, with the states made for it. */
const UiElementPartSchema = UiStatePartSchema.extend({
  template_box: UiSplitBoxSchema.nullable().optional(),
  states: z.array(UiStatePartSchema).default([]),
}).passthrough()
export type PixelLabUiPart = z.output<typeof UiElementPartSchema>
/**
 * `GET /ui-assets/{id}` in full. A template lists the elements split from it
 * (or, before it is split, the boxes a split would cut); an element lists its
 * states. Shape confirmed against two live templates (November 2026).
 */
const UiAssetDetailSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().nullable().optional(),
    prompt: z.string().default(""),
    size: UiSizeSchema,
    image_url: z.string().nullable().optional(),
    status: z.string().nullable().optional(),
    kind: z.string().nullable().optional(),
    template_id: z.string().nullable().optional(),
    parent_id: z.string().nullable().optional(),
    nine_slice: UiNineSliceSchema.nullable().optional(),
    elements: z.array(UiElementPartSchema).default([]),
    states: z.array(UiStatePartSchema).default([]),
    split_preview: z.array(UiSplitBoxSchema).default([]),
  })
  .passthrough()
export type PixelLabUiAsset = z.output<typeof UiAssetDetailSchema>
const UiSplitResponseSchema = z.object({ elements: z.array(UiElementPartSchema) }).passthrough()
const UiStatesSubmitSchema = z
  .object({
    background_job_id: z.string().min(1),
    status: z.string().default("processing"),
    generations: z.number(),
    count: z.number().int(),
  })
  .passthrough()
/** Shared by /inpaint-v3 and /edit-images-v2: both hand back a generic background job. */
const RevisionJobSubmitSchema = z
  .object({
    background_job_id: z.string().min(1),
    status: z.string().default("processing"),
  })
  .passthrough()
const ObjectAnimationGroupSchema = z
  .object({
    animation_group_id: z.string().min(1),
    display_name: z.string().nullable().default(null),
    description: z.string().default(""),
    frame_count: z.number().int().default(0),
    directions: z
      .array(
        z
          .object({
            direction: z.string(),
            storage_urls: z.record(z.unknown()).default({}),
            created_at: z.string(),
          })
          .passthrough(),
      )
      .default([]),
  })
  .passthrough()
const PixelLabObjectSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().nullable().default(null),
    state_name: z.string().nullable().optional(),
    prompt: z.string().default(""),
    size: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }),
    directions: z.number().default(0),
    created_at: z.string(),
    view: z.string().nullable().default(null),
    preview_url: z.string().nullable().optional(),
    rotation_urls: z.record(z.string().nullable()).nullable().optional(),
    frame_urls: z.array(z.string()).nullable().optional(),
    tags: z.array(z.string()).default([]),
    status: z.string().nullable().default(null),
    progress_percent: z.number().nullable().optional(),
    eta_seconds: z.number().nullable().optional(),
    group_id: z.string().nullable().optional(),
    animations: z.array(ObjectAnimationGroupSchema).default([]),
  })
  .passthrough()
const MapObjectSchema = z
  .object({
    object_id: z.string().min(1),
    status: z.string(),
    description: z.string().nullable().default(null),
    width: z.number().nullable().default(null),
    height: z.number().nullable().default(null),
    download_url: z.string().nullable().default(null),
  })
  .passthrough()
const ObjectListSchema = z
  .object({ objects: z.array(PixelLabObjectSchema), total: z.number().int().min(0) })
  .passthrough()
const PixfluxResponseSchema = z
  .object({ image: z.object({ base64: z.string().min(1) }).passthrough(), usage: z.unknown().optional() })
  .passthrough()
const ReduceColorsResponseSchema = z
  .object({
    images: z.array(z.object({ base64: z.string().min(1) }).passthrough()).min(1),
    palette: z.object({ base64: z.string().min(1) }).passthrough(),
    n_colors: z.number().int(),
    usage: z.unknown().optional(),
  })
  .passthrough()
const CorrectPixelartResponseSchema = z
  .object({
    images: z.array(z.object({ base64: z.string().min(1) }).passthrough()).min(1),
    usage: z.unknown().optional(),
  })
  .passthrough()
const RemoveBackgroundResponseSchema = z
  .object({ image: z.object({ base64: z.string().min(1) }).passthrough(), usage: z.unknown().optional() })
  .passthrough()
/** Every Pro Flash image endpoint answers with the same job shape; `source_image_id` is the durable id a later character or object can reuse. */
const ProFlashImageSubmitSchema = z
  .object({
    background_job_id: z.string().min(1),
    image_id: z.string().min(1),
    source_image_id: z.string().min(1),
    status: z.string().default("processing"),
    estimated_generations: z.number().nullable().optional(),
    usage: z.unknown().optional(),
  })
  .passthrough()
/** `POST /vfx`'s 202: a background job plus the quote it bills against (`VfxResponse`, OpenAPI 0.4.130). */
const VfxSubmitSchema = z
  .object({
    background_job_id: z.string().min(1),
    status: z.string().default("processing"),
    quoted_generations: z.number().nullable().optional(),
    usage: z.unknown().optional(),
  })
  .passthrough()
const UnzoomResponseSchema = z
  .object({
    image: z.object({ base64: z.string().min(1) }).passthrough(),
    original_size: z.object({ width: z.number().int(), height: z.number().int() }).passthrough(),
    unzoomed_size: z.object({ width: z.number().int(), height: z.number().int() }).passthrough(),
    zoom_factor_detected: z.number(),
    usage: z.unknown().optional(),
  })
  .passthrough()
/** `GET /generate-font-pro/{job_id}`: the download URLs appear only once `status` is `completed`. */
const FontJobSchema = z
  .object({
    job_id: z.string().min(1),
    status: z.string(),
    glyph_px: z.number().int().nullable().optional(),
    download_atlas_url: z.string().nullable().optional(),
    download_ttf_url: z.string().nullable().optional(),
    usage: z.unknown().optional(),
  })
  .passthrough()
/**
 * A song as `/music` reports it, from the submit reply through to completion.
 * A request makes two takes; a loop is a song of its own that points back at
 * the one it loops and carries the two loop points.
 */
const SongSchema = z
  .object({
    id: z.string().min(1),
    status: z.string(),
    error: z.string().nullable().optional(),
    name: z.string().default(""),
    audio_url: z.string().nullable().optional(),
    duration_ms: z.number().nullable().optional(),
    style: z.string().default(""),
    instrumental: z.boolean().default(true),
    lyrics: z.string().default(""),
    take: z.number().int().default(1),
    request_id: z.string().optional(),
    loop_of: z.string().nullable().optional(),
    loop_start_s: z.number().nullable().optional(),
    loop_end_s: z.number().nullable().optional(),
  })
  .passthrough()
export type PixelLabSong = z.output<typeof SongSchema>
const MusicSubmitSchema = z
  .object({
    background_job_id: z.string().min(1),
    status: z.string().default("processing"),
    songs: z.array(SongSchema).min(1),
    quoted_generations: z.number().nullable().optional(),
    usage: z.unknown().optional(),
  })
  .passthrough()
const SoundEffectSchema = z
  .object({
    id: z.string().min(1),
    status: z.string(),
    error: z.string().nullable().optional(),
    name: z.string().default(""),
    audio_url: z.string().nullable().optional(),
    duration_ms: z.number().nullable().optional(),
    prompt: z.string().default(""),
    seconds: z.number().optional(),
  })
  .passthrough()
export type PixelLabSoundEffect = z.output<typeof SoundEffectSchema>
const SoundEffectSubmitSchema = z
  .object({
    background_job_id: z.string().min(1),
    status: z.string().default("processing"),
    sound_effect: SoundEffectSchema,
    quoted_generations: z.number().nullable().optional(),
    usage: z.unknown().optional(),
  })
  .passthrough()
const ImproveStyleSchema = z.object({ style: z.string().min(1), usage: z.unknown().optional() }).passthrough()
const WriteLyricsSchema = z.object({ lyrics: z.array(z.string()).min(1), usage: z.unknown().optional() }).passthrough()
const SelectFramesSchema = z.object({ created_object_ids: z.array(z.string()) }).passthrough()

/**
 * `/estimate-skeleton`'s response: unlike every other PixelLab call this
 * client makes, request/response field names here are not confirmed against
 * an authoritative source (no MCP tool wraps this endpoint to cross-check
 * against, unlike `animate-with-skeleton-v3` below). Synchronous — returns
 * keypoints directly, no `background_job_id` — per the issue's own "one-call
 * round trip" framing. The route has run live (October 2026), so the shape is
 * observed, though the reply's `usage` is not typed and its cost was not
 * recorded.
 */
const EstimateSkeletonResponseSchema = z
  .object({
    keypoints: z.array(SkeletonKeypointSchema).length(18),
    usage: z.unknown().optional(),
  })
  .passthrough()

/** `/estimate-custom-skeleton`'s finished job (`last_response`): the rig, what it is, one pose per image. */
const CustomSkeletonResultSchema = z
  .object({
    rig: SkeletonRigSchema,
    kind: z.enum(["person", "four-legged", "other"]).nullable().optional(),
    frames: z.array(z.array(RigKeypointSchema.extend({ z_index: z.number().default(0) }))).min(1),
  })
  .passthrough()

// Characters. Verified against the v2 OpenAPI document; a character is one
// record with 4 or 8 rotation URLs once its job completes, and its
// animations hang off it grouped by name and direction.
const CharacterSubmitSchema = z
  .object({
    background_job_id: z.string().min(1),
    character_id: z.string().min(1),
    status: z.string().default("processing"),
    usage: UsageSchema,
  })
  .passthrough()
const AnimateSubmitSchema = z
  .object({
    background_job_ids: z.array(z.string()),
    directions: z.array(z.string()),
    /** skeleton-v3 only: the group the directions were drawn into. */
    animation_group_id: z.string().nullable().optional(),
    status: z.string().default("processing"),
    usage: UsageSchema,
  })
  .passthrough()
const ObjectProSubmitSchema = z
  .object({
    object_id: z.string().min(1),
    background_job_id: z.string().min(1),
    status: z.string().default("processing"),
    usage: UsageSchema,
  })
  .passthrough()
/**
 * Unlike `/animate-character` (whose real request/response shape does not
 * match its own OpenAPI schema — see `animateCharacter`), `/objects/{id}/animations`
 * matches its documented shape exactly: one `DirectionSubmission` per
 * requested direction, each with its own background job id.
 */
const DirectionSubmissionSchema = z
  .object({
    direction: z.string(),
    status: z.string(),
    background_job_id: z.string().nullable().default(null),
    animation_id: z.string().nullable().default(null),
  })
  .passthrough()
const AnimateObjectSubmitSchema = z
  .object({
    animation_group_id: z.string().min(1),
    object_id: z.string().min(1),
    mode: z.string(),
    frame_count: z.number().int(),
    display_name: z.string().nullable().default(null),
    description: z.string().default(""),
    submissions: z.array(DirectionSubmissionSchema),
    usage: UsageSchema,
  })
  .passthrough()
/** `usage` on this submit response is always null (docs/ENDPOINTS.md, "Characters, measured"); read `GET /background-jobs/{id}` for the real amount. */
const PortraitSubmitSchema = z
  .object({
    background_job_id: z.string().min(1),
    status: z.string().default("processing"),
    usage: UsageSchema,
  })
  .passthrough()
/** `GET /portrait-character-pro/{job_id}`; `usage` here is always null too, same reason. */
const PortraitJobSchema = z
  .object({
    status: z.string(),
    download_url: z.string().nullable().optional(),
    width: z.number().int().nullable().optional(),
    height: z.number().int().nullable().optional(),
  })
  .passthrough()
/** `POST /characters/{id}/portrait`: synchronous, and free (`usage.generations: 0` every time observed). */
const SetPortraitSchema = z
  .object({
    character_id: z.string().min(1),
    size: z.number().int().positive(),
    url: z.string().min(1),
    usage: UsageSchema,
  })
  .passthrough()
/**
 * `usage` here is always null too (docs/ENDPOINTS.md); read
 * `GET /background-jobs/{id}` for the real amount, the only place it
 * appears — there is no `transfer-outfit-v2/{id}` status endpoint.
 */
const TransferOutfitSubmitSchema = z
  .object({
    background_job_id: z.string().min(1),
    status: z.string().default("processing"),
    usage: UsageSchema,
  })
  .passthrough()
const CharacterAnimationDirectionSchema = z
  .object({
    direction: z.string(),
    frame_count: z.number().int().min(0),
    frames: z.array(z.string()),
  })
  .passthrough()
const CharacterAnimationSchema = z
  .object({
    animation_type: z.string(),
    display_name: z.string().nullable().optional(),
    animation_group_id: z.string().nullable().optional(),
    directions: z.array(CharacterAnimationDirectionSchema),
  })
  .passthrough()
const CharacterSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().default(""),
    state_name: z.string().nullable().optional(),
    prompt: z.string().default(""),
    size: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }),
    directions: z.number().int(),
    created_at: z.string(),
    updated_at: z.string().nullable().optional(),
    animation_count: z.number().int().default(0),
    template_id: z.string().default("mannequin"),
    view: z.string().nullable().optional(),
    status: z.string().default("completed"),
    rotation_urls: z.record(z.string().nullable()).nullable().optional(),
    tags: z.array(z.string()).default([]),
    group_id: z.string().nullable().optional(),
    animations: z.array(CharacterAnimationSchema).default([]),
    preview_url: z.string().nullable().optional(),
  })
  .passthrough()
const CharacterListSchema = z
  .object({ characters: z.array(CharacterSchema), total: z.number().int().min(0) })
  .passthrough()
const BackgroundJobSchema = z
  .object({
    id: z.string(),
    status: z.string(),
    last_response: z.record(z.unknown()).nullable().optional(),
    /**
     * The billed amount, confirmed live for a `map` object and a standard
     * character base (docs/ENDPOINTS.md, "Limits and billing"); duplicated at
     * `last_response.billing_usage` on the jobs observed so far.
     */
    usage: UsageSchema,
  })
  .passthrough()
const DeleteAnimationsSchema = z
  .object({ success: z.boolean(), deleted_count: z.number().int().default(0), error: z.string().nullable().optional() })
  .passthrough()
/** One item of `GET /characters/{id}/equipment`, as seen live in December 2026. */
const EquipmentItemSchema = z
  .object({
    item_id: z.string(),
    slot: z.string(),
    name: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    worn: z.boolean().optional(),
    status: z.string().optional(),
    error: z.string().nullable().optional(),
    /** Direction to a transparent PNG aligned with the character's rotation. */
    layers: z.record(z.string()).nullable().optional(),
  })
  .passthrough()
const EquipmentSchema = z
  .object({
    character_id: z.string(),
    paperdoll_base: z.boolean().optional(),
    canvas: z.object({ width: z.number(), height: z.number() }).nullable().optional(),
    items: z.array(EquipmentItemSchema).default([]),
    animations: z
      .array(
        z
          .object({
            animation_group_id: z.string(),
            directions: z.array(z.string()).default([]),
            items: z
              .record(z.object({ on: z.array(z.string()).default([]), working: z.array(z.string()).default([]) }).passthrough())
              .default({}),
          })
          .passthrough(),
      )
      .default([]),
    /** Jobs still running on the character, a take-apart among them. */
    running: z.array(z.object({ job_id: z.string().optional() }).passthrough()).default([]),
  })
  .passthrough()
/** A paid equipment action, or its free `estimate`. */
const EquipmentJobReplySchema = z
  .object({
    generations: z.number(),
    job_id: z.string().optional(),
    item_id: z.string().optional(),
    canvas_grown: z
      .object({ from: z.object({ width: z.number(), height: z.number() }), to: z.object({ width: z.number(), height: z.number() }) })
      .nullable()
      .optional(),
  })
  .passthrough()
export type PixelLabEquipment = z.infer<typeof EquipmentSchema>
export type EquipmentJobReply = z.infer<typeof EquipmentJobReplySchema>

export type PixelLabCharacter = z.infer<typeof CharacterSchema>
export type PixelLabCharacterAnimation = z.infer<typeof CharacterAnimationSchema>
export interface PixelLabUsage {
  type?: string | null
  generations?: number | null
  usd?: number | null
}

function validateResponse<S extends z.ZodTypeAny>(
  schema: S,
  raw: unknown,
  operation: string,
): z.output<S> {
  const parsed = schema.safeParse(raw)
  if (parsed.success) return parsed.data
  const issues = parsed.error.issues
    .slice(0, 4)
    .map((i) => `${i.path.join(".") || "response"}: ${i.message}`)
    .join("; ")
  throw new ProviderError("pixellab", `Invalid PixelLab response for ${operation}: ${issues}`)
}

/**
 * The Cleanup-tier endpoints take `images`, a list of same-size frames
 * processed together; a caller passes either one `image` or the list.
 */
function cleanupImages(args: { image?: Base64Image; images?: Base64Image[] }, operation: string): Base64Image[] {
  const images = args.images ?? (args.image ? [args.image] : [])
  if (!images.length) throw new Error(`${operation} needs at least one image`)
  return images
}

/** One result per frame sent, in the same order; anything else is a shape this code does not understand. */
function cleanupResults(images: { base64: string }[], sent: number, operation: string): Buffer[] {
  if (images.length !== sent) {
    throw new ProviderError("pixellab", `Invalid PixelLab response for ${operation}: sent ${sent} image(s), got ${images.length} back`)
  }
  return images.map((image) => Buffer.from(image.base64, "base64"))
}

export type ProFlashCostOperation = "create" | "edit" | "inpaint" | "character" | "object"

/** One `/pro-flash/cost` answer, in generations. */
export interface ProFlashQuote {
  /** The first image: the drawn south sprite, or the edit or inpaint itself. */
  image: number | null
  /** The v3 rotation pass, for a character or object; what a base from a reference pays alone. */
  rotations: number | null
  total: number
}

/**
 * Reads a `/pro-flash/cost` body. Measured answers carry `image` and
 * `rotations`; a `total`, `generations`, or `*_generations` spelling is
 * accepted too, and a nested `usage`/`cost` object is looked through.
 */
export function parseProFlashQuote(raw: unknown): ProFlashQuote {
  const body = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const nested = [body, body.usage, body.cost, body.estimate].filter((v): v is Record<string, unknown> => Boolean(v) && typeof v === "object")
  const pick = (...names: string[]): number | null => {
    for (const obj of nested) {
      for (const name of names) {
        const value = obj[name]
        if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value
      }
    }
    return null
  }
  const image = pick("image", "image_generations", "first_image", "first_image_generations")
  const rotations = pick("rotations", "rotation", "rotations_generations", "rotation_generations")
  const total = pick("total", "total_generations", "generations")
  if (total !== null) return { image, rotations, total }
  if (image !== null || rotations !== null) return { image, rotations, total: (image ?? 0) + (rotations ?? 0) }
  throw new ProviderError("pixellab", `GET /pro-flash/cost returned no price: ${JSON.stringify(raw).slice(0, 200)}`)
}

/**
 * PixelLab explains a refused request in the body, `{"detail": "..."}`: the
 * art's bounds for a canvas that would crop it, the seconds a loop needs.
 * Worth showing; a bare status code leaves the user guessing. A validation
 * refusal carries a list of messages instead, which are joined. Anything
 * else on a 4xx (an HTML page, an unknown shape) adds nothing.
 */
function refusalReason(status: number, body: string): string {
  if (status < 400 || status >= 500 || !body.startsWith("{")) return ""
  try {
    const detail = (JSON.parse(body) as { detail?: unknown }).detail
    if (typeof detail === "string" && detail) return `: ${detail.slice(0, 400)}`
    // A validation refusal is a list, each with a `msg` ("Value error, ...").
    if (Array.isArray(detail)) {
      const messages = detail
        .map((item) => (item && typeof item === "object" && typeof (item as { msg?: unknown }).msg === "string" ? (item as { msg: string }).msg : ""))
        .filter(Boolean)
        .map((msg) => msg.replace(/^Value error, /, ""))
      if (messages.length) return `: ${messages.join("; ").slice(0, 400)}`
    }
    return ""
  } catch {
    return ""
  }
}

export class PixelLabError extends ProviderError {
  constructor(
    message: string,
    status: number,
    readonly body: string,
  ) {
    super("pixellab", message, { status })
    this.name = "PixelLabError"
  }
}

export interface Base64Image {
  base64: string
  format: "png" | "jpeg"
}

/** `/normal-map`'s green-channel convention: `opengl` is green up, `directx` green down. */
export type NormalMapConvention = "opengl" | "directx"

/** PixelLab's discriminated proportions object from the manifest's preset name or multipliers. */
export function proportionsPayload(proportions: CharacterProportions): Record<string, unknown> {
  if (typeof proportions === "string") return { type: "preset", name: proportions }
  return {
    type: "custom",
    ...(proportions.headSize !== undefined ? { head_size: proportions.headSize } : {}),
    ...(proportions.armsLength !== undefined ? { arms_length: proportions.armsLength } : {}),
    ...(proportions.legsLength !== undefined ? { legs_length: proportions.legsLength } : {}),
    ...(proportions.shoulderWidth !== undefined ? { shoulder_width: proportions.shoulderWidth } : {}),
    ...(proportions.hipWidth !== undefined ? { hip_width: proportions.hipWidth } : {}),
  }
}

/**
 * PixelLab 0.4.130's beta `target_palette`, accepted by 27 POST endpoints and
 * built here for every one PixelKiln wraps. `colors` (2 to 256 hex) is what the
 * image is drawn for and every pixel lands on; `name` ("PICO-8") helps the
 * look; `maxColors` (2 to 64) caps the colours in each image. Its `smart`
 * flag is deliberately not modeled: "single images only", beta, and most of
 * these calls return a grid, a set or a loop. The one place the request field
 * is spelled, so no wrapper can mistype it.
 */
export interface TargetPaletteArg {
  colors?: string[]
  name?: string
  maxColors?: number
}

/** Spread into a request body: `{ target_palette }` when there is anything to send, `{}` otherwise. */
export function targetPaletteBody(palette?: TargetPaletteArg): { target_palette?: Record<string, unknown> } {
  if (!palette || !(palette.colors?.length || palette.maxColors != null)) return {}
  return {
    target_palette: {
      ...(palette.colors?.length ? { colors: palette.colors } : {}),
      ...(palette.name ? { name: palette.name } : {}),
      ...(palette.maxColors != null ? { max_colors: palette.maxColors } : {}),
    },
  }
}

/**
 * How `/normal-map` reads a flat sprite as a surface. Each is optional and
 * PixelLab picks its own value when one is left out.
 */
export const NORMAL_MAP_MODES = ["lite", "pro"] as const
export type NormalMapMode = (typeof NORMAL_MAP_MODES)[number]
export const NORMAL_MAP_KINDS = ["character", "object", "topdown", "side", "iso", "ui"] as const
export type NormalMapKind = (typeof NORMAL_MAP_KINDS)[number]

export interface NormalMapShape {
  /** How far every pixel tilts away from facing the viewer. */
  strength?: number
  /** How much the outline rounds off, 0 to 3; 0 keeps it flat to the edge. */
  outlineRounding?: number
  /** How much the sprite's 3D parts (a round head, an arm's cylinder) add, 0 to 2. */
  partShapes?: number
  /** The art's own light and dark as bumps, 0 to 2; 0 for a smooth surface. */
  surfaceDetail?: number
  /** How far that detail is blurred, 0.6 to 3 px: low follows every pixel, high only the big shapes. */
  detailSoftness?: number
}
export const NORMAL_MAP_SHAPE_RANGES = {
  outlineRounding: [0, 3],
  partShapes: [0, 2],
  surfaceDetail: [0, 2],
  detailSoftness: [0.6, 3],
} as const

/** A DELETE answered 200 can still report `success: false`; that is a failure, not a deletion. */
function deleteSucceeded(body: unknown, what: string): unknown {
  if (body && typeof body === "object" && (body as { success?: unknown }).success === false) {
    const reason = (body as { error?: unknown }).error
    throw new PixelLabError(`${what} → 200 but success: false${typeof reason === "string" && reason ? ` (${reason})` : ""}`, 200, JSON.stringify(body))
  }
  return body
}

export interface PixelLabClientOptions {
  /**
   * API root, without a trailing slash. Defaults to `PIXELLAB_API_BASE` as
   * the environment holds it when the client is constructed, then
   * `https://api.pixellab.ai/v2`.
   */
  baseUrl?: string
  /** A `fetch`-shaped function every request goes through; the global fetch by default. */
  fetch?: typeof fetch
  /** Retry policy (attempts, per-attempt timeout, backoff sleep) for every request. */
  retry?: RetryOptions
}

export class PixelLabClient {
  readonly baseUrl: string
  private readonly http: RetryingFetch
  /** Set on a view made by `withSignal`; every request carries it. */
  private readonly signal?: AbortSignal

  /**
   * The second argument is either the per-attempt timeout in milliseconds
   * (the original form) or the options object.
   */
  constructor(
    private readonly apiKey: string,
    options: number | PixelLabClientOptions = {},
  ) {
    if (!apiKey) throw new UsageError("PIXELLAB_API_KEY is required")
    const opts = typeof options === "number" ? { retry: { timeoutMs: options } } : options
    this.baseUrl = (opts.baseUrl ?? process.env.PIXELLAB_API_BASE ?? PIXELLAB_DEFAULT_BASE_URL).replace(/\/+$/, "")
    this.http = fetchWithRetry(opts.fetch, { timeoutMs: DEFAULT_TIMEOUT_MS, ...opts.retry })
  }

  /**
   * The same client with every request cancelled by `signal`: an abort stops
   * the request in flight, skips any retry, and rejects with the signal's
   * reason. The original client is unchanged.
   */
  withSignal(signal: AbortSignal | undefined): this {
    return withSignal(this, signal)
  }

  /**
   * One HTTP exchange with this client's signal. A failure before a status
   * arrives (refused connection, timeout, a body that broke off) becomes a
   * `ProviderError` with the original as `cause`; the caller's own abort
   * rejects with the signal's reason instead.
   */
  private async exchange<T>(label: string, url: string, init: RetryInit, read: (res: Response) => Promise<T>): Promise<{ res: Response; body: T }> {
    try {
      const res = await this.http(url, { ...init, ...(this.signal ? { signal: this.signal } : {}) })
      return { res, body: await read(res) }
    } catch (error) {
      throw providerFailure("pixellab", label, error, this.signal)
    }
  }

  /**
   * Retries transport failures, 429, and 5xx; see http.ts for the policy.
   *
   * Every PixelLab POST starts work: a paid generation, an edit, or an import
   * that makes a new object. None of them is safe to send twice, so a POST is
   * non-idempotent unless its caller says otherwise, and is retried only on a
   * 429 or a connection that never opened. GET, PATCH and DELETE set or read
   * state and keep the full retry policy.
   */
  private async request<T>(path: string, init?: RetryInit): Promise<T> {
    assertNoDotSegments("PixelLab", path)
    const auth = this.apiKey.startsWith("Bearer ") ? this.apiKey : `Bearer ${this.apiKey}`
    const label = `${init?.method ?? "GET"} ${path}`
    const { res, body: text } = await this.exchange(label, `${this.baseUrl}${path}`, {
      ...init,
      idempotent: init?.idempotent ?? (init?.method ?? "GET").toUpperCase() !== "POST",
      headers: {
        Authorization: auth,
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    }, (response) => response.text())

    if (!res.ok) {
      // PixelLab's bare 500 for a skeleton-v3 loop on a character with no
      // stored 3D skeleton (a standard base); its MCP names the reason.
      const hint =
        res.status === 500 && text.includes("Failed to start any animation jobs")
          ? "; a skeleton-v3 loop needs a character with a stored 3D skeleton (a v3 base), use mode: \"template\" on a standard one"
          : ""
      throw new PixelLabError(`${init?.method ?? "GET"} ${path} → ${res.status}${hint}${refusalReason(res.status, text)}`, res.status, text)
    }
    if (!text) return {} as T
    return parseJsonBody("pixellab", `${label} returned invalid JSON`, text) as T
  }

  async balance(): Promise<Balance> {
    const raw = validateResponse(BalanceResponseSchema, await this.request<unknown>("/balance"), "balance")
    return {
      usd: raw.credits?.usd ?? 0,
      generations: raw.subscription?.generations ?? 0,
      total: raw.subscription?.total ?? 0,
      plan: raw.subscription?.plan ?? "unknown",
    }
  }

  /**
   * `GET /pro-flash/cost`: PixelLab's own quote for one Pro Flash job, split
   * into the first image and the v3 rotations. Free, and provisional by
   * PixelLab's own description; the billed amount on the finished job is
   * the real one. The response schema is undocumented (`{}` in the spec),
   * so this reads it leniently: a total if one is given, else the sum of
   * the parts, and refuses an answer with no number in it.
   */
  async proFlashCost(args: {
    operation: ProFlashCostOperation
    width: number
    height: number
    /** Character and object quotes only; PixelLab's default is 8. */
    nDirections?: number
  }): Promise<ProFlashQuote> {
    const query = new URLSearchParams({ operation: args.operation, width: String(args.width), height: String(args.height) })
    if (args.nDirections !== undefined) query.set("n_directions", String(args.nDirections))
    return parseProFlashQuote(await this.request<unknown>(`/pro-flash/cost?${query}`))
  }

  /**
   * Square objects that persist indefinitely.
   *
   * `size` and `styleImages` are mutually exclusive at the API level: when style
   * images are supplied the largest one dictates the output size. So style
   * references must already be at the target resolution; a 128px reference
   * silently produces 128px output and a different candidate count.
   */
  async create1Direction(args: {
    description: string
    size?: number
    view?: string
    styleImages?: ResolvedStyleImage[]
    itemDescriptions?: string[]
    targetPalette?: TargetPaletteArg
  }): Promise<{ object_id: string; status: string; n_frames: number; background_job_id: string }> {
    const body: Record<string, unknown> = { description: args.description }
    if (args.styleImages?.length) {
      body.style_images = args.styleImages.map(({ base64, format }) => ({
        type: "base64",
        base64,
        format,
      }))
    } else if (args.size != null) {
      body.size = args.size
    }
    if (args.view) body.view = args.view
    if (args.itemDescriptions?.length) body.item_descriptions = args.itemDescriptions
    Object.assign(body, targetPaletteBody(args.targetPalette))
    const raw = await this.request<unknown>("/create-1-direction-object", {
      method: "POST",
      body: JSON.stringify(body),
    })
    const parsed = validateResponse(ObjectSubmitSchema, raw, "create-1-direction-object")
    return parsed
  }

  /**
   * Arbitrary width x height. Returns a single result, no selection step.
   *
   * These AUTO-DELETE AFTER 8 HOURS, so `fetch` must run in the same session as
   * `submit`. The pipeline warns when a map-object entry is older than that.
   */
  async createMapObject(args: {
    description: string
    width: number
    height: number
    view?: string
    outline?: string
    shading?: string
    detail?: string
    /** A PNG to start from, and how strongly it holds (1-999; the API default is 300). */
    initImage?: Base64Image
    initImageStrength?: number
    seed?: number
    /**
     * Style matching: the scene the object should match, and where in it
     * the object is drawn. PixelLab requires the scene whenever inpainting
     * is sent, so the two travel together.
     */
    scene?: {
      image: Base64Image
      placement: { type: "oval" | "rectangle"; fraction: number } | { type: "mask"; mask: Base64Image }
    }
  }): Promise<{ object_id: string; status: string; background_job_id: string }> {
    const body: Record<string, unknown> = {
      description: args.description,
      image_size: { width: args.width, height: args.height },
    }
    if (args.view) body.view = args.view
    if (args.outline) body.outline = args.outline
    if (args.shading) body.shading = args.shading
    if (args.detail) body.detail = args.detail
    if (args.initImage) {
      body.init_image = { type: "base64", base64: args.initImage.base64, format: args.initImage.format }
      if (args.initImageStrength != null) body.init_image_strength = args.initImageStrength
    }
    if (args.seed != null) body.seed = args.seed
    if (args.scene) {
      const encode = (image: Base64Image) => ({ type: "base64", base64: image.base64, format: image.format })
      const placement = args.scene.placement
      body.background_image = encode(args.scene.image)
      body.inpainting = placement.type === "mask"
        ? { type: "mask", mask_image: encode(placement.mask) }
        : { type: placement.type, fraction: placement.fraction }
    }
    return validateResponse(
      MapSubmitSchema,
      await this.request<unknown>("/map-objects", { method: "POST", body: JSON.stringify(body) }),
      "create map object",
    )
  }

  /**
   * Draws a whole tile set in one call: many variations, or a connectable
   * set when `tileFeature` is given.
   *
   * `styleImages` here is NOT the shape `create-1-direction-object` uses.
   * TilesProStyleImage is flat, `{base64, width, height}` with all three
   * required, where 1dir wants `{type, base64, format}`. Confirmed against
   * the OpenAPI schema; sending 1dir's shape is rejected as an extra field.
   *
   * Passing style images also makes the API ignore `tileType` and `tileView`
   * and copy the reference's tile geometry instead.
   */
  async createTilesPro(args: {
    description: string
    tileSize?: number
    tileHeight?: number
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
    /** A materials-layout building kit: `gable` or `round` roof edges. */
    roofProfile?: string
    /** A `tileset` feature: plateau height in pixels (0-12), and how the drop spreads (0-2). */
    elevation?: number
    stepSlope?: number
    /** A `tileset` feature: how far the border meanders (0-0.3), and which meander. */
    boundaryAmplitude?: number
    boundarySeed?: number
    outlineMode?: string
    seed?: number
    styleImages?: { base64: string; width: number; height: number }[]
    targetPalette?: TargetPaletteArg
  }): Promise<{ tile_id: string; background_job_id: string; status: string }> {
    const body: Record<string, unknown> = { description: args.description }
    if (args.tileSize != null) body.tile_size = args.tileSize
    if (args.tileHeight != null) body.tile_height = args.tileHeight
    if (args.tileType) body.tile_type = args.tileType
    if (args.tileView) body.tile_view = args.tileView
    if (args.tileViewAngle != null) body.tile_view_angle = args.tileViewAngle
    if (args.tileDepthRatio != null) body.tile_depth_ratio = args.tileDepthRatio
    if (args.tileFlatTopPx != null) body.tile_flat_top_px = args.tileFlatTopPx
    if (args.obliqueLean != null) body.oblique_lean = args.obliqueLean
    if (args.tileFeature) body.tile_feature = args.tileFeature
    if (args.buildingWallTiles != null) body.building_wall_tiles = args.buildingWallTiles
    if (args.buildingLayout) body.building_layout = args.buildingLayout
    if (args.buildingWallDescription) body.building_wall_description = args.buildingWallDescription
    if (args.buildingFloorDescription) body.building_floor_description = args.buildingFloorDescription
    if (args.buildingFloor2Description) body.building_floor2_description = args.buildingFloor2Description
    if (args.buildingWallAngle != null) body.building_wall_angle = args.buildingWallAngle
    if (args.roofProfile) body.roof_profile = args.roofProfile
    if (args.elevation != null) body.elevation = args.elevation
    if (args.stepSlope != null) body.step_slope = args.stepSlope
    if (args.boundaryAmplitude != null) body.boundary_amplitude = args.boundaryAmplitude
    if (args.boundarySeed != null) body.boundary_seed = args.boundarySeed
    if (args.outlineMode) body.outline_mode = args.outlineMode
    if (args.seed != null) body.seed = args.seed
    if (args.styleImages?.length) body.style_images = args.styleImages
    Object.assign(body, targetPaletteBody(args.targetPalette))
    return validateResponse(
      TilesSubmitSchema,
      await this.request<unknown>("/create-tiles-pro", { method: "POST", body: JSON.stringify(body) }),
      "create tiles",
    )
  }

  /** Throws PixelLabError(423) while the set is still drawing; see TilesPro. */
  async getTilesPro(tileId: string): Promise<TilesPro> {
    return validateResponse(
      TilesProSchema,
      await this.request<unknown>(`/tiles-pro/${encodeURIComponent(tileId)}`),
      "get tiles",
    )
  }

  /**
   * `/create-tileset`: two named terrain levels (`lower`/`upper`) and the
   * transition between them, laid out as a Wang corner set. Unlike
   * `/create-tiles-pro`, the descriptions are separate fields the API itself
   * places on the terrain vertex grid, not one prompt it splits by number.
   */
  async createTileset(args: {
    lowerDescription: string
    upperDescription: string
    transitionDescription?: string
    lowerBaseTileId?: string
    upperBaseTileId?: string
    tileSize?: number
    mode?: string
    shapeStyle?: string
    spreadX?: number
    slopeSize?: number
    raggedness?: number
    roundness?: number
    boundaryAmplitude?: number
    boundarySeed?: number
    stepSlope?: number
    connectDiagonals?: boolean
    transitionSize?: number
    view?: string
    outline?: string
    shading?: string
    detail?: string
    seed?: number
    /** `mode: "pro"` only: standard sets take no palette (pixen picks its own colours). */
    targetPalette?: TargetPaletteArg
    /** Standard only: which ragged border `raggedness` draws, 0-99. */
    shapeSeed?: number
    /** Standard only, with a transition size above 0. */
    sideWallThickness?: number
    sideWallPlacement?: number
    /** Standard only: false sends the descriptions as written. */
    enhance?: boolean
    lowerWalkable?: boolean
    upperWalkable?: boolean
    lowerReferenceImage?: Base64Image
    upperReferenceImage?: Base64Image
    transitionReferenceImage?: Base64Image
  }): Promise<{ tileset_id: string; background_job_id: string; status: string }> {
    const body: Record<string, unknown> = {
      lower_description: args.lowerDescription,
      upper_description: args.upperDescription,
    }
    const image = (value: Base64Image) => ({ type: "base64", base64: value.base64, format: value.format })
    if (args.shapeSeed != null) body.shape_seed = args.shapeSeed
    if (args.sideWallThickness != null) body.side_wall_thickness = args.sideWallThickness
    if (args.sideWallPlacement != null) body.side_wall_placement = args.sideWallPlacement
    if (args.enhance != null) body.enhance = args.enhance
    if (args.lowerWalkable != null) body.lower_walkable = args.lowerWalkable
    if (args.upperWalkable != null) body.upper_walkable = args.upperWalkable
    if (args.lowerReferenceImage) body.lower_reference_image = image(args.lowerReferenceImage)
    if (args.upperReferenceImage) body.upper_reference_image = image(args.upperReferenceImage)
    if (args.transitionReferenceImage) body.transition_reference_image = image(args.transitionReferenceImage)
    if (args.transitionDescription) body.transition_description = args.transitionDescription
    if (args.lowerBaseTileId) body.lower_base_tile_id = args.lowerBaseTileId
    if (args.upperBaseTileId) body.upper_base_tile_id = args.upperBaseTileId
    if (args.tileSize != null) body.tile_size = { width: args.tileSize, height: args.tileSize }
    if (args.mode) body.mode = args.mode
    if (args.shapeStyle) body.shape_style = args.shapeStyle
    if (args.spreadX != null) body.spread_x = args.spreadX
    if (args.slopeSize != null) body.slope_size = args.slopeSize
    if (args.raggedness != null) body.raggedness = args.raggedness
    if (args.roundness != null) body.roundness = args.roundness
    if (args.boundaryAmplitude != null) body.boundary_amplitude = args.boundaryAmplitude
    if (args.boundarySeed != null) body.boundary_seed = args.boundarySeed
    if (args.stepSlope != null) body.step_slope = args.stepSlope
    if (args.connectDiagonals != null) body.connect_diagonals = args.connectDiagonals
    if (args.transitionSize != null) body.transition_size = args.transitionSize
    if (args.view) body.view = args.view
    if (args.outline) body.outline = args.outline
    if (args.shading) body.shading = args.shading
    if (args.detail) body.detail = args.detail
    if (args.seed != null) body.seed = args.seed
    if (args.mode === "pro") Object.assign(body, targetPaletteBody(args.targetPalette))
    return validateResponse(
      TilesetSubmitSchema,
      await this.request<unknown>("/create-tileset", { method: "POST", body: JSON.stringify(body) }),
      "create tileset",
    )
  }

  /**
   * `/create-tileset-sidescroller`: a platform set seen from the side. One
   * terrain (`lower_description`, the platform body) and the decorative
   * layer on top of it (`transition_description`); the other side of every
   * edge is empty air, so there is no upper description, mode, view, or
   * shape control. 16 or 32px tiles only. The result is read through
   * `getTileset` like a top-down set.
   */
  async createTilesetSidescroller(args: {
    lowerDescription: string
    transitionDescription?: string
    lowerBaseTileId?: string
    tileSize?: number
    transitionSize?: number
    outline?: string
    shading?: string
    detail?: string
    seed?: number
    /** `standard` (the default, 1 generation) or `pro` (15). */
    mode?: string
    /** Standard only. */
    enhance?: boolean
    platformThickness?: number
    /** Standard only: the surface layer's texture. */
    transitionReferenceImage?: Base64Image
    /** Pro only: the platform body to keep. */
    lowerReferenceImage?: Base64Image
  }): Promise<{ tileset_id: string; background_job_id: string; status: string }> {
    const body: Record<string, unknown> = { lower_description: args.lowerDescription }
    const image = (value: Base64Image) => ({ type: "base64", base64: value.base64, format: value.format })
    if (args.mode) body.mode = args.mode
    if (args.enhance != null) body.enhance = args.enhance
    if (args.platformThickness != null) body.platform_thickness = args.platformThickness
    if (args.transitionReferenceImage) body.transition_reference_image = image(args.transitionReferenceImage)
    if (args.lowerReferenceImage) body.lower_reference_image = image(args.lowerReferenceImage)
    if (args.transitionDescription) body.transition_description = args.transitionDescription
    if (args.lowerBaseTileId) body.lower_base_tile_id = args.lowerBaseTileId
    if (args.tileSize != null) body.tile_size = { width: args.tileSize, height: args.tileSize }
    if (args.transitionSize != null) body.transition_size = args.transitionSize
    if (args.outline) body.outline = args.outline
    if (args.shading) body.shading = args.shading
    if (args.detail) body.detail = args.detail
    if (args.seed != null) body.seed = args.seed
    return validateResponse(
      TilesetSubmitSchema,
      await this.request<unknown>("/create-tileset-sidescroller", { method: "POST", body: JSON.stringify(body) }),
      "create sidescroller tileset",
    )
  }

  /**
   * Throws PixelLabError(423) while the set is still drawing; see Tileset.
   * Serves top-down and sidescroller sets alike.
   */
  async getTileset(tilesetId: string): Promise<{ tileset: Tileset; usage: PixelLabUsage | null; metadata: TilesetMetadata }> {
    const res = await validateResponse(
      TilesetGetSchema,
      await this.request<unknown>(`/tilesets/${encodeURIComponent(tilesetId)}`),
      "get tileset",
    )
    return {
      tileset: res.tileset,
      usage: res.usage ?? null,
      metadata: {
        terrainIds: res.metadata?.terrain_ids ?? {},
        view: res.metadata?.view ?? null,
      },
    }
  }

  /** A single standalone isometric tile — no connectable set, no candidates. */
  async createIsometricTile(args: {
    description: string
    imageWidth?: number
    imageHeight?: number
    tileSize?: number
    tileShape?: string
    outline?: string
    shading?: string
    detail?: string
    /** A PNG to start from, and how strongly it holds (1-999; the API default is 300). */
    initImage?: Base64Image
    initImageStrength?: number
    seed?: number
  }): Promise<{ tile_id: string; background_job_id: string; status: string }> {
    const body: Record<string, unknown> = { description: args.description }
    if (args.imageWidth != null && args.imageHeight != null) {
      body.image_size = { width: args.imageWidth, height: args.imageHeight }
    }
    if (args.tileSize != null) body.isometric_tile_size = args.tileSize
    if (args.tileShape) body.isometric_tile_shape = args.tileShape
    if (args.outline) body.outline = args.outline
    if (args.shading) body.shading = args.shading
    if (args.detail) body.detail = args.detail
    if (args.initImage) {
      body.init_image = { type: "base64", base64: args.initImage.base64, format: args.initImage.format }
      if (args.initImageStrength != null) body.init_image_strength = args.initImageStrength
    }
    if (args.seed != null) body.seed = args.seed
    return validateResponse(
      IsometricTileSubmitSchema,
      await this.request<unknown>("/create-isometric-tile", { method: "POST", body: JSON.stringify(body) }),
      "create isometric tile",
    )
  }

  /** Throws PixelLabError(423) while the tile is still processing. */
  async getIsometricTile(
    tileId: string,
  ): Promise<{ image: { base64: string; format: string }; usage: PixelLabUsage | null }> {
    const res = await validateResponse(
      IsometricTileGetSchema,
      await this.request<unknown>(`/isometric-tiles/${encodeURIComponent(tileId)}`),
      "get isometric tile",
    )
    return { image: res.image, usage: res.usage ?? null }
  }

  /**
   * `/create-ui-asset`: one composited panel image from a shape template —
   * `pieces` (precise rect/circle/polygon regions on a virtual 0–512
   * editor canvas) and/or named `elements` (auto-positioned scaffolds:
   * button, icon_button, toolbar, tab, panel, window, health_bar, avatar,
   * triangle, pentagon, hexagon, octagon), or neither for a default
   * full-canvas rounded-rect panel. Unlike every other generator here, the
   * result is one flat image with no per-piece sub-regions or nine-slice
   * metadata returned — cropping a `pieces` layout into separate files
   * would be pixelkiln's own local work, not modeled yet.
   */
  async createUiAsset(args: {
    description: string
    width: number
    height: number
    pieces?: UiPiece[]
    elements?: UiElement[]
    styleImage?: Base64Image
    colorPalette?: string
    noBackground?: boolean
    seed?: number
    targetPalette?: TargetPaletteArg
  }): Promise<{ ui_asset_id: string; background_job_id: string; usage: unknown }> {
    const body: Record<string, unknown> = {
      description: args.description,
      image_size: { width: args.width, height: args.height },
    }
    if (args.pieces?.length) body.pieces = args.pieces
    if (args.elements?.length) body.elements = args.elements
    if (args.styleImage) body.style_image = args.styleImage
    if (args.colorPalette) body.color_palette = args.colorPalette
    if (args.noBackground != null) body.no_background = args.noBackground
    if (args.seed != null) body.seed = args.seed
    Object.assign(body, targetPaletteBody(args.targetPalette))
    const res = await validateResponse(
      UiAssetSubmitSchema,
      await this.request<unknown>("/create-ui-asset", { method: "POST", body: JSON.stringify(body) }),
      "create ui asset",
    )
    return { ui_asset_id: res.ui_asset_id, background_job_id: res.background_job_id, usage: res.usage }
  }

  /** `GET /ui-assets/{id}` with everything it reports: kind, elements and their states, 9-slice, and the default split boxes. */
  async getUiAssetDetail(uiAssetId: string): Promise<PixelLabUiAsset> {
    return validateResponse(
      UiAssetDetailSchema,
      await this.request<unknown>(`/ui-assets/${encodeURIComponent(uiAssetId)}`),
      "ui-assets/{id}",
    )
  }

  /**
   * `POST /ui-assets/{id}/split`: cut a template into one UI asset per shape.
   * Free; nothing is generated. A template splits once. Without `boxes` it
   * cuts along the shapes the template was generated from (`split_preview`).
   */
  async splitUiAsset(
    uiAssetId: string,
    boxes?: Array<{ label?: string; x: number; y: number; width: number; height: number }>,
  ): Promise<PixelLabUiPart[]> {
    const res = validateResponse(
      UiSplitResponseSchema,
      await this.request<unknown>(`/ui-assets/${encodeURIComponent(uiAssetId)}/split`, {
        method: "POST",
        body: JSON.stringify(boxes?.length ? { boxes } : {}),
      }),
      "ui-assets/{id}/split",
    )
    return res.elements
  }

  /**
   * `POST /ui-assets/states`: draw every listed element in every listed state
   * in one generation, so the set matches. A background job; the 202 carries
   * the price (`generations`: 10, 15 or 25 by the size of the grid PixelLab
   * lays out) and is charged when the states are saved.
   */
  async createUiStates(args: {
    elementIds: string[]
    states: Array<{ name: string; description: string }>
    targetPalette?: TargetPaletteArg
  }): Promise<z.output<typeof UiStatesSubmitSchema>> {
    const body: Record<string, unknown> = { element_ids: args.elementIds, states: args.states }
    Object.assign(body, targetPaletteBody(args.targetPalette))
    return validateResponse(
      UiStatesSubmitSchema,
      await this.request<unknown>("/ui-assets/states", { method: "POST", body: JSON.stringify(body) }),
      "ui-assets/states",
    )
  }

  /** `PATCH /ui-assets/{id}`: rename, or set or clear the 9-slice insets. Free. */
  async updateUiAsset(
    uiAssetId: string,
    args: { name?: string; nineSlice?: { left: number; right: number; top: number; bottom: number }; clearNineSlice?: boolean },
  ): Promise<PixelLabUiAsset> {
    const body: Record<string, unknown> = {}
    if (args.name) body.name = args.name
    if (args.nineSlice) body.nine_slice = args.nineSlice
    if (args.clearNineSlice) body.clear_nine_slice = true
    return validateResponse(
      UiAssetDetailSchema,
      await this.request<unknown>(`/ui-assets/${encodeURIComponent(uiAssetId)}`, { method: "PATCH", body: JSON.stringify(body) }),
      "ui-assets/{id}",
    )
  }

  async getUiAsset(uiAssetId: string): Promise<{
    status: string | null
    imageUrl: string | null
    progressPercent: number | null
    etaSeconds: number | null
  }> {
    const res = await validateResponse(
      UiAssetGetSchema,
      await this.request<unknown>(`/ui-assets/${encodeURIComponent(uiAssetId)}`),
      "get ui asset",
    )
    return {
      status: res.status,
      imageUrl: res.image_url ?? null,
      progressPercent: res.progress_percent ?? null,
      etaSeconds: res.eta_seconds ?? null,
    }
  }

  /**
   * Synchronous single-image generation. Returns the PNG inline rather than a
   * job id, and is the only endpoint that honours a forced palette;
   * `color_image` on /map-objects returns a 500 whatever the payload shape.
   */
  async createImagePixflux(args: {
    description: string
    width: number
    height: number
    noBackground?: boolean
    paletteSwatchBase64?: string
    /** A PNG to start from, and how strongly it holds (1-999; the API default is 300). */
    initImage?: Base64Image
    initImageStrength?: number
    /** The style's look, sent only when set: PixelLab's `Outline`, `Shading` and `Detail` enums. */
    outline?: string
    shading?: string
    detail?: string
    /** Camera angle, weakly guiding: side, low top-down or high top-down. */
    view?: string
    /** How closely to follow the description, 1 to 20; the API default is 8. */
    textGuidanceScale?: number
    /** The subject's facing and isometric view, both weakly guiding. */
    direction?: string
    isometric?: boolean
    /** How the background is cut away when `noBackground` is on; the API default is simple. */
    backgroundRemoval?: "simple" | "complex"
    seed?: number
  }): Promise<{ png: Buffer; usage: unknown }> {
    const body: Record<string, unknown> = {
      description: args.description,
      image_size: { width: args.width, height: args.height },
      no_background: args.noBackground ?? true,
    }
    if (args.paletteSwatchBase64) {
      body.color_image = { type: "base64", base64: args.paletteSwatchBase64, format: "png" }
    }
    if (args.initImage) {
      body.init_image = { type: "base64", base64: args.initImage.base64, format: args.initImage.format }
      if (args.initImageStrength != null) body.init_image_strength = args.initImageStrength
    }
    if (args.outline) body.outline = args.outline
    if (args.shading) body.shading = args.shading
    if (args.detail) body.detail = args.detail
    if (args.view) body.view = args.view
    if (args.textGuidanceScale != null) body.text_guidance_scale = args.textGuidanceScale
    if (args.direction) body.direction = args.direction
    if (args.isometric) body.isometric = true
    if (args.backgroundRemoval) {
      body.background_removal_task = args.backgroundRemoval === "complex" ? "remove_complex_background" : "remove_simple_background"
    }
    if (args.seed != null) body.seed = args.seed

    const res = validateResponse(
      PixfluxResponseSchema,
      await this.request<unknown>("/create-image-pixflux", {
        method: "POST",
        body: JSON.stringify(body),
      }),
      "create pixflux image",
    )
    const b64 = res.image.base64
    return { png: Buffer.from(b64, "base64"), usage: res.usage }
  }

  async getObject(objectId: string): Promise<PixelLabObject> {
    return validateResponse(
      PixelLabObjectSchema,
      await this.request<unknown>(`/objects/${encodeURIComponent(objectId)}`),
      "get object",
    )
  }

  /**
   * A standalone object with no skeleton, one call draws the south sprite
   * (or takes the author's) and rotates it with v3 — the character
   * pro-flash pattern, minus `template_id` (objects have no skeleton) and
   * with a real `n_directions` choice (1 or 8, character pro-flash is
   * always 8). Async only: `/create-object-pro-flash` has no sync response.
   */
  async createObjectProFlash(args: {
    description: string
    directions: 1 | 8
    size: number
    view?: string
    seed?: number
    reference?: Base64Image
    styleReference?: Base64Image
    styleReferenceSize?: { width: number; height: number }
    styleTraits?: { palette?: boolean; outline?: boolean; detail?: boolean; shading?: boolean }
    /** An owned image already holding the reference's exact pixels, sent instead of uploading them. */
    sourceImageId?: string
    targetPalette?: TargetPaletteArg
  }): Promise<{ object_id: string; background_job_id: string; usage?: PixelLabUsage | null }> {
    const encode = (image: Base64Image) => ({ type: "base64", base64: image.base64, format: image.format })
    const traits = args.styleTraits
    const body: Record<string, unknown> = {
      description: args.description,
      n_directions: args.directions,
      ...(args.sourceImageId
        ? { source_image_id: args.sourceImageId }
        : args.reference ? { first_frame: encode(args.reference) } : { image_size: { width: args.size, height: args.size } }),
      ...(args.view ? { view: args.view } : {}),
      ...(args.seed != null ? { seed: args.seed } : {}),
      ...(args.styleReference && args.styleReferenceSize
        ? {
            style_image: { image: encode(args.styleReference), size: args.styleReferenceSize },
            ...(traits
              ? {
                  style_options: {
                    ...(traits.palette !== undefined ? { color_palette: traits.palette } : {}),
                    ...(traits.outline !== undefined ? { outline: traits.outline } : {}),
                    ...(traits.detail !== undefined ? { detail: traits.detail } : {}),
                    ...(traits.shading !== undefined ? { shading: traits.shading } : {}),
                  },
                }
              : {}),
          }
        : {}),
      ...targetPaletteBody(args.targetPalette),
    }
    return validateResponse(
      ObjectProSubmitSchema,
      await this.request<unknown>("/create-object-pro-flash", { method: "POST", body: JSON.stringify(body) }),
      "create-object-pro-flash",
    )
  }

  /** A text edit of an existing object, applied to its whole rotation set and stored as a sibling. Always inherits the parent's exact canvas — no size override exists on this endpoint. */
  async createObjectProState(args: { objectId: string; editDescription: string; stateName?: string; seed?: number; targetPalette?: TargetPaletteArg }): Promise<{ object_id: string; background_job_id: string; usage?: PixelLabUsage | null }> {
    const raw = await this.request<unknown>(`/objects/${encodeURIComponent(args.objectId)}/states`, {
      method: "POST",
      body: JSON.stringify({
        edit_description: args.editDescription,
        ...(args.stateName ? { state_name: args.stateName } : {}),
        ...(args.seed != null ? { seed: args.seed } : {}),
        ...targetPaletteBody(args.targetPalette),
      }),
    })
    return validateResponse(ObjectProSubmitSchema, raw, "create object state")
  }

  /**
   * One direction of one object's animation. Unlike character animation,
   * this endpoint's own `replace_existing` flag regenerates an
   * already-animated direction directly (character has no such flag and
   * pixelkiln instead deletes the prior take itself before resubmitting;
   * see `submitCharacter`). A 1-direction object must not receive
   * `directions` at all -- the API 400s if it does.
   */
  async animateObject(args: {
    objectId: string
    directions: 1 | 8
    direction: string
    animationDescription?: string
    animationGroupId?: string
    displayName?: string
    mode: "v3" | "pro"
    frameCount?: number
    keepFirstFrame?: boolean
    startFrame?: Base64Image
    endFrame?: Base64Image
    enhancePrompt?: boolean
    replaceExisting?: boolean
    /** `mode: "pro"` only: the v3 animation takes no palette. */
    targetPalette?: TargetPaletteArg
  }): Promise<{ animation_group_id: string; object_id: string; mode: string; frame_count: number; submissions: { direction: string; status: string; background_job_id: string | null; animation_id: string | null }[]; usage?: PixelLabUsage | null }> {
    const encode = (image: Base64Image) => ({ type: "base64", base64: image.base64, format: image.format })
    const body: Record<string, unknown> = {
      mode: args.mode,
      ...(args.directions === 8 ? { directions: [args.direction] } : {}),
      ...(args.animationDescription ? { animation_description: args.animationDescription } : {}),
      ...(args.animationGroupId ? { animation_group_id: args.animationGroupId } : {}),
      ...(args.displayName ? { display_name: args.displayName } : {}),
      ...(args.frameCount != null ? { frame_count: args.frameCount } : {}),
      ...(args.keepFirstFrame === false ? { keep_first_frame: false } : {}),
      ...(args.startFrame ? { custom_start_frame: encode(args.startFrame) } : {}),
      ...(args.endFrame ? { end_frame: encode(args.endFrame) } : {}),
      ...(args.enhancePrompt ? { enhance_prompt: true } : {}),
      ...(args.replaceExisting ? { replace_existing: true } : {}),
      ...(args.mode === "pro" ? targetPaletteBody(args.targetPalette) : {}),
    }
    const raw = await this.request<unknown>(`/objects/${encodeURIComponent(args.objectId)}/animations`, {
      method: "POST",
      body: JSON.stringify(body),
    })
    return validateResponse(AnimateObjectSubmitSchema, raw, "animate object")
  }

  async getMapObject(objectId: string): Promise<MapObject> {
    return validateResponse(
      MapObjectSchema,
      await this.request<unknown>(`/map-objects/${encodeURIComponent(objectId)}`),
      "get map object",
    )
  }

  async listObjects(limit = 50, offset = 0): Promise<{ objects: PixelLabObject[]; total: number }> {
    return validateResponse(
      ObjectListSchema,
      await this.request<unknown>(`/objects?limit=${limit}&offset=${offset}`),
      "list objects",
    )
  }

  /** Walks the whole account. Used by `adopt` to reconcile orphaned objects. */
  async *iterateObjects(pageSize = 100): AsyncGenerator<PixelLabObject> {
    let offset = 0
    for (;;) {
      const page = await this.listObjects(pageSize, offset)
      for (const obj of page.objects) yield obj
      offset += page.objects.length
      if (page.objects.length === 0 || offset >= page.total) return
    }
  }

  /**
   * Promotes chosen candidates to standalone objects, each with its own id.
   * The review parent survives until nothing is left in it, so the returned
   * `created_object_ids`, not the parent id, is what should be recorded.
   */
  async selectFrames(
    objectId: string,
    indices: number[],
    commonTag?: string,
  ): Promise<{ created_object_ids?: string[] }> {
    const raw = await this.request<unknown>(`/objects/${encodeURIComponent(objectId)}/select-frames`, {
      method: "POST",
      body: JSON.stringify(commonTag ? { indices, common_tag: commonTag } : { indices }),
    })
    return validateResponse(SelectFramesSchema, raw, "select frames")
  }

  /**
   * Irreversible. Only reached via `purge`, behind an explicit confirmation.
   * PixelLab can answer 200 with `success: false` (an object a dismissed
   * review already removed came back `"error": "Object not found"`), so the
   * body is checked, not only the status.
   */
  async deleteObject(objectId: string): Promise<unknown> {
    return deleteSucceeded(await this.request<unknown>(`/objects/${encodeURIComponent(objectId)}`, { method: "DELETE" }), `DELETE /objects/${objectId}`)
  }

  dismissReview(objectId: string): Promise<unknown> {
    return this.request(`/objects/${encodeURIComponent(objectId)}/dismiss-review`, { method: "POST" })
  }

  /** Free and synchronous. Replaces the full tag set, so include tags you want to keep. */
  setTags(objectId: string, tags: string[]): Promise<unknown> {
    return this.request(`/objects/${encodeURIComponent(objectId)}/tags`, { method: "PATCH", body: JSON.stringify({ tags }) })
  }

  /**
   * A base character. Standard mode picks the 4- or 8-direction template
   * endpoint; v3 and pro have their own and always draw 8. Every one answers
   * at once with the character id and a background job.
   *
   * A `reference` is the author's own sprite: standard takes one per
   * direction and draws the rest, v3 rotates the south one, and pro
   * switches to its rotate method for it. A `styleReference` is pro's style
   * anchor; the other engines have no such input.
   */
  async createCharacter(args: {
    mode: "standard" | "v3" | "pro" | "pro-flash"
    description: string
    size: number
    directions: 4 | 8
    view?: string
    template: string
    outline?: string
    shading?: string
    detail?: string
    seed?: number
    noBackground?: boolean
    paletteSwatchBase64?: string
    proportions?: CharacterProportions
    textGuidanceScale?: number
    isometric?: boolean
    reference?: Partial<Record<string, Base64Image>>
    styleReference?: Base64Image
    /** v3 only. */
    enhancePrompt?: boolean
    /** pro only: a concept image the design is seeded from. */
    concept?: Base64Image
    /** pro only: one of the account's 8-direction characters as the style anchor. */
    styleCharacterId?: string
    /** pro-flash only: the style image's native size, and which traits it lends. */
    styleReferenceSize?: { width: number; height: number }
    styleTraits?: { palette?: boolean; outline?: boolean; detail?: boolean; shading?: boolean }
    /** pro-flash only: an owned image already holding the south sprite's exact pixels, sent instead of uploading them. */
    sourceImageId?: string
    /** `pro` and `pro-flash` only: standard keeps its swatch, and `v3` has no such field. */
    targetPalette?: TargetPaletteArg
  }): Promise<{ character_id: string; background_job_id: string; usage?: PixelLabUsage | null }> {
    const imageSize = { width: args.size, height: args.size }
    const palette = args.paletteSwatchBase64
      ? { color_image: { type: "base64", base64: args.paletteSwatchBase64, format: "png" }, force_colors: true }
      : {}
    const encode = (image: Base64Image) => ({ type: "base64", base64: image.base64, format: image.format })
    const south = args.reference?.south
    let path: string
    let body: Record<string, unknown>
    if (args.mode === "v3") {
      path = "/create-character-v3"
      body = {
        description: args.description,
        image_size: imageSize,
        template_id: args.template,
        no_background: args.noBackground ?? true,
        ...(args.view ? { view: args.view } : {}),
        ...(args.outline ? { outline: args.outline } : {}),
        ...(args.detail ? { detail: args.detail } : {}),
        ...(args.seed != null ? { seed: args.seed } : {}),
        ...(south ? { reference_image: encode(south) } : {}),
        ...(args.enhancePrompt ? { enhance_prompt: true } : {}),
      }
    } else if (args.mode === "pro-flash") {
      // One call draws the south sprite (or takes the author's) and rotates
      // it with v3. Style traits only mean something next to a style image.
      path = "/create-character-pro-flash"
      const traits = args.styleTraits
      body = {
        description: args.description,
        template_id: args.template,
        n_directions: 8,
        // The author's sprite sets the canvas; a size only applies to text
        // creation. An owned copy of the same sprite is referenced by id.
        ...(args.sourceImageId
          ? { source_image_id: args.sourceImageId }
          : south ? { first_frame: encode(south) } : { image_size: imageSize }),
        ...(args.view ? { view: args.view } : {}),
        ...(args.seed != null ? { seed: args.seed } : {}),
        ...(args.styleReference && args.styleReferenceSize
          ? {
              style_image: { image: encode(args.styleReference), size: args.styleReferenceSize },
              ...(traits
                ? {
                    style_options: {
                      ...(traits.palette !== undefined ? { color_palette: traits.palette } : {}),
                      ...(traits.outline !== undefined ? { outline: traits.outline } : {}),
                      ...(traits.detail !== undefined ? { detail: traits.detail } : {}),
                      ...(traits.shading !== undefined ? { shading: traits.shading } : {}),
                    },
                  }
                : {}),
            }
          : {}),
      }
    } else if (args.mode === "pro") {
      path = "/create-character-pro"
      // Three ways in: rotate the author's sprite, grow a design from a
      // concept image, or draw from text; the last two may anchor their
      // look on a style image or one of the account's characters.
      body = {
        description: args.description,
        image_size: imageSize,
        template_id: args.template,
        no_background: args.noBackground ?? true,
        method: south ? "rotate_character" : args.concept ? "create_from_concept" : "create_with_style",
        ...(args.view ? { view: args.view } : {}),
        ...(args.seed != null ? { seed: args.seed } : {}),
        ...(south ? { reference_image: encode(south) } : args.styleReference ? { reference_image: encode(args.styleReference) } : {}),
        ...(!south && args.concept ? { concept_image: encode(args.concept) } : {}),
        ...(!south && args.styleCharacterId ? { style_character_id: args.styleCharacterId } : {}),
      }
    } else {
      path = args.directions === 4 ? "/create-character-with-4-directions" : "/create-character-with-8-directions"
      body = {
        description: args.description,
        image_size: imageSize,
        template_id: args.template,
        ...(args.view ? { view: args.view } : {}),
        ...(args.outline ? { outline: args.outline } : {}),
        ...(args.shading ? { shading: args.shading } : {}),
        ...(args.detail ? { detail: args.detail } : {}),
        ...(args.seed != null ? { seed: args.seed } : {}),
        ...(args.proportions !== undefined ? { proportions: proportionsPayload(args.proportions) } : {}),
        ...(args.textGuidanceScale !== undefined ? { text_guidance_scale: args.textGuidanceScale } : {}),
        ...(args.isometric !== undefined ? { isometric: args.isometric } : {}),
        ...(args.reference && Object.keys(args.reference).length
          ? { directions: Object.fromEntries(Object.entries(args.reference).flatMap(([direction, image]) => (image ? [[direction, encode(image)]] : []))) }
          : {}),
        ...palette,
      }
    }
    if (args.mode === "pro" || args.mode === "pro-flash") Object.assign(body, targetPaletteBody(args.targetPalette))
    const raw = await this.request<unknown>(path, { method: "POST", body: JSON.stringify(body) })
    return validateResponse(CharacterSubmitSchema, raw, path.slice(1))
  }

  /** A text edit of an existing character, applied to every direction and stored as a sibling. */
  async createCharacterState(args: {
    characterId: string
    editDescription: string
    stateName?: string
    paletteFromReference?: boolean
    canvas?: { width: number; height: number }
    seed?: number
    noBackground?: boolean
    targetPalette?: TargetPaletteArg
    /** The parent bare, as a new character, with its outfit taken apart into items (a second, separately billed job). */
    paperdollBase?: boolean
  }): Promise<{ character_id: string; background_job_id: string; usage?: PixelLabUsage | null }> {
    const raw = await this.request<unknown>("/create-character-state", {
      method: "POST",
      // A paperdoll base is sent as it was measured live (December 2026): an
      // empty edit and nothing else, since PixelLab writes the bare prompt.
      body: JSON.stringify(args.paperdollBase
        ? { character_id: args.characterId, edit_description: "", paperdoll_base: true, no_background: args.noBackground ?? true }
        : {
            character_id: args.characterId,
            edit_description: args.editDescription,
            no_background: args.noBackground ?? true,
            use_color_palette_from_reference: args.paletteFromReference ?? false,
            ...(args.stateName ? { state_name: args.stateName } : {}),
            ...(args.canvas ? { override_frame_size: args.canvas } : {}),
            ...(args.seed != null ? { seed: args.seed } : {}),
            ...targetPaletteBody(args.targetPalette),
          }),
    })
    return validateResponse(CharacterSubmitSchema, raw, "create-character-state")
  }

  /**
   * One animation of one character. Template mode costs a generation per
   * direction and fixes the frame count; skeleton-v3 poses the same template
   * with the skeleton video model (2-4 generations per direction); v3 draws
   * `frameCount` frames from the action text; pixminimax does the same on
   * PixelLab's PixMiniMax engine (a multiple of 4 frames up to 40, the same
   * start/end frames, `keep_first_frame` and `enhance_prompt`, plus its own
   * `subject_description` and `initial_pose` captions); pro is the
   * sequential engine. One job per direction.
   *
   * Every mode but skeleton-v3 goes to `/animate-character`, the path whose
   * shapes were measured live. skeleton-v3 is documented only on
   * `/characters/animations`, which takes the same request and answers with
   * the same job list (plus an `animation_group_id`). With no `template` it
   * animates `actionDescription` as a sentence, 3 to 15 `frameCount` frames
   * written into one 3D motion; measured on a v3 character (8 frames, 64px:
   * 3 generations, frames back at 96x96). `animationGroupId` (skeleton-v3
   * only) adds the directions to an existing animation of the character,
   * drawn from its motion; the group's own name must be sent again as
   * `animationName`, or the group appears renamed.
   */
  async animateCharacter(args: {
    characterId: string
    animationName: string
    actionDescription?: string
    template?: string
    mode: "template" | "skeleton-v3" | "v3" | "pixminimax" | "pro"
    frameCount?: number
    keepFirstFrame?: boolean
    directions: string[]
    seed?: number
    /** Template mode only. */
    textGuidanceScale?: number
    isometric?: boolean
    /** skeleton-v3 only: add these directions to this existing animation instead of making a new one. */
    animationGroupId?: string
    /** v3 and pixminimax: a pose to start from and a pose to reach. */
    startFrame?: Base64Image
    endFrame?: Base64Image
    /** What is being animated, over the character's own description. */
    description?: string
    /** pixminimax only: one noun phrase for what the start frame shows, and the pose it is in. Read off the image when omitted. */
    subjectDescription?: string
    initialPose?: string
    /** Template mode only. */
    outline?: string
    shading?: string
    detail?: string
    /** v3 and pixminimax. */
    enhancePrompt?: boolean
    paletteSwatchBase64?: string
  }): Promise<{ background_job_ids: string[]; directions: string[]; animation_group_id?: string | null; usage?: PixelLabUsage | null }> {
    const encode = (image: Base64Image) => ({ type: "base64", base64: image.base64, format: image.format })
    const endpoint = args.mode === "skeleton-v3" ? "/characters/animations" : "/animate-character"
    // The two text engines that take start/end frames, keep_first_frame and enhance_prompt.
    const custom = args.mode === "v3" || args.mode === "pixminimax"
    const raw = await this.request<unknown>(endpoint, {
      method: "POST",
      body: JSON.stringify({
        character_id: args.characterId,
        animation_name: args.animationName,
        mode: args.mode,
        directions: args.directions,
        ...(args.mode === "skeleton-v3" && args.animationGroupId ? { animation_group_id: args.animationGroupId } : {}),
        ...(args.template ? { template_animation_id: args.template } : {}),
        ...(args.actionDescription ? { action_description: args.actionDescription } : {}),
        ...(args.description ? { description: args.description } : {}),
        // A template fixes its own frame count; v3, pixminimax and a skeleton-v3 sentence take one.
        ...((custom || (args.mode === "skeleton-v3" && !args.template)) && args.frameCount ? { frame_count: args.frameCount } : {}),
        ...(custom && args.keepFirstFrame === false ? { keep_first_frame: false } : {}),
        ...(custom && args.startFrame ? { custom_start_frame: encode(args.startFrame) } : {}),
        ...(custom && args.endFrame ? { end_frame: encode(args.endFrame) } : {}),
        ...(custom && args.enhancePrompt ? { enhance_prompt: true } : {}),
        ...(args.mode === "pixminimax" && args.subjectDescription ? { subject_description: args.subjectDescription } : {}),
        ...(args.mode === "pixminimax" && args.initialPose ? { initial_pose: args.initialPose } : {}),
        ...(args.mode === "template" && args.textGuidanceScale !== undefined ? { text_guidance_scale: args.textGuidanceScale } : {}),
        ...(args.mode === "template" && args.outline ? { outline: args.outline } : {}),
        ...(args.mode === "template" && args.shading ? { shading: args.shading } : {}),
        ...(args.mode === "template" && args.detail ? { detail: args.detail } : {}),
        ...(args.isometric !== undefined ? { isometric: args.isometric } : {}),
        ...(args.paletteSwatchBase64
          ? { color_image: { type: "base64", base64: args.paletteSwatchBase64, format: "png" }, force_colors: true }
          : {}),
        ...(args.seed != null ? { seed: args.seed } : {}),
      }),
    })
    return validateResponse(AnimateSubmitSchema, raw, endpoint.slice(1))
  }

  /**
   * A full-body sprite in, a bust portrait out (or the reverse, unused
   * today). Job-based like a state or `1dir`, not the couple-generations
   * "conversion" the name suggests: the smallest `resultSize` (16px) billed
   * 20 generations live (docs/ENDPOINTS.md, "Characters, measured"), the
   * Pro floor before PixelLab's October 2026 cut put it at 10.
   */
  async createPortraitCharacterPro(args: {
    direction: "portrait_to_character" | "character_to_portrait"
    image: Base64Image
    view?: string
    resultSize?: number
    seed?: number
    targetPalette?: TargetPaletteArg
  }): Promise<{ background_job_id: string; status: string; usage?: PixelLabUsage | null }> {
    const raw = await this.request<unknown>("/portrait-character-pro", {
      method: "POST",
      body: JSON.stringify({
        direction: args.direction,
        image: { type: "base64", base64: args.image.base64, format: args.image.format },
        ...(args.view ? { view: args.view } : {}),
        ...(args.resultSize != null ? { result_size: args.resultSize } : {}),
        ...(args.seed != null ? { seed: args.seed } : {}),
        ...targetPaletteBody(args.targetPalette),
      }),
    })
    return validateResponse(PortraitSubmitSchema, raw, "portrait-character-pro")
  }

  /** Throws PixelLabError(423) while the job is still drawing, like tiles and map objects. */
  async getPortraitCharacterJob(jobId: string): Promise<{ status: string; download_url?: string | null; width?: number | null; height?: number | null }> {
    const raw = await this.request<unknown>(`/portrait-character-pro/${encodeURIComponent(jobId)}`)
    return validateResponse(PortraitJobSchema, raw, "portrait-character-pro/{id}")
  }

  /**
   * Attaches a portrait image to a character record. Synchronous and free
   * (0 generations, live); PixelLab does not link this to
   * `createPortraitCharacterPro` automatically, and `GET /characters/{id}`
   * never grows a portrait field, so this response's `url` is the only place
   * it appears.
   */
  async setCharacterPortrait(characterId: string, image: Base64Image): Promise<{ character_id: string; size: number; url: string; usage?: PixelLabUsage | null }> {
    const raw = await this.request<unknown>(`/characters/${encodeURIComponent(characterId)}/portrait`, {
      method: "POST",
      body: JSON.stringify({ image: { type: "base64", base64: image.base64, format: image.format } }),
    })
    return validateResponse(SetPortraitSchema, raw, "characters/{id}/portrait")
  }

  /**
   * Applies a reference outfit to 2–16 existing frames. Job-based like
   * everything else here, but the completed job returns the result frames
   * inline as base64 (`last_response.quantized_images`), not as storage
   * URLs — the one PixelLab character tool that works this way. A live
   * 2-frame, 92x92 job billed 20 generations (docs/ENDPOINTS.md), before
   * PixelLab's October 2026 Pro cut halved that floor to 10.
   */
  async transferOutfitV2(args: {
    referenceImage: Base64Image & { width: number; height: number }
    frames: (Base64Image & { width: number; height: number })[]
    imageSize: { width: number; height: number }
    seed?: number
    noBackground?: boolean
    additionalInstructions?: string
    targetPalette?: TargetPaletteArg
  }): Promise<{ background_job_id: string; status: string; usage?: PixelLabUsage | null }> {
    const image = (img: Base64Image & { width: number; height: number }) => ({
      image: { type: "base64", base64: img.base64, format: img.format },
      size: { width: img.width, height: img.height },
    })
    const raw = await this.request<unknown>("/transfer-outfit-v2", {
      method: "POST",
      body: JSON.stringify({
        reference_image: image(args.referenceImage),
        frames: args.frames.map(image),
        image_size: args.imageSize,
        ...(args.seed != null ? { seed: args.seed } : {}),
        ...(args.noBackground !== undefined ? { no_background: args.noBackground } : {}),
        ...(args.additionalInstructions ? { additional_instructions: args.additionalInstructions } : {}),
        ...targetPaletteBody(args.targetPalette),
      }),
    })
    return validateResponse(TransferOutfitSubmitSchema, raw, "transfer-outfit-v2")
  }

  async getCharacter(characterId: string): Promise<PixelLabCharacter> {
    const raw = await this.request<unknown>(`/characters/${encodeURIComponent(characterId)}`)
    return validateResponse(CharacterSchema, raw, "characters/{id}")
  }

  async listCharacters(limit = 100, offset = 0): Promise<{ characters: PixelLabCharacter[]; total: number }> {
    const raw = await this.request<unknown>(`/characters?limit=${limit}&offset=${offset}`)
    return validateResponse(CharacterListSchema, raw, "characters")
  }

  async *iterateCharacters(pageSize = 100): AsyncGenerator<PixelLabCharacter> {
    let offset = 0
    for (;;) {
      const page = await this.listCharacters(pageSize, offset)
      for (const character of page.characters) yield character
      offset += page.characters.length
      if (page.characters.length === 0 || offset >= page.total) return
    }
  }

  /**
   * Masked inpaint, PixelLab's `/inpaint-v3` (the endpoint its own docs list
   * first in the Inpaint section, its convention for "reach for this by
   * default"). Exercised live at nine sizes, all returning `last_response.
   * image` as a single `{type, base64, width, height}` (the first shape
   * `pollRevision` in pixellab.ts checks, so no change was ever needed):
   * 32x32 (1024px², billed 20, this adapter's tiering floor) through
   * 256x256 (65536px²) all billed 20 (the tiering wrongly predicts 25 from
   * 1024px² up, see estimate() in pixellab.ts); 288x288 (82944px²) and
   * 320x320 (102400px²) billed 25 — the middle tier is real, just starting
   * far higher than this tiering assumes; 352x352 (123904px²), 384x384
   * (147456px²), and 512x512 (262144px², the tiering ceiling) all billed
   * 40. Both breakpoints are now tightly bracketed: 20->25 in
   * (65536px², 82944px²], 25->40 in (102400px², 123904px²]. Those prices
   * predate PixelLab's October 2026 Pro cut to 10/15/25; `proTierCost`
   * keeps the breakpoints with the new prices.
   * `editImagesV2` below returns the same fields under `images`, plural
   * and array-wrapped, not `image` — do not assume the two endpoints share
   * one response shape. See docs/ENDPOINTS.md and docs/REVISIONS.md for
   * the full shape and cost picture, including what is still unconfirmed.
   *
   * `crop_to_mask` defaults true upstream (confirmed in the schema): PixelLab
   * otherwise blends generated pixels outside the mask edge to "fit
   * naturally," which is the opposite of what a mask boundary is for.
   */
  async inpaintV3(args: {
    description: string
    image: Base64Image
    width: number
    height: number
    maskImage: Base64Image
    noBackground?: boolean
    cropToMask?: boolean
    seed?: number
  }): Promise<{ background_job_id: string; status: string }> {
    const size = { width: args.width, height: args.height }
    const body: Record<string, unknown> = {
      description: args.description,
      inpainting_image: { image: args.image, size },
      mask_image: { image: args.maskImage, size },
    }
    if (args.noBackground != null) body.no_background = args.noBackground
    if (args.cropToMask != null) body.crop_to_mask = args.cropToMask
    if (args.seed != null) body.seed = args.seed
    return validateResponse(
      RevisionJobSubmitSchema,
      await this.request<unknown>("/inpaint-v3", { method: "POST", body: JSON.stringify(body) }),
      "inpaint-v3",
    )
  }

  /**
   * Whole-image edit with no mask, PixelLab's `/edit-images-v2`. `edit_images`
   * takes an array (the endpoint supports editing several images with one
   * instruction); pixelkiln's `revision` model is one parent per child, so
   * this always sends exactly one. Exercised live at its floor size (32x32):
   * billed exactly the 20-generation estimate this adapter borrows from
   * `1dir`, matching `inpaintV3`'s floor exactly. The completed response is
   * `last_response.images`, an *array* of `{type, base64, width, height}` —
   * plural and array-wrapped, unlike `inpaintV3`'s singular `image` above,
   * even though exactly one image is ever sent or expected here.
   */
  async editImagesV2(args: {
    description: string
    image: Base64Image
    width: number
    height: number
    noBackground?: boolean
    seed?: number
  }): Promise<{ background_job_id: string; status: string }> {
    const body: Record<string, unknown> = {
      method: "edit_with_text",
      description: args.description,
      edit_images: [{ image: args.image, width: args.width, height: args.height }],
      image_size: { width: args.width, height: args.height },
    }
    if (args.noBackground != null) body.no_background = args.noBackground
    if (args.seed != null) body.seed = args.seed
    return validateResponse(
      RevisionJobSubmitSchema,
      await this.request<unknown>("/edit-images-v2", { method: "POST", body: JSON.stringify(body) }),
      "edit-images-v2",
    )
  }

  /**
   * PixelLab's Pro image tier, `/generate-image-v2`: 10 to 25 generations by
   * canvas since PixelLab's October 2026 Pro cut, a flat 40 before
   * (docs/ENDPOINTS.md, "Single-image generators, measured"), for real style
   * transfer and non-square canvases up to 792x688, where `pixflux` is
   * limited to 400x400 and no style reference. Like a revision, this hands
   * back a plain background job with no resource of its own; unlike a
   * revision, one call returns several candidate images to pick from (the
   * same 4/16/64-by-size tiering as `1dir`), not a single result. It has run
   * live (a 64x64 call billed 10, October 2026); `pollImagePro` in
   * pixellab.ts still fails loudly rather than guess if `last_response.images`
   * is not the field name.
   *
   * Reference images and a style image (`reference_images`, `style_image` +
   * `style_options`) exist on this endpoint but are not modeled here yet.
   *
   * `targetPalette` is the beta `target_palette` (PixelLab 0.4.130): with
   * `colors`, the image is drawn for them and every result pixel is one of
   * them; `name` ("PICO-8") helps the look; `maxColors` caps the colours in
   * each candidate. Its `smart` flag is not modeled: it is documented as
   * "single images only", and this endpoint returns a grid of candidates
   * below 171px.
   */
  async createImagePro(args: {
    description: string
    width: number
    height: number
    noBackground?: boolean
    seed?: number
    targetPalette?: TargetPaletteArg
  }): Promise<{ background_job_id: string; status: string }> {
    const body: Record<string, unknown> = {
      description: args.description,
      image_size: { width: args.width, height: args.height },
    }
    if (args.noBackground != null) body.no_background = args.noBackground
    if (args.seed != null) body.seed = args.seed
    Object.assign(body, targetPaletteBody(args.targetPalette))
    return validateResponse(
      RevisionJobSubmitSchema,
      await this.request<unknown>("/generate-image-v2", { method: "POST", body: JSON.stringify(body) }),
      "generate-image-v2",
    )
  }

  /**
   * `/create-image-pro-flash`: one native pixel-art image from a
   * description, optionally styled after a style image with per-trait
   * toggles, on the same Pro Flash model `character`/`objectPro` use for
   * their `pro-flash` engine. Sizes run 16 to 256 per side in multiples of 4.
   * A plain background job; `pollRevision`'s generic reader takes the
   * finished image. The response's `source_image_id` is what a Pro Flash
   * character or object can reuse instead of an upload.
   */
  async createImageProFlash(args: {
    description: string
    width: number
    height: number
    noBackground?: boolean
    seed?: number
    styleImage?: { image: Base64Image; width: number; height: number }
    styleTraits?: { palette?: boolean; outline?: boolean; detail?: boolean; shading?: boolean }
    /** Over a style image the palette wins: PixelLab documents that its colours "give way". */
    targetPalette?: TargetPaletteArg
  }): Promise<z.output<typeof ProFlashImageSubmitSchema>> {
    const body: Record<string, unknown> = {
      description: args.description,
      image_size: { width: args.width, height: args.height },
    }
    if (args.noBackground != null) body.no_background = args.noBackground
    if (args.seed != null) body.seed = args.seed
    if (args.styleImage) {
      body.style_image = { image: args.styleImage.image, size: { width: args.styleImage.width, height: args.styleImage.height } }
      const traits = args.styleTraits
      if (traits) {
        body.style_options = {
          ...(traits.palette !== undefined ? { color_palette: traits.palette } : {}),
          ...(traits.outline !== undefined ? { outline: traits.outline } : {}),
          ...(traits.detail !== undefined ? { detail: traits.detail } : {}),
          ...(traits.shading !== undefined ? { shading: traits.shading } : {}),
        }
      }
    }
    Object.assign(body, targetPaletteBody(args.targetPalette))
    return validateResponse(
      ProFlashImageSubmitSchema,
      await this.request<unknown>("/create-image-pro-flash", { method: "POST", body: JSON.stringify(body) }),
      "create-image-pro-flash",
    )
  }

  /** `/edit-image-pro-flash`, text method: edit one image at its own size. The canvas never grows or resizes. */
  async editImageProFlash(args: {
    image: Base64Image
    description: string
    noBackground?: boolean
    seed?: number
  }): Promise<z.output<typeof ProFlashImageSubmitSchema>> {
    const body: Record<string, unknown> = { image: args.image, method: "text", description: args.description }
    if (args.noBackground != null) body.no_background = args.noBackground
    if (args.seed != null) body.seed = args.seed
    return validateResponse(
      ProFlashImageSubmitSchema,
      await this.request<unknown>("/edit-image-pro-flash", { method: "POST", body: JSON.stringify(body) }),
      "edit-image-pro-flash",
    )
  }

  /**
   * `/inpaint-image-pro-flash`: replace only the white pixels of a same-size
   * black/white mask, keeping everything else exactly. `Modify current
   * layer` (the endpoint's default) returns the full composite.
   */
  async inpaintImageProFlash(args: {
    image: Base64Image
    maskImage: Base64Image
    description: string
    noBackground?: boolean
    seed?: number
  }): Promise<z.output<typeof ProFlashImageSubmitSchema>> {
    const body: Record<string, unknown> = { image: args.image, mask_image: args.maskImage, description: args.description }
    if (args.noBackground != null) body.no_background = args.noBackground
    if (args.seed != null) body.seed = args.seed
    return validateResponse(
      ProFlashImageSubmitSchema,
      await this.request<unknown>("/inpaint-image-pro-flash", { method: "POST", body: JSON.stringify(body) }),
      "inpaint-image-pro-flash",
    )
  }

  /**
   * `/image-to-pixelart-pro-flash`: a photo, painting, or render in, pixel
   * art out, with no size to pass: PixelLab detects the native pixel scale
   * and picks the output size (a 256x256 render came back 108x109). The
   * result is opaque, on a near-white background. A flat 6 generations, billed exactly that live
   * in October 2026. Sources over 2048px on the longer side are scaled down
   * upstream. The finished job carries the image at `last_response.images[0]`.
   */
  async imageToPixelartProFlash(args: {
    image: Base64Image
    description?: string
    seed?: number
  }): Promise<z.output<typeof ProFlashImageSubmitSchema>> {
    const body: Record<string, unknown> = { image: args.image }
    if (args.description) body.description = args.description
    if (args.seed != null) body.seed = args.seed
    return validateResponse(
      ProFlashImageSubmitSchema,
      await this.request<unknown>("/image-to-pixelart-pro-flash", { method: "POST", body: JSON.stringify(body) }),
      "image-to-pixelart-pro-flash",
    )
  }

  /**
   * `/generate-ui-v2` ("Generate UI (Pro)"): one UI element (a button, a
   * health bar, an inventory slot, a dialogue box) from a description,
   * guided by an optional concept image and a natural-language color
   * palette. A plain background job; unlike `/create-ui-asset` there is no
   * piece/element layout, and sizes start at 16px instead of 192. Its
   * completed shape came back as a list of candidates on a live
   * 32x32 call (64 of them, billed 10); `pollUiElement` still reads it
   * defensively.
   */
  async generateUiV2(args: {
    description: string
    width: number
    height: number
    conceptImage?: { image: Base64Image; width: number; height: number }
    colorPalette?: string
    noBackground?: boolean
    seed?: number
    targetPalette?: TargetPaletteArg
  }): Promise<{ background_job_id: string; status: string }> {
    const body: Record<string, unknown> = {
      description: args.description,
      image_size: { width: args.width, height: args.height },
    }
    if (args.conceptImage) {
      body.concept_image = {
        image: args.conceptImage.image,
        size: { width: args.conceptImage.width, height: args.conceptImage.height },
      }
    }
    if (args.colorPalette) body.color_palette = args.colorPalette
    if (args.noBackground != null) body.no_background = args.noBackground
    if (args.seed != null) body.seed = args.seed
    Object.assign(body, targetPaletteBody(args.targetPalette))
    return validateResponse(
      RevisionJobSubmitSchema,
      await this.request<unknown>("/generate-ui-v2", { method: "POST", body: JSON.stringify(body) }),
      "generate-ui-v2",
    )
  }

  /**
   * `/reduce-colors`, PixelLab's "Cleanup" tier: quantize one image, or
   * several same-size frames together onto ONE shared palette, synchronously
   * — no `background_job_id`, the result comes back in this same response,
   * like `createImagePixflux`. Passing every frame of an animation (or every
   * direction of a character) in one call is the endpoint's whole point:
   * frames quantized separately drift onto different palettes. The schema's
   * own response example is dollar-denominated (`usage: {type: "usd", usd:
   * 0.02}`), which — matching this codebase's repeated experience with
   * PixelLab's documented-vs-billed cost mismatches (`isometricTile`,
   * `objectPro`) — did not hold: confirmed live against a Tier 2 account at
   * exactly 0.1 generations for a 32x32 source (docs/REVISIONS.md).
   * `numColors` and `paletteImage` are mutually exclusive upstream; the
   * manifest schema already enforces that before this is ever called.
   */
  async reduceColors(args: {
    /** One image, or `images` for a frame set quantized together. */
    image?: Base64Image
    images?: Base64Image[]
    numColors?: number
    paletteImage?: Base64Image
    dithering?: "none" | "2x2" | "4x4" | "8x8"
    ditheringStrength?: number
  }): Promise<{ png: Buffer; pngs: Buffer[]; paletteStripPng: Buffer; nColors: number; usage: unknown }> {
    const images = cleanupImages(args, "reduce-colors")
    const body: Record<string, unknown> = { images }
    if (args.numColors != null) body.num_colors = args.numColors
    if (args.paletteImage) body.palette_image = args.paletteImage
    if (args.dithering) body.dithering = args.dithering
    if (args.ditheringStrength != null) body.dithering_strength = args.ditheringStrength
    const res = validateResponse(
      ReduceColorsResponseSchema,
      await this.request<unknown>("/reduce-colors", { method: "POST", body: JSON.stringify(body) }),
      "reduce-colors",
    )
    const pngs = cleanupResults(res.images, images.length, "reduce-colors")
    return {
      png: pngs[0]!,
      pngs,
      paletteStripPng: Buffer.from(res.palette.base64, "base64"),
      nColors: res.n_colors,
      usage: res.usage,
    }
  }

  /**
   * `/correct-pixelart`, PixelLab's "Cleanup" tier: sharpen edges and drop
   * stray pixels without resizing, synchronously — same shape as
   * `reduceColors` above, no background job, and likewise corrects several
   * same-size frames together when given `images`. Cost is confirmed live
   * at 0.1 generations for a 32x32 source, not the schema's own
   * dollar-denominated example (`usage: {type: "usd", usd: 0.02}`).
   */
  async correctPixelart(args: {
    image?: Base64Image
    images?: Base64Image[]
    strength?: number
  }): Promise<{ png: Buffer; pngs: Buffer[]; usage: unknown }> {
    const images = cleanupImages(args, "correct-pixelart")
    const body: Record<string, unknown> = { images }
    if (args.strength != null) body.strength = args.strength
    const res = validateResponse(
      CorrectPixelartResponseSchema,
      await this.request<unknown>("/correct-pixelart", { method: "POST", body: JSON.stringify(body) }),
      "correct-pixelart",
    )
    const pngs = cleanupResults(res.images, images.length, "correct-pixelart")
    return { png: pngs[0]!, pngs, usage: res.usage }
  }

  /**
   * `/remove-background`: a transparent PNG from one pixel-art image,
   * synchronously, like the rest of the Cleanup tier. The API takes at most
   * 400x400 worth of area, one image per call. `simple` is faster and suits
   * flat backgrounds; `complex` is slower and handles detailed edges. The
   * schema's response example is dollar-denominated (`usd: 0.01`); the
   * subscription cost measured 1 generation (docs/ENDPOINTS.md), and the
   * default `simple` task is the one measured.
   */
  async removeBackground(args: {
    image: Base64Image
    width: number
    height: number
    task?: "simple" | "complex"
    text?: string
    seed?: number
  }): Promise<{ png: Buffer; usage: unknown }> {
    const body: Record<string, unknown> = { image: args.image, image_size: { width: args.width, height: args.height } }
    if (args.task) body.background_removal_task = args.task === "complex" ? "remove_complex_background" : "remove_simple_background"
    if (args.text) body.text = args.text
    if (args.seed != null) body.seed = args.seed
    const res = validateResponse(
      RemoveBackgroundResponseSchema,
      await this.request<unknown>("/remove-background", { method: "POST", body: JSON.stringify(body) }),
      "remove-background",
    )
    return { png: Buffer.from(res.image.base64, "base64"), usage: res.usage }
  }

  /**
   * `/normal-map` (PixelLab 0.4.130): the normal map of a sprite, so a game
   * engine can light it. RGB is the way each pixel faces, alpha is 255 where
   * the sprite shows and 0 elsewhere, at the input's size. An animation goes
   * as one horizontal strip of `frames` equal frames (up to 32, each 8 to 512
   * px per side) and comes back as a strip, planned once on the first frame
   * so the light stays steady. `opengl` (the default) is green up, for
   * Godot, Unity, and Phaser; `directx` is green down, for Unreal. A
   * background job whose map is `last_response.image`; 0.5 generation,
   * charged only when the map is delivered.
   */
  async normalMap(args: {
    image: Base64Image
    frames?: number
    convention?: NormalMapConvention
    shape?: NormalMapShape
    /** `lite` (the API default, 0.1 generation) or `pro` (0.5): pro plans each part's shape and depth. */
    mode?: NormalMapMode
    /** What the picture is; left out, PixelLab reads it from the picture. */
    kind?: NormalMapKind
  }): Promise<{ background_job_id: string; status: string }> {
    const body: Record<string, unknown> = { image: args.image }
    if (args.mode) body.mode = args.mode
    if (args.kind) body.kind = args.kind
    if (args.shape?.strength != null) body.strength = args.shape.strength
    if (args.frames != null && args.frames !== 1) body.frames = args.frames
    if (args.convention) body.convention = args.convention
    if (args.shape?.outlineRounding != null) body.outline_rounding = args.shape.outlineRounding
    if (args.shape?.partShapes != null) body.part_shapes = args.shape.partShapes
    if (args.shape?.surfaceDetail != null) body.surface_detail = args.shape.surfaceDetail
    if (args.shape?.detailSoftness != null) body.detail_softness = args.shape.detailSoftness
    return validateResponse(
      RevisionJobSubmitSchema,
      await this.request<unknown>("/normal-map", { method: "POST", body: JSON.stringify(body) }),
      "normal-map",
    )
  }

  /**
   * `/unzoom`: recover native-resolution pixel art from an upscaled image (a
   * 32x32 sprite saved at 512x512). Synchronous like the Cleanup tier.
   * PixelLab's own API overview names this "the most common cause of
   * disappointing output": run it on outside artwork before it becomes a
   * style or reference image. The input must be at least 256x256 and at
   * most 2048x2048 in area, and the result is opaque — transparency is
   * composited onto white before the grid is detected. `quantize` is 0 to
   * auto-detect a palette, -1 to keep every color, or 2-256 for exactly
   * that many.
   */
  async unzoom(args: { image: Base64Image; quantize?: number }): Promise<{
    png: Buffer
    originalSize: { width: number; height: number }
    unzoomedSize: { width: number; height: number }
    zoomFactor: number
    usage: unknown
  }> {
    const body: Record<string, unknown> = { image: args.image }
    if (args.quantize != null) body.quantize = args.quantize
    const res = validateResponse(
      UnzoomResponseSchema,
      await this.request<unknown>("/unzoom", { method: "POST", body: JSON.stringify(body) }),
      "unzoom",
    )
    return {
      png: Buffer.from(res.image.base64, "base64"),
      originalSize: { width: res.original_size.width, height: res.original_size.height },
      unzoomedSize: { width: res.unzoomed_size.width, height: res.unzoomed_size.height },
      zoomFactor: res.zoom_factor_detected,
      usage: res.usage,
    }
  }

  /**
   * `/interpolation-v2` ("Interpolate (Pro)"): generate the in-between
   * frames from one keyframe to another, guided by a short `action`. Unlike
   * `last_frame` on `/animate-with-text-v3`, both ends are required and the
   * frame count is the model's own choice (its docs say "typically 4-8").
   * Output frames are 16 to 128 pixels per side. A plain background job;
   * its completed shape is read defensively by `pollAnimateRevision`.
   */
  async interpolationV2(args: {
    startImage: Base64Image
    endImage: Base64Image
    width: number
    height: number
    action: string
    seed?: number
    noBackground?: boolean
    targetPalette?: TargetPaletteArg
  }): Promise<{ background_job_id: string; status: string }> {
    const size = { width: args.width, height: args.height }
    const body: Record<string, unknown> = {
      start_image: { image: args.startImage, size },
      end_image: { image: args.endImage, size },
      action: args.action,
      image_size: size,
    }
    if (args.seed != null) body.seed = args.seed
    if (args.noBackground != null) body.no_background = args.noBackground
    Object.assign(body, targetPaletteBody(args.targetPalette))
    return validateResponse(
      RevisionJobSubmitSchema,
      await this.request<unknown>("/interpolation-v2", { method: "POST", body: JSON.stringify(body) }),
      "interpolation-v2",
    )
  }

  /**
   * `/edit-animation-v2` ("Edit animation (Pro)"): apply one text edit
   * across every frame of an existing animation at once, so the change
   * stays consistent frame to frame. 2 to 16 frames, but the real ceiling
   * shrinks with frame size because every frame is packed into one grid:
   * 16 at up to 64px, 9 at 65-80px, 4 at 81-256px.
   */
  async editAnimationV2(args: {
    frames: Base64Image[]
    width: number
    height: number
    description: string
    seed?: number
    noBackground?: boolean
    targetPalette?: TargetPaletteArg
  }): Promise<{ background_job_id: string; status: string }> {
    const size = { width: args.width, height: args.height }
    const body: Record<string, unknown> = {
      description: args.description,
      frames: args.frames.map((image) => ({ image, size })),
      image_size: size,
    }
    if (args.seed != null) body.seed = args.seed
    if (args.noBackground != null) body.no_background = args.noBackground
    Object.assign(body, targetPaletteBody(args.targetPalette))
    return validateResponse(
      RevisionJobSubmitSchema,
      await this.request<unknown>("/edit-animation-v2", { method: "POST", body: JSON.stringify(body) }),
      "edit-animation-v2",
    )
  }

  /**
   * `/generate-font-pro`: an 80-glyph pixel font (A-Z, a-z, 0-9, common
   * game-UI punctuation) from a style description, delivered as a glyph
   * atlas PNG plus a ready-to-use `.ttf`. Documented at 25 subscription
   * generations. Poll with `getFontJob`.
   */
  async generateFontPro(args: {
    description: string
    weight: "Bold" | "Regular"
    glyphPx?: 8 | 16 | 32 | 64
    seed?: number
    fontName?: string
  }): Promise<{ background_job_id: string; status: string }> {
    const body: Record<string, unknown> = { description: args.description, weight: args.weight }
    if (args.glyphPx != null) body.glyph_px = args.glyphPx
    if (args.seed != null) body.seed = args.seed
    if (args.fontName) body.font_name = args.fontName
    return validateResponse(
      RevisionJobSubmitSchema,
      await this.request<unknown>("/generate-font-pro", { method: "POST", body: JSON.stringify(body) }),
      "generate-font-pro",
    )
  }

  /**
   * `POST /vfx`: PixelLab's effects artist builds an animated effect from a
   * description, around an optional sprite, and saves it to My effects. With
   * `effectId` it changes that saved effect in place; adding the effect's
   * `conversation` prices the change as a change. A background job whose
   * 202 carries `quoted_generations`; PixelLab bills on delivery, up to
   * twice the quote. A 503 (renderer busy) is retried by the shared policy.
   */
  async createVfx(args: {
    description: string
    artist?: "lite" | "pro"
    sprite?: { base64: string; format: "png" | "gif" }
    /** How many equal frames a PNG strip holds (1-32); a GIF's own frames are used. */
    spriteFrames?: number
    /** How fast the sprite's animation plays (1-60). */
    spriteFps?: number
    effectId?: string
    conversation?: string
    name?: string
    gamePack?: boolean
  }): Promise<z.output<typeof VfxSubmitSchema>> {
    const body: Record<string, unknown> = { description: args.description }
    if (args.artist) body.artist = args.artist
    if (args.sprite) body.sprite = { type: "base64", base64: args.sprite.base64, format: args.sprite.format }
    if (args.sprite && args.spriteFrames != null && args.spriteFrames > 1) body.sprite_frames = args.spriteFrames
    if (args.sprite && args.spriteFps != null) body.sprite_fps = args.spriteFps
    if (args.effectId) body.effect_id = args.effectId
    if (args.conversation) body.conversation = args.conversation
    if (args.name) body.name = args.name
    if (args.gamePack) body.game_pack = true
    return validateResponse(
      VfxSubmitSchema,
      await this.request<unknown>("/vfx", { method: "POST", body: JSON.stringify(body) }),
      "vfx",
    )
  }

  /**
   * `POST /music`: two takes of a song from a style description, instrumental
   * unless lyrics are sent or `autoLyrics` is set. A background job whose 202
   * carries the pending takes and `quoted_generations` (10 for the pair);
   * PixelLab bills when the takes are made. Poll each take with `getMusic`.
   */
  async createMusic(args: {
    style: string
    instrumental?: boolean
    lyrics?: string
    autoLyrics?: boolean
    about?: string
    lengthS?: number
    bpm?: number
    voice?: string
    exclude?: string
    styleWeight?: number
    name?: string
    restyleSongId?: string
  }): Promise<z.output<typeof MusicSubmitSchema>> {
    const body: Record<string, unknown> = { style: args.style }
    if (args.instrumental !== undefined) body.instrumental = args.instrumental
    if (args.lyrics) body.lyrics = args.lyrics
    if (args.autoLyrics) body.auto_lyrics = true
    if (args.about) body.about = args.about
    if (args.lengthS != null) body.length_s = args.lengthS
    if (args.bpm != null) body.bpm = args.bpm
    if (args.voice) body.voice = args.voice
    if (args.exclude) body.exclude = args.exclude
    if (args.styleWeight != null) body.style_weight = args.styleWeight
    if (args.name) body.name = args.name
    if (args.restyleSongId) body.restyle_song_id = args.restyleSongId
    return validateResponse(
      MusicSubmitSchema,
      await this.request<unknown>("/music", { method: "POST", body: JSON.stringify(body) }),
      "music",
    )
  }

  /** `GET /music/{song_id}`: status, then a no-auth MP3 URL and, for a loop, its loop points. */
  async getMusic(songId: string): Promise<PixelLabSong> {
    return validateResponse(SongSchema, await this.request<unknown>(`/music/${encodeURIComponent(songId)}`), "music/{song_id}")
  }

  /**
   * `POST /music/{song_id}/loop`: a finished instrumental song made again so
   * the part between its intro and ending repeats without a seam. Two new
   * takes, each a song with `loop_start_s` and `loop_end_s`; 4 generations.
   */
  async loopMusic(songId: string): Promise<z.output<typeof MusicSubmitSchema>> {
    return validateResponse(
      MusicSubmitSchema,
      await this.request<unknown>(`/music/${encodeURIComponent(songId)}/loop`, { method: "POST", body: "{}" }),
      "music/{song_id}/loop",
    )
  }

  /** `POST /music/improve-style`: a short idea written out as a full style for `createMusic`. Synchronous. */
  async improveMusicStyle(args: { style: string; instrumental?: boolean; bpm?: number }): Promise<{ style: string; usage: unknown }> {
    const body: Record<string, unknown> = { style: args.style }
    if (args.instrumental !== undefined) body.instrumental = args.instrumental
    if (args.bpm != null) body.bpm = args.bpm
    const res = validateResponse(
      ImproveStyleSchema,
      await this.request<unknown>("/music/improve-style", { method: "POST", body: JSON.stringify(body) }),
      "music/improve-style",
    )
    return { style: res.style, usage: res.usage }
  }

  /** `POST /music/lyrics`: two lyric drafts with section tags, for `createMusic`'s `lyrics`. Synchronous. */
  async writeMusicLyrics(topic: string): Promise<{ lyrics: string[]; usage: unknown }> {
    const res = validateResponse(
      WriteLyricsSchema,
      await this.request<unknown>("/music/lyrics", { method: "POST", body: JSON.stringify({ topic }) }),
      "music/lyrics",
    )
    return { lyrics: res.lyrics, usage: res.usage }
  }

  /**
   * `POST /sound-effects`: one clip (WAV) from a description, 0.5 to 30
   * seconds. A background job whose 202 carries the pending clip and
   * `quoted_generations`, priced by length; billed when the clip is made.
   */
  async createSoundEffect(args: { prompt: string; seconds?: number; name?: string }): Promise<z.output<typeof SoundEffectSubmitSchema>> {
    const body: Record<string, unknown> = { prompt: args.prompt }
    if (args.seconds != null) body.seconds = args.seconds
    if (args.name) body.name = args.name
    return validateResponse(
      SoundEffectSubmitSchema,
      await this.request<unknown>("/sound-effects", { method: "POST", body: JSON.stringify(body) }),
      "sound-effects",
    )
  }

  /** `GET /sound-effects/{id}`: status, then a no-auth WAV URL once completed. */
  async getSoundEffect(id: string): Promise<PixelLabSoundEffect> {
    return validateResponse(
      SoundEffectSchema,
      await this.request<unknown>(`/sound-effects/${encodeURIComponent(id)}`),
      "sound-effects/{id}",
    )
  }

  /**
   * `POST /image-to-pixelart-pro`: the strongest of the three converters. Like
   * Pro Flash the output size is picked from the picture; 20 generations at
   * any source size. A plain background job.
   */
  async imageToPixelartPro(args: {
    image: Base64Image
    description?: string
    seed?: number
    targetPalette?: TargetPaletteArg
  }): Promise<{ background_job_id: string; status: string }> {
    const body: Record<string, unknown> = { image: args.image }
    if (args.description) body.description = args.description
    if (args.seed != null) body.seed = args.seed
    Object.assign(body, targetPaletteBody(args.targetPalette))
    return validateResponse(
      RevisionJobSubmitSchema,
      await this.request<unknown>("/image-to-pixelart-pro", { method: "POST", body: JSON.stringify(body) }),
      "image-to-pixelart-pro",
    )
  }

  /**
   * `POST /{objects|characters}/{id}/canvas`: add or remove transparent margin
   * around every rotation. Never scales or crops; a size smaller than the art
   * is refused with the art's bounds. Free.
   */
  async setCanvasSize(kind: PixelLabAssetKind, id: string, size: { width: number; height: number }): Promise<z.output<typeof CanvasChangeSchema>> {
    return validateResponse(
      CanvasChangeSchema,
      await this.request<unknown>(`/${kind}s/${encodeURIComponent(id)}/canvas`, { method: "POST", body: JSON.stringify({ image_size: size }) }),
      `${kind}s/{id}/canvas`,
    )
  }

  /** `POST /{objects|characters}/{id}/animations/{group}/mirror`: flip one direction of a loop into its missing opposite. Free. */
  async mirrorAnimation(kind: PixelLabAssetKind, id: string, animationGroupId: string, sourceDirection: string): Promise<z.output<typeof MirrorAnimationSchema>> {
    return validateResponse(
      MirrorAnimationSchema,
      await this.request<unknown>(
        `/${kind}s/${encodeURIComponent(id)}/animations/${encodeURIComponent(animationGroupId)}/mirror`,
        { method: "POST", body: JSON.stringify({ source_direction: sourceDirection }) },
      ),
      `${kind}s/{id}/animations/{group}/mirror`,
    )
  }

  /** `POST /objects/import`: your own PNG (at most 256x256) as a completed 1-direction object. Stored exactly; free. */
  async importObject(args: { image: Base64Image; name?: string }): Promise<z.output<typeof ImportObjectSchema>> {
    const body: Record<string, unknown> = { image: { type: "base64", base64: args.image.base64, format: args.image.format } }
    if (args.name) body.name = args.name
    return validateResponse(
      ImportObjectSchema,
      await this.request<unknown>("/objects/import", { method: "POST", body: JSON.stringify(body) }),
      "objects/import",
    )
  }

  /**
   * `POST /vocal-animation`: one expression's mouth positions for a portrait,
   * from an image (nothing stored; the frames come back inline) or from a
   * character's stored portrait (saved onto it). Paid; `pixminimax` costs 3
   * generations for 7 positions at any size, `v3` 3 to 24 by size.
   */
  async createVocalAnimation(args: {
    portrait?: Base64Image
    characterId?: string
    mood?: string
    visemeCount?: number
    engine?: "v3" | "pixminimax"
    seed?: number
  }): Promise<z.output<typeof VocalAnimationSubmitSchema>> {
    const body: Record<string, unknown> = {}
    if (args.portrait) body.portrait = { type: "base64", base64: args.portrait.base64, format: args.portrait.format }
    if (args.characterId) body.character_id = args.characterId
    if (args.mood) body.mood = args.mood
    if (args.visemeCount != null) body.viseme_count = args.visemeCount
    if (args.engine) body.engine = args.engine
    if (args.seed != null) body.seed = args.seed
    return validateResponse(
      VocalAnimationSubmitSchema,
      await this.request<unknown>("/vocal-animation", { method: "POST", body: JSON.stringify(body) }),
      "vocal-animation",
    )
  }

  /** `GET /vocal-animation/{job}`: the job's status, and its mouth positions once completed. Its bill is on `getBackgroundJob`. */
  async getVocalAnimation(jobId: string): Promise<z.output<typeof VocalAnimationJobSchema>> {
    return validateResponse(VocalAnimationJobSchema, await this.request<unknown>(`/vocal-animation/${encodeURIComponent(jobId)}`), "vocal-animation/{job}")
  }

  /** `POST /talking-gif`: a line of text lip-synced to a GIF from mouth positions already made. Free; answers at once. */
  async createTalkingGif(args: {
    text: string
    visemes?: Record<string, Base64Image>
    characterId?: string
    mood?: string
    frameMs?: number
    holdMs?: number
  }): Promise<z.output<typeof TalkingGifSchema>> {
    const body: Record<string, unknown> = { text: args.text }
    if (args.visemes) {
      body.visemes = Object.fromEntries(Object.entries(args.visemes).map(([id, image]) => [id, { type: "base64", base64: image.base64, format: image.format }]))
    }
    if (args.characterId) body.character_id = args.characterId
    if (args.mood) body.mood = args.mood
    if (args.frameMs != null) body.frame_ms = args.frameMs
    if (args.holdMs != null) body.hold_ms = args.holdMs
    return validateResponse(TalkingGifSchema, await this.request<unknown>("/talking-gif", { method: "POST", body: JSON.stringify(body) }), "talking-gif")
  }

  /** `POST /lip-sync`: which mouth position to show and for how long, for a line of text. Free; nothing is rendered. */
  async getLipSync(args: {
    text: string
    characterId?: string
    mood?: string
    visemeCount?: number
    frameMs?: number
    holdMs?: number
  }): Promise<z.output<typeof LipSyncSchema>> {
    const body: Record<string, unknown> = { text: args.text }
    if (args.characterId) body.character_id = args.characterId
    if (args.mood) body.mood = args.mood
    if (args.visemeCount != null) body.viseme_count = args.visemeCount
    if (args.frameMs != null) body.frame_ms = args.frameMs
    if (args.holdMs != null) body.hold_ms = args.holdMs
    return validateResponse(LipSyncSchema, await this.request<unknown>("/lip-sync", { method: "POST", body: JSON.stringify(body) }), "lip-sync")
  }

  /**
   * `POST /tilesets/import`: your own Wang sheet as a completed tileset, in
   * PixelLab's compact 4x4 layout or its 8-wide native one. Free. Send
   * `tileSize` whenever the sheet reads two ways: omitted, PixelLab takes the
   * 4x4 reading and cuts a native sheet into the wrong tiles.
   */
  async importTileset(args: {
    spritesheet: Base64Image
    mode?: "topdown" | "sidescroller"
    tileSize?: number
    lowerDescription?: string
    upperDescription?: string
    transitionDescription?: string
    name?: string
  }): Promise<z.output<typeof ImportTilesetSchema>> {
    const body: Record<string, unknown> = {
      spritesheet: { type: "base64", base64: args.spritesheet.base64, format: args.spritesheet.format },
    }
    if (args.mode) body.tileset_mode = args.mode
    if (args.tileSize != null) body.tile_size = { width: args.tileSize, height: args.tileSize }
    if (args.lowerDescription) body.lower_description = args.lowerDescription
    if (args.upperDescription) body.upper_description = args.upperDescription
    if (args.transitionDescription) body.transition_description = args.transitionDescription
    if (args.name) body.name = args.name
    return validateResponse(
      ImportTilesetSchema,
      await this.request<unknown>("/tilesets/import", { method: "POST", body: JSON.stringify(body) }),
      "tilesets/import",
    )
  }

  /** `POST /tiles-pro/import`: 1 to 32 of your own tile PNGs as one completed tile group. Free. */
  async importTilesPro(args: {
    frames: Base64Image[]
    tileType: string
    tileSize: number
    description?: string
    tileView?: string
  }): Promise<z.output<typeof ImportTilesProSchema>> {
    const body: Record<string, unknown> = {
      frames: args.frames.map((frame) => ({ type: "base64", base64: frame.base64, format: frame.format })),
      tile_type: args.tileType,
      tile_size: args.tileSize,
    }
    if (args.description) body.description = args.description
    if (args.tileView) body.tile_view = args.tileView
    return validateResponse(
      ImportTilesProSchema,
      await this.request<unknown>("/tiles-pro/import", { method: "POST", body: JSON.stringify(body) }),
      "tiles-pro/import",
    )
  }

  /**
   * `POST /save-to-asset`: write edited pixels back into a stored character
   * or object rotation, one direction of an animation, a gallery image or a
   * tileset sheet, or add a new gallery image (`gallery:new`). Free. The
   * image must match what it replaces in size and frame count. What was
   * there comes back as `previous_frames`; saving those again is the undo.
   */
  async saveToAsset(args: {
    target: string
    image?: { base64: string; format: "png" | "gif" }
    frames?: Base64Image[]
    name?: string
    description?: string
  }): Promise<z.output<typeof SaveToAssetSchema>> {
    const body: Record<string, unknown> = { target: args.target }
    if (args.image) body.image = { type: "base64", base64: args.image.base64, format: args.image.format }
    if (args.frames) body.frames = args.frames.map((frame) => ({ type: "base64", base64: frame.base64, format: frame.format }))
    if (args.name) body.name = args.name
    if (args.description) body.description = args.description
    return validateResponse(
      SaveToAssetSchema,
      await this.request<unknown>("/save-to-asset", { method: "POST", body: JSON.stringify(body) }),
      "save-to-asset",
    )
  }

  /**
   * `POST /objects/{id}/expand-rotations`: draw the 7 missing directions of a
   * 1-direction object. The object then waits in `review-expansion` until
   * `acceptObjectExpansion` or `dismissObjectReview`. 10 to 25 generations.
   */
  async expandObjectRotations(id: string, args: { existingDirection: string; description?: string }): Promise<z.output<typeof ExpandRotationsSchema>> {
    const body: Record<string, unknown> = { existing_direction: args.existingDirection }
    if (args.description) body.description = args.description
    return validateResponse(
      ExpandRotationsSchema,
      await this.request<unknown>(`/objects/${encodeURIComponent(id)}/expand-rotations`, { method: "POST", body: JSON.stringify(body) }),
      "objects/{id}/expand-rotations",
    )
  }

  /** Keep a reviewed 8-direction expansion: `select-frames` with no indices. The object becomes 8-direction. */
  async acceptObjectExpansion(id: string): Promise<unknown> {
    return this.request(`/objects/${encodeURIComponent(id)}/select-frames`, { method: "POST", body: "{}" })
  }

  /** Discard a pending expansion (or a review pack); the object itself is kept as it was. */
  async dismissObjectReview(id: string): Promise<unknown> {
    return this.request(`/objects/${encodeURIComponent(id)}/dismiss-review`, { method: "POST", body: "{}" })
  }

  /**
   * `GET /{objects|characters}/{id}/{zip|spritesheet|aseprite|gif}`: the
   * website's exports as bytes. Answers 423 while the asset or one of its
   * animations is still generating.
   */
  async exportAsset(
    kind: PixelLabAssetKind,
    id: string,
    format: PixelLabExportFormat,
    opts: { animationGroupId?: string; direction?: string } = {},
  ): Promise<Buffer> {
    const query = new URLSearchParams()
    if (opts.animationGroupId) query.set("animation_group_id", opts.animationGroupId)
    if (opts.direction) query.set("direction", opts.direction)
    const suffix = query.size ? `?${query}` : ""
    const pathname = `/${kind}s/${encodeURIComponent(id)}/${format}${suffix}`
    assertNoDotSegments("PixelLab", pathname)
    const auth = this.apiKey.startsWith("Bearer ") ? this.apiKey : `Bearer ${this.apiKey}`
    const { res, body } = await this.exchange(`GET ${pathname}`, `${this.baseUrl}${pathname}`, { headers: { Authorization: auth } }, async (response) =>
      response.ok ? readCapped(response, MAX_DOWNLOAD_BYTES, `export ${pathname}`) : await response.text())
    if (!res.ok) {
      const hint = res.status === 423 ? "; the asset or one of its animations is still generating, try again shortly" : ""
      throw new PixelLabError(`GET ${pathname} → ${res.status}${hint}`, res.status, String(body))
    }
    return body as Buffer
  }

  /**
   * `GET /generate-font-pro/{job_id}`: status, then no-auth atlas and `.ttf`
   * URLs once completed. PixelLab answers 423 ("Job is still processing")
   * while the font draws, so that reads as `status: "processing"`.
   */
  async getFontJob(jobId: string): Promise<z.output<typeof FontJobSchema>> {
    let raw: unknown
    try {
      raw = await this.request<unknown>(`/generate-font-pro/${encodeURIComponent(jobId)}`)
    } catch (error) {
      if (error instanceof PixelLabError && error.status === 423) return { job_id: jobId, status: "processing" }
      throw error
    }
    return validateResponse(FontJobSchema, raw, "generate-font-pro/{job_id}")
  }

  /**
   * `/animate-with-text-v3`: animate a loose image from a text description,
   * no PixelLab character/object resource required — unlike `animateCharacter`
   * / `animateObject`, `firstFrame` is whatever bytes the caller has on hand.
   * A plain background job, like every other PixelLab async submission;
   * like `inpaintV3`/`editImagesV2`, it has run live (November 2026, a
   * 64x64 call of 4 frames billed 1 and returned 5 frames); `pollAnimateRevision`
   * in pixellab.ts still checks several plausible field names for the frame
   * list defensively, the same as `pollRevision` does for image edits.
   */
  async animateWithTextV3(args: {
    firstFrame: Base64Image
    lastFrame?: Base64Image
    action: string
    frameCount?: number
    seed?: number
    noBackground?: boolean
    enhancePrompt?: boolean
    driftThreshold?: number
  }): Promise<{ background_job_id: string; status: string }> {
    const body: Record<string, unknown> = { first_frame: args.firstFrame, action: args.action }
    if (args.driftThreshold != null) body.drift_threshold = args.driftThreshold
    if (args.lastFrame) body.last_frame = args.lastFrame
    if (args.frameCount != null) body.frame_count = args.frameCount
    if (args.seed != null) body.seed = args.seed
    if (args.noBackground != null) body.no_background = args.noBackground
    if (args.enhancePrompt != null) body.enhance_prompt = args.enhancePrompt
    return validateResponse(
      RevisionJobSubmitSchema,
      await this.request<unknown>("/animate-with-text-v3", { method: "POST", body: JSON.stringify(body) }),
      "animate-with-text-v3",
    )
  }

  /**
   * `/animate-pixminimax`, beta (tier 1 subscription or higher): PixMiniMax's
   * richer take on the same idea — `direction` and `enhancePrompt` steer
   * facing for aimed motions. Same unverified-completed-shape caveat as
   * `animateWithTextV3` above.
   */
  async animatePixminimax(args: {
    firstFrame: Base64Image
    lastFrame?: Base64Image
    description: string
    frameCount?: number
    seed?: number
    noBackground?: boolean
    enhancePrompt?: boolean
    direction?: string
    /** PixMiniMax's other caption fields; any left out are read off the image, which can fail the job. */
    view?: "side" | "low top-down" | "high top-down"
    subjectDescription?: string
    initialPose?: string
    driftThreshold?: number
  }): Promise<{ background_job_id: string; status: string }> {
    const body: Record<string, unknown> = { first_frame: args.firstFrame, description: args.description }
    if (args.view) body.view = args.view
    if (args.subjectDescription) body.subject_description = args.subjectDescription
    if (args.initialPose) body.initial_pose = args.initialPose
    if (args.driftThreshold != null) body.drift_threshold = args.driftThreshold
    if (args.lastFrame) body.last_frame = args.lastFrame
    if (args.frameCount != null) body.frame_count = args.frameCount
    if (args.seed != null) body.seed = args.seed
    if (args.noBackground != null) body.no_background = args.noBackground
    if (args.enhancePrompt != null) body.enhance_prompt = args.enhancePrompt
    if (args.direction) body.direction = args.direction
    return validateResponse(
      RevisionJobSubmitSchema,
      await this.request<unknown>("/animate-pixminimax", { method: "POST", body: JSON.stringify(body) }),
      "animate-pixminimax",
    )
  }

  /**
   * `/animate-with-skeleton-v3`, beta (tier 1 subscription or higher): poses
   * one reference image frame-by-frame from a supplied skeleton per frame,
   * rather than a text motion description. Confirmed against the live
   * `animate_with_skeleton_v3` MCP tool schema (the same authoritative
   * source this codebase already treats as ground truth for the
   * character/object family) — `action`/`description` are both real,
   * optional wire fields, contrary to an initial guess that this endpoint
   * took no text input at all; `direction`/`keypoints`/`firstFrameKeypoints`
   * are required. The example keypoint from that same tool schema,
   * `{"label": "RIGHT KNEE", "x": 0.52, "y": 0.71, "z_index": 9}`, is what
   * `SkeletonKeypointSchema` (`src/skeleton.ts`) models. Same
   * unverified-completed-shape caveat as `animateWithTextV3`/
   * `animatePixminimax` above — this endpoint has never been called against
   * a live account by this codebase.
   */
  async animateWithSkeletonV3(args: {
    firstFrame: Base64Image
    firstFrameKeypoints: PoseJoint[]
    /** The motion; empty when `writeMotionFrames` has PixelLab write it. */
    keypoints: PoseJoint[][]
    /** A custom skeleton (from `/estimate-custom-skeleton`) whose joints the poses name instead of the 18. */
    rig?: RigJoint[]
    /** Instead of `keypoints`: PixelLab writes this many frames (3-15) of motion from `action`. */
    writeMotionFrames?: number
    direction: CharacterDirection
    /** The camera the sprite is drawn at; PixelLab assumes `low top-down` when omitted, which poses a side-view sprite for the wrong camera. */
    view?: "side" | "low top-down" | "high top-down"
    templateId?: string
    action?: string
    description?: string
    seed?: number
    noBackground?: boolean
  }): Promise<{ background_job_id: string; status: string }> {
    const body: Record<string, unknown> = {
      first_frame: args.firstFrame,
      first_frame_keypoints: args.firstFrameKeypoints,
      direction: args.direction,
    }
    if (args.writeMotionFrames != null) body.write_motion_frames = args.writeMotionFrames
    else body.keypoints = args.keypoints
    if (args.rig) body.rig = args.rig
    if (args.view) body.view = args.view
    if (args.templateId) body.template_id = args.templateId
    if (args.action) body.action = args.action
    if (args.description) body.description = args.description
    if (args.seed != null) body.seed = args.seed
    if (args.noBackground != null) body.no_background = args.noBackground
    return validateResponse(
      RevisionJobSubmitSchema,
      await this.request<unknown>("/animate-with-skeleton-v3", { method: "POST", body: JSON.stringify(body) }),
      "animate-with-skeleton-v3",
    )
  }

  /**
   * `/estimate-skeleton`: auto-derives a reference image's own 18-joint
   * keypoints, directly usable as `animateWithSkeletonV3`'s
   * `firstFrameKeypoints` (or, run against a candidate pose image, as one
   * entry of its `keypoints` sequence). Not called anywhere in this
   * codebase's own submit/poll pipeline — deliberately kept outside it (see
   * `runEstimateSkeleton` in `src/cli/commands`) so the only PixelLab
   * endpoint composed into `animate-with-skeleton-v3`'s submission is that
   * one endpoint itself, not two unverified calls chained together.
   * Synchronous, and it has run live (October 2026; see
   * `EstimateSkeletonResponseSchema`).
   */
  async estimateSkeleton(args: { image: Base64Image }): Promise<{ keypoints: SkeletonKeypoint[]; usage: unknown }> {
    const body: Record<string, unknown> = { image: { type: "base64", base64: args.image.base64, format: args.image.format } }
    const res = validateResponse(
      EstimateSkeletonResponseSchema,
      await this.request<unknown>("/estimate-skeleton", { method: "POST", body: JSON.stringify(body) }),
      "estimate-skeleton",
    )
    return { keypoints: res.keypoints, usage: res.usage }
  }

  /**
   * `/estimate-custom-skeleton` (beta): builds a rig of any shape for a sprite
   * (a staff, a cape, wings, a tail) from `description` and `action`, and places
   * it on the image. A background job; this submits it and waits for the
   * result, polling every `intervalMs` (most finish in about a minute). 1
   * generation per 8 images. Measured on four sprites in November 2026: given a
   * figure "swinging the staff", it hung a three-joint staff from the wrist.
   */
  async estimateCustomSkeleton(
    args: {
      image: Base64Image
      direction: CharacterDirection
      view?: "side" | "low top-down" | "high top-down"
      description?: string
      action?: string
    },
    wait: { intervalMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void> } = {},
  ): Promise<{ rig: RigJoint[]; kind: "person" | "four-legged" | "other" | null; keypoints: PoseJoint[]; jobId: string; usage: PixelLabUsage | null }> {
    const body: Record<string, unknown> = {
      images: [{ type: "base64", base64: args.image.base64, format: args.image.format }],
      direction: args.direction,
    }
    if (args.view) body.view = args.view
    if (args.description) body.description = args.description
    if (args.action) body.action = args.action
    const submitted = validateResponse(
      RevisionJobSubmitSchema,
      await this.request<unknown>("/estimate-custom-skeleton", { method: "POST", body: JSON.stringify(body) }),
      "estimate-custom-skeleton",
    )
    const sleep = wait.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
    const deadline = Date.now() + (wait.timeoutMs ?? 5 * 60_000)
    for (;;) {
      const job = await this.getBackgroundJob(submitted.background_job_id)
      if (job.status === "completed") {
        const result = validateResponse(CustomSkeletonResultSchema, job.last_response, "estimate-custom-skeleton result")
        return {
          rig: result.rig,
          kind: result.kind ?? null,
          keypoints: result.frames[0]!,
          jobId: submitted.background_job_id,
          usage: job.usage ?? null,
        }
      }
      if (job.status === "failed") throw new ProviderError("pixellab", `estimate-custom-skeleton job ${submitted.background_job_id} failed`)
      if (Date.now() > deadline) {
        throw new ProviderError("pixellab", `estimate-custom-skeleton job ${submitted.background_job_id} is still running; it was not charged until it finishes`)
      }
      await sleep(wait.intervalMs ?? 5000)
    }
  }

  async getBackgroundJob(jobId: string): Promise<{ id: string; status: string; last_response?: Record<string, unknown> | null; usage?: PixelLabUsage | null }> {
    const raw = await this.request<unknown>(`/background-jobs/${encodeURIComponent(jobId)}`)
    return validateResponse(BackgroundJobSchema, raw, "background-jobs/{id}")
  }

  /** Remove one animation group from a character, or one direction of it. */
  async deleteCharacterAnimations(
    characterId: string,
    selector: { animationGroupId: string } | { animationType: string },
    direction?: string,
  ): Promise<{ success: boolean; deleted_count: number }> {
    const query = new URLSearchParams(
      "animationGroupId" in selector
        ? { animation_group_id: selector.animationGroupId }
        : { animation_type: selector.animationType },
    )
    if (direction) query.set("direction", direction)
    const raw = await this.request<unknown>(
      `/characters/${encodeURIComponent(characterId)}/animations?${query.toString()}`,
      { method: "DELETE" },
    )
    return validateResponse(DeleteAnimationsSchema, raw, "characters/{id}/animations")
  }

  /**
   * `GET /characters/{id}/equipment` (experimental upstream): the items,
   * each with a transparent layer URL per direction, which animations each
   * is on, and what is still being made. Free. Measured December 2026; the
   * spec documents no response schema, so this checks only the fields
   * PixelKiln reads.
   */
  async getEquipment(characterId: string): Promise<PixelLabEquipment> {
    const raw = await this.request<unknown>(`/characters/${encodeURIComponent(characterId)}/equipment`)
    return validateResponse(EquipmentSchema, raw, "characters/{id}/equipment")
  }

  /**
   * `POST /characters/{id}/equipment/items`: draw one item on every
   * rotation. With `estimate`, only the price (free). Headwear, hair and back
   * items first grow the character's canvas, evenly on every side
   * (`canvas_grown`; 64 to 100px measured).
   */
  async makeEquipmentItem(
    characterId: string,
    args: { slot: string; description: string; name?: string; estimate?: boolean },
  ): Promise<EquipmentJobReply> {
    const raw = await this.request<unknown>(`/characters/${encodeURIComponent(characterId)}/equipment/items`, {
      method: "POST",
      body: JSON.stringify({
        slot: args.slot,
        description: args.description,
        ...(args.name ? { name: args.name.slice(0, 80) } : {}),
        ...(args.estimate ? { estimate: true } : {}),
      }),
    })
    return validateResponse(EquipmentJobReplySchema, raw, "characters/{id}/equipment/items")
  }

  /**
   * `POST /characters/{id}/equipment/animations/{group}`: draw items onto
   * every direction of one animation they are missing from. With `estimate`,
   * only the price (free).
   */
  async dressEquipmentAnimation(
    characterId: string,
    animationGroupId: string,
    args: { itemIds?: string[]; estimate?: boolean },
  ): Promise<EquipmentJobReply> {
    const raw = await this.request<unknown>(
      `/characters/${encodeURIComponent(characterId)}/equipment/animations/${encodeURIComponent(animationGroupId)}`,
      {
        method: "POST",
        body: JSON.stringify({ ...(args.itemIds ? { item_ids: args.itemIds } : {}), ...(args.estimate ? { estimate: true } : {}) }),
      },
    )
    return validateResponse(EquipmentJobReplySchema, raw, "characters/{id}/equipment/animations/{group}")
  }

  /**
   * `GET /characters/{id}/equipment/export`: a ZIP of the character dressed,
   * bare, and every item as its own layer, rotations and animation frames,
   * with `outfit.json` naming each item's folder. Free.
   */
  async exportEquipment(characterId: string): Promise<Buffer> {
    const auth = this.apiKey.startsWith("Bearer ") ? this.apiKey : `Bearer ${this.apiKey}`
    const path = `/characters/${encodeURIComponent(characterId)}/equipment/export`
    const { res, body } = await this.exchange(`GET ${path}`, `${this.baseUrl}${path}`, { headers: { Authorization: auth } }, async (response) =>
      response.ok ? readCapped(response, MAX_DOWNLOAD_BYTES, `GET ${path}`) : await response.text())
    if (!res.ok) throw new PixelLabError(`GET ${path} → ${res.status}`, res.status, String(body))
    return body as Buffer
  }

  /** Irreversible: the character, its states are separate records, and its animations. Checks `success` like `deleteObject`. */
  async deleteCharacter(characterId: string): Promise<unknown> {
    const path = `/characters/${encodeURIComponent(characterId)}`
    return deleteSucceeded(await this.request<unknown>(path, { method: "DELETE" }), `DELETE ${path}`)
  }

  setCharacterTags(characterId: string, tags: string[]): Promise<unknown> {
    return this.request(`/characters/${encodeURIComponent(characterId)}/tags`, {
      method: "PATCH",
      body: JSON.stringify({ tags }),
    })
  }

  /** Storage URLs are public; no auth header, and sending one can break the CDN request. */
  async download(url: string): Promise<Buffer> {
    const { res, body } = await this.exchange("download", url, {}, async (response) =>
      response.ok ? readCapped(response, MAX_DOWNLOAD_BYTES, `download ${url}`) : null)
    if (!res.ok || !body) throw new PixelLabError(`download ${url} → ${res.status}`, res.status, "")
    return body
  }
}

export function clientFromEnv(): PixelLabClient {
  const key = process.env.PIXELLAB_API_KEY
  if (!key) {
    throw new UsageError(
      "PIXELLAB_API_KEY is not set.\n" +
        "Looked in the environment, and in .env.local / .env beside the manifest and in the current directory.",
    )
  }
  return new PixelLabClient(key)
}
