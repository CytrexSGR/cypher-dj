// The hand tool `wave`: the new ops and the batch actions are checked before any call goes out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WERKZEUGE_WAVE } from '../hand_wave.ts';

const wave = WERKZEUGE_WAVE.find((w) => w.name === 'wave');

test('wave: the schema lists the processing ops and the batch actions', () => {
  const s = wave.inputSchema.properties;
  assert.ok(s.aktion.enum.includes('batch') && s.aktion.enum.includes('batch_stand'));
  for (const op of ['dehnen', 'tonhoehe', 'preverb']) assert.ok(s.ops.items.properties.op.enum.includes(op), op);
});

test('wave batch: bad arguments are refused before a call', async () => {
  const ruf = async (p) => (await wave.lauf(p)).j.fehler;
  assert.equal(await ruf({ aktion: 'batch', ops: [], quellen: [], ziel_ordner: '/x' }), 'argument_ungueltig');
  assert.equal(await ruf({ aktion: 'batch', ops: [{ op: 'nope' }], quellen: [], ziel_ordner: '/x' }), 'argument_ungueltig');
  assert.equal(await ruf({ aktion: 'batch', ops: [{ op: 'gain', db: 1 }], quellen: 'x', ziel_ordner: '/x' }), 'argument_ungueltig');
  assert.equal(await ruf({ aktion: 'batch', ops: [{ op: 'gain', db: 1 }], quellen: [], ziel_ordner: '' }), 'argument_ungueltig');
  assert.equal(await ruf({ aktion: 'batch_stand' }), 'argument_ungueltig');
});
