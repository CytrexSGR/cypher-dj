// Wave 26 V1: the step map of the streams that play (areas/live/schritte.ts). Pure: the onsets are given as the check child reports them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { baueKarte, karteAntwort, tonName, hzVon, rasterVon, lineal, bild } from '../areas/live/schritte.ts';

const on = (pos, s = null, ton = null) => ({ pos, s, ton });
const takt = (...e) => ({ zyklus: 10, ereignisse: e });
// the case of the session: kick on 1,5,9,13 and hh*16 on the kit, a bass on 2,5,8,11,14 with g1, a conga graph note c2 on 13
const kit = takt(...[0, 1, 2, 3].map((p) => on(p, 'bd')), ...Array.from({ length: 16 }, (_, i) => on(i / 4, 'hh')));
const bass = takt(...[0.25, 1, 1.75, 2.5, 3.25].map((p) => on(p, null, 31)));
const conga = takt(on(3, null, 36));
const fall = () => baueKarte({ takt: 11, takte: 1, proTakt: 4, stroeme: [
  { strom: 1, art: 'kit', name: 'strom 1', takte: [kit] },
  { strom: 2, art: 'instrument', name: 'surge-bass', takte: [bass] },
  { strom: 9, art: 'instrument', name: 'conga', takte: [conga] }] });

test('note names and frequencies in the scheme of Strudel (c3 = 130.8 Hz)', () => {
  assert.equal(tonName(31), 'g1');
  assert.equal(tonName(36), 'c2');
  assert.equal(tonName(48), 'c3');
  assert.equal(tonName(61), 'db4');
  assert.equal(hzVon(31), 49);
  assert.equal(hzVon(36), 65);
  assert.equal(hzVon(48), 131);
});

test('raster and ruler', () => {
  assert.equal(rasterVon([1, 5, 9, 13], 16), 'x...x...x...x...');
  assert.equal(lineal(16), '1...5...9...13..');
  assert.equal(lineal(12), '1...5...9...');
});

test('the case of the session: steps, raster, low flag, lowest note, hz per voice', () => {
  const a = karteAntwort(fall());
  assert.equal(a.takt, 11);
  assert.equal(a.takte, 1);
  assert.equal(a.raster, 16);
  const [s1, s2, s9] = a.stroeme;
  assert.equal(s1.strom, 1);
  const bd = s1.stimmen.find((v) => v.name === 'bd');
  assert.deepEqual(bd, { name: 'bd', schritte: [1, 5, 9, 13], raster: 'x...x...x...x...', tief: true });
  const hh = s1.stimmen.find((v) => v.name === 'hh');
  assert.equal(hh.raster, 'xxxxxxxxxxxxxxxx');
  assert.equal(hh.tief, false);
  assert.equal(hh.ton, undefined, 'a kit sound has no pitch');
  assert.equal(s1.einsaetze, 20);
  assert.deepEqual(s2.stimmen, [{ name: 'surge-bass', schritte: [2, 5, 8, 11, 14], raster: '.x..x..x..x..x..', tief: true, ton: 'g1', hz: 49 }]);
  assert.deepEqual(s9.stimmen, [{ name: 'conga', schritte: [13], raster: '............x...', tief: true, ton: 'c2', hz: 65 }]);
  assert.equal(s9.einsaetze, 1);
});

test('gesamt: onsets per bar, occupied 16ths, count per step', () => {
  const g = karteAntwort(fall()).gesamt;
  assert.equal(g.einsaetze_je_takt, 26);
  // steps struck by anything: 1..16 all (hh), so 16
  assert.equal(g.belegte_16tel, 16);
  assert.equal(g.je_schritt.length, 16);
  // step 1: bd + hh; step 5: bd + hh + bass; step 13: bd + hh + conga
  assert.deepEqual([g.je_schritt[0], g.je_schritt[4], g.je_schritt[12], g.je_schritt[1]], [2, 3, 3, 2]);
});

