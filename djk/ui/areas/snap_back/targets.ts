// The learnable targets of TWEAK AND SNAP BACK (area.ts) and which place a control row belongs to. `modul/snap/<place>` is a held key; the prefix
// `modul/` is one of the page targets the core already takes, so a learned key needs no core change. Pure, no I/O.
import { pultContainerPfad, pultPlaceIds, pultPlayerPraefix, playerOfPlace } from '../../../contract/pult.ts';
import type { Projekt } from '../../project/model.ts';

const PREFIX = 'modul/snap/';
export const SNAP_PLACES: readonly string[] = pultPlaceIds;
export const SNAP_TARGETS: readonly string[] = SNAP_PLACES.map((p) => `${PREFIX}${p}`);

/** The place of a snap target ("modul/snap/A" -> "A"), null for any other path. */
export function snapTarget(path: unknown): string | null {
  if (typeof path !== 'string' || !path.startsWith(PREFIX)) return null;
  const place = path.slice(PREFIX.length);
  return SNAP_PLACES.includes(place) ? place : null;
}

export function snapName(path: unknown): string | null {
  const place = snapTarget(path);
  return place === null ? null : `Snap back: hold, ${place === 'L' ? 'loop player (L)' : `place ${place}`}`;
}

// only what the headphones hear and the crossfader side are setup, not playing: they never go back
const NEVER = /\/(pfl|xseite)$/;

/** The place a control row (or a graph channel plus "/x") belongs to, null for a global row. The strudel module's streams belong to its place. */
export function placeOfRow(path: string, project: Projekt | null): string | null {
  if (NEVER.test(path)) return null;
  for (let i = 0; i < pultContainerPfad.length; i++) {
    const strip = pultContainerPfad[i]!;
    if (path.startsWith(`${strip}/`) || path.startsWith(`${strip}.`)) return pultPlaceIds[i]!;
    const player = playerOfPlace(i + 1);
    if (player !== null && path.startsWith(`${pultPlayerPraefix}/${player}/stem/`)) return pultPlaceIds[i]!;
  }
  const track = /^spur\/(\d+)\//.exec(path);
  const stream = /^(erz|strom)\/\d+[/.]/.test(path) || (track !== null && !!project?.spuren.some((s) => s.art === 'strom' && s.nr === Number(track[1])));
  if (!stream) return null;
  const strudel = (project?.plaetze ?? []).findIndex((p) => p.typ === 'strudel');
  return strudel < 0 ? null : pultPlaceIds[strudel]!;
}
