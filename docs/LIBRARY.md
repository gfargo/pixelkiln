# Library API

PixelKiln's public package entry point exposes the same provider-independent
primitives used by the CLI. Use these when a build tool, editor integration, or
game pipeline needs structured results instead of terminal output.

## Open a project

```ts
import { openProject, resumeActions, summarize } from "pixelkiln"

const project = await openProject("pixelkiln.manifest.json")
const plan = await project.plan()
const remaining = resumeActions(project.specs, project.lock)

console.log(summarize(plan))
for (const group of plan.groups) {
  console.log(`${group.provider}: ${group.cost} ${group.costUnit}`)
}
for (const action of remaining) console.log(`pixelkiln ${action.command}`, action.keys)
```

`openProject(manifestPath, options)` is the sequence the CLI runs before any
command: read `.env.local` and `.env` beside the manifest (and in the working
directory) into `process.env` without overriding anything already set, load
the manifest, resolve specs, load the lockfile, and canonicalise its output
paths for this checkout. Options: `lockPath` (default `pixelkiln.lock.json`
beside the manifest), `styles` and `assets` filters, and `env: false` to leave
`process.env` alone.

The returned `Project` carries `manifestPath`, `root`, `lockPath`, `loaded`,
`specs`, and `lock`, plus `plan()`, `saveLock()`, `reload()`, `providers()`,
and `provider(id, mode)`, which hands out one adapter per id for the life of
the object (`"online"` needs credentials; `"downloads"` only fetches recorded
objects). The lower-level calls below take `project.specs`, `project.lock`,
and `project.lockPath` directly:

```ts
const provider = project.provider("pixellab")
await submit(provider, project.loaded, plan.actionable, project.lock, project.lockPath)
await poll(provider, project.lock, project.lockPath, { specs: project.specs })
await fetchAssets(provider, project.specs, project.lock, project.lockPath)
```

## Load, resolve, and plan by hand

The pieces `openProject` composes are exported for callers that need one of
them alone, for example a manifest with no lockfile yet, or specs resolved
against a provider the registry does not know.

```ts
import { buildPlan, loadLock, loadManifest, resolveSpecs } from "pixelkiln"

const loaded = await loadManifest("pixelkiln.manifest.json")
const specs = await resolveSpecs(loaded)
const lock = await loadLock("pixelkiln.lock.json")
const plan = await buildPlan(specs, lock)
```

`loadManifest` resolves style inheritance before returning. Callers receive
ordinary, fully validated styles with defaults applied; the hand-authored
`extends` marker is not present in `loaded.manifest`. Parent changes therefore
flow into child specs without extra work in library integrations.

Planning performs no provider calls and spends nothing. `resolveSpecs` uses each
style's provider or the manifest default, then lets that offline adapter's
`supports()` and `estimate()` methods determine cost unit and candidate count.
Passing `options.provider` deliberately overrides that routing for custom
orchestration and tests. A provider may also resolve local files before hashing.
The ComfyUI adapter uses that hook to parse and hash a workflow JSON file without
contacting the server. `Provider.resolveInputs` does the same for per-asset
provider values: it can keep an absolute file path in the runtime spec while
returning a content-only identity for hashing and provenance. A resolved spec
has the fully inherited style and asset settings plus its effective provider
and deterministic spec hash. Optional
quality settings resolve separately and do not affect provider identity or cost.
Revision settings resolve into `spec.revision`, including the nested parent
spec, absolute input paths for I/O, content hashes, measured dimensions, mode,
and optional strength. Paths are excluded from the hash; input bytes are not.

`plan.groups` is the authoritative cost view. Each group contains `provider`,
`costUnit`, `cost`, `candidates`, and its actionable items. For compatibility,
`plan.cost` and `plan.costUnit` retain the single-provider projection; both are
`null` when a plan spans providers or units.

`resumeActions` groups current paid-work states into `poll`, `pick`, and
`fetch`. It ignores stale specs and entries missing the remote id needed by
their stage. It also excludes incomplete multi-request checkpoints; those
remain actionable in `buildPlan` and must return through `submit`.

