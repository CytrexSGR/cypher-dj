// Wave Editor extended, part view and processing (design docs/wave-editor-design.md §6.2 to §6.4): the spectrogram, time-stretch and pitch-shift through rubberband,
// the pre-verb through hall_render. Pure buffers, no project, no sound. A test that needs a program skips when it is missing (rubberband: CYPHERDJ_RUBBERBAND;
// hall_render: CYPHERDJ_HALL_RENDER or `djk/instruments/install.sh hall_render`).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pruefeOp, pruefeOps, wendeAn, abbildung, fensterAbbildung } from '../wave/core.ts';
import { wendeAnAsync } from '../wave/core_ext.ts';
import { dehnen, tonhoehe } from '../wave/dehnen.ts';
import { preverb } from '../wave/preverb.ts';
import { hallRenderPfad, rubberbandPfad } from '../wave/programme.ts';
import { spektrum, spektrumBytes, leseSpektrum, SPEKTRUM_FMIN, SPEKTRUM_FMAX } from '../wave/spectrum.ts';
import { SR, sinus, rauschen, spitzenFrequenz, rms, db } from './support/wave_ext_mess.mjs';

const hatRubberband = spawnSync(rubberbandPfad(), ['--version']).status === 0;
const hatHall = fs.existsSync(hallRenderPfad());
const ohneRb = hatRubberband ? false : 'rubberband is not installed';
const ohneHall = hatHall ? false : 'hall_render is not built (djk/instruments/install.sh hall_render)';
const zeileFuer = (hz, zeilen) => Math.floor(Math.log(hz / SPEKTRUM_FMIN) / Math.log(SPEKTRUM_FMAX / SPEKTRUM_FMIN) * zeilen);

// ---- spectrogram --------------------------------------------------------------------------------------------------------------------------------

test('spectrum: a full-scale sine sits at 0 dB in its own row, time and frequency are where they should be', () => {
  const s = spektrum(sinus(SR, 1000, 1), { von: 0, bis: SR }, 100, 256);
  assert.equal(s.zellen.length, 100 * 256);
  const k = 50, zeile = zeileFuer(1000, 256);
  let beste = 0;
  for (let r = 0; r < 256; r++) if (s.zellen[k * 256 + r] > s.zellen[k * 256 + beste]) beste = r;
  assert.ok(Math.abs(beste - zeile) <= 1, `strongest row ${beste}, the row of 1 kHz is ${zeile}`);
  assert.ok(s.zellen[k * 256 + beste] >= 250, `a full-scale sine reads about 0 dB (255), got ${s.zellen[k * 256 + beste]}`);
  assert.ok(s.zellen[k * 256 + zeileFuer(5000, 256)] < 60, 'far from the sine the level is low');
});

test('spectrum: two tones, silence and a tone in the second half only', () => {
  const zwei = sinus(SR, 440, 0.5), b = sinus(SR, 4400, 0.5);
  for (let i = 0; i < zwei.length; i++) zwei[i] += b[i];
  const s = spektrum(zwei, { von: 0, bis: SR }, 20, 200), zeilen = 200;
  for (const hz of [440, 4400]) assert.ok(s.zellen[10 * zeilen + zeileFuer(hz, zeilen)] > 200, `${hz} Hz is visible`);
  assert.ok(s.zellen[10 * zeilen + zeileFuer(1500, zeilen)] < 120, '1500 Hz is not');
  const still = spektrum(new Float32Array(SR * 2), { von: 0, bis: SR }, 10, 64);
  assert.ok(still.zellen.every((v) => v === 0), 'digital silence is 0 everywhere');
  const halb = new Float32Array(SR * 2);
  halb.set(sinus(SR / 2, 1000, 0.8), SR);                                  // the tone starts at the middle
  const h = spektrum(halb, { von: 0, bis: SR }, 40, 128), z = zeileFuer(1000, 128);
  assert.ok(h.zellen[5 * 128 + z] < 20 && h.zellen[35 * 128 + z] > 150, `quiet before, loud after: ${h.zellen[5 * 128 + z]} / ${h.zellen[35 * 128 + z]}`);
});

