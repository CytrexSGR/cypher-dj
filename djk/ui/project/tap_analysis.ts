// What the page and the agent see of a tapped point (GET /scope/samples): a triggered oscilloscope window that stands still on the pitch, a fine
// spectrum, the stereo picture and the levels, from the newest stereo samples. Pure (the ring reading is ui/areas/live/tap_ring.ts).
// Measured: peak, rms, correlation, width, spectrum, the samples of the window. Computed: the pitch (normalized autocorrelation) and with it where
// the window starts and how long it is. A struck sound (project/tap_struck.ts) is shown from its attack, held until the next one, without a note.
import { Buffer } from 'node:buffer';
import { StreifenAnalysator, fft } from './sound_measurement.ts';
import { RATE, DB_BODEN, STILLE_DB, LIVE_FRAMES } from './sound_contract.ts';
import { attacksOf, diesAway, isSteady, peakOf, tailOf, CHUNK, JUDGE_FRAMES } from './tap_struck.ts';
import { tonName } from '../public/production/pianoroll.js';

export const TAP_FRAMES = LIVE_FRAMES;   // the most the analysis looks at (0.34 s)
export const TAP_MIN_FRAMES = 2048;      // below this there is no picture yet
export const SCOPE_POINTS = 512;         // points of the window, whatever its length
export const VECTOR_POINTS = 1024;
const PITCH_FRAMES = 8192, FFT_SIZE = 16384;
const MIN_LAG = RATE / 2000, MAX_LAG = RATE / 25;   // 2000 Hz down to 25 Hz
const CLARITY = 0.6;                      // below this the signal has no pitch worth triggering on (noise, most drums)
const SPAN_MIN = 480, SPAN_FREE = 960;    // at least 10 ms of a pitched window, 20 ms of a free one
const SHAPE_POINTS = 128;
const HIT_SPAN = 4096;                    // 85 ms of a struck sound: the attack and its body
const HOLD_FRAMES = 1.5 * RATE;           // a hit is held this long when nothing as loud follows
const PREFER = 0.02;                      // the previous period wins over a shorter one only when it is this much clearer
const QUIET_END = 0.25;                   // below this share of the loudest a sample is quiet (gaps of a gated note)
const GAP = 480, REFILL = 4096;           // 10 ms of quiet are a gap, not a zero crossing; 85 ms after it the newest samples fill a window again
const LOW_TONE_HZ = 2030, LOW_SHARE = 0.2;   // below this much of the power under 2030 Hz a signal has no fundamental the pitch search could name

/** What one point keeps from picture to picture, so the window does not jump between octaves, equal crossings or the parts of a beat. */
export interface TapMemory { period: number | null; shape: Float32Array | null; hit: TapHit | null; struck: boolean }
export interface TapHit { at: number; peak: number; scope: TapScope }   // `at`: the frame counter where its attack started
export const newTapMemory = (): TapMemory => ({ period: null, shape: null, hit: null, struck: false });

export interface TapScope {
  hz: number | null; note: string | null; cents: number | null; clarity: number;
  periods: number | null; span_ms: number; points: number; scale: number; l: string; r: string;
}
export interface TapPicture {
  silent: boolean; peak_db: number; rms_db: number; scope: TapScope | null;
  stereo: { correlation: number; correlation_min: number; width_db: number; vector: string };
  spectrum: { hz: number[]; db: number[] };
}

