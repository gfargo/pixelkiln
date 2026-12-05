"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import {
  EQUIP_CELL,
  EQUIP_COLUMNS,
  EQUIP_DIRECTIONS,
  EQUIP_ITEMS,
  EQUIP_LOOKS,
  EQUIP_ROWS,
  EQUIP_SLOTS,
  EQUIP_WALK_FPS,
  EQUIP_WALK_FRAMES,
  EQUIP_WALK_ROWS,
  equipAtlas,
} from "@/app/lib/equipment-builder";

function subscribeQuery(query: string) {
  return (callback: () => void) => {
    const list = window.matchMedia(query);
    list.addEventListener("change", callback);
    return () => list.removeEventListener("change", callback);
  };
}
const subscribeReducedMotion = subscribeQuery("(prefers-reduced-motion: reduce)");
const subscribePhone = subscribeQuery("(max-width: 600px)");
const subscribeCompact = subscribeQuery("(max-width: 980px), (max-height: 740px)");

/** The facings a walking character turns through: the three walks there are. */
const WALK_FACINGS = EQUIP_DIRECTIONS.map((direction, index) => (EQUIP_WALK_ROWS[direction] !== undefined ? index : -1)).filter((index) => index >= 0);

/**
 * Put PixelLab's own equipment items on and off one bare body, turn it, and
 * walk it. Each item is its own atlas, stacked in PixelLab's draw order and
 * stepped to the same cell.
 */
export function EquipmentBuilder() {
  const [worn, setWorn] = useState<Set<string>>(() => new Set(EQUIP_LOOKS[0]!.wears));
  const [facing, setFacing] = useState(1);
  const [walking, setWalking] = useState(false);
  const [frame, setFrame] = useState(0);
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
  const phone = useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia("(max-width: 600px)").matches,
    () => false,
  );
  const compact = useSyncExternalStore(
    subscribeCompact,
    () => window.matchMedia("(max-width: 980px), (max-height: 740px)").matches,
    () => false,
  );
  const scale = phone ? 2 : compact ? 3 : 4;

  const direction = EQUIP_DIRECTIONS[facing]!;
  const walkRow = EQUIP_WALK_ROWS[direction];
  const moving = walking && walkRow !== undefined;

  useEffect(() => {
    if (!moving || reducedMotion) return;
    const timer = setInterval(() => setFrame((current) => (current + 1) % EQUIP_WALK_FRAMES), 1000 / EQUIP_WALK_FPS);
    return () => clearInterval(timer);
  }, [moving, reducedMotion]);

  useEffect(() => {
    const load = () => ["body", ...EQUIP_ITEMS.map((item) => item.id)].forEach((id) => { new Image().src = equipAtlas(id); });
    const timer = setTimeout(load, 1500);
    return () => clearTimeout(timer);
  }, []);

  const turn = useCallback((delta: number) => {
    setFacing((current) => {
      if (!walking) return (current + delta + EQUIP_DIRECTIONS.length) % EQUIP_DIRECTIONS.length;
      const at = Math.max(0, WALK_FACINGS.indexOf(current));
      return WALK_FACINGS[(at + delta + WALK_FACINGS.length) % WALK_FACINGS.length]!;
    });
  }, [walking]);

  const toggleWalk = useCallback(() => {
    setWalking((current) => {
      if (!current) setFacing((value) => (WALK_FACINGS.includes(value) ? value : WALK_FACINGS[0]!));
      return !current;
    });
    setFrame(0);
  }, []);

  // One item per slot, as PixelLab wears them: putting one on takes off the other in its slot.
  const toggle = useCallback((id: string) => {
    setWorn((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        const slot = EQUIP_ITEMS.find((item) => item.id === id)!.slot;
        for (const item of EQUIP_ITEMS) if (item.slot === slot) next.delete(item.id);
        next.add(id);
      }
      return next;
    });
  }, []);

  const helmed = EQUIP_ITEMS.some((item) => item.coversHair && worn.has(item.id));
  const layers = useMemo(
    () => ["body", ...EQUIP_ITEMS.filter((item) => worn.has(item.id) && !(helmed && item.slot === "hair")).map((item) => item.id)],
    [worn, helmed],
  );

  const column = moving ? (reducedMotion ? 0 : frame) : facing;
  const row = moving ? walkRow! : 0;
  const cell = EQUIP_CELL * scale;
  const stage = {
    "--builder-cell": `${cell}px`,
    "--builder-size": `${EQUIP_COLUMNS * cell}px ${EQUIP_ROWS * cell}px`,
    "--builder-at": `${-column * cell}px ${-row * cell}px`,
  } as CSSProperties;

  const description = `The wayfarer facing ${direction}${moving ? ", walking" : ""}, wearing ${
    layers.length > 1 ? layers.slice(1).join(", ") : "nothing but the bare body"
  }`;

  return (
    <div className="builder">
      <div className="builder-stage-column">
        <div className="builder-stage" style={stage}>
          <div className="builder-figure" role="img" aria-label={description}>
            {layers.map((id) => (
              <div key={id} className="builder-layer" style={{ backgroundImage: `url(${equipAtlas(id)})` }} />
            ))}
          </div>
        </div>
        <div className="builder-motion">
          <button type="button" className="builder-arrow" onClick={() => turn(1)} aria-label="Turn left">‹</button>
          <button type="button" className="builder-toggle" aria-pressed={walking} onClick={toggleWalk}>
            {walking ? "Stand" : "Walk"}
          </button>
          <button type="button" className="builder-arrow" onClick={() => turn(-1)} aria-label="Turn right">›</button>
        </div>
        <p className="builder-readout" aria-live="polite">
          <span>{layers.length} layers</span> {layers.join(" + ")}
          {helmed && worn.has("hair") ? " (the helm covers the hair)" : ""}
        </p>
      </div>
      <div className="builder-controls">
        <div className="builder-slot" role="group" aria-label="Start from">
          <span className="builder-slot-label">Start from</span>
          <div className="builder-options">
            {EQUIP_LOOKS.map((look) => (
              <button key={look.id} type="button" className="builder-action" onClick={() => setWorn(new Set(look.wears))}>
                {look.label}
              </button>
            ))}
            <button type="button" className="builder-action" onClick={() => setWorn(new Set())}>Bare</button>
          </div>
        </div>
        {EQUIP_SLOTS.map(({ slot, items }) => (
          <div key={slot} className="builder-slot" role="group" aria-label={slot}>
            <span className="builder-slot-label">{slot}</span>
            <div className="builder-options">
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="builder-option"
                  aria-pressed={worn.has(item.id)}
                  onClick={() => toggle(item.id)}
                >
                  {item.label}
                  <small>{item.made === "taken" ? "taken, free" : "drawn, 6"}</small>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
