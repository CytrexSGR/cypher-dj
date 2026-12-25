// Cues and loops of a collection.nml file on our own beat grid (pure functions).
//
// Our hot cue is a position in beats of the grid. The analysis of a track maps every second of the file to a beat
// (material.json tempo_karte_quelle), so: beat = map(their_seconds - shift) - raster correction in beats.
import type { NmlCue } from './read.ts';
import type { Hotcue } from '../deck_operation.ts';

export type BeatMap = [number, number][];   // [source seconds, beat], ascending

/** The beat at a source second; before the first and behind the last entry the edge tempo continues. */
export function beatAt(map: BeatMap, s: number): number {
  let lo = 0, hi = map.length - 2;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (map[mid][0] <= s) lo = mid; else hi = mid - 1; }
  const [s0, q0] = map[lo], [s1, q1] = map[lo + 1];
  return q0 + (s - s0) * (q1 - q0) / (s1 - s0);
}

export const usableMap = (m: unknown): m is BeatMap => Array.isArray(m) && m.length >= 2 &&
  m.every((e, i) => Array.isArray(e) && Number.isFinite(e[0]) && Number.isFinite(e[1]) && (i === 0 || (e[0] > m[i - 1][0] && e[1] > m[i - 1][1])));

/** A position this close to a beat is meant to be on it (the shift has a spread of about 11 ms per track). */
export const SNAP_S = 0.030;
const LOOP_BEATS = [1, 2, 4, 8, 16, 32, 64];
const nearestLength = (beats: number): number => LOOP_BEATS.reduce((a, b) => (Math.abs(Math.log2(beats / b)) < Math.abs(Math.log2(beats / a)) ? b : a));

export interface Placed { sig: string; pad: number | null; grid: boolean; cue: Hotcue }

export const signature = (c: NmlCue): string => `${c.kind}:${Math.round(c.startMs)}:${c.pad ?? 0}`;

/** All cues of one track as hot cues. `rasterBeats` is the grid correction of this version of the track in beats. */
export function placeCues(cues: readonly NmlCue[], map: BeatMap, shiftS: number, rasterBeats = 0): Placed[] {
  const out: Placed[] = [];
  for (const c of cues) {
    if (c.kind === 'grid' && c.pad === null) continue;   // their grid marker, not a cue: our grid stays
    const s = c.startMs / 1000 - shiftS;
    let beat = beatAt(map, s);
    const perSecond = beatAt(map, s + 1) - beat;
    if (Math.abs(beat - Math.round(beat)) <= SNAP_S * perSecond) beat = Math.round(beat);
    const cue: Hotcue = { quell_beat: Math.round((beat - rasterBeats) * 1e4) / 1e4 + 0, art: 'shot' };
    if (c.kind === 'loop') {
      const beats = beatAt(map, s + c.lengthMs / 1000) - beatAt(map, s);
      if (beats >= 0.75) { cue.art = 'loop'; cue.laenge = nearestLength(beats); }   // shorter than a beat: kept as a cue
    }
    if (c.name) cue.name = c.name.slice(0, 40);
    out.push({ sig: signature(c), pad: c.pad, grid: c.kind === 'grid', cue });
  }
  return out;
}

const samePlace = (a: Hotcue, b: Hotcue): boolean => a.art === b.art && Math.abs(a.quell_beat - b.quell_beat) < 0.05;

/**
 * Puts the placed cues on empty pads only. A pad that holds something stays, also a suggestion of the analysis: it is on a pad only because the
 * person took it over. Cues of the other program keep their pad number if that pad is empty; the others take empty pads in the order of the track.
 * `done` holds what an earlier import already brought in: it never comes back, even when it was deleted here since.
 */
export function mergePads(own: Record<string, Hotcue>, placed: readonly Placed[], done: ReadonlySet<string>): { pads: Record<string, Hotcue>; added: number; seen: string[] } {
  const pads: Record<string, Hotcue> = { ...own };
  const empty = (nr: number): boolean => pads[String(nr)] === undefined;
  let added = 0;
  const seen: string[] = [];
  const there = (c: Hotcue): boolean => Object.values(pads).some((h) => samePlace(h, c));
  const put = (nr: number, c: Hotcue): void => { pads[String(nr)] = c; added++; };
  const fresh = placed.filter((p) => !done.has(p.sig));
  const later: Placed[] = [];
  // real cues with a pad first, then a grid marker that has one, then the rest by position
  for (const p of [...fresh].sort((a, b) => Number(a.grid) - Number(b.grid))) {
    seen.push(p.sig);
    if (there(p.cue)) continue;
    if (p.pad !== null && empty(p.pad)) put(p.pad, p.cue);
    else if (!p.grid) later.push(p);
  }
  for (const p of later.sort((a, b) => a.cue.quell_beat - b.cue.quell_beat)) {
    if (there(p.cue)) continue;
    const all = [1, 2, 3, 4, 5, 6, 7, 8];
    const nr = all.find(empty);
    if (nr !== undefined) put(nr, p.cue);
  }
  return { pads, added, seen };
}
