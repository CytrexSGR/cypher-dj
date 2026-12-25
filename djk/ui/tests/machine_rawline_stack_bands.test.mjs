// RAWLINE housing, pages STACK and BANDS (Task 22): the knob table against rawline_vorgaben.py, the pure band functions (Generate [D21], history, axes,
// curve), the LFO form preview, and the two pages on the DOM stand-in: knob and selector writes, rings, status line, edge and centre drags, solo,
// Generate / Undo / Init / Redo, the meter hook. Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere } from './helpers/pages_mock.mjs';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const DSP = path.join(HIER, '..', '..', 'instruments', 'modular_dsp');
const naehe = (a, b, text) => assert.ok(Math.abs(a - b) < 1e-6, `${text ?? ''} ${a} vs ${b}`);
const warte = async () => { for (let i = 0; i < 12; i++) await new Promise((ok) => setImmediate(ok)); };

// the Python table as JSON (stdlib only; -I keeps the cwd and PYTHONPATH out, the module directory is added by hand)
const PY = JSON.parse(execFileSync('python3', ['-I', '-c', `
import sys, json
sys.path.insert(0, ${JSON.stringify(DSP)})
import rawline_vorgaben as v
print(json.dumps({"knoepfe": [list(k) for k in v.KNOEPFE], "optionen": {str(k): o for k, o in v.OPTIONEN.items()}, "gen": {k: list(x) for k,
  x in v.GENERATE_D21.items()},
  "sync": v.LFO_SYNC_BEATS, "stufen": v.LFO_STUFEN_D9, "ziele": [z[0] for z in v.ZIELE_D10], "ziel_mod2": v.ZIEL_MOD2_SIEBEN_D10[0]}))
`], { encoding: 'utf8' }));

let R, B, S, Sp;
const kontextVon = (start = {}) => {
  const werte = { ...start }, schreiben = [], lives = [];
  const k = { werte, schreiben, lives, pegel: null,
    wert: (nr) => werte[nr] ?? null, live: (nr, p) => lives.push([nr, p]),
    schreibe: async (m) => { schreiben.push({ ...m }); Object.assign(werte, Object.fromEntries(Object.entries(m).map(([a, b]) => [Number(a), b])));
      return { ok: true }; },
    baenderPegel: () => k.pegel };
  return k;
};
const neueWurzel = () => document.createElement('div');
const alle = (w, s) => w.querySelectorAll(s);
const eins = (w, s) => w.querySelectorAll(s)[0];

before(async () => {
  installiere({});
  R = await import('../public/maschine/rawline_controls.js');
  B = await import('../public/maschine/rawline_bands.js');
  S = await import('../public/maschine/rawline_stack.js');
  Sp = await import('../public/maschine/rawline_pages.js');
});

// ---------- the table ----------
test('there is ONE knob table: the page view is derived from rawline_knoepfe.js (same rows, same stage names, same maths)', async () => {
  const K = await import('../public/maschine/rawline_knoepfe.js');
  assert.equal(R.RAWLINE_OPTIONEN, K.RW_OPTIONEN, 'the very same stage names');
  assert.deepEqual(R.RAWLINE_KNOEPFE.map((k) => k.nr), K.RW_KNOEPFE.map((z) => z[0]));
  for (const z of K.RW_KNOEPFE) {
    for (const p of [0, 0.25, 0.5, 1]) { naehe(R.wertVon(z[0], p), K.wertVon(z, p), `k${z[0]} value at ${p}`); }
    naehe(R.vorgabePos(z[0]), K.vorgabePos(z), `k${z[0]} default position`);
  }
});

