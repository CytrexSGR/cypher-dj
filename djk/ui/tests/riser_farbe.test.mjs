// Riser-Sampler, character and tremolo through graph_render (spec docs/superpowers/specs/2026-12-19-riser-sampler.md, behaviour 2).
// A test that needs graph_render skips when it is missing (CYPHERDJ_GRAPH_RENDER or `djk/instruments/install.sh graph_render`).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fft, hann } from '../wave/fft.ts';
import { graphRenderPfad, hallRenderPfad } from '../wave/programme.ts';
import { WaveFehler } from '../wave/model.ts';
import { RISER_VORGABE, verbLaengeS, echoLaengeBeats } from '../riser/model.ts';
import { faerbe } from '../riser/farbe.ts';
import { rendereRiser } from '../riser/render.ts';
import { SR, rauschen, sinus, db } from './support/wave_ext_mess.mjs';

const ohneGraph = fs.existsSync(graphRenderPfad()) ? false : 'graph_render is not built (djk/instruments/install.sh graph_render)';
const ohneHall = fs.existsSync(hallRenderPfad()) ? false : 'hall_render is not built (djk/instruments/install.sh hall_render)';
const beide = ohneGraph || ohneHall;

/** Level of every 1 ms block of the left channel (the peak), in dB re `amp`. */
const huelle = (d, amp) => {
  const aus = [];
  for (let b = 0; b + 48 <= d.length / 2; b += 48) {
    let m = 0;
    for (let i = b; i < b + 48; i++) m = Math.max(m, Math.abs(d[2 * i]));
    aus.push(db(m / amp));
  }
  return aus;
};
const dips = (h, schwelle, von = 0, bis = h.length) => {
  let n = 0, drin = false;
  for (let i = von; i < bis; i++) { if (h[i] < schwelle) { if (!drin) n++; drin = true; } else drin = false; }
  return n;
};
/** Power of the left channel in [lo, hi) Hz of one 16384 frame Hann block starting at `von`. */
const band = (d, von, lo, hi) => {
  const n = 16384, re = new Float64Array(n), im = new Float64Array(n), w = hann(n);
  for (let i = 0; i < n; i++) re[i] = d[2 * (von + i)] * w[i];
  fft(re, im);
  let s = 0;
  for (let k = Math.ceil(lo * n / SR); k < Math.floor(hi * n / SR); k++) s += re[k] * re[k] + im[k] * im[k];
  return s;
};

test('voll without motion hands back the same array, and so does ping-pong (it is no tremolo)', async () => {
  const d = rauschen(SR / 4, 0.5, 11);
  assert.equal(await faerbe(d, { ...RISER_VORGABE }, 120), d);
  assert.equal(await faerbe(d, { ...RISER_VORGABE, art: 'echo', bewegung: true }, 120), d);
});

test('a missing graph_render is graph_render_fehlt (503), not a crash', async (t) => {
  const alt = process.env.CYPHERDJ_GRAPH_RENDER;
  process.env.CYPHERDJ_GRAPH_RENDER = '/nonexistent/graph_render';
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_GRAPH_RENDER; else process.env.CYPHERDJ_GRAPH_RENDER = alt; });
  await assert.rejects(() => faerbe(rauschen(SR / 4, 0.5, 11), { ...RISER_VORGABE, charakter: 'eng' }, 120),
    (x) => x instanceof WaveFehler && x.code === 503 && x.grund === 'graph_render_fehlt' && /installiere\.sh graph_render/.test(x.text));
});

test('eng: a band that opens towards the word (low end below 300 Hz 15 dB under the last quarter at the start)', { skip: ohneGraph }, async () => {
  const n = 2 * SR, d = rauschen(n, 0.3, 21);
  const y = await faerbe(d, { ...RISER_VORGABE, charakter: 'eng' }, 120);
  assert.equal(y.length, d.length);
  const erstes = band(y, Math.round(n * 0.125) - 8192, 20, 300), letztes = band(y, Math.round(n * 0.875) - 8192, 20, 300);
  const abstand = 10 * Math.log10(letztes / erstes);
  assert.ok(abstand >= 15, `the last quarter has ${abstand.toFixed(1)} dB more energy below 300 Hz than the first`);
  const hochErst = band(y, Math.round(n * 0.125) - 8192, 4000, 9000), hochLetzt = band(y, Math.round(n * 0.875) - 8192, 4000, 9000);
  assert.ok(hochLetzt > hochErst, 'the low-pass opens too: more energy at 4 to 9 kHz at the end');
});

test('breit: the chorus changes the swell, keeps its length, noise keeps its level within 4 dB below 8 kHz', { skip: ohneGraph }, async () => {
  const d = rauschen(SR, 0.3, 31);
  const y = await faerbe(d, { ...RISER_VORGABE, charakter: 'breit' }, 120);
  assert.equal(y.length, d.length);
  let diff = 0;
  for (let i = 0; i < d.length; i++) diff += (d[i] - y[i]) ** 2;
  assert.ok(Math.sqrt(diff) > 1, 'it sounds different');
  const pegel = 10 * Math.log10(band(y, 16384, 200, 8000) / band(d, 16384, 200, 8000));    // below the neutral low-pass at 12 kHz
  assert.ok(Math.abs(pegel) < 4, `level change ${pegel.toFixed(2)} dB between 200 Hz and 8 kHz`);
  let links = 0, rechts = 0;
  for (let i = 0; i < y.length; i += 2) { links += y[i] ** 2; rechts += y[i + 1] ** 2; }
  assert.ok(Math.abs(10 * Math.log10(links / rechts)) < 1, 'both sides stay balanced');
  let verschieden = 0;
  for (let i = 0; i < y.length; i += 2) if (Math.abs(y[i] - y[i + 1]) > 1e-4) verschieden++;
  assert.ok(verschieden > y.length / 4, 'the two sides differ: wide');
});

