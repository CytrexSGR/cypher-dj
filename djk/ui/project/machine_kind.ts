// Groovebox plan 3 task 4: the kind of a machine track. Every server rule that used to differ between the machine types (rb338, takt16, lowline) is
// decided per track by what the track plays: an RB-338 voice (`rb`), a Cypher Modular graph (`bk`) or the LOWLINE bass voice (`bass`, a graph that
// also holds its notes over the next start). Pure: no project access, no I/O.
import type { Maschine, Spur } from './model.ts';
import { istBkGeraet, istRbGeraet } from './model_types.ts';
import { istBassGraph } from './machine_bass_punkte.ts';
import { istExtern } from './external.ts';

export type SpurArt = 'rb' | 'bk' | 'bass';

/** Words for refusal texts that name a kind. */
export const SPUR_ART_WORT: Record<SpurArt, string> = { rb: 'RB-338 unit', bk: 'Cypher Modular track', bass: 'LOWLINE or RAWLINE bass track' };

/** The kind of a track from its device; null for a track that is neither (a kit, a host, a track without a device).
 *  The voice graph is `bass` also inside a free box. */
export function spurArt(s: Pick<Spur, 'geraet'>): SpurArt | null {
  if (istRbGeraet(s.geraet)) return 'rb';
  if (istExtern(s.geraet)) return 'bk';   // a hardware instrument: notes like a graph voice, eight latched knobs (its controller values)
  if (istBkGeraet(s.geraet)) return istBassGraph((s.geraet as { graph?: string }).graph) ? 'bass' : 'bk';
  return null;
}

/** Latched knobs k1..k64 and lock lanes on them: a graph track (`bk`) and the bass voice (`bass`). */
export const hatKnoepfe = (art: SpurArt): boolean => art === 'bk' || art === 'bass';

/** The note is kept over the next start and ends with a late off (art 2) into another pitch: an RB-338 unit and the bass voice (legato, slide). */
export const haeltUeberlappung = (art: SpurArt): boolean => art === 'rb' || art === 'bass';

/** The old rule of a machine type for a track whose device says nothing: an rb338 machine holds RB-338 units, a lowline machine the bass voice,
 *  every other one graph tracks. */
export const artVonTyp = (m: Pick<Maschine, 'typ'>): SpurArt => (m.typ === 'rb338' ? 'rb' : m.typ === 'lowline' || m.typ === 'rawline' ? 'bass' : 'bk');

/** Per track its kind; where the device says nothing the old rule of the machine type (never throws). */
export function artenVon(m: Pick<Maschine, 'typ'>, spuren: Pick<Spur, 'geraet'>[]): SpurArt[] {
  const alt = artVonTyp(m);
  return spuren.map((s) => spurArt(s) ?? alt);
}

/** The voice graph of a track (null for a track without a bk device): with the kind it picks the bass profile (machine_bass_punkte.ts). */
export const graphVon = (s: Pick<Spur, 'geraet'>): string | null => (istBkGeraet(s.geraet) ? (s.geraet as { graph?: string }).graph ?? null : null);

/** Per track its voice graph (never throws). */
export const graphenVon = (spuren: Pick<Spur, 'geraet'>[]): (string | null)[] => spuren.map(graphVon);
