// The chip row of an effect chain without a page: slot names and order code (the page twin of chain.ts), the four cells of a strip in playing order,
// what the reports of the core make of them, the move of a chip, and the sources of the effect picker.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as server from '../chain.ts';
import { chainSlotOf, slotName, orderDecode, orderEncode, moveInOrder, CHAIN_STRIPS, CHAIN_NUMBERS } from '../public/chain_names.js';
import { chainState, chainReset, chainReport, chainOverload, chainFromStand, chainGraphs, chainRowValue, TAIL_GRACE_MS } from '../public/live_dock/chain_state.js';
import { chainOf, chipLabel, cellTitle, effectSources } from '../public/live_dock/chain_model.js';

const stand = (extra = {}) => ({ geladen: {}, regler: {}, graphen: [], latenzMax: {}, chain: { reports: {}, overload: {}, tails: {} }, now: 10_000, ...extra });
const at = (ms, extra = {}) => ({ asleep: false, leaving: false, cost: 1.2, at: ms, ...extra });
const states = (c) => c.cells.map((x) => x.state);

test('slot names, strips and the order code are the same as the page server\'s (chain.ts)', () => {
  assert.deepEqual(CHAIN_STRIPS, server.CHAIN_STRIPS);
  assert.deepEqual(CHAIN_NUMBERS, server.CHAIN_NUMBERS);
  for (const strip of CHAIN_STRIPS) for (const n of CHAIN_NUMBERS) {
    assert.equal(slotName(strip, n), server.slotName(strip, n));
    assert.deepEqual(chainSlotOf(slotName(strip, n)), { strip, slot: n });
  }
  for (const other of ['fx/3', 'erz/2', 'bus/1', 'deck/1.5', 'deck/1.1', '']) assert.equal(chainSlotOf(other), null, other);
  for (let code = -1; code <= 24; code += 1) {
    assert.deepEqual(orderDecode(code), server.orderDecode(code), `code ${code}`);
    assert.equal(orderEncode(orderDecode(code)), server.orderEncode(server.orderDecode(code)));
  }
  assert.equal(orderEncode([1, 2, 3]), null);
  assert.equal(orderEncode([1, 1, 2, 3]), null);
});

test('moving a chip is an insertion: the others close up behind it', () => {
  assert.deepEqual(moveInOrder([1, 2, 3, 4], 0, 1), [2, 1, 3, 4]);
  assert.deepEqual(moveInOrder([2, 1, 3, 4], 3, 0), [4, 2, 1, 3]);
  assert.deepEqual(moveInOrder([1, 2, 3, 4], 2, 2), [1, 2, 3, 4]);
  assert.deepEqual(moveInOrder([1, 2, 3, 4], 0, 9), [2, 3, 4, 1], 'the target is clamped to the row');
});

test('an empty strip has four free cells, the first one marked as the place to add', () => {
  const c = chainOf(stand(), 'deck/1');
  assert.deepEqual(c.order, [1, 2, 3, 4]);
  assert.deepEqual(states(c), ['empty', 'empty', 'empty', 'empty']);
  assert.deepEqual(c.cells.map((x) => x.id), ['deck/1', 'deck/1.2', 'deck/1.3', 'deck/1.4']);
  assert.deepEqual(c.cells.map((x) => x.first), [true, false, false, false]);
});

test('the cells stand in playing order; on and mix come from the rows and default to on, fully wet', () => {
  const s = stand({ geladen: { 'deck/1': 'fx-echo', 'deck/1.2': 'fx-filterbox' }, regler: { 'deck/1/order': orderEncode([2, 1, 3, 4]), 'deck/1.2/on': 0, 'deck/1/mix': 0.25 } });
  const c = chainOf(s, 'deck/1');
  assert.deepEqual(c.cells.map((x) => x.slot), [2, 1, 3, 4]);
  assert.deepEqual(states(c), ['off', 'on', 'empty', 'empty']);
  assert.deepEqual(c.cells.map((x) => [x.pos, x.graph, x.on, x.mix]), [[1, 'fx-filterbox', false, 1], [2, 'fx-echo', true, 0.25], [3, '', true, 1], [4, '', true, 1]]);
  assert.deepEqual(c.cells.map((x) => x.first), [false, false, true, false]);
});