// Period in samples of x by the normalized square difference function (McLeod): the first key maximum close to the highest one. A maximum near the
// previous period wins while it is clearly better, or shorter and nearly as good. null: no pitch, also for a tone above 2000 Hz.
export function periodOf(x: Float32Array, previous: number | null): { period: number; clarity: number } | null {
  const n = Math.min(x.length, FFT_SIZE / 2);
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[i];
  mean /= n;
  const y = new Float64Array(n), re = new Float64Array(FFT_SIZE), im = new Float64Array(FFT_SIZE);
  for (let i = 0; i < n; i++) re[i] = y[i] = x[i] - mean;
  fft(re, im);
  for (let k = 0; k < FFT_SIZE; k++) { re[k] = re[k] * re[k] + im[k] * im[k]; im[k] = 0; }
  let all = 0, low = 0;
  for (let k = 5; k <= FFT_SIZE / 2; k++) { all += re[k]; if (k * RATE / FFT_SIZE <= LOW_TONE_HZ) low += re[k]; }
  if (low < LOW_SHARE * all) return null;   // a tone above 2000 Hz: its multiples are as periodic and would name a note octaves too low
  fft(re, im);   // the power spectrum is real and even: the forward transform is the inverse times FFT_SIZE
  const maxLag = Math.min(Math.ceil(MAX_LAG), n >> 1);
  const nsdf = new Float64Array(maxLag + 2);
  let m = 2 * re[0] / FFT_SIZE;
  for (let t = 1; t <= maxLag + 1; t++) {
    m -= y[t - 1] * y[t - 1] + y[n - t] * y[n - t];
    nsdf[t] = m > 1e-12 ? 2 * re[t] / FFT_SIZE / m : 0;
  }
  const peaks: number[] = [];
  let t = 1;
  while (t <= maxLag && nsdf[t] > 0) t++;
  while (t <= maxLag) {
    while (t <= maxLag && nsdf[t] <= 0) t++;
    let best = 0;
    for (; t <= maxLag && nsdf[t] > 0; t++) if (best === 0 || nsdf[t] > nsdf[best]) best = t;
    if (best >= MIN_LAG && nsdf[best] >= nsdf[best - 1] && nsdf[best] >= nsdf[best + 1]) peaks.push(best);
  }
  let top = 0;
  for (const p of peaks) if (nsdf[p] > top) top = nsdf[p];
  if (top < CLARITY) return null;
  let at = peaks.find((p) => nsdf[p] >= 0.9 * top) as number;
  if (previous !== null) {
    const q = peaks.find((p) => Math.abs(p - previous) <= 0.03 * previous && nsdf[p] >= 0.85 * top);
    if (q !== undefined && (q < at || nsdf[q] > nsdf[at] + PREFER)) at = q;
  }
  const a = nsdf[at - 1], b = nsdf[at], c = nsdf[at + 1], d = a - 2 * b + c;
  return { period: at + (d < 0 ? 0.5 * (a - c) / d : 0), clarity: Math.min(1, b) };
}

const sampleAt = (x: Float32Array, t: number): number => {
  const i = Math.floor(t), f = t - i;
  return x[i] + (i + 1 < x.length ? f * (x[i + 1] - x[i]) : 0);
};

// Where a window of `span` samples of a signal with period `p` starts: the newest upward zero crossing of the fundamental that leaves room for the
// window (sub-sample, so the picture stands). A weak fundamental: the offset that looks most like the last picture.
export function triggerAt(x: Float32Array, p: number, span: number, shape: Float32Array | null): number {
  const n = x.length, latest = Math.max(0, n - span - 2), from = Math.max(0, latest - p);
  const len = Math.min(n, Math.round(Math.max(1, Math.round(Math.max(2048, 2 * p) / p)) * p));
  const w = 2 * Math.PI / p;
  let re = 0, im = 0, sq = 0;
  for (let i = n - len; i < n; i++) { re += x[i] * Math.cos(w * i); im -= x[i] * Math.sin(w * i); sq += x[i] * x[i]; }
  const amplitude = 2 * Math.hypot(re, im) / len;
  if (amplitude >= 0.2 * Math.sqrt(2 * sq / len)) {
    // x(i) = A cos(w i + phase): it crosses zero upwards where w i + phase = -pi/2
    const t0 = (-Math.PI / 2 - Math.atan2(im, re)) / w;
    const t = t0 + Math.floor((latest - t0) / p) * p;
    return Math.max(0, t);
  }
  if (shape) {
    const like = (t: number): number => {
      let s = 0;
      for (let k = 0; k < SHAPE_POINTS; k++) s += sampleAt(x, t + k * span / SHAPE_POINTS) * shape[k];
      return s;
    };
    let best = Math.floor(latest), score = -Infinity;
    for (let t = Math.ceil(from); t <= latest; t++) {
      const s = like(t);
      if (s > score) { score = s; best = t; }
    }
    if (best < 1) return best;
    const a = like(best - 1), c = like(best + 1), d = a - 2 * score + c;
    return best + (d < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / d)) : 0);
  }
  for (let t = Math.floor(latest); t > from && t > 0; t--) if (x[t - 1] < 0 && x[t] >= 0) return t - 1 + x[t - 1] / (x[t - 1] - x[t]);
  return latest;
}

const b64 = (a: Int8Array | Int16Array): string => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');

