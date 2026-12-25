// LIFE, the living layer of a groove machine: how much a pattern changes by itself. Pure: no project access, no I/O.
// The stored cells are never touched: the unroller (machine_ausrollen.ts) asks for a varied copy of a cell per pass, built by machine_life_rules.ts from
// (seed, track, slot, variation). This file holds the setting, the pass arithmetic shared by the unroller, KEEP and the page, and the step difference
// between a stored cell and its variation.
// A variation lasts `every` passes. Variation 0 is the stored pattern itself. Rows without trig conditions count their passes by the song position, so a
// chain or a relaunch goes on instead of starting over (machine_ausrollen.ts passesByBeat); the others count from the launch, as their conditions do.
import { MASCHINEN_ZELLEN, MZ_SCHLEIFE_MAX, MZ_STROM_MAX, MZ_WIEDERGABE_MAX, type MaschinenZelle, type Note } from './model_types.ts';
import { schrittBeats, schrittIndex, zellenSchritte } from './machine_direction.ts';
import { pultMachinePlaces, pultPlaceIds } from '../../contract/pult.ts';

/** The places a machine can sit on, by letter (the loop player place holds none). */
export const LIFE_PLACES: readonly string[] = pultPlaceIds.slice(0, pultMachinePlaces);
/** A learn target of LIFE (areas/live/machine_life.ts); the letter is the place. */
export const LIFE_TARGET = new RegExp(`^modul/(${LIFE_PLACES.join('|')})/life/(amount|keep|keep_next|again)$`);

export const LIFE_EVERY = [1, 2, 4, 8] as const;
export type LifeEvery = (typeof LIFE_EVERY)[number];
/** The setting of one machine (`Maschine.life`). `amount` 0..100 percent; `every` absent = 1 pass; `seed` absent = 0; `off` = the tracks (1-based) that
 *  keep still; `kept` = the patterns KEEP wrote, which play as written until LIFE is changed. Defaults are never written. */
export interface MachineLife { amount: number; every?: 2 | 4 | 8; seed?: number; off?: number[]; kept?: number[] }
/** The setting as it is in force: `hold` = AGAIN, the variation each track (index 0..) repeats until it is released. */
export interface LifeState extends MachineLife { hold?: (number | null)[] }

