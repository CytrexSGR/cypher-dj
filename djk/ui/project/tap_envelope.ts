// Level over time of a tapped point, from the samples of the live tap (GET /scope/samples?env=<w>): one column per ENV_HOP frames of the write
// counter with the peak of each side and the peak of three bands (the louder side of each). Pure and without state: the filters are primed with the
// frames in front of the first column, so a run of requests gives the same columns as one long one.
import { Buffer } from 'node:buffer';
import { RATE } from './sound_contract.ts';

export const ENV_HOP = 480;                          // 10 ms
export const ENV_WARM = 1920;                        // 40 ms in front of the first column prime the filters
export const ENV_FIELDS = 5;                         // peak left, peak right, low, mid, high
export const ENV_LOW_HZ = 250, ENV_HIGH_HZ = 3000;   // the edges of the three bands, 4th order

export interface TapEnvelope { w: number; hop: number; n: number; data: string }

/** Frames to read for the columns behind `cursor` at write counter w, at most `max` (a counter that went back: everything). */
export const envelopeNeed = (w: number, cursor: number, max: number): number => (cursor > w ? max : Math.min(max, w - cursor + ENV_WARM));

/** A byte per level: half dB steps from -120 dBFS up to +7.5 dBFS. */
const code = (peak: number): number => (peak > 1e-6 ? Math.max(0, Math.min(255, Math.round((20 * Math.log10(peak) + 120) * 2))) : 0);

// One second-order section (direct form 1, Audio EQ Cookbook), for low pass or high pass.
function section(hz: number, q: number, high: boolean): (x: number) => number {
  const w = 2 * Math.PI * hz / RATE, cos = Math.cos(w), alpha = Math.sin(w) / (2 * q);
  const b1 = high ? -(1 + cos) : 1 - cos, b0 = Math.abs(b1) / 2, a0 = 1 + alpha, a1 = -2 * cos, a2 = 1 - alpha;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x) => {
    const y = (b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}
// A 4th order Butterworth edge: two sections.
function edge(hz: number, high: boolean): (x: number) => number {
  const a = section(hz, 0.5412, high), b = section(hz, 1.3066, high);
  return (x) => b(a(x));
}
const bands = (): ((x: number) => number)[] => {
  const low = edge(ENV_LOW_HZ, false), up = edge(ENV_LOW_HZ, true), down = edge(ENV_HIGH_HZ, false), high = edge(ENV_HIGH_HZ, true);
  return [low, (x) => down(up(x)), high];
};

/** l, r: the newest frames of the point, the last one is frame w - 1. The columns behind `cursor` that are whole in them. */
export function envelopeColumns(l: Float32Array, r: Float32Array, w: number, cursor: number): TapEnvelope {
  const start = w - l.length, from = cursor > w ? 0 : cursor;
  const first = Math.ceil(Math.max(start, from) / ENV_HOP) * ENV_HOP;
  const n = Math.max(0, Math.floor((w - first) / ENV_HOP));
  if (n === 0) return { w: from, hop: ENV_HOP, n: 0, data: '' };
  const out = new Uint8Array(n * ENV_FIELDS), sides = [l, r], filters = [bands(), bands()];
  const peaks = new Float64Array(ENV_FIELDS);
  const end = first - start + n * ENV_HOP;
  for (let i = Math.max(0, first - start - ENV_WARM); i < end; i++) {
    const at = i - (first - start);
    for (let s = 0; s < 2; s++) {
      const x = sides[s][i];
      for (let b = 0; b < 3; b++) {
        const v = Math.abs(filters[s][b](x));
        if (at >= 0 && v > peaks[2 + b]) peaks[2 + b] = v;
      }
      if (at >= 0 && Math.abs(x) > peaks[s]) peaks[s] = Math.abs(x);
    }
    if (at >= 0 && at % ENV_HOP === ENV_HOP - 1) {
      const c = (at + 1) / ENV_HOP - 1;
      for (let k = 0; k < ENV_FIELDS; k++) out[c * ENV_FIELDS + k] = code(peaks[k]);
      peaks.fill(0);
    }
  }
  return { w: first + n * ENV_HOP, hop: ENV_HOP, n, data: Buffer.from(out.buffer).toString('base64') };
}
