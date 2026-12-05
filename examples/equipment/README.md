# Equipment example

The manifest behind the "Or let PixelLab take the outfit apart" panel on the
PixelKiln paperdoll page: one clothed character, a bare paperdoll base of it,
the eight items PixelLab took off it, a helmet and a pair of trousers drawn
from a sentence each, a walk
toward the viewer and one to the east with every item put on, and a west walk
that is the east one mirrored. See [Equipment](../../docs/CHARACTERS.md#equipment)
for how each part works.

```bash
export PIXELLAB_API_KEY=...

# Free. Prices every paid step at its ceiling; PixelLab quotes each one free
# before it is sent, and PixelKiln refuses a quote above its ceiling.
pixelkiln plan --manifest pixelkiln.manifest.json

# The character, the bare base, the items and the helmet, the walks, then the
# items on the walks, in waves. The ceilings add to well above what is billed.
pixelkiln gen --manifest pixelkiln.manifest.json --budget 240
```

What it cost when it was run in December 2026 (with two more walks than this
manifest asks for, 1 each): 2 for the character, 31 for the bare base and
its take-apart, nothing for the eight taken items, 6 for the helmet, 1 for each
walk, and 90 for dressing the two walks: 6 for each cloth item in each
direction, and nothing for the helmet, or for the ponytail toward the viewer.
The take-apart kept only the top of the trousers, so `breeches` draws a full
pair into the same slot: 6, and 6 more for each walk. 151 in all.

The helmet grows the character's canvas from 64 to 100px, so make it before
the walks (run `gen` once without the `walk` assets, or with `--only`), or the
walks come back at the old size.

To rebuild the panel's pictures from the `art` folder:

```bash
npx tsx website/scripts/equipment-atlases.ts examples/equipment/art
```
