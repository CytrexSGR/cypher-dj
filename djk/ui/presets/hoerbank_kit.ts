// Hoerbank phrase of a drum kit, pure part: four bars of groove at 128 bpm that play every sound of the kit, with a fill at the end.
// The sounds come from the note list of the graph (the same rule as kit_notes of the breed program, src/drum_breed.rs), so a new
// kit needs no entry here. What a child of a breeding run differs in can be any sound of the kit: all of them have to be on the bench.
import { sha256 } from './vocabulary.ts';
import type { Phrase, PhraseNote } from './prelisten_source.ts';

/** the notes a `trommeln` kit answers with a sound of its own, and the ones only its 808 model has (boom, cowbell, clave) */
const KIT = [36, 38, 42, 46, 39, 37, 41, 45, 48, 49, 51];
const KIT_808 = [35, 56, 75];

interface Node { art?: unknown; modell?: unknown; [key: string]: unknown }

/** The notes of a drum kit graph, one per sound; null when the graph is no kit (one sound, or no drum graph at all). */
export function kitNotes(graph: unknown): number[] | null {
  const nodes = (graph as { knoten?: unknown } | null)?.knoten;
  if (!Array.isArray(nodes)) return null;
  const drums = (nodes as Node[]).find((n) => n.art === 'trommeln');
  if (drums) return drums.modell === 1 ? [...KIT, ...KIT_808] : [...KIT];
  for (const pads of (nodes as Node[]).filter((n) => n.art === 'notenwahl')) {
    const notes = [...new Set(Array.from({ length: 16 }, (_, i) => pads[`n${i + 1}`]).filter((n): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 127))];
    if (notes.length >= 3) return notes;
  }
  return null;
}

// [GM note of the sound, velocity, beats]: the groove by sound. A sound the kit does not have is left out.
const GROOVE: readonly [number, number, readonly number[]][] = [
  [36, 115, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]],   // kick
  [49, 100, [0]],                                          // crash on the one
  [38, 110, [1, 3, 9, 11, 13]],                            // snare on two and four
  [39, 110, [5, 7]],                                       // bar 2: the clap has the backbeat
  [42, 90, [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 12.5]],     // closed hat off the beat
  [46, 95, [7.5]],                                         // open hat
  [37, 100, [4.75, 6.75]],                                 // rim
  [51, 90, [8.5, 9.5, 10.5, 11.5]],                        // bar 3: ride
  [56, 95, [8.75, 10.75]],                                 // cowbell
  [75, 100, [9.75, 10.25]],                                // clave
  [35, 110, [13.5]],                                       // boom
  [48, 105, [14, 14.25]],                                  // the fill: high, mid, low tom, then the snare
  [45, 105, [14.5, 14.75]],
  [41, 110, [15, 15.25]],
  [38, 95, [15.5]],
  [38, 120, [15.75]],
];
/** 16th places the groove leaves free: each sound of a kit that is none of the above gets one */
const FREE = [1.75, 2.75, 5.75, 6.25, 8.25, 11.25, 3.75, 7.25, 0.75, 4.25, 9.25, 2.25, 1.25, 3.25, 5.25, 7.75];
const BEATS = 16, GATE = 0.25;

/** The phrase of a kit with these notes. A kit with its own pad notes gives its first sounds the places of kick, snare and hat it lacks. */
export function kitPhrase(notes: readonly number[]): Phrase {
  const known = new Set(GROOVE.map(([n]) => n));
  const own = notes.filter((n) => !known.has(n));
  const stand = new Map<number, number>();
  for (const [role, also] of [[36, 35], [38, 39], [42, 46]]) {
    if (!notes.includes(role) && !notes.includes(also) && own.length) stand.set(role, own.shift() as number);
  }
  const hits: PhraseNote[] = [];
  const play = (ton: number, vel: number, beat: number): void => { hits.push({ ton, beat, vel, laenge_beats: GATE }); };
  for (const [role, vel, beats] of GROOVE) {
    const ton = stand.get(role) ?? (notes.includes(role) ? role : null);
    if (ton !== null) for (const beat of beats) play(ton, vel, beat);
  }
  own.slice(0, FREE.length).forEach((ton, i) => play(ton, 105, FREE[i]));
  hits.sort((a, b) => a.beat - b.beat || a.ton - b.ton);
  return { loop: `hb-kit-${sha256(JSON.stringify(hits)).slice(0, 12)}`, bpm: 128, takte: BEATS / 4, beats: BEATS, noten: hits };
}
