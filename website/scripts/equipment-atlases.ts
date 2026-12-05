/**
 * Builds the equipment panel's pictures from a `pixelkiln gen` run of
 * examples/equipment: one atlas per layer for the builder, and a strip that
 * dresses the bare body one item at a time.
 *
 *   npx tsx website/scripts/equipment-atlases.ts <art dir>
 *
 * Every atlas is the same grid of 100px cells, the canvas PixelLab grew the
 * character to when the helmet was drawn: row 0 holds the eight rotations,
 * rows 1 to 3 the south, east and west walks (west is east, mirrored). The
 * clothed character and the bare body were drawn at 64px, before the canvas
 * grew, so they are centred, which is where PixelLab padded them.
 * Writes website/public/sprites/paperdoll/equipment/.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodePng, encodeRgbaPng } from "../../src/png";

const CELL = 100;
const COLUMNS = 8;
const DIRECTIONS = ["south", "south-east", "east", "north-east", "north", "north-west", "west", "south-west"];
const WALKS = ["south", "east", "west"] as const;
const WALK_FRAMES = 6;
/** Bottom to top, PixelLab's own order (`outfit.json`'s `slot_order_reference`). */
const ITEMS = ["trousers", "breeches", "boots", "gambeson", "belt", "cloak", "bracers", "pauldrons", "hair", "helm"];

const art = process.argv[2];
if (!art) throw new Error("usage: equipment-atlases.ts <art dir>");
const out = join(__dirname, "..", "public/sprites/paperdoll/equipment");
mkdirSync(out, { recursive: true });

type Picture = { width: number; height: number; pixels: Buffer };
const load = (name: string): Picture => {
  const png = decodePng(readFileSync(join(art, name)));
  return { width: png.width, height: png.height, pixels: Buffer.from(png.pixels) };
};

/** Draws `src` centred in the cell at (column, row) of `dst`, over what is there. */
function draw(dst: Picture, src: Picture, column: number, row: number) {
  const ox = column * CELL + ((CELL - src.width) >> 1);
  const oy = row * CELL + ((CELL - src.height) >> 1);
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const from = (y * src.width + x) * 4;
      const a = src.pixels[from + 3]! / 255;
      if (a === 0) continue;
      const to = ((oy + y) * dst.width + ox + x) * 4;
      for (let c = 0; c < 3; c++) dst.pixels[to + c] = Math.round(src.pixels[from + c]! * a + dst.pixels[to + c]! * (1 - a));
      dst.pixels[to + 3] = Math.max(dst.pixels[to + 3]!, src.pixels[from + 3]!);
    }
  }
}

const blank = (columns: number, rows: number): Picture => ({
  width: columns * CELL,
  height: rows * CELL,
  pixels: Buffer.alloc(columns * CELL * rows * CELL * 4),
});

/** A layer's atlas: its rotations, then each walk's frames. */
function atlas(rotations: string, walk: (direction: (typeof WALKS)[number]) => string): Picture {
  const pic = blank(COLUMNS, 1 + WALKS.length);
  DIRECTIONS.forEach((direction, column) => draw(pic, load(`${rotations}-${direction}.png`), column, 0));
  WALKS.forEach((direction, index) => {
    for (let frame = 0; frame < WALK_FRAMES; frame++) {
      draw(pic, load(`${walk(direction)}-frame-0${frame}.png`), frame, 1 + index);
    }
  });
  return pic;
}

const write = (name: string, pic: Picture) => writeFileSync(join(out, `${name}.png`), encodeRgbaPng(pic.width, pic.height, pic.pixels));

write("body", atlas("wayfarer.bare", (d) => `walk.${d}`));
for (const item of ITEMS) write(item, atlas(item, (d) => `${item}.walk.${d}`));

// The strip: the character as generated, the bare body, then one more taken
// item on each step until the outfit is whole again, all facing south-east.
const facing = "south-east";
// Only what the take-apart left: the drawn trousers and helm are not in it.
const steps = ITEMS.filter((item) => item !== "helm" && item !== "breeches");
const strip = blank(2 + steps.length, 1);
draw(strip, load(`wayfarer-${facing}.png`), 0, 0);
draw(strip, load(`wayfarer.bare-${facing}.png`), 1, 0);
steps.forEach((_, index) => {
  draw(strip, load(`wayfarer.bare-${facing}.png`), 2 + index, 0);
  for (const item of steps.slice(0, index + 1)) draw(strip, load(`${item}-${facing}.png`), 2 + index, 0);
});
// Each cell is cropped to the figure and doubled, so the strip shows near 1:1 at the page's width.
const CROP = { x: 23, y: 16, width: 54, height: 68 };
const SCALE = 2;
const cropped = { width: strip.width / CELL * CROP.width * SCALE, height: CROP.height * SCALE, pixels: Buffer.alloc(0) };
cropped.pixels = Buffer.alloc(cropped.width * cropped.height * 4);
for (let y = 0; y < cropped.height; y++) {
  for (let x = 0; x < cropped.width; x++) {
    const cell = Math.floor(x / (CROP.width * SCALE));
    const sx = cell * CELL + CROP.x + Math.floor((x % (CROP.width * SCALE)) / SCALE);
    const sy = CROP.y + Math.floor(y / SCALE);
    strip.pixels.copy(cropped.pixels, (y * cropped.width + x) * 4, (sy * strip.width + sx) * 4, (sy * strip.width + sx) * 4 + 4);
  }
}
write("strip", cropped);
