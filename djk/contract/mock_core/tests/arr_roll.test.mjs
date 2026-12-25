// node --test tests/arr_roll.test.mjs: /k/arr/roll (note repeat, INTERFACES 4.11) in the stand-in: the refusals of the core, the command recorded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { neuerKern } from '../module.mjs';
import { kodiere } from '../osc.mjs';
import { arbeitsbestand } from './help.mjs';

const cfg = { arbeitsbestand: arbeitsbestand() };
function kern() {
  const log = [];
  const K = neuerKern({ cfg, mutationen: [], sende: (m) => { if (m.ports.includes(1)) log.push(m); } });
  K.empfange(kodiere('/k/hallo', 'sii', ['t', 1, 1]), { port: 1 });
  const bis = (s) => { while (K.jetzt <= s) K.block(); };
  const roll = (id, quelle, spur, ton, vel, len, ab, swing) => K.empfange(kodiere('/k/arr/roll', 'hsiiiddf', [BigInt(id), quelle, spur, ton, vel, len, ab, swing]), { port: 1 });
  return { K, log, bis, roll };
}
const grund = (log, id) => log.filter((m) => m.adresse === '/q' && m.werte[0] === BigInt(id)).map((m) => `${m.werte[2]}${m.werte[5] ? '/' + m.werte[5] : ''}`);

test('arr_roll: start, new velocity and end are acknowledged 1, 3 and recorded', () => {
  const { K, log, bis, roll } = kern();
  roll(1, 'andreas', 1, 42, 90, 0.25, 8, 0.5);
  roll(2, 'andreas', 1, 42, 120, 0.25, 8, 0.5);
  roll(3, 'andreas', 1, 42, 0, 0, 0, 0.5);
  bis(4000);
  for (const id of [1, 2, 3]) assert.deepEqual(grund(log, id), ['1', '3'], `command ${id}`);
  assert.deepEqual(K.arr.rollen.map((r) => [r.vel, r.laenge_beats, r.ab_beat]), [[90, 0.25, 8], [120, 0.25, 8], [0, 0, 0]]);
});

test('arr_roll: a spacing outside 1/64 to 1/4 note, a swing outside 50..80 and a bad track are refused', () => {
  const { K, log, bis, roll } = kern();
  roll(10, 'andreas', 0, 42, 90, 0.25, 0, 0.5);
  roll(11, 'andreas', 1, 128, 90, 0.25, 0, 0.5);
  roll(12, 'andreas', 1, 42, 90, 2, 0, 0.5);
  roll(13, 'andreas', 1, 42, 90, 0.05, 0, 0.5);
  roll(14, 'andreas', 1, 42, 90, 0.25, 0, 0.9);
  bis(4000);
  assert.deepEqual(grund(log, 10), ['6/spur_bereich']);
  for (const id of [11, 12, 13, 14]) assert.deepEqual(grund(log, id), ['6/ausserhalb_bereich'], `command ${id}`);
  assert.deepEqual(K.arr.rollen, []);
});