test('spectrum: a range, the DJKS v1 bytes read back, bad arguments are refused', () => {
  const d = sinus(SR, 2000, 0.5);
  const s = spektrum(d, { von: 12000, bis: 36000 }, 64, 100);
  const roh = spektrumBytes(s), g = leseSpektrum(roh);
  assert.deepEqual([g.spalten, g.zeilen, g.von, g.bis, g.fenster, g.fmin, g.fmax], [64, 100, 12000, 36000, 2048, 20, 20000]);
  assert.equal(g.hop, Math.round(24000 / 64));
  assert.equal(roh.length, 40 + 64 * 100);
  assert.deepEqual(Buffer.from(g.zellen), Buffer.from(s.zellen), 'the cells survive the round trip');
  assert.equal(roh.toString('latin1', 0, 4), 'DJKS');
  assert.deepEqual(Buffer.from(spektrumBytes(spektrum(d, { von: 12000, bis: 36000 }, 64, 100))), Buffer.from(roh), 'deterministic');
  assert.throws(() => spektrum(d, { von: 0, bis: SR }, 0, 100), (e) => e.grund === 'argument_ungueltig');
  assert.throws(() => spektrum(d, { von: 0, bis: SR }, 100, 1), (e) => e.grund === 'argument_ungueltig');
  assert.throws(() => spektrum(d, { von: 10, bis: SR + 1 }, 100, 100), (e) => e.grund === 'bereich_ausserhalb');
});

// ---- op shapes ----------------------------------------------------------------------------------------------------------------------------------

test('ops: shapes of dehnen, tonhoehe and preverb are checked; the sync runner points at the async one', () => {
  assert.deepEqual(pruefeOp({ op: 'dehnen', faktor: 1.5 }), { op: 'dehnen', faktor: 1.5 });
  for (const f of [0.2, 4.1, '2', NaN]) assert.throws(() => pruefeOp({ op: 'dehnen', faktor: f }), (e) => e.grund === 'argument_ungueltig', String(f));
  assert.throws(() => pruefeOp({ op: 'dehnen', faktor: 1.5, bereich: { von: 0, bis: 2 } }), (e) => e.grund === 'bereich_zu_kurz', 'range shorter than 4 frames');
  assert.deepEqual(pruefeOp({ op: 'tonhoehe', halbtoene: -3, cent: 20, formant: true }).halbtoene, -3);
  for (const o of [{ halbtoene: 25 }, { halbtoene: 0 }, { halbtoene: 1, cent: 101 }, { halbtoene: 1, formant: 'ja' }, { halbtoene: 1, extra: 1 }]) {
    assert.throws(() => pruefeOp({ op: 'tonhoehe', ...o }), (e) => e.grund === 'argument_ungueltig', JSON.stringify(o));
  }
  const gut = { op: 'preverb', einsatz: 48000, vorlauf_ms: 600, hall: { groesse_ms: 60, decay_s: 2.5, mix: 0.6 } };
  assert.equal(pruefeOp(gut).vorlauf_ms, 600);
  for (const m of [{ vorlauf_ms: 10 }, { vorlauf_ms: 5000 }, { einsatz: -1 }, { einsatz: 1.5 }, { hall: { groesse_ms: 60, decay_s: 2.5 } }, { hall: { ...gut.hall, mix: 2 } },
    { hall: { ...gut.hall, decay_s: 30 } }, { hall: { ...gut.hall, tief: 1 } }, { bereich: { von: 0, bis: 9 } }]) {
    assert.throws(() => pruefeOp({ ...gut, ...m }), (e) => e.grund === 'argument_ungueltig', JSON.stringify(m));
  }
  assert.throws(() => pruefeOps([gut], { warp: true }), (e) => e.grund === 'warp_an', 'frames move: refused on a warped clip');
  assert.doesNotThrow(() => pruefeOps([{ op: 'tonhoehe', halbtoene: 2 }], { warp: true }), 'pitch keeps every frame in place');
  assert.throws(() => wendeAn(new Float32Array(2000), [{ op: 'dehnen', faktor: 1.5 }]), (e) => e.grund === 'edit_op_async');
});

test('ops: frame maps of dehnen and preverb', () => {
  const m = abbildung({ op: 'dehnen', faktor: 2 }, 1000);
  assert.deepEqual([0, 100, 500, 1000].map(m), [0, 200, 1000, 2000]);
  const r = abbildung({ op: 'dehnen', faktor: 0.5, bereich: { von: 200, bis: 600 } }, 1000);
  assert.deepEqual([100, 200, 400, 600, 800].map(r), [100, 200, 300, 400, 600]);
  const p = abbildung({ op: 'preverb', einsatz: 100, vorlauf_ms: 10, hall: { groesse_ms: 40, decay_s: 1, mix: 1 } }, 5000);   // 10 ms = 480 frames, the buffer grows by 380
  assert.equal(p(0), 380);
  assert.deepEqual(fensterAbbildung({ op: 'dehnen', faktor: 2 }, 1000)({ von: 100, bis: 300 }), { von: 200, bis: 600 });
});

