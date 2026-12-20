// Riser-Sampler timing (spec behaviour 5) and the pad layout: pure, no core, no project.
import test from 'node:test';
import assert from 'node:assert/strict';
import { riserZeitplan, RISER_REST_MIN_S, RISER_EINTRITT_MS, KeineUhrFehler } from '../riser/zeitplan.ts';
import { padZelle, riserZelle } from '../riser/storage.ts';

const uhr = { beat: 0, bpm: 120, empfangenMs: 0 };
const nah = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('a riser that fits: the word on the next bar, the riser its length before it, entry 0', () => {
  const p = riserZeitplan({ uhr, jetztMs: 0, rasterBeats: 4, riserFrames: 48000 });   // 1 s = 2 beats at 120 bpm
  assert.deepEqual(p, { wort_ab: 4, riser_ab: 2, riser: 'voll', einstieg_s: 0 });
});

test('a late press: the riser start lies in the past and the entry offset is how far into the riser the core comes in', () => {
  const p = riserZeitplan({ uhr, jetztMs: 1500, rasterBeats: 4, riserFrames: 48000 });   // beat 3, earliest start 3.16
  assert.equal(p.wort_ab, 4); assert.equal(p.riser_ab, 2); assert.equal(p.riser, 'spaet');
  nah(p.einstieg_s, (3 + 0.015 - 2) * 0.5);   // a late start is taken at the first block (RISER_EINTRITT_MS = 7.5 ms = 0.015 beat), not after the 80 ms lead
  assert.equal(RISER_EINTRITT_MS, 7.5);
});

test('the lead pushes the word to the next bar: then the whole riser fits again', () => {
  const p = riserZeitplan({ uhr, jetztMs: 1950, rasterBeats: 4, riserFrames: 48000 });   // beat 3.9 + 0.16 lead = 4.06 -> bar 8
  assert.deepEqual(p, { wort_ab: 8, riser_ab: 6, riser: 'voll', einstieg_s: 0 });
});

test('less than 50 ms of riser would remain: too late, no riser, the word alone', () => {
  const p = riserZeitplan({ uhr, jetztMs: 1880, rasterBeats: 4, riserFrames: 96000 });   // beat 3.76, earliest 3.92, 0.08 beats = 0.04 s to the word
  assert.deepEqual(p, { wort_ab: 4, riser_ab: null, riser: 'zu_spaet', einstieg_s: 0 });
  assert.equal(RISER_REST_MIN_S, 0.05);
  const knapp = riserZeitplan({ uhr, jetztMs: 1850, rasterBeats: 4, riserFrames: 96000 });   // beat 3.7, earliest 3.86: 0.14 beats = 0.07 s remain
  assert.equal(knapp.riser, 'spaet'); nah(knapp.einstieg_s, (3.715 - 0) * 0.5);   // the riser is 4 beats, R = 0
});

test('no riser (null frames) is keiner; no clock throws KeineUhrFehler', () => {
  assert.deepEqual(riserZeitplan({ uhr, jetztMs: 0, rasterBeats: 4, riserFrames: null }), { wort_ab: 4, riser_ab: null, riser: 'keiner', einstieg_s: 0 });
  assert.throws(() => riserZeitplan({ uhr: null, jetztMs: 0, rasterBeats: 4, riserFrames: 48000 }), KeineUhrFehler);
  assert.throws(() => riserZeitplan({ uhr: { ...uhr, bpm: 0 }, jetztMs: 0, rasterBeats: 4, riserFrames: 48000 }), KeineUhrFehler);
});

test('the clock extrapolates from the time the last /uhr arrived, and the tempo scales the length in beats', () => {
  const u = { beat: 8, bpm: 60, empfangenMs: 10000 };   // 1 beat = 1 s
  const p = riserZeitplan({ uhr: u, jetztMs: 10000, rasterBeats: 4, riserFrames: 96000 });   // 2 s = 2 beats; word at 12
  assert.deepEqual(p, { wort_ab: 12, riser_ab: 10, riser: 'voll', einstieg_s: 0 });
  const spaet = riserZeitplan({ uhr: u, jetztMs: 12000, rasterBeats: 4, riserFrames: 96000 });   // now beat 10, earliest 10.08: R = 10 is 0.08 s too early
  assert.equal(spaet.riser, 'spaet'); nah(spaet.einstieg_s, 0.0075, 1e-9);
});

test('pad layout: pads 1..8 on track 1, 9..16 on track 2, the riser two tracks to the right in the same row', () => {
  assert.deepEqual(padZelle(1), { spur: 1, zelle: 1 });
  assert.deepEqual(padZelle(8), { spur: 1, zelle: 8 });
  assert.deepEqual(padZelle(9), { spur: 2, zelle: 1 });
  assert.deepEqual(padZelle(16), { spur: 2, zelle: 8 });
  assert.deepEqual(riserZelle(1), { spur: 3, zelle: 1 });
  assert.deepEqual(riserZelle(12), { spur: 4, zelle: 4 });
  for (const bad of [0, 17, 1.5, NaN, '3']) assert.throws(() => padZelle(bad), (e) => e.grund === 'argument_ungueltig');
});
