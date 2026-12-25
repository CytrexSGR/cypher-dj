// `regler {snap_back: {place, action?, beats?}}`: tweak and snap back for the AI (page server areas/snap_back). Hold a place, move anything on it with
// the usual calls, and it glides back by itself after `beats`, or earlier with release. Only the AI's own moves go back, never the human's.
import { http, type Json } from './hand_core.ts';
import { PLACE_LETTERS } from './hand_places.ts';

export const SNAP_SCHEMA = { type: 'object', required: ['place'], additionalProperties: false,
  description: 'tweak and snap back, instead of pfad/nach: hold a place, then move what you like on it; it goes back by itself',
  properties: { place: { type: 'string', enum: [...PLACE_LETTERS] }, action: { type: 'string', enum: ['hold', 'release', 'keep'] },
    beats: { type: 'integer', minimum: 1, maximum: 64 } } };

export const SNAP_TEXT = ' Tweak and snap back: snap_back {place, action hold|release|keep (default hold), beats 1..64 (default 8)} instead of pfad/nach. '
  + 'After hold, everything you move on that place (strip, its graph knobs, FX) is noted; on the next beat after beats or release it glides back to '
  + 'where it was; keep leaves it. Only your own moves go back; what the human touches meanwhile stays his.';

export async function reglerSnap(p: Json): Promise<{ code: number; j: Json }> {
  const s = p.snap_back as Json;
  if (p.pfad !== undefined || p.nach !== undefined || p.griffe !== undefined) {
    return { code: 400, j: { fehler: 'argument_ungueltig', text: 'snap_back goes alone: no pfad, nach or griffe in the same call' } };
  }
  return http('POST', '/snap-back', { place: s.place, action: s.action ?? 'hold', ...(s.beats === undefined ? {} : { beats: s.beats }) });
}
