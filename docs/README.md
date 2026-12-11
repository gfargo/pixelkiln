# PixelKiln documentation

Start with the workflow guide, then open the reference for the command or
provider you are using. These Markdown files also render at
[pixelkiln.griffen.codes/docs](https://pixelkiln.griffen.codes/docs).

## Start here

| Guide | Use it for |
|---|---|
| [Getting started](./GETTING_STARTED.md) | Install from a checkout, create or adopt a project, run the everyday workflow, browse and edit in the gallery, touch art up by hand, and decide what belongs in Git. |
| [Set up PixelLab](./PIXELLAB.md) | Configure the production provider, choose a generator, and use its account workflows. |
| [Set up Retro Diffusion](./RETRO_DIFFUSION.md) | Configure the experimental provider, choose a style, and understand its live-tested boundary. |
| [Set up ComfyUI](./COMFYUI.md) | Bind local still, revision, and atomic frame-set workflows with an explicit quality boundary. |
| [Set up Scenario](./SCENARIO.md) | Configure hosted models, two-part credentials, CU ceilings, and durable downloads. |
| [CLI reference](./CLI.md) | Every command and flag, including `gallery` (with its 3D model preview and texture painting), `edit`, `model`, and `tools`; offline and provider requirements; JSON output; exit codes. |
| [Manifest reference](./MANIFEST.md) | Every shared style and asset field, palette enforcement, quality profiles, revisions, mounting, and schema validation. |
| [Mixed-provider projects](./MIXED_PROVIDERS.md) | Route styles to different providers, set separate budget ceilings, and resume safely from one lockfile. |
| [Agent workflows](./AGENTS.md) | Install the official skill and pair agent guidance with the deterministic CLI. |

## Workflows

| Guide | Use it for |
|---|---|
| [Characters](./CHARACTERS.md) | A base in 4 or 8 directions from a prompt or your own sprite, states, loops, mirrors, portraits, outfit transfer, the four PixelLab engines, and what each costs. |
| [Skeletons and rigging](./SKELETONS.md) | The 18-joint skeleton every pose tool shares: estimating and correcting one, animating from poses or from a character's stored skeleton, pinning items to a hand, OpenPose maps, and 3D rigs, with what each costs. |
| [Paperdoll layers](./PAPERDOLL.md) | One bare character and any number of outfits, hats and held items as transparent layers that match every frame: how it works, a base built for it, masks, cleaning loops, measured cost, and limits. |
| [Generators](./GENERATORS.md) | Choose between still, tile, character, hosted animation, and ComfyUI frame-set workflows. |
| [Environment provider benchmark](./PROVIDER_BENCHMARK.md) | Compare PixelLab, Retro Diffusion, and ComfyUI on buildings, backgrounds, cleanup, and native-grid recovery. |
| [3D characters from sprites](./CHARACTERS_3D.md) | An experimental pipeline from directional sprites to a rigged, animated 3D character with separate items: a pixel path and a painted path, the steps, and what each costs. Scripts, not a command. |
| [Research: 3D models from sprites](https://pixelkiln.griffen.codes/docs/research-3d) | Every attempt to turn eight directional sprites into a 3D model, with pictures. Research, not a feature. |
| [Parallax backgrounds](./PARALLAX.md) | Build a scrolling background in layers from one palette, sideways or climbing: silhouettes or whole layers from PixelLab, the prompts that work, finishing by script, then `pixelkiln parallax` to preview the set and export it to Tiled, Godot and LDtk. |
| [Research: parallax backgrounds](https://pixelkiln.griffen.codes/docs/research-parallax) | The evidence behind the parallax guide: every way tried to build a background in depth and to get its layers out of a generator, and the engine checks of the exports. |
| [Controlled asset revisions](./REVISIONS.md) | Image-to-image and inpaint edits, PixelLab palette cleanup, animation, skeleton posing, and interpolation from a parent asset; masks, approval gates, side-by-side review, and ComfyUI bindings. |
| [Derived artifacts](./ARTIFACTS.md) | Refine, pack, mount, and export; provenance, approval gates, ownership, and crash recovery. |
| [Recovery and account safety](./RECOVERY.md) | Restore, caches, adopt, salvage, cross-project claims, tagging, and confirmed purge. |
| [Quality gates](./QUALITY.md) | Manifest quality profiles, image baselines, human review, audit, cache, and CI usage. |
| [Versioned recipes](./RECIPES.md) | Install and verify pinned workflow packs, model hashes, manifest templates, and quality contracts. |

## Internals and extension

| Guide | Use it for |
|---|---|
| [Architecture](./ARCHITECTURE.md) | Manifest/lock state, provider boundary, output identity, hand edits, 3D models, the pinned editor build, concurrency, and durable writes. |
| [Library API](./LIBRARY.md) | Public TypeScript imports for planning, quality checks, providers, packing, exporting, and managed artifact writes. |
| [Tiles and engine exports](./TILES.md) | Structural tile roles, provider rule preservation, generic JSON, Tiled Wang sets, Godot terrain sets, LDtk projects, and exporting connected sets as one tileset. |
| [Measured PixelLab endpoints](./ENDPOINTS.md) | Live-account cost and payload research, endpoint recipes, limits, and unresolved API behavior. |
| [Provider comparison](../PROVIDERS.md) | Provider selection, costs, adapter capabilities, confidence, and next work. Start with the provider-specific setup guides above when you are ready to configure a project. |

## Project policies

- [Contributing](../CONTRIBUTING.md)
- [Security](../SECURITY.md)
- [Third-party notices](./THIRD_PARTY.md)

The Markdown in this directory is the canonical documentation and ships in the
npm package. The Next.js app in `website/` renders this source directly into
the public documentation routes rather than maintaining a second copy.
