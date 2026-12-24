// one source, train G closing: the ties of the hand's literals that stay (voice channels, value range rows) and the deck enum that
// reads the players from pult.json. The expectations are computed from the generated console lists, not from a second literal.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bereichVon } from '../hand_areas.ts';
import { WERKZEUGE_WEITER } from '../hand_weiter.ts';
import { WERKZEUGE_LIVE } from '../hand_live.ts';
import { pultBkStreams, pultSendNumbers, pultSends, pultArrReturns, pultPlayerNumbers } from '../../contract/pult.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const LIVE = fs.readFileSync(path.join(HIER, '..', 'hand_live.ts'), 'utf8');

/** the quoted entries of the bracket list that follows `anchor` (after = true) or ends right before it (after = false) */
const listAt = (block, anchor, after) => {
  const at = block.indexOf(anchor);
  assert.ok(at >= 0, `hand_live.ts stimme kanal: anchor ${anchor} not found (the tie went blind)`);
  const open = after ? block.indexOf('[', at) : block.lastIndexOf('[', at);
  const close = block.indexOf(']', open);
  return [...block.slice(open, close + 1).matchAll(/'([^']+)'/g)].map((m) => m[1]);
};

test('stimme channels: the enum and the runtime check are equal and follow the bk streams (instrument graphs run on stream channels only)', () => {
  const start = LIVE.indexOf("name: 'stimme'");
  assert.ok(start >= 0, 'hand_live.ts stimme kanal: tool stimme not found');
  const next = LIVE.indexOf("{ name: '", start + 1);
  const block = LIVE.slice(start, next < 0 ? undefined : next);
  const schema = listAt(block, 'kanal: { type', true);
  const check = listAt(block, 'includes(p.kanal', false);
  assert.equal(schema.length, 3, 'hand_live.ts stimme kanal: the schema list must hold three entries');
  assert.deepEqual(check, schema, 'hand_live.ts stimme kanal: the enum and the runtime check differ');
  const erz = schema.filter((x) => x.startsWith('erz/')).map((x) => Number(x.slice(4)));
  assert.equal(erz.length, 3, 'hand_live.ts stimme kanal: three erz entries expected (no pad strip: they take effect graphs only)');
  for (const n of erz) assert.ok(pultBkStreams.includes(n), `hand_live.ts stimme kanal: erz/${n} is no bk stream of pult.json`);
});

test('send ranges: the value range rows read one send digit and cover every send and return', () => {
  const dB = { min: -200, max: 0, einheit: 'dB' };
  for (const s of pultSendNumbers) {
    assert.deepEqual(bereichVon(`deck/1/send/${s}`), dB, `deck/1/send/${s}`);
    assert.deepEqual(bereichVon(`fx/${s}/rueckweg`), dB, `fx/${s}/rueckweg`);
  }
  for (let r = 1; r <= pultArrReturns; r++) assert.deepEqual(bereichVon(`spur/1/send/${r}`), dB, `spur/1/send/${r}`);
  assert.ok(Math.max(pultSends, pultArrReturns) <= 9, 'hand_areas.ts reads one send digit: more than 9 sends or returns need a wider row');
});

test('deck enum: the weiter tool offers the players of pult.json', () => {
  const w = WERKZEUGE_WEITER.find((x) => x.name === 'weiter');
  assert.ok(w, 'tool weiter exists');
  assert.deepEqual(w.inputSchema.properties.deck.enum, [...pultPlayerNumbers]);
});

test('ansage target: the einheit range covers the sends of pult.json', () => {
  const w = WERKZEUGE_LIVE.find((x) => x.name === 'ansage');
  assert.ok(w, 'tool ansage exists');
  const einheit = w.inputSchema.properties.ziel.properties.einheit;
  assert.equal(einheit.minimum, 1, 'hand_live.ts ansage ziel.einheit: the lowest send is 1');
  assert.equal(einheit.maximum, pultSends, 'hand_live.ts ansage ziel.einheit: the maximum differs from the sends of pult.json');
});
