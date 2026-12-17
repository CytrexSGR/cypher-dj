// Large views of the machines: the pure part (window, wrapping, cell states) of maschine/gross_sequenz.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fensterVon, seiteZuSchritt, seitenImFenster, spaltenFuer, zeilenVon, trigZelle, rbZelle, zellSchluessel, laengeMax, laufImFenster }
  from '../public/maschine/gross_sequenz.js';

test('window: all shows the whole pattern, a range follows the playhead until a page is pinned', () => {
  assert.deepEqual(fensterVon({ bereich: 'all', laenge: 64, lauf: 40 }), { ab: 0, n: 64 });
  assert.deepEqual(fensterVon({ bereich: 1, laenge: 64, lauf: 40 }), { ab: 32, n: 16 });
  assert.deepEqual(fensterVon({ bereich: 2, laenge: 64, lauf: 40 }), { ab: 32, n: 32 });
  assert.deepEqual(fensterVon({ bereich: 1, laenge: 64, lauf: 40, fest: 3 }), { ab: 0, n: 16 });
  assert.deepEqual(fensterVon({ bereich: 2, laenge: 64, lauf: 3, fest: seiteZuSchritt(3) }), { ab: 32, n: 32 });
  assert.deepEqual(fensterVon({ bereich: 4, laenge: 16, lauf: 5 }), { ab: 0, n: 16 });   // a short pattern is shown whole
  assert.deepEqual(fensterVon({ bereich: 1, laenge: 24, lauf: null, fest: 20 }), { ab: 16, n: 8 });   // the cut last page
});

test('pages lit for a window', () => {
  assert.deepEqual(seitenImFenster({ ab: 32, n: 32 }), [2, 3]);
  assert.deepEqual(seitenImFenster({ ab: 0, n: 64 }), [0, 1, 2, 3]);
  assert.deepEqual(seitenImFenster({ ab: 16, n: 8 }), [1]);
});

test('wrapping: a window that fits stays one row, else rows of 2 bars, else of 1 bar', () => {
  assert.equal(spaltenFuer({ n: 64, breite: 1400, kopf: 64 }), 64);
  assert.equal(spaltenFuer({ n: 64, breite: 700, kopf: 64 }), 32);
  assert.equal(spaltenFuer({ n: 64, breite: 400, kopf: 64 }), 16);
  assert.equal(spaltenFuer({ n: 16, breite: 100, kopf: 64 }), 16);   // one bar never wraps
  assert.equal(spaltenFuer({ n: 32, breite: 400, kopf: 64 }), 16);
  assert.equal(spaltenFuer({ n: 64, breite: 0 }), 64);   // not measured yet
});

test('rows of a window', () => {
  assert.deepEqual(zeilenVon({ ab: 0, n: 64 }, 32), [{ ab: 0, n: 32 }, { ab: 32, n: 32 }]);
  assert.deepEqual(zeilenVon({ ab: 0, n: 40 }, 16), [{ ab: 0, n: 16 }, { ab: 16, n: 16 }, { ab: 32, n: 8 }]);
  assert.deepEqual(zeilenVon({ ab: 16, n: 16 }, 16), [{ ab: 16, n: 16 }]);
});

test('cell states: trig brightness, RB-338 step with name, accent, slide, tie', () => {
  assert.deepEqual(trigZelle(null), { an: false });
  assert.equal(trigZelle({ vel: 127 }).vel, 1);
  assert.ok(trigZelle({ vel: 1 }).vel >= 0.05);
  const name = (t) => `n${t}`;
  assert.deepEqual(rbZelle({ gate: 'note', taste: 3, oktave: 1, akzent: true, slide: false }, name), { an: true, akzent: true, slide: false, text: 'n51', vel: 1 });
  assert.equal(rbZelle({ gate: 'halten' }, name).halten, true);
  assert.equal(rbZelle({ gate: 'pause' }, name).an, false);
  assert.equal(rbZelle({ gate: 'pause' }, name).text, '·', 'rest text');
  assert.notEqual(zellSchluessel({ an: true, vel: 1 }), zellSchluessel({ an: true, vel: 0.5 }));
});

test('playhead and length helpers', () => {
  assert.equal(laufImFenster(40, { ab: 32, n: 16 }), 40);
  assert.equal(laufImFenster(10, { ab: 32, n: 16 }), null);
  assert.equal(laufImFenster(null, { ab: 0, n: 16 }), null);
  assert.equal(laengeMax([16, 64, 32]), 64);
  assert.equal(laengeMax([4]), 16);
});

test('S-FEIN: at 1/32 a bar is 32 steps; without sb everything is as before', () => {
  assert.deepEqual(fensterVon({ bereich: 1, laenge: 128, lauf: 70, sb: 0.125 }), { ab: 64, n: 32 });
  assert.deepEqual(fensterVon({ bereich: 2, laenge: 128, lauf: 70, sb: 0.125 }), { ab: 64, n: 64 });
  assert.deepEqual(fensterVon({ bereich: 1, laenge: 64, lauf: 40, sb: 0.25 }), fensterVon({ bereich: 1, laenge: 64, lauf: 40 }));
  // a page of step keys is 16 steps at any step size
  assert.equal(seiteZuSchritt(3), 48);
  assert.deepEqual(seitenImFenster({ ab: 64, n: 32 }), [4, 5]);
  // wrapping: a 1/32 bar (32 steps) stays whole on a wide screen and breaks into 16 on a narrow one; 1/16 unchanged
  assert.equal(spaltenFuer({ n: 32, breite: 1400, kopf: 64, sb: 0.125 }), 32);
  assert.equal(spaltenFuer({ n: 64, breite: 1400, kopf: 64, sb: 0.125 }), 64);
  assert.equal(spaltenFuer({ n: 128, breite: 1400, kopf: 64, sb: 0.125 }) % 32, 0);
  assert.equal(spaltenFuer({ n: 64, breite: 400, kopf: 64, sb: 0.125 }), 16);
  for (const n of [16, 32, 64]) for (const breite of [0, 400, 700, 1400]) assert.equal(spaltenFuer({ n, breite, kopf: 64 }), spaltenFuer({ n, breite, kopf: 64, sb: 0.25 }));
  assert.equal(laengeMax([16, 64, 32], 0.125), 64);
  assert.equal(laengeMax([4], 0.125), 32);
});
