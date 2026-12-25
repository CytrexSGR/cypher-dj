// Groove machines S6.6 (plan 2026-12-03-maschine-s6-produktion, D7): the launch history of a machine, pure.
// A run starts with a pattern launch while the machine is stopped and ends with its stop (or with the next run); at most MAX_STARTS launches per run
// (a further launch ends the run and starts a new one) and at most MAX_LAEUFE runs per place (the oldest is dropped). All beats are core beats.
// Nothing here touches the project: the area keeps these runs in a side file (not project data, no undo, not exported).

import type { Abschnitt } from './machine_arrangement.ts';   // one window of the arrangement (D4), defined once there
import type { MaschinenZelle } from './model_types.ts';
import { lifeFault, type LifeState } from './machine_life.ts';
import { pultPlaces } from '../../contract/pult.ts';

export const MAX_LAEUFE = 16;
export const MAX_STARTS = 64;

export type VerlaufEintrag = { muster: number; ab_beat: number };
export type VerlaufFill = { an: 0 | 1; beat: number };
/** The LIFE setting from `beat` on (with what AGAIN held); null = the stored patterns play. */
export type VerlaufLife = { beat: number; state: LifeState | null };
/** The cells of pattern `muster`, in machine order, as they were until `bis_beat`: a living run keeps what KEEP, an undo or a hand replaced. */
export type VerlaufRow = { muster: number; bis_beat: number; zellen: (MaschinenZelle | null)[] };
export type Lauf = { start_beat: number; eintraege: VerlaufEintrag[]; fill: VerlaufFill[]; stopp_beat?: number; life?: VerlaufLife[];
  rows?: VerlaufRow[] };
export const MAX_LIFE = 256;
export const MAX_ROWS = 64;

/** The open run with the cells of `row` remembered. A run that never lived keeps the stored cells, as before LIFE. */
export function rowEintrag(laeufe: readonly Lauf[], row: VerlaufRow): Lauf[] {
  const l = laeufe.map((x) => ({ ...x }));
  const letzter = l.at(-1);
  if (offen(letzter) && letzter.life) letzter.rows = [...(letzter.rows ?? []), row].slice(-MAX_ROWS);
  return l;
}

/** The run with the setting `state` in force from `beat` on; unchanged when it already is. A run that never lived stays without the field. */
export function lifeEintrag(laeufe: readonly Lauf[], state: LifeState | null, beat: number | null): Lauf[] {
  const l = laeufe.map((x) => ({ ...x }));
  const letzter = l.at(-1);
  if (!offen(letzter) || (state === null && !letzter.life)) return l;
  if (letzter.life && JSON.stringify(letzter.life.at(-1)!.state) === JSON.stringify(state)) return l;
  // the first entry of a run holds from its launch
  const at = letzter.life ? beat ?? letzter.start_beat : Math.min(beat ?? letzter.start_beat, letzter.start_beat);
  letzter.life = [...(letzter.life ?? []), { beat: at, state }].slice(-MAX_LIFE);
  return l;
}

const offen = (l: Lauf | undefined): l is Lauf => l !== undefined && l.stopp_beat === undefined;

function kappe(laeufe: Lauf[]): Lauf[] { return laeufe.length > MAX_LAEUFE ? laeufe.slice(laeufe.length - MAX_LAEUFE) : laeufe; }

// A pattern launch at `ab_beat`. While a run is open it joins that run (the 65th launch closes it at its own beat and opens a new run); else a new run starts.
// `fillAn`: the fill state when a NEW run starts; an already-on fill opens a fill range at the run start.
export function startEintrag(laeufe: readonly Lauf[], muster: number, ab_beat: number, fillAn: 0 | 1 = 0): Lauf[] {
  const l = laeufe.map((x) => ({ ...x, eintraege: [...x.eintraege], fill: [...x.fill] }));
  const letzter = l.at(-1);
  if (offen(letzter) && letzter.eintraege.length < MAX_STARTS) { letzter.eintraege.push({ muster, ab_beat }); return l; }
  if (offen(letzter)) letzter.stopp_beat = ab_beat;
  l.push({ start_beat: ab_beat, eintraege: [{ muster, ab_beat }], fill: fillAn === 1 ? [{ an: 1, beat: ab_beat }] : [] });
  return kappe(l);
}

