/**
 * PixelLab's equipment slots. A person: head, hair, top, bottoms, shoes,
 * shoulders, back, arms, hands, waist. Four legs: tack, saddle, barding,
 * legwear. Kept free of dependencies so the gallery's page can import it.
 */
export const EQUIPMENT_SLOTS = [
  "head", "hair", "top", "bottoms", "shoes", "shoulders", "back", "arms", "hands", "waist",
  "tack", "saddle", "barding", "legwear",
] as const

/**
 * Slots whose drawn items first give the character room above its head:
 * PixelLab grows the canvas, evenly on every side, before drawing one (64 to
 * 100px and 64 to 96px measured, December 2026). Everything drawn after is at
 * the new size, so a loop made before it no longer lines up.
 */
export const CANVAS_GROWING_SLOTS: ReadonlySet<string> = new Set(["head", "hair", "back"])
