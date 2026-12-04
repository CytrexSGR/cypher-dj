import test from 'node:test';
import assert from 'node:assert/strict';
import {
  quantisiere, laengeSchritte, aufVel, flushBefehl, flushFaellig, FLUSH_REST_BEATS, RB_VEL, RB_AKZENT_VEL, AKZENT_AB,
} from '../project/machine_recording.ts';
import * as flaeche from '../public/maschine/rb_schritte.js';

const Z = (extra = {}) => ({ id: 'z', name: 'A', farbe: 0, art: 'midi', laenge_beats: 4, noten: [], ...extra });
const N = (id, beat, ton = 36) => ({ id, beat, laenge: 0.125, ton, vel: 100 });

test('quantise to the nearest 16th', () => {
  assert.deepEqual(quantisiere({ beat: 9.1, ab_beat: 8, zelle: Z() }), { schritt: 4, durchlauf: 0 });
  assert.deepEqual(quantisiere({ beat: 9.13, ab_beat: 8, zelle: Z() }), { schritt: 5, durchlauf: 0 });
});
test('a note just before the seam belongs to the next pass', () => {
  assert.deepEqual(quantisiere({ beat: 11.9, ab_beat: 8, zelle: Z() }), { schritt: 0, durchlauf: 1 });
});
test('speed doubles the grid', () => {
  assert.deepEqual(quantisiere({ beat: 9.1, ab_beat: 8, zelle: Z({ laenge_beats: 4, tempo_faktor: 2 }) }), { schritt: 9, durchlauf: 0 });
});
test('a note slightly before the start gives a non-negative step', () => {
  assert.deepEqual(quantisiere({ beat: 7.9, ab_beat: 8, zelle: Z() }), { schritt: 0, durchlauf: 0 });
  assert.deepEqual(quantisiere({ beat: 7.5, ab_beat: 8, zelle: Z() }), { schritt: 14, durchlauf: -1 });
});
test('length in steps', () => {
  assert.equal(laengeSchritte(9.0, 9.6, Z()), 2);
  assert.equal(laengeSchritte(9.0, 9.05, Z()), 1);
  assert.equal(laengeSchritte(9.0, 49, Z()), 16);
});
test('velocity rules', () => {
  assert.equal(aufVel(100, true), 100);
  assert.equal(aufVel(110, true), 100);
  assert.equal(aufVel(111, true), 127);
  assert.equal(aufVel(0, false), 1);
  assert.equal(aufVel(64, false), 64);
  assert.equal(aufVel(200, false), 127);
});
test('overdub on rb replaces the step', () => {
  const zelle = Z({ noten: [N('x', 1.0), N('y', 1.5)] });
  const b = flushBefehl({ spur_id: 's', slot: 1, zelle, rb: true, leeren: false, noten: [{ schritt: 4, durchlauf: 0, ton: 40, vel: 90, schritte: 1 }] });
  assert.deepEqual(b.weg, ['x']);
  assert.deepEqual(b.dazu, [{ beat: 1.0, laenge: 0.125, ton: 40, vel: 100 }]);
});
test('replace clears the cell once', () => {
  const zelle = Z({ noten: [N('x', 1.0), N('y', 1.5)] });
  const b = flushBefehl({ spur_id: 's', slot: 2, zelle, rb: true, leeren: true, noten: [{ schritt: 0, durchlauf: 0, ton: 36, vel: 127, schritte: 2 }] });
  assert.deepEqual([...b.weg].sort(), ['x', 'y']);
  assert.deepEqual(b.dazu, [{ beat: 0, laenge: 0.375, ton: 36, vel: 127 }]);
  assert.equal(b.spur_id, 's');
  assert.equal(b.slot, 2);
});
test('rb keeps the later of two notes on one step', () => {
  const b = flushBefehl({ spur_id: 's', slot: 1, zelle: Z(), rb: true, leeren: false, noten: [
    { schritt: 3, durchlauf: 0, ton: 36, vel: 100, schritte: 1 }, { schritt: 3, durchlauf: 0, ton: 38, vel: 100, schritte: 1 }] });
  assert.equal(b.dazu.length, 1);
  assert.equal(b.dazu[0].ton, 38);
});
test('bk keeps other pitches on the step', () => {
  const zelle = Z({ noten: [N('x', 1.0, 36), N('y', 1.0, 40)] });
  const b = flushBefehl({ spur_id: 's', slot: 1, zelle, rb: false, leeren: false, noten: [
    { schritt: 4, durchlauf: 0, ton: 36, vel: 64, schritte: 1 }, { schritt: 4, durchlauf: 0, ton: 43, vel: 64, schritte: 1 },
    { schritt: 4, durchlauf: 0, ton: 43, vel: 70, schritte: 1 }] });
  assert.deepEqual(b.weg, ['x']);
  assert.equal(b.dazu.length, 2);
  assert.equal(b.dazu.find((n) => n.ton === 43).vel, 70);
});
test('nothing to write gives null', () => {
  assert.equal(flushBefehl({ spur_id: 's', slot: 1, zelle: Z(), rb: true, leeren: false, noten: [] }), null);
});
test('flush is due one beat before the seam', () => {
  assert.equal(FLUSH_REST_BEATS, 1);
  assert.equal(flushFaellig({ beatJetzt: 10.9, ab_beat: 8, passBeats: 4, durchlauf: 0 }), false);
  assert.equal(flushFaellig({ beatJetzt: 11.0, ab_beat: 8, passBeats: 4, durchlauf: 0 }), true);
  assert.equal(flushFaellig({ beatJetzt: 8.49, ab_beat: 8, passBeats: 1, durchlauf: 0 }), false);
  assert.equal(flushFaellig({ beatJetzt: 8.5, ab_beat: 8, passBeats: 1, durchlauf: 0 }), true);
});
test('velocity constants equal the face', () => {
  assert.equal(RB_VEL, flaeche.RB_VEL);
  assert.equal(RB_AKZENT_VEL, flaeche.RB_AKZENT_VEL);
  assert.equal(AKZENT_AB, flaeche.AKZENT_AB);
});
test('a degenerate cell or beat throws RangeError', () => {
  assert.throws(() => quantisiere({ beat: 1, ab_beat: 0, zelle: Z({ laenge_beats: 0 }) }), RangeError);
  assert.throws(() => quantisiere({ beat: NaN, ab_beat: 0, zelle: Z() }), RangeError);
  assert.throws(() => laengeSchritte(0, 1, Z({ laenge_beats: 0 })), RangeError);
});