test('a sleeping slot, a fresh report gives asleep and cost, a stale one does not', () => {
  const s = stand({ geladen: { 'master': 'fx-echo' }, chain: { reports: { master: at(9_500, { asleep: true, cost: 2.4 }) }, overload: {}, tails: {} } });
  const [a] = chainOf(s, 'master').cells;
  assert.deepEqual([a.state, a.asleep, a.cost], ['asleep', true, 2.4]);
  const [b] = chainOf({ ...s, now: 20_000 }, 'master').cells;
  assert.deepEqual([b.state, b.asleep, b.cost], ['on', false, null]);
});

test('a removed effect stays in its cell while its tail rings out, then the cell is free again', () => {
  chainReset();
  chainGraphs({}, { 'deck/1': 'fx-echo' }, 1000);
  const s = (now) => stand({ chain: chainState, now });
  let [a] = chainOf(s(1100), 'deck/1').cells;
  assert.deepEqual([a.state, a.graph, a.name, a.leaving], ['leaving', '', 'fx-echo', true], 'right after the removal, before the core reported');
  chainReport({ strip: 'deck/1', slot: 1, asleep: 0, leaving: 1, cost: 0.8 }, 1400);
  [a] = chainOf(s(1000 + TAIL_GRACE_MS + 400), 'deck/1').cells;
  assert.equal(a.state, 'leaving', 'the report keeps it there past the grace');
  chainReport({ strip: 'deck/1', slot: 1, asleep: 0, leaving: 0, cost: 0 }, 2000);
  [a] = chainOf(s(2100), 'deck/1').cells;
  assert.deepEqual([a.state, a.name], ['empty', '']);
  chainReset();
  chainGraphs({}, { 'deck/1': 'fx-echo' }, 1000);
  [a] = chainOf(s(1000 + TAIL_GRACE_MS + 1), 'deck/1').cells;
  assert.equal(a.state, 'empty', 'no report at all: the grace ends it');
});

test('a replaced effect shows the new one, marked as having a tail', () => {
  const s = stand({ geladen: { 'deck/1': 'fx-filterbox' }, chain: { reports: { 'deck/1': at(9_900, { leaving: true }) }, overload: {}, tails: {} } });
  const [a] = chainOf(s, 'deck/1').cells;
  assert.deepEqual([a.state, a.name, a.leaving], ['on', 'fx-filterbox', true]);
});

test('a slot the protection switched off carries the reason until it is on again or holds another graph', () => {
  chainReset();
  chainOverload({ strip: 'pad/1', slot: 3, cost: 41.4, load: 97.2 });
  const s = (regler, geladen = { 'pad/1.3': 'fx-fdn' }) => stand({ geladen, regler, chain: chainState });
  const cell = (x) => chainOf(x, 'pad/1').cells[2];
  assert.equal(cell(s({ 'pad/1.3/on': 0 })).state, 'protected');
  assert.deepEqual(cell(s({ 'pad/1.3/on': 0 })).overload, { cost: 41.4, load: 97.2 });
  chainRowValue('pad/1.3/on', 0);
  assert.equal(cell(s({ 'pad/1.3/on': 0 })).state, 'protected', 'the off echo keeps the reason');
  chainRowValue('pad/1.3/on', 1);
  assert.equal(cell(s({ 'pad/1.3/on': 1 })).state, 'on');
  assert.equal(cell(s({ 'pad/1.3/on': 0 })).state, 'off', 'switched off by hand afterwards: no reason any more');
  chainOverload({ strip: 'pad/1', slot: 3, cost: 41.4, load: 97.2 });
  chainGraphs({ 'pad/1.3': 'fx-echo' }, { 'pad/1.3': 'fx-fdn' }, 100);
  assert.equal(cell(s({ 'pad/1.3/on': 0 }, { 'pad/1.3': 'fx-echo' })).state, 'off', 'another graph: the reason belonged to the old one');
});

