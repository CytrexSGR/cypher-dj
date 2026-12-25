// What kind of step face a track of a TAKT-16 or a free box gets (GET /maschine/stand, `spuren[i].face`): a drum kit graph shows its drums as
// lanes, a break track (a sample in SLICE mode) its slices per step, a polyphonic instrument takes chords. Every other track keeps the plain face
// (no field).
import type { Spur } from '../../project/model.ts';
import { TROMMEL_KARTEN, type TrommelKlang } from '../../project/trommel_map.ts';
import { klingtAus } from '../../graphs.ts';
import { soundSlices, type KlangOrdner } from '../../sampler/bar_sound.ts';
import { spieltScheiben } from './machine_sound_route.ts';

export type Face = { kind: 'drum'; lanes: readonly TrommelKlang[] } | { kind: 'slice'; slices: number } | { kind: 'poly' };

export function faceOf(typ: string, s: Pick<Spur, 'geraet'>, o: KlangOrdner = {}): Face | null {
  if (typ !== 'takt16' && typ !== 'frei') return null;
  const g = s.geraet as { name?: string; graph?: string } | undefined;
  if (g?.name !== 'bk' || !g.graph) return null;
  if (Object.hasOwn(TROMMEL_KARTEN, g.graph)) return { kind: 'drum', lanes: TROMMEL_KARTEN[g.graph] };
  if (spieltScheiben(s)) {
    const slices = soundSlices(g.graph, o);
    return slices > 1 ? { kind: 'slice', slices } : null;
  }
  return klingtAus(g.graph) ? { kind: 'poly' } : null;
}

/** The pitch a new step gets on this face: the first drum of a kit, the slice of its place in a break, 60 otherwise. */
export function trigPitch(face: Face | null, step: number): number {
  if (face?.kind === 'drum') return face.lanes[0].ton === 35 ? 36 : face.lanes[0].ton;   // the 808 lists its long boom below the kick
  if (face?.kind === 'slice') return step % face.slices;
  return 60;
}
