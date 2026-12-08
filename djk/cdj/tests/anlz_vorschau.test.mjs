// Preview waveforms of the ANLZ .DAT (plan task 6): maxSpalten, PWAV (400 columns, 5-bit height plus 3-bit whiteness), PWV2 (100 columns, 4-bit).
import test from 'node:test';
import assert from 'node:assert/strict';
import { maxSpalten, pwav, pwv2 } from '../anlz/wave.ts';

const rahmen = (n, f) => {
  const werte = new Float32Array(n * 3);
  const rms = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const [l, m, h] = f(i); werte.set([l, m, h], i * 3); rms.set([l / 2, m / 2, h / 2], i * 3); }
  return { werte, rms, rahmen: n };
};
const nutz = (s) => s.subarray(20);

test('maxSpalten: column i is the maximum over the frames overlapping [i n / c, (i + 1) n / c)', () => {
  const w = Float32Array.from([0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual([...maxSpalten(w, 1, 4)], [1, 3, 5, 7]);
  assert.deepEqual([...maxSpalten(w, 1, 8)], [...w]);
  assert.deepEqual([...maxSpalten(w, 1, 1)], [7]);
  // a boundary frame overlaps both neighbours: 3 frames over 2 columns, ranges [0,1.5) and [1.5,3)
  assert.deepEqual([...maxSpalten(Float32Array.from([1, 5, 2]), 1, 2)], [5, 5]);
  assert.deepEqual([...maxSpalten(Float32Array.from([9, 1, 2]), 1, 2)], [9, 2]);
  // fewer frames than columns: every column takes the frame it lies in
  assert.deepEqual([...maxSpalten(Float32Array.from([3, 8]), 1, 4)], [3, 3, 8, 8]);
  // no frames: all zero
  assert.deepEqual([...maxSpalten(new Float32Array(0), 3, 3)], [0, 0, 0, 0, 0, 0, 0, 0, 0]);
});

test('maxSpalten works per channel on interleaved data', () => {
  const w = Float32Array.from([1, 10, 100, 2, 20, 200, 3, 30, 300, 4, 40, 400]);
  assert.deepEqual([...maxSpalten(w, 3, 2)], [2, 20, 200, 4, 40, 400]);
  assert.equal(maxSpalten(w, 3, 2).length, 6);
});

test('PWAV has 400 columns and the section facts of the reference; PWV2 has 100', () => {
  const w = rahmen(3000, () => [0.5, 0.5, 0.5]);
  const a = pwav(w, 30);
  const b = pwv2(w, 30);
  assert.equal(a.subarray(0, 4).toString('latin1'), 'PWAV');
  assert.equal(a.length, 420);
  assert.equal(a.readUInt32BE(4), 20);
  assert.equal(a.readUInt32BE(8), 420);
  assert.equal(a.readUInt32BE(12), 400);
  assert.equal(a.readUInt32BE(16), 0x00010000);
  assert.equal(b.subarray(0, 4).toString('latin1'), 'PWV2');
  assert.equal(b.length, 120);
  assert.equal(b.readUInt32BE(8), 120);
  assert.equal(b.readUInt32BE(12), 100);
  assert.equal(b.readUInt32BE(16), 0x00010000);
});

test('a loud first half and silence after: heights near the maximum in the first half, 0 in the second', () => {
  const w = rahmen(3000, (i) => (i < 1500 ? [1, 1, 1] : [0, 0, 0]));
  const a = nutz(pwav(w, 30));
  const b = nutz(pwv2(w, 30));
  for (let i = 0; i < 200; i++) assert.ok((a[i] & 0x1f) >= 28, `PWAV column ${i} is ${a[i] & 0x1f}`);
  for (let i = 200; i < 400; i++) assert.equal(a[i], 0, `PWAV column ${i}`);
  for (let i = 0; i < 50; i++) assert.ok(b[i] >= 14, `PWV2 column ${i} is ${b[i]}`);
  for (let i = 50; i < 100; i++) assert.equal(b[i], 0, `PWV2 column ${i}`);
});

test('PWAV packs height in the low 5 bits and whiteness in the high 3; PWV2 has height only (4 bits, colour 0)', () => {
  const nurHoehen = nutz(pwav(rahmen(400, () => [0, 0, 1]), 4));
  const mitte = nutz(pwav(rahmen(400, () => [0.5, 0.5, 0.5]), 4));
  assert.equal(nurHoehen[0] & 0x1f, 31);
  assert.equal(mitte[0] & 0x1f, 16);
  const p = nutz(pwv2(rahmen(400, () => [0, 0, 1]), 4));
  for (const x of p) assert.equal(x, 15);
  for (const x of nutz(pwv2(rahmen(400, () => [0.3, 0.2, 0.1]), 4))) assert.ok(x <= 15);
});

test('PWAV whiteness is round(7 * rmsMax / peakMax) over the column window; 0 when the peak is 0 (plan rule, task 13 step 3)', () => {
  const mit = (peak, rmsFaktor) => {
    const w = rahmen(400, () => peak);
    for (let i = 0; i < w.rms.length; i++) w.rms[i] = w.werte[i] * rmsFaktor;
    return nutz(pwav(w, 4))[0];
  };
  assert.equal(mit([1, 0, 0], 0.5) >> 5, 4, 'peak 1, rms 0.5 is round(3.5) = 4');
  assert.equal(mit([0, 0, 1], 0.5) >> 5, 4, 'the band does not matter, only rms against peak');
  assert.equal(mit([1, 0, 0], 1) >> 5, 7, 'rms equal to the peak is the whitest');
  assert.equal(mit([1, 0, 0], 0) >> 5, 0, 'rms 0 has no whiteness');
  assert.equal(mit([0.5, 0.25, 0.1], 0.2) >> 5, Math.round((7 * 0.1) / 0.5), 'rmsMax is the largest band rms (0.1), peakMax the largest peak (0.5)');
  assert.equal(mit([0, 0, 0], 0.5), 0, 'a column whose peak is 0 is 0');
  // rms over the same window as the peaks: the loud rms frame and the loud peak frame sit in different columns
  const w = rahmen(800, (i) => (i < 400 ? [1, 0, 0] : [0, 0, 0]));
  for (let i = 0; i < 400; i++) w.rms[i * 3] = 1;
  const a = nutz(pwav(w, 8));
  assert.equal(a[0] >> 5, 7);
  assert.equal(a[399], 0);
});

test('values are clamped: peaks above 1 and below 0 do not overflow the packing', () => {
  const a = nutz(pwav(rahmen(100, () => [5, -3, 2]), 1));
  for (const x of a) assert.ok((x & 0x1f) === 31 && x >> 5 <= 7);
  assert.equal(pwav(rahmen(100, () => [5, -3, 2]), 1).length, 420);
});

test('an empty welle (no frames) writes flat sections of the full width', () => {
  const leer = { werte: new Float32Array(0), rms: new Float32Array(0), rahmen: 0 };
  assert.equal(pwav(leer, 0).length, 420);
  assert.ok(nutz(pwav(leer, 0)).every((x) => x === 0));
  assert.equal(pwv2(leer, 0).length, 120);
});

test('a spike is not lost in the reduction: one loud frame shows in its column', () => {
  const w = rahmen(10000, (i) => (i === 5000 ? [1, 1, 1] : [0, 0, 0]));
  const a = nutz(pwav(w, 100));
  assert.equal(a[200] & 0x1f, 31);
  assert.equal(a.filter((x) => x !== 0).length, 1);
});