test('the JS knob table is the table of rawline_vorgaben.py, row by row; the stage names match', () => {
  assert.equal(R.RAWLINE_KNOEPFE.length, PY.knoepfe.length);
  PY.knoepfe.forEach(([nr, id, name, lo, hi, log, vorgabe, , stufen], i) => {
    const j = R.RAWLINE_KNOEPFE[i];
    assert.deepEqual([j.nr, j.id, j.name, j.lo, j.hi, j.log, j.stufen], [nr, id, name, lo, hi, log === 1, stufen], `row k${nr}`);
    naehe(j.vorgabe, vorgabe, `default k${nr}`);
  });
  for (const [nr, opt] of Object.entries(PY.optionen)) assert.deepEqual(R.RAWLINE_OPTIONEN[nr], opt, `options of k${nr}`);
  assert.deepEqual(R.LFO_SYNC_BEATS, PY.sync);
  assert.deepEqual(R.FORM_STUFEN, PY.stufen);
  assert.deepEqual(R.LFO_ZIELE[0], PY.ziele); assert.equal(R.LFO_ZIELE[1][7], PY.ziel_mod2);
  assert.deepEqual(B.GENERATE_D21.charakter, PY.gen.charakter); assert.deepEqual(B.GENERATE_D21.antrieb_db, PY.gen.antrieb_db);
  assert.deepEqual(B.GENERATE_D21.gain_db, PY.gen.gain_db); assert.deepEqual(B.GENERATE_D21.resonator, PY.gen.resonator);
});

test('position <-> value: linear, log and stepped knobs; stepped knobs sit on i/(n-1)', () => {
  naehe(R.positionVon(59, 0), 0.5); naehe(R.positionVon(59, -15), 0); naehe(R.wertVon(59, 1), 15);
  naehe(R.wertVon(32, 0), 20); naehe(R.wertVon(32, 1), 1000); naehe(R.positionVon(62, 748), Math.log(748 / 62) / Math.log(1000 / 62));
  naehe(R.wertVon(62, R.positionVon(62, 748)), 748);
  assert.equal(R.wertVon(21, 0), 1); assert.equal(R.wertVon(21, 1), 7); naehe(R.positionVon(21, 4), 0.5);
  assert.equal(R.wertVon(28, R.positionVon(28, 7)), 7);
  assert.equal(R.wertText(28, R.positionVon(28, 7)), '1/8.');
  assert.equal(R.wertText(44, R.stufenPos(1, 8)), 'Cutoff');
  assert.equal(R.wertText(19, R.positionVon(19, 12)), '+12 st');
  assert.equal(R.wertText(38, 3 / 7, true), '1/4', 'the rate shows a division when sync is on');
  assert.match(R.wertText(34, R.positionVon(34, 4300)), /4\.30 kHz/);
});

// ---------- the form preview ----------
test('LFO forms: the formulas of spec 2.6, mirror = time reversal', () => {
  naehe(R.formWert(5, 0), -1); naehe(R.formWert(5, 0.25), -1 + 2 * (1 - 0.25)); naehe(R.formWert(5, 0.5), 1); naehe(R.formWert(5, 0.9), 1);   // duck
  naehe(R.formWert(6, 0), 1, 'duck soft starts at +1 (no click) and ramps into the duck curve'); naehe(R.formWert(6, 0.02), R.formWert(5, 0.02));
  assert.ok(R.formWert(6, 0.01) < 1 && R.formWert(6, 0.01) > R.formWert(5, 0.01)); naehe(R.formWert(6, 0.25), R.formWert(5, 0.25));
  naehe(R.formWert(7, 0.1), 1); naehe(R.formWert(7, 0.2), -1); naehe(R.formWert(7, 0.6), 1);   // chop 4: four per period
  naehe(R.formWert(8, 0), 1); naehe(R.formWert(8, 0.125), 0); naehe(R.formWert(8, 0.25 + 0.01), 1 - 2 * 0.04);
  naehe(R.formWert(9, 0), -1); naehe(R.formWert(9, 1), 1); naehe(R.formWert(9, 0.5), -0.5);   // curve
  naehe(R.formWert(2, 0.25), -0.5); naehe(R.formWert(2, 0.25, true), 0.5);   // saw, mirrored
  naehe(R.formWert(0, 0.25), 1); naehe(R.formWert(1, 0.5), 1); naehe(R.formWert(3, 0.75), -1);
  assert.equal(S.formPunkte(5).length, 64);
});

