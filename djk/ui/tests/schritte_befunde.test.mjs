// Wave 26 V2: the findings on the step map (areas/live/schritte_befunde.ts): low hits together, a voice without a hole, dense layers above the low end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { baueKarte } from '../areas/live/schritte.ts';
import { befundeVon, befundAntwort, befundHinweise, SCHWELLEN } from '../areas/live/schritte_befunde.ts';

const on = (pos, s = null, ton = null) => ({ pos, s, ton });
const takt = (...e) => ({ zyklus: 10, ereignisse: e });
const kit = takt(...[0, 1, 2, 3].map((p) => on(p, 'bd')), ...Array.from({ length: 16 }, (_, i) => on(i / 4, 'hh')));
const bass = takt(...[0.25, 1, 1.75, 2.5, 3.25].map((p) => on(p, null, 31)));
const conga = takt(on(3, null, 36));
const karte = (stroeme, o = {}) => baueKarte({ takt: 11, takte: o.takte ?? 1, proTakt: o.proTakt ?? 4, stroeme });
// the case of the session: bass on 2,5,8,11,14 (g1), conga c2 on 13, kick 1,5,9,13, hh*16
const fall = (extra = {}) => karte([
  { strom: 1, art: 'kit', name: 'strom 1', takte: [kit] },
  { strom: 2, art: 'instrument', name: 'surge-bass', ...(extra.bass ?? {}), takte: [bass] },
  { strom: 9, art: 'instrument', name: 'conga', takte: [conga] }]);

test('the two limits sit in one place and are named in the answer', () => {
  assert.deepEqual(SCHWELLEN, { oben_je_takt: 28, oben_je_schritt: 4 });
  const a = befundAntwort(befundeVon(fall()));
  assert.deepEqual(a.schwellen, { oben_dicht_je_takt: 28, oben_dicht_je_schritt: 4 });
});

test('tief_auf_tief: the bass on the kick at step 5 and the conga on the kick at step 13; the bass at 2, 8, 11, 14 is clean', () => {
  const b = befundeVon(fall());
  assert.deepEqual(b.tief_auf_tief, [
    { schritt: 5, wer: ['strom 1 bd', 'strom 2 g1 49 Hz'] },
    { schritt: 13, wer: ['strom 1 bd', 'strom 9 c2 65 Hz'] }]);
  const h = befundHinweise(b, 3);
  assert.equal(h.length, 3, JSON.stringify(h));
  assert.match(h[0], /^Low hits together on step 5: stream 1 bd and stream 2 g1 49 Hz\./);
  assert.match(h[0], /Move the note off that step or raise it to c3 or above; reach for the EQ only after the steps are clean/);
  assert.match(h[0], /a bass on the kick is deliberate in some styles/);
  assert.match(h[1], /^Low hits together on step 13: stream 1 bd and stream 9 c2 65 Hz\./);
});

test('tief_auf_tief: the same pair on several steps is one hint naming all the steps', () => {
  const k = karte([
    { strom: 1, art: 'kit', name: 'strom 1', takte: [takt(...[0, 1, 2, 3].map((p) => on(p, 'bd')))] },
    { strom: 2, art: 'instrument', name: 'surge-bass', takte: [takt(on(0, null, 31), on(2, null, 31), on(1.5, null, 31))] }]);
  const b = befundeVon(k);
  assert.deepEqual(b.tief_auf_tief.map((e) => e.schritt), [1, 9]);
  const h = befundHinweise(b, 3);
  assert.equal(h.length, 1);
  assert.match(h[0], /^Low hits together on steps 1 and 9: stream 1 bd and stream 2 g1 49 Hz\./);
});

test('tief_auf_tief: a note at c3 or above is not low; a high bass line does not clash with the kick', () => {
  const k = karte([
    { strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'bd'))] },
    { strom: 2, art: 'instrument', name: 'surge-bass', takte: [takt(on(0, null, 48))] }]);
  assert.equal(befundeVon(k).tief_auf_tief.length, 0);
});

test('tief_auf_tief: two kick-like kit sounds of one stream are no clash; a kick graph and a low note of another stream are', () => {
  const eins = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'bd'), on(0, 'lt'))] }]);
  assert.equal(befundeVon(eins).tief_auf_tief.length, 0);
  const zwei = karte([
    { strom: 6, art: 'instrument', name: 'kick-808', kick: true, takte: [takt(on(0, null, 72))] },
    { strom: 2, art: 'instrument', name: 'surge-bass', takte: [takt(on(0, null, 31))] }]);
  assert.deepEqual(befundeVon(zwei).tief_auf_tief, [{ schritt: 1, wer: ['strom 6 kick-808', 'strom 2 g1 49 Hz'] }]);
});

test('tief_auf_tief: a closed fader or AUTO held by the human still counts, and the entry says so', () => {
  const b = befundeVon(fall({ bass: { fader_db: -70, auto_aus: true } }));
  assert.equal(b.tief_auf_tief.length, 2, 'still found');
  assert.deepEqual(b.tief_auf_tief[0].gehalten, ['strom 2: fader at -70 dB', 'strom 2: AUTO held by the human']);
  assert.equal(b.tief_auf_tief[1].gehalten, undefined, 'the conga is not held');
  const h = befundHinweise(b, 3);
  assert.match(h[0], /stream 2 is held \(fader at -70 dB, AUTO held by the human\): it clashes the moment it sounds/);
  assert.doesNotMatch(h[1], /held/);
});

test('tief_auf_tief: a stream without an instrument cannot sound, so it clashes with nothing', () => {
  const b = befundeVon(fall({ bass: { ohne_klang: true } }));
  assert.deepEqual(b.tief_auf_tief.map((e) => e.schritt), [13]);
});

