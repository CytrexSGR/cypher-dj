// 1.12 automation slice 4 (plan docs/b1-plaene/PLAN-1.12-slices4-5-7.md, decisions D3 to D6): the editor tools of a lane, pure.
// dehne (stretch), neige (skew), formPunkte (an inserted shape) and setzeForm (shape into a lane) live in public/production/lanes_tools.js, the
// single source of page and server (laneWert from lanes.js); this module re-exports them and adds bereichVereinfacht (simplify a range), server only.
// A point's `form` is the form of the segment INTO the point (lane.ts). Inputs are never changed; every function returns a new list.
import type { Punkt } from './lane.ts';
import { vereinfache, toleranzVon } from './simplify.ts';

export { FORMEN_EINFUEGEN, dehne, neige, formPunkte, setzeForm, formBereich } from '../public/production/lanes_tools.js';
export type FormEinfuegen = 'rampe_auf' | 'rampe_ab' | 'sinus' | 'dreieck' | 'rechteck';

const kopie = (p: readonly Punkt[]): Punkt[] => p.map((q) => ({ ...q }));

// D6: simplify the points in [von, bis] with `vereinfache`, but only across maximal runs of linear segments: every non-linear point, its two
// neighbours, both points of a same-beat pair and the first and last point of the range stay unchanged (vereinfache measures against a linear chord)
export function bereichVereinfacht(punkte: readonly Punkt[], von: number, bis: number, ziel: string, toleranz: number = toleranzVon(ziel)): Punkt[] {
  const alt = kopie(punkte);
  const i0 = alt.findIndex((q) => q.beat >= von);
  const drin = alt.filter((q) => q.beat >= von && q.beat <= bis);
  if (i0 < 0 || drin.length < 3) return alt;
  const fest = new Uint8Array(drin.length);
  fest[0] = 1; fest[drin.length - 1] = 1;
  for (let i = 1; i < drin.length; i++) {
    if ((drin[i].form ?? 'linear') !== 'linear') { fest[i - 1] = 1; fest[i] = 1; if (i + 1 < drin.length) fest[i + 1] = 1; }
    if (drin[i].beat === drin[i - 1].beat) { fest[i - 1] = 1; fest[i] = 1; }
  }
  const aus: Punkt[] = [drin[0]];
  let a = 0;
  for (let b = 1; b < drin.length; b++) {
    if (!fest[b]) continue;
    const lauf = drin.slice(a, b + 1);
    aus.push(...(lauf.length >= 3 ? vereinfache(lauf, ziel, toleranz) : lauf).slice(1));
    a = b;
  }
  return [...alt.slice(0, i0), ...aus, ...alt.slice(i0 + drin.length)];
}
