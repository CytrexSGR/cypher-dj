// Measuring helpers of the wave extended tests: synthetic buffers and what is read back from them (frequency, level). Stereo interleaved float32 at 48 kHz.
import { fft, hann } from '../../wave/fft.ts';

export const SR = 48000;
export const sinus = (frames, hz, amp = 0.5, phase = 0) => {
  const d = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) d[2 * i] = d[2 * i + 1] = amp * Math.sin(2 * Math.PI * hz * i / SR + phase);
  return d;
};
/** Deterministic noise (an LCG, no Math.random) of amplitude `amp`, both channels alike. */
export const rauschen = (frames, amp = 0.5, samen = 12345) => {
  const d = new Float32Array(frames * 2);
  let z = samen >>> 0;
  for (let i = 0; i < frames; i++) { z = (Math.imul(z, 1664525) + 1013904223) >>> 0; d[2 * i] = d[2 * i + 1] = amp * ((z / 2 ** 32) * 2 - 1); }
  return d;
};
/** The frequency of the strongest component of the left channel in [von, von + n) (n a power of two), by a Hann FFT with parabolic interpolation. */
export function spitzenFrequenz(d, von, n = 16384) {
  const re = new Float64Array(n), im = new Float64Array(n), w = hann(n);
  for (let i = 0; i < n; i++) re[i] = d[2 * (von + i)] * w[i];
  fft(re, im);
  const m = new Float64Array(n / 2);
  let k = 1;
  for (let i = 0; i < n / 2; i++) { m[i] = Math.hypot(re[i], im[i]); if (m[i] > m[k]) k = i; }
  const a = Math.log(m[k - 1] + 1e-30), b = Math.log(m[k] + 1e-30), c = Math.log(m[k + 1] + 1e-30);
  const p = 0.5 * (a - c) / (a - 2 * b + c);
  return (k + p) * SR / n;
}
export const rms = (d, von, bis) => {
  let s = 0;
  for (let i = 2 * von; i < 2 * bis; i++) s += d[i] * d[i];
  return Math.sqrt(s / (2 * (bis - von)));
};
export const db = (x) => 20 * Math.log10(Math.max(x, 1e-12));
export function leseWavF32(datei, fs) {
  const b = fs.readFileSync(datei);
  let pos = 12;
  while (pos + 8 <= b.length) {
    const id = b.toString('latin1', pos, pos + 4), n = b.readUInt32LE(pos + 4);
    if (id === 'data') { const x = b.subarray(pos + 8, pos + 8 + n); return new Float32Array(x.buffer.slice(x.byteOffset, x.byteOffset + x.length)); }
    pos += 8 + n + (n & 1);
  }
  throw new Error('no data chunk');
}