test('the start frame of the page server fills reports and reasons', () => {
  chainReset();
  chainFromStand({ chains: { 'deck/2.2': { asleep: true, leaving: false, cost: 3, time: 1 } }, chain_overload: { 'deck/2.3': { cost: 30, load: 90 } } }, 5000);
  assert.deepEqual(chainState.reports['deck/2.2'], { asleep: true, leaving: false, cost: 3, at: 5000 });
  assert.deepEqual(chainState.overload['deck/2.3'], { cost: 30, load: 90 });
});

test('the chip reads name and position; per cent only in the title (under the pointer)', () => {
  assert.equal(chipLabel('fx-echo-achtel'), 'echo-achtel');
  assert.equal(chipLabel('my-own'), 'my-own');
  const s = stand({ geladen: { 'deck/1.2': 'fx-echo' }, regler: { 'deck/1.2/mix': 0.4 }, chain: { reports: { 'deck/1.2': at(9_900, { cost: 3.4 }) }, overload: {}, tails: {} } });
  const cell = chainOf(s, 'deck/1').cells[1];
  const title = cellTitle(cell);
  assert.match(title, /fx-echo/);
  assert.match(title, /mix 40 %/);
  assert.match(title, /3\.4 % of the audio period/);
  assert.match(title, /deck\/1\.2/);
  assert.doesNotMatch(chipLabel(cell.name), /%/);
});

test('the picker offers every effect, hidden ones only on request; a device over the room of the chain is listed with the reason', () => {
  const graphen = [
    { name: 'fx-echo', art: 'effekt', latenz: 0 }, { name: 'fx-drive', art: 'effekt', latenz: 69 }, { name: 'fx-old', art: 'effekt', latenz: 0, verborgen: true },
    { name: 'bass-acid', art: 'instrument', latenz: 0 }, { name: 'fx-crunch', art: 'effekt', latenz: 100, anzeige: 'Crunch' },
  ];
  const latenzMax = { ...Object.fromEntries([1, 2].map((n) => [slotName(CHAIN_STRIPS[0], n), 128])), master: 0 };
  const s = stand({ graphen, geladen: { 'deck/1': 'fx-drive' }, latenzMax });
  const of = (quellen) => Object.fromEntries(quellen.zusatz.map((z) => [z.id, z.eintraege.map((e) => e.name)]));
  const next = effectSources(s, 'deck/1.2', []);
  assert.deepEqual(of(next), { effects: ['fx-echo', 'fx-old'], blocked: ['fx-crunch', 'fx-drive'] }, '69 + 100 and 69 + 69 exceed 128');
  assert.equal(next.zusatz[0].eintraege.find((e) => e.name === 'fx-old').verborgen, true);
  assert.equal(next.zusatz[0].eintraege.find((e) => e.name === 'fx-echo').text, 'echo');
  assert.match(next.zusatz[1].eintraege.find((e) => e.name === 'fx-crunch').grund, /latency/i);
  assert.match(next.zusatz[1].eintraege.find((e) => e.name === 'fx-crunch').text, /^Crunch/);
  assert.deepEqual(of(effectSources(s, 'deck/1', [])), { effects: ['fx-crunch', 'fx-drive', 'fx-echo', 'fx-old'] }, 'its own slot is free for it again');
  assert.deepEqual(of(effectSources(s, 'master', [])).blocked, ['fx-crunch', 'fx-drive'], 'the master takes no latency');
  const recent = effectSources(s, 'deck/1.2', ['fx-echo', 'fx-gone', 'fx-drive']);
  assert.deepEqual(of(recent).recent, ['fx-echo'], 'recent: only what exists and fits here');
  assert.equal(recent.zusatz[0].id, 'recent');
});