test('text picture: a ruler and one line per voice with stream, name, raster and lowest note', () => {
  const t = karteAntwort(fall()).text;
  const z = t.split('\n');
  assert.match(z[0], /^step {6}1\.\.\.5\.\.\.9\.\.\.13\.\./);
  assert.ok(z.some((l) => /^s1 bd +x\.\.\.x\.\.\.x\.\.\.x\.\.\./.test(l)), t);
  assert.ok(z.some((l) => /^s2 surge-bass +\.x\.\.x\.\.x\.\.x\.\.x\.\. +g1 49 Hz/.test(l)), t);
  assert.ok(z.some((l) => /^s9 conga .*x\.\.\. +c2 65 Hz/.test(l)), t);
  assert.equal(z.length, 1 + 4);
});

test('a pitched note is low below c3 only; a bass line with high notes names its low steps', () => {
  const k = baueKarte({ takt: 1, takte: 1, proTakt: 4, stroeme: [
    { strom: 2, art: 'instrument', name: 'surge-bass', takte: [takt(on(0, null, 31), on(1, null, 60), on(2, null, 47), on(3, null, 48))] }] });
  const [v] = karteAntwort(k).stroeme[0].stimmen;
  assert.equal(v.tief, true);
  assert.deepEqual(v.tiefe_schritte, [1, 9], 'g1 and b2 are low, c3 is not');
  assert.equal(v.ton, 'g1');
  const hoch = karteAntwort(baueKarte({ takt: 1, takte: 1, proTakt: 4, stroeme: [{ strom: 3, art: 'instrument', name: 'surge-melodie', takte: [takt(on(0, null, 60), on(1, null, 48))] }] })).stroeme[0].stimmen[0];
  assert.equal(hoch.tief, false);
  assert.equal(hoch.tiefe_schritte, undefined);
});

test('a kick graph makes every onset of its stream low, a low tom of a kit too', () => {
  const k = baueKarte({ takt: 1, takte: 1, proTakt: 4, stroeme: [
    { strom: 6, art: 'instrument', name: 'kick-808', kick: true, takte: [takt(on(0, null, 72), on(2, null, 72))] },
    { strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(1, 'lt'), on(3, 'sd'))] }] });
  const a = karteAntwort(k);
  assert.equal(a.stroeme[0].stimmen[0].tief, true);
  assert.equal(a.stroeme[0].stimmen[0].tiefe_schritte, undefined, 'all of its onsets are low: no step list');
  assert.equal(a.stroeme[1].stimmen.find((v) => v.name === 'lt').tief, true);
  assert.equal(a.stroeme[1].stimmen.find((v) => v.name === 'sd').tief, false);
});

test('onsets off the 16th grid are fractions, never rounded onto a step', () => {
  const a = karteAntwort(baueKarte({ takt: 1, takte: 1, proTakt: 4, stroeme: [
    { strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'hh'), on(1 / 6, 'hh'), on(0.125, 'hh'), on(1.5 + 1 / 12, 'hh'))] }] }));
  const hh = a.stroeme[0].stimmen[0];
  assert.deepEqual(hh.schritte, [1]);
  assert.deepEqual(hh.abseits, ['1+2/3', '1+1/2', '7+1/3']);
  assert.equal(a.stroeme[0].einsaetze, 4);
  assert.equal(a.gesamt.einsaetze_je_takt, 4);
  assert.equal(a.gesamt.belegte_16tel, 1);
});

