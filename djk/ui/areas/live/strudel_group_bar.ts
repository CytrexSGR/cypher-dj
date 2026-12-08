// Pure rules of POST /strudel/gruppe (plan strudel-common-bar, task 3; spec "Server: POST /strudel/gruppe"): the beat the stream
// processes see now, the bound of the group, the landing beat and the outcome of a stream read from its status file.
import type { Uhrstand } from '../../../conductor/src/time.ts';

/** The stream processes: 1, 2, 3 run one each, 5..10 share one (its streams are read one after the other). */
export const PROZESSE: number[][] = [[1], [2], [3], [5, 6, 7, 9, 10]];
export const WATCH_MS = 100;       // watch interval of both process kinds
export const SCHREIB_MS = 50;      // writing up to 16 files
export const PRO_STROM_MS = 30;    // silence probe and window send per stream
export const RAND_MS = 150;        // margin
export const WECHSEL_ABSTAND = 0.25;   // planner.mjs: the nearest beat a single PLAY can still reach

export type Ausgang = 'gelandet' | 'verpasst' | 'offen';
type Stand = { gruppe?: unknown; verpasst?: { gruppe?: unknown } | null } | null | undefined;

/** The formula of generator.mjs `beatJetzt`: same monotonic clock, same host.
 *  `monoNs` is `Number(process.hrtime.bigint())` (the server's /uhr carries mono_ns as a number). */
export function beatJetzt(uhr: Uhrstand | null | undefined, monoNs: number): number | null {
  if (!uhr) return null;
  return uhr.beat + ((monoNs - uhr.mono_ns) / 1e9) * uhr.bpm / 60;
}

/** Bound in beats: WECHSEL_ABSTAND + (watch + write + max over processes of the sum of (2 c + per stream) + margin) in beats.
 *  `ms`: compile ms per stream. */
export function grenzeBeats(ms: Record<number, number>, bpm: number): number {
  let schlimmster = 0;
  for (const prozess of PROZESSE) {
    const summe = prozess.reduce((s, st) => (st in ms ? s + 2 * ms[st] + PRO_STROM_MS : s), 0);
    if (summe > schlimmster) schlimmster = summe;
  }
  return WECHSEL_ABSTAND + (WATCH_MS + SCHREIB_MS + schlimmster + RAND_MS) * bpm / 60000;
}

/** The first bar line at or past beat + bound. */
export function landeBeat(beat: number, grenze: number, proTakt: number): number {
  return Math.ceil((beat + grenze) / proTakt - 1e-9) * proTakt;
}

/** Per stream: did its status file show this group landed, missed, or nothing (yet)? A status that already held this group before the write does not count. */
export function auswerten(gruppe: string, vorher: Record<number, Stand>, staende: Record<number, Stand>): Record<number, Ausgang> {
  const r: Record<number, Ausgang> = {};
  for (const [k, st] of Object.entries(staende)) {
    const alt = vorher[Number(k)];
    if (st && st.gruppe === gruppe && alt?.gruppe !== gruppe) r[Number(k)] = 'gelandet';
    else if (st?.verpasst && st.verpasst.gruppe === gruppe && alt?.verpasst?.gruppe !== gruppe) r[Number(k)] = 'verpasst';
    else r[Number(k)] = 'offen';
  }
  return r;
}
