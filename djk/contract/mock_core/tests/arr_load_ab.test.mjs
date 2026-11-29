// node --test tests/arr_load_ab.test.mjs: /k/arr/laden_ab in the stand-in (INTERFACES 4.11; studio jam stage 1, task A1).
// A load that waits for a master beat: receipt 1 at once, 3 at the swap (stamped with the swap sample and beat), 5 first when the beat had passed,
// 7 abbruch when a newer laden_ab, /k/arr/stopp or /k/set/neu drops it, 6 ki_gestoppt at the beat for cypher during Stop Cypher.
// A plain /k/arr/laden swaps at once and leaves the pending load in place.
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
  const cmd = (adr, typen, werte) => K.empfange(kodiere(adr, typen, werte), { port: 1 });
  const ab = (id, nr, ab_beat, quelle = 'andreas') => cmd('/k/arr/laden_ab', 'hsid', [BigInt(id), quelle, nr, ab_beat]);
  const laden = (id, nr) => cmd('/k/arr/laden', 'hsi', [BigInt(id), 'andreas', nr]);
  const stopp = (id) => cmd('/k/arr/stopp', 'hsi', [BigInt(id), 'andreas', 0]);
  return { K, log, bis, cmd, ab, laden, stopp };
}
const grund = (log, id) => log.filter((m) => m.adresse === '/q' && m.werte[0] === BigInt(id)).map((m) => `${m.werte[2]}${m.werte[5] ? '/' + m.werte[5] : ''}`);
const quittung = (log, id, status) => log.find((m) => m.adresse === '/q' && m.werte[0] === BigInt(id) && m.werte[2] === status);
const nrMeldung = (log) => log.filter((m) => m.adresse === '/zustand/arr').at(-1).werte[0];
const beiSample = (K, beat) => Math.ceil(K.uhr.sample(beat));

test('arr_laden_ab: a pending load swaps at its beat (1 at once, 3 at the beat with its sample and beat)', () => {
  const { K, log, bis, ab, laden } = kern();
  bis(2000);
  laden(1, 1);
  bis(K.jetzt + 1000);
  assert.equal(nrMeldung(log), 1);
  const beat = K.uhr.beat(K.jetzt) + 2;
  ab(2, 5, beat);
  bis(K.jetzt + 2000);
  assert.deepEqual(grund(log, 2), ['1'], 'pending');
  assert.equal(nrMeldung(log), 1, 'still the old nr');
  assert.deepEqual(K.arr.ab && { nr: K.arr.ab.nr, ab_beat: K.arr.ab.ab_beat }, { nr: 5, ab_beat: beat });
  bis(beiSample(K, beat) + 2000);
  assert.deepEqual(grund(log, 2), ['1', '3']);
  const q3 = quittung(log, 2, 3);
  assert.ok(Math.abs(q3.werte[4] - beat) < 1e-6, `beat ${q3.werte[4]} vs ${beat}`);
  assert.ok(Math.abs(Number(q3.werte[3]) - K.uhr.sample(beat)) <= 1, 'swap sample');
  assert.equal(nrMeldung(log), 5);
  assert.equal(K.arr.nr, 5);
  assert.equal(K.arr.ab, null);
});

test('arr_laden_ab: a newer pending load replaces the older (7 abbruch), only the second swaps', () => {
  const { K, log, bis, ab } = kern();
  bis(2000);
  const beat = K.uhr.beat(K.jetzt) + 3;
  ab(10, 2, beat);
  ab(11, 3, beat);
  bis(beiSample(K, beat) + 2000);
  assert.deepEqual(grund(log, 10), ['1', '7/abbruch']);
  assert.deepEqual(grund(log, 11), ['1', '3']);
  assert.equal(K.arr.nr, 3);
});

test('arr_laden_ab: a plain load swaps at once and leaves the pending one, which swaps at its beat', () => {
  const { K, log, bis, ab, laden } = kern();
  bis(2000);
  const beat = K.uhr.beat(K.jetzt) + 4;
  ab(20, 7, beat);
  laden(21, 2);
  bis(K.jetzt + 2000);
  assert.deepEqual(grund(log, 21), ['1', '3']);
  assert.equal(K.arr.nr, 2);
  assert.deepEqual(grund(log, 20), ['1'], 'still pending');
  bis(beiSample(K, beat) + 2000);
  assert.deepEqual(grund(log, 20), ['1', '3']);
  assert.equal(K.arr.nr, 7);
});

test('arr_laden_ab: a past beat swaps at once with 5 (then 3)', () => {
  const { K, log, bis, ab } = kern();
  bis(20000);
  ab(30, 4, 0.0);
  bis(K.jetzt + 2000);
  assert.deepEqual(grund(log, 30), ['1', '5', '3']);
  assert.equal(K.arr.nr, 4);
  assert.equal(K.arr.ab, null);
});

test('arr_laden_ab: stop drops the pending load (7 abbruch), no swap at the beat', () => {
  const { K, log, bis, ab, laden, stopp } = kern();
  bis(2000);
  laden(1, 1);
  const beat = K.uhr.beat(K.jetzt) + 4;
  ab(40, 6, beat);
  bis(K.jetzt + 1000);
  stopp(41);
  bis(beiSample(K, beat) + 2000);
  assert.deepEqual(grund(log, 40), ['1', '7/abbruch']);
  assert.equal(K.arr.nr, 1);
  assert.equal(K.arr.ab, null);
});

test('arr_laden_ab: /k/set/neu drops the pending load (7 abbruch)', () => {
  const { K, log, bis, ab, cmd } = kern();
  bis(2000);
  ab(50, 6, K.uhr.beat(K.jetzt) + 4);
  bis(K.jetzt + 1000);
  cmd('/k/set/neu', 'hsd', [51n, 'leitstand', 128]);
  bis(K.jetzt + 2000);
  assert.deepEqual(grund(log, 50), ['1', '7/abbruch']);
  assert.equal(K.arr.ab, null);
});

test('arr_laden_ab: a cypher load pending at the beat during Stop Cypher ends with 6 ki_gestoppt, no swap', () => {
  const { K, log, bis, ab, cmd } = kern();
  bis(2000);
  const beat = K.uhr.beat(K.jetzt) + 4;
  ab(60, 9, beat, 'cypher');
  bis(K.jetzt + 1000);
  cmd('/k/ki/stopp', 'hs', [61n, 'andreas']);
  bis(beiSample(K, beat) + 2000);
  assert.deepEqual(grund(log, 60), ['1', '6/ki_gestoppt']);
  assert.notEqual(K.arr.nr, 9);
  assert.equal(K.arr.ab, null);
});

test('arr_laden_ab: refusals: nr below 0 and a beat that is not finite or below 0 are ausserhalb_bereich; cypher in Stop Cypher is ki_gestoppt', () => {
  const { K, log, bis, ab, cmd } = kern();
  bis(2000);
  ab(70, -1, 4.0);
  ab(71, 1, -1.0);
  ab(72, 1, Infinity);
  ab(73, 1, NaN);
  bis(K.jetzt + 1000);
  for (const id of [70, 71, 72, 73]) assert.deepEqual(grund(log, id), ['6/ausserhalb_bereich'], `id ${id}`);
  cmd('/k/ki/stopp', 'hs', [74n, 'andreas']);
  bis(K.jetzt + 1000);
  ab(75, 1, 4.0, 'cypher');
  bis(K.jetzt + 1000);
  assert.deepEqual(grund(log, 75), ['6/ki_gestoppt']);
  assert.equal(K.arr.ab, null);
});
