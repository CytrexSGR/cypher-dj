// What the hand's loop tools (loopdeck, session, box, loop_nach_box) say about the loop player, taken out of hand_live.ts (plan L-P3).
import { PLAYER_TRACKS } from '../ui/areas/live/loop_address.ts';
import { pultFencedLoopCells } from '../contract/pult.ts';
import type { Json } from './hand_core.ts';

export { PLAYER_TRACKS };
export const TRACKS = `1..${PLAYER_TRACKS}`;
export const PLAYER_SENTENCE = `The loop player is always there, beside the places (place L, strip loops/1): ${PLAYER_TRACKS} tracks of ${pultFencedLoopCells} cells, each cell a loop or a one-shot.`;
export const TRACK_SCHEMA = { type: 'integer', minimum: 1, maximum: PLAYER_TRACKS, description: 'the track of the loop player' };
/** A tool passes only the fields it knows on to the server, so an address it does not have is refused here: without this `stopp {deck: 2}` would
 *  stop every track. `haelfte` (half of the player) is one for every tool that calls this: the server knows it, the hand does not. */
export const oldLoopArgs = (p: Record<string, unknown>, names: readonly string[]): { code: number; j: Json } | null => {
  const k = [...names, 'haelfte'].find((n) => p[n] !== undefined);
  return k === undefined ? null : { code: 400, j: { fehler: 'argument_ungueltig',
    text: `there is no ${k} argument: name one track of the loop player with track (${TRACKS}); without it the call is for the whole player` } };
};
