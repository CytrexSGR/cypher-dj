// What a Beat FX unit does to a sound on the beat grid: the MODEL behind its picture, read off core/src/beatfx.cpp and pinned to the real unit by
// tests/beat_fx_picture.test.mjs. Pure maths, no DOM. Levels are linear amplitudes relative to a hit of 1 (the dry sound), times are beats.
export const SPIRAL_ALLPASS_SAMPLES = 337;   // beatfx.h SPIRAL_AP: the all-pass in the Spiral feedback
const SAMPLE_RATE = 48000;
export const FLOOR = 10 ** (-36 / 20);       // the bottom of the level axis: repeats below are not drawn

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const frac = (x) => x - Math.floor(x);
const triangle = (p) => (p < 0.5 ? 2 * p : 2 - 2 * p);
const hz = (f) => (f >= 1000 ? `${(f / 1000).toFixed(1)} kHz` : `${Math.round(f)} Hz`);
export const beatText = (b) => (b === 0.25 ? '¼' : b === 0.5 ? '½' : String(b));
/** The effect types of a unit, as the core numbers them (beatfx.h Art) with the name of the first parameter. */
export const FX_ARTEN = [{ art: 1, name: 'ECHO', param1: 'FEEDBACK' }, { art: 2, name: 'FLANGER', param1: 'FEEDBACK' },
  { art: 3, name: 'PHASER', param1: 'RESONANCE' }, { art: 4, name: 'FILTER', param1: 'Q' },
  { art: 5, name: 'REVERB', param1: 'SIZE' }, { art: 6, name: 'DELAY', param1: 'TONE' },
  { art: 7, name: 'PING PONG', param1: 'FEEDBACK' }, { art: 8, name: 'TRANS', param1: 'DUTY' },
  { art: 9, name: 'ROLL', param1: '-' }, { art: 10, name: 'SLIP ROLL', param1: '-' }, { art: 11, name: 'VINYL BRAKE', param1: '-' },
  { art: 12, name: 'SPIRAL', param1: 'FEEDBACK' }];

/** The hit and its repeats up to `until` beats: [{beat, level, side ('L'|'R'|null), smear (beats)}]. ECHO, DELAY, PING PONG, SPIRAL, ROLL, SLIP ROLL;
 *  a repeat below the floor of the picture is left out. A Spiral repeat has passed the all-pass n-1 times: same gain, spread out in time. */
export function repeatsOf({ art, beats, wet, param1 }, until, { bpm = 128 } = {}) {
  const out = [{ beat: 0, level: 1, side: null, smear: 0 }];
  const feedback = art === 1 || art === 7 ? 0.9 * param1 : art === 12 ? 0.95 * param1 : art === 9 || art === 10 ? 1 : 0;
  const pass = (SPIRAL_ALLPASS_SAMPLES / SAMPLE_RATE) * (bpm / 60);
  for (let n = 1; n * beats <= until + 1e-9 && n <= 256; n++) {
    const level = wet * feedback ** (n - 1);
    if (!(level >= FLOOR)) break;
    out.push({ beat: n * beats, level, side: art === 7 ? (n % 2 ? 'L' : 'R') : null, smear: art === 12 ? (n - 1) * 3 * pass : 0 });
  }
  return out;
}

/** TRANS: the gain at the absolute beat (the dry share stays in the closed part). */
export function gateGain({ beats, wet, param1 }, beat) {
  const open = frac(beat / beats) < 0.1 + 0.8 * param1;
  return 1 - wet + (open ? wet : 0);
}

/** FILTER, FLANGER, PHASER: what the LFO moves at the absolute beat: {value, min, max, log, unit}. */
export function curveOf(art, beats, beat) {
  const p = frac(beat / beats);
  if (art === 4) return { value: 200 * 2 ** (5 * (0.5 - 0.5 * Math.cos(2 * Math.PI * p))), min: 200, max: 6400, log: true, unit: 'CUTOFF Hz' };
  if (art === 2) return { value: (48 + 192 * triangle(p)) / 48, min: 1, max: 5, log: false, unit: 'DELAY ms' };
  return { value: 300 * 2 ** (4 * triangle(p)), min: 300, max: 4800, log: true, unit: 'NOTCH SWEEP Hz' };
}

