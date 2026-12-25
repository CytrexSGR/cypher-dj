// A frozen host track whose scale follows the project has the key in its audio: a change of the key or of the harmony lane drops the freeze.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';

const step = (p, b) => fuehreAus(p, b).projekt;
const frozenWith = (midi) => {
  let p = step(neuesProjekt('x'), { befehl: 'spur_neu', art: 'instrument', name: 'Surge', geraet: { art: 'wirt' } });
  p = step(p, { befehl: 'midi_stufe_setzen', spur_id: 's1', midi });
  p = step(p, { befehl: 'tonart_setzen', grundton: 9, skala: 'minor' });
  const q = structuredClone(p);
  q.spuren[0].freeze = { datei: 'f.wav', frames: 10, kennung: 1, sha256: 'a'.repeat(64) };
  return q;
};
const KEY = { befehl: 'tonart_setzen', grundton: 2, skala: 'major' };
const LANE = { befehl: 'harmonie_setzen', eintraege: [{ beat: 0, grundton: 4, skala: 'major' }] };
const freeze = (p, b) => step(p, b).spuren[0].freeze;

test('a track that follows the project key loses its freeze with the key and with the harmony lane', () => {
  const p = frozenWith({ skala: { quelle: 'projekt' } });
  assert.equal(freeze(p, KEY), null, 'another key');
  assert.equal(freeze(p, { befehl: 'tonart_setzen', aus: true }), null, 'no key any more');
  assert.equal(freeze(p, LANE), null, 'a harmony lane');
  assert.notEqual(freeze(p, { befehl: 'tonart_setzen', grundton: 9, skala: 'minor' }), null, 'the same key again');
});

test('a fixed scale, a stage that is off and a track without a scale keep the freeze', () => {
  for (const midi of [{ skala: { grundton: 0, skala: 'major' } }, { aus: true, skala: { quelle: 'projekt' } }, { chance: 90 }]) {
    const p = frozenWith(midi);
    assert.notEqual(freeze(p, KEY), null, JSON.stringify(midi));
    assert.notEqual(freeze(p, LANE), null, JSON.stringify(midi));
  }
});
