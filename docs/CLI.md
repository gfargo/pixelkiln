# CLI reference

```text
pixelkiln <command> [options]
```

Unknown commands, positional arguments, and flags are errors. The only
positional words accepted are a command's own subcommands (`refine approve`,
`workspace add <manifest>`, and the like), `estimate-skeleton`'s one image
path, `anchors`'s, `redraw`'s and `layer preview`'s asset id, and `skeleton-preview`'s keypoints file or asset id. Repeated `--style`, `--only`, `--claims`, and `--output-role` values
accumulate; comma-separated values work too. This strict parsing prevents a misspelled filter
from widening a paid run.

A value flag takes its value as the next word or after `=` (`--budget 5` and
`--budget=5` are the same); a switch such as `--force` takes none. Only the
flags documented as repeatable (`--style`, `--only`, `--frame`, `--exclude`,
`--claims`, `--output-role`, `--palette`, `--part`, `--param`, `--tune`,
`--element`, `--step`, `--state`, `--box`, and keyed `--budget`) may be given
more than once; repeating any other, such as `--manifest a --manifest b`, is an
error rather than a silent first-one-wins. A value may start with a dash
(`--note "-fixed outline"`, `--quantize -1`) unless it is itself a known flag or
starts with `--`, so a forgotten value never swallows the next flag. Numbers are
plain decimals: a blank value, `0x10`, `1e3`, or `Infinity` is refused, not read
as 0 or a surprise amount.

The manifest's top-level `provider` is the default; each style may select a
different provider. `plan`, `doctor`, and pipeline commands route the resolved
work accordingly. The experimental `retrodiffusion` adapter supports
still-image `map`/`pixflux`, `tiles` sheets, and `animation` GIF/spritesheet
work. The experimental `comfyui` adapter runs committed API-format `map` and
ordered still-frame workflows on a self-hosted server. The experimental `scenario` adapter runs
hosted still models, with reference-image edits, Compute Unit preflight, and durable asset recovery.

Which command:

| I want to | Run |
|---|---|
| see what a run would do and cost, spending nothing | `pixelkiln plan` |
| generate everything the manifest still needs | `pixelkiln gen --budget 40` |
| hold every generated file to the style's palette | set `"enforcePalette": true` on the style, then `pixelkiln fetch` |
| draw a character in 8 directions, then its poses and loops | a `character` style with `state` and `animation` assets; one `pixelkiln gen` runs the waves |
| rotate your own sprite into 8 directions | `"reference": "refs/bot-south.png"` on the base; `mode: pro-flash` does it for 1 generation at 64px |
| get the east-facing loop without paying for it | `"bot.walk.east": { "mirror": "bot.walk.west" }` |
| declare one loop for several directions, mirroring the rest | `"animation": { "of": "bot", "directions": ["south", "west", "north"] }`; `--only bot.walk` selects the whole family |
| make a bust portrait, or re-clothe a loop from an outfit image | `"portrait": { "of": "mira", "size": 64 }`, `"outfit": { "of": "mira.walk", "reference": "refs/armor.png" }` |
| generate one asset, or one style | `pixelkiln gen --only anvil --budget 2`, `pixelkiln gen --style neon --budget 20` |
| finish a run that was interrupted | `pixelkiln plan`, then the `next:` command it prints (`poll`, `pick`, or `fetch`) |
| choose among candidates the provider returned | `pixelkiln pick` |
| get back a generated file I deleted or lost | `pixelkiln restore` |
| bring back the generation a regeneration replaced | `pixelkiln history`, then `pixelkiln restore --only anvil --generation 1` |
| look at everything the project has made | `pixelkiln gallery` |
| change prompts and sizes, or regenerate, from the browser | `pixelkiln gallery --edit --budget 10` |
| touch a sprite up by hand and keep the edit | `pixelkiln edit --only anvil` |
| stop tracking a hand edit | `pixelkiln edit detach --only anvil` |
| build a sprite sheet | `pixelkiln pack --style base` |
| place sprites on a sheet at declared cells | `pixelkiln mount --style base` |
| export a tileset for Tiled, Godot or LDtk | `pixelkiln export --style ground --format tiled` |
| preview a parallax background and export it to Tiled, Godot or LDtk | `pixelkiln parallax preview dusk`, then `pixelkiln parallax export dusk` |
| get a sheet Phaser, Unity, or Godot loads as animations | `pixelkiln pack --style hero --format aseprite` or `--format godot` |
| check the art against the style's palette and grid | `pixelkiln audit --style base` |
| produce the palette-clean, grid-true final art | `pixelkiln refine` then `pixelkiln refine approve --from <record> --reviewer "Name"` |
| claim art already on my provider account | `pixelkiln adopt` |
| find paid work on the account that no lockfile claims | `pixelkiln salvage` |
| accept reworded prompts without regenerating | `pixelkiln accept` |
| drop lock entries the manifest no longer declares | `pixelkiln prune` |
| check the project before committing or in CI | `pixelkiln doctor`, `pixelkiln plan --check` |
| see the account balance | `pixelkiln balance` |
| shrink upscaled outside art to its native grid before using it as a reference | `pixelkiln unzoom --from refs/knight-512.png --out refs/knight.png` |
| turn a photo, painting, or render into pixel art | `pixelkiln pixelate --from renders/lodge.png --out art/lodge.png` |
| make a normal map so an engine can light a sprite or a loop strip | `pixelkiln normal-map --from art/hero-walk.png --frames 6` |
| make a pixel-art effect (spell, hit, explosion, aura), free | `pixelkiln vfx --preset explosion --out fx/explosion` |
| generate a pixel font (`.ttf` plus glyph atlas) | `pixelkiln font --description "warm orange arcade font" --out fonts/arcade` |
| start an `animate-skeleton` keypoints file from an image | `pixelkiln estimate-skeleton poses/hero.png --out poses/hero-swing.json` |
| find the hands in every frame so a held item can be pinned to one | `pixelkiln anchors hero.sword` |
| draw one wrong frame of a paperdoll layer again, not the whole layer | `pixelkiln redraw hero.robe --frame walk.south.frame-05` |
| see a paperdoll layer's mask and keyed input for every frame before paying | `pixelkiln layer preview hero.robe` |
| see a keypoints file's poses over the source before paying | `pixelkiln skeleton-preview hero-swing` |
| work across several projects | `pixelkiln workspace add ../other/pixelkiln.manifest.json`, then `--workspace` on `gallery` and `salvage` |

Every command takes `--manifest <file>` when the manifest is not in the
working directory. Commands that spend take `--budget`; commands that replace
a file you changed take `--force`.

## Everyday pipeline

### `init`

Scaffold a manifest from an existing PNG tree.

```bash
pixelkiln init --from assets/sprites --exclude characters,gifs --generator map
```

Prompts are deliberately empty because plausible text is not provenance. Use
`adopt --write-prompts` to recover exact provider prompts for byte matches.

### `plan`

Diff the resolved manifest against the lockfile and disk without calling a
provider. It reports current, blocked, missing, untracked, stale, failed,
recoverable, in-flight, and orphaned entries plus estimated cost grouped by
provider and unit. A revision is blocked when its parent or mask is missing,
stale, modified, or awaiting quality approval. Blocked work is not actionable
and adds no cost. Single-provider JSON retains `cost` and `costUnit`; mixed
plans set those legacy fields to `null` and expose the exact totals in `groups`.
Revision items in JSON also include their mode, parent id/hash, optional mask
hash, and strength. An already-generated item's JSON also carries `cost`,
`costUnit`, and `billed` when a poll read a billed amount that differs from
the estimate; the wave budget below still spends against the estimate.

```bash
pixelkiln plan
pixelkiln plan --style neon --only anvil,hammer --json --check
```

`plan`, `hash` and `doctor` tolerate a manifest with broken entries: a style or
asset that fails validation, or that a provider rejects (a size outside its
limits), is left out, listed as `invalid` with the reason, and everything else
is still planned. Entries that depend on a dropped one (an asset in a dropped
style, a revision of a dropped asset) are listed too. With `--only` or
`--style`, entries outside the selection are counted, not listed. `--check`
treats any invalid entry as unsafe, and `--strict` restores the old
all-or-nothing failure. Commands that spend (`gen`, `submit`, and the rest)
always fail on an invalid manifest. A problem in the manifest's own top-level
fields still fails every command.

