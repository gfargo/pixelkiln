/** The help text. docs/CLI.md is the long form; scripts/check-docs.mjs keeps the two in step. */


export const HELP = `pixelkiln: manifest-driven pixel art generation

  pixelkiln <command> [options]

Commands
  init      Scaffold a manifest from an existing tree of PNGs.
  plan      Diff manifest against lockfile and disk. Costs nothing. Start here.
  doctor    Validate project state, recovery paths, and provider connectivity.
  gen       Full run: submit → poll → pick → fetch. The everyday command.
  submit    Queue generation jobs only.
  poll      Advance in-flight jobs to their settled state.
  pick      Open the contact sheet to choose among candidates.
  fetch     Download selected objects to their manifest paths.
  restore   Re-download missing generated files without generating new art;
            --generation <n|hash> brings a previous generation back instead.
  history   List the generations each asset has replaced and can restore.
  adopt     Match existing account objects to files already in the repo.
            --local records them offline (no key): --source, --note, --object-id, --tool,
            --prompt, --seed, --cost, --step (repeatable), --raw, --dry-run.
  hash      Print each asset's spec hash, file hash and would-be lock entry (offline).
  accept    Keep existing art after a style reword. Re-baseline, do not regenerate.
  salvage   Triage account objects no lockfile claims. Recovers usable art.
            One session per matching style unless --style forces a single one.
  audit     Measure how consistently a style's assets hold together. Offline.
  refine    Build/check manifest quality profiles, or refine one --from PNG.
            Native grid, fixed palette, audit, and human approval. Offline.
  recipe    List, inspect, install, or verify versioned workflow packs. Offline.
  quality   Snapshot or check measurable image regressions. Offline.
  cache     Inspect local recovery/object-hash caches; optionally verify or prune.
  pack      Composite sprites into a PNG/atlas/provenance bundle. Offline.
  mount     Write a style's sprites into their declared cells of an existing
            sheet, leaving every other pixel untouched. Offline.
  export    Build a tile atlas, engine metadata, and offline provenance record.
  parallax  A manifest's parallax sets. parallax preview [set] writes a page
            that scrolls the set and a strip of frames; parallax export [set]
            writes a Tiled map, a Godot scene and an LDtk project (or one,
            with --format) with the layer pictures. Offline.
  purge     Delete objects previously tagged discard. Irreversible; asks first.
  prune     Drop lock entries the manifest no longer declares. Offline; asks
            first. Local art is untouched.
  tag       Push manifest tags to the objects upstream (free).
  balance   Show the provider's remaining balance.
  estimate-skeleton <image> [--out <file>] [--frames <n>] [--force]
                      [--custom --description <text> --action <text> --direction <dir> --view <camera>]
            PixelLab only: derive an 18-joint skeleton from a square 16-256px
            image, direct and un-budgeted (like balance, not a generation).
            Prints, or writes with --out, a ready keypoints file for an
            animate-skeleton revision: the estimated pose plus --frames copies
            (default 4) to edit. --out refuses to replace a file without --force.
  anchors <asset> [--style <id>] [--force] [--dry-run]
            PixelLab only: write the anchors file of a held item (a layer with
            attach), one skeleton estimate per frame of its sources, direct
            and un-budgeted at 0.1 generation a frame. Frames whose anchor is
            current are skipped; --force estimates them all again, --dry-run
            counts them and calls nothing.
  redraw <layer> --frame <name> [--frame <name>...] [--style <id>] [--seed <n>] [--dry-run]
            PixelLab only: draw named frames of a paperdoll layer again, one
            small inpaint with the other frames of the same loop shown dressed
            beside them. Direct and un-budgeted, 10 to 25 generations by sheet
            size. The new frames replace the old in the lockfile. Without
            --frame it lists the names; --dry-run prices the call.
  layer preview <layer> [--style <id>] [--gif]
            Free and offline: build a paperdoll layer's sheet, keyed sheet and
            mask as gen would send them, write them (and each frame's own) to
            .pixelkiln/layers/<style>/<layer>/preview/, and print each frame's
            neck row and the inpaint's price. Nothing is submitted. Once the
            layer is made, --gif also draws it over the frames it dresses,
            trim applied, into dressed/: a GIF per loop, a strip per still set.
  skeleton-preview <keypoints.json | asset> [--from <image>] [--out <file>]
            Draw every pose of a keypoints file over its source image as one
            PNG, locally and free. Given an animate-skeleton asset id, reads
            its keypointsFile and source from the manifest.
  status    Summarise the lockfile.
  edit      Hand-edit an asset in your own editor: copies the generated PNG to
            <outDir>/edits/, declares it as the asset's source, and opens it.
            edit detach places the generated art again (the file is kept).
  gallery   Open a local read-only gallery of every generation and its
            provenance: prompt, provider, cost, outputs, lineage, quality.
            --workspace <catalog> shows every registered project at once;
            --edit lets the page change prompts, sizes, tags, and add assets,
            and offers the in-browser pixel editor (--no-editor hides it);
            --budget enables Generate, Regenerate, and review under that ceiling.
  model     3D models (.glb under a style's outDir): list, export a texture
            with its region guide to paint anywhere, import it into an edited
            copy under edits/, open the model in Blender, adopt its export,
            or add PixelLab normal map detail (normal-map; priced, 0.1 a call).
            model resolve [model] prints the file a game should load: the
            edited copy when it is current, else the model as built.
  tools     status/install editor: the in-browser editor (Pixelorama) is a
            46 MB web build fetched once per release into a user cache and
            verified against pinned hashes. Offline once installed.
  workspace Register sibling projects and derive account-wide claims/status.
            add/remove/list/status/claims. Offline.
  unzoom    PixelLab: shrink an upscaled image (--from) back to its native
            pixel grid before using it as a style or reference image.
  pixelate  PixelLab: convert a photo, painting, or render (--from) into
            pixel art with Image to Pixel Art Pro Flash; PixelLab picks the
            output size. Optional --description steers the style. 6
            generations; asks first.
  normal-map PixelLab: make the normal map of a PNG sprite (--from), or of a
            horizontal strip of --frames equal frames, so an engine can light
            it. --convention opengl (default) or directx. 0.1 generation on
            lite (default), 0.5 with --mode pro; shape it with --strength,
            --outline-rounding, --part-shapes, --surface-detail and
            --detail-softness. Asks first.
  vfx       PixelLab: build an animated pixel-art effect with the VFX
            workbench (free) from a --preset, a --recipe file, a saved
            --effect, and/or --part; writes <out>.png/.gif/.json and a
            .vfx.json recipe record. vfx presets / vfx parts list options.
            With --description, PixelLab's paid VFX artist builds it from
            words instead (lite 1-5, pro 6-28 generations); asks first.
            With --lib pixelfx, renders an --effect <category>/<name> from
            the pixelfx library on this machine instead (free, nothing
            sent; install it with: npm i github:patch-gg/pixelfx); vfx
            effects lists them.
            With --lib codex, renders an --effect <id> from pixel-vfx-codex
            the same way (npm i github:888wing/pixel-vfx-codex), through a
            --camera 2d, 25d or 3d; vfx effects --lib codex lists them.
  font    PixelLab: generate a pixel font (--description, --out); writes a
            .ttf and a glyph atlas PNG. 15 generations; asks first.
  music   PixelLab: a song from a style (--description, --out); writes two
            takes as MP3 and a .music.json record. 10 generations; --loop adds
            seamless loops (4 more); --loop-of loops an existing song.
            music style / music lyrics draft a style or lyrics. Asks first.
  ui      PixelLab: work on a generated UI panel by --id. ui show lists its
            elements and states; ui split cuts a template into elements (free);
            ui states draws hover/pressed/... for them (10-25 generations; asks
            first); ui nine-slice sets stretch insets (free); ui pull downloads
            every image with a ui.json record.
  asset   PixelLab: upkeep for an object or character by --id. asset import
            stores your own PNG as an object (--kind tileset: a Wang sheet as
            a tileset; --kind tiles: tile PNGs as a tile group); asset save
            writes edited pixels back over a stored asset (--target) and
            keeps what it replaced; asset expand draws a 1-direction
            object's other 7 (10-25 generations; asks first), asset review
            downloads them, then --keep or --discard; asset canvas resizes
            the canvas; asset mirror flips a loop's direction; asset export
            writes a zip, spritesheet, .aseprite or gif. All but expand free.
  talk    PixelLab: a talking portrait. talk visemes draws a portrait's mouth
            positions once (--from <png> or --id <character>; 3-24
            generations; asks first) and writes a strip and a .talk.json
            record; talk gif lip-syncs --text to a GIF and talk plan prints
            the frame plan for a game engine, both free.
  sfx     PixelLab: a sound effect (--description, --seconds, --out); writes
            a WAV and a .sfx.json record. From 1 generation, by length.

Options
  --columns <n>       pack/export: sprites or tiles per row (default: near-square)
  --port <n>          Local review/gallery server port (default: choose a free port)
  --inputs <path>     pack/quality snapshot: JSON input list; needs --out
  --format <format>   export: generic (default), tiled, godot (TileSet), or ldtk
                      pack/mount: generic (default), aseprite, or godot (SpriteFrames)
                      parallax export: tiled, godot, or ldtk (default: all three)
  --output-role <r>   pack: include only this output role (repeatable)
  --primary-only      pack: include only unambiguous primary/single outputs
  --flatten           pack: draw the layers onto the frames they go over, trim
                      applied, and leave their own frames off; --only picks layers
  --gif               layer preview: also draw the made layer over its frames, a GIF per loop
  --max-distance <n>  audit: maximum palette distance
  --min-transparency <0..1>  audit: minimum transparent canvas share
  --max-colors <n>    audit: maximum distinct opaque colors
  --sigma <n>         audit: relative outlier cutoff (default: 1.5)
  --palette <hexes>   refine: final comma-separated #rrggbb colors (repeatable)
  --fixer-python <path>  refine: override Python with Pixel Art Fixer installed
  --fixer-revision <sha>  refine: Pixel Art Fixer revision to record
  --min-grid-confidence <level>  refine: high (default), medium, or low
  --reviewer <name>   refine approve: human reviewer recorded in provenance
  --note <text>       refine approve: optional review note
  --model-root <dir>  recipe verify: also hash required local model files
  --generation <n|hash>  restore: the previous generation to bring back (1 = newest)
  --quantize <n>      unzoom: 0 auto palette (default), -1 keep all colors, 2-256 exact
  --description <text>  font: the style to draw, e.g. "warm orange arcade font";
                      pixelate: an optional style steer, e.g. "light dithering";
                      vfx: the effect for the paid VFX artist (or, with --effect,
                      what to change)
  --artist <a>        vfx --description: lite (default) or pro
  --weight <w>        font: Bold or Regular (default)
  --id <id>           ui/asset: the PixelLab asset to work on
  --kind <kind>       asset: object (default) or character; asset import also
                      takes tileset and tiles; normal-map: what the
                      picture is (character, object, topdown, side, iso, ui)
  --mode <mode>       normal-map: lite (default, 0.1 generation) or pro (0.5);
                      asset import --kind tileset: topdown (default) or sidescroller
  --strength <n>      normal-map: how far pixels tilt from the viewer, 0-2
  --outline-rounding <n>  normal-map: how much the outline rounds off, 0-3
  --part-shapes <n>   normal-map: how much the sprite's 3D parts add, 0-2
  --surface-detail <n>  normal-map: the art's light and dark as bumps, 0-2
  --detail-softness <n>  normal-map: blur of that detail in px, 0.6-3
  --size <WxH>        asset canvas: the new canvas, in multiples of 4;
                      asset import --kind tileset/tiles: the tile size, e.g. 32
  --text <line>       talk gif/plan: the line of dialogue, up to 500 characters
  --mood <mood>       talk: neutral (default), happy, angry, sad or surprised
  --visemes <n>       talk visemes/plan: mouth positions, 3, 5, 7 (default) or 12
  --engine <e>        talk visemes: v3 (default) or pixminimax
  --frame-ms <n>      talk gif/plan: milliseconds per mouth position (default 90)
  --hold-ms <n>       talk gif/plan: pause on the closed mouth at the end (default 600)
  --target <target>   asset save: character:<id>:<dir>, object:<id>[:<dir>],
                      gallery:<id>, gallery:new, or tileset:<id>
  --tile-type <type>  asset import --kind tiles: square_topdown, isometric,
                      oblique, hex, hex_pointy or octagon
  --lower, --upper, --transition <text>
                      asset import --kind tileset: the terrains' descriptions
  --animation <id>    asset mirror/export: an animation group id
  --direction <dir>   asset mirror: the direction to flip; asset expand: the
                      way the object faces now; asset export gif: the direction
  --keep, --discard   asset expand: keep or discard the reviewed directions
  --pro               pixelate: the Pro converter (20 generations)
  --state <n=desc>    ui states: one state as "name=description" (repeatable)
  --element <ids>     ui states: only these elements of a template
  --insets <n|l,r,t,b>  ui nine-slice: border insets in pixels
  --clear             ui nine-slice: remove the insets
  --box <l:x,y,w,h>   ui split: a custom crop box in template pixels (repeatable)
  --seconds <n>       music: length to aim for, 10-360; sfx: clip length, 0.5-30 (default 2)
  --bpm <n>           music: tempo, 60-180
  --loop              music: also make seamless loops of take 1 (instrumental only)
  --loop-of <id>      music: loop this finished song instead of making one
  --restyle <id>      music: make this song again in the new style
  --improve           music: expand a short idea into a full style first
  --lyrics <file>     music: lyrics to sing (makes it a song with vocals)
  --auto-lyrics       music: have the lyrics written for the song
  --about <text>      music: what an --auto-lyrics song is about; music lyrics: the topic
  --voice <text>      music: the singing voice, e.g. "warm female voice"
  --style-weight <n>  music: how closely to follow the style, 0-1
  --frames <n>        estimate-skeleton: poses to scaffold, 3-15;
                      normal-map: equal frames in the --from strip, 1-32
                      parallax preview: frames in the strip, 3-15 (default 3)
  --convention <c>    normal-map: opengl (green up, default) or directx (green down)
  --preset <name>     vfx: start from a whole-effect preset (vfx presets lists them)
  --recipe <file>     vfx: render a recipe or an earlier run's .vfx.json record
  --effect <id>       vfx: start from a saved My effects id and export over it;
                      with --lib pixelfx or codex, the effect to render (fire/torch, fireball)
  --part <name>       vfx: add a part (repeatable; vfx parts lists them)
  --sprite <ref>      vfx: build around a sprite: a file, a URL, or character:<id>:<dir>
  --fps <n>           vfx: frames per second, 1-60
  --lib <name>        vfx: pixellab (default), or pixelfx or codex, local effects libraries
  --margin <px>       vfx --lib pixelfx or codex: transparent pixels around the effect
  --camera <view>     vfx --lib codex: 2d (default), 25d or 3d
  --hue <degrees>     vfx --lib codex: turn the effect's colors, -360 to 360
  --param <name=n>    vfx --lib codex: an effect's own parameter (repeatable)
  --tune <name=n>     vfx --lib codex: a shared knob such as size or density
  --sprite-frames <n> vfx --description: --sprite is a strip of n equal frames (2-32)
  --sprite-fps <n>    vfx --description: how fast the sprite animation plays (default 12)
  --game-pack         vfx: also download the game-pack ZIP
  --glyph-px <n>      font: native glyph size, 8, 16 (default), 32, or 64
  --prune             cache: remove invalid/unreferenced local cache data
  --merge-connected   export: write connected terrain sets as one tileset with every terrain
  --manifest <path>   Default: pixelkiln.manifest.json
  --lock <path>       Default: pixelkiln.lock.json beside the manifest
  --style a,b         Restrict to these styles
  --only id1,id2      Restrict to these asset ids
  --budget <n|provider=n>  Refuse to exceed one provider ceiling; repeat keyed budgets
                           for a mixed-provider run. For gallery: the session ceiling
                           that enables generation from the page
  --provider <id>     Choose the account for balance/adopt/salvage/purge in a mixed manifest
  --force             Regenerate, replace a fetch destination, or rebuild managed output
  --dry-run           Never spend; doctor also skips provider connectivity
  --all               salvage --dry-run: list every unclaimed object, not just the first 30
  --json              Machine-readable output where supported, including quality checks
                      and the gallery snapshot (no server)
  --check             plan/audit/cache: exit nonzero when the selected state is unsafe
  --yes, -y           Skip the confirmation prompt; gen also accepts assets with a single
                      candidate or one frame set (2+ candidates still open the pick page)
  --accept-first      gen/pick: take every asset's first candidate, open no pick page
  --no-open           Do not auto-open the browser (pick, salvage, gallery) or editor (edit)
  --edit              gallery: allow manifest edits from the page (never spends)
  --no-editor         gallery: do not offer or serve the in-browser editor
  --estimate-limit <n> gallery: PixelLab skeleton estimates the page may make (default 10)
  --tag               Also push tags upstream after fetch
  --refresh           fetch: re-download and replace files whose object changed
                      upstream (e.g. edited in PixelLab's editor); no generation
  --claims a.json,b   Other projects' lockfiles (salvage/purge; required if account is shared)
  --workspace <path>  Workspace catalog (default: pixelkiln.workspace.json). Also
                       derives salvage's and purge's claim set instead of repeated --claims,
                       and switches gallery to every registered project.
  --from <path>       Source for init/path-mode refine, or baseline for quality check
  --write-prompts     adopt: recover prompts into the manifest
  --strict            plan/hash/doctor: fail on any invalid manifest entry instead of listing it and continuing

Examples
  pixelkiln plan
  pixelkiln gen --style premium --budget 400
  pixelkiln gen --only first_review --force
  pixelkiln gallery --style premium
  pixelkiln gallery --workspace pixelkiln.workspace.json
  pixelkiln gallery --edit --budget 80
  pixelkiln edit --style base --only anvil
  pixelkiln tools install editor
  PIXELKILN_EDITOR="open -a Aseprite" pixelkiln edit --only anvil --style base
  pixelkiln model export knight --image Helm
  pixelkiln model import knight --image Helm
  pixelkiln model normal-map knight --dry-run
  pixelkiln model normal-map knight --source sprites --sprites art/knight/rotations --dry-run
  pixelkiln adopt --tag
  pixelkiln pack --style premium
  pixelkiln pack --inputs sprites.json --out dist/sheet   # no manifest needed
  pixelkiln pack --style hero --format aseprite         # sheet JSON engines load
  pixelkiln mount --style ground
  pixelkiln export --style ground --only terrain --format tiled
  pixelkiln refine --style environment
  pixelkiln refine check --style environment
  pixelkiln refine --from source.png --out final.png --palette "#101820,#f2aa4c"
  pixelkiln refine approve --from final.pixelkiln.json --reviewer "Your Name"
  pixelkiln refine check --from final.pixelkiln.json
  pixelkiln recipe list
  pixelkiln recipe install comfyui/pixel-art-xl-environment
  pixelkiln recipe verify pixelkiln-recipes/comfyui/pixel-art-xl-environment/1.0.0 --model-root /path/to/ComfyUI/models
  pixelkiln quality snapshot --inputs quality-inputs.json --out pixelkiln.quality.json
  pixelkiln quality check --from pixelkiln.quality.json
  pixelkiln unzoom --from refs/knight-512.png --out refs/knight.png
  pixelkiln pixelate --from renders/lodge.png --out art/lodge.png
  pixelkiln normal-map --from art/hero-walk.png --frames 6 --out art/hero-walk-normal.png
  pixelkiln vfx --preset explosion --part scorch_mark --out fx/explosion --game-pack
  pixelkiln vfx --description "a blue lightning strike that leaves sparks" --out fx/zap
  pixelkiln font --description "warm orange arcade font" --weight Bold --out fonts/arcade
  pixelkiln music --description "calm chiptune town theme" --improve --seconds 60 --loop --out audio/town
  pixelkiln ui states --id <template id> --state "hover=brighter, a soft glow" --state "pressed=darker, 1 px lower"
  pixelkiln asset import --from art/knight.png --name knight
  pixelkiln asset expand --id <object id> --direction south
  pixelkiln sfx --description "a heavy sword slash hitting metal armor" --seconds 1 --out audio/slash
  pixelkiln workspace add ../other-game/pixelkiln.manifest.json
  pixelkiln workspace status --json
  pixelkiln salvage --workspace pixelkiln.workspace.json
`
