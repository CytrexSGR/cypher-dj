// LOWLINE task 15: the play direction of a machine cell (spec 3.4). Pure: no project access, no I/O. The unroller asks for the order of the steps of one
// pass, the pass length and the recording model ask for the number of steps of a pass; the core still plays finished lists only.
//   fwd  forward (the default, never stored)
//   bwd  the steps in reverse order
//   rnd  one permutation of the steps per pass (drawn from the pass index, so the same cell gives the same passes)
//   pp   ping-pong: 0..n-1 then n-2..1, 2n-2 steps (the end steps sound once)
//   pp2  ping-pong with doubled end steps: 0..n-1 then n-1..0, 2n steps
import { RICHTUNGEN, RICHTUNGEN_GESPEICHERT, SCHRITT_GESPEICHERT, type MaschinenZelle, type Richtung } from './model_types.ts';

export { RICHTUNGEN, RICHTUNGEN_GESPEICHERT, SCHRITT_GESPEICHERT };

/** The longest pass the core loads, in core beats (pass_beats <= 256, arr_playback_read.cpp); pp and pp2 can exceed it with a small tempo_faktor. */
export const MZ_PASS_BEATS_MAX = 256;
export type { Richtung };

/** The number of steps of one pass of a cell of `n` steps. A cell of one step has no ping-pong to play. */
export function passSchritte(n: number, richtung: Richtung | undefined): number {
  if (richtung === 'pp') return n > 1 ? 2 * n - 2 : n;
  if (richtung === 'pp2') return 2 * n;
  return n;
}

/**
 * The cell step that sounds at each position of one pass. `zug(i)` is the draw in [0, 1) of the i-th shuffle step; it is only asked for `rnd`
 * (a Fisher-Yates shuffle, so the draw decides and nothing else does).
 */
export function reihenfolge(n: number, richtung: Richtung | undefined, zug?: (i: number) => number): number[] {
  const vor = Array.from({ length: n }, (_, i) => i);
  const rueck = [...vor].reverse();
  switch (richtung) {
    case 'bwd': return rueck;
    case 'pp': return n > 1 ? [...vor, ...rueck.slice(1, -1)] : vor;
    case 'pp2': return [...vor, ...rueck];
    case 'rnd': {
      const a = vor;
      for (let i = n - 1; i > 0; i--) {
        const j = Math.min(i, Math.floor((zug ? zug(i) : 0) * (i + 1)));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    }
    default: return vor;
  }
}

/** The step rates of a cell (spec 3.4) by their text: beats per step. 1/16 is the default and is never stored in a cell. */
export const SCHRITT_WERTE: Readonly<Record<string, number>> = { '1/8': 0.5, '1/16': 0.25, '1/32': 0.125, '1/16t': 1 / 6 };
export const SCHRITT_VORGABE = 0.25;

/** The length of one step of a cell in cell beats (before tempo_faktor): its `schritt`, else a quarter beat. */
export const schrittBeats = (z: Pick<MaschinenZelle, 'schritt'>): number => z.schritt ?? SCHRITT_VORGABE;

/**
 * The step the swing counts in, in cell beats: odd steps of THIS grid move by `ssb * (2 * swing / 100 - 1)`. It is the step of the cell, except on a 1/32 cell
 * of every machine but the RAWLINE (TAKT-16, RB-338, LOWLINE, free box): there the machine swings on the sixteenth,
 * so a pattern switched from 1/16 to 1/32 (GRID) sounds the same with swing. RAWLINE swings on its own step (its patterns keep their sound).
 * `typ` = the machine type (`Maschine.typ`).
 */
export const swingSchrittBeats = (z: Pick<MaschinenZelle, 'schritt'>, typ: string): number =>
  (typ !== 'rawline' && z.schritt === 0.125 ? SCHRITT_VORGABE : schrittBeats(z));

/**
 * The step a beat falls into, for a step of `sb` beats. The tolerance is relative to the step (1e-6 of a step), not an absolute beat: a beat rounded
 * to 1e-9 (as the writers do) lies up to ~6e-9 steps below its step start on a 1/16t grid and must still land in that step. One helper for everyone.
 */
export const schrittIndex = (beat: number, sb: number): number => Math.floor(beat / sb + 1e-6);

/** The steps of a cell (a step is `schritt` beats, a quarter beat unless the cell says otherwise). */
export const zellenSchritte = (z: Pick<MaschinenZelle, 'laenge_beats' | 'schritt'>): number => Math.max(1, Math.round(z.laenge_beats / schrittBeats(z)));

/** The length of one pass of a cell in cell beats (before tempo_faktor): laenge_beats for fwd, bwd and rnd, longer for pp and pp2. */
export function passBeatsZelle(z: Pick<MaschinenZelle, 'laenge_beats' | 'schritt'> & { richtung?: Richtung }): number {
  const n = zellenSchritte(z);
  const p = passSchritte(n, z.richtung);
  return p === n ? z.laenge_beats : p * schrittBeats(z);
}