// ---------- Generate, Init, history ----------
test('baenderZufall: same seed same values, another seed other values, inside [D21]', () => {
  assert.deepEqual(B.baenderZufall(7), B.baenderZufall(7));
  assert.notDeepEqual(B.baenderZufall(7), B.baenderZufall(8));
  assert.deepEqual(Object.keys(B.baenderZufall(1)).map(Number).sort((a, b) => a - b), [52, 53, 56, 57, 58, 59, 60, 61]);
  let min = Infinity, max = -Infinity;
  for (let s = 1; s <= 300; s++) {
    const g = B.baenderZufall(s);
    assert.ok(g[52] >= 0 && g[52] <= 0.7 && g[53] >= 0 && g[53] <= 1);
    for (const k of [56, 57, 58]) assert.ok(g[k] >= 0 && g[k] <= 30, `drive ${g[k]}`);
    for (const k of [59, 60, 61]) { assert.ok(g[k] >= -9 && g[k] <= 9, `gain ${g[k]}`); min = Math.min(min, g[k]); max = Math.max(max, g[k]); }
  }
  assert.ok(min < -8 && max > 8, 'the draw covers the range');
});

test('Init is the table default of every band value; the history steps back and forth and drops the redo branch on a new step', () => {
  const i = B.baenderInit();
  assert.deepEqual(Object.keys(i).map(Number), B.BAND_KNOEPFE);
  for (const nr of B.BAND_KNOEPFE) naehe(i[nr], R.RAWLINE_K[nr].vorgabe);
  const v = B.baenderVerlauf({ 59: 0 });
  assert.equal(v.kannUndo(), false); assert.equal(v.kannRedo(), false);
  assert.equal(v.push({ 59: 1 }), true); assert.equal(v.push({ 59: 1 }), false, 'the same state is no step');
  v.push({ 59: 2 });
  assert.deepEqual(v.undo(), { 59: 1 }); assert.deepEqual(v.undo(), { 59: 0 }); assert.equal(v.kannUndo(), false);
  assert.deepEqual(v.redo(), { 59: 1 }); assert.equal(v.kannRedo(), true);
  v.push({ 59: 5 });
  assert.equal(v.kannRedo(), false, 'a new step drops the redo branch');
  for (let n = 0; n < 100; n++) v.push({ 59: 10 + n });
  assert.ok(v.laenge() <= 60, 'the history is capped');
});

// ---------- the graph laws ----------
test('graph axes, band centres and weights', () => {
  naehe(B.xVonHz(20), 0); naehe(B.xVonHz(20000), B.GRAPH_BREITE); naehe(B.hzVonX(B.xVonHz(748)), 748);
  naehe(B.yVonDb(15), 0); naehe(B.yVonDb(-15), B.GRAPH_HOEHE); naehe(B.yVonDb(0), B.GRAPH_HOEHE / 2); naehe(B.dbVonY(B.yVonDb(7.5)), 7.5);
  const m = B.bandMitten(748, 2100);
  naehe(m[0], Math.sqrt(20 * 748)); naehe(m[1], Math.sqrt(748 * 2100)); naehe(m[2], Math.sqrt(2100 * 20000));
  for (const hz of [30, 300, 748, 1200, 2100, 8000]) naehe(B.bandGewichte(hz, 748, 2100).reduce((a, b) => a + b), 1, `weights at ${hz}`);
  const flach = B.bandKurve([0, 0, 0], 748, 2100);
  assert.ok(flach.every(([, y]) => Math.abs(y - B.GRAPH_HOEHE / 2) < 1e-9), 'zero gains give a flat curve');
  const hoch = B.bandKurve([0, 0, 12], 748, 2100);
  assert.ok(hoch.at(-1)[1] < hoch[0][1], 'a raised high band lifts the right end');
});

// ---------- STACK ----------
test('STACK: every knob of its sections is there with the right readout; the registry builds both pages', () => {
  const k = kontextVon(), w = neueWurzel();
  const seite = Sp.RAWLINE_SEITEN.stack(w, k);
  for (const nr of [18, 19, 20, 21, 22, 27, 28, 29, 30, 32, 33, 34, 35, 36, 37, ...Array.from({ length: 14 }, (_, i) => 38 + i)]) {
    assert.equal(alle(w, `[data-regler="k${nr}"]`).length, 1, `k${nr}`);
  }
  assert.equal(alle(w, '[data-sektion]').map((s) => s.dataset.sektion).join(), 'layer,unison,echo,amp,mod1,mod2');
  assert.equal(alle(w, '[data-regler="k28"] select')[0].value, '7', 'echo time defaults to the 1/8 dotted stage 7');
  assert.equal(alle(w, '[data-regler="k34"] .rl-wert')[0].textContent, '4.30 kHz');
  assert.equal(alle(w, '[data-regler="k36"] .rl-wert')[0].textContent, '3.00 s');
  assert.equal(typeof Sp.RAWLINE_SEITEN.bands, 'function');
  assert.deepEqual(Sp.RAWLINE_SEITEN_NAMEN, ['voice', 'stack', 'bands']);
  seite.schliesse();
});