// The window of SCOPE_POINTS from sample `from` of l and r on, `span` samples long, as base64 int16 with its full scale.
function windowOf(l: Float32Array, r: Float32Array, from: number, span: number): { scale: number; l: string; r: string } {
  const vl = new Float64Array(SCOPE_POINTS), vr = new Float64Array(SCOPE_POINTS);
  let scale = 0;
  for (let i = 0; i < SCOPE_POINTS; i++) {
    const t = from + i * span / SCOPE_POINTS;
    vl[i] = sampleAt(l, t); vr[i] = sampleAt(r, t);
    scale = Math.max(scale, Math.abs(vl[i]), Math.abs(vr[i]));
  }
  scale = scale > 1e-9 ? scale : 1;
  const il = new Int16Array(SCOPE_POINTS), ir = new Int16Array(SCOPE_POINTS);
  for (let i = 0; i < SCOPE_POINTS; i++) { il[i] = Math.round(32767 * vl[i] / scale); ir[i] = Math.round(32767 * vr[i] / scale); }
  return { scale, l: b64(il), r: b64(ir) };
}

// A struck sound starting at sample `from`: the window has the attack an eighth from the left and carries no note.
function hitOf(l: Float32Array, r: Float32Array, from: number, frames: number): TapHit {
  const span = Math.min(HIT_SPAN, l.length - 2);
  const start = Math.max(0, Math.min(l.length - span - 2, from - span / 8));
  const w = windowOf(l, r, start, span);
  return { at: frames - l.length + from, peak: w.scale, scope: { hz: null, note: null, cents: null, clarity: 0, periods: null,
    span_ms: Math.round(span / RATE * 1e5) / 100, points: SCOPE_POINTS, ...w } };
}

// The hit to show while x is a struck sound, else null (then the running signal is shown). `frames`: frames written to the point so far.
function struckOf(l: Float32Array, r: Float32Array, x: Float32Array, memory: TapMemory, frames: number): TapHit | null {
  const held = memory.hit && frames - memory.hit.at <= HOLD_FRAMES ? memory.hit : null;
  const top = peakOf(x, 0, x.length);
  const attacks = attacksOf(x, Math.max(top, held?.peak ?? 0));
  const judged = attacks.find((a) => a + JUDGE_FRAMES <= x.length);
  if (judged !== undefined) return diesAway(x, judged) ? memory.hit = hitOf(l, r, judged, frames) : null;
  if (held && !isSteady(x)) return held;
  if (attacks.length) return memory.struck ? hitOf(l, r, attacks[0], frames) : null;   // too fresh to judge
  const tail = tailOf(x);
  return tail === null ? null : hitOf(l, r, tail, frames);
}

// Where the window of a sustained sound ends: at the newest sample, or, in the gap of a gated note and just after it (the new note does not fill a
// window yet), where the sound was last loud before that gap.
function loudEnd(x: Float32Array): number {
  const floor = QUIET_END * peakOf(x, 0, x.length);
  let quiet = 0, gapEnd = x.length;
  for (let i = x.length - 1; i >= 0; i--) {
    if (Math.abs(x[i]) >= floor) {
      if (quiet >= GAP) break;
      quiet = 0;
      gapEnd = i;
      if (x.length - gapEnd >= REFILL) return x.length;
    } else quiet++;
  }
  const start = gapEnd - quiet;
  return quiet >= GAP && start >= TAP_MIN_FRAMES ? start : x.length;
}

function monoOf(l: Float32Array, r: Float32Array): Float32Array {
  const x = new Float32Array(l.length);
  let sm = 0, sl = 0;
  for (let i = 0; i < l.length; i++) { x[i] = (l[i] + r[i]) / 2; sm += x[i] * x[i]; sl += l[i] * l[i]; }
  if (sm < sl / 16) x.set(l);   // the two sides cancel: trigger on the left one
  return x;
}

function scopeOf(l: Float32Array, r: Float32Array, whole: Float32Array, memory: TapMemory, wanted: number | null): TapScope {
  const end = loudEnd(whole), n = Math.min(end, PITCH_FRAMES), at = end - n;
  const x = whole.subarray(at, end);
  const pitch = periodOf(x, memory.period);
  let start: number, span: number, periods: number | null = null;
  if (pitch) {
    const p = pitch.period;
    periods = wanted ?? Math.max(2, Math.ceil(SPAN_MIN / p));
    periods = Math.max(1, Math.min(periods, Math.floor(n / 2 / p)));
    span = periods * p;
    start = triggerAt(x, p, span, memory.shape);
    memory.period = p;
  } else {   // no pitch: hold the loudest hit of the newest samples an eighth from the left
    span = Math.min(SPAN_FREE, n - 2);
    let hit = Math.max(0, n - 4096), best = -1;
    for (let i = hit; i < n; i++) if (Math.abs(x[i]) > best) { best = Math.abs(x[i]); hit = i; }
    start = Math.max(0, Math.min(n - span - 2, hit - span / 8));
    memory.period = null;
  }
  const shape = new Float32Array(SHAPE_POINTS);
  for (let k = 0; k < SHAPE_POINTS; k++) shape[k] = sampleAt(x, start + k * span / SHAPE_POINTS);
  memory.shape = shape;

  const hz = pitch ? RATE / pitch.period : null;
  const midi = hz === null ? null : 69 + 12 * Math.log2(hz / 440);
  return { hz: hz === null ? null : Math.round(hz * 100) / 100, note: midi === null ? null : tonName(Math.round(midi)),
    cents: midi === null ? null : Math.round(100 * (midi - Math.round(midi))), clarity: pitch ? Math.round(pitch.clarity * 1000) / 1000 : 0,
    periods, span_ms: Math.round(span / RATE * 1e5) / 100, points: SCOPE_POINTS, ...windowOf(l, r, at + start, span) };
}

