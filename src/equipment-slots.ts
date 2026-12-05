/**
 * PixelLab's equipment slots. A person: head, hair, top, bottoms, shoes,
 * shoulders, back, arms, hands, waist. Four legs: tack, saddle, barding,
 * legwear. Kept free of dependencies so the gallery's page can import it.
 */
export const EQUIPMENT_SLOTS = [
  "head", "hair", "top", "bottoms", "shoes", "shoulders", "back", "arms", "hands", "waist",
  "tack", "saddle", "barding", "legwear",
] as const
