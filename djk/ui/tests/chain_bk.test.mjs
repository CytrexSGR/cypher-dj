// Effect chains in the sound snapshot of the live project: "save sound" takes a whole chain with on, mix and order, and applying it brings the slots
// back in the same order with the same switch and mix; a slot saved empty is emptied, a slot that holds another graph is loaded first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pruefKontext, sitzung, ist } from './support/proj_context.mjs';
import { setzeVorgabenQuelle } from '../project/modular.ts';
import { orderEncode } from '../chain.ts';

const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));
const bis = async (f, ms = 2000) => { for (let i = 0; i < ms / 10 && !f(); i++) await schlaf(10); return f(); };
const ORDNUNG = [2, 1, 3, 4];

async function mitKette(t) {
  const e = sitzung(t, { arrFristMs: 30 }, pruefKontext({ baukasten: true }));   // no core: do not wait for an arrangement report
  setzeVorgabenQuelle(() => Array(64).fill(0.5));
  e.s.ereignis('/k/willkommen', { generation: 1 });   // the core the page knows: a later generation is a restart
  await e.s.neu('P', 'andreas');
  const { s, k } = e;
  Object.assign(k.bk.geladen, { 'deck/1': 'fx-a', 'deck/1.2': 'fx-b', 'deck/1.3': 'fx-c' });
  for (const graph of ['fx-a', 'fx-b', 'fx-c']) k.bk.hash[graph] = 'b'.repeat(64);   // the graph files exist
  for (const slot of ['deck/1', 'deck/1.2', 'deck/1.3']) for (let n = 1; n <= 64; n++) ist(s, `${slot}/bk/${n}`, 0.5);
  ist(s, 'deck/1/order', orderEncode(ORDNUNG));
  ist(s, 'deck/1.2/on', 0);
  ist(s, 'deck/1.3/mix', 0.4);
  return e;
}
const baukasten = (s) => s.aktuell().j.projekt.baukasten;

test('save sound takes the whole chain; on, mix and order only where they differ from the default', async (t) => {
  const { s } = await mitKette(t);
  const r = await s.bkMerken({}, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(baukasten(s).map((e) => [e.id, e.graph, e.on, e.mix, e.order]), [
    ['deck1', 'fx-a', undefined, undefined, ORDNUNG], ['deck1.2', 'fx-b', 0, undefined, ORDNUNG], ['deck1.3', 'fx-c', undefined, 0.4, ORDNUNG]]);
});

test('naming the strip saves its chain and drops the entry of a slot that is empty now', async (t) => {
  const { s, k } = await mitKette(t);
  await s.bkMerken({}, 'andreas');
  delete k.bk.geladen['deck/1.3'];
  const r = await s.bkMerken({ kanaele: ['deck/1'] }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(baukasten(s).map((e) => e.id), ['deck1', 'deck1.2']);
});

test('after a core restart the slots are loaded again and order, switch and mix stay what the core kept', async (t) => {
  const { s, k } = await mitKette(t);
  await s.bkMerken({}, 'andreas');
  k.bk.geladen = {};
  k.leere(); k.bk.aufrufe.length = 0;
  s.ereignis('/e/neustart', { generation: 2 });
  assert.ok(await bis(() => k.bk.aufrufe.length === 3 && k.teile(/^deck\/1\/bk\/1$/).length > 0), 'all three slots and their knobs are sent');
  await schlaf(30);
  assert.deepEqual(k.bk.aufrufe.map((a) => [a.kanal, a.name]).sort(), [['deck/1', 'fx-a'], ['deck/1.2', 'fx-b'], ['deck/1.3', 'fx-c']]);
  // what was switched or reordered since the save is in the restart state of the core: the saved values would bring a switched off effect back sounding
  const zeilen = [...k.teile(/^deck\/1(\.\d)?\/(on|mix|order)$/).map((x) => x.felder.pfad),
    ...k.bk.aufrufe.flatMap((a) => a.opt?.zeilen ?? []).map((z) => z.pfad).filter((p) => !/\/bk\//.test(p))];
  assert.deepEqual(zeilen, []);
});

test('save sound after every effect of a strip was taken out drops its entries; a graph file that is gone keeps them', async (t) => {
  const { s, k } = await mitKette(t);
  await s.bkMerken({}, 'andreas');
  for (const kanal of Object.keys(k.bk.geladen)) await k.baukasten.setzeGraph(kanal, '', 'andreas');
  delete k.bk.hash['fx-b'];   // its file is gone: it could not be loaded, nobody took it out
  const r = await s.bkMerken({}, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual((baukasten(s) ?? []).map((e) => e.id), ['deck1.2']);
});

test('a plain save keeps the entries of effects that did not load: nobody took them out', async (t) => {
  const { s, k } = await mitKette(t);
  await s.bkMerken({}, 'andreas');
  // an earlier removal of one of them: the load that follows takes its mark away
  await k.baukasten.setzeGraph('deck/1', '', 'andreas');
  k.bk.antwort = () => ({ code: 200, j: { ok: true, quittung: { status: 4, grund: 'kein_platz' } } });
  k.bk.geladen = { 'erz/2': 'a' };
  await s.bkLaden({}, 'andreas');
  let r = await s.bkMerken({}, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(baukasten(s).map((e) => e.id), ['deck1', 'deck1.2', 'deck1.3', 'erz2'], 'whole strip refused');
  // one slot of the chain did load, the others did not
  k.bk.geladen['deck/1'] = 'fx-a';
  r = await s.bkMerken({}, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(baukasten(s).map((e) => e.id), ['deck1', 'deck1.2', 'deck1.3', 'erz2'], 'two slots of the chain refused');
});

test('an explicit load also empties a slot of a restored strip that the snapshot leaves empty', async (t) => {
  const { s, k } = await mitKette(t);
  await s.bkMerken({}, 'andreas');
  k.bk.geladen['deck/1.4'] = 'fx-d';
  k.leere(); k.bk.aufrufe.length = 0;
  const r = await s.bkLaden({}, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(k.bk.aufrufe.some((a) => a.kanal === 'deck/1.4' && a.name === ''), JSON.stringify(k.bk.aufrufe.map((a) => [a.kanal, a.name])));
});
