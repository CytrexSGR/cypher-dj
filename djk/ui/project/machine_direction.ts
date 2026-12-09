// LOWLINE task 15: the play direction of a machine cell (spec 3.4). Pure: no project access, no I/O. The unroller asks for the order of the steps of one
// pass, the pass length and the recording model ask for the number of steps of a pass; the core still plays finished lists only.
//   fwd  forward (the default, never stored)
//   bwd  the steps in reverse order
//   rnd  one permutation of the steps per pass (drawn from the pass index, so the same cell gives the same passes)
//   pp   ping-pong: 0..n-1 then n-2..1, 2n-2 steps (the end steps sound once)
//   pp2  ping-pong with doubled end steps: 0..n-1 then n-1..0, 2n steps
import { RICHTUNGEN, RICHTUNGEN_GESPEICHERT, type MaschinenZelle, type Richtung } from './model_types.ts';

export { RICHTUNGEN, RICHTUNGEN_GESPEICHERT };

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

/** The steps of a cell (a step is a quarter beat). */
export const zellenSchritte = (z: Pick<MaschinenZelle, 'laenge_beats'>): number => Math.max(1, Math.round(z.laenge_beats * 4));

/** The length of one pass of a cell in cell beats (before tempo_faktor): laenge_beats for fwd, bwd and rnd, longer for pp and pp2. */
export function passBeatsZelle(z: Pick<MaschinenZelle, 'laenge_beats'> & { richtung?: Richtung }): number {
  const n = zellenSchritte(z);
  const p = passSchritte(n, z.richtung);
  return p === n ? z.laenge_beats : p / 4;
}
