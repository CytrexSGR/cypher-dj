// Level over time of a tapped point (project/tap_envelope.ts): 10 ms columns aligned to the write counter, peaks of both sides and of three bands.
import test from 'node:test';
import assert from 'node:assert/strict';
import { envelopeColumns, envelopeNeed, ENV_HOP, ENV_WARM, ENV_FIELDS } from '../project/tap_envelope.ts';

const RATE = 48000;
const tone = (n, hz, amp, from = 0) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin(2 * Math.PI * hz * (from + i) / RATE));
const bytes = (e) => Uint8Array.from(Buffer.from(e.data, 'base64'));
const db = (v) => v / 2 - 120;
const column = (e, i) => Array.from(bytes(e).subarray(i * ENV_FIELDS, (i + 1) * ENV_FIELDS), db);

test('columns are whole hops of the write counter, the cursor is the end of the last one', () => {
  const l = tone(4000, 440, 0.5), r = tone(4000, 440, 0.25);
  const e = envelopeColumns(l, r, 10100, 0);
  assert.equal(e.hop, ENV_HOP);
  assert.equal(e.w % ENV_HOP, 0);
  assert.equal(e.w, Math.floor(10100 / ENV_HOP) * ENV_HOP);
  assert.equal(bytes(e).length, e.n * ENV_FIELDS);
  assert.equal(e.n, (e.w - Math.ceil((10100 - 4000) / ENV_HOP) * ENV_HOP) / ENV_HOP);
  // the next request starts where this one ended and repeats nothing
  const f = envelopeColumns(tone(4000, 440, 0.5), tone(4000, 440, 0.25), 11100, e.w);
  assert.equal(f.n, (Math.floor(11100 / ENV_HOP) * ENV_HOP - e.w) / ENV_HOP);
  assert.equal(envelopeColumns(l, r, 10100, e.w).n, 0);
});

test('left and right peaks in dB, the bands tell low from high', () => {
  const low = envelopeColumns(tone(9600, 80, 0.5), tone(9600, 80, 0.125), 9600, 0);
  const [pl, pr, lo, mid, hi] = column(low, low.n - 1);
  assert.ok(Math.abs(pl - -6) < 0.6 && Math.abs(pr - -18) < 0.6, `${pl} ${pr}`);
  assert.ok(Math.abs(lo - -6) < 1 && mid < lo - 20 && hi < lo - 60, `${lo} ${mid} ${hi}`);
  const high = envelopeColumns(tone(9600, 8000, 0.5), tone(9600, 8000, 0.5), 9600, 0);
  const x = column(high, high.n - 1);
  assert.ok(Math.abs(x[4] - -6) < 1 && x[2] < x[4] - 60, x.join(' '));
  const mitte = column(envelopeColumns(tone(9600, 900, 0.5), tone(9600, 900, 0.5), 9600, 0), 10);
  assert.ok(Math.abs(mitte[3] - -6) < 1.5 && mitte[2] < -30 && mitte[4] < -30, mitte.join(' '));
});

test('a run of requests gives the same columns as one request (the filters are primed with the frames before)', () => {
  const all = Float32Array.from({ length: 24000 }, (_, i) => (i % 6000 < 300 ? 0.8 : 0.01) * Math.sin(2 * Math.PI * 120 * i / RATE));
  const whole = envelopeColumns(all, all, 24000, 0);
  const parts = [];
  let w = 0, cursor = 0;
  for (const step of [5000, 2000, 1999, 7001, 8000]) {
    w += step;
    const need = envelopeNeed(w, cursor, 32768);
    const x = all.subarray(Math.max(0, w - need), w);
    const e = envelopeColumns(x, x, w, cursor);
    cursor = e.w;
    parts.push(...bytes(e));
  }
  assert.equal(parts.length, bytes(whole).length);
  const far = parts.reduce((m, v, i) => Math.max(m, Math.abs(v - bytes(whole)[i])), 0);
  assert.ok(far <= 1, `${far}`);   // half a dB step at most
});

test('need: the new frames plus the priming, never more than the ring gives; a counter that went back starts again', () => {
  assert.equal(envelopeNeed(48000, 47520, 31744), 48000 - 47520 + ENV_WARM);
  assert.equal(envelopeNeed(48000, 0, 31744), 31744);
  assert.equal(envelopeNeed(1000, 5000, 31744), 31744);
  const e = envelopeColumns(tone(2000, 440, 0.5), tone(2000, 440, 0.5), 2000, 90000);
  assert.ok(e.n > 0 && e.w <= 2000);
  assert.equal(envelopeColumns(new Float32Array(100), new Float32Array(100), 100, 0).n, 0);
});
