// P3-kit T3: Strudel fields on a kit target become the parameter tail of /erz/ev (codes in contract/osc_addresses.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { dekodiere } from '../../contract/mock_core/osc.mjs';
import { kompiliere } from '../src/compile.mjs';
import { Planer } from '../src/planner.mjs';
import { ERZ_PARAMETER as P } from '../../contract/osc_addresses.ts';

const KIT = { name: 't', note: new Map([['bd:0', 0], ['hh:0', 1]]), bank: new Map([['bd', 1], ['hh', 1]]) };
const m = (t) => kompiliere(t).muster;

function lauf(text, proTakt = 4) {
  const bundles = [];
  const p = new Planer({ strom: 1, kit: KIT, sende: (b) => bundles.push(b), jetztUs: () => 0, taktart: proTakt });
  p.setze(m(text), -Infinity);
  p.takt(0);
  const evs = bundles.flatMap((b) => dekodiere(b).elemente.slice(1));
  const paare = (e) => Array.from({ length: (e.werte.length - 7) / 2 }, (_, k) => [e.werte[7 + 2 * k], e.werte[8 + 2 * k]]);
  return { p, evs, paare, dauer: (e) => e.werte[5] };
}

test('(1) chop(4): begin/end per piece stay as before', () => {
  const w = lauf('s("bd").chop(4)');
  const ps = w.evs.slice(0, 4).map(w.paare);
  assert.deepEqual(ps, [[[1, 0.25]], [[0, 0.25], [1, 0.5]], [[0, 0.5], [1, 0.75]], [[0, 0.75]]]);
});

test('(2) speed(-2) gives the pair [speed, -2]', () => {
  const w = lauf('s("bd").speed(-2)');
  assert.deepEqual(w.paare(w.evs[0]), [[P.speed, -2]]);
  assert.deepEqual([...w.p.felder], []);
});

test('(3) note("c3") on a kit gives halbton 12 and is no longer dropped', () => {
  const w = lauf('s("bd").note("c3")');
  assert.ok(w.evs.length > 0);
  assert.deepEqual(w.paare(w.evs[0]), [[P.halbton, 12]]);
});

test('(4) cut(1) gives [cut, 1]', () => {
  const w = lauf('s("bd").cut(1)');
  assert.deepEqual(w.paare(w.evs[0]), [[P.cut, 1]]);
});

test('(5) clip(0.5) gives halten 1 and half the duration', () => {
  const a = lauf('s("bd")');
  const w = lauf('s("bd").clip(0.5)');
  assert.deepEqual(w.paare(w.evs[0]), [[P.halten, 1]]);
  assert.equal(w.dauer(w.evs[0]), a.dauer(a.evs[0]) * 0.5);
});

test('(5b) attack and release (seconds) become pairs; release sets halten', () => {
  const w = lauf('s("bd").attack(0.01).release(0.2)');
  const pa = Object.fromEntries(w.paare(w.evs[0]));
  assert.ok(Math.abs(pa[P.attack] - 0.01) < 1e-6);
  assert.ok(Math.abs(pa[P.release] - 0.2) < 1e-6);
  assert.equal(pa[P.halten], 1);
});

test('(6) loopAt(2) at 4 beats per bar gives laenge_beats 8 and no speed pair', () => {
  const w = lauf('s("bd").loopAt(2)');
  assert.deepEqual(w.paare(w.evs[0]), [[P.laenge_beats, 8]]);
  assert.deepEqual([...w.p.felder], []);
});

test('(7) unit "c" with a negative speed: laenge_beats |L| and the sign as the speed pair [speed, -1] (reversed, stretched to L)', () => {
  const w = lauf('s("bd").speed(-0.5).unit("c")');
  assert.deepEqual(w.paare(w.evs[0]), [[P.speed, -1], [P.laenge_beats, 8]]);
});

test('(7b) unit "c" with speed 0 or an empty window sends no event (like speed 0 elsewhere: silence, never the native speed)', () => {
  assert.equal(lauf('s("bd").speed(0).unit("c")').evs.length, 0);
  assert.equal(lauf('s("bd").begin(0.5).end(0.5).unit("c")').evs.length, 0);
  assert.ok(lauf('s("bd").speed(0.5).unit("c")').evs.length > 0);   // control: a normal unit c hap plays
});

test('(8) unknown fields (hpenv) are still reported; crush is known since W2-D and goes as code 95', () => {
  const w = lauf('s("bd").speed(2).crush(4).hpenv(2)');
  assert.deepEqual([...w.p.felder], ['hpenv']);
  assert.deepEqual(w.paare(w.evs[0]), [[P.speed, 2], [P.crush, 4]]);
});
