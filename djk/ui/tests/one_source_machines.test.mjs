// One source (train F, page strand, T2): the groove machine and SEQ routes take place numbers and player paths from the pult module.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isPlaceNumber, PLACE_EXPECTED, platzVon, playerPathOfPlace } from '../areas/live/machine_arg.ts';
import { DECK_AKTION } from '../areas/lernziele/weiterleitung.ts';
import { pultPlaceNumbers, pultContainerPlayer } from '../public/pult.js';

test('the wrong-place message is built from the place count', () => {
  assert.equal(PLACE_EXPECTED, `platz: integer 1..${pultPlaceNumbers.length} expected`);
});

test('isPlaceNumber is true exactly for the places', () => {
  const probe = [0, ...pultPlaceNumbers, pultPlaceNumbers.length + 1, 1.5, '2', null];
  assert.deepEqual(probe.filter((p) => isPlaceNumber(p)), [...pultPlaceNumbers]);
});

test('platzVon refuses a place beyond the console with a 400 and the text', () => {
  assert.deepEqual(pultPlaceNumbers.map((p) => platzVon({ platz: p })), [...pultPlaceNumbers]);
  assert.throws(() => platzVon({ platz: pultPlaceNumbers.length + 1 }), (e) => e.code === 400 && e.fehler === 'argument_ungueltig' && e.extra.text === PLACE_EXPECTED);
});

test('the player path of a place with a player is deck/<n>, a place without one has none', () => {
  for (const n of pultPlaceNumbers) assert.equal(playerPathOfPlace(n), pultContainerPlayer[n - 1] === null ? null : 'deck/' + pultContainerPlayer[n - 1]);
  assert.equal(playerPathOfPlace(5), null);
});

test('DECK_AKTION is the frozen expression', () => {
  const o = JSON.parse(fs.readFileSync(new URL('./fixtures/one_source/regex_t2.json', import.meta.url), 'utf8')).DECK_AKTION;
  assert.equal(DECK_AKTION.source, o.source);
  assert.equal(DECK_AKTION.flags, '');
  assert.equal(DECK_AKTION.flags, o.flags);
});
