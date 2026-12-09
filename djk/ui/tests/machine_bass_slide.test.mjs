// LOWLINE task 17: the derived slide-time lane (k31) of a bass track. At every note start the unroller writes one `sprung` value on k31: the gate
// length of the previous step in beats x SLIDE_FAKTOR, as a knob position of the range 0..4 beats. It counts against the 16 lock lanes of a cell.
// Pure unroller tests, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rolleZeileAus, rolleZeileAusTreffer, pruefeMaschinenZeile, SLIDE_FAKTOR, SLIDE_ZEIT_MAX } from '../project/machine_ausrollen.ts';

const lowline = { typ: 'lowline', raster: 'takt' };
const takt = { typ: 'takt16', raster: 'takt' };
const rb = { typ: 'rb338', raster: 'takt' };
const frei = { typ: 'frei', raster: 'takt' };
const LATCHED = [24, 25, 26, 27, 28, 29, 30];     // k25..k31, the latched knobs of the voice (indices 0..63)
const K31 = 30;
const info = (rast = LATCHED) => ({ rastend: () => new Set(rast) });
let nr = 0;
const note = (beat, laenge, ton, vel = 100, extra = {}) => ({ id: `n${++nr}`, beat, laenge, ton, vel, ...extra });
const zelle = (noten, extra = {}) => ({ id: `c${++nr}`, name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten, ...extra });
const liste = (m, z, i = info()) => rolleZeileAus(m, [z], i).strom[0].einlauf.n;
const an = (ev) => ev.filter((e) => e[3] === 1);
const k31 = (e) => (e[4] ?? []).find((t) => t[0] === K31);
const nah = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ''} ${a} vs ${b}`);
const lane = (k, w = 0.5) => ({ ziel: `geraet.k${k}`, punkte: [{ beat: 0, wert: w, form: 'sprung' }] });

test('the slide-time lane of a note is 0.6 x the gate of the previous step, as a knob position over 0..4 beats', () => {
  // a note of 1.5 beats overlapped by the next one at beat 1: the slide into the second note takes 0.6 x 1.5 = 0.9 beats
  const ev = an(liste(lowline, zelle([note(0, 1.5, 36), note(1, 0.5, 38)])));
  assert.equal(ev.length, 2);
  nah(k31(ev[1])[1], 0.9 / 4, 'second note: 0.9 beats of 4');
  assert.equal(k31(ev[1])[2], 0);
  // the first note follows the last one of the pass (the pass loops): 0.6 x 0.5 = 0.3 beats
  nah(k31(ev[0])[1], 0.3 / 4, 'first note: the last note of the previous pass');
  assert.equal(SLIDE_FAKTOR, 0.6);
  assert.equal(SLIDE_ZEIT_MAX, 4);
});

test('a note that does not overlap keeps the cut: plain off at its gate end, and it still carries its slide-time point', () => {
  const ev = liste(lowline, zelle([note(0, 0.5, 36), note(1, 0.5, 38)]));
  assert.deepEqual(ev.filter((e) => e[3] !== 1).map((e) => e.slice(0, 4)), [[0.5, 36, 0, 0], [1.5, 38, 0, 0]]);
  nah(k31(an(ev)[1])[1], 0.3 / 4);
});

test('the lane is read from the previous hit in play order: a gap is not a gate, a tempo factor shortens the beats', () => {
  // gates 1 then 0.25, with a rest of two beats between: the slide time follows the gate, not the distance
  const ev = an(liste(lowline, zelle([note(0, 1, 36), note(3, 0.25, 38)])));
  nah(k31(ev[1])[1], 0.6 / 4);
  nah(k31(ev[0])[1], 0.15 / 4);
  // double speed: the cell beat is half a core beat, so the glide is half as long in core beats
  const z2 = zelle([note(0, 1, 36), note(3, 0.25, 38)], { tempo_faktor: 2 });
  const e2 = an(liste(lowline, z2));
  nah(k31(e2[1])[1], 0.3 / 4, 'tempo_faktor 2');
});

test('a step without a note has no lock point, and removing a step removes its point and changes the next one', () => {
  const voll = an(liste(lowline, zelle([note(0, 0.25, 36), note(0.5, 1, 38), note(1.5, 0.25, 40)])));
  assert.equal(voll.length, 3);
  assert.ok(voll.every((e) => k31(e) !== undefined));
  nah(k31(voll[2])[1], 0.6 / 4, 'third note after the one-beat gate');
  const ohne = an(liste(lowline, zelle([note(0, 0.25, 36), note(1.5, 0.25, 40)])));
  assert.equal(ohne.length, 2);
  nah(k31(ohne[1])[1], 0.15 / 4, 'third note after the quarter-beat gate once the long one is gone');
  // an empty step: only the notes carry a point, the lock list of each on-event has exactly one k31 triple
  assert.ok(voll.every((e) => e[4].filter((t) => t[0] === K31).length === 1));
  assert.deepEqual(liste(lowline, zelle([])), []);
});

test('the point is written next to the stored lanes, sorted by knob, and the hit list of the treffer form carries it too', () => {
  const z = zelle([note(0, 1, 36), note(1, 0.5, 38)], { huellkurven: [lane(26, 1), lane(25, 0.5)] });
  const e = an(liste(lowline, z));
  assert.deepEqual(e[0][4].map((t) => t[0]), [24, 25, K31]);
  const t = rolleZeileAusTreffer(lowline, [z], info()).spuren[0].einlauf.n;
  assert.deepEqual(t[1].sperr.map((x) => x[0]), [24, 25, K31]);
  nah(t[1].sperr[2][1], 0.6 / 4);
  assert.equal(t[1].sperr[2].length, 2);
});

test('direction: the previous step is the one played before it, retrig parts follow each other', () => {
  // four steps of one beat... gates 0.25 / 0.5 / 0.75 / 1 at the quarter steps 0..3, played backwards: 3, 2, 1, 0
  const noten = [note(0, 0.25, 36), note(0.25, 0.5, 38), note(0.5, 0.75, 40), note(0.75, 1, 41)];
  const bwd = an(liste(lowline, zelle(noten, { laenge_beats: 1, richtung: 'bwd' })));
  assert.deepEqual(bwd.map((e) => e[1]), [41, 40, 38, 36]);
  nah(k31(bwd[1])[1], 0.6 * 1 / 4, 'step 2 follows step 3');
  nah(k31(bwd[2])[1], 0.6 * 0.75 / 4, 'step 1 follows step 2');
  nah(k31(bwd[3])[1], 0.6 * 0.5 / 4, 'step 0 follows step 1');
  nah(k31(bwd[0])[1], 0.6 * 0.25 / 4, 'step 3 follows step 0 of the previous pass');
  // a ratchet: four parts of a quarter beat each, every part follows the one before
  const r = an(liste(lowline, zelle([note(0, 1, 36, 100, { wdh: 4 })])));
  assert.equal(r.length, 4);
  r.forEach((e) => nah(k31(e)[1], 0.6 * 0.25 / 4, 'repeat part'));
});

test('the point is clamped to the knob range: a gate over 4/0.6 beats gives the full 4 beats', () => {
  const ev = an(liste(lowline, zelle([note(0, 8, 33), note(4, 0.25, 35)], { laenge_beats: 8 })));
  nah(k31(ev[1])[1], 1);
});

test('the lane counts against the 16 lock lanes of a cell: 15 stored lanes pass, the 16th is refused on a bass track only', () => {
  const alle = Array.from({ length: 31 }, (_, i) => i);
  const bahnen = (n) => Array.from({ length: n }, (_, i) => lane(i + 1, 0.5));      // k1..kn
  const z = (n) => zelle([note(0, 1, 36), note(1, 0.5, 38)], { huellkurven: bahnen(n) });
  assert.equal(pruefeMaschinenZeile(lowline, [z(15)], info(alle)), null);
  const f = pruefeMaschinenZeile(lowline, [z(16)], info(alle));
  assert.equal(f?.grund, 'huellkurve_ziel');
  assert.match(f.text, /at most 16 lock lanes per cell/);
  assert.match(f.text, /slide time/);
  // a track kind without the derived lane keeps its 16: takt16 (bk) and a bass track whose latched set lacks k31
  assert.equal(pruefeMaschinenZeile(takt, [z(16)], info(alle)), null);
  assert.equal(pruefeMaschinenZeile(lowline, [z(16)], info(alle.filter((i) => i !== K31))), null);
  // the same through a free box that names the track kinds
  assert.equal(pruefeMaschinenZeile(frei, [z(16)], { ...info(alle), arten: ['bass'] })?.grund, 'huellkurve_ziel');
  assert.equal(pruefeMaschinenZeile(frei, [z(16)], { ...info(alle), arten: ['bk'] }), null);
});

test('a stored lane on k31 of a bass track is refused: the machine writes that lane itself', () => {
  const z = zelle([note(0, 1, 36)], { huellkurven: [lane(31, 0.5)] });
  const f = pruefeMaschinenZeile(lowline, [z], info());
  assert.equal(f?.grund, 'huellkurve_ziel');
  assert.match(f.text, /k31/);
  assert.match(f.text, /written by the machine/);
  // a graph track keeps it as an ordinary latched knob
  assert.equal(pruefeMaschinenZeile(takt, [z], info()), null);
});

test('rb and bk tracks are unchanged: no k31 point, the same events as before', () => {
  const noten = [note(0, 1.5, 36), note(1, 0.5, 38)];
  const tl = liste(takt, zelle(noten, { huellkurven: [lane(25, 1)] }));
  assert.deepEqual(an(tl).map((e) => e[4]), [[[24, 1, 0]], [[24, 1, 0]]]);
  const r = liste(rb, zelle(noten));
  assert.ok(an(r).every((e) => e.length === 4));
  // a bass track without the latched k31 writes no point either, so an old test list reads as before
  const alt = liste(lowline, zelle(noten, { huellkurven: [lane(25, 1)] }), info([24, 25, 26, 27, 28, 29]));
  assert.deepEqual(an(alt).map((e) => e[4]), [[[24, 1, 0]], [[24, 1, 0]]]);
});

test('SLIDE_FAKTOR and the k31 range are the table values of lowline_vorgaben.py', () => {
  const py = readFileSync(new URL('../../instruments/modular_dsp/lowline_vorgaben.py', import.meta.url), 'utf8');
  const faktor = /^SLIDE_D8\s*=\s*([0-9.]+)/m.exec(py);
  assert.ok(faktor, 'SLIDE_D8 in lowline_vorgaben.py');
  assert.equal(SLIDE_FAKTOR, Number(faktor[1]));
  const zeile = /\(31,\s*"slide_time",\s*"[^"]+",\s*([0-9.]+),\s*([0-9.]+)/.exec(py);
  assert.ok(zeile, 'knob 31 in KNOEPFE');
  assert.equal(Number(zeile[1]), 0);
  assert.equal(SLIDE_ZEIT_MAX, Number(zeile[2]));
});
