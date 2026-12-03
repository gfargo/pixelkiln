/**
 * Builds the share card's picture: the hero-receipt knight, its seven
 * paperdoll layers flattened into one still, cropped to the figure and scaled
 * up with whole-pixel steps so it stays crisp at card size.
 *
 *   npx tsx website/scripts/og-knight.ts [column] [scale]
 *
 * Column is the rotation in the atlas's first row (0 south, 1 south-east, ...).
 * Writes website/public/brand/og-knight.png.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodePng, encodeRgbaPng } from "../../src/png";

const CELL = 96;
const LAYERS = ["hero", "hero.briefs", "hero.greaves", "hero.plate", "hero.warcape", "hero.kiteshield", "hero.greatsword", "hero.helm"];
const column = Number(process.argv[2] ?? 1);
const scale = Number(process.argv[3] ?? 5);
const site = join(__dirname, "..");

const cell = Buffer.alloc(CELL * CELL * 4);
for (const id of LAYERS) {
  const atlas = decodePng(readFileSync(join(site, "public/sprites/paperdoll/builder", `${id}.png`)));
  for (let y = 0; y < CELL; y++) {
    for (let x = 0; x < CELL; x++) {
      const from = (y * atlas.width + column * CELL + x) * 4;
      const a = atlas.pixels[from + 3]! / 255;
      if (a === 0) continue;
      const to = (y * CELL + x) * 4;
      for (let c = 0; c < 3; c++) cell[to + c] = Math.round(atlas.pixels[from + c]! * a + cell[to + c]! * (1 - a));
      cell[to + 3] = Math.max(cell[to + 3]!, atlas.pixels[from + 3]!);
    }
  }
}

let minX = CELL, minY = CELL, maxX = -1, maxY = -1;
for (let y = 0; y < CELL; y++) {
  for (let x = 0; x < CELL; x++) {
    if (cell[(y * CELL + x) * 4 + 3]! > 0) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
  }
}
const w = maxX - minX + 1;
const h = maxY - minY + 1;
const out = Buffer.alloc(w * scale * h * scale * 4);
for (let y = 0; y < h * scale; y++) {
  for (let x = 0; x < w * scale; x++) {
    const from = ((minY + Math.floor(y / scale)) * CELL + minX + Math.floor(x / scale)) * 4;
    cell.copy(out, (y * w * scale + x) * 4, from, from + 4);
  }
}
writeFileSync(join(site, "public/brand/og-knight.png"), encodeRgbaPng(w * scale, h * scale, out));
console.log(`og-knight.png ${w * scale}x${h * scale} (figure ${w}x${h}, column ${column}, x${scale})`);
