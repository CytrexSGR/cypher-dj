// Broadcast page store: the live spectrum arrives as /zustand/spektrum {kanal, rahmen, pegel} (contract/osc.json), pegel being 29 integers in 0.1 dB as one
// comma separated string; only the recorded probe events carry an array `baender`. The page must read both.
import test from 'node:test';
import assert from 'node:assert/strict';
import { leererZustand, uebernimm } from '../public/sende/state.js';

test('a frame as the core sends it (pegel, 0.1 dB) fills the spectrum in dB', () => {
  const z = leererZustand();
  const pegel = Array.from({ length: 29 }, (_, i) => -300 + i * 5).join(',');
  uebernimm(z, '/zustand/spektrum', { kanal: 'master', rahmen: 1, pegel });
  assert.equal(z.spektrum?.length, 29);
  assert.equal(z.spektrum[0], -30);
  assert.ok(Math.abs(z.spektrum[28] - -16) < 1e-5);
});

test('spectrum source 0 empties the spectrum (no frozen picture), a late frame does not bring it back, another source fills it again', () => {
  const z = leererZustand();
  const frame = { kanal: 'master', rahmen: 1, pegel: Array(29).fill(-120).join(',') };
  const source = (wert) => uebernimm(z, '/e/regler', { pfad: 'spektrum/kanal', wert, halter: 'frei', beat: 1 });
  source(14);
  uebernimm(z, '/zustand/spektrum', frame);
  assert.equal(z.spektrum?.length, 29);
  source(0);
  assert.equal(z.spektrum, null);
  uebernimm(z, '/zustand/spektrum', frame);
  assert.equal(z.spektrum, null);
  source(14);
  uebernimm(z, '/zustand/spektrum', frame);
  assert.equal(z.spektrum?.length, 29);
});

test('a malformed frame changes nothing; the probe events (baender) still work', () => {
  const z = leererZustand();
  uebernimm(z, '/zustand/spektrum', { kanal: 'master', rahmen: 1, pegel: '1,2,3' });
  assert.equal(z.spektrum, null);
  z.probe = true;
  uebernimm(z, '/zustand/spektrum', { baender: Array(29).fill(-12) });
  assert.equal(z.spektrum[3], -12);
});
