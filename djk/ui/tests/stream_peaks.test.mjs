// Page server throttle of the two dynamics reports: inside one 100 ms window /e/stufe_pegel and /e/ins_gr are merged by peak per stage (the strongest gain change,
// sign kept), so that no other spike is lost ("the last one wins" dropped every second one of the core's 20 Hz). Every other address keeps "the last one wins".
// Mutants: merge off; merge across stages; the sign of a lift lost; a value of the previous window carried into the next one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stapel, warte } from './support/media_library.mjs';
import { innen } from './support/inside.mjs';
import { Oberflaeche } from '../server.ts';

async function oeffneStrom(t) {
  const { o, url } = await stapel(t);
  const zeilen = [];
  const ac = new AbortController();
  t.after(() => ac.abort());
  (async () => { const s = await fetch(`${url}/strom`, { signal: ac.signal }); for await (const teil of s.body) zeilen.push(new TextDecoder().decode(teil)); })().catch(() => {});
  for (let n = 0; n < 50 && zeilen.length === 0; n++) await warte(20);
  const treffer = (adresse, kanal) => zeilen.join('').split('\n').filter((z) => z.includes(`"a":"${adresse}"`)).map((z) => JSON.parse(z.slice(6)).f).filter((f) => f.kanal === kanal);
  const bis = async (adresse, kanal, n) => { for (let i = 0; i < 100 && treffer(adresse, kanal).length < n; i++) await warte(20); return treffer(adresse, kanal); };
  return { i: innen(o), treffer, bis };
}

test('/e/stufe_pegel: the peaks inside one window are merged by maximum, per stage, and the next window starts empty', async (t) => {
  const { i, bis } = await oeffneStrom(t);
  const sende = (kanal, ein_db, aus_db) => i.vomKern('/e/stufe_pegel', { kanal, ein_db, aus_db });
  sende('ins/komp/1', -40, -40);
  sende('ins/komp/2', -50, -50);
  sende('ins/komp/1', -3, -20);   // the spike in the input
  sende('ins/komp/1', -30, -8);   // the spike in the output
  sende('ins/komp/1', -35, -36);
  sende('ins/komp/2', -51, -52);
  const a = await bis('/e/stufe_pegel', 'ins/komp/1', 2);
  assert.deepEqual([a[1].ein_db, a[1].aus_db], [-3, -8]);
  const b = await bis('/e/stufe_pegel', 'ins/komp/2', 2);
  assert.deepEqual([b[1].ein_db, b[1].aus_db], [-51, -52], 'another stage does not get the peaks of the first');
  sende('ins/komp/1', -44, -45);
  sende('ins/komp/1', -46, -47);
  const c = await bis('/e/stufe_pegel', 'ins/komp/1', 3);
  assert.deepEqual([c[2].ein_db, c[2].aus_db], [-44, -45], 'nothing of the previous window is carried over');
});

test('/e/ins_gr: the strongest gain change of the window wins, a lift keeps its sign', async (t) => {
  const { i, bis } = await oeffneStrom(t);
  const sende = (kanal, gr_db) => i.vomKern('/e/ins_gr', { kanal, gr_db });
  sende('ins/lim/1', 0); sende('ins/mb/1/b1', 0);
  sende('ins/lim/1', 7); sende('ins/lim/1', 2);
  sende('ins/mb/1/b1', -5); sende('ins/mb/1/b1', 1);
  assert.equal((await bis('/e/ins_gr', 'ins/lim/1', 2))[1].gr_db, 7);
  assert.equal((await bis('/e/ins_gr', 'ins/mb/1/b1', 2))[1].gr_db, -5);
});

test('other addresses are unchanged: /pegel keeps the last message of the window', async (t) => {
  const { i, bis } = await oeffneStrom(t);
  for (const spitze_db of [-40, -3, -30]) i.vomKern('/pegel', { kanal: 'deck/1', spitze_db });
  assert.equal((await bis('/pegel', 'deck/1', 2))[1].spitze_db, -30);
});

test('level events wait for each other and leave in one write; an event of another kind takes them along, so the order stays', async () => {
  const writes = [], o = Object.assign(Object.create(Oberflaeche.prototype), { meters: '', stroeme: new Set([{ writableLength: 0, destroyed: false, write: (x) => writes.push(x) }]) });
  const frame = (n) => `data: ${JSON.stringify(n)}\n\n`, level = (kanal) => ({ a: '/pegel', f: { kanal, spitze_db: -9 } }), beat = { a: '/uhr', f: { beat: 1 } };
  o.verteile(level('deck/1')); o.verteile(level('deck/2'));
  assert.equal(writes.length, 0);
  o.verteile(beat);
  assert.deepEqual(writes, [frame(level('deck/1')) + frame(level('deck/2')) + frame(beat)]);
  o.verteile(level('deck/1'));
  await warte(60);
  assert.deepEqual(writes.slice(1), [frame(level('deck/1'))], 'alone they leave after a moment, once');
});
