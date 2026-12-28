// What the page takes over from the block size of the studio: a stored input latency counts only at the block size it
// was measured at, and the lead of a tempo ramp covers two blocks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findInput } from '../areas/devices/place_input.ts';
import { vorlaufBeats } from '../tempo_ramp.ts';

const konfig = (quantum) => ({ eingaenge: [{ k: 1, name: 'synth', audio: {}, frei_fuer_cypher: true,
  latenz: { samples: 700, streuung: 1, min: 699, max: 701, laeufe: 20, quantum, rate: 48000, art: 'kabel', gemessen_am: '2026-12-01T00:00:00.000Z' } }] });

test('a latency measured at another block size is not applied, and it comes back with that block size', () => {
  assert.equal(findInput(konfig(256), 'synth', 1, 256).latency, 700);
  assert.equal(findInput(konfig(256), 'synth', 1, 128).latency, null);
  assert.equal(findInput(konfig(128), 'synth', 1, 128).latency, 700);
});

test('the block size defaults to the one of the studio', () => {
  assert.equal(findInput(konfig(256), 'synth', 1).latency, 700);
});

test('lead of a tempo ramp: as before up to 256, longer above', () => {
  assert.equal(vorlaufBeats(200, 128), 0.1);
  assert.equal(vorlaufBeats(200, 256), 0.1);
  assert.ok(Math.abs(vorlaufBeats(200, 1024) - (0.0428 * 200) / 60) < 1e-12);
});
