// Effect chains, page server side: slot names, the order code (same code as the core's chain_names.h) and the chain rows a scene carries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAIN_SLOT_NAMES, chainSlotOf, chainSlotNames, slotName, orderDecode, orderEncode, mitKettenZeilen } from '../chain.ts';
import { latenzMaxVonKanal, baueGraphPlaetze, knopfPraefix } from '../graph_slots.ts';
import { BK_ZEILE } from '../server_kopf.ts';
import { pultChainSlots, pultChainStrips } from '../../contract/pult.ts';
import { ZIELE, art, vorgabe } from '../public/curves.js';
import { zielArt } from '../areas/learn/targets.ts';
import { planeLaden, planeGraphen } from '../szene.ts';

test('slot names: slot 1 is the strip, slot n is <strip>.<n>; only the chain strips have chains', () => {
  assert.equal(slotName('deck/1', 1), 'deck/1');
  assert.equal(slotName('master', 3), 'master.3');
  assert.deepEqual(chainSlotNames('pad/2'), ['pad/2', 'pad/2.2', 'pad/2.3', 'pad/2.4']);
  assert.equal(CHAIN_SLOT_NAMES.length, pultChainStrips.length * pultChainSlots);
  assert.deepEqual(chainSlotOf('deck/1.3'), { strip: 'deck/1', slot: 3 });
  assert.deepEqual(chainSlotOf('master'), { strip: 'master', slot: 1 });
  for (const no of ['fx/3', 'deck/1.1', 'deck/1.5', 'deck/1.2.2', 'erz/2', 'deck/3', 'strom/2', '']) assert.equal(chainSlotOf(no), null, no);
});

test('the order code is the Lehmer code of the core: 0 is slot order, every code round-trips, bad orders are refused', () => {
  assert.deepEqual(orderDecode(0), [1, 2, 3, 4]);
  assert.deepEqual(orderDecode(6), [2, 1, 3, 4]);
  assert.deepEqual(orderDecode(23), [4, 3, 2, 1]);
  assert.deepEqual(orderDecode(24), [1, 2, 3, 4], 'out of range is slot order, as in the core');
  assert.deepEqual(orderDecode(-1), [1, 2, 3, 4]);
  for (let c = 0; c < 24; c++) assert.equal(orderEncode(orderDecode(c)), c, String(c));
  for (const bad of [[1, 2, 3], [1, 2, 3, 3], [0, 1, 2, 3], [1, 2, 3, 5], 'x', null]) assert.equal(orderEncode(bad), null, JSON.stringify(bad));
});

test('the places: chain slots are console places with their own knob rows; the master slots take no latency', () => {
  const alle = baueGraphPlaetze({ projekt: null, geladen: { 'deck/1.2': 'x' }, regler: { 'deck/1.2/bk/1': 0.3 }, graph: () => ({ art: 'effekt', regler_namen: { 1: 'Time' } }) });
  const p = alle.find((x) => x.id === 'deck/1.2');
  assert.deepEqual([p.graph, p.knopf_praefix, p.strip, p.slot, p.latenz_max], ['x', 'deck/1.2/bk/', 'deck/1', 2, 128]);
  assert.deepEqual(p.knoepfe, [{ k: 1, name: 'Time', wert: 0.3 }]);
  assert.equal(alle.find((x) => x.id === 'master.2').latenz_max, 0);
  assert.equal(latenzMaxVonKanal('master.4'), 0);
  assert.equal(latenzMaxVonKanal('loops/1.4'), 128);
  assert.equal(knopfPraefix('place/5.3', null), 'place/5.3/bk/');
});

test('lage and learn read the chain rows: knob rows of slots 2.., on, mix and order are targets', () => {
  assert.equal(BK_ZEILE.exec('deck/1.2/bk/7')?.[1], 'deck/1.2');
  assert.equal(BK_ZEILE.exec('master.4/bk/64')?.[1], 'master.4');
  assert.equal(BK_ZEILE.exec('deck/1.5/bk/1'), null);
  assert.equal(zielArt('deck/1.2/bk/3'), 'regler');
  assert.equal(zielArt('deck/1/on'), 'schalter');
  assert.equal(zielArt('master.2/mix'), 'regler');
  assert.equal(zielArt('pad/1/order'), 'regler');
  for (const p of ['deck/1.2/bk/1', 'master.4/bk/64', 'deck/1/on', 'deck/1.3/mix', 'loops/1.4/on']) assert.ok(ZIELE.has(p), p);
  assert.deepEqual([art('deck/1.2/bk/1'), vorgabe('deck/1.2/bk/1')], ['bk', 0.5]);
  assert.deepEqual([art('deck/1/on'), vorgabe('deck/1/on')], ['schalter', 1]);
  assert.deepEqual([art('master.2/mix'), vorgabe('master.2/mix')], ['anteil', 1]);
});

test('scene: a strip with graphs gets its order, on and mix rows written out, also at their defaults; other strips get none', () => {
  const r = mitKettenZeilen({ 'deck/1.2/mix': 0.4, 'deck/1/fader': -3 }, { 'deck/1.2': 'a', 'master': 'b', 'erz/2': 'c' });
  assert.deepEqual(r, { 'deck/1.2/mix': 0.4, 'deck/1/fader': -3, 'deck/1/order': 0, 'deck/1.2/on': 1, 'master/order': 0, 'master/on': 1, 'master/mix': 1 });
});

test('scene: a load puts order, on and mix back, also where the scene stored or the core reports only a default', () => {
  const s = { v: 1, takt: 1, muster: {}, regler: {}, graphen: { 'deck/1': 'a', 'deck/1.2': 'b' } };   // an old scene without chain rows
  const p = planeLaden(s, { muster: {}, regler: { 'deck/1/order': 6, 'deck/1/on': 0 }, graphen: s.graphen }, 0, () => false);
  assert.deepEqual(p.regler, [{ ziel: 'deck/1/on', ab_takt: 1, nach: 1 }, { ziel: 'deck/1/order', ab_takt: 1, nach: 0 }]);
});

test('scene: graph changes of one chain run in the order that keeps the latency sum inside the bound', () => {
  const lat = { big: 69, small: 0 };
  const g = planeGraphen({ graphen: { 'deck/1': 'big', 'deck/1.2': 'small' } }, { graphen: { 'deck/1': 'small', 'deck/1.2': 'big' } }, (n) => lat[n] ?? 0);
  assert.deepEqual(g, [{ kanal: 'deck/1.2', name: 'small' }, { kanal: 'deck/1', name: 'big' }]);
});