For custom orchestration, inspect the dependency gate directly:

```ts
import { inspectRevisionReadiness, requireRevisionReady } from "pixelkiln"

const readiness = await inspectRevisionReadiness(spec, lock)
if (readiness && !readiness.ready) console.error(readiness.reason)

// Run again at the boundary where provider work would begin.
await requireRevisionReady(spec, lock)
```

`buildPlan` already does the first check and reports an unsafe child as
`blocked`. `submit` does the second check automatically. Providers advertise
accepted modes with optional `supportsRevision(mode)`. Omission means no
revision support and makes resolution fail offline.

## Inspect every generation

`buildGallerySnapshot` is the offline, serializable view behind
`pixelkiln gallery`: every lock entry with its plan state, outputs, quality
record, lineage, and manifest intent, plus lock entries the manifest no longer
declares. It is built from the same sources as `buildPlan` and contacts no
provider.

```ts
import { buildGallerySnapshot, openProject, renderGallery, serveGallery } from "pixelkiln"

const project = await openProject("pixelkiln.manifest.json")
const { snapshot, media } = await buildGallerySnapshot(project)

for (const item of snapshot.items) {
  console.log(item.key, item.state, item.cost, item.costUnit, item.outputs.map((o) => o.sha256))
}
```

`buildWorkspaceGallerySnapshot({ workspace, workspacePath })` does the same
for every project a workspace catalog registers, namespacing item ids as
`project:style/asset` and listing an unreadable project's error under
`snapshot.workspace.projects` instead of throwing.

`renderGallery(snapshot)` returns the self-contained HTML page, and
`serveGallery({ load })` runs the localhost server; `load` is called again for
every page load and `/api/gallery.json` request, and `media` is the exact
allowlist of files the server will read. Output URLs inside the snapshot are
only meaningful while that server runs. The server answers only to
`127.0.0.1:<port>` and `localhost:<port>` (other Host headers get 421), and a
write must carry one of those origins and the `X-Pixelkiln-Session` header set
to `server.session`.

Passing `edit: createGalleryEditHandler({ manifestFor, reload, loadProject })`
adds the one write route behind `pixelkiln gallery --edit`, which also carries
the page's hand-edit actions (`start-edit`, `detach-edit`, `save-edit`);
`editor: createGalleryEditorHandlers()` adds the in-browser editor beside it.
`applyManifestEdit(path, edit)`
is the underlying primitive: it patches the raw manifest JSON, preserves the
file's indentation, refuses to write when the file's hash no longer matches
`expectedSha256` (`ManifestDriftError`), and validates the result through
`loadManifest` and `resolveSpecs` before the rename (`ManifestEditError`).
It never touches the lockfile or a provider.

`createGenerateHandlers({ loadProject, providerFor, budget, reload })` is the
generation side of `pixelkiln gallery --budget`: `start` validates a request
against `buildPlan` and the session budget and runs `submit`, `poll`, and
`fetchAssets` as a background job; `status` reports jobs and spend; `review`
and `applyReview` host the `pick` sheet for a job's waiting keys. The sheet
itself comes from `prepareReview`, which `runPicker` also uses: it gathers the
candidate groups, the local files the sheet may load, and the apply step,
without an HTTP server of its own. Those files (`session.assets`, exact route →
path and content type) are revision sources, the art a regeneration replaces,
and any frame or candidate the provider cached on local disk, such as
PixelLab's decoded animation frames. A browser will not load a `file://` image
into a page served over HTTP, so the sheet names each of those by its route,
under `routePrefix` when one is given; a host that embeds the sheet must serve
every route in `assets`. Hosted provider URLs reach the sheet unchanged.

## Hand edits and the in-browser editor

A hand edit never touches the generated file: it is a sibling under
`<outDir>/edits/` that the manifest points at with `source` (or
`sourceByStyle`), so `plan` keeps the generation `ok` while `packStyle`,
`mountStyle`, and `exportTileset` place the edit. `startHandEdit` and
`saveHandEdit` are what `pixelkiln edit` and the gallery's editor call:

