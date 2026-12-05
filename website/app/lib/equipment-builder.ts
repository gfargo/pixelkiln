/**
 * The equipment builder's data: a character PixelLab took apart into items,
 * one atlas per layer in /public/sprites/paperdoll/equipment, all on the same
 * grid. website/scripts/equipment-atlases.ts writes the atlases from a
 * `pixelkiln gen` run of examples/equipment.
 */

/** Atlas cell edge in source pixels: the 100px canvas PixelLab grew the character to for the helmet. */
export const EQUIP_CELL = 100;
export const EQUIP_COLUMNS = 8;
export const EQUIP_ROWS = 4;

/** Row 0, left to right. */
export const EQUIP_DIRECTIONS = [
  "south", "south-east", "east", "north-east", "north", "north-west", "west", "south-west",
] as const;

/** The row each walk is on; west is the east walk mirrored. */
export const EQUIP_WALK_ROWS: Partial<Record<(typeof EQUIP_DIRECTIONS)[number], number>> = {
  south: 1,
  east: 2,
  west: 3,
};
export const EQUIP_WALK_FRAMES = 6;
export const EQUIP_WALK_FPS = 8;

export type EquipItem = {
  /** The manifest asset id, which is also the atlas file's name. */
  id: string;
  label: string;
  /** PixelLab's slot. */
  slot: string;
  /** Taken from the generated outfit (free), or drawn from a prompt (paid). */
  made: "taken" | "drawn";
  /** PixelLab marks a helmet as covering the hair, so the hair is not drawn under it. */
  coversHair?: true;
};

/** Bottom to top: PixelLab's own draw order, from its export's `slot_order_reference`. */
export const EQUIP_ITEMS: EquipItem[] = [
  { id: "trousers", label: "Trousers", slot: "bottoms", made: "taken" },
  { id: "boots", label: "Boots", slot: "shoes", made: "taken" },
  { id: "gambeson", label: "Gambeson", slot: "top", made: "taken" },
  { id: "belt", label: "Belt", slot: "waist", made: "taken" },
  { id: "cloak", label: "Cloak", slot: "back", made: "taken" },
  { id: "bracers", label: "Bracers", slot: "arms", made: "taken" },
  { id: "pauldrons", label: "Pauldrons", slot: "shoulders", made: "taken" },
  { id: "hair", label: "Ponytail", slot: "hair", made: "taken" },
  { id: "helm", label: "Barbute helm", slot: "head", made: "drawn", coversHair: true },
];

/** Whole outfits, as a place to start. */
export const EQUIP_LOOKS: Array<{ id: string; label: string; wears: string[] }> = [
  { id: "generated", label: "As generated", wears: ["trousers", "boots", "gambeson", "belt", "cloak", "bracers", "pauldrons", "hair"] },
  { id: "helmed", label: "Helmed", wears: ["trousers", "boots", "gambeson", "belt", "cloak", "bracers", "pauldrons", "hair", "helm"] },
  { id: "travelling", label: "Light", wears: ["trousers", "boots", "gambeson", "belt", "hair"] },
];

export const equipAtlas = (id: string) => `/sprites/paperdoll/equipment/${id}.png`;
