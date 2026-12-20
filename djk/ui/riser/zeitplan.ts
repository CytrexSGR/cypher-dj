// Riser-Sampler timing (spec behaviour 5): where the word and its riser start on the core beat. Pure: the clock and "now" come in as numbers.
// The word W is the next grid point at least LOOP_VORLAUF_MS ahead (loopZielBeat, the grid the loop deck launcher uses); the riser of L beats starts at R = W - L.
// R at or after the earliest start: the whole riser sounds (voll). R earlier: the riser start is still sent, the core enters the one-shot mid-way at the matching
// frame and it still ends on W (spaet; `einstieg_s` is how far into the riser it enters, from now + RISER_EINTRITT_MS: a late start is taken at once, not after the lead). Less than RISER_REST_MIN_S of riser would remain: no riser (zu_spaet).
import { LOOP_VORLAUF_MS, loopZielBeat, type UhrStand } from '../areas/live/loopdeck_bar.ts';
import { RISER_SR } from './model.ts';

export { KeineUhrFehler } from '../areas/live/loopdeck_bar.ts';
export const RISER_REST_MIN_S = 0.05;
/** Where a late riser really enters: the core takes a start that lies in the past at the first block after it arrives, not after the 80 ms lead of a
 *  scheduled start. Measured on a test instance (2026-12-19, 256 frames, 20 late presses): 4.4 to 10.7 ms after the page server's `now`; the middle of that range, so
 *  `einstieg_s` is right within one block (5.3 ms). */
export const RISER_EINTRITT_MS = 7.5;

export type RiserLage = 'voll' | 'spaet' | 'zu_spaet' | 'keiner';
export interface RiserZeitplan { wort_ab: number; riser_ab: number | null; riser: RiserLage; einstieg_s: number }

/** The earliest core beat a start or a stop is taken at: now (extrapolated from the last /uhr) plus the lead. */
export const fruehestensBeat = (uhr: UhrStand, jetztMs: number): number => uhr.beat + (jetztMs - uhr.empfangenMs) * uhr.bpm / 60000 + LOOP_VORLAUF_MS * uhr.bpm / 60000;

export function riserZeitplan(a: { uhr: UhrStand; jetztMs: number; rasterBeats: number; riserFrames: number | null }): RiserZeitplan {
  const w = loopZielBeat(a.uhr, a.rasterBeats, a.jetztMs);
  if (a.riserFrames === null) return { wort_ab: w, riser_ab: null, riser: 'keiner', einstieg_s: 0 };
  const bpm = a.uhr.bpm, beatSek = 60 / bpm;
  const fruehestens = fruehestensBeat(a.uhr, a.jetztMs);   // the earliest start the core takes
  const laenge = a.riserFrames / RISER_SR * bpm / 60;                                                              // L in beats
  const r = w - laenge;
  if (r >= fruehestens - 1e-9) return { wort_ab: w, riser_ab: r, riser: 'voll', einstieg_s: 0 };
  if ((w - fruehestens) * beatSek < RISER_REST_MIN_S) return { wort_ab: w, riser_ab: null, riser: 'zu_spaet', einstieg_s: 0 };
  const eintritt = a.uhr.beat + (a.jetztMs - a.uhr.empfangenMs) * bpm / 60000 + RISER_EINTRITT_MS * bpm / 60000;   // the beat the core really takes a late start at
  return { wort_ab: w, riser_ab: r, riser: 'spaet', einstieg_s: Math.max(0, eintritt - r) * beatSek };
}
