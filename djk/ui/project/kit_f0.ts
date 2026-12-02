// Fundamental frequency of a drum one-shot (kick, tom, sub): the pitch the body settles on after the attack. Pure, no I/O except the sha cache key.
// A kick glides down for a long time (kit techno bd:0: 72 Hz at 10 ms, 52 Hz at 100 ms, 27 Hz at 600 ms), so "the" pitch is the one of the body window:
// kicks are read from 100 ms to 200 ms after the peak (earlier when the sound is shorter, never before 12 ms), toms and percussion from 15 ms to
// 85 ms (their sweep is short).
// Method: mono sum, normalised autocorrelation over that window, the first strong peak of the correlation (so a sub-octave of the true pitch is
// not taken), parabolic refinement.
// A sound that is noise (no clear correlation peak) answers f0 null.
import crypto from 'node:crypto';

export type F0Ergebnis = { f0: number | null; konfidenz: number };
export type F0Bereich = { min: number; max: number; versatzMs: number; fensterMs: number };
/** Search range per use: kicks and subs 30..200 Hz, toms up to 400 Hz. */
export const F0_KICK: F0Bereich = { min: 35, max: 200, versatzMs: 100, fensterMs: 100 };
export const F0_TOM: F0Bereich = { min: 60, max: 400, versatzMs: 15, fensterMs: 70 };
export const F0_KLAR = 0.6;   // correlation at or above this counts as a clear pitch

const cache = new Map<string, F0Ergebnis>();

/** `daten`: interleaved stereo float32 (the kit file layout); `kanaele` 2 by default. */
export function schaetzeF0(daten: Float32Array, rate: number, bereich: F0Bereich = F0_KICK, kanaele = 2): F0Ergebnis {
  const n = Math.floor(daten.length / kanaele);
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < kanaele; c++) s += daten[i * kanaele + c]; mono[i] = s / kanaele; }
  let spitze = 0, spitzeAt = 0;
  for (let i = 0; i < n; i++) { const a = Math.abs(mono[i]); if (a > spitze) { spitze = a; spitzeAt = i; } }
  if (spitze < 1e-4) return { f0: null, konfidenz: 0 };
  const minLag = Math.floor(rate / bereich.max), maxLag = Math.ceil(rate / bereich.min);
  const wunschLen = Math.round(rate * bereich.fensterMs / 1000);
  const frueh = spitzeAt + Math.round(rate * 0.012);
  const start = Math.max(frueh, Math.min(spitzeAt + Math.round(rate * bereich.versatzMs / 1000), n - wunschLen - maxLag - 1));
  const len = Math.min(wunschLen, n - start - maxLag - 1);
  if (len < maxLag * 2) return { f0: null, konfidenz: 0 };
  let e0 = 0;
  for (let i = 0; i < len; i++) e0 += mono[start + i] * mono[start + i];
  if (e0 <= 0) return { f0: null, konfidenz: 0 };
  const r = new Float64Array(maxLag + 2);
  for (let lag = Math.max(1, minLag - 1); lag <= maxLag + 1; lag++) {
    let s = 0, e1 = 0;
    for (let i = 0; i < len; i++) { const b = mono[start + i + lag]; s += mono[start + i] * b; e1 += b * b; }
    r[lag] = e1 > 0 ? s / Math.sqrt(e0 * e1) : 0;
  }
  // the highest correlation, then the earliest local maximum that reaches 90 % of it (guards against the sub-octave)
  let beste = 0;
  for (let lag = minLag; lag <= maxLag; lag++) if (r[lag] > beste) beste = r[lag];
  if (beste < 0.3) return { f0: null, konfidenz: Math.max(0, beste) };
  let lag0 = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (r[lag] >= 0.9 * beste && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) { lag0 = lag; break; }
  }
  if (lag0 < 0) return { f0: null, konfidenz: beste };
  const a = r[lag0 - 1], b = r[lag0], c = r[lag0 + 1], nenner = a - 2 * b + c;
  const delta = nenner < 0 ? 0.5 * (a - c) / nenner : 0;
  return { f0: rate / (lag0 + delta), konfidenz: b };
}

/** Like schaetzeF0, cached per sha256 of the sample bytes and the search range. */
export function schaetzeF0Gemerkt(daten: Float32Array, rate: number, bereich: F0Bereich = F0_KICK): F0Ergebnis {
  const sha = crypto.createHash('sha256').update(Buffer.from(daten.buffer, daten.byteOffset, daten.byteLength)).digest('hex');
  const key = `${sha}:${rate}:${bereich.min}-${bereich.max}-${bereich.versatzMs}-${bereich.fensterMs}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const e = schaetzeF0(daten, rate, bereich);
  cache.set(key, e);
  return e;
}
/** The body window of a sound that plays at rate `r` (a shift of 12*log2(r) semitones), seen on the ORIGINAL sample: the rendered window [t1,t2] after the
 * peak shows the original at [t1*r, t2*r]. The range is the one of the rendered pitch (the original sounds at 1/r of it). Measure the original with this
 * range and multiply the answer by r to get the pitch the render has in the unscaled window. */
export const bereichSkaliert = (b: F0Bereich, r: number): F0Bereich =>
  ({ min: b.min / r, max: b.max / r, versatzMs: b.versatzMs * r, fensterMs: b.fensterMs * r });
/** The pitch (Hz) a sound has in the window `bereich` of the render when it is shifted by `halbton` semitones: r * f0(original, window * r). */
export function f0Verschoben(daten: Float32Array, rate: number, bereich: F0Bereich, halbton: number): F0Ergebnis {
  const r = 2 ** (halbton / 12);
  const e = schaetzeF0Gemerkt(daten, rate, bereichSkaliert(bereich, r));
  return { f0: e.f0 === null ? null : e.f0 * r, konfidenz: e.konfidenz };
}

export const f0CacheGroesse = (): number => cache.size;

/** MIDI pitch (float) of a frequency: 69 = 440 Hz. */
export const midiVonHz = (hz: number): number => 69 + 12 * Math.log2(hz / 440);