test('STACK: a selector writes i/(n-1), a knob writes once when the gesture ends, a double click writes the default', async () => {
  const k = kontextVon(), w = neueWurzel();
  S.baueStackSeite(w, k);
  const wahl = alle(w, '[data-regler="k41"] select')[0];
  wahl.value = '5'; wahl.dispatch('change'); await warte();
  assert.deepEqual(k.schreiben, [{ 41: 5 / 9 }]);
  assert.deepEqual(k.lives.at(-1), [41, 5 / 9]);
  k.schreiben.length = 0;
  const kn = alle(w, '[data-regler="k19"] .knopf')[0];
  kn.dispatch('pointerdown', { clientY: 200, pointerId: 1 });
  kn.dispatch('pointermove', { clientY: 140, pointerId: 1 });
  assert.ok(k.lives.length > 1 && k.lives.at(-1)[0] === 19, 'live values left while turning');
  assert.equal(k.schreiben.length, 0, 'nothing is written while the knob is in the hand');
  kn.dispatch('pointerup', { pointerId: 1 }); await warte();
  assert.equal(k.schreiben.length, 1);
  assert.deepEqual(Object.keys(k.schreiben[0]), ['19']);
  assert.ok(k.schreiben[0][19] > 0.5, 'dragged up');
  k.schreiben.length = 0;
  kn.dispatch('dblclick'); await warte();
  naehe(k.schreiben.at(-1)[19], 0.5, 'the default of Layer tune is 0 st, the middle');
  // a stepped knob snaps to its stages
  const u = alle(w, '[data-regler="k21"] .knopf')[0];
  u.dispatch('pointerdown', { clientY: 200, pointerId: 1 }); u.dispatch('pointermove', { clientY: 170, pointerId: 1 });
  const p = k.lives.at(-1)[1]; naehe(p * 6, Math.round(p * 6), 'unison voices live value is a stage');
  u.dispatch('pointerup', { pointerId: 1 }); await warte();
});

test('STACK: the status line, the form preview, the sync readout and the modulation rings follow the LFO knobs', () => {
  const k = kontextVon(), w = neueWurzel();
  const seite = S.baueStackSeite(w, k);
  assert.equal(eins(w, '[data-status="1"]').textContent, 'Mod 1 › Off');
  k.werte[44] = R.stufenPos(1, 8); k.werte[39] = 1;   // Mod 1 -> Cutoff, depth +1
  k.werte[51] = R.stufenPos(7, 8); k.werte[46] = 0.75;   // Mod 2 -> Mod 1 depth, depth +0.5
  k.werte[42] = 1; k.werte[38] = 3 / 7;
  seite.zeichne();
  assert.equal(eins(w, '[data-status="1"]').textContent, 'Mod 1 › Cutoff');
  assert.equal(eins(w, '[data-status="2"]').textContent, 'Mod 2 › Mod 1 depth');
  assert.equal(alle(w, '[data-regler="k38"] .rl-wert')[0].textContent, '1/4');
  const ringe = S.modRinge(k);
  assert.deepEqual(Object.keys(ringe).sort(), ['39', '9']);
  naehe(ringe[9][0].tiefe, 1); naehe(ringe[39][0].tiefe, 0.5);
  assert.equal(eins(w, '[data-regler="k39"] .rl-ring').hidden, false, 'the ring on Mod 1 depth');
  assert.equal(eins(w, '[data-regler="k29"] .rl-ring').hidden, true);
  k.werte[44] = R.stufenPos(7, 8);   // Mod 1 -> Echo mix
  seite.zeichne();
  assert.equal(eins(w, '[data-regler="k29"] .rl-ring').hidden, false, 'the ring on Echo mix');
  assert.equal(k.schreiben.length, 0, 'a ring never writes');
  k.werte[41] = R.stufenPos(5, 10); seite.zeichne();
  assert.match(eins(w, '[data-vorschau="1"] polyline').attrs.points, /^0\.0,/);
});