// Vectorscope points of the last 4096 frames: x = side (R - L), y = mid (L + R), int8, as GET /analyse/live.
function vectorOf(l: Float32Array, r: Float32Array): string {
  const step = 4096 / VECTOR_POINTS, from = Math.max(0, l.length - 4096);
  const out = new Int8Array(2 * VECTOR_POINTS);
  const scale = (v: number): number => Math.round(127 * Math.max(-1, Math.min(1, v / Math.SQRT2)));
  for (let k = 0; k < VECTOR_POINTS; k++) {
    const i = from + k * step;
    if (i < l.length) { out[2 * k] = scale(r[i] - l[i]); out[2 * k + 1] = scale(l[i] + r[i]); }
  }
  return b64(out);
}

const round = (v: number): number => Math.round(v * 10) / 10;
const thousandth = (v: number): number => Math.round(v * 1000) / 1000;

/** The costly part (about 5 ms of a picture): the spectrum and the stereo numbers, with the analysis of the strips (project/sound_measurement.ts). */
export interface TapFine { correlation: number; correlation_min: number; width_db: number; spectrum: { hz: number[]; db: number[] } }
export function fineOf(l: Float32Array, r: Float32Array): TapFine {
  const n = l.length, both = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) { both[2 * i] = l[i]; both[2 * i + 1] = r[i]; }
  const a = new StreifenAnalysator(n);
  a.schiebe(both);
  const m = a.ende();
  return { correlation: thousandth(m.stereo.korrelation), correlation_min: thousandth(m.stereo.korrelation_min), width_db: round(m.stereo.breite_db),
    spectrum: { hz: m.spektrum.hz, db: m.spektrum.mittel_db.map(round) } };
}

/** l, r: the newest samples of the point, same length (TAP_MIN_FRAMES to TAP_FRAMES). `periods`: how many periods the window shows.
 *  `fine`: the spectrum part of an earlier moment to show again (null: measure it now). `frames`: frames written to the point so far, the clock a
 *  struck sound is held by. peak_db is the peak of what the window shows: of the held hit while one is shown. */
export function analyseTap(l: Float32Array, r: Float32Array, memory: TapMemory, periods: number | null = null, fine: TapFine | null = null,
  frames = 0): TapPicture {
  const n = l.length;
  let peak = 0, sq = 0;
  for (let i = 0; i < n; i++) { peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i])); sq += l[i] * l[i] + r[i] * r[i]; }
  const db = (v: number): number => (v > 0 ? Math.max(DB_BODEN, 20 * Math.log10(v)) : DB_BODEN);
  const silent = db(peak) <= STILLE_DB;
  let hit: TapHit | null = null, scope: TapScope | null = null;
  if (silent) { memory.period = null; memory.shape = null; memory.hit = null; memory.struck = false; }
  else {
    const x = monoOf(l, r);
    hit = struckOf(l, r, x, memory, frames);
    memory.struck = hit !== null;
    if (hit) { memory.period = null; memory.shape = null; scope = hit.scope; }
    else { memory.hit = null; scope = scopeOf(l, r, x, memory, periods); }
  }
  const f = fine ?? fineOf(l, r);
  return {
    silent, peak_db: round(db(hit ? hit.peak : peak)), rms_db: round(Math.max(DB_BODEN, 10 * Math.log10(Math.max(sq / (2 * n), 1e-20)))),
    scope,
    stereo: { correlation: f.correlation, correlation_min: f.correlation_min, width_db: f.width_db, vector: silent ? '' : vectorOf(l, r) },
    spectrum: f.spectrum,
  };
}