```ts
import {
  detachHandEdit,
  readHandEditCompanion,
  saveHandEdit,
  startHandEdit,
} from "pixelkiln"

const spec = specs.find((s) => s.styleId === "base" && s.assetId === "anvil")!
const started = await startHandEdit(loaded, lock, spec)   // copies, declares, idempotent
started.members                                           // one file, or one per member of a set
await saveHandEdit(loaded, lock, spec, {
  png: bytesFromYourEditor,                                // or frames: [{ role, png }] for a set
  project: pxoBytes,                                       // optional layered file kept beside it
  editor: "your-editor@1.0", protocol: 3,
})
await readHandEditCompanion(started.editPath)             // { version: 2, outputs: [{ role, basedOn, sha256 }], … }
await detachHandEdit(loaded, spec)                        // manifest only; the files stay
```

`saveHandEdit` validates every PNG, checks its size against the generated
art, refuses a set whose members changed, replaces the files atomically, and
writes the companion; `startHandEdit` and `saveHandEdit` take
`expectedSha256` so a stale caller is refused with `ManifestDriftError` when
the manifest must change. `handEditPath`, `handEditMembers`, and
`sourceOutputPath` give the file layout without writing anything.

The in-browser editor is a pinned Pixelorama build the package does not carry:
`EDITOR_PIN` names its release and file hashes, `editorStatus()` says whether
it is installed under `editorDir()`, and `installEditor({ onProgress })`
fetches and verifies only what is missing. `createGalleryEditorHandlers()`
is the `editor` option `serveGallery` takes to report, install, and serve it;
the page speaks the bridge protocol documented in
`tools/pixelorama-bridge/README.md`.

## Audit and gate generated art

```ts
import { auditStyle, evaluateAudit } from "pixelkiln"

const audit = await auditStyle(loaded, specs, "neon", lock)
const result = evaluateAudit(audit, {
  maxDistance: 35,
  minTransparency: 0.1,
  maxColors: 128,
  sigma: 1.5,
})

if (!result.safe) console.error(result.violations)
```

Audits evaluate every structural output separately. Missing and unreadable
files make the result unsafe even when all measured assets pass. Standard
non-interlaced greyscale, indexed, RGB, greyscale-alpha, and RGBA PNGs are
normalized to RGBA before palette and transparency measurements.

Provider-neutral pixel refinement is also public. `refineFrameSet` accepts
ordered `{ role, path }` sources and writes one atomic multi-output record:

```ts
import { refineAsset, refineFrameSet, checkQualityRecord } from "pixelkiln"

await refineAsset({
  source: "candidates/mountain.png",
  output: "art/mountain-native.png",
  palette: ["#141b1e", "#23312a", "#709fcf", "#f1bb70"],
  fixerPython: ".pixelkiln/pixelfixer/bin/python",
})

const quality = await checkQualityRecord("art/mountain-native.pixelkiln.json")
if (!quality.safe) console.error(quality.reasons)

await refineFrameSet({
  sources: [
    { role: "frame-00", path: "raw/idle-00.png" },
    { role: "frame-01", path: "raw/idle-01.png" },
  ],
  output: "art/idle.png",
  fps: 12,
  palette: ["#161321", "#49374f", "#c16c5b", "#f3d6b3"],
})
```

`refineAsset` reconstructs the native grid through a pinned Pixel Art Fixer
installation, applies the exact palette without dithering, audits the result,
and writes a managed `refine` artifact bundle. Human approval is a separate
`approveQualityRecord` call so automated generation cannot approve itself.

Manifest orchestration is public too:

```ts
import {
  inspectQualityProfile,
  refineQualityProfiles,
  requireApprovedQualitySources,
} from "pixelkiln"

await refineQualityProfiles(specs, lock, {
  fixerPython: ".pixelkiln/pixelfixer/bin/python",
})
const state = await inspectQualityProfile(specs[0], lock)
const approvedSources = await requireApprovedQualitySources(specs, lock)
```