// ---------- BANDS ----------
const KLIENT_X = (hz) => B.xVonHz(hz) / B.GRAPH_BREITE * 100;   // the stand-in rect is 100 x 20 px
const KLIENT_Y = (db) => B.yVonDb(db) / B.GRAPH_HOEHE * 20;

test('BANDS: knobs, graph, three bands with solo and glow bar are built', () => {
  const k = kontextVon(), w = neueWurzel();
  B.baueBaenderSeite(w, k);
  for (const nr of [52, 53, 54, 55, 56, 57, 58]) assert.equal(alle(w, `[data-regler="k${nr}"]`).length, 1, `k${nr}`);
  assert.equal(alle(w, 'line.rl-kante').length, 2); assert.equal(alle(w, 'circle.rl-griff').length, 3);
  assert.equal(alle(w, 'button.rl-solo').length, 3); assert.equal(alle(w, '.rl-glut').length, 3);
  assert.deepEqual(alle(w, '.rl-baender-tasten button').map((b) => b.textContent), ['GENERATE', 'UNDO', 'INIT', 'REDO']);
  assert.equal(alle(w, '[data-solo="1"]')[0].textContent, 'SOLO');
});

test('BANDS: the graph is labelled in Hz (20 .. 20k) and dB (+-15), the labels sit where their grid lines are', () => {
  const k = kontextVon(), w = neueWurzel();
  B.baueBaenderSeite(w, k);
  const hz = alle(w, '.rl-achse-hz');
  assert.deepEqual(hz.map((n) => n.textContent), ['20', '50', '100', '200', '500', '1k', '2k', '5k', '10k', '20k']);
  assert.deepEqual(alle(w, '.rl-achse-db').map((n) => n.textContent), ['+15', '+10', '+5', '0', '-5', '-10', '-15']);
  const links = (n) => parseFloat(n.style.left);
  naehe(links(hz[0]), 0); naehe(links(hz[9]), 100); assert.ok(links(hz[5]) > links(hz[4]), 'ordered on the log axis');
  naehe(parseFloat(alle(w, '.rl-achse-db')[3].style.top), B.yVonDb(0) / B.GRAPH_HOEHE * 100);
  assert.equal(hz[0].getAttribute('aria-hidden'), 'true');
});

test('every knob says the same thing to assistive technology: position 0..1 with min and max, the readout as the text', () => {
  const k = kontextVon(), w = neueWurzel();
  B.baueBaenderSeite(w, k);
  const kn = alle(w, '[data-regler="k52"] [role="slider"]');
  assert.equal(kn.length, 1);
  assert.equal(kn[0].getAttribute('aria-valuemin'), '0'); assert.equal(kn[0].getAttribute('aria-valuemax'), '1');
  const nenn = parseFloat(kn[0].getAttribute('aria-valuenow'));
  assert.ok(nenn >= 0 && nenn <= 1, `valuenow ${nenn}`);
  assert.ok((kn[0].getAttribute('aria-valuetext') ?? '').length > 0, 'the readout is the value text');
});

