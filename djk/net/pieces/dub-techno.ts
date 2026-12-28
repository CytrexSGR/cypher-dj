// dub techno: 128 BPM, A minor. Deep stab with played echoes, rolling low end, dry hats. Only music here; the rules live in ../model.ts.
import type { Drum, Piece, Written } from '../model.ts';

const four = (sound: string, gain: number): Drum[] => [0, 4, 8, 12].map((s) => [s, sound, gain]);
const offbeats: Drum[] = [2, 6, 10, 14].map((s) => [s, 'hh:0', 0.9]);
// rolling low end: the two sixteenths after every kick stay on the root, the bass never sits on the kick
const roll: Written[] = [[2, 0, 1, 0.9], [3, 0, 1, 0.6], [6, 0, 1, 0.9], [7, 0, 1, 0.6], [10, 0, 1, 0.9], [11, 0, 1, 0.6], [14, 0, 1, 0.9], [15, 0, 1, 0.65]];

export const piece: Piece = {
  name: 'dub-techno', bpm: 128,
  bassRoot: 33, stabRoot: 57, keyShifts: [0, -2, 3],
  scale: [0, 2, 3, 5, 7, 8, 10],
  stabDegrees: [0, 0, 5, 7],                 // the stab graph plays a minor seventh: diatonic on i, iv and v
  lowDegrees: [0, 3, 5, 7, 10],
  dayBars: 128, introBars: 16,
  window: 8,                                 // written every 4 bars, two bars before the generation line: a loaded computer moves nothing
  streams: { kick: 1, hat: 2, perc: 3, bass: 5, stab: 6 },
  instruments: {
    bass: { graph: 'glide-sub', knobs: { 1: 0, 2: 0.1, 3: 0.3, 5: 0.35, 6: 0.45, 7: 0.45, 9: 0.2, 11: 0.35, 12: 0.7 } },
    stab: { graph: 'stab', knobs: { 1: 0.125, 2: 0.4, 3: 0.3, 4: 0.3, 5: 0.45, 6: 0.3, 7: 0.55, 8: 0.3, 9: 0.15, 17: 0.2, 18: 0.333, 19: 0.4, 20: 0.2 } },
  },
  faders: { kick: 0, hat: -3, perc: -9, bass: -10, stab: 3 },
  steps: { perc: [1, 3, 5, 7, 9, 11, 13, 15, 2, 10].sort((a, b) => a - b), stab: [3, 6, 7, 10, 11, 14], low: [1, 5, 9, 13] },
  percSounds: ['rim:0', 'rim:2', 'bat_perc:1', 'bat_perc:3', 'sh:1'], lowSounds: ['lt:1', 'lt:3', 'mt:1'],
  kick: four('bd:1', 1), kickFill: [...four('bd:1', 1), [15, 'bd:1', 0.55]],
  hat: offbeats,
  hatBusy: [...offbeats, ...[3, 7, 11, 15].map((s): Drum => [s, 'hh:1', 0.3])],
  hatFill: [...offbeats.slice(0, 3), [14, 'oh:1', 0.6]],
  // after a drop the hats open up for 32 bars, and the drop itself lands with a crash
  hatDrop: [...offbeats.map(([step, , gain]): Drum => [step, 'oh:1', gain * 0.45]), ...[3, 7, 11, 15].map((s): Drum => [s, 'hh:1', 0.35])],
  crash: [[0, 'cr:0', 0.55]],
  // what stays of the lift: a quiet open hat over the closed one and the sixteenths
  hatAfter: [...offbeats, ...offbeats.map(([step]): Drum => [step, 'oh:1', 0.3]), ...[3, 7, 11, 15].map((s): Drum => [s, 'hh:1', 0.35])],
  pan: { 'hh:1': 0.72, 'hh:3': 0.3, 'oh:1': 0.6, 'rim:0': 0.25, 'rim:2': 0.75, 'bat_perc:1': 0.8, 'bat_perc:3': 0.2, 'sh:1': 0.7 },
  roll: Array.from({ length: 16 }, (_, s): Drum => [s, 'hh:1', 0.85]),
  bass: roll, bassFill: [...roll.slice(0, 6), [14, 0, 1, 0.9], [15, 10, 1, 0.7]],
  stabCutoff: { dark: 350, bright: 1400, open: 3200 },
  dataGain: { perc: 0.9, stab: 1, low: 0.7 },
};