Inspection is read-only. Batch refinement preserves current pending and approved
records unless `force` is explicit. `requireApprovedQualitySources` throws when
a selected profile is missing, stale, tied to another source, or not approved;
pass its result to `packStyle` as `sourceOverrides`.

For repository-wide image regression checks, snapshot and verify a portable
baseline:

```ts
import {
  checkQualityBaseline,
  resolveQualityInputs,
  snapshotQualityBaseline,
} from "pixelkiln"

const inputs = resolveQualityInputs([
  { id: "mountain", path: "../art/mountain-native.png" },
], "config/quality-inputs.json")

await snapshotQualityBaseline(inputs, "quality/pixelkiln.quality.json")
const regression = await checkQualityBaseline("quality/pixelkiln.quality.json")
if (!regression.safe) console.error(regression.cases)
```

`measureImageQuality` exposes the underlying PNG metrics. Baselines can also
bind a refinement record, which makes changed record bytes or stale source and
output hashes a hard failure. These APIs measure structural drift; they do not
replace the separate human review recorded by `approveQualityRecord`.

## Inspect and verify recipes

Recipe functions use the same offline path as the CLI:

```ts
import { installRecipe, listBundledRecipes, verifyRecipe } from "pixelkiln"

const available = await listBundledRecipes()
const installed = await installRecipe("comfyui/pixel-art-xl-environment@1.0.0")
const verification = await verifyRecipe(installed.destination, {
  modelRoot: "/path/to/ComfyUI/models",
})

if (!verification.ok) console.error(verification)
```

`RecipeSchema` validates the public v1 format. `recipeDigest` computes its
canonical metadata digest, and `resolveRecipe` accepts either a bundled selector
or local path. Installation is transactional and protects changed destination
files unless `force` is explicit. These calls never download dependencies or
contact a provider.

## Build sprite sheets

Use `packStyle` for one lockfile style or `packSprites` for an explicit list:

```ts
import { packSprites, packStyle } from "pixelkiln"

const sheet = packStyle(lock, "ground", loaded.root, {
  outputRoles: ["tile-00", "tile-01"],
})

const shared = packSprites([
  { id: "anvil", path: "/absolute/art/anvil.png" },
  { id: "hammer", path: "/absolute/art/hammer.png" },
])
```

Both return PNG bytes, a deterministic JSON-compatible atlas, and details for
skipped files plus source hashes for provenance. `packStyle` also lists the
sheet's `sets`: each multi-output asset with its member frame ids, and for a
frame set the fps its provider recorded (12 when none was). `renderSheetDocument(format, atlas, { imageName })`
turns that atlas into the document an engine reads, `aseprite` (sheet JSON
with a `frameTag` per set and per-frame durations) or `godot` (a
`SpriteFrames` resource with one looping animation per frame set), or the
generic atlas itself; `renderAsepriteSheet` and `renderGodotSpriteFrames`
are the two writers. Common non-interlaced PNG color
modes and bit depths are accepted as inputs; packed output is always RGBA.
Corrupt and interlaced inputs are skipped with a specific reason. `mountStyle`
and `mountSprites` provide declared-cell placement when existing atlas
coordinates must remain stable.

The CLI adds a `.pixelkiln.json` companion, stages the three members together,
restores the previous bundle after ordinary write failures, and leaves
byte-identical members untouched. Library consumers can apply the same behavior
with `writeManagedArtifactBundle()`, then use `verifyArtifactBundle()` to detect
changed sources, outputs, or metadata without rendering again. The managed
writer adopts pre-companion files only when byte-identical, refuses to replace
unowned or manually modified output, and accepts `{ force: true }` as an
explicit takeover. `writeArtifactBundle()` remains the lower-level transactional
primitive for callers with their own ownership policy.