test('tremolo at 120 bpm on 1/16: the last beat has 4 dips deeper than 20 dB and the last dip ends on the word', { skip: ohneGraph }, async () => {
  const n = Math.round(2.5 * SR);                                            // 5 beats at 120 bpm
  const d = sinus(n, 1000, 0.5);
  const y = await faerbe(d, { ...RISER_VORGABE, art: 'verb', bewegung: true, raster: '1/16', gefuehl: 'gerade' }, 120);
  assert.equal(y.length, d.length);
  const h = huelle(y, 0.5), beat = 500, ende = h.length;                     // 500 blocks of 1 ms are one beat
  assert.equal(dips(h, -20, ende - beat, ende), 4, `dips deeper than 20 dB in the last beat: ${dips(h, -20, ende - beat, ende)}`);
  let letzter = -1;
  for (let i = ende - 1; i >= 0; i--) if (h[i] < -20) { letzter = i; break; }
  assert.ok(ende - 1 - letzter <= 10, `the last dip ends ${ende - 1 - letzter} ms before the last frame (the word)`);
  assert.ok(ende - 1 - letzter >= 1, 'and it ends before it, the swell does not end inside a dip');
  assert.ok(Math.min(...h.slice(0, 250)) > -3, 'the first half beat is still without dips');
  const roh = huelle(d, 0.5);
  assert.ok(Math.abs(roh[100]) < 0.5);
});

test('tremolo follows the grid: a triplet sixteenth gives 6 dips in the last beat', { skip: ohneGraph }, async () => {
  const n = Math.round(3 * SR), d = sinus(n, 1000, 0.5);                     // 6 beats
  const y = await faerbe(d, { ...RISER_VORGABE, bewegung: true, raster: '1/16', gefuehl: 'triole' }, 120);   // a pulse is 1/6 beat
  const h = huelle(y, 0.5);
  assert.equal(dips(h, -20, h.length - 500, h.length), 6);
  const d2 = await faerbe(d, { ...RISER_VORGABE, bewegung: true, raster: '1/8', gefuehl: 'gerade' }, 120);        // a pulse is half a beat
  assert.equal(dips(huelle(d2, 0.5), -20, h.length - 500, h.length), 2);
});

test('all six combinations of kind and character render to the length of the kind', { skip: beide }, async () => {
  const wort = rauschen(Math.round(0.4 * SR), 0.5, 77);
  for (const art of ['verb', 'echo']) for (const charakter of ['voll', 'eng', 'breit']) for (const bewegung of [false, true]) {
    const e = { ...RISER_VORGABE, art, charakter, bewegung, menge: 0.5, raster: '1/16', mix: 1 };
    const r = await rendereRiser(wort, e, 120);
    const soll = art === 'verb' ? Math.round(verbLaengeS(0.5) * SR) : Math.round(echoLaengeBeats(e) * 0.5 * SR);
    assert.ok(Math.abs(r.length / 2 - soll) <= 1, `${art} ${charakter} ${bewegung}: ${r.length / 2} frames, expected ${soll}`);
    assert.ok(r.every((v) => Number.isFinite(v)), `${art} ${charakter} ${bewegung}: finite`);
    assert.ok(r[0] === 0 && r[1] === 0, `${art} ${charakter} ${bewegung}: starts at 0`);
    let spitze = 0;
    for (const v of r) spitze = Math.max(spitze, Math.abs(v));
    assert.ok(spitze > 0.01, `${art} ${charakter} ${bewegung}: not silent`);
  }
});

test('motion acts per kind: the Pre-Verb tremolo gates the end, the echo gets ping-pong and no tremolo', { skip: beide }, async () => {
  const wort = rauschen(Math.round(0.4 * SR), 0.5, 78);
  const verb = { ...RISER_VORGABE, art: 'verb', menge: 1, mix: 1 };
  const glatt = await rendereRiser(wort, verb, 120), zerhackt = await rendereRiser(wort, { ...verb, bewegung: true }, 120);
  const letzteS = (d) => { let s = 0; const n = d.length / 2, von = n - SR / 2; for (let i = von; i < n - 200; i++) s += d[2 * i] ** 2; return s; };
  assert.ok(letzteS(zerhackt) < 0.8 * letzteS(glatt), 'the tremolo takes energy out of the last half second');
  const echo = { ...RISER_VORGABE, art: 'echo', menge: 0.5, mix: 1 };
  const e0 = await rendereRiser(wort, echo, 120), e1 = await rendereRiser(wort, { ...echo, bewegung: true }, 120);
  let linksRechtsGleich = true, linksRechtsAnders = false;
  for (let i = 0; i < e0.length; i += 2) if (e0[i] !== e0[i + 1]) linksRechtsGleich = false;
  for (let i = 0; i < e1.length; i += 2) if (e1[i] !== e1[i + 1]) linksRechtsAnders = true;
  assert.ok(linksRechtsGleich && linksRechtsAnders, 'ping-pong makes the sides differ, the plain echo does not');
});
