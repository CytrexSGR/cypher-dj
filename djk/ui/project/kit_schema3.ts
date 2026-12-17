// kit.json schema 3 (drum rack, plan 2026-12-16 W2-E): the per-pad keys the rack writes and the limits the writer checks before a key reaches the file.
// The table is the mirror of KIT_PARAM_FELDER and KIT_HUMANIZE_FELDER in core/include/cypherdj/kit_param.h, which is the one source of the limits;
// tests/kit_schema3.test.mjs parses that header and compares row by row, so the two cannot drift apart. A value outside its limits would be refused by the
// core at load (the whole kit then stays silent), so the writer refuses it first.

export type Schema3Art = 'zahl' | 'schalter' | 'wahl';
export interface Schema3Feld { schluessel: string; art: Schema3Art; min: number; max: number }

/** The three filter slopes of kit.json (a number is refused there); the index is the wire value. */
export const FTYPEN = ['12db', 'ladder', '24db'] as const;

const z = (schluessel: string, min: number, max: number): Schema3Feld => ({ schluessel, art: 'zahl', min, max });

/** The rows of KIT_PARAM_FELDER, in header order (the wire code of row i is 80 + i). */
export const SCHEMA3_FELDER: readonly Schema3Feld[] = [
  z('pan', 0, 1), z('cutoff', 20, 20000), z('resonance', 0, 50), z('hcutoff', 20, 20000), z('hresonance', 0, 50), z('bandf', 20, 20000), z('bandq', 0.1, 100),
  z('lpenv', -16, 16), z('lpattack', 0, 10), z('lpdecay', 0, 10), z('lpsustain', 0, 1), z('lprelease', 0, 10),
  { schluessel: 'ftype', art: 'wahl', min: 0, max: 2 },
  z('shape', 0, 1), z('distort', 0, 10), z('crush', 1, 16), z('coarse', 1, 64), z('decay', 0.001, 10), z('sustain', 0, 1), z('room', 0, 1), z('delay', 0, 1),
  z('gain', 0, 4), z('accelerate', -0.9, 7),
  { schluessel: 'loop', art: 'schalter', min: 0, max: 1 },
  z('loop_begin', 0, 1), z('loop_end', 0, 1), z('nudge', -0.5, 0.5),
];

/** The generator side keys: kit level at the top of kit.json and, as an override, on a sound (rows of KIT_HUMANIZE_FELDER). */
export const HUMANIZE_FELDER: readonly Schema3Feld[] = [z('humanize_ms', 0, 30), z('humanize_vel', 0, 0.5)];

/** Every key that exists only in schema 3 on a sound (the 27 rows plus the two humanize overrides). */
export const SCHEMA3_SCHLUESSEL: readonly string[] = [...SCHEMA3_FELDER, ...HUMANIZE_FELDER].map((f) => f.schluessel);

/** Keys at the top of kit.json that exist only in schema 3. */
export const SCHEMA3_KOPF_SCHLUESSEL = ['humanize_ms', 'humanize_vel', 'gruppen'] as const;

const FELD = new Map<string, Schema3Feld>([...SCHEMA3_FELDER, ...HUMANIZE_FELDER].map((f) => [f.schluessel, f]));
export const schema3Feld = (schluessel: string): Schema3Feld | undefined => FELD.get(schluessel);

const bereichText = (f: Schema3Feld): string => `${f.schluessel} outside ${f.min}..${f.max}`;

/** One key against its row; null when fine, else the sentence. */
function pruefeFeld(f: Schema3Feld, v: unknown): string | null {
  if (f.art === 'schalter') return typeof v === 'boolean' ? null : `${f.schluessel} is not a bool`;
  if (f.art === 'wahl') {
    return typeof v === 'string' && (FTYPEN as readonly string[]).includes(v) ? null : `${f.schluessel} must be one of ${FTYPEN.join(', ')}`;
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) return `${f.schluessel} is not a number`;
  return v >= f.min && v <= f.max ? null : bereichText(f);
}

/** The schema 3 keys of one sound (`kl` is the raw entry, `frames` the length of its file); null when fine, else the sentence. Mirror of the core's load rules:
 *  limits per key, `loop` needs `halten`, and loop_begin < loop_end after both are clamped into the pad window. */
export function pruefeSchema3Klang(kl: Record<string, unknown>, _note: number, frames: number): string | null {
  for (const f of [...SCHEMA3_FELDER, ...HUMANIZE_FELDER]) {
    if (!Object.hasOwn(kl, f.schluessel)) continue;
    const g = pruefeFeld(f, kl[f.schluessel]);
    if (g !== null) return g;
  }
  if (kl.loop === true && kl.halten !== true) return 'loop needs halten (a loop with no gate never ends)';
  if (Object.hasOwn(kl, 'loop_begin') || Object.hasOwn(kl, 'loop_end')) {
    const fenster = (k: string, vor: number): number => (typeof kl[k] === 'number' ? (kl[k] as number) : vor);
    const von = Math.max(0, fenster('start', 0) / frames), bis = Math.min(1, fenster('ende', frames) / frames);
    const klemme = (x: number): number => Math.min(Math.max(x, von), bis);
    if (!(klemme(fenster('loop_begin', 0)) < klemme(fenster('loop_end', 1)))) return 'loop_begin must lie before loop_end (inside the pad window)';
  }
  return null;
}

/** The kit level humanize keys at the top of kit.json. */
export function pruefeSchema3Kopf(kit: Record<string, unknown>): string | null {
  for (const f of HUMANIZE_FELDER) if (Object.hasOwn(kit, f.schluessel)) { const g = pruefeFeld(f, kit[f.schluessel]); if (g !== null) return g; }
  return null;
}
