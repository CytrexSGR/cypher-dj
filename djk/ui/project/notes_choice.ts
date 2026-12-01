// Note selection of a MIDI clip: the `wahl` object of noten_aendern, noten_loeschen and noten_auslagern, and the filter of the read of proj_noten.
// A selection is a set of criteria that all have to hold (AND): ids, index, ton, ton_von/ton_bis, beat, beat_von/beat_bis, vel_von/vel_bis, or alle: true
// on its own. It yields the POSITIONS of the matching notes in clip.noten (stored order, the order the read lists them with `i`).
// Pure functions without the command registry, so the server route can use them too (no import of commands_helpers.ts: that file sits in an import
// cycle with the registry). A refusal is a WahlFehler with a reason of the project API; the callers turn it into their own error class.
import type { Note } from './model.ts';
import { MAX_BEAT } from './model.ts';

export class WahlFehler extends Error {
  readonly grund: string;
  readonly detail: string;
  constructor(grund: string, detail = '') { super(detail ? `${grund}: ${detail}` : grund); this.grund = grund; this.detail = detail; }
}
const ab = (grund: string, detail?: string): never => { throw new WahlFehler(grund, detail); };

export interface Wahl {
  alle?: true; ids?: string[]; index?: number[]; ton?: number[]; ton_von?: number; ton_bis?: number; beat?: number[]; beat_von?: number; beat_bis?: number;
  vel_von?: number; vel_bis?: number;
}
export const WAHL_FELDER = ['alle', 'ids', 'index', 'ton', 'ton_von', 'ton_bis', 'beat', 'beat_von', 'beat_bis', 'vel_von', 'vel_bis'] as const;
/** the largest list a selection takes (ids, index, ton, beat) */
export const WAHL_LISTE_MAX = 4096;
/** two beats are the same when they differ by less than this (a note start is a float in beats) */
export const BEAT_EPS = 1e-6;

const zahlOk = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

function liste(x: unknown, wo: string, einzeln: boolean): unknown[] {
  const l = einzeln && !Array.isArray(x) ? [x] : x;
  if (!Array.isArray(l) || l.length < 1 || l.length > WAHL_LISTE_MAX) {
    return ab('argument_ungueltig', `${wo}: ${einzeln ? 'a value or a ' : 'a '}list of 1..${WAHL_LISTE_MAX} entries expected`);
  }
  return l;
}
function bereich(x: unknown, wo: string, min: number, max: number, ganz: boolean): number {
  if (!zahlOk(x) || x < min || x > max || (ganz && !Number.isInteger(x))) {
    return ab('argument_ungueltig', `${wo}: ${ganz ? 'whole ' : ''}number ${min}..${max} expected`);
  }
  return x;
}

/** Checks a raw `wahl` object and returns it in its normal form; `wo` names it in the refusals ("wahl"). Nothing is looked up in a clip here. */
export function pruefeWahl(roh: unknown, wo = 'wahl'): Wahl {
  if (!istObjekt(roh)) return ab('argument_ungueltig', `${wo}: an object of criteria expected (${WAHL_FELDER.join(', ')})`);
  for (const k of Object.keys(roh)) if (!(WAHL_FELDER as readonly string[]).includes(k)) ab('argument_unbekannt', `${wo}.${k}`);
  if (Object.keys(roh).length === 0) ab('argument_ungueltig', `${wo}: give at least one criterion, or alle: true for every note`);
  const w: Wahl = {};
  if (roh.alle !== undefined) {
    if (roh.alle !== true) ab('argument_ungueltig', `${wo}.alle: true expected`);
    if (Object.keys(roh).length > 1) ab('argument_ungueltig', `${wo}.alle: true stands alone`);
    return { alle: true };
  }
  if (roh.ids !== undefined) {
    w.ids = liste(roh.ids, `${wo}.ids`, false).map((i) => (
      typeof i === 'string' && i !== '' ? i : ab('argument_ungueltig', `${wo}.ids: note ids (text) expected`)));
  }
  if (roh.index !== undefined) w.index = liste(roh.index, `${wo}.index`, true).map((i) => bereich(i, `${wo}.index`, 0, 1e9, true));
  if (roh.ton !== undefined) w.ton = liste(roh.ton, `${wo}.ton`, true).map((t) => bereich(t, `${wo}.ton`, 0, 127, true));
  if (roh.beat !== undefined) w.beat = liste(roh.beat, `${wo}.beat`, true).map((b) => bereich(b, `${wo}.beat`, 0, MAX_BEAT, false));
  for (const [k, min, max, ganz] of [['ton_von', 0, 127, true], ['ton_bis', 0, 127, true], ['vel_von', 1, 127, true], ['vel_bis', 1, 127, true],
    ['beat_von', 0, MAX_BEAT, false], ['beat_bis', 0, MAX_BEAT, false]] as const) {
    if (roh[k] !== undefined) w[k] = bereich(roh[k], `${wo}.${k}`, min, max, ganz);
  }
  if (w.ton_von !== undefined && w.ton_bis !== undefined && w.ton_von > w.ton_bis) ab('argument_ungueltig', `${wo}: ton_von is above ton_bis`);
  if (w.vel_von !== undefined && w.vel_bis !== undefined && w.vel_von > w.vel_bis) ab('argument_ungueltig', `${wo}: vel_von is above vel_bis`);
  if (w.beat_von !== undefined && w.beat_bis !== undefined && w.beat_von >= w.beat_bis) {
    ab('argument_ungueltig', `${wo}: beat_von must be below beat_bis (beat_bis itself is not included)`);
  }
  return w;
}