test('several bars: which steps differ from bar to bar', () => {
  const a = karteAntwort(baueKarte({ takt: 5, takte: 3, proTakt: 4, stroeme: [
    { strom: 1, art: 'kit', name: 'strom 1', takte: [
      { zyklus: 4, ereignisse: [on(0, 'bd'), on(2, 'bd')] },
      { zyklus: 5, ereignisse: [on(0, 'bd'), on(2, 'bd'), on(3, 'bd')] },
      { zyklus: 6, ereignisse: [on(0, 'bd'), on(2, 'bd')] }] }] }));
  const v = a.stroeme[0].stimmen[0];
  assert.deepEqual(v.schritte, [1, 9], 'the first bar is the picture');
  assert.deepEqual(v.wechselt, [13]);
  assert.deepEqual(v.je_takt, [{ takt: 5, schritte: [1, 9] }, { takt: 6, schritte: [1, 9, 13] }, { takt: 7, schritte: [1, 9] }]);
  assert.equal(a.stroeme[0].einsaetze, 3, 'the densest bar');
  const gleich = karteAntwort(baueKarte({ takt: 5, takte: 2, proTakt: 4, stroeme: [{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'bd')), takt(on(0, 'bd'))] }] }));
  assert.equal(gleich.stroeme[0].stimmen[0].wechselt, undefined, 'identical bars say nothing');
  assert.equal(gleich.stroeme[0].stimmen[0].je_takt, undefined);
});

test('a meter of 3 beats has 12 steps', () => {
  const a = karteAntwort(baueKarte({ takt: 1, takte: 1, proTakt: 3, stroeme: [{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'bd'), on(1, 'bd'), on(2.75, 'hh'))] }] }));
  assert.equal(a.raster, 12);
  assert.equal(a.gesamt.je_schritt.length, 12);
  assert.equal(a.stroeme[0].stimmen[0].raster, 'x...x.......');
  assert.equal(a.stroeme[0].stimmen[1].raster, '...........x');
});

test('fader and AUTO are named only when they matter; a stream without an instrument says so', () => {
  const a = karteAntwort(baueKarte({ takt: 1, takte: 1, proTakt: 4, stroeme: [
    { strom: 1, art: 'kit', name: 'strom 1', fader_db: -3, takte: [takt(on(0, 'bd'))] },
    { strom: 2, art: 'instrument', name: 'surge-bass', fader_db: -70, auto_aus: true, takte: [takt(on(0, null, 31))] },
    { strom: 5, art: 'instrument', name: 'strom 5', ohne_klang: true, kandidat: true, takte: [takt(on(0, null, 60))] }] }));
  assert.equal(a.stroeme[0].fader_db, undefined);
  assert.equal(a.stroeme[0].auto_aus, undefined);
  assert.equal(a.stroeme[1].fader_db, -70);
  assert.equal(a.stroeme[1].auto_aus, true);
  assert.equal(a.stroeme[2].ohne_klang, true);
  assert.equal(a.stroeme[2].kandidat, true);
  assert.match(a.text, /\(candidate\)/);
});

test('size: eight streams stay under 3 KB', () => {
  const stroeme = [1, 2, 3, 5, 6, 7, 9, 10].map((strom) => ({ strom, art: strom === 1 ? 'kit' : 'instrument', name: strom === 1 ? 'strom 1' : `inst${strom}`,
    takte: [takt(...(strom === 1 ? [on(0, 'bd'), on(1, 'bd'), on(2, 'bd'), on(3, 'bd'), ...Array.from({ length: 8 }, (_, i) => on(i / 2 + 0.5, 'hh'))]
      : [on(0.25, null, 40 + strom), on(1.5, null, 50 + strom), on(2.75, null, 60 + strom)]))] }));
  const j = JSON.stringify(karteAntwort(baueKarte({ takt: 1, takte: 1, proTakt: 4, stroeme })));
  assert.ok(j.length < 3072, `answer is ${j.length} bytes`);
});

test('an empty map: no streams, a ruler only', () => {
  const k = baueKarte({ takt: 3, takte: 1, proTakt: 4, stroeme: [] });
  const a = karteAntwort(k);
  assert.deepEqual(a.stroeme, []);
  assert.deepEqual(a.gesamt, { einsaetze_je_takt: 0, belegte_16tel: 0, je_schritt: Array(16).fill(0) });
  assert.equal(bild(k), 'step      1...5...9...13..  (bar 3)');
});
