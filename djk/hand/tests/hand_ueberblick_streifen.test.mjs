// Wave 31 G6: `ueberblick` names a closed container strip of a place with the call that opens it. A strudel, empty, loops or stems place opens as a ramp
// (regler <strip>/fader -8 4), a SEQ deck needs a hearing check once a track is on it, a machine place opens as a ramp like loops and stems. An open strip is quiet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { baueUeberblick, streifenZuHinweis, OEFFNEN_DB, OEFFNEN_TAKTE } from '../hand_ueberblick.ts';

const leer = { lage: null, strudel: {}, graphen: null, graphPlaetze: null, routing: null, maschine: null, loopdeck: null, mitschnitt: null, pegel: null, kits: null, loops: null, bestand: null, presets: null, klang: null };
const lage = (typen, regler) => ({
  uhr: { beat: 0, takt: 1, schlag: 1, bpm: 124 }, ki: { gestoppt: false },
  plaetze: typen.map((typ, i) => ({ typ, gruppe: `g${i + 1}` })), regler, studio: { stroeme: [] },
});
const platzHinweise = (j) => (j.hinweise ?? []).filter((h) => h.startsWith('place '));

test('G6 the strip of a Strudel place at -80 dB: one hint with the ramp call that opens it', () => {
  const j = baueUeberblick({ ...leer, lage: lage(['maschine', 'seq', 'strudel', 'loops'], { 'pad/1/fader': -80 }) });
  assert.deepEqual(platzHinweise(j), [
    `place C: fader at -80 dB holds the sound back: its whole strudel place is silent while the strip is closed. Open it as a ramp, e.g. regler pad/1/fader ${OEFFNEN_DB} ${OEFFNEN_TAKTE} (to ${OEFFNEN_DB} dB over ${OEFFNEN_TAKTE} bars), and set the level the mix needs after`]);
  assert.equal(OEFFNEN_DB, -8); assert.equal(OEFFNEN_TAKTE, 4);
  assert.match(platzHinweise(j)[0], /regler pad\/1\/fader -8 4 /);
});

test('G6 every place type says what opens its strip', () => {
  assert.match(streifenZuHinweis('A', 'deck/1', 'loops', -90), /its whole loops place is silent.*regler deck\/1\/fader -8 4/);
  assert.match(streifenZuHinweis('B', 'deck/2', 'stems', -90), /its whole stems place.*regler deck\/2\/fader -8 4/);
  assert.match(streifenZuHinweis('D', 'pad/2', 'leer', -90), /its whole empty place.*regler pad\/2\/fader -8 4/);
  assert.match(streifenZuHinweis('B', 'deck/2', 'seq', -90), /SEQ deck opens as a ramp, e\.g\. regler deck\/2\/fader -8 4, no hearing check needed/);
  assert.match(streifenZuHinweis('A', 'deck/1', 'maschine', -90), /its whole machine place is silent.*regler deck\/1\/fader -8 4/);
  assert.match(streifenZuHinweis('A', 'deck/1', 'spur', -90), /open the strip as a ramp, e\.g\. regler deck\/1\/fader -8 4; no hearing check is needed/);
});

test('G6 an open strip, a strip just above the line and a missing level are quiet; the line itself speaks', () => {
  assert.deepEqual(platzHinweise(baueUeberblick({ ...leer, lage: lage(['strudel', 'strudel', 'strudel', 'strudel'], { 'deck/1/fader': 0, 'deck/2/fader': -59, 'pad/1/fader': -6 }) })), []);
  assert.equal(platzHinweise(baueUeberblick({ ...leer, lage: lage(['strudel'], { 'deck/1/fader': -60 }) })).length, 1);
});

test('G6 two closed places give one line each, named by their letters', () => {
  const j = baueUeberblick({ ...leer, lage: lage(['strudel', 'loops', 'strudel', 'maschine'], { 'deck/2/fader': -100, 'pad/2/fader': -100 }) });
  const h = platzHinweise(j);
  assert.equal(h.length, 2);
  assert.match(h[0], /^place B: .*regler deck\/2\/fader -8 4/);
  assert.match(h[1], /^place D: .*its whole machine place.*regler pad\/2\/fader -8 4/);
});

test('RAWLINE: ueberblick names the machine type of a place as rawline, in plaetze (inhalt) and in maschinen', () => {
  const maschine = { 1: null, 2: { typ: 'rawline', gruppe_id: 'g2', spuren: [] }, 3: { typ: 'lowline', gruppe_id: 'g3', spuren: [] } };
  const j = baueUeberblick({ ...leer, lage: lage(['leer', 'maschine', 'maschine', 'leer'], {}), maschine });
  assert.equal(j.plaetze[1].inhalt, 'rawline');
  assert.equal(j.plaetze[2].inhalt, 'lowline');
  assert.deepEqual(j.maschinen.map((m) => [m.platz, m.typ]), [['B', 'rawline'], ['C', 'lowline']]);
});
