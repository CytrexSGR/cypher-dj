// Device cards: one short card per device (what it is for, the knobs that carry a passage, settings, one pattern), so that a player sees in seconds what the
// stock can do. Source: djk/instruments/modular_dsp/device_cards/<family>.json, one card per line; tests/device_cards.test.mjs holds them against the devices,
// graphs and presets. The hand (tool graphen) returns them, the page shows `line` where an instrument or effect is chosen.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type CardRide = { knob: string; name: string; from: number; to: number; why: string };
export type CardSetting = { name: string; preset: string | null; knobs: Record<string, number>; for: string };
export type DeviceCard = {
  graph: string; line: string; roles: string[]; genres: string[];
  /** instruments only: the notes where it sounds right */ range?: { low: string; high: string; sweet: string };
  /** drum kits only: MIDI note -> drum */ notes?: Record<string, string>;
  ride: CardRide[]; settings: CardSetting[]; pattern: { text: string; bpm: number } | null;
  with: string; avoid: string; cost: 'light' | 'medium' | 'heavy';
};

export const CARD_FOLDER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'instruments', 'modular_dsp', 'device_cards');

let cache: Map<string, DeviceCard> | null = null;

/** The graph list of GET /graphen with `card_line` on every device that has a card: the page shows that sentence where a device is chosen. */
export function withCardLines<T extends { graphen: { name: string }[] }>(list: T): T {
  const cards = deviceCards();
  return { ...list, graphen: list.graphen.map((g) => { const c = cards.get(g.name); return c ? { ...g, card_line: c.line } : g; }) };
}

/** graph name -> card. A missing folder or a broken file gives no card for it, never an error: a card is help, not a condition. */
export function deviceCards(): Map<string, DeviceCard> {
  if (cache) return cache;
  const cards = new Map<string, DeviceCard>();
  let files: string[] = [];
  try { files = fs.readdirSync(CARD_FOLDER).filter((f) => f.endsWith('.json')).sort(); } catch { /* no folder: no cards */ }
  for (const f of files) {
    try {
      for (const c of JSON.parse(fs.readFileSync(path.join(CARD_FOLDER, f), 'utf8')) as DeviceCard[]) cards.set(c.graph, c);
    } catch { /* a broken file: its devices are listed without a card */ }
  }
  cache = cards;
  return cards;
}
