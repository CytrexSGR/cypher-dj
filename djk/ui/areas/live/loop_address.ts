// The address of a loop player request (plan L-P3, pure). A track of the player is `track` 1..PLAYER_TRACKS, a half of it `haelfte` 1|2 (what a device
// with four columns shows), and no address at all is the whole player. Every route refuses fields it does not know before it reads the address.
import { pultFencedLoopTracks } from '../../../contract/pult.ts';
import { invalid } from './loop_refusal.ts';

export const PLAYER_TRACKS = pultFencedLoopTracks;
/** The player has two halves, and this many tracks each. */
export const HALVES = 2;
export const HALF_TRACKS = PLAYER_TRACKS / HALVES;

export const halfTracks = (half: number): number[] => Array.from({ length: HALF_TRACKS }, (_, i) => (half - 1) * HALF_TRACKS + i + 1);
export const halfOfTrack = (track: number): 1 | 2 => Math.ceil(track / HALF_TRACKS) as 1 | 2;
export const allTracks = (): number[] => Array.from({ length: PLAYER_TRACKS }, (_, i) => i + 1);

function whole(d: Record<string, unknown>, k: string, max: number): number {
  const v = d[k];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > max) return invalid(`${k}: integer 1..${max} expected`);
  return v;
}

/** The tracks a request names: one track, one half (`haelfte`) or, with no address at all, the whole player. */
export function scopeOf(d: Record<string, unknown>): number[] {
  if (d.haelfte !== undefined) {
    if (d.track !== undefined) return invalid('haelfte cannot be combined with track');
    return halfTracks(whole(d, 'haelfte', HALVES));
  }
  return d.track === undefined ? allTracks() : [whole(d, 'track', PLAYER_TRACKS)];
}

/** The one track of a request that acts on a single track. */
export function oneTrackOf(d: Record<string, unknown>): number {
  return whole(d, 'track', PLAYER_TRACKS);
}

/** A block of tracks (the riser pads lie on one half of the player): the half of `track`, or `haelfte`. */
export function halfOf(d: Record<string, unknown>): 1 | 2 {
  if (d.haelfte === undefined) return halfOfTrack(whole(d, 'track', PLAYER_TRACKS));
  if (d.track !== undefined) return invalid('haelfte cannot be combined with track');
  return whole(d, 'haelfte', HALVES) as 1 | 2;
}