Managed writes also keep a short-lived transaction journal beside the companion.
The next invocation rolls back an interrupted pre-commit promotion or completes
post-commit cleanup before checking ownership. Post-commit cleanup removes only
same-directory PixelKiln temp names, so it succeeds even when the next write
names fewer or different members. A rollback only touches destinations claimed
by the current write or by a fingerprint-valid companion of the bundle; an
unsafe journal or live concurrent writer is refused, `force` included, and the
error names `<companion>.transaction`.

## Export generated tiles

```ts
import { exportTileset } from "pixelkiln"

const exported = exportTileset(lockEntry, spec, {
  format: "tiled",
  manifestDir: loaded.root,
  imageName: "terrain.png",
  columns: 8,
})
```

The generic format preserves the complete provider rule object. Tiled, Godot
and LDtk exporters translate supported 4-edge and 4-corner rule sets and reject
unknown semantics rather than emitting plausible but incorrect adjacency.
See [TILES.md](./TILES.md) for file contracts and engine details.

For an isometric set, `exported.generic.footprint` is the ground diamond inside
each tile image, and `isometricFootprint(png, frames)` finds it from any atlas
PNG and its frame rectangles; see [isometric tiles](./TILES.md#isometric-tiles).

Sets that share a terrain (`connect`) export as one tileset with every terrain
through `connectedGroup()` and `exportMergedTilesets()`, the calls behind
`pixelkiln export --merge-connected`:

```ts
import { connectedGroup, exportMergedTilesets } from "pixelkiln"

// `specs` are the manifest's resolved specs; `lock` is its lockfile.
const group = connectedGroup(coastSpec, specs) // every linked set, parents first
const merged = exportMergedTilesets(
  group.map((spec) => ({ spec, entry: lock.entries[`${spec.styleId}/${spec.assetId}`]! })),
  { format: "godot", manifestDir: loaded.root, imageName: "coast.png" },
)
```

`merged.png`, `merged.document` and `merged.generic` are the same shape as
`exportTileset()` returns; `merged.generic.sets` lists the group. It throws for
a group with a sidescroller set or mixed tile shapes. See
[connected sets](./TILES.md#connected-sets).

## Render effects

`pixelkiln vfx` is a thin layer over exported functions. The local source,
[pixelfx](https://github.com/patch-gg/pixelfx), is not a dependency of
PixelKiln: install it yourself with `npm i github:patch-gg/pixelfx`.

```ts
import { loadPixelfx, listPixelfxEffects, makePixelfxVfx, renderPixelfx } from "pixelkiln"

const lib = await loadPixelfx()
const standalone = listPixelfxEffects(lib).filter((effect) => !effect.needsCharacter)

const made = await makePixelfxVfx(lib, {
  effect: "fire/torch",
  fps: 12,
  options: { seed: 4, palette: ["#102", "#43a", "#8cf", "#fff"] },
  out: "fx/torch",
})
console.log(made.paths.sheet, made.anchor, made.frames, made.sheetSha256)

const { frames, width, height, anchor } = renderPixelfx(lib, { effect: "pickups/coin-spin", margin: 4 })
```

- `loadPixelfx(from?)` looks for the library from the working directory, then
  from PixelKiln's own install, and throws a `PixelKilnError` with code
  `capability` and the install line as its `hint` when it is missing. Pass
  directories to look from somewhere else.
- `listPixelfxEffects(lib)` returns each effect's id, category, frame size,
  duration, `loop`, default `fps`, declared `options`, and `needsCharacter`.
- `renderPixelfx(lib, recipe)` renders in process and writes nothing. It
  returns `frames` (one RGBA `Buffer` per frame, straight alpha), `width`,
  `height`, `fps`, `loop`, and `anchor`, the effect's pivot on a frame.
- `makePixelfxVfx(lib, { ...recipe, out, name?, force? })` writes
  `<out>.png`, `<out>.json`, and `<out>.vfx.json` and returns their paths and
  the frame facts. `readPixelfxRecipe(file)` reads a recipe back from that
  record, or returns `null` for a file that is not a pixelfx recipe.
- A recipe is `{ effect, fps?, margin?, options? }`. `options` goes to the
  effect over its defaults: `palette`, `seed`, `flip`, `angle`, `light`, and
  the effect's own. Effects drawn around pixelfx's stock character are
  refused with a `usage` error.

A second local source, [pixel-vfx-codex](https://github.com/888wing/pixel-vfx-codex),
has the same shape and is installed the same way
(`npm i github:888wing/pixel-vfx-codex`):

```ts
import { loadCodex, listCodexEffects, makeCodexVfx, renderCodex } from "pixelkiln"

const lib = loadCodex()
const effects = listCodexEffects(lib) // id, name, category, and each parameter's range

const made = await makeCodexVfx(lib, {
  effect: "fireball",
  camera: "25d",
  params: { tailLength: 1.6 },
  hue: 40,
  out: "fx/fireball",
})
const { frames, width, height, anchor, fps } = renderCodex(lib, { effect: "healing-field" })
```

- `loadCodex(from?)` is synchronous. It evaluates the package's engine and
  effect files in a separate `vm` context and throws a `capability` error with
  the install line as its `hint` when the package is missing.
- A recipe is `{ effect, camera?, fps?, margin?, hue?, params?, tune? }`.
  `planCodex(lib, recipe)` gives the frame count without rendering, and
  `checkCodexRecipe` throws a `usage` error for an unknown effect, parameter
  or knob, or a value out of range.
- `renderCodex` and `makeCodexVfx` match their pixelfx counterparts: frames on
  transparency cropped to one box, the pivot in `anchor`, and the same three
  files. `readCodexRecipe(file, { bare? })` reads a record back.
- `writeLocalVfx` and `localSheet` are the shared writer both sources use.

The PixelLab side has the same shape: `makeVfx(mcpClientFromEnv(), { preset,
parts, sprite, fps, out })` drives the free workbench, and
`makeVfxWithArtist(clientFromEnv(), { description, out })` asks the paid
artist. Both write the files [`vfx`](./CLI.md#vfx) documents.

## Provider integrations

`Provider` is the capability boundary. Generation pipelines accept that
interface rather than importing PixelLab directly. `PixelLabProvider`,
`RetroDiffusionProvider`, `ComfyUIProvider`, and `ScenarioProvider` are built in;
`FakeProvider` implements it in memory for deterministic tests.

```ts
import { FakeProvider, fetchAssets, poll, submit } from "pixelkiln"

const provider = new FakeProvider({ candidates: 4 })
const lockPath = "pixelkiln.lock.json"
await submit(provider, loaded, plan.actionable, lock, lockPath)
await poll(provider, lock, lockPath, { specs })
await fetchAssets(provider, specs, lock, lockPath)
```

### Build a provider in code

`fromEnv()` reads credentials from `process.env`. A library caller can pass
them instead: each built-in provider takes an options object with the key,
the API root, a `fetch` to send through, and the retry policy. Nothing is read
from the environment except the default base URL (`PIXELLAB_API_BASE`,
`COMFYUI_BASE_URL`), and that is read when the client is constructed, not when
the module loads. `PixelLabClient`, `RetroDiffusionClient`, `ScenarioClient`,
and `ComfyUIClient` are exported with their option types, and each provider
still accepts a client built by hand.

```ts
import { ComfyUIProvider, PixelLabProvider, RetroDiffusionProvider, ScenarioProvider } from "pixelkiln"

const pixellab = new PixelLabProvider({ apiKey: secrets.pixellab, retry: { retries: 2, timeoutMs: 60_000 } })
const retro = new RetroDiffusionProvider({ apiKey: secrets.rd, fetch: myFetch })
const scenario = new ScenarioProvider({ apiKey: secrets.scenarioKey, apiSecret: secrets.scenarioSecret })
const comfy = new ComfyUIProvider({ baseUrl: "http://gpu-box:8188" })
```

A call that needs a credential the provider was built without fails with a
`UsageError` before any request is sent.

### Cancel a call

`submit`, `poll`, `download`, `balance`, and `checkConnection` take an optional
last argument, `{ signal }`. Aborting the signal stops the request in flight,
skips any retry, and rejects with the signal's reason (an `AbortError` unless
you gave another), never a `ProviderError`. The per-attempt timeout still
applies alongside your signal.

```ts
const controller = new AbortController()
setTimeout(() => controller.abort(), 10_000)
try {
  const state = await retro.poll(jobId, "map", { spec }, { signal: controller.signal })
} catch (err) {
  if (controller.signal.aborted) console.log("cancelled; the job is still queued upstream")
  else throw err
}
```

Cancelling stops PixelKiln waiting; it does not cancel work the provider has
already accepted. A custom provider may ignore the argument and still satisfies
`Provider`.

Provider-backed operations mutate the supplied lock object; persist at the
workflow boundary with `saveLock`. See
[provider comparison](../PROVIDERS.md) before selecting or implementing
another backend, especially its optional capabilities and cost units.

Custom providers may implement `resolveInputs(inputs, context)` when assets can
supply provider-owned values. Return `inputs` for runtime validation/submission
and an optional JSON-safe `identity` for `specHash`. The identity must include
every byte or scalar that can change provider output and must exclude
machine-local paths or credentials. Its object keys are hashed in sorted
order, so key order is not identity. A spec whose hash moved when that
sorting was introduced carries the old one as `legacySpecHash`; `buildPlan`
and `openProject` move a lock entry recorded under it to `specHash`
(`adoptCurrentSpecHashes`), and the next `saveLock` writes the new hash. Providers that omit the hook fail closed
when an asset declares non-empty `providerInputs`.

`Provider.submit` receives an optional third `SubmitContext` argument. A custom
provider that needs several remote mutations for one asset should call
`await context.checkpoint({ jobId, metadata, complete })` after each accepted
mutation and before starting the next one. PixelKiln persists that checkpoint
atomically. On an unchanged retry, `previousJobId` and `previousMetadata` let
the provider continue from the first missing request. Set `complete: true` only
when the returned job id is safe to poll as the complete asset.

These low-level operations intentionally accept one provider. A mixed-provider
caller should partition specs and plan items by `spec.provider`, instantiate
each adapter independently, and preserve the provider recorded on a lock entry
when resuming work. The CLI is the reference orchestration and validates every
provider-keyed budget before the first submission.

Every built-in adapter sends its HTTP through `fetchWithRetry`, exported for
custom providers. It retries transport failures, 408, 429, 500, 502, 503, and
504 up to `MAX_RETRIES` (4) more times, waits on `Retry-After` when the server
sends one and on exponential backoff with jitter otherwise, and gives each
attempt its own 120-second timeout, alongside any signal the caller passes. An
abort the caller asked for is never retried, and it also ends a wait between
attempts at once, rejecting with the signal's reason. A `Retry-After` longer
than `MAX_RETRY_AFTER_MS` (60 seconds) is not waited on: the throttled response
goes back to the caller as the last one would. Pass `{ retries: 0 }` on a call
that must answer fast; the built-in connectivity checks behind `doctor` do.

`readCapped(res, maxBytes, label?)` reads a response body with a size limit:
it refuses an over-limit `Content-Length` before reading, and otherwise counts
bytes as the body streams and cancels it once the limit is passed. Every
built-in download reads through it with `MAX_DOWNLOAD_BYTES` (64 MiB).

Pass `{ idempotent: false }`, on the options or on one call, for a request
that starts paid work. A timeout, a reset, or a 5xx may arrive after the
provider accepted the job, so such a request is resent only after a 429 or a
connection that never opened (`failedBeforeSending(error)` tells the two
apart). The built-in adapters mark every paid submission this way.

```ts
import { fetchWithRetry, MAX_DOWNLOAD_BYTES, readCapped } from "pixelkiln"

const http = fetchWithRetry(undefined, { timeoutMs: 30_000 })
// Starts a billed job: resent only after a 429 or a refused connection.
const res = await http("https://api.example.test/jobs", { method: "POST", body, idempotent: false })
const bytes = await readCapped(await http("https://cdn.example.test/out.png"), MAX_DOWNLOAD_BYTES, "download")
```

`isSensitiveSourceUrl` detects credential-bearing provider URLs, while
`shouldPersistSourceUrl` applies the lockfile rule: keep durable public or
provider-specific references, but drop signed URLs, inline data, and local file
URLs after successful ingestion. Adapters should prefer refreshable references
such as `retrodiffusion://` and `comfyui://` over temporary download URLs.
Scenario uses the same rule with `scenario://` asset references.

`submit` validates adapter estimates again at the spending boundary and returns
`{ spent, unit }` for successful submissions. An item it cannot send (a
revision parent that changed or is no longer ready, or no generation slot
freeing up before `slotTimeoutMs`) is recorded as failed at no cost and counted
in `failed`; the rest of the batch still runs, and once a slot wait has timed
out the remaining provider items are reported unsubmitted rather than each
waiting again. Lock entries retain fractional
costs with their unit; use `spendByUnit(lock)` for history. Use
`measureBalanceChange(before, after)` when the provider exposes authoritative
balance readings and keep that observed delta distinct from the estimate.

## Errors a caller can branch on

Most failures are plain `Error`s whose message is written for a person. The
kinds a program might handle differently extend `PixelKilnError` and carry a
`code`:

| Class | `code` | Thrown by |
|---|---|---|
| `UsageError` | `usage` | `parseArgs`, `resolveSpecs` when a filter names an unknown style or asset; a built-in provider or `clientFromEnv` missing its API key |
| `ProjectError` | `project` | `loadManifest`, `loadLock`, `loadWorkspace`, `openProject` |
| `ProviderError` | `provider` | every built-in client on a failed request, including a refused connection or timeout (the original error is `cause`), a 2xx body that is not JSON or fails validation, and a download over the size limit; `provider` and `status` say which and what. `PixelLabError` is one with the response `body`. A caller's own abort is never one. |
| `OverwriteRefusedError` | `refused-overwrite` | `revertGeneration`, `writeManagedArtifactBundle`, `installRecipe`, `snapshotQualityBaseline`; `files` lists what was left alone |
| `BudgetError` | `budget` | `submit` and the CLI's balance checks |
| `UnsupportedCapabilityError` | `capability` | `requireList`, `requireDelete`, `requireBalance` |

`errorCode(err)` returns the code or `undefined`, and `exitCodeFor(err)` the
exit code the CLI uses (`EXIT_CODES` is the table). A new code is added only
when some caller would branch on it; a message that is merely different is
still a plain `Error`.

```ts
import { errorCode, ProviderError } from "pixelkiln"

try {
  await submit(provider, project.loaded, plan.actionable, project.lock, project.lockPath)
} catch (err) {
  if (err instanceof ProviderError && err.status === 402) console.error("top up", err.provider)
  else if (errorCode(err) === "budget") console.error("raise the budget or narrow the run")
  else throw err
}
```

## Stability and file paths

- Public imports come from `pixelkiln`; internal `src/` paths are not part of
  the package contract.
- Manifest-relative outputs resolve from `loaded.root`, not the process's
  current working directory.
- New lock outputs are portable manifest-relative paths. `resolveOutputPath`
  resolves one for file I/O; `normalizeLockOutputPaths` rebases absolute paths
  from earlier v2 locks and marks them for persistence on the next `saveLock`.
  Spec-aware operations derive the current destination from the manifest, so a
  stale lock path cannot redirect a restore.
- Lock keys use `styleId/assetId`. Structural members use stable output roles
  such as `assetId/tile-03` in audits and atlases.
- The lockfile is a paid-work record. Use its exported load/save/upsert helpers
  instead of rewriting it piecemeal.
- During deliberate regeneration, `supersededOutputs` temporarily retains the
  prior hashes. `fetchAssets` may replace only bytes that still match those
  hashes; `{ force: true }` is the caller's explicit ownership override for a
  changed or untracked destination.
