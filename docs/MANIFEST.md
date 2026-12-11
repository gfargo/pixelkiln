# Manifest reference

`pixelkiln.manifest.json` is the hand-authored, committed declaration of styles
and assets. Paths resolve relative to the manifest file, not the current shell
directory. The canonical machine-readable contract is
[`schema/manifest.schema.json`](../schema/manifest.schema.json).

```jsonc
{
  "$schema": "./node_modules/pixelkiln/schema/manifest.schema.json",
  "name": "my-game",
  "provider": "pixellab",
  "styles": {
    "base": {
      "generator": "map",
      "promptPrefix": "pixel-art game prop",
      "promptSuffix": "isolated, transparent background",
      "outDir": "assets/generated/base"
    }
  },
  "assets": {
    "anvil": { "prompt": "a compact blacksmith anvil" }
  }
}
```

Unknown properties are rejected at every level.

## Top level

| Field | Required | Meaning |
|---|---|---|
| `$schema` | no | Editor schema URL/path. It does not affect generation identity. |
| `name` | yes | Project/account tag namespace. |
| `provider` | no | Default provider registry id. Defaults to `pixellab`; `retrodiffusion`, `comfyui`, and `scenario` are experimental. |
| `history` | no | Replaced generations kept per asset in the lockfile, 0–100. Overrides the personal `PIXELKILN_HISTORY` default (5) for this project; `0` keeps none. See [`history`](CLI.md#history). |
| `styles` | yes | Map of style id to inherited generation/output settings. |
| `assets` | yes | Map of stable asset id to subject and per-asset overrides. |
| `parallax` | no | Map of set id to a parallax background built from the assets. See [Parallax sets](#parallax-sets). |

```jsonc
{
  "$schema": "./node_modules/pixelkiln/schema/manifest.schema.json",
  "name": "my-game",          // tags every provider object pixelkiln:my-game
  "provider": "pixellab",     // the default; a style may name another
  "history": 3,               // keep three replaced generations per asset
  "styles": { "base": { "generator": "map", "outDir": "assets/generated/base" } },
  "assets": { "anvil": { "prompt": "a compact blacksmith anvil" } }
}
```

A resolved unit of work is one `styleId/assetId`. Asset ids are stable lookup
keys, atlas frame ids, and default filenames; changing one is a data migration,
not merely a label edit.

## Asset fields

| Field | Type/default | Meaning |
|---|---|---|
| `prompt` | string, required unless `mirror`, `derive`, `external`, `portrait`, `outfit`, `equipment`, a paperdoll base (`state.paperdoll`), or a template loop (`animation.template`) | The subject wording wrapped by the selected style's prompt prefix and suffix. A template loop is described by its template; a v3, pixminimax, pro, or sentence (`skeleton-v3` with no template) loop still needs the motion in words. |
| `width` / `height` | integer 16–8192 | Per-asset dimensions for generators that accept rectangular output. Provider limits may be lower. |
| `size` | integer 16–8192 | Per-asset square size where the generator uses one dimension. |
| `file` | string | Output path below the style's `outDir`; defaults to `<category>/<assetId>.png`. |
| `category` | string | Optional output subdirectory and logical grouping. |
| `source` | string | Manifest-relative committed art used instead of generation. For a set of PNG outputs (a `frames` animation, a `tiles` set) a path that is not a file is the stem of a hand edit laid beside the generated members (`<stem>-<role>.png` each); the set still generates. Mutually exclusive with `revision`. |
| `sourceByStyle` | object | Per-style `source`, keyed by style id; wins over `source` for that style. Written by `pixelkiln edit` for a hand edit of an asset that is in several styles. |
| `remoteId` | string | The provider's own id for art that already exists on the account, so `adopt` maps it without matching bytes: an object id, a character id, or `<character id>#<animation group id>`. Not part of the spec's identity. |
| `revision` | object | Controlled dependency on another asset: `image-to-image`, `inpaint`, or `outpaint`; on PixelLab also `reduce-colors`, `correct-pixelart`, `remove-background`, `normal-map`, the animate modes (`animate`, `animate-pixminimax`, `animate-skeleton`), `interpolate`, and `edit-animation`. `engine: "pro-flash"` selects PixelLab's Pro Flash tier for `image-to-image`/`inpaint`. See [controlled revisions](REVISIONS.md). |
| `state` | object | `character` styles: a pose or outfit of another character asset. See [Characters](./CHARACTERS.md). |
| `state.paperdoll` | `true` | `character` styles, PixelLab: the parent bare, with its outfit taken apart into equipment items. Takes no prompt, `canvas` or `paletteFromReference`. See [Equipment](./CHARACTERS.md#equipment). |
| `animation` | object | `character` styles: a loop of another character asset in one direction. `directions` (a list, instead of `direction`) declares the loop for several directions at once and fills the unnamed flips with mirrors; see [One loop, several directions](./CHARACTERS.md#one-loop-several-directions). `mode: "skeleton-v3"` with no `template` animates the asset's `prompt` as a sentence (3–15 `frames`, default 8; a v3 base); see [Loops from a sentence](./CHARACTERS.md#loops-from-a-sentence). `motionFrom` (an asset id) makes a sentence loop follow another direction's loop and share its motion; `directions` writes it for you. `mode: "pixminimax"` draws the prompt on PixelLab's PixMiniMax engine: a multiple of 4 `frames` up to 40, the v3 pose frames (`startFrame`, `endFrame`), `keepFirstFrame`, `enhancePrompt`, `subject` (sent as PixMiniMax's `subject_description`, up to 300 characters) and its own `initialPose` (up to 300 characters, pixminimax only); see [PixMiniMax loops](./CHARACTERS.md#pixminimax-loops). Other loops take an even 4–16 `frames`, except `mode: "pro"`: on an `objectPro`, the canvas fixes the count (16 up to 64px; 4, 9 or 16 up to 128px; 9 up to 170px), and leaving it out picks the smallest. |
| `portrait` | object | `character` styles: a bust of a base or state's south sprite, `{ "of": "<asset>", "size": 64 }`; `size` is 16, 32, 48, 64 (default), 128, or 160. `attach: false` leaves the parent's PixelLab record without the portrait. A portrait takes no `seed`: sent one, PixelLab ignores the character, so `portrait.seed` is refused and the style's `seed` is not sent. See [Portraits](./CHARACTERS.md#portraits). |
| `outfit` | object | `character` styles: an existing loop's frames re-clothed from an outfit image, `{ "of": "<loop asset>", "reference": "<image>" }`, with optional `additionalInstructions`. See [Outfit transfer](./CHARACTERS.md#outfit-transfer). |
| `equipment` | object | `character` styles, PixelLab: a swappable item. `{ "of": "<base or state>", "slot": "<slot>" }` is an item, drawn from the prompt or, with no prompt, taken from a paperdoll base's outfit; `{ "of": "<loop>", "item": "<item asset>" }` is that item on the loop's frames. See [Equipment](./CHARACTERS.md#equipment). |
| `mirror` | string | Another asset of the same style flipped left to right, made locally at no cost. See [Mirrors](./CHARACTERS.md#mirrors). |
| `initImage` | string | `pixflux`, `map` and `isometricTile` styles: a PNG to start the drawing from, relative to the manifest. See [Starting from an image](#starting-from-an-image). |
| `initImageStrength` | integer 1–999, default 300 | With `initImage`: how strongly the starting image holds. About 100 blends it with the prompt; 300 and up mostly returns it. |
| `direction` | string | `pixflux` styles: the way the subject faces, one of the 8 compass directions. Weakly guiding. Part of the asset's identity only when set. |
| `terrainReferences` | object | `terrain` styles: a PNG per terrain to take that terrain's look from, `{ "lower": "refs/water.png", "upper": "refs/sand.png", "transition": "refs/foam.png" }`, paths relative to the manifest. See [Terrain reference images](./TILES.md#terrain-reference-images). |
| `layer` | object | `character` styles, PixelLab only: the prompt drawn as a clothing layer over existing frames, returned as transparent PNGs that sit on them. `{ "of": ["hero", "hero.walk.south"] }`. `offset` nudges it by whole pixels, for every frame or per source asset, free to change. With `attach` it draws nothing and needs no prompt: a sprite you already have is pinned to a hand in every frame (`joint`, `grip`, `scale`, `tilt`, `lean`, `depth`), free, or with `grasp` for one inpaint that closes the hand around it, by an anchors file `pixelkiln anchors` writes: `{ "of": ["hero"], "attach": { "item": "items/sword-{direction}.png", "anchors": "anchors/hero.json" } }`. See [Paperdoll layers](./CHARACTERS.md#paperdoll-layers) and the [guide](./PAPERDOLL.md#held-items-and-accessories). |
| `derive` | object | Made from existing pixels by one local transform, at no cost, with no provider. See [Derived and external assets](#derived-and-external-assets). |
| `external` | object | Built by a script or tool outside pixelkiln; pixelkiln records and tracks the file but never builds it. See [Derived and external assets](#derived-and-external-assets). |
| `vfx` | object | `vfx` styles, PixelLab only: the effect to render. `{ "preset": "explosion", "parts": [{ "name": "scorch_mark" }], "sprite": "art/chars/hero.png", "fps": 12 }`; start from one `preset` or one `recipe` (a recipe JSON or a `.vfx.json` record), with optional `parts`, `sprite`, `fps`, and `name`. Or give a `description` (with optional `artist`: `lite` or `pro`, a local PNG `sprite`, `spriteFrames` and `spriteFps` when that PNG is an animation strip, and `name`) for PixelLab's paid VFX artist instead; it excludes `preset`, `recipe`, `parts`, and `fps`. Replaces `prompt` as the required field. See [`vfx`](./GENERATORS.md#vfx) and [Described effects](./GENERATORS.md#described-effects-the-paid-vfx-artist). |
| `scene` | object | `map` styles, PixelLab only: draw this object into a scene image, in its style. `{ "image": "scene.png", "placement": { "oval": 0.3 } }`; `placement` is `oval` or `rectangle` (a fraction, 0.05–0.95) or `mask` (a PNG the size of the scene). See [Drawing into a scene](./GENERATORS.md#drawing-into-a-scene). |
| `connect` | object | `terrain` styles, PixelLab only: share a terrain with another set in the same style, keyed by this set's own side. `{ "lower": { "of": "coast", "terrain": "upper" } }` makes this set's lower terrain `coast`'s upper. The other set generates first; regenerating it makes this one stale. A sidescroller set connects only `lower`. Cycles are rejected. |
| `batch` | object | `1dir` styles: rides along on another `1dir` asset's `item_descriptions` submission instead of generating on its own — `{ "of": "<leader asset id>", "index": <1-based slot> }`. See [`1dir`](./GENERATORS.md#1dir). |
| `pieces` | array | `uiAsset` styles: exact shape regions (`rounded_rect`/`circle`/`polygon`) the panel is composited from, each with a unique `id`. See [`uiAsset`](./GENERATORS.md#uiasset). |
| `elements` | string array | `uiAsset` styles: named, auto-positioned UI scaffolds (`button`, `health_bar`, `window`, ...). Combine with `pieces`; omit both for a plain full-canvas panel. See [`uiAsset`](./GENERATORS.md#uiasset). |
| `proportions` | preset or object | `character` styles: this base's proportions, over the style's. |
| `reference` | string or object | `character` styles, bases: the character's own south-facing sprite (or `{ "south": ..., "east": ... }`), which PixelLab rotates instead of drawing from the prompt. See [Characters](./CHARACTERS.md). |
| `concept` | string | `character` styles, `pro` bases: a manifest-relative concept image (up to 1024px) the design is seeded from. |
| `styleCharacter` | string | `character` styles, `pro` bases: this base's style anchor, over the style's. |
| `providerInputs` | JSON scalar/sequence map, `{}` | Named per-asset inputs consumed by the active provider. ComfyUI accepts scalars and, for `frames`, one ordered 2–64 value sequence. Image bindings upload PNG/JPEG inputs. |
| `styles` | string array, `[]` | Restrict the asset to named styles. Empty means every style of the asset's kind: `vfx` styles for an asset with a `vfx` block, every other style otherwise. |
| `promptByStyle` | string map, `{}` | Replace only the asset prompt for a named style. |
| `cell` | `[column,row]` | The grid cell this asset owns in a mounted sheet; see [stable-cell mounting](#stable-cell-mounting). |
| `outputRole` | string | Select one structural output when a generator returns a set. |
| `tags` | string array, `[]` | Asset tags added to provider objects where supported. |

`providerInputs` is provider-owned and participates in generation identity.
Changing a value makes only that asset stale. A provider may replace a local
runtime path with a content hash before hashing the spec; unsupported providers
reject non-empty inputs rather than ignoring them.
Only a provider that declares a sequence contract may accept an array. ComfyUI
uses the array named by `providerOptions.comfyui.frames.vary`; other inputs stay
constant across the set.

One asset using the fields most projects reach for:

```jsonc
{
  "assets": {
    "anvil": {
      "prompt": "a compact blacksmith anvil",
      "promptByStyle": { "mono": "a compact blacksmith anvil, dark iron" },
      "width": 48,
      "height": 32,
      "category": "tools",             // assets/generated/base/tools/anvil.png
      "tags": ["prop", "forge"],
      "styles": ["base", "mono"],      // skip every other style
      "cell": [2, 0],                  // its cell on a mounted sheet
      "source": "edits/anvil.png"      // a hand edit stands in for the generated file
    }
  }
}
```

## Style fields

| Field | Type/default | Meaning |
|---|---|---|
| `extends` | style id | Optional parent style. The child inherits resolved settings but must declare its own `outDir`. |
| `provider` | top-level default | Provider registry id for this style. Assets cannot override it. |
| `generator` | `map` | `map`, `1dir`, `pixflux`, `tiles`, `terrain`, `isometricTile`, `imagePro`, `character`, `objectPro`, `uiAsset`, `uiElement`, `imageProFlash`, `vfx`, or provider-specific `animation`/`frames`. See [GENERATORS.md](./GENERATORS.md). |
| `outDir` | string, required | Output directory relative to the manifest. |
| `promptPrefix` | `""` | Prepended to every participating asset prompt. |
| `promptSuffix` | `""` | Appended to every participating asset prompt. |
| `styleImages` | `[]` | `{ "path": "..." }` reference images. Paths are manifest-relative. |
| `size` | integer 16–8192 | Square size. Each provider and generator applies its own narrower limits. For PixelLab `1dir`, a style reference's dimensions take precedence. |
| `view` | string | PixelLab `map` and `pixflux`: `low top-down`, `high top-down`, or `side`. `pixflux` is sent it only when the style sets one. Other generators interpret this separately. |
| `outline` | string | PixelLab `map`: `single color outline`, `selective outline`, or `lineless`. |
| `shading` | string | PixelLab `map`: `flat shading`, `basic shading`, `medium shading`, or `detailed shading`. |
| `detail` | string | PixelLab `map`: `low detail`, `medium detail`, or `high detail`. |
| `seed` | integer | Deterministic provider seed where supported. |
| `palette` | hex array, `[]` | The style's palette; `#` is optional. Sent to providers that take one: `pixflux` and standard characters as a swatch, PixelLab's `target_palette` for `imagePro`, `imageProFlash`, `objectPro`, `1dir`, `tiles`, `uiAsset`, `uiElement`, Pro and Pro Flash characters (and their states, portraits, outfits), Pro `terrain`, and `interpolate`/`edit-animation` revisions (2–256 colours there), Retro Diffusion, ComfyUI bindings. See [Target palette](./GENERATORS.md#target-palette). |
| `paletteFile` | path | The palette as a file, relative to the manifest: a Lospec `.hex`, GIMP `.gpl`, or Paint.NET `.txt`. Read into `palette` when the manifest loads, so it hashes like the same colours inline, and editing the file makes the style's assets stale. Not with `palette` on the same style. |
| `paletteName` | string ≤100 | Generators that send `target_palette` (`imagePro`, `imageProFlash`, `objectPro`, `1dir`, `character`, `tiles`, `terrain`, `uiAsset`, `uiElement`); needs `palette`: the palette's name (`Game Boy`, `PICO-8`), which PixelLab uses to help the look. |
| `maxColors` | integer 2–64 | The same generators: at most this many colours in each image, drawn from `palette` when one is set. |
| `enforcePalette` | boolean, `false` | Snap every downloaded PNG to the nearest `palette` colour, no dithering. Needs at least two colours. See [Palette enforcement](#palette-enforcement). |
| `noBackground` | boolean, `true` | `pixflux` background removal. Set false for scenes/backdrops. |
| `providerOptions` | object, `{}` | Options grouped by provider id. Only the active provider's object is resolved and hashed. |
| `tileSize` | integer 16–256 | Edge length for `tiles` when no style reference supplies geometry. |
| `tileType` | enum | `hex`, `hex_pointy`, `isometric`, `oblique`, `octagon`, or `square_topdown`. |
| `tileView` | enum | `top-down`, `high top-down`, `low top-down`, or `side`. |
| `tileFeature` | enum | Connectable `roads`, `tileset`, or `building` structural set. |
| `tileElevation` | `0` | `tiles`, `tileFeature: "tileset"` on square_topdown, isometric or oblique tiles. Plateau height in pixels: raises the first terrain with a cliff face down to the second. Up to 12, but the API caps it by tile size and view: 2 px for a 16px tile seen straight down, 4 px at 32px. |
| `tileStepSlope` | `0` | `tiles`, with `tileElevation` above 0. How far the drop spreads: 0 a cliff, 2 a gentle slope. |
| `tileBoundaryAmplitude` | `0` | `tiles`, `tileFeature: "tileset"`. How far the border between the terrains meanders, 0–0.3. |
| `tileBoundarySeed` | `0` | `tiles`, with `tileBoundaryAmplitude`. Which meander, an integer. |
| `buildingRoofProfile` | `gable` | `tiles`, `tileFeature: "building"` with `buildingLayout: "materials"`. Roof edge shape: `gable` (straight) or `round`. |
| `outlineMode` | enum | `outline` or `segmentation`; segmentation avoids quilted ground seams. |
| `terrainOrientation` | `top-down` | `terrain` only. `sidescroller` makes a platform set: prompt `1). <platform body> 2). <top layer>`, 16 or 32px, no mode, view, or shape controls. |
| `terrainMode` | `standard` | `terrain` only. `standard` or `pro`. |
| `terrainTileSize` | `16` | `terrain` only. 16, 32, or 64 (`pro` only). |
| `terrainTransitionSize` | `0` | `terrain` only. 0, 0.25, 0.5, or 1 (any 0–0.5 with `terrainShapeStyle`). Pro reads it as wall height; above 0.4 a Pro set has 25 tiles, standard only at 1. |
| `terrainView` | `high top-down` | `terrain` only. `low top-down` or `high top-down`. |
| `terrainShapeStyle` | | `terrain`, `standard` only. `square` or `round` procedural boundary. |
| `terrainRaggedness` | `0` | `terrain`, `pro` only. Boundary noise, 0–1. |
| `terrainRoundness` | 0.85 pro, 0.6 shape style | `terrain`, `pro` or `terrainShapeStyle`. Border corners: 0 square, 1 round, 2 cut at 45° (above 1 `pro` only). |
| `terrainBoundaryAmplitude` | `0` | `terrain`, `pro` or `terrainShapeStyle`. How far the border meanders, 0–0.3. |
| `terrainBoundarySeed` | `0` | `terrain`, with `terrainBoundaryAmplitude`. Which meander, an integer. |
| `terrainStepSlope` | `0` | `terrain`, `pro` at `terrainTransitionSize` 0.25 only. 0 a cliff to 2 a gentle slope. |
| `terrainConnectDiagonals` | `false` | `terrain`, `pro` only. Join the diagonal tiles' upper corners into one area. |
| `terrainShapeSeed` | `0` | `terrain`, standard, top-down. Which ragged border `terrainRaggedness` draws, 0–99; another number gives a different edge. |
| `terrainSideWallThickness` | | `terrain`, standard, top-down, `terrainTransitionSize` above 0. How thick the wall reads on the rim and the front face, 0–1. |
| `terrainSideWallPlacement` | `0` | `terrain`, standard, top-down, `terrainTransitionSize` above 0. 0 sticks the wall out past the terrain, 1 carves it in so the shape stays put. |
| `terrainEnhance` | `true` | `terrain`, standard. PixelLab rewrites the terrain descriptions and picks base colors first; `false` uses your wording as written. |
| `terrainPlatformThickness` | | `terrain`, a standard sidescroller set. Platform body thickness, 0 thin to 1 thick; left out, PixelLab fits it to the top layer. |
| `terrainLowerWalkable` / `terrainUpperWalkable` | | `terrain`, top-down. Whether each terrain can be walked on, stored with the set for PixelLab's maps and engine exports. Sent when the set is generated; they change no pixel, so changing one later does not make the set stale. |
| `terrainSpreadX` / `terrainSlopeSize` | | Deprecated: PixelLab ignores both. Still accepted. Changing any `terrain*` field marks the set stale: the older ones (mode, transition size, view, shape style, raggedness, these two) and the descriptions as sent are recorded per lock entry as `terrainSettings` rather than hashed, compared as written (an explicit default counts as a change), and absent on sets generated before that record existed, which stay current. |
| `mode` | `standard` | `character` only. `standard`, `v3`, `pro`, or `pro-flash`; see [Characters](./CHARACTERS.md). |
| `directions` | `8` | `character` only. `4` or `8`; every engine but `standard` draws 8. |
| `template` | `mannequin` | `character` only. Body template: `mannequin`, or `bear`, `cat`, `dog`, `horse`, `lion`; `custom` for `pro-flash`. |
| `proportions` | | `character` only, `standard` humanoid bases. A preset (`default`, `chibi`, `cartoon`, `stylized`, `realistic_male`, `realistic_female`, `heroic`) or multipliers `{ headSize, armsLength, legsLength, shoulderWidth, hipWidth }`, each 0.5 to 2. An asset may override it. |
| `textGuidanceScale` | `8` | `character` and `pixflux`. How closely a `standard` character base and a template loop, or a `pixflux` image, follow their text, 1 to 20. Part of a `pixflux` asset's identity only when set. Other generators ignore it. |
| `backgroundRemoval` | `simple` | `pixflux` with `noBackground`: `simple` or `complex` background removal. Part of the asset's identity only when set. |
| `isometric` | `false` | `character` and `pixflux`. Draw `standard` character bases and every loop, or a `pixflux` image, in isometric view. Part of a `pixflux` asset's identity only when true. Other generators ignore it. |
| `enhancePrompt` | `false` | `character` only, `v3` bases. Let PixelLab expand the prompt into a fuller one before drawing. |
| `styleCharacter` | | `character` only, `pro` bases. The asset id of a generated 8-direction character in this style whose look bases drawn from text or a concept follow. An asset may override it. |
| `styleTraits` | all true | `character` `pro-flash` bases and `imageProFlash` styles, with a style image. `{ palette, outline, detail, shading }` booleans: which traits the style image lends. |
| `mount` | object | Stable-cell sheet placement; documented below. |
| `quality` | object | Optional native-grid, final-palette, and human-approval contract; documented below. |
| `tags` | string array, `[]` | Tags inherited by every generated provider object in the style. |

One style using the common fields, and a `pixflux` style with a locked
palette:

```jsonc
{
  "styles": {
    "base": {
      "generator": "map",
      "outDir": "assets/generated/base",
      "promptPrefix": "pixel-art game prop",
      "promptSuffix": "isolated, transparent background",
      "size": 64,
      "view": "high top-down",
      "outline": "selective outline",
      "shading": "medium shading",
      "detail": "medium detail",
      "seed": 7,
      "tags": ["props"]
    },
    "gb": {
      "generator": "pixflux",
      "outDir": "assets/generated/gb",
      "palette": ["#0f380f", "#306230", "#8bac0f", "#9bbc0f"],
      "enforcePalette": true,
      "noBackground": false
    }
  }
}
```

### Style inheritance

Use `extends` for a real variant that differs from a base style by a few
settings. Do not copy the whole style:

```jsonc
{
  "styles": {
    "pony-character": {
      "generator": "map",
      "promptPrefix": "score_9, score_8_up, rating_safe",
      "promptSuffix": "clean pixel clusters",
      "seed": 24000,
      "outDir": "art/generated/pony-character",
      "quality": {
        "outDir": "art/native/pony-character",
        "palette": ["#17111f", "#76506f", "#e5a9b8", "#fff1de"],
        "minGridConfidence": "high"
      }
    },
    "pony-explicit": {
      "extends": "pony-character",
      "promptPrefix": "score_9, score_8_up, rating_explicit",
      "seed": 24001,
      "outDir": "art/generated/pony-explicit",
      "quality": {
        "outDir": "art/native/pony-explicit"
      }
    }
  }
}
```

The child wins for ordinary fields. Arrays and nested objects are replaced,
not concatenated or recursively merged. Two fields get a focused merge:

- `quality` keeps parent keys that the child does not override;
- `providerOptions` keeps parent provider namespaces and merges each provider's
  immediate option keys. A deeper object such as `bindings` is still replaced
  as a whole.

Inheritance may span several styles. Unknown parents, self-reference, and
cycles are errors. Every child must declare `outDir`; output ownership is never
inherited. Omission means inherit, and there is no `null` deletion marker.
Defaults and generator constraints are applied after the chain is resolved.

Only the resolved style reaches planning. A parent edit to a pixel-affecting
field therefore changes every child's spec hash; a quality-policy edit changes
the child's derived quality state without buying new provider art. `extends`
itself is not runtime or lockfile state.

Generator-specific fields are validated before planning. Important constraints:

- `1dir` is square; use style/asset `size` rather than width/height.
- When `size` and `styleImages` are both present, PixelLab derives size from
  the largest reference image and the declared size is advisory.
- `map` supports arbitrary asset `width` and `height` but not forced palettes
  or style images. `enforcePalette` still holds its output to the palette.
- `pixflux` accepts a forced `palette` and returns inline output; it has no
  style-image support.
- `imagePro` sends `palette` (2 to 256 colours) as PixelLab's beta target
  palette: every pixel of every candidate is one of those colours. Add
  `paletteName` to name it and `maxColors` to cap each candidate's colours.
  PixelLab 0.4.130's target palette now reaches more tools the same way; see
  [Target palette](./GENERATORS.md#target-palette) for which asset shapes and
  modes send it. Cost is unchanged by it, but unmeasured outside `imagePro`.
- `tiles` cannot combine `tileFeature` with `styleImages` because the provider
  rejects connectable features in style-tile mode.
- ComfyUI `frames` derives its count from one 2–64 item `providerInputs`
  sequence, renders one still per item, and reviews the ordered set atomically.

See [generator selection](./GENERATORS.md) for costs and trade-offs.
See [mixed-provider projects](./MIXED_PROVIDERS.md) when styles in one manifest
need different backends and budget units.

## Palette enforcement

```json
{
  "styles": {
    "gb": {
      "generator": "map",
      "outDir": "art/gb",
      "palette": ["#0f380f", "#306230", "#8bac0f", "#9bbc0f"],
      "enforcePalette": true
    }
  }
}
```

With `enforcePalette`, `fetch` maps every visible pixel of a downloaded PNG
to the nearest palette colour (redmean distance, no dithering) before the
file is written, and records what it did on the lock entry:

```json
"postprocess": { "palette": { "colors": ["#0f380f", "..."], "dither": "none", "distance": "redmean" } },
"outputs": [{ "path": "art/gb/anvil.png", "sha256": "<snapped>", "raw": "<provider bytes>" }]
```

`sha256` is the file on disk. `raw` is the provider's bytes before snapping,
present only when snapping changed something; a provider that honoured the
palette leaves the file, and the record, exactly as it came. Both live in
the content cache, so the step can be undone or redone without a download.

The flag is not part of the spec hash. Turning it on for a style with
generated art makes `plan` report each entry as `recoverable`, and the next
`fetch` (or `gen`, or `restore`) re-applies the rule to the files already on
disk, spending nothing. Turning it off puts the provider's bytes back the
same way. Changing the colours themselves is a different matter: `palette`
is sent to providers, so it is in the spec hash and a change is `stale`.

A file you changed by hand is never re-snapped; it shows as `orphaned` and
waits for `--force` or `pixelkiln edit`. GIF output passes through untouched.
Transparent pixels keep their alpha and get zeroed colour so the same
picture always has the same bytes.

`enforcePalette` and a `quality` profile are different tools. Enforcement
is one deterministic step on the provider's bytes with no external
dependency and no review gate. A quality profile recovers the native pixel
grid with Pixel Art Fixer first, then applies its own closed palette, and
holds packaging until a person approves the result.

## Quality profiles

A style can declare the derived art it is willing to ship:

```jsonc
{
  "styles": {
    "environment": {
      "generator": "map",
      "outDir": "assets/generated/environment",
      "quality": {
        "outDir": "assets/final/environment",
        "palette": ["#141b1e", "#23312a", "#526a8d", "#709fcf", "#f1bb70"],
        "minGridConfidence": "high",
        "minTransparency": 0.2,
        "fixerPython": ".pixelkiln/pixelfixer/bin/python"
      }
    }
  }
}
```

| Field | Type/default | Meaning |
|---|---|---|
| `outDir` | string, required | Manifest-relative root for refined PNGs and their `.pixelkiln.json` quality records. |
| `palette` | 2–256 unique hex colors | Closed final palette. PixelKiln applies it without dithering after native-grid recovery. |
| `minGridConfidence` | `high` | Lowest accepted Pixel Art Fixer result: `high`, `medium`, or `low`. |
| `minTransparency` | number 0–1 | Optional minimum transparent share for isolated assets. Omit it for opaque scenes. |
| `fixerRevision` | tested pinned revision | Exact Pixel Art Fixer revision recorded in the quality companion. |
| `fixerPython` | `PIXELKILN_PIXEL_FIXER_PYTHON`, then `python3` | Manifest-relative Python executable containing Pixel Art Fixer. An absolute path is also accepted. |
| `fps` | integer 1–60, `12` for `frames` | Playback rate stored with a ComfyUI frame set and used by its review preview. |

The raw provider output remains under the style's normal `outDir`. The quality
output keeps the asset's relative category and filename under `quality.outDir`
and always uses PNG. A ComfyUI frame set writes role-stable names such as
`walk-frame-00.png` and one shared `walk.pixelkiln.json` record. PixelKiln reads
`asset.source` for an ordinary asset; otherwise it requires intact downloaded
PNG bytes from the lockfile.

Quality settings do not participate in the provider spec hash. Changing the
palette, threshold, fixer revision, interpreter, or final output directory
never schedules paid generation. The interpreter is execution configuration,
so changing only `fixerPython` does not invalidate already-refined output.

Run the profile as a batch, review its PNGs, and record approval per result:

```bash
pixelkiln refine --style environment
pixelkiln refine approve \
  --from assets/final/environment/mountain.pixelkiln.json \
  --reviewer "Your Name"
pixelkiln refine check --style environment
```

`plan` reports raw and quality state separately. `plan --check`, `pack`, and
`mount` fail until each selected profile output is current and approved. Pack
and mount use the approved derived PNG and retain its quality record in their
provenance. A stale generation spec blocks the gate even when an approval for
the old raw bytes still exists. Repeating `refine` preserves pending and approved records; use
`--force` only when you intend to rebuild current output and reset approval.
`pack` includes every approved frame. A mounted frame-set asset must declare
`outputRole`, because one fixed cell cannot hold an animation implicitly.

Quality profiles support single-image `map`, `1dir`, and `pixflux` styles plus
atomic ComfyUI `frames`. The frame record binds every source and output, one
palette, fps, ordered roles, and each frame's detected step and phase. A grid
disagreement rejects the whole set. The schema rejects `tiles` and provider
`animation`, whose output contracts differ. See
[Quality gates](./QUALITY.md#manifest-quality-profile) for the release workflow.

## Provider-specific fields

Each experimental provider adds style and asset fields of its own, under
`providerOptions.<provider>` on the style and `providerInputs` on the asset.
They are documented with the provider:

- [Retro Diffusion](./RETRO_DIFFUSION.md#manifest-fields): still styles,
  tilesets, and GIF or spritesheet animation.
- [ComfyUI](./COMFYUI.md#manifest-fields): a committed workflow, its bindings,
  revisions, and atomic frame sets.
- [Scenario](./SCENARIO.md#manifest-fields): hosted model ids and Compute
  Unit ceilings.

Only the active provider's object is resolved and hashed, so one style can
carry settings for more than one provider and switch between them by
changing `provider` alone:

```jsonc
{
  "provider": "pixellab",
  "styles": {
    "environment": {
      "generator": "map",
      "outDir": "assets/generated/environment",
      "providerOptions": {
        "retrodiffusion": { "promptStyle": "rd_plus__default", "numImages": 4 },
        "comfyui": { "workflowFile": "workflows/still-api.json", "outputNodeId": "9" },
        "scenario": { "modelId": "model_bfl-flux-2-dev", "maxComputeUnits": 60 }
      }
    }
  },
  "assets": { "keep": { "prompt": "a mountain keep at dusk" } }
}
```

`providerInputs` on an asset is the same idea per asset, for providers that
declare bindings (ComfyUI); a provider without them rejects a non-empty
object rather than ignoring it.

## Derived and external assets

Not every asset is generated. Art recolored from another asset, or built by a
script, still belongs in `plan`, the lockfile, and quality snapshots. Two
asset kinds declare that, and they are deliberately separate: one pixelkiln
makes itself, one it only keeps track of.

### `derive`: made by pixelkiln from existing pixels

```json
"hedge_autumn": { "derive": { "from": "hedge", "transform": "recolor", "map": { "#4a7a3a": "#b8742c" } } },
"hedge_2x":     { "derive": { "from": "hedge", "transform": "scale", "width": 64, "height": 64 } },
"tile_snapped": { "derive": { "file": "art/tile.png", "transform": "palette-snap", "palette": ["#000000", "#ffffff"] } }
```

The input is `from` (another asset of the same style) or `file` (a committed
PNG, relative to the manifest), never both. `recolor`, `palette-snap` and
`hue-shift` treat every pixel alike, so their `from` may be a set, a
character's rotations, a loop or a paperdoll layer: every image is
transformed and written under the same role, which is how one drawn layer
becomes several colours of it for nothing. The others take a single image.
The transform is one of:

| `transform` | Fields | Does |
|---|---|---|
| `recolor` | `map` | Replaces exact `#rrggbb` colors. Unmapped colors and every alpha value stay. |
| `palette-snap` | `palette` (2 to 256 colors) | Moves every visible pixel to the nearest palette color. |
| `hue-shift` | `degrees`, `hue`, `saturation`, `brightness`, `reference` | Turns each pixel's hue by `degrees` (-180 to 180) and multiplies its saturation and brightness, keeping its shading. `hue: [from, to]` limits it to hues in that window, clockwise, so `[330, 30]` is the reds. Greys and near-blacks are never touched, so outlines and steel stay as they are. `reference`, a list of PNGs, limits it further to pixels in a colour one of them uses: a character's own frames pick out its skin on a layer that also holds an item. |
| `scale` | `width`, `height`, `mode` | Resizes to the exact size. `nearest` (default) keeps hard edges; `box` averages the covered pixels, weighted by alpha. |
| `key-skin` | `skin`, `key`, `tolerance` | Repaints skin in a stand-in colour (`key`, default cyan), keeping its shading. `skin` lists the skin colours and `tolerance` how far a pixel may sit from one; with no `skin`, every pixel that is not outline is keyed. |
| `despeckle` | `reference` (1 to 64 PNGs), `tolerance` | Removes the ghost pixels an animation model leaves around a figure. `reference` names committed stills whose colours are the figure's own; a colour they barely use, on the outside of the figure, is removed. |

`gen` writes the file in the wave after its source lands, calls no provider, and
costs nothing in any unit. The plan reports a derived asset `stale`, free to fix,
when its source's recorded output, its `file`, the transform, or its parameters
change. An edit by hand makes it `orphaned`, like any generated file. The lock entry
records the input's hash under `derive`. A run that only derives needs no
provider key.

In a style with a `quality` profile, a derived asset waits until its source's
refined output is approved; `plan` and `refine` show it as blocked until then,
and `refine` counts it as blocked, not failed (it still exits 1, since the style
cannot be packed yet). Once approved, `gen` derives it, and it is refined and
approved like any other asset in the style.

### `external`: built elsewhere, tracked here

```json
"dock": { "external": { "builder": "python tools/iso_kit.py dock", "inputs": ["tools/iso_kit.py"] } }
```

pixelkiln never runs the `builder`; it is the command you run, recorded so the
plan can tell you what to do. `inputs` are files the builder reads. Their hashes
and the builder text are the asset's identity. Record the built file with
`adopt --local`, which stores the file's hash, the builder, and the inputs' hashes.

An external asset is never actionable, so `gen` skips it, including under
`--force`. The plan reports it as: `untracked` when the file exists but is not
recorded (run `adopt --local`), `orphaned` when the file is missing, when the
builder or an input changed, or when the file changed since it was recorded
(rebuild, then `adopt --local --force`), and `ok` otherwise.

## Characters and mirrors

A `character` style holds a base drawn facing 4 or 8 directions, states, and
loops, with a `mirror` asset for the direction that faces the other way,
made locally at no cost. The shapes, engines, references, and costs have
their own page: [Characters](./CHARACTERS.md) and
[Mirrors](./CHARACTERS.md#mirrors).

```jsonc
{
  "styles": {
    "cast": {
      "generator": "character",
      "outDir": "art/characters",
      "mode": "pro-flash",         // standard, v3, pro, or pro-flash
      "template": "custom",        // mannequin, a quadruped, or custom (pro-flash)
      "size": 96
    }
  },
  "assets": {
    "bot": {
      "prompt": "small round orange robot with one blue eye",
      "reference": "refs/bot-south.png"      // rotate this sprite instead of drawing from text
    },
    "bot.dented": {
      "prompt": "shell dented, one arm hanging loose",
      "state": { "of": "bot", "paletteFromReference": true }
    },
    "bot.walk.west": {
      "prompt": "walking in place, short legs stepping",
      "animation": { "of": "bot", "direction": "west", "frames": 12, "fps": 12 }
    },
    "bot.walk.east": { "mirror": "bot.walk.west" },     // flipped locally, 0 generations
    "bot.bust": { "portrait": { "of": "bot", "size": 64 } },  // no prompt; drawn from bot's pixels
    "bot.walk.west.armored": { "outfit": { "of": "bot.walk.west", "reference": "refs/armor.png" } }
  }
}
```

## Starting from an image

A `pixflux`, `map` or `isometricTile` asset can start from a PNG instead of
from nothing:

```json
"gold_knight": {
  "prompt": "a knight in golden armor with a red cape",
  "initImage": "art/knight.png",
  "initImageStrength": 100
}
```

PixelLab reworks the image toward the prompt. `initImageStrength` (1 to 999)
sets how strongly the starting image holds, and its default of 300 holds much
harder than the number suggests. Measured on a 64x64 knight with the prompt
above (November 2026, the same on `pixflux` and `map`):

| Strength | Result |
|---|---|
| 30 | The prompt wins: a new gold knight at about the same scale and placement. |
| 100 | A blend: the original silhouette and armor, with gold trim and a red cape. |
| 300 (default) | The starting image, lightly redrawn. No gold, no red. |
| 800 | The starting image, all but unchanged. |

So to restyle a sprite while keeping its shape, set about 100; leave the
default only when you want a faithful redraw. For a controlled edit of an
existing asset, with a parent the plan tracks, a
[revision](./REVISIONS.md) is the better tool; `initImage` is for a loose
starting file.

The file is hashed into the asset's identity, with the strength when it is
set, so replacing it marks the asset stale and renaming it does not. A missing
file is a manifest error, and a file changed between `plan` and `gen` is
refused at submit. It costs nothing extra: each of these billed the
generator's usual 1 generation.

## Controlled revisions

```jsonc
{
  "assets": {
    "keep-rough": {
      "prompt": "rough mountain keep",
      "source": "concepts/keep.png"
    },
    "keep-winter": {
      "prompt": "preserve the keep silhouette; add snow and ice",
      "width": 96,
      "height": 96,
      "revision": {
        "mode": "image-to-image",
        "from": "keep-rough",
        "strength": 0.3
      }
    }
  }
}
```

| Revision field | Type | Meaning |
|---|---|---|
| `mode` | enum, required | `image-to-image`, `inpaint`, `outpaint`, `reduce-colors`, `correct-pixelart`, `remove-background`, `normal-map`, `animate`, `animate-pixminimax`, `animate-skeleton`, `interpolate`, or `edit-animation`. The selected provider must opt into the mode. |
| `from` | asset id, required | Parent asset, in this asset's style unless `fromStyle` names another. Self-references, unknown ids, and cycles are rejected. A parent written as a set (a character's directions, an animation's frames) is read as every member: `reduce-colors`, `correct-pixelart`, and `edit-animation` take the whole set in one call, and `normal-map` takes an animation's frames as one strip but refuses a set of directions; the other modes refuse it. See [Revising a whole set at once](./REVISIONS.md#revising-a-whole-set-at-once). |
| `fromStyle` | style id | The style the parent lives in, when it is not this asset's own. The parent must be an asset in that style, and styles may depend on one another but not in a cycle. See [Across styles](./REVISIONS.md#across-styles). |
| `mask` | string | Manifest-relative PNG required for `inpaint`; rejected for the other modes. Its dimensions must match an available source. |
| `strength` | number 0–1 | Workflow edit/denoise strength (`image-to-image`, `correct-pixelart`); rejected for `reduce-colors`, `remove-background`, `normal-map`, `animate`, `animate-pixminimax`, `interpolate`, and `edit-animation`. Interpretation is provider- and model-specific. |
| `numColors` | integer 2–256 | `reduce-colors` only. Target palette size; mutually exclusive with `paletteImage`. |
| `removalTask` | `simple` or `complex` | `remove-background` only. `simple` (PixelLab's default) is faster for flat backgrounds; `complex` handles detailed edges. |
| `convention` | `opengl` or `directx` | `normal-map` only. `opengl` (PixelLab's default) is green up, for Godot, Unity, and Phaser; `directx` is green down, for Unreal. A `normal-map` revision is refused in a style with `enforcePalette` or `quality`; see [Normal maps](./REVISIONS.md#normal-maps). |
| `paletteImage` | string | `reduce-colors` only. Manifest-relative image whose colors become the palette; unlike `mask`, no size relationship to the source is required. |
| `dithering` | enum | `reduce-colors` only. `none` (default), `2x2`, `4x4`, or `8x8`. |
| `ditheringStrength` | number 0–10 | `reduce-colors` only. Ignored when `dithering` is `none`. |
| `frames` | integer 4–40, even | `animate`/`animate-pixminimax` only. `animate` caps at 16 (even); `animate-pixminimax` allows up to 40 in multiples of 4. Rejected for `animate-skeleton` (frame count comes from `keypointsFile` instead), `interpolate`, and `edit-animation`. |
| `fps` | integer 1–60 | `animate`/`animate-pixminimax`/`interpolate`/`edit-animation` only. Playback rate recorded with the frames; the provider does not store one. Defaults to the parent's own rate when it is a loop, else 8. |
| `lastFrame` | string | `animate`/`animate-pixminimax`: manifest-relative image pinning where the motion ends, turning an open-ended animation into an interpolation. `interpolate`: required, the ending keyframe (the parent is the start); it must match the parent's size. |
| `direction` | enum | `animate-pixminimax`/`animate-skeleton`. Optional for the former (a caption field PixelLab otherwise reads off the image); **required** for the latter. |
| `enhancePrompt` | boolean | `animate`/`animate-pixminimax` only. Lets the provider expand the prompt into a fuller motion description first, for an extra documented +0.05-generation surcharge. |
| `driftThreshold` | number ≥ 0 | `animate`/`animate-pixminimax` only. Colour de-flicker sensitivity: frames drifting from the first beyond it are corrected toward it; `0` corrects every frame. Omit for PixelLab's default. |
| `subjectDescription` | string ≤ 300 | `animate-pixminimax` only. What the parent shows, one noun phrase; PixelLab reads it off the image when omitted and can decline some images. |
| `initialPose` | string ≤ 300 | `animate-pixminimax` only. The pose the parent is in; read off the image when omitted. |
| `keypointsFile` | string, required for `animate-skeleton` | Manifest-relative JSON file (`src/skeleton.ts`'s `SkeletonSetSchema`): the pose the source is already in, plus 3–15 per-frame poses, or, with a custom `rig` in the file (`estimate-skeleton --custom`), 1–15 poses that name the rig's joints. See [Skeleton-driven animation](./REVISIONS.md#skeleton-driven-animation). |
| `writeMotionFrames` | integer 3–15 | `animate-skeleton` only. PixelLab writes this many frames of motion from the asset's `prompt`, starting from the file's `firstFrameKeypoints`, instead of the file's own `frames` (which may then be empty). Works with the 18 joints or a custom rig. |
| `skeletonTemplate` | string | `animate-skeleton` only. Body a joint's missing `depth` is taken from: `mannequin` (default), `bear`, `cat`, `dog`, `horse`, or `lion`. With a custom rig and no template, `dog` is used for a rig whose `kind` is `four-legged` and `mannequin` otherwise. |
| `description` | string | `animate-skeleton`: what the subject *looks like* (colours, clothing, held items) — the asset's own `prompt` is sent as the motion's short label instead. `remove-background`: a hint naming the foreground. Rejected on other modes. |
| `engine` | enum | `image-to-image`/`inpaint` only. `pro-flash` draws the edit with PixelLab's Pro Flash edit or inpaint endpoint instead of the default Pro one: 5–9 generations instead of 10–25, 32 to 256px per side in multiples of 4, no `strength`. Omit for the default. |

The parent may use committed `source`, downloaded generated output, or a
current approved quality output. Parent and mask hashes participate in the
child spec hash; file paths do not. `plan` reports `blocked` and schedules no
spend until every dependency is current. The check repeats immediately before
submission.

ComfyUI is the first adapter with revision support. Its workflow must bind the
source image and, when applicable, mask and strength. Other built-in providers
reject the revision during offline resolution. See
[Controlled asset revisions](REVISIONS.md) for the full gate and
[Set up ComfyUI](COMFYUI.md#controlled-revisions) for workflow details.

## Prompt and override resolution

```jsonc
{
  "styles": {
    "base": { "generator": "map", "outDir": "art/base", "promptPrefix": "pixel-art prop", "promptSuffix": "transparent background" },
    "mono": { "extends": "base", "outDir": "art/mono", "promptSuffix": "one-bit, transparent background" }
  },
  "assets": {
    "star": {
      "prompt": "a golden star",
      "promptByStyle": { "mono": "a five-pointed star" }   // colour words would fight the style
    }
  }
}
```

Prefix, subject, and suffix are trimmed and joined with ", ": `base/star`
is sent as "pixel-art prop, a golden star, transparent background" and
`mono/star` as "pixel-art prop, a five-pointed star, one-bit, transparent
background". For each participating style/asset pair:

1. Resolve the style provider, falling back to the top-level default.
2. Choose `promptByStyle[styleId]` when present, otherwise `prompt`.
3. Apply the style prefix and suffix.
4. Apply generator dimensions and the effective provider's settings.
5. Merge style and asset tags.
6. Resolve and hash revision parents and masks, when declared.
7. Derive a deterministic spec hash from every setting that changes generated
   pixels, including style-image and revision-input hashes.

Project root, output path, and tags are excluded from the pixel identity, so
moving a checkout or retagging does not buy new art. Prompt, size, palette,
seed, view, provider choice, reference-image bytes, and revision input bytes do
change identity.

## Stable-cell mounting

```jsonc
{
  "styles": {
    "ground": {
      "generator": "tiles",
      "outDir": "assets/tiles/src",
      "mount": {
        "base": "assets/tiles/spritesheet.png",
        "cellWidth": 32,
        "cellHeight": 32,
        "out": "assets/tiles/spritesheet.png"
      }
    }
  },
  "assets": {
    "rough_grass": {
      "prompt": "unmown dark grass",
      "cell": [6, 2],
      "outputRole": "tile-03"
    }
  }
}
```

`base` is optional; omission starts from transparency. `out` may equal `base`.
Assets without `cell` are not mounted. Two assets cannot own one cell. A
sprite larger than its cell is reported and skipped rather than cropped.
`source` lets a remapped or hand-edited committed file replace generated input
without losing the declarative placement; `sourceByStyle` does the same for one
style. `pixelkiln edit` manages both for hand edits.

## Filenames and output roles

The default output is `<outDir>/<category>/<assetId>.png` when `category` is
set, otherwise `<outDir>/<assetId>.png`; `file` overrides it. Structural sets
expand one asset into `outputs[]` with stable roles such as `tile-00` and
filenames such as `terrain-tile-00.png`. Consumers should use roles rather than
assuming array position. See [tiles](./TILES.md).

```jsonc
{
  "styles": { "base": { "generator": "map", "outDir": "art/base" } },
  "assets": {
    "anvil": { "prompt": "an anvil" },                              // art/base/anvil.png
    "hammer": { "prompt": "a hammer", "category": "tools" },        // art/base/tools/hammer.png
    "sign": { "prompt": "a shop sign", "file": "ui/shop-sign.png" }  // art/base/ui/shop-sign.png
  }
}
```

A set keeps the same stem and adds the role: a character base `bot` in a
style with `outDir: "art/cast"` lands as `art/cast/bot-south.png`,
`bot-west.png`, and so on; a loop as `bot.walk-frame-00.png` onwards.

Two assets may not write the same file. The check compares paths
case-insensitively, because `Hero.png` and `hero.png` are one file on the
default macOS and Windows filesystems, and it includes the member files that
are known before generation: a character base's, state's, or equipment item's
rotations for its declared directions, and a ComfyUI frame set's numbered
frames. An asset named `bot-south` beside a character base `bot` in the same
directory is therefore a manifest error naming both assets. Members named after
what the provider returns (tiles, loop frames) are not known in advance.

## Parallax sets

A `parallax` set names a background's layers, far to near, for `pixelkiln
parallax preview` and `export`. It changes nothing about generation. The
assets it names are planned, generated and locked as usual. A set id is
letters, digits, `-` and `_`, since it names folders and a Godot node. The
[parallax guide](./PARALLAX.md) walks through building one.

| Set field | Required | Meaning |
|---|---|---|
| `view` | yes | The game's view in pixels, `[width, height]`. |
| `travel` | no | How far the camera moves sideways across the level. Defaults to twice the view's width. |
| `climb` | no | How far the camera climbs. Defaults to 0. |
| `palette` | no | What a layer's `tint` snaps to: a style id, for that style's `palette`, or a list of colours. Without it, a tint snaps to the colours already in the picture. It is also what `times` swap from. |
| `times` | no | Other times of day, by name (letters, digits, `-` and `_`, up to 15): `{ "night": { "palette": "night", "cool": true } }`. Each swaps the set's `palette` for its own by luminance rank. `palette` is a style id or a list of colours; `cool` maps only onto colours whose blue is at least their red. Needs the set's `palette`. Godot exports carry the times in a shader; Tiled and LDtk get a map per time. |
| `layers` | yes | 1 to 32 layers, far first. |

| Layer field | Required | Meaning |
|---|---|---|
| `asset` / `file` / `sky` / `run` | one of them | A manifest asset, read from the lockfile once generated; a picture on disk, relative to the manifest; flat colour bands, top to bottom, with a dithered step between neighbours; or a run of silhouettes, each `{ "asset": … }` or `{ "file": … }`, laid left to right. A one-colour `sky` is a flat fill. |
| `style` | when the asset has several | Which style's generation an `asset` layer uses. |
| `name` | no | The layer's name in exports. Defaults to the asset id, the file name, or `sky`. |
| `speed` | yes | The fraction of the camera's sideways movement the layer moves, 0 to 4: 0 stays put, 1 moves with the level, above 1 is nearer than the level. |
| `speedY` | no | The same for the climb. Defaults to `speed` when the set climbs and to 1 when it does not. |
| `x` | no | The layer's left edge. The canvas starts at the view's top-left when the camera starts. |
| `bottom` | no | The canvas row the layer's foot sits on. Defaults to the view's height. |
| `extend` | no | Repeat the bottom row downward: `true` to the foot of the view, or a number of rows. |
| `repeat` | no | Repeat sideways. Defaults to `true`. |
| `repeatY` | no | Repeat vertically, for an endless climb. |
| `seed` | no | A run's layout. Defaults to a number taken from the layer's name. |
| `step` | no | How far across one run sprite the next starts, as a fraction of its width. Defaults to 0.72. |
| `gap` | no | Up to this many more pixels between run sprites, at random. Defaults to 16. |
| `jitter` | no | Moves each run sprite's foot up or down by up to this many pixels. Defaults to 0. |
| `width` | no | A run's length. Defaults to everything the camera sees of the layer. A repeating run is laid as a loop of this width. |
| `loop` | no | Make a picture that repeats sideways join smoothly, before `foot` and `tint`: `cut` crops it to the two columns, at least 60% of the width apart, that best continue into each other; `crossfade` blends its last eighth into its first and snaps the blend to the picture's colours; `mirror` adds a flipped copy beside it. Not on `sky`, a `run` or a layer with `"repeat": false`. |
| `foot` | no | Trim the picture to its opaque box, then thin out this fraction of it from the bottom with a 4×4 ordered dither, above 0 up to 1. A layer that repeats sideways keeps its width. In a run, each sprite is finished before it is laid. |
| `tint` | no | `{ "color": "#7f4776", "amount": 0.55 }`: mix the picture `amount` of the way to `color`, then snap it to the set's `palette`. Applied after `foot`, to each sprite of a run. |

```jsonc
"parallax": {
  "dusk": {
    "view": [384, 216],
    "travel": 480,
    "palette": "silhouette",
    "layers": [
      { "sky": ["#405e9c", "#a596b9", "#f9b59c"], "speed": 0 },
      { "asset": "far-range", "loop": "cut", "bottom": 150, "speed": 0.125, "extend": true },
      { "run": [{ "asset": "cone" }, { "asset": "mesa" }], "bottom": 176, "speed": 0.5, "jitter": 4,
        "foot": 0.3, "tint": { "color": "#403a61", "amount": 0.4 } },
      { "file": "finished/near.png", "bottom": 256, "speed": 1 }
    ]
  }
}
```

The manifest refuses an `asset` it does not declare, in a layer or a run, a
`style` the asset is not generated under, a layer name used twice, the run
fields on a layer that is not a run, `foot` or `tint` on a `sky` layer, `foot`
with `extend`, `loop` on a `sky` layer, a run or a layer that does not repeat,
`times` on a set without a `palette`, and a set or time `palette` style that
does not exist or has no palette.

## Validation and editor setup

Regenerate the checked-in schema after changing the Zod manifest types:

```bash
npm run schema
git diff -- schema/manifest.schema.json
```

Run `pixelkiln doctor --dry-run` for local references and project-state checks,
then `pixelkiln plan` to see the resolved work and cost before spending.
