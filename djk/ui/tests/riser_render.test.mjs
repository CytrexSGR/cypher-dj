// Riser-Sampler, Pre-Verb render of one slice (spec docs/superpowers/specs/2026-12-19-riser-sampler.md, behaviour 1 and 3).
// A test that needs hall_render skips when it is missing (CYPHERDJ_HALL_RENDER or `djk/instruments/install.sh hall_render`).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { preverb, preverbSwell } from '../wave/preverb.ts';
import { hallRenderPfad } from '../wave/programme.ts';
import {
  verbLaengeS, hallAusMenge, pruefeEinstellung, RISER_VORGABE, RiserFehler, RISER_MIN_FRAMES, EINBLENDE_FRAMES, AUSBLENDE_FRAMES, RISER_RASTER,
} from '../riser/model.ts';
import { rendereRiser } from '../riser/render.ts';
import { SR, rauschen, rms, db } from './support/wave_ext_mess.mjs';

const ohneHall = fs.existsSync(hallRenderPfad()) ? false : 'hall_render is not built (djk/instruments/install.sh hall_render)';
const abklingend = (frames, amp, tau, samen) => {
  const d = rauschen(frames, amp, samen);
  for (let i = 0; i < frames; i++) { const g = Math.exp(-i / tau); d[2 * i] *= g; d[2 * i + 1] *= g; }
  return d;
};
const sha = (f) => crypto.createHash('sha256').update(Buffer.from(f.buffer, f.byteOffset, f.byteLength)).digest('hex');

test('the Pre-Verb length follows 0.5 + 4.5 * x^1.3 seconds', () => {
  const soll = [[0, 0.5, 1e-9], [0.25, 1.24, 0.005], [0.5, 2.33, 0.005], [0.75, 3.60, 0.01], [1, 5.0, 1e-9]];
  for (const [x, s, tol] of soll) assert.ok(Math.abs(verbLaengeS(x) - s) <= tol, `menge ${x}: ${verbLaengeS(x)} vs ${s}`);
});

test('one knob drives decay, size and damping together', () => {
  assert.deepEqual(hallAusMenge(0), { decay_s: 0.5, groesse_ms: 40, highcut_hz: 12000, mix: 1 });
  const h = hallAusMenge(1);
  assert.equal(h.decay_s, 5); assert.equal(h.groesse_ms, 200); assert.equal(h.mix, 1);
  assert.ok(Math.abs(h.highcut_hz - 4000) <= 1, `highcut ${h.highcut_hz}`);
});

test('settings are checked: out of range and unknown keys are refused as argument_ungueltig', () => {
  assert.deepEqual(pruefeEinstellung(RISER_VORGABE), RISER_VORGABE);
  assert.deepEqual(RISER_RASTER, ['1/2', '1/4', '1/8', '1/16', '1/32', '1/64']);
  const refuse = (x) => assert.throws(() => pruefeEinstellung(x), (e) => e instanceof RiserFehler && e.code === 400 && e.grund === 'argument_ungueltig' && typeof e.text === 'string');
  refuse({ ...RISER_VORGABE, menge: 1.2 });
  refuse({ ...RISER_VORGABE, menge: -0.1 });
  refuse({ ...RISER_VORGABE, mix: 2 });
  refuse({ ...RISER_VORGABE, haus: 1 });
  refuse({ ...RISER_VORGABE, art: 'hall' });
  refuse({ ...RISER_VORGABE, raster: '1/3' });
  refuse({ ...RISER_VORGABE, bewegung: 1 });
  refuse(null);
});

test('the constants of the ends', () => {
  assert.equal(RISER_MIN_FRAMES, 960); assert.equal(EINBLENDE_FRAMES, 240); assert.equal(AUSBLENDE_FRAMES, 96);
});

test('preverb is byte-identical to before the swell was extracted', { skip: ohneHall }, async () => {
  const d = abklingend(24000, 0.5, 8000, 777);
  const o = await preverb(d, 100, 500, { groesse_ms: 60, decay_s: 1.5, mix: 0.6, highcut_hz: 8000 });
  assert.equal(o.length, 95800);
  assert.equal(sha(o), 'd9b6ed6a0a829f64f256f934e676e3e2a6b8464f7c7daf8b6e7f2ae35660429d');
});

test('rendereRiser: a Pre-Verb of the spec length that swells into the word', { skip: ohneHall }, async () => {
  const wort = abklingend(Math.round(0.4 * SR), 0.6, 4000, 99);
  const e = { ...RISER_VORGABE, menge: 0.5, mix: 0.7 };
  const r = await rendereRiser(wort, e, 120);
  const frames = Math.round(verbLaengeS(0.5) * SR);
  assert.ok(Math.abs(r.length / 2 - frames) <= 1, `length ${r.length / 2} frames, expected ${frames}`);
  const n = Math.round(0.1 * SR), ende = r.length / 2;
  const anstieg = db(rms(r, ende - n, ende)) - db(rms(r, 0, n));
  assert.ok(anstieg >= 12, `last 100 ms are ${anstieg.toFixed(1)} dB above the first 100 ms`);
  assert.ok(r[0] === 0 && r[1] === 0, "the first sample is 0");
  const roh = await preverbSwell(wort.slice(0, 2 * Math.min(wort.length / 2, frames)), frames, { ...hallAusMenge(0.5), pre_ms: 0 });
  assert.equal(roh.length, 2 * frames);
  let pr = 0, pRoh = 0;
  for (let i = 0; i < r.length; i++) pr = Math.max(pr, Math.abs(r[i]));
  for (let i = 0; i < roh.length; i++) pRoh = Math.max(pRoh, Math.abs(roh[i]));
  assert.ok(pr <= 0.7 * pRoh + 1e-6, `peak ${pr} vs 0.7 * ${pRoh}`);
  assert.ok(Math.abs(r[2 * (ende - 1)]) <= pr * 0.5, 'the last frame is faded');
});

test('rendereRiser: a slice under 20 ms gets no riser', async () => {
  const kurz = rauschen(Math.round(0.01 * SR), 0.5, 5);
  assert.equal(await rendereRiser(kurz, { ...RISER_VORGABE }, 120), null);
  assert.equal(await rendereRiser(new Float32Array(2 * (RISER_MIN_FRAMES - 1)), { ...RISER_VORGABE }, 120), null);
});

test('rendereRiser: a Reverse Echo longer than a cell (60 s) is refused zu_lang before anything is rendered', async () => {
  const wort = rauschen(Math.round(0.2 * SR), 0.5, 7);
  const lang = { ...RISER_VORGABE, art: 'echo', menge: 1, raster: '1/2', gefuehl: 'punktiert' };   // 14 steps of 3 beats: 42 beats = 63 s at 40 bpm
  await assert.rejects(() => rendereRiser(wort, lang, 40), (e) => e instanceof RiserFehler && e.code === 409 && e.grund === 'zu_lang' && typeof e.text === 'string');
  const knapp = await rendereRiser(wort, lang, 60);   // 42 s: fits
  assert.equal(knapp.length / 2, 14 * 3 * SR);
});