A paperdoll layer is also measured against the one sheet its inpaint is
drawn on: once its sources are downloaded the reason says how the sheet will
be laid out ("14 frames, 4 columns of 38x62 on a 152x248 sheet, room for
104"). A layer whose frames cannot fit is planned as `invalid`, with the most
frames that fit and the count to regenerate its loops at, and priced at
nothing; `gen` leaves it alone. See
[Paperdoll layers](./PAPERDOLL.md#cost-and-limits).

`--check` exits nonzero unless every selected entry is current. For styles with
`quality`, current raw output is not enough: each derived PNG must also have a
current named approval.

### `hash`

Print what a manifest asset resolves to, offline: its spec hash, the SHA-256 of
the file on disk, whether the lock entry matches both, and the lock entry
`adopt --local` would write. Needs `--only`, `--style`, or `--all`.

```bash
pixelkiln hash --only rockfall_pile_iso
pixelkiln hash --style props --json
```

The spec hash covers what would change the generated image: provider and its
options, generator, prompt, size, view, outline, shading, detail, seed,
palette, style traits and style-image hashes, and the generator-specific
settings. The output path, `source`, and `tags` do not feed it, so moving or
retagging a file never makes it stale. Provider options and inputs are hashed
with their keys sorted, so reordering a style's `providerOptions` changes
nothing either. Lockfiles from earlier releases recorded those keys in the
order they were typed; such an entry still reads as current, and its hash is
rewritten to the sorted form the next time the lockfile is saved. From code, `specHash` and
`resolveSpecs` are exported from the package entry point; prefer this command
to reaching into internals.

### `doctor`

Validate the manifest, references, lockfile recovery sources, raw and quality
output paths, stale jobs, current plan, credential configuration, and provider
connectivity. A pending or stale quality profile is reported as a warning.
`--dry-run` skips only live connectivity. Supports `--json` and exits nonzero
for unsafe state. Invalid entries are reported as errors, one per entry, so every
problem shows at once. When the project's `package.json` pins pixelkiln, doctor
also compares the pin, the copy in `node_modules`, and the CLI that is running,
and warns when they differ: an older install rejects a manifest written for the
pin with errors that look like a broken manifest.

### `gen`

Run `submit` → `poll` → `pick` → `fetch`. This is the normal paid workflow.
Use `--budget` as a hard ceiling and filters to limit scope.

```bash
pixelkiln gen --style neon --only anvil,hammer --budget 80
```

A mixed run requires one named ceiling for every provider it can spend through:

```bash
pixelkiln gen --budget pixellab=12 --budget retrodiffusion=0.20 --budget comfyui=0
```

PixelKiln validates the complete budget set before submitting the first group.

`gen` runs in waves. A wave is the whole lifecycle for everything the plan
can act on now. Once its downloads land, assets that were `blocked` on a
parent (a character's states, then their animations and the mirrors of
those; a pro base drawn in another character's style; a revision of a
still that was just made) become actionable, and the next wave takes them under
what is left of the same budget, asking the same "Spend ...?" question each
time unless `--yes`. With `--yes`, an asset whose only option is a single
candidate or one ordered frame set (an animation clip) is accepted as `index: 0`
without waiting on the pick page; assets with two or more candidates still
open it. `--accept-first` takes the first candidate of every asset instead,
so no page opens at all. That is the provider's first, not a judged best one;
check the art afterwards in `gallery`. A run nobody is watching needs both:

```bash
pixelkiln gen --budget 40 --yes --accept-first
``` It stops when a wave finds nothing new, when a wave
submits nothing, or when the remaining budget cannot cover the next wave; in
that last case the earlier waves' work is saved and the message says to run
`gen` again with a budget for the rest. With provider-keyed budgets, a later
wave that has work for only some of the named providers goes ahead; a wave
with paid work for a provider no `--budget provider=` names stops there.
`--force` applies to the first wave
only: a child whose parent is being regenerated waits for the parent's new
bytes and then goes once, in its own wave.

After downloading a style with `quality`, `gen` points to the offline refinement
step. It does not run or approve that step on the user's behalf.

### `submit`

Queue selected missing/stale generation work without polling it. Enforces the
provider spacing and concurrency limits, validates estimates at the spending
boundary, and saves each remote id immediately. Revision inputs are rechecked
after any queue wait and before a provider request begins. For a provider that
needs several requests per asset, an unchanged incomplete checkpoint resumes
without repeating requests the provider already accepted.

### `poll`

Advance submitted jobs to completed, failed, or selection-ready states. It can
be rerun safely after an interrupted session. When work settles in another
stage, the command prints the exact next command instead of ending silently.
An incomplete multi-request checkpoint stays blocked here; rerun `submit` to
finish it before polling.

### `pick`

Open the local candidate-review UI for jobs with alternatives. It is a review
queue built for 50+ assets: a list of every asset on the left, each playing its
candidate as a small thumbnail, and a stage on the right that shows the current
asset at the largest whole-number zoom that fits (fitted, never stretched, when
the art is larger than the stage). A frame set (a ComfyUI frame set, a PixelLab
animation, or a frame-set revision such as `animate-skeleton`) plays as an
animation and is accepted or left unresolved as a unit; alternatives are
browsed one at a time. Playback starts paused when reduced motion is enabled
and stops while the tab is hidden.

`C` flips the stage between the candidate and the art it would replace (a
`gen --force` regeneration, while that file is still on disk) or a revision's
parent source, at the same scale, so the question is "is this better?" rather
than "is this good?". `X` opens a horizontal strip of every frame or candidate,
with onion skin (`O`) and ping-pong playback (`P`). `F` flags the frame on the
stage; a set with a flagged frame cannot be accepted, and the list can be
filtered by status (`1`–`5`: all, undecided, accepted, flagged, later).

Every action has a key: `↑`/`↓` move between assets, `←`/`→` step frames or
candidates, `Space` plays and pauses the page, `A` accepts, `L` sets an asset
aside for later, `Shift+A` accepts every unflagged asset, `Shift+S` and
`Shift+D` select and deselect all, and `Ctrl`/`Cmd+Enter` applies. Under `gen`,
`R` (pressed twice, since it spends) rerolls one asset: it is resubmitted with
`--force` inside the same run, under the same budget, and its new candidates
replace the old ones on the page when they reach review.

Each choice, flag and "later" is saved as it is made to the review state beside
the candidate cache (`.pixelkiln/review-state.json`), so a refresh or a
restarted run reopens the page where it was left. Frames and candidates are
served from that local cache by the review server itself, each frame requested
once. Only assets accepted when you press **Apply** are written to the
lockfile; closing the window applies nothing. `--accept-first` serves no page:
it applies the first candidate (or the frame set) of every asset in review. See the
[Getting started guide](GETTING_STARTED.md#start-a-new-project) for a
screenshot of the interface.

The live localhost URL is progress, not piped command output. In a terminal it
prints normally; when stdout is piped, PixelKiln sends it to stderr immediately
so commands such as `pixelkiln pick | tail -20` cannot hide it until review ends.

The review server answers only to `127.0.0.1` and `localhost` on the port it
listens on; a request addressed to any other name, such as a LAN address or a
custom hostname pointed at the machine, gets `421 Misdirected Request`. Open
the printed URL, or the same port under `localhost`. Every write the page makes
(saving a choice, rerolling, applying) must come from the page's own origin and
carry a session token minted when the server started, which only the served
page knows. `salvage` serves its page the same way.

### `fetch`

Download completed or selected outputs, validate complete PNG or GIF structure,
write the manifest-authoritative destinations, populate the content cache, and
update output hashes. `--tag` also pushes manifest tags after successful
downloads when the provider supports tagging.

`fetch --refresh` re-downloads already-downloaded outputs from their durable
provider reference and replaces the local file only when the object's bytes
changed upstream, after editing it in the provider's own editor, for
example. Unchanged objects are reported as such and left alone; a changed
object replaces the local file only if that file still hashes to what
PixelKiln wrote, so a local hand edit is never overwritten without `--force`.
The lockfile then records the new bytes as this generation. A character's
rotations and frames are re-resolved from the character itself first, since
PixelLab stamps their URLs with the last edit time and a cache can keep
serving an old stamp; a character deleted upstream fails its entry instead
of silently keeping the old bytes. Objects with no durable reference
(PixelLab pixflux images, for one) are not eligible; use `pixelkiln edit`
for those.

When a style sets `enforcePalette`, `fetch` snaps each downloaded PNG to the
style's palette before writing it and records the raw hash and the palette on
the lock entry. Turning the flag on or off later makes `plan` report the
style's generated entries as `recoverable`; the next `fetch` re-applies the
rule to the files already on disk from the raw bytes in the content cache,
contacting no provider. See [Palette enforcement](./MANIFEST.md#palette-enforcement).

After a stale spec is deliberately regenerated, `fetch` replaces the prior file
only if its hash still proves PixelKiln wrote it. A changed or untracked
destination is refused; inspect it, then pass `fetch --force` only when the new
provider result should take ownership. `gen --force` applies the same rule.

A regeneration with fewer outputs than the one it replaced (a loop drawn
again at 8 frames instead of 9) would leave the old high-numbered files on
disk, where anything that globs the folder picks them up. `fetch` removes
each one that still holds the bytes PixelKiln wrote, caching them first so
`history` can still show them, and names any that was changed by hand
instead of deleting it.

### `restore`

Repair missing generated files without buying new generations. It prefers
validated local content-addressed cache bytes and otherwise reuses provider
references. It never replaces a destination whose bytes disagree with the lock
unless `--force` says to: `restore --force` puts the recorded bytes back over
a file that was changed after download (an `orphaned` plan entry), discarding
that change. Copy it aside, or declare it with [`edit`](#edit), first.

```bash
pixelkiln restore --only anvil --style base --generation 1
pixelkiln restore --only anvil --style base --generation d14b73af
```

`--generation` brings a replaced generation back instead. `1` is the most
recently replaced (see [`history`](#history)); a prefix of one of its output
hashes also works. The current generation moves into the asset's history and
the chosen one becomes current again, so its object id, hashes, prompt, and
cost are the record. Its bytes are written back from the local content cache,
or re-downloaded from its durable provider reference when the cache no longer
has them. Nothing is generated and nothing upstream changes, so a restore can
be undone the same way. The file being replaced holds the outgoing
generation's own bytes, so `--force` is only needed if it was changed by hand
since. One asset at a time.

### `history`

```bash
pixelkiln history
pixelkiln history --only anvil --style base
pixelkiln history --json
```

List, per asset, the current generation and the ones it replaced, newest
first, with each one's hash, download time, object id, and whether the prompt
differed. `--json` prints the records as the lockfile keeps them. A
regeneration keeps the generation it replaces up to a limit. The personal
default is `PIXELKILN_HISTORY` in the environment (5 unless set, `0` keeps
none); a manifest's top-level `history` overrides it for that project. The
bytes of every kept generation survive `cache --prune`, and the provider
objects were never deleted. Restore one with
[`restore --generation`](#restore).

A generation's text line shows `(billed …)` beside its `cost` estimate when
`poll` read a different amount from the completed job (a PixelLab state or
1dir estimate is a tier, not an exact figure, and the two can differ by a lot;
see `docs/PIXELLAB.md`); `--json` always includes `billed`, null until a poll
reads one. `gen`'s wave budget still spends against the estimate, since the
real number is only known after the fact.

The paid-work states have one safe next step:

| Lock state | Resume command |
|---|---|
| `pending`, `processing` | `pixelkiln poll` |
| `review` | `pixelkiln pick` |
| `selected`, `download-failed` | `pixelkiln fetch` |
| `downloaded` with a missing file | `pixelkiln restore` |

`plan`, `doctor`, and each pipeline stage name these commands. None submits a
new generation. Missing recovery ids are reported by `doctor` instead of being
presented as resumable work.

## Reconciliation and lifecycle

### `adopt`

Match local files to existing provider objects by SHA-256. `--write-prompts`
copies recovered prompts into the manifest; `--tag` pushes project tags. Local
retouches remain untracked rather than being regenerated or overwritten. Pass
`--provider` when the manifest uses more than one provider.

Character assets are adopted in the same run, from the account's characters.
A base or state is matched by the `remoteId` the asset declares (the PixelLab
character id) or, without one, by the bytes of its south-facing file
(`<asset>-south.png`); an animation by `remoteId`
(`<character id>#<animation group id>`), by the bytes of its first frame, or
by the name PixelKiln gives loops it made itself. Unlike objects, the files
are written when they are missing, every direction and frame, because they
had to be downloaded to compare and a state's identity hashes its parent's
south file; a file that is on disk and differs from the account is left
alone and reported. Bases go first, then states, then animations. Characters
on the account that no entry claims are listed at the end with their ids, so
bringing one in is a matter of declaring the asset with that `remoteId` and
running `adopt` again.

`--dry-run` still contacts the provider and matches, then reports what it
would adopt and every character file it would write, without writing to the
style's `outDir`, the lockfile, or the manifest; `--tag` and `--write-prompts`
are skipped. Add `--json` for the same report on stdout (progress goes to
stderr).

```bash
pixelkiln adopt --style cast
pixelkiln adopt --style cast --dry-run --json
```

`adopt --local` is the keyless path for art made somewhere else (the PixelLab
MCP, another tool, by hand). It never contacts a provider and needs no key: it
hashes each selected asset's file, takes the spec hash from the manifest, and
writes a lock entry marked `imported`, so `plan` reports the asset ok instead
of untracked. `--source <name>` (default `external`) and `--note <text>` are
recorded on the entry; `--object-id <id>` records the provider's object id for
one asset. Entries already in the lockfile are skipped unless `--force`;
`--dry-run` and `--json` show what would be written. Characters and effects
are not imported this way.

A frame set (an `animate` or `animate-pixminimax` revision, or any asset whose
output is `<asset>-frame-00.png` onward) is imported from its frames: each is
hashed in order into one entry with a `frame-NN` output per frame, the way
`fetch` records a generated clip. The revision's `frames` count sets the
minimum (a clip that keeps the resting pose as frame 0 has one more file). If a
frame is missing, or the run has a gap, the asset is skipped and the message
names each missing frame file.

Art made through the PixelLab MCP is usually rolled interactively and then
post-processed. Record that with `--tool` (the call that made it), `--prompt`
(the prompt it was rolled with, kept as the entry's prompt), `--seed`, `--cost`
(credits spent, in the asset's cost unit, counted in recorded spend), and one
`--step "<text>"` per thing done afterwards, in order (`downscale 0.75, box`,
`palette-snap lowplants`). Steps are free text: pixelkiln records them and never
runs them. `--raw <png>` also records the unprocessed original; when the file on
disk later equals it, `plan` says the original was dropped back over the
processed art instead of "modified". These go in an `origin` object on the lock
entry, separate from `imported`, so older versions still read the lockfile.

The imported bytes are cached, and re-importing different art with `--force`
keeps the earlier version in `history`, so `restore --generation <n|hash>` brings
it back with no provider and no network. `history` marks imported generations and
lists their tool and steps.

```bash
pixelkiln adopt --local --only rock --source mcp --tool create_image_pro_flash \
  --seed 42 --cost 3 --step "downscale 0.75, box" --step "palette-snap lowplants" --raw raw/rock.png
```

```bash
pixelkiln adopt --local --only rockfall_pile_iso --source mcp --note "imageProFlash, box-downscaled"
pixelkiln adopt --local --style props --dry-run
```

### `accept`

Re-baseline intact existing art after prompt/style prose changes. Artwork bytes
do not change; only the recorded spec hash moves. Missing or modified output is
not accepted.

### `salvage`

Review remote objects that no supplied lockfile claims. On shared accounts, pass
every other project lock via repeatable `--claims`; sibling manifests are used
to exclude objects matching another project's styles. `--dry-run --json`
provides a scriptable inventory. Import, keep, and discard are review decisions;
discard only tags an object. Unclaimed characters are reviewed too, one card per
base and its states, in the manifest's `character` styles; importing one writes
its base, states, and loops and adopts them (see
[Recovery](./RECOVERY.md#characters)). Pass `--provider` when the manifest uses
more than one provider. The triage page is served under the same rules as
[`pick`](#pick)'s: only to `127.0.0.1` or `localhost` on its own port, and
**Apply** must come from the page with its session token.

### `purge`

Delete provider objects and characters previously tagged `pixelkiln:discard`. It is separate
from salvage, lists targets, asks for confirmation, and refuses non-interactive
deletion without `--yes`. Use `--dry-run` first. Pass `--provider` when the
manifest uses more than one provider. Before deleting, it re-reads the claim
set (this project's lock, `--claims`, `--workspace`) and skips, with a list,
any tagged item a lockfile still claims.

### `prune`

Remove lock entries that no style/asset pair in the manifest resolves to. These
accumulate when an asset is renamed or moved between styles: the old entry keeps
claiming the output path the new one now owns, which is what `doctor` reports as
`lock-outputs`.

Offline. It lists what it would remove, asks for confirmation, and refuses
non-interactive removal without `--yes`. Use `--dry-run` first. The artwork on
disk is untouched and nothing is deleted from the provider account, but the
pruned entries' provenance is gone, so those objects read as unclaimed the next
time you run `salvage`.

`--style` and `--only` are rejected: prune compares the lockfile against the
whole manifest, so a filter would make every entry it excluded look undeclared.

### `tag`

Push current manifest tags to tracked provider objects. This does not generate
or download artwork.

### `balance`

Show one provider's remaining balance and cost unit. A mixed manifest requires
`--provider`; a single-provider manifest infers it. Reports a capability error
when an installed provider, such as local ComfyUI, has no balance endpoint.

### `status`

Summarize lock entries by state and successful submission spend by cost unit.
Supports `--json`; unlike units are never added together.

### `edit`

Hand-edit one asset in the editor you already use, without touching the
generated file.

```bash
pixelkiln edit --only anvil --style base
PIXELKILN_EDITOR="open -a Aseprite" pixelkiln edit --only anvil --style base
pixelkiln edit detach --only anvil --style base
```

A derived asset, an external asset, and a mirror have no hand edit of their own,
because they cannot declare a `source`; `edit` refuses them and says what to do
instead (edit the source, change the transform, or rebuild and `adopt --local
--force`).

The generated PNG is the provenance record. Its hash is in the lockfile,
`plan` verifies it, and a regeneration replaces it, so the edit lives in a
sibling file. `edit` copies the generated art to `<outDir>/edits/<same
relative path>`, declares it as the asset's `source` (or `sourceByStyle` entry
for that style when the asset is in several styles), and opens it. `mount` and
`pack` then place the edit; quality profiles read it; a revision starts from
it; and `plan` keeps reporting the generation itself as `ok`. Run it again to
reopen the same file. `detach` clears the manifest key and leaves the file where
it is. `--no-open` creates and declares without launching anything.

`PIXELKILN_EDITOR` names the program (a name, or a command with arguments; the
file path is appended). Without it the file opens with the OS default handler.
A set of PNG outputs, such as a ComfyUI `frames` animation or a PixelLab
`tiles` set, is edited as a set: one file per member, `<outDir>/edits/<name>-<role>.png`,
with the manifest `source` naming the stem (`<outDir>/edits/<name>.png`), and
the first member is what opens; `pack`, `mount`, and `export` place the
members by role. GIF animations and sets with a GIF in them are refused with
the reason. `--only` must resolve to one asset in one style, so add `--style`
when the asset is shared.

### `model`

The gallery's [3D model](#3d-models-look-at-one-paint-its-textures-open-it-in-blender)
actions, from the terminal, for painting in your own editor or for a script.
A model is a `.glb` under a style's `outDir`; name one by its path, its file
name, or its gallery id. Nothing here reads or writes the manifest or the
lockfile, and the model as built is never written.

```bash
pixelkiln model list [--json]
pixelkiln model resolve [knight] [--json]
pixelkiln model export knight --image Helm [--out <dir>] [--no-open] [--json]
pixelkiln model import knight --image Helm [--from <png>] [--json]
pixelkiln model blender knight
pixelkiln model adopt knight [--mode textures|whole] [--from <glb>] [--json]
pixelkiln model normal-map knight [--source views|texture|sprites] [--image <material>[,…]] [--views south,east,…]
                                  [--size <px>] [--sprites <folder>|south=a.png,…] [--pose <animation>[@s]] [--blend <0-2>] [--replace] [--surface-detail <n>]
                                  [--detail-softness <n>] [--mode lite|pro] [--budget <n>] [--dry-run] [--yes] [--json]
```

- `list` (the default) shows every model with its meshes, bones, animations,
  and images by index, material, and role, and its edited copy if there is one.
  `--style` narrows it. A normal map is listed as `<material> normal map`.
- `resolve` prints the file a game or build script should load for a model,
  as a manifest-relative path: the edited copy when it is an edit of the
  model as it is now (`edited`) or a file placed in the edit slot by hand
  with no record (`unrecorded`); otherwise the model as built. An edit made
  before the model was rebuilt (`rebuilt-since`) is passed over for the new
  build, with a note on stderr, since its meshes may no longer match. Given
  a model it prints only the path; without one it lists every model as
  `<as built>  ->  <load>  (<why>)`. `--json` gives `styleId`, `file`, `load`,
  `from` (`edit` or `built`), `edit`, `status`, and `absolute` (the load
  path made absolute): one object for a named model, an array otherwise.
  It reads only. `pack`, `mount`, and `export` still do not read models.
- `export` writes one texture for painting anywhere: `--image` takes the image
  index, a material name (its base colour texture), or `<material>:normal`
  (its normal map), e.g. `--image Helm:normal`. Three files land beside
  the edited copy, or in `--out`: `<name>.image-<n>.png`, the texture as PNG
  (a JPEG texture is decoded; progressive JPEG, and a texture whose RGBA
  pixels would pass 256 MiB, are refused with the reason),
  taken from the edited copy when there is one; `<name>.image-<n>.guide.png`,
  a transparent layer the same size with every unwrap piece outlined in its
  region's colour and numbered; and `<name>.image-<n>.guide.txt`, which names
  each number and lists every piece with its label, pixel bounds, and meshes.
  The texture then opens in `PIXELKILN_EDITOR` or the OS default, unless
  `--no-open`. Lay the guide on top as its own layer; it is never imported.
- `import` reads the painted PNG back (or `--from <png>`), refuses one of a
  different size, and writes the edited copy with only that texture replaced,
  plus the same `.edit.json` record a browser save writes, naming the editor
  `PIXELKILN_EDITOR` names.
- `blender` starts Blender with the model (or its edited copy) imported and
  **File > Export > PixelKiln edit (.glb)** added; see `PIXELKILN_BLENDER`
  above.
- `adopt` takes what that export wrote. `--mode textures` (the default) takes
  only the base colour textures and normal maps that changed, by material
  name, into a copy of
  the model as built; `--mode whole` takes the file as it is. `--from <glb>`
  adopts a file from somewhere else.
- `normal-map` adds normal map detail from PixelLab's `/normal-map` to the
  model's normal maps (all of them, or `--image Helm,Cape`), written into the
  edited copy with a record per map (editor `pixellab normal-map (<source>)`).
  It is the one model command that spends: it prints the calls and their
  price, then asks (`--yes` skips the question, `--budget` refuses a run that
  costs more, `--dry-run` writes the pictures it would send and stops).
  PixelLab is asked for surface detail only, with outline rounding and part
  shapes at 0, since the mesh already has its shape. Two sources:
  - `--source views` (the default) draws the whole figure from `--views`
    (four sides unless given: `south,east,north,west`; any of the eight
    directions or degrees), each at `--size` px (8–512, default 512), sends
    each picture, and carries the normals back onto every texture through the
    surface: each texel takes them from the views that see it, weighted by how
    squarely. One call per view, whatever the number of textures: 0.4
    generation for four in lite mode. The detail is consistent across seams but
    coarser than the texture, and a part no view sees (under an arm, behind
    the cape) keeps the map it had.
  - `--source texture` sends each normal map's base colour texture as laid
    out, masked to the unwrap and cut into tiles of at most 512 px: one call
    per tile (a 1024 texture is four). The detail is finer and covers every
    piece, but neighbouring pieces of the unwrap are read separately and can
    disagree where they meet, which shows as a line along the seam.
  - `--source sprites` sends the figure's own sprites, the art the model was
    made from: a folder of `<direction>.png` (`south.png`, `north-east.png`,
    …; a PixelLab character's `rotations/` folder inside it is found too),
    given with `--sprites <folder>` or as `--sprites south=a.png,east=b.png`,
    and by default `<model>.sprites/` beside the model. Each sprite is lined up
    with the model: the camera's tilt (sprites are often drawn from a little
    above), scale, and position are searched for where the most sprite pixels
    are matched by the model's own paint, and only those matching pixels pass
    their normals on. The dry run prints, per sprite, how much lined up in
    colour, the outline overlap, and the tilt found, and writes
    `sprite-<direction>.fit.png` (the sprite, the model's outline in red, the
    unused pixels dimmed). A sprite under 25% is left out, and with none left
    the run is refused. One call per sprite. This only pays off when the model
    was built to the sprites' proportions: on the sample knight, whose mesh has
    adult proportions and level arms against chibi A-pose sprites at 80 px,
    35–52% of each sprite lined up and the detail came out patchy and soft,
    clearly worse than `views`. The plan says so before anything is spent.

  `--pose <animation>[@seconds]` poses the model at a moment of one of its
  animations first (names match without case or spacing: `Idle Loop` finds
  `Idle_Loop`), for sprites drawn in a stance other than the rest pose; it
  applies to any source.

  The detail is blended onto the normal map the model has ("whiteout": the
  sideways parts add, so the relief baked from the high-detail mesh stays);
  `--blend` scales it (0–2, default 1) and `--replace` writes PixelLab's detail
  alone. Every picture sent and every answer is kept in
  `<name>.normal-map/<source>/` beside the edited copy, with
  `image-<n>.detail.png` showing the detail on its own; an answer is reused
  whenever the same picture is asked for again, so running again with another
  `--blend` or `--replace` is free. Each run blends onto the normal map as it
  was before the first PixelLab run (kept there as `image-<n>.base.png`), so
  runs re-tune the detail rather than stack it, and `--blend 0` takes it off;
  a hand paint or an adopt after that becomes the new starting map. `--mode pro` is 0.5 generation a call.
  On the sample knight in testing, both sources added relief to trim and
  embossing and little to plain cloth; the effect is subtle at `--blend 1`.

### `tools`

Prepare the in-browser editor before opening a gallery, or check what is on
disk.

```bash
pixelkiln tools status
pixelkiln tools install editor
PIXELKILN_TOOLS_DIR=/srv/pixelkiln-tools pixelkiln tools install editor
```

The editor is a web build of [Pixelorama](https://pixelorama.org) with a small
PixelKiln bridge extension, about 46 MB, and is not part of the npm package.
Each PixelKiln release pins one build, meaning its GitHub release tag
(`editor-pixelorama-<upstream tag>-pk.<n>`) and the SHA-256 and size of every
file. `install` fetches only the files that are missing or wrong from
that release, verifies each against the pinned hash before it lands, and
leaves nothing partial behind: a file that fails verification is discarded
and the command fails naming it. `status` reports the pinned version, the
release, and whether every file is present and verified (`--json` for the
machine-readable form). Running `install` on a complete build fetches nothing.

The files live outside the project, in a per-release directory under the
user's cache (`~/Library/Caches/pixelkiln/tools` on macOS, `$XDG_CACHE_HOME`
or `~/.cache/pixelkiln/tools` on Linux, `%LOCALAPPDATA%\pixelkiln\tools` on
Windows), so one copy serves every project and an upgrade never overwrites the
build an older PixelKiln still expects. `PIXELKILN_TOOLS_DIR` moves that root;
`PIXELKILN_EDITOR_URL` points the download at a mirror or an internal server
that hosts the same files (they are still verified against the pinned hashes,
so a mirror cannot substitute a different build). Once installed the editor
runs entirely offline; the gallery serves it from the local directory with no
outbound requests.

### `gallery`

Open a local, read-only gallery of everything the project has generated. Each
lock entry is shown at integer zoom on a transparency checkerboard, grouped by
style, with its provenance one click away: the prompt actually sent, provider
and generator, dimensions, recorded cost, lock status and plan state, submit
and download times, job and object ids, every output with its path, SHA-256,
size, and on-disk status, revision lineage, a character's parent and the
states and loops that hang off it (with a family view that turns the base
through its rotations and plays every loop by direction; see
[Characters](./CHARACTERS.md#working-with-a-cast)), the quality record (palette, native-grid
detection, audit, named approval), the manifest asset as declared, and raw
provider metadata.

```bash
pixelkiln gallery
pixelkiln gallery --style environment --port 4180 --no-open
pixelkiln gallery --json > generations.json
```

#### What it shows

The gallery is lock-first. A lock entry the manifest no longer declares still
appears, marked `undeclared`, so paid work is never hidden; a declared asset
with no entry appears as a placeholder so the page also shows what has not
been made. Search matches asset ids, prompts, job and object ids, hashes, and
paths; chips filter by plan state, provider, and generator. Filters and sort
live in the URL query (`?state=failed,orphaned&group=none`) and the open record
in the hash (`#style/asset`), so a link lands on the same view. A render shows
up to 600 cards before offering the rest, which keeps very large projects
responsive. **Refresh** re-reads the manifest, lockfile, and disk, so the page
can stay open while `gen` runs in another terminal. The server binds to
localhost and answers only to `127.0.0.1` or `localhost` on its own port (a
request under any other host name gets `421 Misdirected Request`), serves only
the files the current snapshot names, never contacts a provider, and never
writes anything. Stop it with Ctrl+C. See the
[Getting started guide](GETTING_STARTED.md#start-a-new-project) for a
screenshot. A `.glb` under a style's output folder is listed too, as a
[3D model](#3d-models-look-at-one-paint-its-textures-open-it-in-blender).

A record's drawer keeps the preview, its state, and its actions at the
top. The rest of the record is split into tabs:

- **Overview:** the generation, the character family, mirrors, lineage and
  revisions, and the forms that add to them.
- **Files:** outputs, hand edits, and upstream edits.
- **History:** earlier generations, which can be brought back.
- **Details:** the provider record (job and object ids, times), the quality
  record, identity, and the raw manifest asset and provider metadata.

The tab in view stays as you step through records, and ← and → move
between tabs once one has focus.

#### Looking at sprites

The header keeps search, **Select**, **+ New character**, **Refresh**, and
**?** in one row. The **View** menu holds sort, grouping, card size (S, M,
or L), the backdrop, and the playback, refresh, and notification switches.
**?** (or the <kbd>?</kbd> key) lists every keyboard shortcut and pointer
gesture the page answers to.

- **Loops on the grid:** a loop's card plays while the pointer is over it.
  **Play every loop** in the View menu plays every loop in view at once.
- **Card size:** S fits more on screen; L draws sprites bigger.
- **Backdrop:** the swatches in the View menu, and beside the zoom controls,
  set what every sprite sits on. The choices are a transparency grid, dark,
  light, or any colour you pick, so art can be judged against the game's own
  background.
- **Frame player:** a loop's record has one, with:
  - ◀ and ▶, or <kbd>,</kbd> and <kbd>.</kbd>, to step a frame at a time;
  - <kbd>space</kbd> to play or pause;
  - a scrubber to drag through the frames;
  - a speed setting, with the loop's own fps marked;
  - **onion skin**, which shows the previous frame faintly under the
    current one.
- **Notifications:** with `--budget`, **Notify when a job finishes** raises a system
  notification when a job finishes, or stops for review, while the tab is in
  the background.

The page keeps these choices in the browser's local storage, per viewer.

With `--edit`, every change the page writes to the manifest (a form, a
tag, a new direction, a studio character) says what it saved and offers
**Undo** (or ⌘Z / ctrl+Z). Undo steps back through this session's writes and
puts the previous manifest back. It is refused when the file has changed
outside the gallery since the gallery wrote it, so a hand edit is never
thrown away.

#### Families and selections

- **Tags:** every tag the manifest declares on an asset becomes a filter
  chip (`#forge`) beside the state, provider, and generator chips, and is
  kept in the URL (`?tag=forge`).
- **Group: by family** gives each character or `objectPro` object its own
  row inside its style. The base comes first, then its states, then each loop
  around the compass, then portraits and outfits. The row header counts the
  family's members by state and has buttons for the family view and, with
  `--budget`, for generating whatever is missing, stale or failed.
- **Select**, or ctrl/⌘-click on any card, switches to picking cards instead
  of opening them. The bar at the bottom acts on the selection:
  - **Generate** runs whatever is missing, stale or failed, as one job;
  - **Regenerate** replaces whatever is up to date;
  - **Compare** opens up to four of them side by side;
  - with `--edit`, **Add tag** and **Remove tag** change one tag on every
    selected asset in a single manifest write.

  Each action shows its count, and Generate and Regenerate show their
  price. A loop split with `animation.directions` is tagged on its
  shorthand. "Select all" appears on each style or family, and
  <kbd>Esc</kbd> leaves select mode.

#### `--json`: the snapshot as data

`--json` prints the same snapshot to stdout without starting a server. It is
the offline, machine-readable answer to "what has this project generated?" for
scripts and agents; `--style` and `--only` narrow it the same way.

#### `--edit`: change prompts and style fields

`--edit` lets the page change *intent*: an asset's prompt (for every style or
only the one being viewed), width, height, size, category, and tags; a style's
prompt prefix, prompt suffix, palette, whether downloaded art is snapped to
it, view, and background removal; and a form under each style to add a new
asset. The palette rule is the one style field that changes no request:
saving it makes the style's generated entries `recoverable`, and the next
fetch re-applies it for free. A style edit shows its blast
radius before you save:
how many assets it changes the request for, including assets in styles that
`extends` this one and do not override the field themselves, and what
regenerating all of them would cost (`noBackground` counts only styles that
send it: pixflux, and non-PixelLab providers). Editing a child style sets a
value on the child only; clearing a field there makes it inherit again. Saving rewrites the manifest and
nothing else, the same edit you would make in an editor, so `plan` and the
page immediately report the asset `stale` or `missing` with its estimate, and
generation still goes through `pixelkiln gen` with its budget and confirmation.
The write is refused when the manifest changed on disk since the page loaded,
and a result the manifest loader would reject never lands. Edits are accepted
only from the page itself: the request must carry the gallery's own origin
(`http://127.0.0.1:<port>` or `http://localhost:<port>`) and a session token
minted when the server started. Without `--edit`
the gallery has no write route at all.

```bash
pixelkiln gallery --edit
pixelkiln gallery --edit --workspace pixelkiln.workspace.json
```

#### Restore and regenerate from a record

An `orphaned` record, one whose file is gone or changed after download, offers
**Restore** (the recorded bytes back from the cache or the provider, no cost)
and, for a changed file, **Regenerate**; both replacements say what they
discard and ask first, and the way to keep the change is **Edit by hand** or
**Edit in browser**, which copies it beside the record. An `untracked` file
can be replaced by a generation the same way.

A record's **Previous generations** lists what its regenerations replaced,
each with a thumbnail from the local cache, its date and cost, the prompt when
it differed, and a link to the object. **Restore this one** brings one back at
no cost, the page's form of [`restore --generation`](#restore). Any `--budget`
enables it, `0` included, and the current generation moves into the list so
the restore can be undone.

#### `--budget`: generate from the page

`--budget <n|provider=n>` enables generation from the page under that session
ceiling. It is the same `--budget` `gen` takes: one unkeyed amount when a run
involves a single provider, or one keyed amount per provider for a mixed run,
and nothing is queued without it. Each asset record and each style header
gains **Generate** (for `missing`, `stale`, and `failed` work), **Regenerate**
(for up-to-date work, as `gen --force`), and **Resume** (poll, review, and
fetch existing provider work at no cost). Before anything is submitted a
dialog lists every asset with its candidate count and estimate, the total per
provider, and what the session budget still allows. It is the page's version of
`gen`'s "Spend … on N asset(s)?" question. A run is then the same `submit`,
`poll`, and `fetch` library calls `gen` makes, writing the same lockfile, so a
terminal `plan` in another window agrees at every step. Progress appears in a
job strip under the filters; each job keeps the log lines the CLI would have
printed. Candidate sets stop in `review`: **Review** slides the `pick` sheet
out over the gallery, **Apply** writes the lockfile and downloads
the chosen art, and unchosen rows stay in review exactly as with `pick`. A
regeneration's sheet shows the current art beside the candidates. A job
runs in waves, as `gen` does: when a wave lands, anything the job was asked
for that was waiting on it (a character's loops, a revision of the base)
goes next, under what is left of the session budget.

#### `--estimate-limit`: skeleton estimates from the page

With `--edit`, a single PixelLab sprite's "+ Skeleton animation" form can ask
PixelLab to estimate its skeleton (see
[Controlled asset revisions](./REVISIONS.md)). Each estimate is a direct call
on your account that PixelLab documents in dollars, so it is kept apart from
the generation budget rather than converted into it. A session may make
`--estimate-limit <n>` of them (default 10; `0` turns the button off). The form
shows how many are used and what PixelLab reported billing for them, and asks
before each one.

#### Compare records side by side

**Compare** puts two to four records side by side at one shared zoom with
their fields in rows (provider, generator, candidates, size, cost, prompt,
dates, quality, hashes) and tints every row whose values differ. Shift-click
cards (or use **Compare +** in a record) to build the set; the tray at the
bottom opens it. The set lives in the URL (`?compare=a,b`), so a comparison
can be linked like any other view. It works in the read-only gallery too.

Two ceilings guard spend. The session budget is charged with each job's
estimate up front, so two quick clicks cannot both fit under the same
remainder, and each submission also carries the remaining ceiling as its own
`budget`, so a provider estimate that grows between plan and submit is refused
rather than paid. The balance preflight is the same as `gen`'s. Provider
credentials are loaded from the project's own `.env` files and never reach the
page; in a workspace whose projects name the same credential with different
values, the gallery refuses to generate for the second project rather than run
it on the first project's account. Start a separate gallery for it.

"How many candidates" is a style setting, because it is part of the request
identity: Retro Diffusion, ComfyUI, and Scenario expose it as a provider option
(`numImages`/`numOutputs`), which each style header shows and, with `--edit`,
lets you change. Every asset in the style then becomes `stale`, and the header
says how many. PixelLab's count follows the generator and size (`map` and
`pixflux` return one image; a `1dir` style returns 4–64), so the header
explains that instead of offering a number.

#### Hand edits, in your editor or the browser

With `--edit`, a record also gains **Edit by hand**, the page's form of
[`pixelkiln edit`](#edit): it creates the edit file, declares it, and opens
it in `PIXELKILN_EDITOR` or the OS default. The record then shows the generated
art and the edit side by side with its status (an unchanged copy, edited, or
based on an older generation because the art was regenerated since), plus
**Open in editor** and **Detach edit**. A card whose edit differs from the
generated art shows the edit, since that is what ships, with a ✎ mark.

`--edit` also offers **Edit in browser**: a pinned build of
[Pixelorama](https://pixelorama.org) that the gallery serves itself, opened in
a slide-out sheet with the sprite and the style's palette loaded. See
[`tools`](#tools) for what is fetched, where it lives, and how it is verified;
the header shows whether it is installed and, if not, an **Install editor**
button that fetches it once with a progress bar. Nothing is downloaded without
that click or `tools install editor`. **Save to project** (or ⌘S / Ctrl+S in
the editor) hands the flattened image back to the page, which writes the same
`edits/` file `pixelkiln edit` would and declares it; the sheet stays open for
the next change, **Save & close** does both, and closing with unsaved changes
asks first. Opening an existing edit also lays the generated art on a locked
**Generated (PixelKiln reference)** layer at 50%, an onion skin for seeing
what changed. The sheet's **show generated** box hides and shows it, and
a save never flattens it in. A set opens as one Pixelorama project with a
frame per member, an animation at its fps or a tile set as one frame per tile,
and saving writes every member back under its role; a set that comes back with
a different number of frames is refused rather than guessed at. A browser save also keeps Pixelorama's layered `.pxo`
beside the edit. The next **Edit in browser** hands it back, so layers and
frames come back as they were; the flattened PNG is used only if the file
cannot be read, and the sheet says which. The save also writes `<edit>.edit.json`
recording the editor, the time, and the hash of the generation each file was
based on, so `regenerated-since` is decided by hash rather than file times for
those edits. Edit status compares pixels, not bytes: an edit that was opened
and saved without a change stays `same`, whatever its editor did to the PNG. The record shows the
editor and the layer file; **Open in desktop editor** and **Detach edit** work
on the same file. The editor page runs same-origin under its own
content-security policy and never sees the gallery's session token; the page
does the write. `--no-editor` hides all of it and serves none of its routes.

#### 3D models: look at one, paint its textures, open it in Blender

A `.glb` file anywhere under a style's `outDir` is listed in a **3D models**
section below the styles. There is no manifest asset type for a model, so one
enters a project by being put there: it has no plan state, lock entry, or
cost, `gen` never touches it, and `--only` (which names assets) hides the
section. `edits/`, dot folders, and `node_modules` are not searched.
`gallery --json` lists them under `models`, each with what the file holds
(meshes, bones, animations, images and what each is used for) and its edit.
Each card shows the model drawn once at rest (the edited copy when there
is one), by the page, so it costs nothing on the server.

```text
art/characters/models/knight.glb          the model as built; never written
art/characters/edits/models/knight.glb    the edited copy, once there is one
art/characters/edits/models/knight.edit.json
art/characters/edits/models/knight.image-8.pxo
art/characters/edits/models/knight.export.glb
```

A model's record draws it. Drag to turn it, pick one of its animations or
the rest pose, pause, zoom, and switch its separate parts on and off; a body
piece the file marks as covered by a part (node `extras.hiddenBy`) hides while
that part shows. The view is drawn by the page itself with WebGL2, offline
like everything else, and covers what a rigged character uses: triangle
meshes, one skin, base colour and normal maps, and translation, rotation, and
scale animation. It works in the read-only gallery.

With `--edit`, each base colour texture offers **Edit texture in browser**,
and each normal map **Edit normal map in browser**.
The texture opens in the same Pixelorama sheet a sprite does, and the locked
layer at 50% carries a guide: every piece of the unwrap is outlined in the
colour of the body region that moves it and named where the name fits
("Left lower arm, front"), with the colours and numbers listed above the
canvas. The guide is a locked layer of its own (**Unwrap guide**) above a
second one holding the texture as built at 50%, and the sheet's bar has
**show the guide** and **show as built** to hide either. Neither is ever part
of the saved texture. This needs the editor build to speak bridge protocol 5,
which the pinned build does from `editor-pixelorama-v1.2.2-pk.31`. A
gallery serves only the build its PixelKiln version pins, so after upgrading
the header offers **Install editor** once to fetch it (see [`tools`](#tools)).
With a protocol 4 build, both share one locked layer as described next. Regions come from the mesh itself: pieces are found from the texture
coordinates, joined across every mesh that shares the texture, and each is
named after the bone that carries most of its weight, or after its mesh when
the model has no skeleton. **Locked layer shows** (protocol 4 builds only) picks the guide, the guide
over the texture as built, the texture as built alone, or nothing. The guide
is never part of what is saved.

A normal map opens the same way, with the normal map as built under the guide
and five swatches in the palette: flat (`#8080ff`) and leaning 45° right,
left, up, and down, in glTF's OpenGL convention (green up). The 3D view beside
the editor lights the model with what is on the canvas, which is the way to
judge a normal map: paint flat over a streak or a pinhole and watch it go.

**Normal map detail (PixelLab)** in the drawer does what
[`pixelkiln model normal-map`](#model) does: pick the source (the figure
drawn from four sides, each texture as laid out, or, when a `<model>.sprites/`
folder is beside the model, its sprites), the blend, and whether to
replace the baked relief, and the button shows the most the run can cost.
After you confirm, the page sends that price with the request and the server
refuses a run that would cost more. It needs `--edit --budget <n>` (or
`--budget pixellab=<n>`): the session's spending on normal map detail stops at
that ceiling, counted on its own, before any call is sent. Answers already
fetched are reused, so the real charge can be lower than shown, and changing
only the blend costs nothing.

The model also stands beside the editor in the same sheet (**3D view** in the
sheet's bar hides it), and follows the canvas: each time painting pauses for
about half a second the page asks the editor for its pixels and puts them on
the model, without writing anything. Drag the bar between the two to share
the width, and the sheet's left edge to resize the whole sheet; both widths
are remembered.

**Save to project** writes a copy of the model to `<outDir>/edits/<same
path>` with that one texture replaced, as a PNG. The model as built is not
touched, and in the copy every other byte of the buffer (meshes, normals,
tangents, skins, animations, the normal maps and other textures) is the same;
only the JSON header is rewritten, with the same values. Beside it go
`<name>.edit.json`, the record a sprite's browser edit gets (editor, time,
the hash of the model the edit was based on, and one entry per texture
painted), and `<name>.image-<n>.pxo`, the layers of that texture for the next
time it is opened. Painting a second texture adds to the same copy. The
preview follows a save, and **Edited** / **As built** switch between the two
files. If the model is rebuilt later, the record says the edit is based on
the older build. Nothing in the manifest or lockfile changes; a tool that
wants the edit takes the file under `edits/` when it is there.

**Open in Blender** starts Blender with the model imported (the edited copy
when there is one) and one addition: **File > Export > PixelKiln edit
(.glb)**, which writes the scene to `<name>.export.glb` in the edit folder.
To paint there, switch to the *Texture Paint* workspace, select a mesh, paint,
and use that export item; nothing needs saving first. Back in the gallery,
**Refresh** shows the waiting export with two ways to take it:

- **Adopt the export's textures** takes only the base colour textures and
  normal maps that changed, matched to the model by material name, into a copy of the model as
  built. Blender re-encodes meshes and animations on export; this keeps
  them exactly as built.
- **Adopt the whole file** uses the export as the edit as it is, for changes
  that are not paint.

Any program that writes glTF can leave a file at that path for the same two
buttons. [`pixelkiln model`](#model) does all of this from the terminal, and
exports a texture with the guide as files for painting in your own editor. `PIXELKILN_BLENDER` names the program (a name, or a command with
arguments); without it the usual install location is used:
`/Applications/Blender.app` on macOS, `Program Files\Blender Foundation` on
Windows, `blender` on the `PATH` on Linux. PixelKiln never installs Blender;
when none is found the button is disabled and says so.

#### Pull changes made in PixelLab's editor

A PixelLab `map` or `1dir` record also links to its account object (**Open in
pixellab ↗**), where PixelLab's own editor can change it; with `--budget`
(any amount; `--budget 0` allows provider contact and no spend) the record
and its style header offer **Pull upstream changes**, the page's form of
`fetch --refresh`, which re-downloads the object and replaces the local file
only if it changed upstream.

```bash
pixelkiln gallery --edit --budget 80
pixelkiln gallery --budget pixellab=40 --budget retrodiffusion=1.25 --workspace pixelkiln.workspace.json
```

#### `--workspace`: every project in one gallery

`--workspace <catalog>` shows every project the catalog registers in one
gallery, the way `workspace status` reads them: no manifest is needed in the
current directory, each project gets its own section and filter chip, and a
project whose manifest or lock cannot be read is listed with its error instead
of hiding the rest. Lock keys repeat across projects, so records are identified
as `project:style/asset` in links and search. `--style` and `--only` apply per
project; a project without the named ids shows nothing. `--json` prints
the combined snapshot with a `workspace.projects` summary.

```bash
pixelkiln gallery --workspace pixelkiln.workspace.json
pixelkiln gallery --workspace pixelkiln.workspace.json --style base --json
```

### `workspace`

Register sibling projects in a schema-versioned catalog file, outside any one
manifest, so a shared provider account's complete claim set no longer depends
on remembering every `--claims` path. Offline throughout.

```bash
pixelkiln workspace add ../other-game/pixelkiln.manifest.json
pixelkiln workspace add ../another-game/pixelkiln.manifest.json --name another
pixelkiln workspace list
pixelkiln workspace status --json
pixelkiln workspace claims
pixelkiln workspace remove another
```

Subcommands:

| Subcommand | Effect |
|---|---|
| `add <manifest>` | Registers a project. Id defaults to the manifest's `name`; `--name` overrides it. Lock defaults to `pixelkiln.lock.json` beside the manifest; `--lock` overrides it. `--provider` overrides the manifest's provider id; `--account` sets a free-form account label. Refuses a duplicate id or a lockfile already registered under another id. Warns, but does not refuse, when the lock does not exist yet. |
| `remove <id-or-manifest>` | Drops a registration by project id or by manifest path. Touches no art, no lock, no provider account. |
| `list` | Lists registered projects and catalog diagnostics. Refuses if the catalog file does not exist. |
| `status` | Aggregate provider, spend-by-unit, plan state, and claim count, offline. Provider cost units are never summed across each other. Refuses if the catalog file does not exist. |
| `claims` | Validates the catalog and emits the exact union of provider-qualified `objectId`/`reviewObjectId`/`jobId` claims across every registered lock. Refuses to omit a project when any registered lock is missing or unreadable, or when the catalog has a duplicate id or lock path. |

`--workspace <path>` selects the catalog file; it defaults to
`pixelkiln.workspace.json` in the current directory. Stored paths are relative
to the catalog file's own directory, so a catalog survives a clone or move.
`list`/`status` support `--json` and `--check` (nonzero exit on any error-level
diagnostic); both treat a nonexistent catalog file as a hard error rather than
an empty, vacuously-safe one. This is the same hazard class as an incomplete
claim set. In `--json` output, the `workspace` key always names the catalog *file*;
`status` also reports `dir`, the catalog's own directory that
registered paths resolve against.

Passing `--workspace <path>` to `salvage` derives its claim set and its
sibling-manifest style signal from every project the catalog registers.
`--claims` still works and joins both the lockfile claim set and sibling
manifest list. A missing or unreadable registered lock is a hard error there
too. PixelKiln never skips one because the catalog exists to guarantee a
complete account-wide claim set. See
[Recovery and account safety](./RECOVERY.md#shared-workspace-catalog).

### `recipe`

Manage versioned provider setup packs without contacting a provider. Recipe
metadata includes a manifest style template, included workflow hashes, external
model hashes and licenses, and an explicit quality stage.

```bash
pixelkiln recipe list
pixelkiln recipe inspect comfyui/pixel-art-xl-environment
pixelkiln recipe install comfyui/pixel-art-xl-environment@1.0.0
pixelkiln recipe verify \
  pixelkiln-recipes/comfyui/pixel-art-xl-environment/1.0.0 \
  --model-root /path/to/ComfyUI/models
```

| Subcommand | Effect |
|---|---|
| `list` | Lists every recipe bundled with this PixelKiln version. |
| `inspect <id-or-path>` | Shows identity, provider, quality stage, native/palette targets, workflow, and required models. |
| `install <id-or-path>` | Verifies and copies a pack. The default versioned destination is `pixelkiln-recipes/<provider>/<name>/<version>`; `--out` names a different directory. Prints a manifest-ready style entry with the installed workflow path. |
| `verify <id-or-path>` | Checks the metadata digest and included workflow bytes. `--model-root` also hashes every required model and exits nonzero for a missing or mismatched model. |

An unversioned id selects the newest bundled version. Exact selectors use
`provider/name@x.y.z`. Install refuses to replace a locally changed declared
file unless `--force` is passed. It never downloads dependencies or removes
extra files. `list`, `inspect`, `install`, and `verify` support `--json`.

Without `--model-root`, external models are reported as `unchecked` and do not
make the recipe itself invalid. This distinction lets CI verify the committed
pack while workstation setup verifies multi-gigabyte model files. See
[Versioned recipes](./RECIPES.md) for the file contract and update policy.

## Local quality and derived output

### `audit`

Measure palette distance, transparent canvas share, and opaque color count for
every selected output. Structural sets are evaluated member-by-member.

```bash
pixelkiln audit --style neon --json --check \
  --max-distance 35 --min-transparency 0.1 --max-colors 128 --sigma 1.5
```

### `refine`

Build or verify the quality profile declared by selected manifest styles. This
work is provider-neutral and offline:

```bash
pixelkiln refine --style environment --only mountain,fortress
pixelkiln refine check --style environment --json
```

Manifest mode reads the final output directory, palette, detector confidence,
optional transparency floor, fixer revision, and frame-set fps from
`style.quality`. It uses a declared asset `source`, one intact downloaded PNG,
or every ordered ComfyUI frame. Raw provider output stays untouched. A repeated run skips current pending and
approved records; `--force` rebuilds them and resets approval.

`refine check` exits nonzero until every selected profile result is current and
approved. `plan` shows the same quality state without changing provider cost or
generation actionability. `pack` and `mount` fail closed and use only approved
profile output.
For a frame-set style, `pack` uses every approved role. `mount` requires
`asset.outputRole` for each frame-set asset assigned to a fixed cell.

Pass `--from` to refine one PNG without a manifest. Path mode also needs
`--out` and an explicit palette.

Install the pinned Pixel Art Fixer package into an isolated Python environment
before the first run. The [ComfyUI guide](./COMFYUI.md#install-the-refiner) has
the exact command and revision.

```bash
PALETTE="#141b1e,#23312a,#384d4f,#526a8d,#709fcf,#865c45,#c6a766,#f1bb70"

pixelkiln refine \
  --from working-canvas.png \
  --out art/mountain-native.png \
  --palette "$PALETTE" \
  --fixer-python .pixelkiln/pixelfixer/bin/python
```

Both modes run Pixel Art Fixer at its recorded revision, require high grid
confidence by default, reconstruct one stored pixel per detected cell, and
maps every visible pixel to the nearest supplied color without dithering. The
palette size becomes the color-count ceiling. `--min-transparency` can add an
alpha threshold for isolated assets. Failed checks write nothing.

The output is accompanied by `<name>.pixelkiln.json`. The record hashes the
source and output and stores the fixer revision, detected grid, palette, audit,
and review state. It starts as `pending`; an automated pass is not art approval.

```bash
pixelkiln refine approve \
  --from art/mountain-native.pixelkiln.json \
  --reviewer "Mina" \
  --note "Readable at 1x; alpha edge is clean"

pixelkiln refine check \
  --from art/mountain-native.pixelkiln.json \
  --json
```

`approve` remains record-based because approval belongs to exact bytes: one PNG
or one ordered frame set. It asks the reviewer to confirm the native 1× and
integer-zoom checks. Use `--yes`
only when that review already happened and the named person is recording it
non-interactively. `check` exits nonzero when approval is pending or when the
source, output, palette metadata, fixer revision, or audit record has changed.
Any actual rebuild resets approval to pending.

`--min-grid-confidence medium` or `low` weakens the structural gate. Do that
only after inspecting a representative batch. `--fixer-revision` records a
different pinned installation; it does not install or verify that revision for
you.

### `quality`

Snapshot measurable PNG traits, then fail CI when committed assets drift beyond
their reviewed envelope. This command is offline, provider-neutral, and does not
approve art.

```bash
pixelkiln quality snapshot \
  --inputs config/quality-inputs.json \
  --out quality/pixelkiln.quality.json
pixelkiln quality check --from quality/pixelkiln.quality.json
```

The input file is a JSON array of `{ id, path, record?, tolerances? }`. Paths
are relative to that file. The baseline stores portable paths relative to
itself and records dimensions, palette, transparency, partial alpha, edge
density and contrast, isolated-pixel ratio, and the PNG hash. A linked
refinement record must be current and own the image.

To refresh specific cases after redrawing their art, use
`quality snapshot --only <id,...>` with the same `--inputs` and `--out`. It
re-measures only those cases with every metric the current version writes, keeps
their reviewed tolerances, and leaves every other case as it was; `--dry-run`
prints the before and after of each metric without writing. Do not edit the
baseline by hand: a missing metric makes `check` fail and name the case to
re-snapshot.

```bash
pixelkiln quality snapshot --inputs config/quality-inputs.json \
  --out quality/pixelkiln.quality.json --only rockfall_pile_iso --dry-run
```

`snapshot` leaves a different existing baseline untouched unless `--force` is
explicit. `check` exits nonzero for missing files, dimension or metric drift,
new colors, soft or partial-alpha edges, excessive isolated pixels, exact-hash
violations, or changed refinement records. Hash-only changes are warnings unless
`requireExactHash` is enabled or a linked record binds the bytes. Review changes
visually before replacing a baseline.

### `cache`

Inspect the local content cache and account object-hash cache. `--check` exits
nonzero for unsafe state. `--prune` removes malformed, corrupt, partial, and
unreferenced cache data; it does not delete provider objects.

### `pack`

Build a deterministic RGBA sprite sheet, JSON atlas, and `.pixelkiln.json`
provenance companion. Manifest mode reads lock outputs. When the style has a
quality profile, it requires current human approval, packs the derived PNGs,
and binds their quality records into sheet provenance. Explicit-input mode needs
no manifest:

```bash
pixelkiln pack --style neon --columns 8
pixelkiln pack --inputs sprites.json --out dist/sheet
```

Use repeatable `--output-role` for structural members or `--primary-only` for
unambiguous single outputs. These modes are mutually exclusive.

`--format` chooses the document written beside the sheet. `generic` (the
default) is PixelKiln's atlas: `frames` by id with their rectangles, and
`sets` for every multi-output asset on the sheet, a frame set with its fps
or a structural set's members. `aseprite` writes Aseprite's sheet JSON in
its hash layout, which Phaser's `load.aseprite`, Unity's Aseprite importers,
and Godot's Aseprite plugins read: each frame set becomes a `frameTag` with
per-frame durations of `1000 / fps`. `godot` writes a Godot 4 `SpriteFrames`
resource (`.tres`) an `AnimatedSprite2D` plays as it is: one `AtlasTexture`
per frame, a frame set as one looping animation at its fps, every other
sprite as a one-frame animation under its id.

```bash
pixelkiln pack --style hero --format aseprite   # hero-sheet.png + hero-sheet.json
pixelkiln pack --style hero --format godot      # hero-sheet.png + hero-sheet.tres
```

One document per run, like `export`; the sheet PNG is identical whichever
format is chosen, and the `.pixelkiln.json` companion records the format.

A character style's paperdoll layers are on the sheet beside the frames they
go over, and the generic atlas's `layers` section pairs them up. A layer with
`trim` adds a `cut` to each frame: the base pixels to hide while that layer is
worn, as `[x, y, length]` rows in the base frame's pixels.

`--flatten` draws the layers onto the frames instead, trim applied, and
leaves the layers' own frames off the sheet: one dressed sheet per run, for a
game that swaps whole sheets per outfit. With `--only` it draws only the
layers named, in that order; without it every layer, in id order. The
companion records which.

```bash
pixelkiln pack --style hero --flatten --only underwear,shirt --out dist/hero-shirt
```

### `mount`

Write sprites into manifest-declared cells, optionally over an existing base
sheet. Undeclared cells survive byte-for-byte; each declared cell is cleared
before its sprite is placed. A quality profile overrides raw and declared
sources for participating cells only after its record passes the approval gate.
`--format` works as for `pack`; a mounted sheet has no sets, so every sprite
is a single frame.

### `export`

Build a structural tile atlas plus generic JSON, Tiled TSJ, Godot TRES, or LDtk
project metadata and a provenance companion.

```bash
pixelkiln export --style ground --only terrain --format tiled --columns 8
pixelkiln export --style ground --format godot --merge-connected
```

See [derived artifacts](./ARTIFACTS.md) and [tiles](./TILES.md).

### `parallax`

Preview or export a set from the manifest's `parallax` section: layers far to
near, each a generated asset, a finished file, sky bands, or a run of
silhouettes laid by seed, with an optional loop, dithered foot and tint, and
other times of day by palette swap. Offline;
spends nothing.

```bash
pixelkiln parallax preview dusk               # dusk.preview.html + dusk.preview.png
pixelkiln parallax preview dusk --frames 5    # 3-15 frames in the strip (default 3)
pixelkiln parallax export dusk                # Tiled .tmj, Godot .tscn and LDtk .ldtk
pixelkiln parallax export dusk --format godot --out game/bg
```

Without a set id the command runs every set, and `--out` then needs one. Output goes to
`parallax/<set>/` beside the manifest, or `--out`; each export format gets its
own folder with the layer pictures it uses and a `.pixelkiln.json` provenance
record, which `--force` overwrites. A set with `times` gets a preview strip per
time, a Godot shader that switches between them, and a Tiled map and LDtk
project per time. The command prints each layer's size,
position, speeds and seam ratio, and warns about a looping layer whose join is
more than twice as rough as its inside, a backdrop that does not reach the
camera's far end or the top of the climb, and (on export) LDtk tiles past the
level's edge. See
[parallax backgrounds](./PARALLAX.md) for the manifest fields and engine
setup.

## PixelLab utilities

Three commands call PixelLab on loose files rather than manifest assets. None
reads the manifest or touches the lockfile; all three load `PIXELLAB_API_KEY`
from the environment or a `.env.local`/`.env` beside `--manifest` or in the
working directory, the same as every other command. A fourth,
`skeleton-preview`, is their local companion and calls nothing.

### `unzoom`

```bash
pixelkiln unzoom --from refs/knight-512.png --out refs/knight.png
```

Shrinks an upscaled piece of pixel art (a 32x32 sprite saved at 512x512, every
art pixel a 16x16 block) back onto its native grid with PixelLab's `/unzoom`.
Run it on outside art before listing it in `styleImages` or as a
`reference`: PixelLab's own API guide names upscaled reference art as the most
common cause of disappointing output from every endpoint that takes one.

- `--out` defaults to `<input>.unzoomed.png` beside the input, and the input
  is never overwritten. An existing `--out` is replaced only with `--force`.
- `--quantize <n>`: `0` (default) auto-detects a palette, `-1` keeps every
  color the downsample produces, `2`-`256` quantizes to exactly that many.
- The input must be at least 256x256 (the grid detector needs room) and at
  most 2048x2048 worth of pixels; both are checked before anything is sent.
- **The result is opaque**: PixelLab composites transparency onto white before
  it detects the grid, so a cut-out sprite needs its background removed again.
- `--json` prints the detected zoom factor and both sizes; `--dry-run` sends
  nothing.

### `pixelate`

```bash
pixelkiln pixelate --from renders/lodge.png --out art/lodge.png --description "light dithering"
```

Converts a photo, painting, or render into pixel art with PixelLab's Image to
Pixel Art Pro Flash (`/image-to-pixelart-pro-flash`). It works on source art
that was never pixel art. For pixel art that was only upscaled, use `unzoom`,
which recovers the grid instead of redrawing it.

- PixelLab picks the output size from the source's detected pixel scale; there
  is no size option. A 256x256 render came back 108x109 and a 384x384 render
  84x110. Sources over 2048px on the longer side are scaled down upstream.
- **The result is opaque**, on a near-white background (transparent source
  areas become white too), like `unzoom`. Remove the background afterwards
  when you need a cut-out sprite.
- `--description` optionally steers the style, e.g. `"retro vibes with light
  dithering"`.
- `--pro` uses Image to Pixel Art Pro (`/image-to-pixelart-pro`) instead: the
  most careful redraw, a flat **20 generations** (billed exactly that live,
  November 2026, in 42 s). On the same 256x256 render Pro returned 161x151
  where Pro Flash returned 108x109: finer pixels and closer to the source, where
  Pro Flash is chunkier and more stylised. Pro also returns the result on a
  reduced palette, written beside `--out` as `<out>.quantized.png` (141 colors
  down to 40 on that call). `--palette` and `--max-colors` constrain the
  colors, and work only with `--pro`.
- Without `--pro`, a flat **6 generations**, confirmed against a live bill. The command prints
  the cost and asks first; `--yes` skips the question, `--budget <n>` refuses when
  `n` is below it, and `--dry-run` sends nothing.
- `--out` defaults to `<input>.pixel.png` beside the input, and the input is
  never overwritten. An existing `--out` is replaced only with `--force`.
- `--json` prints the job id, both sizes, the PixelLab gallery `imageId`, and
  the billed usage.

Like `unzoom`, it writes a loose file and leaves the lockfile alone. Declare
the result as an asset's `source`, or use it as a `styleImages` or
`reference` path, to bring it into a manifest.

### `normal-map`

```bash
pixelkiln normal-map --from art/hero-walk.png --frames 6 --convention opengl --out art/hero-walk-normal.png
pixelkiln normal-map --from art/hero.png --mode pro --kind character --surface-detail 0.5 --detail-softness 2
```

Makes the normal map of a sprite with PixelLab's `/normal-map`, so a game
engine can light it. The map is the input's size: RGB is the way each pixel
faces, and alpha is 255 where the sprite shows and 0 elsewhere.

- `--from` must be a PNG: its alpha marks where the sprite is. For an
  animation, pass a horizontal strip of equal frames and `--frames <n>` (1–32,
  default 1). PixelLab shapes the first frame and carries that to the others,
  so the light stays steady, and returns the map as a strip of the same
  layout.
- Each frame must be 8 to 512 pixels per side, and the strip's width must
  divide evenly by `--frames`. Both are checked before anything is sent.
- `--convention opengl` (the default) is green up, for Godot, Unity, and
  Phaser; `--convention directx` is green down, for Unreal.
- `--mode lite` (PixelLab's default) makes the map from the art alone for
  **0.1 generation**; `--mode pro` plans each part's shape, what is in front
  and what is sunk, for **0.5**. Both prices were billed live (November 2026),
  a whole strip included, charged only when the map is delivered. On a 64x64
  knight the two were close, pro defining the limbs a little more. PixelLab
  made lite the default when it added the mode, so a map that cost 0.5 before
  now costs 0.1 unless you ask for pro.
- `--kind` says what the picture is: `character`, `object`, `topdown`, `side`,
  `iso`, or `ui`. Left out, PixelLab reads it from the picture; set it for
  sidescroller, isometric and UI art.
- Five controls shape how the flat sprite is read as a surface. Each is
  optional, and PixelLab picks its own value for any you leave out:
  `--strength` (0–2) is how far every pixel tilts away from the viewer;
  `--outline-rounding` (0–3) rounds the silhouette's edge, 0 keeping it flat;
  `--part-shapes` (0–2) is how much a round head or an arm's cylinder adds;
  `--surface-detail` (0–2) turns the art's own light and dark into bumps, 0 for
  smooth; `--detail-softness` (0.6–3 px) blurs that detail. With outline
  rounding, part shapes and surface detail all at 0 the map is completely flat.
- The command prints the cost and asks first; `--yes` skips the question,
  `--budget <n>` refuses when `n` is below it, and `--dry-run` sends nothing.
- `--out` defaults to `<input>.normal.png` beside the input, and the input is
  never overwritten. An existing `--out` is replaced only with `--force`.
- `--json` prints the job id, the map's size, the frame count, the convention,
  and the billed usage.

It writes a loose file and leaves the lockfile alone. For a manifest asset or
a loop, declare a [`normal-map` revision](./REVISIONS.md#normal-maps) instead:
it tracks the parent and cuts a loop's map back into per-frame files.

### `vfx`

```bash
pixelkiln vfx presets
pixelkiln vfx parts
pixelkiln vfx --preset explosion --part scorch_mark --out fx/explosion --game-pack
pixelkiln vfx --preset heal_pillar --sprite sprites/hero.png --out fx/hero-heal
pixelkiln vfx --recipe fx/explosion.vfx.json --out fx/explosion-v2
pixelkiln vfx --effect <saved effect id> --out fx/explosion --force
pixelkiln vfx --lib pixelfx --effect fire/torch --out fx/torch
```

Builds an animated pixel-art effect with PixelLab's VFX workbench (Create
VFX), exports it, and downloads it. PixelLab only offers the workbench as an
MCP tool, with no REST endpoint, so this command talks to PixelLab's MCP
server with the same `PIXELLAB_API_KEY`. The workbench is a renderer, not a
model: it is **free** on a subscription and the same recipe renders the
same pixels every time.

- Every preset and every pixelfx effect is listed, with frame sizes and the
  command for each, in the
  [effects catalog](https://pixelkiln.griffen.codes/effects/catalog).
- `vfx presets` and `vfx parts` print PixelLab's current lists: whole-effect
  presets (explosion, lightning_strike, heal_pillar, portal, aura, and more)
  and parts to layer on (scorch_mark, spark_burst, stun_stars, rain_streaks,
  and about 90 others).
- Start from exactly one of `--preset <name>`, `--recipe <file>`, or
  `--effect <id>`, or from `--part` alone. `--part <name>` is repeatable and
  adds parts on top, in order.
- `--sprite` builds the effect around a character: a local PNG or JPEG, a
  URL, or a PixelLab reference such as `character:<id>:south`.
- `--fps <n>` sets the frame rate (1–60). `--name` sets the name saved to
  your PixelLab "My effects"; it defaults to the preset or the output's file
  name.
- `--out <base>` writes `<base>.png` (spritesheet), `<base>.gif`,
  `<base>.json` (an Aseprite-style frame atlas pointing at the sheet, with the
  effect's anchor in `meta.anchor`), and `<base>.vfx.json`. `--game-pack`
  adds `<base>-game.zip`: every piece as its own clip (the whole effect, the
  layers behind and in front of the sprite, each part) plus a
  `manifest.json` saying where each plays. Existing files are replaced only
  with `--force`.
- `<base>.vfx.json` records the saved effect's id, its edit link on
  pixellab.ai, the frame facts, the sprite it was built around, and the
  effect's full **recipe**. Pass it back as `--recipe` to render the same
  effect again; it reuses the recorded sprite unless you pass `--sprite`.
- Every run saves the effect to your My effects, where its sliders can be
  moved on pixellab.ai. Pick the changes up with `--effect <id> --force`,
  which exports over the saved effect and keeps its name.
- `--json` prints the export facts and paths; `--dry-run` sends nothing.

For effects that need more than presets and parts (your own layers, exact
timing, a projectile you drew), use the `vfx_workbench` tool from an MCP
client such as Claude Code. Then pull the result into the project with
`pixelkiln vfx --effect <id>`.

For effects with no account at all, see
[Local effects with pixelfx](#local-effects-with-pixelfx) below.

#### Effects around objects

```bash
pixelkiln vfx --preset rim_glow --sprite props/kiln.png --out fx/kiln-glow
pixelkiln vfx --preset shield_bubble --sprite object:<id> --out fx/chest-shield
pixelkiln vfx --preset lightning_strike --sprite props/anvil.png --out fx/anvil-strike
```

`--sprite` is not limited to characters. The workbench fits the effect to
whatever image it is given. Measured on 17 November 2026, each run free:

- A local 32px PNG of a prop rendered with `rim_glow` (64x64, 8 frames,
  loops), `lightning_strike` (96x128, 10 frames, plays once), and
  `firelight` (64x64, 8 frames, loops).
- `object:<id>`, an object stored in the PixelLab account, rendered with
  `shield_bubble` (96x96, 8 frames, loops) with no download first. The
  object was an 8-direction one and PixelLab chose the view.
- Each preset places the sprite itself. `shield_bubble` centred the prop;
  the other three stood it on the preset's ground line. The record's
  `recipe.subject` holds the position and alignment used.
- A preset's canvas does not shrink to the sprite. A small prop under a
  96x128 lightning strike stays small.
- Lighting presets (`firelight`, `rim_glow`, `light_sweep`) are written for
  any sprite and show a sample asteroid when given none. `firelight` changes
  only the sprite's own pixels, which is hard to see on a 32px prop.
- One `lightning_strike` run failed with PixelLab's "took longer than 120s
  and was stopped; nothing was saved" and succeeded unchanged on the next
  try. Nothing is billed either way; run it again.

`vfx presets` listed 41 presets on that date.

#### Described effects (paid)

```bash
pixelkiln vfx --description "a blue lightning strike that leaves sparks" --out fx/zap
pixelkiln vfx --description "a green healing aura" --artist pro --sprite sprites/hero.png --out fx/heal
pixelkiln vfx --description "a fiery trail behind the robot as it walks" --sprite sprites/walk.png --sprite-frames 8 --out fx/trail
pixelkiln vfx --description "make it red and faster" --effect <effect id> --out fx/zap --force
```

`--description` asks PixelLab's VFX artist (`POST /vfx`) to build the
effect from words instead of the free workbench: it picks the parts, renders
the effect, checks it, and saves it to My effects. It goes over the REST API
and needs no MCP.

- `--artist lite` (the default) or `--artist pro`, the stronger artist for
  detailed effects.
- `--sprite` must be a local PNG or GIF up to 512×512 a frame; the artist
  takes pixels, not a URL or a `character:` reference. `--preset`,
  `--recipe`, `--part`, and `--fps` are refused with `--description`.
- **An animated sprite.** Pass a GIF, or a horizontal PNG strip with
  `--sprite-frames <n>` (2 to 32 equal frames), and the effect is built
  around every frame, with the sprite's own frame count. `--sprite-fps <n>`
  sets how fast the sprite plays (PixelLab uses a GIF's own timing, else
  12). A strip must divide evenly into its frames and be at most 1,024
  pixels wide, which PixelLab enforces and the command checks first; send a
  longer animation as a GIF. `--sprite-frames` is refused with a GIF, which
  brings its own frames.
- `--effect <id>` changes that saved effect in place, with `--description`
  saying what to change. When `<base>.vfx.json` is that effect's record from
  an earlier run, its `conversation` is sent too, which PixelLab prices as a
  change. Without one, PixelLab prices it as a new effect.
- **Cost.** PixelLab quotes each job and bills on delivery, up to twice the
  quote when the effect runs long. Its table: lite 1 generation (3 with a
  sprite over 128 px, 5 over 256 px; a change 1–2), pro 6 (8 with a sprite,
  14 over 128 px, 28 over 256 px; a change 4–8). The command prints the quote
  and the twice-the-quote ceiling and asks first. An animated sprite adds 1
  to the lite quote and 1, 2 or 5 to the pro quote by size tier
  ([measured](./ENDPOINTS.md#vfx-animated-sprites-measured)). `--budget <n>` refuses when
  `n` is below the ceiling, `--yes` skips the question, and `--dry-run` sends
  nothing. A change prices the saved effect's sprite at the top tier unless
  you pass `--sprite`, since its size is not known here.
- It writes the same `<base>.png`, `.gif`, `.json`, and `-game.zip` (with
  `--game-pack`) as the workbench, plus `<base>-normals.png` when a light in
  the effect made the sprite's normal map. `<base>.vfx.json` records the
  effect id, edit link, the artist's message, the frame facts, the quote, the
  bill, and the `conversation`. It holds no recipe; to get a free, repeatable
  one, run `pixelkiln vfx --effect <id> --out <another base>` afterwards.

To plan, lock, and pack effects with the rest of a project's art, declare
them in the manifest instead, with the [`vfx` generator](./GENERATORS.md#vfx).
A `.vfx.json` record from this command works there as a `recipe`.

#### Local effects with pixelfx

```bash
npm i github:patch-gg/pixelfx
pixelkiln vfx effects
pixelkiln vfx --lib pixelfx --effect fire/torch --out fx/torch
pixelkiln vfx --lib pixelfx --effect explosions/small-explosion --palette "#102,#215,#43a,#8cf,#fff" --seed 3 --fps 12 --out fx/boom
pixelkiln vfx --recipe fx/boom.vfx.json --out fx/boom-again
```

`--lib pixelfx` renders an effect from
[pixelfx](https://github.com/patch-gg/pixelfx), a library of code-drawn
pixel-art effects, on this machine. No key is read, nothing is sent, and
nothing is billed. Its randomness is seeded, so the same recipe and library
version write the same bytes every time.

- pixelfx is not on the npm registry, so PixelKiln does not install it.
  Install it beside your project with the line above. It is looked for in the
  working directory first, then beside PixelKiln; a run without it fails
  with that install line (exit code 7).
- `vfx effects` lists the library's categories and effect ids with each
  effect's frame size and length; `--json` prints the same as data, with every
  effect's options and defaults. `vfx presets --lib pixelfx` is the same list.
- `--effect <category>/<name>` picks the effect. `--palette` replaces its
  color ramp with your own, dark to bright, as comma-separated hex colors
  (quote it: `#` starts a shell comment); the library resamples a ramp of any
  length to the steps the effect uses. `--seed <n>` rolls its randomness
  differently. `--fps <n>` (1–60) sets the frame rate, and with it the frame
  count: simulated effects step at the same rate inside whatever you pick.
- An effect's canvas is the library's own and is not resized. `--margin <px>`
  adds transparent pixels on every side, for glow or particles that the
  canvas would cut off. Without a margin, glow is eased out over the last
  8 pixels of the canvas, as the library's own sheets do.
- `--out <base>` writes `<base>.png` (a transparent spritesheet, frames in a
  row-major grid), `<base>.json` (an Aseprite-style frame atlas with the
  effect's pivot in `meta.anchor` and the grid in `meta.pixelfx`), and
  `<base>.vfx.json`. No GIF is written. Existing files are replaced only with
  `--force`.
- `<base>.vfx.json` records the library and its version, the effect id, the
  frame facts, the sheet's SHA-256, and the **recipe** (effect, fps, margin,
  options). Pass it back as `--recipe` to render the same pixels again; no
  `--lib` is needed, the file says what it is. Flags given with it override
  the recorded value. A recipe can also carry options the flags do not cover,
  such as `flip`, `angle`, `light`, or an effect's own, under `options`. If
  the installed library's version differs from the recorded one, the run says
  so, because a newer version may draw the effect differently.
- `--dry-run` prints the frame facts and writes nothing; `--json` prints the
  facts and paths.
- An effect goes over a character or an object the same way: draw each
  frame's top-left at `target − meta.anchor`, after the sprite to put it in
  front or before it to put it behind. A coin spinning above a 64px chest
  (`pickups/coin-spin`, pivot 28,48, target 64,62, so the frame lands at
  36,14) and a `holy/sunburst` drawn behind the same chest are on the
  website's Effects page.
- About 70 of the library's effects (status effects, auras, whole attack
  moves) are drawn around its stock character and are refused: PixelKiln has
  no way to hand them your sprite yet. `vfx effects` marks them.
- PixelLab's flags (`--preset`, `--part`, `--sprite`, `--description`,
  `--game-pack`) are refused with `--lib pixelfx`, and `--palette` and
  `--seed` are refused without it. `--margin` works with `--lib pixelfx` and
  `--lib codex`. These effects are not yet a manifest generator.

pixelfx is MIT licensed, Copyright (c) 2026 Patch and Hugo Duprez; see
[Third-party notices](./THIRD_PARTY.md).

#### Local effects with pixel-vfx-codex

```bash
npm i github:888wing/pixel-vfx-codex
pixelkiln vfx effects --lib codex
pixelkiln vfx --lib codex --effect fireball --out fx/fireball
pixelkiln vfx --lib codex --effect fireball --camera 25d --param tailLength=1.6 --hue 40 --out fx/fireball-iso
pixelkiln vfx --recipe fx/fireball-iso.vfx.json --out fx/fireball-again
```

`--lib codex` renders an effect from
[pixel-vfx-codex](https://github.com/888wing/pixel-vfx-codex), a second
library of 138 code-drawn effects, on this machine. Like pixelfx it needs no
key, sends nothing and costs nothing, and the same recipe and package files
write the same bytes. It differs from pixelfx in how it draws: each effect is
defined once in a 3D world and rendered through a camera, so one effect has a
side-on look and an isometric one.

- It is not on the npm registry and is not a package with exports, so
  PixelKiln does not install it. Install it beside your project with the line
  above. It is looked for in the working directory first, then beside
  PixelKiln; without it the command stops with that line (exit code 7). Its
  files run in a separate `vm` context, so its global never reaches the
  process. That is not a security boundary: treat the package as code you run.
- `vfx effects --lib codex` lists the effects by category (projectiles, beams,
  areas, bursts, vortices, shields, summons, domains and more); `--json` adds
  each effect's parameters with their ranges and defaults.
- `--camera <2d|25d|3d>` picks the view. `2d` (the default) is front-on at 12
  frames a second, `25d` is a fixed isometric view at 20, and `3d` orbits at
  30. `--fps <n>` (1–60) sets the rate, but each camera steps its effect at
  its own rate, so asking for more than that only repeats frames.
- `--param name=value` sets an effect's own parameters (repeatable, or comma
  separated): `fireball` takes `tailLength`, `sparks`, `debris` and
  `ringSize`. A value outside the listed range is refused. `--tune
  name=value` sets a shared knob: `size`, `gain`, `density`, `dither`,
  `outline`, `hitstop`, `shake`, `flash` or `snap`. `--hue <degrees>` turns
  every color around the color wheel, which is how to recolor an effect:
  these effects have no palette option, and `--seed` and `--palette` are
  refused.
- Frames are rendered with the diorama and its props off, on transparency,
  then cropped to the smallest box that holds every frame and the pivot.
  `--margin <px>` (0–64) adds transparent space around that box.
- The effect's own timing is kept, including its hit-stop and pacing, so the
  frame count is the effect's length times the frame rate, not a fixed
  number. Every effect is one cast that ends where it began, so the atlas
  marks it as looping.
- `--out <base>` writes `<base>.png`, `<base>.json` (an Aseprite-style atlas
  with the pivot in `meta.anchor`, the world origin the effect is built around:
  where a projectile lands, the middle of a ground ring) and
  `<base>.vfx.json`. No GIF is written. Existing files are replaced only with
  `--force`.
- `<base>.vfx.json` records the package version, a short hash of its engine
  (the package stays at 1.0.0 while its code changes), the effect id, the frame
  facts, the sheet's SHA-256, and the recipe. Pass it back as `--recipe`; no
  `--lib` is needed. If the engine hash differs from the one recorded, the run
  says so. Flags given with it override the recorded value.
- `--dry-run` prints the camera, frame rate and frame count and writes
  nothing; `--json` prints the facts and paths.
- Effects that draw a figure or a diorama (the ultimates' caster, a ground
  stage) draw only the effect here. They are not yet a manifest generator.

pixel-vfx-codex is MIT licensed and rebuilds work from two other MIT
projects; see [Third-party notices](./THIRD_PARTY.md).

### `font`

```bash
pixelkiln font --description "warm orange arcade font" --weight Bold --glyph-px 16 --out fonts/arcade
```

Generates a pixel font with PixelLab's `/generate-font-pro` and writes two
files: `<out>.ttf`, ready to load in an engine, and `<out>.png`, the 80-glyph
atlas (A-Z, a-z, 0-9, and common game-UI punctuation). A trailing `.ttf` or
`.png` on `--out` is treated as part of the base, so `--out fonts/arcade.ttf`
writes the same two files.

- `--weight` is `Bold` or `Regular` (default); `--glyph-px` is the native glyph
  size, `8`, `16` (default), `32`, or `64`; `--name` sets the font family name
  (PixelLab otherwise uses the description plus the weight).
- Costs 15 generations (25 before PixelLab's October 2026 Pro price cut); a
  16px font billed exactly that in November 2026. The command prints that and asks first; `--yes` skips the
  question, `--budget <n>` refuses when `n` is below it, and `--dry-run` sends
  nothing.
- It waits up to 15 minutes for the job and then downloads both files.
  PixelLab documents 30-80 s, but a font in November 2026 took about 8
  minutes. Existing files are replaced only with `--force`.

A font is deliberately not a manifest generator: it has no style suffix to
share, no prompt-per-asset, no candidates to pick, and its main output is not
an image, so there is nothing for the lockfile's provenance model to hold.

### `asset`

```bash
pixelkiln asset import --from art/knight.png --name knight
pixelkiln asset import --kind tileset --from art/meadow-sheet.png --size 16 --lower grass --upper stone
pixelkiln asset import --kind tiles --from art/floor-tiles/ --tile-type square_topdown --size 32
pixelkiln asset save --target object:<object id>:south --from art/knight-edited.png
pixelkiln asset expand --id <object id> --direction south
pixelkiln asset review --id <object id> --out review/
pixelkiln asset expand --id <object id> --keep
pixelkiln asset canvas --id <id> --kind character --size 64x64
pixelkiln asset mirror --id <id> --animation <animation group id> --direction east
pixelkiln asset export --id <id> --format aseprite --out art/knight
```

Upkeep for an object or character that already exists on PixelLab, by its
PixelLab id (a lock entry's `objectId`). `--kind` is `object` (the default) or
`character`; `asset import` also takes `tileset` and `tiles`. Everything
except `expand` is free.

- `asset import` stores your own PNG as a completed 1-direction object, exactly
  as drawn. PNG only, at most 256x256. It prints the new object's id.
- `asset import --kind tileset` stores a Wang sheet you drew as a completed
  tileset, cut into its 16 (or 25) tiles with new ids, so it works in maps
  and chaining like a generated one. The sheet must be in one of PixelLab's
  two layouts: 4 tiles wide (what a tileset download gives) or 8 wide (its
  native sheet), square or twice as tall, with 16, 24, 32, 48 or 64px tiles.
  `--mode sidescroller` imports a platform set instead of a top-down one.
  `--lower`, `--upper` and `--transition` describe the terrains and `--name`
  names the set.
  **Give `--size` when the sheet reads two ways.** A 128, 192 or 256px-wide
  sheet is both a 4-wide sheet and an 8-wide one at half the tile size, and
  PixelLab takes the 4-wide reading unless told: a 16px native sheet sent
  without a size came back as sixteen 32px tiles, each a quarter of the
  sheet. The command refuses such a sheet until `--size` says which.
- `asset import --kind tiles` stores 1 to 32 tile PNGs as one tile group,
  ready for maps. `--from` is one PNG or a directory, whose PNGs are sent in
  name order (`tile-2` before `tile-10`). `--tile-type` is `square_topdown`,
  `isometric`, `oblique`, `hex`, `hex_pointy` or `octagon`, and `--size` is
  the tiles' width, 16 to 256. Every tile is that wide; square and octagon
  tiles are exactly that tall, isometric and hex tiles half to twice it, and
  oblique tiles one to twice it. A tile of the wrong size is refused before
  anything is sent. `--description` says what the tiles are. The view the
  tiles are drawn in is left at PixelLab's default, low top-down.
- `asset save` writes edited pixels back into something PixelLab already
  stores, so its website, maps, exports and game projects show your edit.
  `--target` says where:

  | Target | What it replaces |
  |---|---|
  | `character:<id>:<direction>` | One rotation of a character. |
  | `object:<id>` or `object:<id>:<direction>` | An object's image, or one rotation of an 8-direction object. |
  | either, with `:<animation group id>` added | One direction of an animation. |
  | `gallery:<id>` | A gallery image. |
  | `gallery:new` | Nothing: the image is added to the gallery. `--name` and `--description` label it. |
  | `tileset:<id>` | A tileset's whole sheet, in the 4-wide layout. |

  `--from` is a PNG, an animated GIF, or a directory of PNG frames sent in
  name order. The image must match what it replaces in size and frame count;
  PixelLab refuses otherwise and names the size it wants. Pad or crop with
  transparent pixels, never rescale.
  **Every save can be undone.** The pixels it replaced are written to
  `--out <dir>`, or to `pixelkiln-undo/<target>-<time>/` when you give none,
  and the command prints the line that saves them back. The command asks
  before replacing anything (`--yes` skips the question, `--dry-run` sends
  nothing). A save that changes no pixel writes nothing.
- `asset expand` draws the 7 missing directions of a 1-direction object.
  `--direction` says which way its image faces now; that image is kept
  unchanged as that direction. `--description` guides the new angles. It costs
  10 to 25 generations by the padded canvas; the command asks first (`--yes`,
  `--budget` below 25 is refused, `--dry-run`), and prints PixelLab's quote when
  the job is accepted. Two 10-generation expansions were measured (November
  2026), each about 100 s.
- The new directions then wait for review, and the object stays 1-direction
  until you decide. `asset review --out <dir>` downloads one PNG per direction
  so you can look; `asset expand --keep` makes the object 8-direction, and
  `asset expand --discard` drops them and leaves the object as it was.
  **PixelLab bills the expansion when the review is ready, not when you keep
  it**, so discarding does not refund it.
- **Look before you keep.** The new angles are drawn to suit the canvas, not
  matched to the original's size. A 16x20 icon on a 48x48 canvas came back as
  seven large, detailed drawings beside the untouched small original, which is
  not a usable set; a sprite that fills its canvas (a 64x64 knight) came back
  consistent. Trim the canvas to the art before expanding.
- `asset canvas --size <width>x<height>` adds or removes transparent margin
  around every rotation, re-centred on the pivot. Sides are multiples of 4,
  from 8 to 256 for a character or 400 for an object. The art is never scaled
  or cropped: a size that would crop it is refused, with the art's own bounds
  in the message. Existing animations keep the canvas they were made on.
  Keeping an expansion also grows the canvas (64x64 became 68x68).
- `asset mirror` flips one direction of a loop into its missing opposite on
  PixelLab (east and west, and the diagonal pairs; south and north have no
  mirror). It is refused when that direction already exists. This is
  PixelLab's own copy of the loop; a manifest `mirror` asset is flipped
  locally and needs none of it.
- `asset export --format zip|spritesheet|aseprite|gif --out <file>` downloads
  the website's exports. `zip` (the default) is the PNGs with a
  `metadata.json`; `spritesheet` is a ZIP of one sheet and its layout JSON;
  `aseprite` is one `.aseprite` file with a tag per rotation set and animation
  direction; `gif` turns through the rotations, or plays one loop with
  `--animation` and `--direction`. A 1-direction object has no rotations to
  turn through, so its GIF needs an animation. The extension is added when
  `--out` has none.

### `ui`

```bash
pixelkiln ui show --id <ui asset id>
pixelkiln ui split --id <template id>
pixelkiln ui nine-slice --id <element id> --insets 8,8,6,6
pixelkiln ui states --id <template or element id> --state "hover=brighter, a soft glow on the rim" --state "pressed=pushed in: darker, the face one pixel lower"
pixelkiln ui pull --id <template id> --out ui/dialog
```

Works on a UI panel PixelLab has already generated, by its PixelLab id: what the
`uiAsset` generator makes is a template (its id is the lock entry's
`objectId`). The generator draws the panel; `ui` turns it into the pieces a
game uses.

- `ui show` prints the asset's kind, size and 9-slice, its elements and their
  states, and, for a template not split yet, the boxes a split would cut.
- `ui split` cuts a template into one element per shape it was generated from.
  Free; nothing is generated. `--box "label:x,y,width,height"` (repeatable, in
  template pixels) cuts your own boxes instead. A template splits once: to
  split it differently, delete its elements on PixelLab first. Elements with
  no label are named `element 1`, `element 2` by PixelLab.
- `ui nine-slice` sets the border insets that stay crisp when a panel or
  button is stretched: `--insets 6` for every side or
  `--insets left,right,top,bottom`, or `--clear` to remove them. Free. The
  insets must leave a middle (left + right below the width, top + bottom below
  the height), which is checked before anything is sent.
- `ui states` draws every chosen element in every `--state "name=description"`
  in one generation, so a set stays consistent. `--id` is a split template
  (every element, or only `--element <ids>`) or one element. Up to 64 elements
  and 16 states. `--palette` and `--max-colors` constrain the colors.
  PixelLab prices the grid it lays out: 10 generations up to 256 px on a side,
  15 up to 341, 25 above. The command cannot work that grid out in advance, so
  it prints the three prices, asks before spending (`--yes` skips, `--budget`
  below 25 is refused, `--dry-run` sends nothing), and prints PixelLab's quote
  as soon as the job is accepted. One 86x38 element in two states was quoted
  and billed 10 (November 2026), in about a minute.
- `ui pull` downloads the asset into `--out <dir>`: the whole image, each
  element as `elements/<name>.png`, each state as
  `elements/<name>.<state>.png`, and `ui.json`, which records every file's
  PixelLab id, hash, size, 9-slice insets, and where each element sits in the
  template. Existing files are replaced only with `--force`.

A state image is not the same size as its element. The 86x38 button above
came back as an 85x46 hover and an 82x42 pressed state, because a glow or a
shifted face changes the outline. Anchor states by their centre, not their
top-left corner, and read each size from `ui.json`.

### `music`

```bash
pixelkiln music --description "Calm chiptune town theme: a soft square-wave melody over a bouncy bass, light noise drums" --bpm 100 --seconds 60 --loop --out audio/town
pixelkiln music --loop-of <song id> --out audio/town
pixelkiln music style --description "cozy farming village" --bpm 96
pixelkiln music lyrics --about "a blacksmith waking the forge at dawn"
```

Makes a song with PixelLab's `/music`. Every request returns two takes, so it
writes `<out>.mp3` (take 1), `<out>.take2.mp3`, and `<out>.music.json`, a record
of the request, each take's PixelLab song id, hash and length, and what was
billed. A trailing `.mp3` or `.music.json` on `--out` is treated as part of the
base. Needs a PixelLab Tier 2 subscription or higher.

- `--description` is the style: a sentence or two that gives each instrument a
  role, the mood, and how it ends. A bare list of tags comes out flat, and
  PixelLab refuses artist names. `--improve` first expands a short idea
  ("spooky swamp level") into a full style and prints it; `music style` does
  only that.
- `--bpm` is 60-180; `--seconds` is the length to aim for, 10-360 (PixelLab
  fits it to the song; a 60 s request came back as 60.6 s and 61.2 s).
  `--exclude` keeps sounds out (`--exclude "fade out, electric guitar"`),
  `--style-weight` is 0-1, and `--name` names it in your PixelLab library.
- A song is instrumental unless it has words: `--lyrics <file>` sings a text
  file (section tags such as `[Verse]` and `[Chorus]` on their own lines), or
  `--auto-lyrics` has them written, optionally `--about "<topic>"`. `--voice`
  describes the singer. `music lyrics --about "<topic>"` prints two drafts.
- `--loop` also makes seamless loops of take 1: `<out>.loop.mp3` and
  `<out>.loop.take2.mp3`, each with a loop start and loop end in the record.
  Play to the loop end, then jump back to the loop start; the intro plays once
  and the ending never does. A loop take is a longer file than the song (two
  loops of a 60 s song were 122 s and 136 s). `--loop-of <song id>` loops a song
  you already have instead of making one. Instrumental songs only.
- A loop needs at least 36 seconds of music between the song's intro and its
  ending, so a short song cannot be looped: `--loop` with `--seconds` of 36 or
  less is refused before anything is sent, and 60 or more is safe. If PixelLab
  refuses a loop anyway, the song's takes and record are kept and nothing is
  charged for the loop.
- `--restyle <song id>` makes one of your songs again in the new style, keeping
  its melody.
- Costs 10 generations for the two takes and 4 for a loop, both confirmed
  against live bills (November 2026); `music style` and `music lyrics` bill
  0.05 each. The command prints the cost and asks first; `--yes` skips the
  question, `--budget <n>` refuses when `n` is below it, and `--dry-run` sends
  nothing. PixelLab charges only once the takes are made.
- It waits for the takes (about 35 s for a song, about 2 minutes for a loop)
  and downloads them. Existing files are replaced only with `--force`.

### `sfx`

```bash
pixelkiln sfx --description "a heavy sword slash hitting metal armor" --seconds 1 --out audio/slash
```

Makes one sound effect with PixelLab's `/sound-effects` and writes `<out>.wav`
(16-bit stereo, 44.1 kHz) and `<out>.sfx.json`, a record of the prompt, the
clip's PixelLab id, hash and length, and what was billed. Run it again for
another take. Needs a PixelLab Tier 2 subscription or higher.

- `--description` is the sound in plain words; `--seconds` is 0.5-30 (default
  2). About 1 s suits a shot or hit, 3 s an explosion, 10-30 s an ambience.
- Costs 0.614 generations per second, rounded up, at least 1: 1 up to 1.6 s, 2
  up to 3.2 s, 4 at 6 s, 7 at 10 s, 19 at 30 s. A 1 s clip billed 1 and a 3 s
  clip billed 2 live (November 2026); the longer steps are PixelLab's published
  figures. `--yes`, `--budget` and `--dry-run` work as for `music`.
- A clip takes about 10 s. Existing files are replaced only with `--force`.

Like a font, music and sound effects are deliberately not manifest generators
yet: the lockfile's outputs are images, and audio has no palette, size or
candidates for a style to share. The record beside each file carries the
provenance instead.

### `talk`

```bash
pixelkiln talk visemes --from art/smith-portrait.png --out talk/smith
pixelkiln talk gif --from talk/smith.talk.json --text "Fire once." --out talk/hello
pixelkiln talk plan --from talk/smith.talk.json --text "Fire once." --out talk/hello
```

A talking portrait. PixelLab draws the portrait's mouth positions once, which
costs generations, and then lip-syncs any line of text to them for free.

**`talk visemes`** draws one expression's mouth positions (`/vocal-animation`)
and writes `<out>.visemes.png`, a strip with one cell per position, and
`<out>.talk.json`, a record of the order, the cell size, the engine, the mood
and what was billed.

- `--from <png>` is a portrait up to 256x256. Nothing is stored on PixelLab.
  `--id <character id>` uses a character's stored portrait instead and saves
  the set onto the character; the strip written is then the character's whole
  grid, one row per expression.
- `--visemes` is 3, 5, 7 (the default) or 12. PixelLab suggests 3 for tiny
  portraits and 12 for large close-ups. Every expression on one character
  must use the same count.
- `--mood` is `neutral` (the default), `happy`, `angry`, `sad` or `surprised`,
  held on the face throughout. Run the command once per expression.
- `--engine v3` (the default) or `pixminimax`, a beta engine that keeps the
  eyes, brows and head still while the mouth moves. `--seed` repeats a run.
- **Cost.** For 7 positions PixelLab publishes 3 generations with
  `pixminimax` at any size, and with `v3` 3 at 64px, 6 at 128px and 24 at
  256px. Two 64px sets billed 3 each with `pixminimax` and one billed 3 with
  `v3` (November 2026). Other counts are scaled by count/7, which is an
  estimate, and a character's stored portrait is priced at 256px because its
  size is not known here. The command prints the price and asks first
  (`--yes`, `--budget`, `--dry-run`).
- **Give the portrait a visible mouth.** A robot with no mouth came back
  with seven frames that barely differ. A face with a closed mouth came back
  with seven distinct shapes.
- The background is removed from the frames. With `v3` the eyes and brows can
  change between positions as well as the mouth.

**`talk gif`** lip-syncs `--text` (up to 500 characters, any language in the
latin alphabet) to a GIF at `--out`. Free, and it answers at once.

- `--from <record.talk.json>` sends that record's mouth positions. `--id
  <character id>` uses the positions stored on a character, and `--mood`
  picks among its expressions.
- `--frame-ms` is the time per mouth position (20 to 500, default 90) and
  `--hold-ms` the pause on the closed mouth at the end (default 600), so a
  looping GIF has a beat between takes. A GIF stores delays in steps of 10
  ms, so the command prints the timing actually encoded.

**`talk plan`** prints the frame-by-frame plan for a line instead of
rendering it (`/lip-sync`): which cell of the strip to show, for how long,
and how many characters of the text have been spoken by the end of each
frame, which drives a karaoke-style highlight. Free. Use it when a game
engine draws the mouth itself.

- `--from <record.talk.json>`, `--id <character id>`, or `--visemes <n>` to
  plan against a bare preset with no art. With `--out` the plan is written as
  JSON; without it, it is printed.
- Each frame is `{ viseme, column, durationMs, textOffset }`. `column` is the
  cell of the strip, `row` the expression's row in a character's grid, and
  `cell` the size of one cell. Timings are exact, unlike a GIF's.

Like audio, a talking portrait is not a manifest generator: the output is a
strip and a record, and the lines are free to make at any time.

### `estimate-skeleton`

```bash
pixelkiln estimate-skeleton <image> [--out keypoints.json] [--frames 4] [--force]
pixelkiln estimate-skeleton <image> --custom [--description <text>] [--action <text>] [--direction south] [--view <camera>] [--out rig.json] [--frames 1]
```

PixelLab only. Derives an 18-joint skeleton from an image via
`/estimate-skeleton`. The image must be square at 16, 32, 64, 128, or 256
pixels, the sizes the endpoint takes; anything else is refused before the
call. Same category as `balance`: a direct, un-budgeted account call outside
the manifest/plan/lock pipeline — no manifest is read beyond locating
`.env.local`, and nothing is written to a lockfile.

The output is a whole keypoints file, the shape an `animate-skeleton`
revision's `keypointsFile` must be (see
[Controlled asset revisions](./REVISIONS.md#skeleton-driven-animation)): the
estimated pose as `firstFrameKeypoints`, and `--frames` copies of it (3–15,
default 4) as the frames to move into the motion. It prints, or writes to
`--out`; `--out` refuses to replace an existing file, which is usually hand
edits, unless `--force` is given.

`--custom` calls PixelLab's `/estimate-custom-skeleton` (beta) instead, which
builds a rig for whatever is in the picture: a staff, a cape, a hat, a tail,
wings. `--description` says what the sprite is and `--action` what it will be
animated doing, so the parts that move get joints; given "a wizard holding a
staff" and "swinging the staff", it hung a three-joint staff from the wrist.
`--direction` is the way the sprite faces (default `south`) and `--view` its
camera (`side`, `low top-down` or `high top-down`). The image may be any size
up to 256x256. It is a background job of about a minute, waited on here, and
costs 1 generation. The file it writes also holds the `rig` (each joint's name,
parent, side, and the humanoid joint it stands for, if any) and its `kind`
(`person`, `four-legged` or `other`); its poses name the rig's joints, and
`--frames` may be 1. See [Skeletons and rigging](./SKELETONS.md#custom-rigs-in-pixelkiln).

### `skeleton-preview`

```bash
pixelkiln skeleton-preview <keypoints.json> [--from image.png] [--out sheet.png]
pixelkiln skeleton-preview <asset> [--style <id>] [--out sheet.png]
```

Draws every pose of a keypoints file over its source image as one PNG, the
starting pose first at full strength and each frame after it over a dimmed
copy. Right-side bones are orange, left-side blue, the head and spine white,
and the eyes and ears grey, so the lines up to the ears of a small sprite are
not mistaken for raised arms.
Local and free: nothing is sent anywhere. Given an `animate-skeleton` asset
id, it reads the revision's `keypointsFile` and source image from the
manifest; given a file, `--from` names the image (without one, poses are drawn
on a plain ground). The sheet is written beside the keypoints file as
`<name>.preview.png` unless `--out` says otherwise. A file that does not parse
fails with the same message `plan` would give.

Use it after `estimate-skeleton` and after every hand edit: PixelKiln cannot
check that the starting pose matches what the image shows, and a mismatch
degrades every generated frame without an error.

### `anchors`

```bash
pixelkiln anchors <asset> [--style <id>] [--force] [--dry-run]
```

Writes the anchors file of a held item, a `layer` asset with `attach`: the
skeleton of every frame of the layer's `of` assets, which is where the item
is pinned. PixelLab only. Each frame is one `/estimate-skeleton` call at 0.1
generation, a direct account call outside the plan, the lockfile and
`--budget`, like `estimate-skeleton`.

The file is the one the asset's `attach.anchors` names. Frames whose entry
already matches their bytes are skipped, so running it again after adding or
regenerating a loop pays only for what changed, and entries other held items
rely on are left alone. `--force` estimates every frame again. `--dry-run`
counts the frames and their cost and calls nothing. A hand-made `place` on a
frame is kept until that frame's own bytes change.

The sources must be downloaded first. A frame that is not one of the sizes
the endpoint takes (square, 16, 32, 64, 128 or 256) is sent on the next size
up and its joints scaled back; a frame over 256 pixels a side is refused.

See [Paperdoll layers](./PAPERDOLL.md#held-items-and-accessories).

### `redraw`

```bash
pixelkiln redraw <layer> --frame <name> [--frame <name>...] [--style <id>] [--seed <n>] [--dry-run]
```

Draws named frames of a paperdoll layer again, in one small `/inpaint-v3`
call. PixelLab only. The other frames of the same source asset go on the
sheet wearing the layer they already have, masked off, so the provider
copies the outfit onto the frames left open.

`--frame` takes an output role of the layer (`hero.walk.south.frame-05`) or
any ending of one that matches a single frame, and repeats or takes commas.
Without it the command lists the names and stops. At least one frame of
each asset involved must stay as it is. `--seed` rolls differently;
`--dry-run` reports the sheet size and price and calls nothing.

Like `anchors` it is a direct account call outside the plan and `--budget`,
priced by the sheet's canvas (10, 15 or 25). Unlike `anchors` its result
lands in the lockfile: the new frame's hash replaces the old, the layer's
recorded `offset` is applied to it, and the billed amount is added to the
layer's entry. Assets derived from the layer become `stale`. The layer must
be downloaded and unchanged in the manifest since; a held item is refused.

See [Redrawing one frame](./PAPERDOLL.md#redrawing-one-frame).

### `layer`

```bash
pixelkiln layer preview <layer> [--style <id>] [--gif]
```

Builds a drawn paperdoll layer's sheet, keyed sheet and mask exactly as `gen`
would send them, and writes them to `.pixelkiln/layers/<style>/<layer>/preview/`
without calling any provider: `sheet.png`, `keyed.png`, `mask.png`,
`overlay.png` (the mask over the frames) and `frames/`, each frame's keyed
input and mask. It prints each frame's neck row, the frames whose own
narrowest row was overruled, and what the inpaint would cost at that sheet
size. Free, offline, and outside the plan; the sources must be downloaded. A
held item is refused, since it is placed rather than inpainted. A layer with
an `anchor` shows the anchor's guide frames first, dressed and masked shut.

Once the layer is made, `--gif` also draws it over every frame it dresses,
the way `pack --flatten` does (the layer's `trim` applied), into `dressed/`:
an animated GIF per loop at the loop's own rate, a strip per set of
rotations. It prints how many base pixels the trim hid. A fringe of bare base
beside the clothes, or a seam where two layers meet, is easier to judge
moving than on a still sheet.

```bash
pixelkiln layer preview hero.shirt          # before gen: the mask and inputs
pixelkiln layer preview hero.shirt --gif    # after: the layer over its loops, moving
```

See [Previewing before paying](./PAPERDOLL.md#previewing-before-paying) and
[Composing layers in a game](./PAPERDOLL.md#composing-layers-in-a-game).

## Utility commands

### `help`

Print the built-in command and option summary. `--help` and `-h` are aliases.

### `--version`

Print the package version. `-v` is an alias.

## Options

| Option | Applies to | Meaning |
|---|---|---|
| `--manifest <path>` | manifest commands | Manifest path; defaults to `pixelkiln.manifest.json`. |
| `--frames <n>` | `estimate-skeleton`/normal-map | Frames to scaffold after the estimated pose, 3–15 (1–15 with `--custom`); default 4. For normal-map, the equal frames in the `--from` strip, 1–32; default 1. |
| `--custom` | `estimate-skeleton` | Build a custom rig with PixelLab's `/estimate-custom-skeleton`: joints for props, capes, hats and tails as well as the body. 1 generation. |
| `--action <text>` | `estimate-skeleton --custom` | What the sprite will be animated doing, e.g. `"swinging the staff"`, so the parts that move get joints. |
| `--view <camera>` | `estimate-skeleton --custom` | The camera the sprite is drawn at: `side`, `low top-down` or `high top-down`. |
| `--convention <c>` | normal-map | `opengl` (green up, the default) or `directx` (green down, for Unreal). |
| `--mode <mode>` | normal-map/asset import/model adopt/model normal-map | normal-map and model normal-map: `lite` (the default, 0.1 generation) or `pro` (0.5). asset import `--kind tileset`: `topdown` (the default) or `sidescroller`. model adopt: `textures` (the default) or `whole`. |
| `--image <n\|material>` | model export/import/normal-map | The texture: an image index, a material name for its base colour texture, or `<material>:normal` for its normal map. For `model normal-map`, a material name means its normal map, and several can be given comma-separated. |
| `--strength <n>` | normal-map | How far every pixel tilts away from the viewer, 0–2. |
| `--outline-rounding <n>` | normal-map | How much the outline rounds off, 0–3. |
| `--part-shapes <n>` | normal-map | How much the sprite's 3D parts add, 0–2. |
| `--surface-detail <n>` | normal-map/model normal-map | The art's light and dark as bumps, 0–2. |
| `--views <list>` | model normal-map | Directions to draw the model from with `--source views`, comma-separated: `south`, `south-east`, `east`, `north-east`, `north`, `north-west`, `west`, `south-west`, or degrees. Default `south,east,north,west`. |
| `--sprites <folder\|pairs>` | model normal-map | With `--source sprites`: a folder of `<direction>.png`, or `south=a.png,east=b.png`. Default `<model>.sprites/` beside the model. |
| `--pose <animation>[@s]` | model normal-map | Pose the model at that moment of one of its animations before drawing or fitting. |
| `--blend <n>` | model normal-map | How much of PixelLab's detail goes on, 0–2; default 1. |
| `--replace` | model normal-map | Write PixelLab's detail alone instead of blending it onto the normal map's baked relief. |
| `--detail-softness <n>` | normal-map/model normal-map | How far that detail is blurred, 0.6–3 px. |
| `--lock <path>` | manifest commands | Lock path; defaults beside the manifest. |
| `--style a,b` | most workflows | Restrict styles; repeatable. |
| `--only id1,id2` | most workflows | Restrict asset ids; repeatable. An `animation.directions` shorthand id selects every loop and mirror it expands into. |
| `--budget <n\|provider=n>` | submit/gen/gallery/model normal-map | Refuse work above this cost. Repeat `provider=n` for every provider in a mixed run; do not mix keyed and unkeyed forms. For `gallery`, the session ceiling that enables generation from the page, and (from `pixellab=<n>` or the plain amount) the ceiling on a session's normal map detail for models. |
| `--force` | gen/fetch/derived commands/recipe install/quality snapshot | Regenerate current work, replace a changed or untracked fetch destination, rebuild current quality-profile output, take ownership of modified/unowned derived output, replace changed recipe files, or replace a changed quality baseline. A refinement rebuild resets approval. |
| `--dry-run` | supported mutating commands, adopt, adopt --local, quality snapshot --only | Inspect without spending or mutating provider state. |
| `--json` | plan/doctor/audit/cache/status/gallery/salvage/refine/recipe/quality/unzoom/pixelate/normal-map/vfx/font | Machine-readable stdout where supported. For `gallery`, prints the snapshot instead of serving it. |
| `--check` | plan/audit/cache | Exit nonzero when selected state is unsafe. |
| `--strict` | plan/hash/doctor | Fail on any invalid manifest entry instead of listing it and continuing. |
| `--yes`, `-y` | confirmed operations | Skip an interactive confirmation. For `refine approve`, it records an already-completed human review; it does not replace one. |
| `--no-open` | pick/salvage/gallery/edit | Do not automatically open the browser (`open`, `xdg-open`, or `start`, by platform), or the editor for `edit`. |
| `--edit` | gallery | Let the page change asset prompts, sizes, category, and tags, and add assets. Rewrites the manifest only; never contacts a provider or spends. Every path an edit names (category, source, reference, concept, outfit reference, mask, keypoints file, a new style's `outDir`) must be relative with no `..`, and an edit that would make an asset write outside the project, or outside an output folder the manifest already declares, is refused. Also offers the in-browser editor, for sprites and for a 3D model's textures, and **Open in Blender**; those write under `edits/`. |
| `--no-editor` | gallery | With `--edit`, do not offer, install, or serve the in-browser editor. |
| `--tag` | fetch/adopt | Also push tags after the command's primary work. |
| `--refresh` | fetch | Re-download downloaded outputs and replace files whose object changed upstream; never generates, never overwrites a local edit without `--force`. |
| `--claims <paths>` | salvage/purge | Other project lockfiles; repeatable and comma-separated. |
| `--workspace <path>` | workspace/salvage/purge/gallery | Workspace catalog path; defaults to `pixelkiln.workspace.json` for `workspace`. On salvage and purge, derives the claim set instead of repeated `--claims`; on gallery, shows every registered project. |
| `--provider <id>` | balance/adopt/salvage/purge/workspace add | Select the account provider for a mixed manifest, or set the workspace catalog's default provider hint. |
| `--account <label>` | workspace add | Free-form account label, e.g. distinguishing sandboxes. |
| `--all` | salvage dry run | List every unclaimed object rather than the first 30. |
| `--from <path>` | init/refine/quality check/unzoom/pixelate/normal-map | Existing source tree for init; source PNG or quality record for one-file refine mode; baseline for quality check; the upscaled image for unzoom; the photo or render for pixelate; the sprite or strip for normal-map. Omit it to use manifest `style.quality`. |
| `--exclude <names>` | init | Directory/name fragments to exclude; repeatable. |
| `--generator <name>` | init | Generator assigned to the scaffolded style. |
| `--name <name>` | init/font/vfx | Project name for the scaffolded manifest, the generated font's family name, or the effect's name in My effects. |
| `--write-prompts` | adopt | Recover provider prompts into the manifest. |
| `--local` | adopt | Record local files as `imported` lock entries offline, with no provider key. |
| `--source <name>` | adopt --local/model normal-map | adopt --local: where the art came from (`mcp`, `hand`, a tool name); default `external`. model normal-map: `views` (the default), `texture`, or `sprites`. |
| `--object-id <id>` | adopt --local | The provider object id of the single asset being imported. |
| `--tool <name>` | adopt --local | The tool call that made the art, recorded under `origin`. |
| `--prompt <text>` | adopt --local | The prompt the art was rolled with; becomes the entry's prompt. |
| `--seed <n>` | adopt --local, vfx | adopt: the seed it was rolled with. vfx `--lib pixelfx`: the effect's random seed. |
| `--cost <n>` | adopt --local | Credits spent making it, in the asset's cost unit; counts toward recorded spend. |
| `--step <text>` | adopt --local | One post-generation step, in order; repeatable, free text, recorded and never run. |
| `--raw <png>` | adopt --local | The unprocessed original, for one asset; its hash is recorded and its bytes cached. |
| `--port <n>` | pick/salvage/gallery | Local review or gallery server port; otherwise chooses a free port. |
| `--out <path>` | pack/export/refine/recipe install/quality snapshot/unzoom/pixelate/normal-map/vfx/font | Output base override, final native PNG for path-mode refine, exact recipe destination, quality baseline path, the unzoomed, pixelated, or normal-map PNG, the effect's `<base>.png`/`.gif`/`.json`/`.vfx.json`, or the font's `<base>.ttf`/`<base>.png`. Export requires one selected tileset. |
| `--inputs <path>` | pack/quality snapshot | JSON input array; requires `--out`. Quality cases use `{ id, path, record?, tolerances? }`. |
| `--columns <n>` | pack/export | Grid columns, 1–1024; default is near-square. |
| `--merge-connected` | export | Write each group of connected terrain sets (`connect` in the manifest) as one tileset with every terrain, instead of one tileset per set. Naming any set in the group exports the group. See [connected sets](./TILES.md#connected-sets). |
| `--format <name>` | export, pack, mount | `export`: `generic` (default), `tiled`, `godot` (TileSet), or `ldtk` (project with auto-rules). `pack` and `mount`: `generic` (default), `aseprite` (sheet JSON), or `godot` (SpriteFrames). |
| `--output-role <role>` | pack | Include named structural roles; repeatable. |
| `--primary-only` | pack | Include only unambiguous primary/single outputs. |
| `--flatten` | pack | Draw paperdoll layers onto the frames they go over, trim applied, and leave their own frames off the sheet; `--only` picks the layers and their order. |
| `--gif` | layer preview | Also draw the made layer over its frames: a GIF per loop, a strip per set of rotations, in `dressed/`. |
| `--max-distance <n>` | audit | Absolute palette-distance ceiling. |
| `--min-transparency <0..1>` | audit/refine | Minimum transparent canvas share. |
| `--max-colors <n>` | audit | Maximum distinct opaque colors. |
| `--sigma <n>` | audit | Relative outlier cutoff; defaults to 1.5. |
| `--prune` | cache | Remove invalid and unreferenced cache data. |
| `--palette <hexes>` | refine, vfx | refine: final `#rrggbb` colors; repeatable and comma-separated. Requires 2–256 unique colors. vfx `--lib pixelfx`: the effect's color ramp, dark to bright, two or more hex colors. |
| `--fixer-python <path>` | refine | One-run Python override containing Pixel Art Fixer. Manifest mode otherwise uses `quality.fixerPython`, then `PIXELKILN_PIXEL_FIXER_PYTHON`, then `python3`. |
| `--fixer-revision <sha>` | refine | Revision recorded in the quality companion. Defaults to PixelKiln's tested pin. |
| `--min-grid-confidence <level>` | refine | Minimum accepted detector confidence: `high` (default), `medium`, or `low`. |
| `--reviewer <name>` | refine approve | Human reviewer stored in the quality companion. |
| `--note <text>` | refine approve | Optional review note stored in the quality companion. |
| `--model-root <path>` | recipe verify | ComfyUI `models` directory. Enables streamed hash checks for every external model declared by the recipe. |
| `--quantize <n>` | unzoom | `0` auto-detects a palette (default), `-1` keeps every color, `2`-`256` quantizes to exactly that many. |
| `--description <text>` | font/pixelate/vfx, `estimate-skeleton --custom` | The font's style, e.g. `"warm orange arcade font"`, an optional style steer for pixelate, the effect for PixelLab's paid VFX artist (with `--effect`, what to change), or what a sprite is for a custom rig. |
| `--artist <a>` | vfx | With `--description`: `lite` (default) or `pro`. |
| `--weight <w>` | font | `Bold` or `Regular` (default). |
| `--glyph-px <n>` | font | Native glyph size: `8`, `16` (default), `32`, or `64`. |
| `--preset <name>` | vfx | Start from one of PixelLab's whole-effect presets; `pixelkiln vfx presets` lists them. |
| `--recipe <file>` | vfx | Render a recipe: a bare recipe JSON or a `.vfx.json` record from an earlier run, PixelLab's or pixelfx's. |
| `--effect <id>` | vfx | Start from an effect saved in your PixelLab My effects, and export over it. With `--lib pixelfx`: the effect to render, `<category>/<name>`. With `--lib codex`: its id, such as `fireball`. `pixelkiln vfx effects` lists them. |
| `--part <name>` | vfx | Add a part; repeatable, applied in order. `pixelkiln vfx parts` lists them. |
| `--sprite <ref>` | vfx | Build the effect around a sprite: a local PNG/JPEG, a URL, or `character:<id>:<direction>`. |
| `--fps <n>` | vfx | Frame rate, 1–60. |
| `--lib <name>` | vfx | Where the effect comes from: `pixellab` (default), or `pixelfx` or `codex` (pixel-vfx-codex), local effects libraries you install yourself. |
| `--margin <px>` | vfx | With `--lib pixelfx`: transparent pixels added on every side of the effect's canvas, 0–256. With `--lib codex`: added around the cropped effect, 0–64. |
| `--camera <view>` | vfx | With `--lib codex`: `2d` (default), `25d` or `3d`. |
| `--hue <degrees>` | vfx | With `--lib codex`: turn the effect's colors around the color wheel, -360 to 360. |
| `--param <name=value>` | vfx | With `--lib codex`: an effect's own parameter; repeatable and comma-separated. |
| `--tune <name=value>` | vfx | With `--lib codex`: a shared knob (`size`, `gain`, `density`, `dither`, `outline`, `hitstop`, `shake`, `flash`, `snap`); repeatable. |
| `--sprite-frames <n>` | vfx | With `--description`: `--sprite` is a horizontal PNG strip of `n` equal frames (2 to 32). |
| `--sprite-fps <n>` | vfx | With `--description`: how fast an animated `--sprite` plays, 1 to 60. PixelLab's default is a GIF's own timing, else 12. |
| `--kind <kind>` | asset/normal-map/model normal-map | asset: `object` (the default) or `character`; `asset import` also takes `tileset` and `tiles`. normal-map and model normal-map: what the picture is, `character`, `object`, `topdown`, `side`, `iso`, or `ui`. |
| `--size <WxH>` | asset canvas/import/model normal-map | asset canvas: the new canvas, in multiples of 4. asset import `--kind tileset` or `tiles`: the tile size in pixels, e.g. `--size 32`. model normal-map: the side of each drawn view, 8–512 px (default 512). |
| `--text <line>` | talk gif/plan | The line of dialogue to lip-sync, up to 500 characters. |
| `--mood <mood>` | talk | `neutral` (the default), `happy`, `angry`, `sad` or `surprised`. For gif and plan it picks among a character's stored expressions. |
| `--visemes <n>` | talk visemes/plan | How many mouth positions: 3, 5, 7 (the default) or 12. |
| `--engine <engine>` | talk visemes | `v3` (the default) or `pixminimax`. |
| `--frame-ms <n>` | talk gif/plan | Milliseconds per mouth position (default 90). |
| `--hold-ms <n>` | talk gif/plan | Pause on the closed mouth at the end (default 600). |
| `--target <target>` | asset save | Where the pixels go: `character:<id>:<direction>`, `object:<id>[:<direction>]`, either with `:<animation group id>`, `gallery:<id>`, `gallery:new`, or `tileset:<id>`. |
| `--tile-type <type>` | asset import | With `--kind tiles`: `square_topdown`, `isometric`, `oblique`, `hex`, `hex_pointy` or `octagon`. |
| `--lower <text>` | asset import | With `--kind tileset`: the lower terrain (a sidescroller's platform). |
| `--upper <text>` | asset import | With `--kind tileset`: the upper terrain. Top-down only. |
| `--transition <text>` | asset import | With `--kind tileset`: the strip between the terrains, if the sheet has one. |
| `--animation <id>` | asset mirror/export | An animation group id. |
| `--direction <dir>` | asset mirror/expand/export, `estimate-skeleton --custom` | The direction to flip, the way an object faces before expansion, a GIF's direction, or the way a sprite faces for a custom rig (default `south`). |
| `--keep` | asset expand | Keep the reviewed directions; the object becomes 8-direction. |
| `--discard` | asset expand | Discard the pending directions; the object is unchanged. |
| `--pro` | pixelate | Use Image to Pixel Art Pro (20 generations). |
| `--id <id>` | ui/asset | The PixelLab asset to work on: a UI template, element or state, or an object or character. |
| `--state <name=description>` | ui states | One state to draw; repeatable. |
| `--element <ids>` | ui states | Only these elements of a template; repeatable and comma-separated. |
| `--insets <n\|l,r,t,b>` | ui nine-slice | 9-slice border insets in pixels. |
| `--clear` | ui nine-slice | Remove the 9-slice insets. |
| `--box <label:x,y,w,h>` | ui split | A custom crop box in template pixels; repeatable. |
| `--seconds <n>` | music/sfx | music: length to aim for, 10–360. sfx: clip length, 0.5–30 (default 2). |
| `--bpm <n>` | music | Tempo, 60–180. |
| `--loop` | music | Also make seamless loops of take 1 (instrumental only; 4 more generations). |
| `--loop-of <id>` | music | Loop this finished song instead of making a new one. |
| `--restyle <id>` | music | Make this song again in the new style. |
| `--improve` | music | Expand a short idea into a full style first (about 0.05 generations). |
| `--lyrics <file>` | music | A text file of lyrics to sing; makes it a song with vocals. |
| `--auto-lyrics` | music | Have the lyrics written for the song. |
| `--about <text>` | music | What an `--auto-lyrics` song is about; the topic for `music lyrics`. |
| `--voice <text>` | music | The singing voice, e.g. "warm female voice". |
| `--style-weight <n>` | music | How closely to follow the style, 0–1. |
| `--game-pack` | vfx | Also download the game-pack ZIP (one clip per piece plus a manifest). |
| `--generation <n\|hash>` | restore | Bring a replaced generation back: `1` is the most recently replaced, or a prefix of one of its output hashes. One asset at a time. |

## Exit and output contract

A command that stops on an error prints `error: <message>` to stderr and
exits with a code that says what kind of error it was, so a script can branch
without matching message text.

| Exit code | Kind | Example |
|---|---|---|
| 1 | anything else | a file the OS would not let PixelKiln write |
| 2 | usage | an unknown flag, a `--style` that the manifest does not define |
| 3 | project | no manifest at the path, an invalid manifest, a malformed lockfile or workspace catalog |
| 4 | provider | the provider rejected a request or answered with something unusable |
| 5 | refused overwrite | a file on disk differs from its record; nothing was replaced (`--force` overrides) |
| 6 | budget | the run would spend past `--budget`, or the balance cannot cover it |
| 7 | capability | the recorded provider does not offer the operation (for example `purge` on a backend with no delete) |

Commands that finish with some items failed, such as `fetch` with one
download refused, exit 1 after printing their totals.

- Parse, schema, ownership, provider, and filesystem errors exit nonzero.
- `submit`, `poll`, `fetch`, and `gen` exit nonzero on partial failure or
  timeout; automation cannot mistake an incomplete batch for success.
- Human progress goes to stderr when `salvage --dry-run --json` reserves stdout
  for JSON.
- `plan --check`, `audit --check`, and `cache --check` are intended as CI gates.
  Manifest quality profiles also make `plan --check` require current approval.
- `refine check` is fail-closed in both modes. Pending review, the wrong raw
  source, or recorded-byte and metadata drift exit nonzero.
- `recipe verify` exits nonzero for changed metadata/workflows and, when
  `--model-root` is supplied, missing or mismatched models.
- `quality check` is fail-closed for missing or unreadable images, measurements
  outside tolerance, exact-hash violations, and changed or invalid linked
  refinement records.
- Commands that can spend or delete expose their scope before doing so; budget
  and confirmation are separate protections.
