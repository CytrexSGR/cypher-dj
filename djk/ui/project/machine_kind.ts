// Groovebox plan 3 task 4: the kind of a machine track. Every server rule that used to differ between the machine types (rb338, takt16) is decided
// per track by what the track plays: an RB-338 voice (`rb`) or a Cypher Modular graph (`bk`). Pure: no project access, no I/O.
import type { Maschine, Spur } from './model.ts';
import { istBkGeraet, istRbGeraet } from './model_types.ts';

export type SpurArt = 'rb' | 'bk';

/** Words for refusal texts that name a kind. */
export const SPUR_ART_WORT: Record<SpurArt, string> = { rb: 'RB-338 unit', bk: 'Cypher Modular track' };

/** The kind of a track from its device; null for a track that is neither (a kit, a host, a track without a device). */
export function spurArt(s: Pick<Spur, 'geraet'>): SpurArt | null {
  if (istRbGeraet(s.geraet)) return 'rb';
  if (istBkGeraet(s.geraet)) return 'bk';
  return null;
}

/** The old rule of a machine type for a track whose device says nothing: an rb338 machine holds RB-338 units, every other one graph tracks. */
export const artVonTyp = (m: Pick<Maschine, 'typ'>): SpurArt => (m.typ === 'rb338' ? 'rb' : 'bk');

/** Per track its kind; where the device says nothing the old rule of the machine type (never throws). */
export function artenVon(m: Pick<Maschine, 'typ'>, spuren: Pick<Spur, 'geraet'>[]): SpurArt[] {
  const alt = artVonTyp(m);
  return spuren.map((s) => spurArt(s) ?? alt);
}
