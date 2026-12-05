// K3: the two range labels under a knob. The minimum drops its unit when both ends share it, so neighbouring knobs do not run into each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bereichTexte } from '../public/panel_skala.js';

test('a shared unit is written once, on the maximum', () => {
  assert.deepEqual(bereichTexte('-100.0 dB', '0.0 dB'), ['-100.0', '0.0 dB']);
  assert.deepEqual(bereichTexte('-14.0 steps', '14.0 steps'), ['-14.0', '14.0 steps']);
});
test('different units, no unit and a unit-like tail stay as they are', () => {
  assert.deepEqual(bereichTexte('0.00 ms', '2.00 s'), ['0.00 ms', '2.00 s']);
  assert.deepEqual(bereichTexte('0.00 Hz', '1.00 kHz'), ['0.00 Hz', '1.00 kHz']);
  assert.deepEqual(bereichTexte('-1.00', '1.00'), ['-1.00', '1.00']);
  assert.deepEqual(bereichTexte('0 %', '100 %'), ['0', '100 %']);
  assert.deepEqual(bereichTexte('-', '1.00 dB'), ['-', '1.00 dB']);
});