// The history as it stands without what still waits at `jetzt`: the core holds one launch per track, a newer one replaces it and it never runs. A
// waiting start leaves (with its run when nothing else is in it), a waiting stop is undone (its run is open again). Without a clock nothing changes.
export function ohneWartende(laeufe: readonly Lauf[], jetzt: number | null): Lauf[] {
  if (jetzt === null) return [...laeufe];
  const wartet = (beat: number): boolean => beat > jetzt + 1e-9;
  return laeufe.flatMap((x): Lauf[] => {
    const eintraege = x.eintraege.filter((e) => !wartet(e.ab_beat));
    if (eintraege.length === 0) return [];
    const { stopp_beat, ...rest } = x;
    return [{ ...rest, eintraege, fill: x.fill.filter((f) => !wartet(f.beat)), ...(stopp_beat !== undefined && !wartet(stopp_beat) ? { stopp_beat } : {}) }];
  });
}

// The stop at `ab_beat` ends the open run; without an open run nothing changes.
export function stoppEintrag(laeufe: readonly Lauf[], ab_beat: number): Lauf[] {
  const l = laeufe.map((x) => ({ ...x }));
  const letzter = l.at(-1);
  if (offen(letzter)) letzter.stopp_beat = Math.max(ab_beat, letzter.start_beat);
  return l;
}

// A fill switch at `beat`; only recorded while a run is open and when it changes the state.
export function fillEintrag(laeufe: readonly Lauf[], an: 0 | 1, beat: number): Lauf[] {
  const l = laeufe.map((x) => ({ ...x }));
  const letzter = l.at(-1);
  if (!offen(letzter)) return l;
  const zuletzt = letzter.fill.at(-1)?.an ?? 0;
  if (zuletzt === an) return l;
  letzter.fill = [...letzter.fill, { an, beat }];
  return l;
}

const r9 = (x: number): number => Math.round(x * 1e9) / 1e9;

// A run as windows: window i lasts from its ab_beat to the next launch's ab_beat, the last one to `stopp_beat`, or one master length while the run is open.
// `masterBeats(muster)` is the length of one pass of a row. Windows of length 0 are dropped. Fill ranges are clipped to the window and given relative
// to its start.
export function laufZuAbschnitten(lauf: Lauf, masterBeats: (muster: number) => number): Abschnitt[] {
  const e = lauf.eintraege;
  const r: Abschnitt[] = [];
  e.forEach((x, i) => {
    const von = x.ab_beat;
    const bis = i + 1 < e.length ? e[i + 1].ab_beat : lauf.stopp_beat !== undefined ? lauf.stopp_beat : von + masterBeats(x.muster);
    if (!(bis - von > 1e-9)) return;
    const fill: [number, number][] = [];
    // fill is on from an `an: 1` to the next `an: 0` (or the end of the window run)
    const ende = lauf.stopp_beat ?? e.at(-1)!.ab_beat + masterBeats(e.at(-1)!.muster);
    for (let k = 0; k < lauf.fill.length; k++) {
      if (lauf.fill[k].an !== 1) continue;
      const f0 = lauf.fill[k].beat, f1 = lauf.fill[k + 1]?.beat ?? ende;
      const a = Math.max(f0, von), b = Math.min(f1, bis);
      if (b - a > 1e-9) fill.push([r9(a - von), r9(b - von)]);
    }
    // LIFE as it was played: the setting in force at the window start and every change inside it, in window beats
    let life: Abschnitt['life'];
    if (lauf.life) {
      const vor = [...lauf.life].reverse().find((q) => q.beat <= von + 1e-9);
      life = [{ ab: 0, state: vor?.state ?? null },
        ...lauf.life.filter((q) => q.beat > von + 1e-9 && q.beat < bis - 1e-9).map((q) => ({ ab: r9(q.beat - von), state: q.state }))];
    }
    const rows = (lauf.rows ?? []).filter((q) => q.muster === x.muster && q.bis_beat > von + 1e-9)
      .sort((a, b) => a.bis_beat - b.bis_beat).map((q) => ({ bis: r9(q.bis_beat - von), zellen: q.zellen }));
    r.push({ muster: x.muster, beats: r9(bis - von), fill, ...(life ? { life, ab_beat: von } : {}), ...(rows.length ? { rows } : {}) });
  });
  return r;
}