test('BANDS: dragging an edge writes k62 / k63 inside their ranges, a centre writes its gain k59..k61', async () => {
  const k = kontextVon(), w = neueWurzel();
  B.baueBaenderSeite(w, k);
  const kante = eins(w, '[data-kante="k62"]');
  kante.dispatch('pointerdown', { clientX: KLIENT_X(748), pointerId: 1 });
  kante.dispatch('pointermove', { clientX: KLIENT_X(300), clientY: 5, pointerId: 1 });
  naehe(k.lives.at(-1)[1], R.positionVon(62, 300), 'live position of the edge at 300 Hz');
  assert.equal(k.lives.at(-1)[0], 62);
  assert.equal(k.schreiben.length, 0);
  kante.dispatch('pointerup', { pointerId: 1 }); await warte();
  assert.equal(k.schreiben.length, 1);
  naehe(k.schreiben[0][62], R.positionVon(62, 300));
  assert.ok(k.schreiben[0][62] >= 0 && k.schreiben[0][62] <= 1);
  // far left and far right stay inside the range of the knob (62 Hz .. 1 kHz)
  kante.dispatch('pointerdown', { clientX: 10, pointerId: 1 }); kante.dispatch('pointermove', { clientX: 0, pointerId: 1 }); kante.dispatch('pointerup',
    { pointerId: 1 }); await warte();
  assert.equal(k.schreiben.at(-1)[62], 0);
  kante.dispatch('pointerdown', { clientX: 10, pointerId: 1 }); kante.dispatch('pointermove', { clientX: 100, pointerId: 1 }); kante.dispatch('pointerup',
    { pointerId: 1 }); await warte();
  assert.equal(k.schreiben.at(-1)[62], 1);
  const hoch = eins(w, '[data-kante="k63"]');
  hoch.dispatch('pointerdown', { clientX: 50, pointerId: 1 }); hoch.dispatch('pointermove', { clientX: KLIENT_X(5000), pointerId: 1 });
    hoch.dispatch('pointerup', { pointerId: 1 }); await warte();
  naehe(k.schreiben.at(-1)[63], R.positionVon(63, 5000));
  // a centre: vertical = gain, +15 dB at the top, -15 dB at the bottom, 0 dB in the middle
  const griff = eins(w, '[data-griff="k60"]');
  griff.dispatch('pointerdown', { clientX: 50, clientY: 10, pointerId: 1 });
  griff.dispatch('pointermove', { clientX: 80, clientY: KLIENT_Y(6), pointerId: 1 });
  griff.dispatch('pointerup', { pointerId: 1 }); await warte();
  naehe(k.schreiben.at(-1)[60], R.positionVon(60, 6));
  assert.deepEqual(Object.keys(k.schreiben.at(-1)), ['60'], 'a centre moves its gain only, never an edge');
  griff.dispatch('pointerdown', { clientY: 10, pointerId: 1 }); griff.dispatch('pointermove', { clientY: 0 }); griff.dispatch('pointerup', { pointerId: 1 });
    await warte();
  assert.equal(k.schreiben.at(-1)[60], 1);
  // the handle sits where the gain says
  const cy = Number(eins(w, '[data-griff="k60"]').attrs.cy);
  naehe(cy, B.yVonDb(15), 'the handle follows the stand');
});

test('BANDS: solo writes k64 (one band, the same key again clears it), the other bands dim', async () => {
  const k = kontextVon(), w = neueWurzel();
  B.baueBaenderSeite(w, k);
  eins(w, '[data-solo="2"]').click(); await warte();
  assert.deepEqual(k.schreiben.at(-1), { 64: 2 / 3 });
  assert.ok(eins(w, '[data-solo="2"]').classList.contains('an'));
  assert.ok(eins(w, '.rl-band[data-band="0"]').classList.contains('stumm'));
  eins(w, '[data-solo="2"]').click(); await warte();
  assert.deepEqual(k.schreiben.at(-1), { 64: 0 });
});

