// dark drum and bass with dub: 170 BPM, G minor with a flat second. Sub and low line always together, a growl in the gaps of the bass,
// two bar breaks cut anew every 8 bars, dub stabs with played echoes, valleys with the whole low end. Only music here; the rules live in ../model.ts.
// The sounds are those of the `marschbefehl` kit (djk-starter builds it from its own computed files).
import type { Drum, Piece, Written } from '../model.ts';

/** A bar written as `0@2 ~ 3@3 ~@2`: semitones above the root or a rest, `@` the length in sixteenths. */
const bar = (text: string): Written[] => {
  let step = 0;
  return text.split(' ').flatMap((token): Written[] => {
    const [what, length] = token.split('@'), len = Number(length ?? 1), at = step;
    step += len;
    return what === '~' ? [] : [[at, Number(what), len, at % 4 === 0 ? 1 : 0.85]];
  });
};
const figure = (...bars: string[]) => bars.map(bar);

const roll = figure('0@2 ~ 0 ~@2 0@2 ~ 0 ~@2 0 ~ -2@2', '0@2 ~ 0 ~@2 0@2 ~@4 3 ~ 1@2', '0@2 ~ 0 ~@2 0@2 ~ 0 ~@2 0 ~ -2@2', '0@2 ~ 1 ~@2 0@2 ~@4 -2@4');
const stairs = figure('0@3 ~ 0@2 ~@2 3@3 ~ 1@2 ~@2', '0@3 ~ 0@2 ~@4 -2@4 ~@2', '0@3 ~ 0@2 ~@2 3@3 ~ 5@2 ~@2', '1@3 ~ 1@2 ~@2 0@8');
const stamp = figure('0@6 ~@2 0@4 1@4', '0@6 ~@2 0@2 ~@6', '0@6 ~@2 0@4 1@4', '0@6 ~@2 3@2 ~@2 -2@4');
const deep = figure('0@6 ~@4 0@4 ~@2', '~@2 0@6 ~@4 0@4', '3@6 ~@4 3@4 ~@2', '~@2 -2@6 ~@4 0@4');

const drums = (...list: Drum[]) => list;
const backbeat = drums([0, 'bd:0', 1], [4, 'sd:2', 0.85], [10, 'bd:0', 0.95], [12, 'sd:2', 0.85]);
const open: Drum[] = [2, 6, 10, 14].map((s) => [s, 'oh:1', 0.22]);
const shaker: Drum[] = [3, 7, 11, 15].map((s) => [s, 'sh:1', 0.2]);
const ride: Drum[] = [2, 6, 10, 14].map((s) => [s, 'rd:1', 0.2]);

export const piece: Piece = {
  name: 'dub-dnb', bpm: 170,
  bassRoot: 31, stabRoot: 55, keyShifts: [0, -2, 2],
  scale: [0, 1, 2, 3, 5, 7, 8, 10],
  stabDegrees: [0, 0, 5, 7],                 // the stab graph plays a minor seventh: on i, iv and v
  lowDegrees: [0, 3, 5, 7, 10],
  dayBars: 160, introBars: 16,
  window: 8,                                 // a bar lasts 1.4 s: too short to check and write every bar
  kits: { 1: 'marschbefehl', 2: 'marschbefehl', 3: 'marschbefehl' },
  streams: { kick: 1, hat: 2, perc: 3, bass: 5, stab: 6 },
  instruments: {
    bass: { graph: 'glide-sub', knobs: { 1: 0, 2: 0.1, 3: 0.65, 5: 0.3, 6: 0.45, 7: 0.45, 9: 0.2, 11: 0.35, 12: 0.7 } },
    stab: { graph: 'stab', knobs: { 1: 0.125, 2: 0.4, 3: 0.3, 4: 0.3, 5: 0.45, 6: 0.3, 7: 0.55, 8: 0.3, 9: 0.15, 17: 0.2, 18: 0.333, 19: 0.4, 20: 0.2 } },
  },
  parts: [
    // the low line: the same notes as the sub, an octave up, so that the two are always together
    { name: 'low line', of: 'bass', stream: 7, up: 12, fader: -13, instrument: { graph: 'bass-reese', knobs: { 1: 0.45, 2: 0.4, 3: 0.25, 4: 0.55, 5: 0.15, 6: 0 } } },
    { name: 'growl', of: 'bass', stream: 9, up: 24, answer: true, fader: -10, instrument: { graph: 'formant-neuro-bass', knobs: { 1: 0.5, 2: 0.45, 3: 0.6 } } },
  ],
  faders: { kick: 0, hat: -4, perc: -9, bass: -9, stab: 2 },
  steps: { perc: [1, 3, 5, 7, 9, 11, 13, 15], stab: [2, 3, 5, 6, 9, 11, 14], low: [2, 6, 9, 14] },
  percSounds: ['rim:0', 'sh:0', 'cp:2', 'rim:0'], lowSounds: ['lt:1', 'mt:1', 'ht:1'],
  echoMin: 1,   // dub chords are always played into an echo
  bassOnKick: true, snares: ['sd:2'],
  kick: backbeat, kickFill: [...backbeat, [7, 'bd:0', 0.6], [14, 'sd:2', 0.35], [15, 'sd:2', 0.5]],
  hat: open,
  hatBusy: [...open, ...shaker],
  hatFill: [...open.slice(0, 3), [14, 'oh:1', 0.5]],
  hatDrop: [...ride, ...shaker],
  crash: [[0, 'cr:1', 0.42]],
  pan: { 'oh:1': 0.6, 'sh:1': 0.72, 'sh:0': 0.3, 'rd:1': 0.65, 'rim:0': 0.25, 'cp:2': 0.75, 'lt:1': 0.4, 'ht:1': 0.62 },
  // the roll is all that sounds in the last bars before the drop: the loudest snare of the kit, a clap and the kick on every beat
  roll: Array.from({ length: 16 }, (_, s): Drum[] => (s % 4 === 0 ? [[s, 'bd:0', 1.2], [s, 'sd:2', 1.5], [s, 'cp:2', 1.2]] : [[s, 'sd:2', 1.5]])).flat(),
  bass: roll[0], bassFill: bar('0@2 ~ 0 ~@2 0@2 ~@4 -2@2 1@2'),
  bassLines: [roll, stairs, stamp],
  answers: [
    [bar('~@10 0@2 ~ 0 -2@2'), bar('~@4 12 ~@3 0 ~ 0 ~ 3@2 1@2')],
    [bar('~@8 0@3 0@3 -2@2'), bar('~@4 3@2 ~@2 0 0 ~ 0 ~ -2 1 ~')],
    [bar('~@4 0 0 ~@4 3@2 1@2 0@2'), bar('~@8 12 ~ 0 0 ~ 0 -2@2')],
  ],
  breaks: { sounds: ['jfa:0', 'jfb:0', 'jbt:0', 'jfc:0'], slices: 32, gain: 0.7 },
  breakBars: 24,                             // 16 bars of break and 8 of build: at 170 BPM longer is only thin
  breakBass: deep,                           // the low end goes on under the break
  valley: { every: 32, from: 24, bars: 8, kick: drums([0, 'bd:0', 0.9], [8, 'sd:2', 0.6]), bass: deep, breakGain: 0.45 },
  stabCutoff: { dark: 350, bright: 1400, open: 3200 },
  dataGain: { perc: 0.8, stab: 1, low: 0.6 },
};