// ---- time-stretch and pitch ---------------------------------------------------------------------------------------------------------------------

test('dehnen: stretch 1.5 gives 1.5 times the length at the same pitch (measured)', { skip: ohneRb }, async () => {
  const d = sinus(2 * SR, 440, 0.5);
  const o = await dehnen(d, 1.5);
  assert.equal(o.length / 2, 3 * SR / 2 * 2, 'exactly 1.5 x 96000 frames');
  const f = spitzenFrequenz(o, 40000);
  assert.ok(Math.abs(f - 440) < 1.5, `pitch stays at 440 Hz, measured ${f.toFixed(2)} Hz`);
  const k = await dehnen(d, 0.5);
  assert.equal(k.length / 2, SR);
  assert.ok(Math.abs(spitzenFrequenz(k, 20000) - 440) < 1.5, 'compressing keeps the pitch too');
  const a = await dehnen(d, 1.5);
  assert.deepEqual(Buffer.from(a.buffer), Buffer.from(o.buffer), 'deterministic: the same input gives the same bytes');
});

test('dehnen: a range is stretched, the rest stays byte for byte, the joints do not click', { skip: ohneRb }, async () => {
  const d = sinus(2 * SR, 440, 0.5);
  const von = 24000, bis = 48000;
  const o = await dehnen(d, 2, { von, bis });
  assert.equal(o.length / 2, 2 * SR + (bis - von), 'the range doubles, the rest stays');
  assert.deepEqual(Buffer.from(o.buffer, 0, 8 * (von - 0)), Buffer.from(d.buffer, 0, 8 * von), 'before the range: unchanged');
  assert.deepEqual(Buffer.from(o.buffer, 8 * (bis + (bis - von)), 8 * (2 * SR - bis)), Buffer.from(d.buffer, 8 * bis, 8 * (2 * SR - bis)), 'behind the range: unchanged, shifted');
  let sprung = 0;
  for (let i = 1; i < o.length / 2; i++) sprung = Math.max(sprung, Math.abs(o[2 * i] - o[2 * i - 2]));
  assert.ok(sprung < 0.1, `no click: the largest step of a 440 Hz sine at 0.5 is 0.03, got ${sprung}`);
  await assert.rejects(dehnen(d, 2, { von: 0, bis: 100 }), (e) => e.grund === 'bereich_zu_kurz');
});

test('tonhoehe: +12 semitones doubles the frequency, -7 gives a fifth down, the length stays', { skip: ohneRb }, async () => {
  const d = sinus(2 * SR, 440, 0.5);
  const hoch = await tonhoehe(d, 12);
  assert.equal(hoch.length, d.length);
  const f1 = spitzenFrequenz(hoch, 40000);
  assert.ok(Math.abs(f1 - 880) < 3, `+12 st: 880 Hz, measured ${f1.toFixed(2)}`);
  const tief = await tonhoehe(d, -7);
  const f2 = spitzenFrequenz(tief, 40000), soll = 440 * 2 ** (-7 / 12);
  assert.ok(Math.abs(f2 - soll) < 2, `-7 st: ${soll.toFixed(1)} Hz, measured ${f2.toFixed(2)}`);
  const cent = await tonhoehe(d, 0, 50);
  assert.ok(Math.abs(spitzenFrequenz(cent, 40000) - 440 * 2 ** (0.5 / 12)) < 1.5, '+50 cents');
  const teil = await tonhoehe(d, 12, 0, false, { von: 48000, bis: 96000 });
  assert.equal(teil.length, d.length);
  assert.ok(Math.abs(spitzenFrequenz(teil, 0) - 440) < 1.5 && Math.abs(spitzenFrequenz(teil, 64000) - 880) < 3, 'only the range moves');
});

test('wendeAnAsync: a chain with a stretch maps frames and collects the texts', { skip: ohneRb }, async () => {
  const d = sinus(SR, 440, 0.5);
  const r = await wendeAnAsync(d, [{ op: 'gain', db: -6 }, { op: 'dehnen', faktor: 2 }, { op: 'normalisieren', art: 'spitze', ziel: -1 }]);
  assert.equal(r.daten.length / 2, 2 * SR);
  assert.equal(r.abbilden(1000), 2000);
  assert.ok(r.meldungen.some((m) => /stretched x2/.test(m)), r.meldungen.join('|'));
  let sp = 0;
  for (const v of r.daten) sp = Math.max(sp, Math.abs(v));
  assert.ok(Math.abs(db(sp) + 1) < 0.01, `the last op normalised the stretched audio: peak ${db(sp)} dB`);
});

