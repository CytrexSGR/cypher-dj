// Visible range of a machine sequence (maschine/area_choice.js): the bars chips shared by the DJ place and the large view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sichtSchritte, schrittFenster, bereichVon, BEREICH_VORGABE } from '../public/maschine/area_choice.js';

test('steps shown follow the chosen bars and never exceed the pattern', () => {
  assert.equal(sichtSchritte(1, 64), 16);
  assert.equal(sichtSchritte(2, 64), 32);
  assert.equal(sichtSchritte(4, 16), 16);
  assert.equal(sichtSchritte('all', 48), 48);
  assert.equal(sichtSchritte('quatsch', 48), 48);
});

test('the window follows the playhead page by page', () => {
  assert.deepEqual(schrittFenster(1, 64, 37), { ab: 32, n: 16 });
  assert.deepEqual(schrittFenster(2, 48, 40), { ab: 32, n: 16 });   // the last page is cut at the pattern end
  assert.deepEqual(schrittFenster(1, 64, null), { ab: 0, n: 16 });
  assert.deepEqual(schrittFenster('all', 64, 50), { ab: 0, n: 64 });
});

test('an unknown choice reads as the default', () => {
  assert.equal(bereichVon({}), BEREICH_VORGABE);
  assert.equal(bereichVon({ bereich: 2 }), 2);
  assert.equal(bereichVon({ bereich: 3 }), BEREICH_VORGABE);
});

test('S-FEIN: without sb the old behaviour; at 1/32 a bar is 32 steps, a page stays 16', () => {
  for (const [w, l, lauf] of [[1, 64, 37], [2, 48, 40], [4, 16, 5], ['all', 64, 50], [1, 64, null]]) {
    assert.deepEqual(schrittFenster(w, l, lauf), schrittFenster(w, l, lauf, 0.25));
    assert.equal(sichtSchritte(w, l), sichtSchritte(w, l, 0.25));
  }
  assert.equal(sichtSchritte(1, 128, 0.125), 32);
  assert.equal(sichtSchritte(2, 128, 0.125), 64);
  assert.equal(sichtSchritte(2, 40, 0.125), 40);
  assert.equal(sichtSchritte('all', 100, 0.125), 100);
  assert.deepEqual(schrittFenster(1, 128, 70, 0.125), { ab: 64, n: 32 });
  assert.deepEqual(schrittFenster(1, 128, null, 0.125), { ab: 0, n: 32 });
});