test('ohne_loch: a voice that strikes 16 of 16 steps in every bar', () => {
  const b = befundeVon(fall());
  assert.deepEqual(b.ohne_loch, [{ strom: 1, name: 'hh', schritte: 16 }]);
  const h = befundHinweise(b, 3);
  const t = h.find((x) => /^Stream 1 hh strikes all 16 steps/.test(x));
  assert.ok(t, JSON.stringify(h));
  assert.match(t, /Leave one hole per beat \(\[hh hh hh ~\]\*4\)/);
  const luecke = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(...Array.from({ length: 16 }, (_, i) => (i === 3 ? null : on(i / 4, 'hh'))).filter(Boolean))] }]);
  assert.deepEqual(befundeVon(luecke).ohne_loch, []);
});

test('ohne_loch: over several bars it must hold in every bar; a meter of 3 beats counts 12 steps', () => {
  const voll = takt(...Array.from({ length: 16 }, (_, i) => on(i / 4, 'hh')));
  const halb = takt(...Array.from({ length: 8 }, (_, i) => on(i / 2, 'hh')));
  assert.equal(befundeVon(karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [voll, halb] }], { takte: 2 })).ohne_loch.length, 0);
  assert.equal(befundeVon(karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [voll, voll] }], { takte: 2 })).ohne_loch.length, 1);
  const drei = takt(...Array.from({ length: 12 }, (_, i) => on(i / 4, 'hh')));
  assert.deepEqual(befundeVon(karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [drei] }], { proTakt: 3 })).ohne_loch, [{ strom: 1, name: 'hh', schritte: 12 }]);
});

test('oben_dicht: more than 28 hits per bar above the low end, with the count and the voices', () => {
  const hh = takt(...Array.from({ length: 16 }, (_, i) => on(i / 4, 'hh')));
  const oh = takt(...Array.from({ length: 8 }, (_, i) => on(i / 2 + 0.25, 'oh')));
  const mel = takt(...Array.from({ length: 6 }, (_, i) => on(i * 0.5, null, 60 + i)));
  const b = befundeVon(karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [hh] }, { strom: 5, art: 'kit', name: 'x', takte: [oh] }, { strom: 3, art: 'instrument', name: 'surge-melodie', takte: [mel] }]));
  assert.equal(b.oben_dicht.einsaetze_je_takt, 30);
  assert.deepEqual(b.oben_dicht.stimmen, ['strom 1 hh 16', 'strom 5 oh 8', 'strom 3 surge-melodie 6']);
  const h = befundHinweise(b, 3);
  const t = h.find((x) => /^30 hits per bar above the low end/.test(x));
  assert.ok(t, JSON.stringify(h));
  assert.match(t, /limit 28/);
  assert.match(t, /Thin it: one hole per beat in the densest layer \(\[hh hh hh ~\]\*4\), then the thinnest layer down; do not filter\./);
  // exactly 28 is not over the limit
  const k28 = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [hh] }, { strom: 5, art: 'kit', name: 'x', takte: [takt(...Array.from({ length: 12 }, (_, i) => on(i / 3, 'oh')))] }]);
  assert.equal(befundeVon(k28).oben_dicht, undefined);
});

test('oben_dicht: four voices on one step, even when the bar is thin', () => {
  const k = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'hh'), on(0, 'oh'), on(0, 'sd'), on(0, 'cp'), on(2, 'hh'))] }]);
  const b = befundeVon(k);
  assert.deepEqual(b.oben_dicht.dichte_schritte, [1]);
  assert.equal(b.oben_dicht.einsaetze_je_takt, 5);
  assert.match(befundHinweise(b, 3)[0], /^4 voices strike step 1 together: strom 1 hh, strom 1 oh, strom 1 sd, strom 1 cp\./);
  const drei = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'hh'), on(0, 'oh'), on(0, 'sd'))] }]);
  assert.equal(befundeVon(drei).oben_dicht, undefined);
});

test('oben_dicht counts the voices that are not low only: kick and a bass do not count', () => {
  const k = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [kit] }, { strom: 2, art: 'instrument', name: 'surge-bass', takte: [bass] }]);
  const b = befundeVon(k);
  assert.equal(b.oben_dicht, undefined, 'hh 16 only');
});

test('a filter by stream keeps the findings that stream takes part in', () => {
  const b = befundeVon(fall(), { strom: 9 });
  assert.deepEqual(b.tief_auf_tief, [{ schritt: 13, wer: ['strom 1 bd', 'strom 9 c2 65 Hz'] }]);
  assert.deepEqual(b.ohne_loch, []);
  const e = befundeVon(fall(), { strom: 1 });
  assert.equal(e.tief_auf_tief.length, 2);
  assert.equal(e.ohne_loch.length, 1);
  const leer = befundeVon(fall(), { strom: 3 });
  assert.deepEqual([leer.tief_auf_tief, leer.ohne_loch, leer.oben_dicht], [[], [], undefined]);
});

test('hints: the most urgent first, never more than asked for; none without a finding', () => {
  const b = befundeVon(fall());
  assert.equal(befundHinweise(b, 1).length, 1);
  assert.match(befundHinweise(b, 1)[0], /^Low hits together/);
  assert.equal(befundHinweise(b, 0).length, 0);
  assert.deepEqual(befundHinweise(befundeVon(karte([])), 3), []);
});

test('the answer carries a finding only when it says something; no finding, no hinweise', () => {
  const sauber = befundAntwort(befundeVon(karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'bd'), on(2, 'bd'))] }])));
  assert.deepEqual(Object.keys(sauber), ['schwellen']);
  const a = befundAntwort(befundeVon(fall()));
  assert.ok(a.tief_auf_tief && a.ohne_loch && a.hinweise);
  assert.equal(a.oben_dicht, undefined);
  assert.equal(a.hinweise.length, 3);
});