/** A short statement of what the clip holds, for the text of keine_noten_gewaehlt: the selection can be corrected from it. */
function inhalt(noten: Note[]): string {
  if (noten.length === 0) return 'the clip has no notes';
  let tmin = 127, tmax = 0, bmin = Infinity, bmax = -Infinity;
  for (const n of noten) { tmin = Math.min(tmin, n.ton); tmax = Math.max(tmax, n.ton); bmin = Math.min(bmin, n.beat); bmax = Math.max(bmax, n.beat); }
  return `the clip has ${noten.length} notes, pitches ${tmin}..${tmax}, starts at beats ${bmin}..${bmax}`;
}

/**
 * The positions in `noten` of the notes the selection picks, in stored order. An id that is not in the clip is noten_unbekannt, an index outside the
 * list is noten_index_bereich (both before anything else is looked at); a selection that picks nothing is keine_noten_gewaehlt (it is never a silent no-op).
 */
export function waehle(noten: Note[], w: Wahl): number[] {
  const aus: number[] = [];
  if (w.alle) { noten.forEach((_, k) => aus.push(k)); if (aus.length === 0) ab('keine_noten_gewaehlt', inhalt(noten)); return aus; }
  let ids: Set<string> | null = null;
  if (w.ids) {
    const da = new Set(noten.map((n) => n.id));
    for (const i of w.ids) if (!da.has(i)) ab('noten_unbekannt', i);
    ids = new Set(w.ids);
  }
  let index: Set<number> | null = null;
  if (w.index) {
    for (const i of w.index) if (i >= noten.length) ab('noten_index_bereich', `index ${i}: the clip has ${noten.length} notes (0..${noten.length - 1})`);
    index = new Set(w.index);
  }
  noten.forEach((n, k) => {
    if (ids && !ids.has(n.id)) return;
    if (index && !index.has(k)) return;
    if (w.ton && !w.ton.includes(n.ton)) return;
    if (w.ton_von !== undefined && n.ton < w.ton_von) return;
    if (w.ton_bis !== undefined && n.ton > w.ton_bis) return;
    if (w.beat && !w.beat.some((b) => Math.abs(b - n.beat) < BEAT_EPS)) return;
    if (w.beat_von !== undefined && n.beat < w.beat_von - BEAT_EPS) return;
    if (w.beat_bis !== undefined && n.beat >= w.beat_bis - BEAT_EPS) return;
    if (w.vel_von !== undefined && n.vel < w.vel_von) return;
    if (w.vel_bis !== undefined && n.vel > w.vel_bis) return;
    aus.push(k);
  });
  if (aus.length === 0) ab('keine_noten_gewaehlt', inhalt(noten));
  return aus;
}

/** The read of the notes of a MIDI clip (proj_noten): the selection is optional (no criterion = every note); `max` caps the list, `gekuerzt` says so. */
export interface NotenAuszug {
  noten_zahl: number; gewaehlt_zahl: number; gezeigt: number; gekuerzt?: true;
  ton_zaehlung: Record<string, number>; beat_von: number | null; beat_bis: number | null;
  noten: (Note & { i: number })[];
}
export const AUSZUG_MAX_VORGABE = 500;
export const AUSZUG_MAX = 5000;
export function liesNoten(noten: Note[], w: Wahl | null, max: number = AUSZUG_MAX_VORGABE): NotenAuszug {
  const ton_zaehlung: Record<string, number> = {};
  let bmin = Infinity, bmax = -Infinity;
  for (const n of noten) { ton_zaehlung[n.ton] = (ton_zaehlung[n.ton] ?? 0) + 1; bmin = Math.min(bmin, n.beat); bmax = Math.max(bmax, n.beat); }
  let pos: number[];
  if (w === null) pos = noten.map((_, k) => k);
  else { try { pos = waehle(noten, w); } catch (e) { if (e instanceof WahlFehler && e.grund === 'keine_noten_gewaehlt') pos = []; else throw e; } }
  const gezeigt = pos.slice(0, max);
  return { noten_zahl: noten.length, gewaehlt_zahl: pos.length, gezeigt: gezeigt.length, ...(pos.length > gezeigt.length ? { gekuerzt: true as const } : {}),
    ton_zaehlung: Object.fromEntries(Object.entries(ton_zaehlung).sort((a, b) => Number(a[0]) - Number(b[0]))),
    beat_von: noten.length ? bmin : null, beat_bis: noten.length ? bmax : null, noten: gezeigt.map((k) => ({ i: k, ...noten[k] })) };
}