// ---- pre-verb -----------------------------------------------------------------------------------------------------------------------------------

/** A quiet noise floor (-80 dBFS), then a burst of noise (0.3) from `einsatz`: the "word". */
function wort(frames, einsatz, laenge) {
  const d = rauschen(frames, 0.0001, 7);
  const b = rauschen(laenge, 0.3, 99);
  d.set(b, 2 * einsatz);
  return d;
}
const HALL = { groesse_ms: 60, decay_s: 2.5, mix: 0.8 };

test('preverb: the swell builds up before the onset, 20 dB over the dry input (measured)', { skip: ohneHall }, async () => {
  const einsatz = 2 * SR, d = wort(4 * SR, einsatz, SR / 2);
  const o = await preverb(d, einsatz, 600, HALL);
  assert.equal(o.length, d.length, 'room before the onset: the buffer keeps its length');
  const vor = (x) => rms(x, einsatz - 9600, einsatz);                       // the 200 ms before the onset
  const gewinn = db(vor(o)) - db(vor(d));
  assert.ok(gewinn >= 20, `RMS of the 200 ms before the onset is ${gewinn.toFixed(1)} dB over the dry input`);
  assert.ok(db(vor(o)) > -40, `and it is really audible: ${db(vor(o)).toFixed(1)} dBFS`);
  // it builds up: the last 100 ms before the onset are louder than the 100 ms that start 600 ms before
  const spaet = rms(o, einsatz - 4800, einsatz), frueh = rms(o, einsatz - 28800, einsatz - 24000);
  assert.ok(spaet > 2 * frueh, `rising: ${db(frueh).toFixed(1)} dB then ${db(spaet).toFixed(1)} dB`);
  assert.equal(o[2 * (einsatz - 28800 - 100)], d[2 * (einsatz - 28800 - 100)], 'before the swell: untouched');
  assert.deepEqual(Buffer.from(o.buffer, 8 * einsatz), Buffer.from(d.buffer, 8 * einsatz), 'from the onset on: untouched');
  const noch = await preverb(d, einsatz, 600, HALL);
  assert.deepEqual(Buffer.from(noch.buffer), Buffer.from(o.buffer), 'deterministic');
});

test('preverb: mix scales the swell, mix 0 changes nothing; size and decay change the sound', { skip: ohneHall }, async () => {
  const einsatz = SR, d = wort(3 * SR, einsatz, SR / 2);
  const laut = await preverb(d, einsatz, 500, { ...HALL, mix: 1 }), leise = await preverb(d, einsatz, 500, { ...HALL, mix: 0.25 });
  const pegel = (x) => rms(x, einsatz - 12000, einsatz);
  assert.ok(Math.abs((db(pegel(laut)) - db(pegel(leise))) - 12.04) < 0.5, `mix 1 vs 0.25 is 12 dB apart: ${(db(pegel(laut)) - db(pegel(leise))).toFixed(2)}`);
  const stumm = await preverb(d, einsatz, 500, { ...HALL, mix: 0 });
  assert.deepEqual(Buffer.from(stumm.buffer), Buffer.from(d.buffer), 'mix 0: the buffer is as it was');
  const kurz = await preverb(d, einsatz, 500, { ...HALL, decay_s: 0.3 });
  assert.notDeepEqual(Buffer.from(kurz.buffer), Buffer.from(laut.buffer), 'the decay is heard');
});

test('preverb: onset nearer to the start than the lead grows the buffer at the front; refused ranges', { skip: ohneHall }, async () => {
  const einsatz = 4800, d = wort(SR, einsatz, SR / 2);                       // 100 ms into the buffer, 600 ms of lead: 500 ms (24000 frames) missing
  const o = await preverb(d, einsatz, 600, HALL);
  assert.equal(o.length / 2, SR + 28800 - 4800);
  assert.equal(o.length / 2 - SR, 24000);
  const nach = einsatz + 24000;
  assert.deepEqual(Buffer.from(o.buffer, 8 * nach), Buffer.from(d.buffer, 8 * einsatz), 'the dry audio sits behind the new front part, byte for byte');
  assert.ok(db(rms(o, nach - 9600, nach)) - db(rms(wort(SR + 24000, nach, SR / 2), nach - 9600, nach)) >= 20, 'the swell is there');
  await assert.rejects(preverb(d, SR, 600, HALL), (e) => e.grund === 'bereich_ausserhalb');
  await assert.rejects(preverb(d, SR - 100, 600, HALL), (e) => e.grund === 'bereich_zu_kurz');
});