// --- the side file ----------------------------------------------------------------------------------------------------------------------------

// the file holds one key per place of the console
export type VerlaufDatei = { schema: 2; plaetze: Record<string, Lauf[]> };
const SCHLUESSEL: readonly string[] = Array.from({ length: pultPlaces }, (_, i) => String(i + 1));
export const leereDatei = (): VerlaufDatei => ({ schema: 2, plaetze: Object.fromEntries(SCHLUESSEL.map((k) => [k, []])) });

const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
function lauf(x: unknown, ganz: boolean): Lauf | null {
  if (x === null || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  if (!zahl(o.start_beat) || !Array.isArray(o.eintraege) || !Array.isArray(o.fill)) return null;
  const eintraege = o.eintraege.filter((e): e is VerlaufEintrag => e !== null && typeof e === 'object' && Number.isInteger((e as VerlaufEintrag).muster)
    && zahl((e as VerlaufEintrag).ab_beat))
    .map((e) => ({ muster: e.muster, ab_beat: e.ab_beat })).slice(0, MAX_STARTS);
  const fill = o.fill.filter((f): f is VerlaufFill => f !== null && typeof f === 'object' && ((f as VerlaufFill).an === 0 || (f as VerlaufFill).an === 1)
    && zahl((f as VerlaufFill).beat))
    .map((f) => ({ an: f.an, beat: f.beat }));
  if (eintraege.length === 0) return null;
  const life = Array.isArray(o.life) ? o.life.flatMap(lifeLesen).slice(ganz ? 0 : -MAX_LIFE) : [];
  const rows = Array.isArray(o.rows) ? o.rows.filter(rowGueltig).slice(ganz ? 0 : -MAX_ROWS) : [];
  return { start_beat: o.start_beat, eintraege, fill, ...(zahl(o.stopp_beat) ? { stopp_beat: o.stopp_beat } : {}), ...(life.length ? { life } : {}),
    ...(rows.length ? { rows } : {}) };
}
const rowGueltig = (x: unknown): x is VerlaufRow => x !== null && typeof x === 'object' && Number.isInteger((x as VerlaufRow).muster)
  && zahl((x as VerlaufRow).bis_beat) && Array.isArray((x as VerlaufRow).zellen)
  && (x as VerlaufRow).zellen.every((z) => z === null || (typeof z === 'object' && Array.isArray(z.noten) && zahl(z.laenge_beats)));
function lifeLesen(x: unknown): VerlaufLife[] {
  if (x === null || typeof x !== 'object') return [];
  const { beat, state } = x as { beat?: unknown; state?: unknown };
  if (!zahl(beat)) return [];
  if (state === null) return [{ beat, state: null }];
  if (typeof state !== 'object') return [];
  const { hold, ...stored } = state as { hold?: unknown };
  if (lifeFault(stored)) return [];
  const held = Array.isArray(hold) && hold.every((v) => v === null || (Number.isInteger(v) && (v as number) >= 0));
  return [{ beat, state: { ...(stored as unknown as LifeState), ...(held ? { hold: hold as (number | null)[] } : {}) } }];
}
// Reads the parsed file leniently: whatever is not usable is dropped, never a refusal. `ganz`: no caps (the runs a set journal tells, not the side file).
export function leseDatei(roh: unknown, ganz = false): VerlaufDatei {
  const d = leereDatei();
  if (roh === null || typeof roh !== 'object') return d;
  const pl = (roh as { plaetze?: unknown }).plaetze;
  if (pl === null || typeof pl !== 'object') return d;
  for (const k of SCHLUESSEL) {
    const a = (pl as Record<string, unknown>)[k];
    if (!Array.isArray(a)) continue;
    const l = a.flatMap((x) => { const q = lauf(x, ganz); return q ? [q] : []; });
    d.plaetze[k] = ganz ? l : kappe(l);
  }
  return d;
}
