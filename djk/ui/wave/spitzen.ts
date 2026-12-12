// Wave editor view data: min/max columns of a buffer range, for the waveform of Wave Editor mini (docs/wave-editor-design.md §8.1).
// Pure, no fs. The page asks for exactly the columns it draws, so any zoom down to single samples works without tiles.
import { WaveFehler } from './model.ts';

export const SPALTEN_MAX = 4096;

export type Spalten = { von: number; bis: number; n: number; min: number[]; max: number[] };

const rund3 = (x: number): number => Math.round(x * 1000) / 1000;

/** `n` columns over the frames [von, bis) of an interleaved stereo buffer: per column the lowest and the highest sample of both channels. A column that covers
 *  less than one frame takes the frame it falls on (so n may exceed the frame count of the range when it is tiny). Values are rounded to 3 decimals. */
export function spaltenVon(d: Float32Array, von: number, bis: number, n: number): Spalten {
  const frames = d.length / 2;
  if (!Number.isInteger(von) || !Number.isInteger(bis) || von < 0 || bis > frames || von >= bis) throw new WaveFehler(422, 'bereich_ausserhalb', `${von}..${bis} is not inside 0..${frames}`);
  if (!Number.isInteger(n) || n < 1 || n > SPALTEN_MAX) throw new WaveFehler(400, 'argument_ungueltig', `n: 1..${SPALTEN_MAX} columns expected`);
  const min: number[] = new Array(n), max: number[] = new Array(n), breite = bis - von;
  for (let i = 0; i < n; i++) {
    const a = von + Math.floor(i * breite / n), e = Math.max(a + 1, von + Math.floor((i + 1) * breite / n));
    let lo = Infinity, hi = -Infinity;
    for (let k = 2 * a; k < 2 * Math.min(e, frames); k++) { const x = d[k]; if (x < lo) lo = x; if (x > hi) hi = x; }
    min[i] = rund3(lo); max[i] = rund3(hi);
  }
  return { von, bis, n, min, max };
}
