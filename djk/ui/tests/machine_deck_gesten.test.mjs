// Step edits of the compact deck (maschine/deck_gesten.js, pure): click toggle, vertical drag value, shift / alt marks and the roll hit test.
// Each edit returns a NEW cell built with the readers and writers of the large faces, so the compact deck writes exactly what the large view would.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schalte, setzeWert, markiere, rolleTreffer, zugWert, ZUG_SCHWELLE } from '../public/maschine/deck_gesten.js';
import { trigsAusZelle } from '../public/maschine/bar_model.js';
import { schritteAusZelle as rbSchritte } from '../public/maschine/rb_schritte.js';
import * as LL from '../public/maschine/lowline.js';
import * as RW from '../public/maschine/rawline.js';

const note = (beat, ton, vel = 100, laenge = 0.25, extra = {}) => ({ beat, ton, vel, laenge, ...extra });
const zelle = (noten = [], extra = {}) => ({ name: 'P1', farbe: 0, art: 'midi', laenge_beats: 4, noten, ...extra });

test('TAKT: a click puts a trig on an empty step, a second click removes it; an empty slot gets a new cell', () => {
  const an = schalte('takt16', null, 4, 1);
  assert.equal(an.name, 'P1');
  assert.equal(an.laenge_beats, 4);
  assert.deepEqual(trigsAusZelle(an, 16).map((t) => !!t).map(Number), [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const aus = schalte('takt16', an, 4, 1);
  assert.equal(aus.noten.length, 0);
  assert.equal(an.noten.length, 1, 'the input cell is never changed');
});

test('TAKT: a new trig takes the pitch of the first trig of the track and velocity 100', () => {
  const z = zelle([note(0, 36, 80)]);
  const neu = schalte('takt16', z, 8, 1);
  const t = trigsAusZelle(neu, 16)[8];
  assert.equal(t.ton, 36);
  assert.equal(t.vel, 100);
});

test('TAKT: a click beyond the cell length changes nothing', () => {
  assert.equal(schalte('takt16', zelle(), 16, 1), null);
});

test('TAKT: the drag value sets the velocity (1..127), a missing trig is created first', () => {
  const z = zelle([note(0, 36, 100)]);
  assert.equal(trigsAusZelle(setzeWert('takt16', z, 0, 1, 64), 16)[0].vel, 64);
  assert.equal(trigsAusZelle(setzeWert('takt16', z, 0, 1, 500), 16)[0].vel, 127);
  assert.equal(trigsAusZelle(setzeWert('takt16', z, 0, 1, -5), 16)[0].vel, 1);
  const neu = setzeWert('takt16', z, 6, 1, 90);
  assert.equal(trigsAusZelle(neu, 16)[6].vel, 90);
  assert.equal(trigsAusZelle(neu, 16)[6].ton, 36);
});

test('TAKT: shift toggles the accent velocity of a trig (127 <-> 100), nothing on an empty step; alt has no meaning', () => {
  const z = zelle([note(0, 36, 100)]);
  const laut = markiere('takt16', z, 0, 1, 'akzent');
  assert.equal(trigsAusZelle(laut, 16)[0].vel, 127);
  assert.equal(trigsAusZelle(markiere('takt16', laut, 0, 1, 'akzent'), 16)[0].vel, 100);
  assert.equal(markiere('takt16', z, 3, 1, 'akzent'), null);
  assert.equal(markiere('takt16', z, 0, 1, 'slide'), null);
});

test('RB-338: a click toggles a note, a new note takes the key of the note before it; accent and slide are marks of a note', () => {
  const z0 = schalte('rb338', null, 2, 3);
  assert.equal(z0.name, 'P3');
  assert.equal(rbSchritte(z0, 16)[2].gate, 'note');
  const z1 = schalte('rb338', z0, 2, 3);
  assert.equal(rbSchritte(z1, 16)[2].gate, 'pause');
  const mit = { ...zelle([note(0, 36 + 5, 100)]) };
  const z2 = schalte('rb338', mit, 4, 1);
  assert.equal(rbSchritte(z2, 16)[4].taste, 5, 'the key of the note before');
  const akz = markiere('rb338', mit, 0, 1, 'akzent');
  assert.equal(rbSchritte(akz, 16)[0].akzent, true);
  assert.equal(markiere('rb338', mit, 5, 1, 'akzent'), null, 'a pause has no accent');
  const zwei = zelle([note(0, 41), note(0.25, 43)]);   // a slide reaches over the start of the NEXT note
  assert.equal(rbSchritte(markiere('rb338', zwei, 0, 1, 'slide'), 16)[0].slide, true);
});

test('RB-338: the drag value is the accent (the velocity of the 303 is accent or not): up = accent, down = none', () => {
  const mit = zelle([note(0, 40, 100)]);
  assert.equal(rbSchritte(setzeWert('rb338', mit, 0, 1, 127), 16)[0].akzent, true);
  const akz = zelle([note(0, 40, 127)]);
  assert.equal(rbSchritte(setzeWert('rb338', akz, 0, 1, 60), 16)[0].akzent, false);
  const neu = setzeWert('rb338', mit, 3, 1, 127);
  assert.equal(rbSchritte(neu, 16)[3].gate, 'note');
  assert.equal(rbSchritte(neu, 16)[3].akzent, true);
});

for (const [typ, M] of [['lowline', LL], ['rawline', RW]]) {
  test(`${typ}: a click at a pitch puts a note there, a click on the note takes it off, a click at another pitch of a used step moves it`, () => {
    const z0 = schalte(typ, null, 4, 1, { ton: 40 });
    const s0 = M.schritteAusZelle(z0, 16);
    assert.equal(s0[4].an, true);
    assert.equal(s0[4].ton, 40);
    assert.equal(M.schritteAusZelle(schalte(typ, z0, 4, 1, { ton: 40 }), 16)[4].an, false, 'the same pitch: off');
    const bewegt = M.schritteAusZelle(schalte(typ, z0, 4, 1, { ton: 43 }), 16);
    assert.equal(bewegt[4].an, true);
    assert.equal(bewegt[4].ton, 43, 'another pitch: the note moves');
  });

  test(`${typ}: the drag value is the pitch of the note; shift is the accent, alt the slide`, () => {
    const z0 = schalte(typ, null, 2, 1, { ton: 40 });
    assert.equal(M.schritteAusZelle(setzeWert(typ, z0, 2, 1, 47), 16)[2].ton, 47);
    assert.equal(M.schritteAusZelle(setzeWert(typ, z0, 2, 1, 400), 16)[2].ton, 127, 'clamped');
    const akz = markiere(typ, z0, 2, 1, 'akzent');
    assert.ok(M.schritteAusZelle(akz, 16)[2].acc > 0);
    assert.ok(M.schritteAusZelle(markiere(typ, akz, 2, 1, 'akzent'), 16)[2].acc === 0);
    const sl = markiere(typ, z0, 2, 1, 'slide');
    assert.ok(M.schritteAusZelle(sl, 16)[2].slide > 0);
    assert.equal(markiere(typ, z0, 5, 1, 'akzent'), null, 'an empty step has no mark');
  });
}

test('the roll hit test: pointer position to step and pitch (top row = highest pitch), clamped into the window', () => {
  const rect = { left: 10, top: 20, width: 160, height: 120 };
  // window of steps 16..31 (16 columns of 10 px), pitches 48..59 (12 rows of 10 px)
  const t = (x, y) => rolleTreffer(rect, x, y, { ab: 16, n: 16, lo: 48, hi: 59 });
  assert.deepEqual(t(10, 20), { i: 16, ton: 59 });
  assert.deepEqual(t(19, 29), { i: 16, ton: 59 });
  assert.deepEqual(t(20, 30), { i: 17, ton: 58 });
  assert.deepEqual(t(169, 139), { i: 31, ton: 48 });
  assert.deepEqual(t(-50, 500), { i: 16, ton: 48 }, 'outside: clamped');
  assert.deepEqual(t(900, -9), { i: 31, ton: 59 });
});

test('the drag value follows the vertical distance: up is more, a small movement is no drag', () => {
  assert.equal(ZUG_SCHWELLE >= 3, true);
  assert.equal(zugWert('takt16', 100, -16), 100 + Math.round(16 * 127 / 80), 'up 16 px');
  assert.equal(zugWert('takt16', 100, 16) < 100, true);
  assert.equal(zugWert('rb338', 100, -10), 127, 'RB: up past the threshold is the accent');
  assert.equal(zugWert('rb338', 127, 10), 100, 'RB: down is none');
  // roll: one pitch per row height (given in px per pitch)
  assert.equal(zugWert('lowline', 40, -20, 10), 42);
  assert.equal(zugWert('rawline', 40, 25, 10), 38, 'rounded to the nearest pitch');
});