test('BANDS: Generate writes the eight generated values in [D21] at once; Undo, Redo and Init write the band values back', async () => {
  const k = kontextVon({ 54: R.positionVon(54, 6), 55: 0.4 }), w = neueWurzel();
  B.baueBaenderSeite(w, k);
  const taste = (t) => alle(w, '.rl-baender-tasten button').find((b) => b.textContent === t);
  assert.equal(taste('UNDO').disabled, true); assert.equal(taste('REDO').disabled, true);
  taste('GENERATE').click(); await warte();
  assert.equal(k.schreiben.length, 1, 'one write for the whole gesture');
  const g = k.schreiben[0];
  assert.deepEqual(Object.keys(g).map(Number).sort((a, b) => a - b), B.BAND_KNOEPFE, 'the 13 band values go out together');
  naehe(g[54], R.positionVon(54, 6), 'input stays'); naehe(g[55], 0.4, 'mix stays');
  for (const nr of [56, 57, 58]) assert.ok(R.wertVon(nr, g[nr]) <= 30 + 1e-9, 'drive within [D21]');
  for (const nr of [59, 60, 61]) { const db = R.wertVon(nr, g[nr]); assert.ok(db >= -9 - 1e-9 && db <= 9 + 1e-9, `gain ${db}`); }
  assert.ok(R.wertVon(52, g[52]) <= 0.7 + 1e-9);
  assert.equal(taste('UNDO').disabled, false);
  taste('UNDO').click(); await warte();
  const u = k.schreiben.at(-1);
  naehe(u[56], R.positionVon(56, 12), 'undo returns the drives to the state before (default 12 dB)'); naehe(u[59], 0.5);
  assert.equal(taste('REDO').disabled, false);
  taste('REDO').click(); await warte();
  naehe(k.schreiben.at(-1)[56], g[56], 'redo returns the generated drive');
  taste('INIT').click(); await warte();
  const i = k.schreiben.at(-1);
  for (const nr of B.BAND_KNOEPFE) naehe(i[nr], R.vorgabePos(nr), `init k${nr}`);
  taste('UNDO').click(); await warte();
  naehe(k.schreiben.at(-1)[56], g[56], 'undo of Init returns the generated state');
});

test('BANDS: the history belongs to one cell: after a pattern change UNDO and REDO are dark and write nothing', async () => {
  const k = kontextVon(), w = neueWurzel();
  let zelle = 'P1';
  k.schluessel = () => zelle;
  const seite = B.baueBaenderSeite(w, k);
  const taste = (t) => alle(w, '.rl-baender-tasten button').find((b) => b.textContent === t);
  taste('GENERATE').click(); await warte();
  assert.equal(taste('UNDO').disabled, false);
  zelle = 'P2'; seite.zeichne();
  assert.equal(taste('UNDO').disabled, true, 'the history of P1 is not offered on P2');
  assert.equal(taste('REDO').disabled, true);
  k.schreiben.length = 0;
  taste('UNDO').click(); taste('REDO').click(); await warte();
  assert.equal(k.schreiben.length, 0, 'nothing of P1 is written into P2');
  // a change without a redraw in between is caught by the key itself
  taste('GENERATE').click(); await warte();
  zelle = 'P3'; k.schreiben.length = 0;
  taste('UNDO').click(); await warte();
  assert.equal(k.schreiben.length, 0);
});

test('BANDS: a knob turn as the first action on a cell can be undone', async () => {
  const k = kontextVon(), w = neueWurzel();
  k.live = (nr, p) => { k.werte[nr] = p; };   // as the page's knob field: a turned knob reads its hand value at once
  const seite = B.baueBaenderSeite(w, k);
  const taste = (t) => alle(w, '.rl-baender-tasten button').find((b) => b.textContent === t);
  const kn = alle(w, '[data-regler="k52"] .knopf')[0];
  kn.dispatch('pointerdown', { clientY: 200, pointerId: 1 }); kn.dispatch('pointermove', { clientY: 140, pointerId: 1 });
  kn.dispatch('pointerup', { pointerId: 1 }); await warte();
  seite.zeichne();
  assert.equal(taste('UNDO').disabled, false, 'the turn is a step');
  taste('UNDO').click(); await warte();
  naehe(k.schreiben.at(-1)[52], R.vorgabePos(52), 'back to the value before the turn');
});

test('BANDS: the glow bar follows the band meters when the hook delivers them, else the drive knobs (marked)', () => {
  const k = kontextVon({ 56: R.positionVon(56, 18) }), w = neueWurzel();
  const seite = B.baueBaenderSeite(w, k);
  const glut = (b) => eins(w, `.rl-glut[data-glut="${b}"]`);
  assert.equal(glut(0).dataset.quelle, 'regler');
  assert.equal(eins(glut(0), '.rl-glut-balken').dataset.hoehe, '50', '18 of 36 dB');
  k.pegel = [0.9, 0.2, 0.1]; seite.zeichne();
  assert.equal(glut(0).dataset.quelle, 'pegel');
  assert.equal(eins(glut(0), '.rl-glut-balken').dataset.hoehe, '90');
  assert.equal(eins(glut(2), '.rl-glut-balken').dataset.hoehe, '10');
});
