// STEP KEYS: one switch in the page server, read by the page (stand, event) and the bridges (GET /maschine/vorn).
import test from 'node:test';
import assert from 'node:assert/strict';
import { SchrittTasten } from '../areas/live/machine_schritt_tasten.ts';

test('STEP KEYS: off at start, toggle without argument, explicit set, one event per change', () => {
  const ev = [];
  const s = new SchrittTasten((f) => ev.push(f));
  assert.equal(s.an, false);
  assert.deepEqual(s.lesen().j, { an: false });
  assert.deepEqual(s.schreiben({}).j, { ok: true, an: true }, 'no `an` toggles');
  assert.deepEqual(s.schreiben({ an: true }).j, { ok: true, an: true }, 'setting the same state again');
  assert.deepEqual(s.schreiben({ an: false }).j, { ok: true, an: false });
  assert.deepEqual(ev, [{ schritt_tasten: true }, { schritt_tasten: false }], 'only real changes are broadcast');
});

test('STEP KEYS: refuses a wrong argument', () => {
  const s = new SchrittTasten(() => {});
  assert.throws(() => s.schreiben({ an: 'ja' }), (e) => e.code === 400);
  assert.throws(() => s.schreiben({ x: 1 }), (e) => e.code === 400);
  assert.equal(s.an, false);
});

import { schrittTastenEreignis } from '../public/maschine/model.js';
import { baueAufnahmeLeiste } from '../public/maschine/recording_leiste.js';

test('page: the event sets the switch in every stand entry; true only when something changed', () => {
  const stand = { 1: { spuren: [] }, 2: null, 3: { spuren: [], schritt_tasten: true } };
  assert.equal(schrittTastenEreignis(stand, { schritt_tasten: true }), true);
  assert.deepEqual([stand[1].schritt_tasten, stand[3].schritt_tasten], [true, true]);
  assert.equal(schrittTastenEreignis(stand, { schritt_tasten: true }), false);
  assert.equal(schrittTastenEreignis(stand, { schritt_tasten: false }), true);
});