/** VINYL BRAKE: the playback speed `beat` beats after ON (1 = normal, 0 = stopped). */
export const vinylSpeed = (beats, beat) => Math.max(0, 1 - beat / beats);
/** REVERB: the tail of a hit, dB relative to the hit: the decay time T60 is the BEAT length. */
export const reverbDb = ({ beats, wet }, beat) => 20 * Math.log10(Math.max(wet, 1e-6)) - (60 * beat) / beats;

/** The beats a picture shows: two bars, or 4 or 8 when the effect length asks for it. Repeats need room for two of them, everything else for one length. */
export function spanBeats(beats, perBar, lengths = 2) {
  return [2, 4, 8].map((n) => n * perBar).find((s) => (lengths > 1 ? s > lengths * beats : s >= beats)) ?? 8 * perBar;
}

/** {kind, span, text, hits?, decay?} of one unit. state = {art, beats, wet, param1, an}. `text` says what the drawing means. */
export function beatFxModel(state, { perBar = 4, bpm = 128 } = {}) {
  const { art, beats, wet, param1 } = state;
  const span = spanBeats(beats, perBar, art === 1 || art === 6 || art === 7 || art === 12 ? 2 : 1);
  const len = `${beatText(beats)} beat${beats > 1 ? 's' : ''}`, pct = (x) => `${Math.round(x * 100)} %`;
  let m;
  if (art === 1 || art === 7 || art === 12) {
    const fb = (art === 12 ? 0.95 : 0.9) * param1;
    m = { kind: 'repeats', hits: repeatsOf(state, span, { bpm }),
      text: `computed: a hit on the 1 and its repeats every ${len}, each ${pct(fb)} of the one before, first one ${pct(wet)} (WET)`
        + (art === 7 ? ' · alternating left and right' : '') + (art === 12 ? ' · an all-pass smears them further each pass' : '') };
  } else if (art === 6) {
    m = { kind: 'repeats', hits: repeatsOf(state, span, { bpm }), text: `computed: one repeat after ${len} at ${pct(wet)} (WET), low-passed at ${hz(1000 * 2 ** (4.3 * param1))} (TONE)` };
  } else if (art === 8) {
    m = { kind: 'gate', text: `computed: gate on the beat grid, open for ${pct(0.1 + 0.8 * param1)} of every ${len} (DUTY), closed part at ${pct(1 - wet)}` };
  } else if (art === 9 || art === 10) {
    m = { kind: 'roll', hits: repeatsOf(state, span, { bpm }),
      text: `computed from the moment of ON: the first ${len} is taken${art === 10 ? ' (again after a change of BEAT)' : ''}, then repeated at ${pct(wet)} (WET) without decay` };
  } else if (art === 11) {
    m = { kind: 'vinyl', text: `computed from the moment of ON: the speed falls to a stop over ${len}, pitch with it` };
  } else if (art === 5) {
    m = { kind: 'decay', text: `computed: reverb tail of a hit, 60 dB down after ${len} (BEAT), size ${pct(param1)} · an envelope model, not the impulse response` };
  } else {
    const extra = art === 4 ? `Q ${(0.7 + param1 * 7.3).toFixed(1)}` : `${art === 2 ? 'feedback' : 'resonance'} ${pct(0.9 * param1)}`;
    m = { kind: 'curve', text: `computed: LFO with a period of ${len} on the beat grid, ${extra}, ${pct(wet)} WET` };
  }
  if (!state.an) m.text = `OFF: shown faded, what ON would do · ${m.text}`;
  return { ...m, span };
}

/** The measured envelope on the beat grid: `count` columns over `span` beats that start at a multiple of `span`, each the peak byte of the points that
 *  fall there. Only the last `span` beats count, so the sweep before shows right of the newest point. snap = a snapshot of scope/feed.js. */
export function envelopeColumns({ buf, cap, stride, head, step }, { beatAtHead, bpm, span, count }) {
  const out = new Array(count).fill(0);
  if (!cap || !head || !(bpm > 0)) return out;
  const perPoint = (step * bpm) / 60000;
  for (let i = Math.max(0, head - cap); i < head; i++) {
    const beat = beatAtHead - (head - 1 - i) * perPoint - 1e-9;
    if (beat < beatAtHead - span) continue;
    const col = clamp(Math.floor((frac(beat / span)) * count), 0, count - 1);
    out[col] = Math.max(out[col], buf[(i % cap) * stride]);
  }
  return out;
}