const isInt = (x: unknown, lo: number, hi: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi;
const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const FIELDS = ['amount', 'every', 'seed', 'off', 'kept'];
const risingList = (x: unknown): boolean => Array.isArray(x) && x.length > 0
  && x.every((n, i) => isInt(n, 1, MASCHINEN_ZELLEN) && (i === 0 || n > (x[i - 1] as number)));

/** What is wrong with a stored setting, or null. `[field, text]`; field '' = the object itself. */
export function lifeFault(x: unknown): [string, string] | null {
  if (!isObject(x)) return ['', 'an object {amount, every?, seed?, off?, kept?} expected'];
  const unknown = Object.keys(x).find((k) => !FIELDS.includes(k));
  if (unknown) return [`.${unknown}`, 'unknown field'];
  if (!isInt(x.amount, 0, 100)) return ['.amount', 'a whole number 0..100 (percent) expected'];
  if ('every' in x && !(x.every === 2 || x.every === 4 || x.every === 8)) return ['.every', '2, 4 or 8 passes expected (1 is never written)'];
  if ('seed' in x && !isInt(x.seed, 1, 0xffffffff)) return ['.seed', 'a whole number 1..4294967295 expected (0 is never written)'];
  if ('off' in x && !risingList(x.off)) return ['.off', `a rising list of track numbers 1..${MASCHINEN_ZELLEN} expected (absent = every track lives)`];
  if ('kept' in x && !risingList(x.kept)) return ['.kept', `a rising list of pattern numbers 1..${MASCHINEN_ZELLEN} expected (absent = none is kept)`];
  return null;
}

/** The setting after a change `{amount?, every?, seed?, off?, kept?}` (null = remove). Every change without `kept` releases the kept patterns: LIFE was
 *  touched. Returns the text of a refusal as a string. */
export function mergeLife(old: MachineLife | undefined, change: unknown): { life: MachineLife | undefined } | string {
  if (change === null) return { life: undefined };
  if (!isObject(change)) return 'life: {amount?, every?, seed?, off?} or null expected';
  const unknown = Object.keys(change).find((k) => !FIELDS.includes(k));
  if (unknown) return `life.${unknown}: unknown field`;
  const next: Record<string, unknown> = { amount: 0, ...old };
  delete next.kept;
  if (change.kept !== undefined) {
    const k = change.kept;
    if (!Array.isArray(k) || k.some((n) => !isInt(n, 1, MASCHINEN_ZELLEN))) return `life.kept: a list of pattern numbers 1..${MASCHINEN_ZELLEN} expected`;
    if (k.length > 0) next.kept = [...new Set(k as number[])].sort((a, b) => a - b);
  }
  if (change.amount !== undefined) {
    if (!isInt(change.amount, 0, 100)) return 'life.amount: a whole number 0..100 (percent) expected';
    next.amount = change.amount;
  }
  if (change.every !== undefined) {
    if (!(LIFE_EVERY as readonly unknown[]).includes(change.every)) return `life.every: one of ${LIFE_EVERY.join(' ')} passes expected`;
    if (change.every === 1) delete next.every; else next.every = change.every;
  }
  if (change.seed !== undefined) {
    if (!isInt(change.seed, 0, 0xffffffff)) return 'life.seed: a whole number 0..4294967295 expected';
    if (change.seed === 0) delete next.seed; else next.seed = change.seed;
  }
  if (change.off !== undefined) {
    const o = change.off;
    if (!Array.isArray(o) || o.some((n) => !isInt(n, 1, MASCHINEN_ZELLEN))) return `life.off: a list of track numbers 1..${MASCHINEN_ZELLEN} expected`;
    const list = [...new Set(o as number[])].sort((a, b) => a - b);
    if (list.length === 0) delete next.off; else next.off = list;
  }
  const life = next as unknown as MachineLife;
  if (life.amount === 0) delete life.kept;
  return { life: life.amount === 0 && life.every === undefined && life.seed === undefined && life.off === undefined ? undefined : life };
}

/** The variation of pass `n` (counted from the launch; 0 = the first pass) in a period of `K` passes. */
export const variationOf = (n: number, every: number, K: number): number => Math.floor((n % K) / every);

// The events a playback may spend on the living passes of one machine (four places share MZ_WIEDERGABE_MAX) and the share of a stream's own limit that
// leaves room for the hits the rules add.
const MACHINE_BUDGET = MZ_WIEDERGABE_MAX / 4;
const STREAM_BUDGET = MZ_STROM_MAX * 3 / 4;

/**
 * The passes of a living row: a multiple of the row's own period (`baseK`, conditions and chance) and of `every`, as long as the core takes it (64) and
 * the events fit: `rowEvents` of one pass of all tracks, `streamEvents` of one pass of the fullest track, `rows` filled patterns of the machine. A full
 * machine gets fewer passes (never below four variations); a track too dense for even that keeps the row's own period, so LIFE never refuses a playback.
 */
export function lifePeriod(baseK: number, every: number, rowEvents: number, streamEvents: number, rows: number): number {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const unit = baseK / gcd(baseK, every) * every;
  if (unit > MZ_SCHLEIFE_MAX) return baseK;
  const budget = MACHINE_BUDGET / Math.max(1, rows);
  const least = unit * Math.min(4, Math.floor(MZ_SCHLEIFE_MAX / unit));
  let K = Math.floor(MZ_SCHLEIFE_MAX / unit) * unit;
  while (K > least && (rowEvents * (K + 1) > budget || streamEvents * (K + 1) > STREAM_BUDGET)) K -= unit;
  return streamEvents * (K + 1) > STREAM_BUDGET ? baseK : K;
}

/** A rough count of the events one pass of a cell makes (two per hit), with room for the hits the rules add. */
export function passEvents(z: MaschinenZelle): number {
  let hits = 0;
  for (const n of z.noten) {
    hits += n.schleife ?? n.wdh ?? (n.retrig ? Math.max(1, Math.ceil(Math.max(0.25, n.laenge) * 20)) : 1);
  }
  for (const row of Object.values(z.zeilen ?? {})) if (row.euklid) hits += zellenSchritte(z);
  return Math.ceil(hits * 2 * 1.4);
}

const hasNote = (a: Note, b: Note, beats: number): boolean => a.ton === b.ton && (a.wdh ?? 1) === (b.wdh ?? 1) && (a.versatz ?? 0) === (b.versatz ?? 0)
  && Math.abs(a.beat - b.beat) < 1e-6 && Math.abs(a.laenge - b.laenge) < beats;

type Lane = { ziel: string; punkte: { beat: number; wert: number }[] };
const laneValue = (z: MaschinenZelle, ziel: string, beat: number): number | undefined =>
  ((z.huellkurven ?? []) as unknown as Lane[]).find((h) => h.ziel === ziel)?.punkte.find((q) => Math.abs(q.beat - beat) < 1e-6)?.wert;

/**
 * Which steps of a stored cell sound differently in a variation: `notes` = a note is added, gone, at another pitch, length, shift, roll or another step
 * value (accent, slide, slice); `level` = only the velocity differs. 0-based step indices of the stored grid, rising. `stored` must list its sounding notes
 * (euclid rows written out, machine_life_rules.ts soundingCell).
 */
export function changedSteps(stored: MaschinenZelle, variant: MaschinenZelle): { notes: number[]; level: number[] } {
  const sb = schrittBeats(stored), n = zellenSchritte(stored);
  const at = (z: MaschinenZelle): Note[][] => {
    const out: Note[][] = Array.from({ length: n }, () => []);
    for (const note of z.noten) { const i = schrittIndex(note.beat, sb); if (i >= 0 && i < n) out[i].push(note); }
    return out;
  };
  const a = at(stored), b = at(variant);
  const lanes = [...new Set([...(stored.huellkurven ?? []), ...(variant.huellkurven ?? [])].map((h) => (h as unknown as Lane).ziel))];
  const notes: number[] = [], level: number[] = [];
  for (let i = 0; i < n; i++) {
    const same = a[i].length === b[i].length && a[i].every((x) => b[i].some((y) => hasNote(x, y, 1e-6)));
    // a lane point that did not exist and carries 0 (accent or slide off) changes nothing
    const other = (l: string, beat: number): boolean => Math.abs((laneValue(stored, l, beat) ?? 0) - (laneValue(variant, l, beat) ?? 0)) > 1e-6;
    const laneDiffers = same && a[i].some((x) => lanes.some((l) => other(l, x.beat)));
    if (!same || laneDiffers) notes.push(i);
    else if (a[i].some((x) => Math.abs((b[i].find((y) => hasNote(x, y, 1e-6))!.vel) - x.vel) > 2)) level.push(i);
  }
  return { notes, level };
}
