// Wave 27: sentences of the proj tool texts that tests pin: the playback reload hint (P2) and how bars are counted in a meter other than 4/4 (P4).
import { projAendernVoll } from './support/proj_change_full.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { WERKZEUGE_PROJ } from '../hand_proj.ts';

const text = (name) => WERKZEUGE_PROJ.find((w) => w.name === name).description;
const aendernVoll = () => projAendernVoll(text('proj_aendern'));

test('P4: proj_aendern does not say the core counts bars of 4 beats; it says the core follows the project meter', () => {
  const d = aendernVoll();
  assert.doesNotMatch(d, /still counts bars of 4 beats/);
  assert.match(d, /the core counts bars of n beats too/);
  assert.match(d, /\/k\/taktart/);
  assert.match(d, /pattern clips stay 4 beats per cycle/, 'the cycle length of a pattern clip stays 4 beats at every meter');
});

test('P2: proj_aendern lists the kinds of change that reload the playback and names the hint', () => {
  const d = aendernVoll();
  assert.match(d, /Changes that reload the playback: clips and notes, inserts, racks, returns and routing, a device or sound change/);
  assert.match(d, /wiedergabe_neu_geladen/);
  assert.match(d, /short crackle/);
});
