// Effect chains in the page server: loading into slots, start rows right behind the load, the latency sum, POST/GET /graph/chain, the reports
// of the core, the restart of the core. Real in-process server without a core: what it sends is read from the log, receipts are fed by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Oberflaeche } from '../server.ts';
import { CHAIN_NUMBERS } from '../chain.ts';
import { schreibeLeerenRing } from './support/ring.mjs';
import { K, TEST_INSTANZ, belegeTestInstanz, starteOberflaeche } from './support/instance.mjs';

belegeTestInstanz();
const hol = (u, o = {}) => fetch(u, { ...o, headers: { connection: 'close', ...(o.headers ?? {}) } });
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const bis = async (f, ms = 3000) => { for (let i = 0; i < ms / 20 && !(await f()); i++) await warte(20); return f(); };

const effekt = (name, vorgabe, zwischen = []) => ({ format: 'baukasten/2', name, stimmen: 1, regler_namen: { 1: 'Time' },
  knoten: [{ id: 'e', art: 'eingang' }, ...zwischen, { id: 'o', art: 'ausgang' }, { id: 'k1', art: 'regler', nr: 1, min: 0, max: 1, vorgabe }],
  kanten: zwischen.length ? [{ von: 'e.aus', nach: `${zwischen[0].id}.x` }, { von: `${zwischen[0].id}.aus`, nach: 'o.x' }] : [{ von: 'e.aus', nach: 'o.x' }] });
// 69 samples of latency each (the half-band filter of the convolver), two of them are 138 > 128
const SPAET = (name) => effekt(name, 0.5, [{ id: 'f', art: 'falter' }]);
const GRAPHEN = [effekt('eff', 0.35), effekt('eff2', 0.2), SPAET('spaet'), SPAET('spaet2')];

async function stapel(t) {
  const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
  const bkOrdner = tmp('chn-');
  for (const g of GRAPHEN) fs.writeFileSync(path.join(bkOrdner, `${g.name}.json`), JSON.stringify(g));
  fs.mkdirSync(path.join(bkOrdner, 'samples'));
  const huellen = path.join(tmp('chn-huellen-'), 'huellen'); schreibeLeerenRing(huellen);
  const log = [];
  const alt = { inst: process.env.CYPHERDJ_INSTANZ, bk: process.env.CYPHERDJ_BK_ORDNER };
  process.env.CYPHERDJ_INSTANZ = TEST_INSTANZ;
  process.env.CYPHERDJ_BK_ORDNER = bkOrdner;
  const o = new Oberflaeche({ port: 47300 + K, kernPort: 47100 + K, aboPort: 47150 + K, leitstandWs: 47200 + K, bestand: tmp('chn-bestand-'), arbeitsbestand: tmp('chn-ab-'),
    mutationen: [], loops: tmp('chn-loops-'), kits: tmp('chn-kits-'), welleCache: tmp('chn-welle-'), musterOrdner: tmp('chn-muster-'), hotcueOrdner: tmp('chn-hc-'),
    rasterOrdner: tmp('chn-raster-'), huellen, wirtOrdner: tmp('chn-wirt-'), sammlungen: tmp('chn-sets-'), musterBibliothek: tmp('chn-mb-'), musterSets: tmp('chn-ms-'),
    mediathek: path.join(tmp('chn-med-'), 'nix.sqlite'), katalog: path.join(tmp('chn-kat-'), 'nix.sqlite'), digitalout: path.join(tmp('chn-do-'), 'nix'),
    kernPruefmodus: true, geraete: { konfigPfad: path.join(tmp('chn-ger-'), 'geraete.json'), kantenPfad: path.join(tmp('chn-ger-'), 'kanten'), cacheMs: 0, erkenne: async () => ({ audio: [], midi: [] }) },
    log: (z) => log.push(z) });
  Object.defineProperty(o.kern, 'zustand', { get: () => 'verbunden', configurable: true });
  await starteOberflaeche(o);
  t.after(async () => {
    await o.stoppe();
    if (alt.inst === undefined) delete process.env.CYPHERDJ_INSTANZ; else process.env.CYPHERDJ_INSTANZ = alt.inst;
    if (alt.bk === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt.bk;
  });
  const url = `http://127.0.0.1:${47300 + K}`;
  const sendungen = () => log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/kanal/graph');
  const zeilen = () => log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/teil');
  const quittiere = (s, status = 3, grund = '') => {
    o.vomKern({ adresse: '/q', felder: { id: s.felder.id, quelle: s.felder.quelle, status: 1, ist_sample: 0, ist_beat: 0, grund: '' } });
    o.vomKern({ adresse: '/q', felder: { id: s.felder.id, quelle: s.felder.quelle, status, ist_sample: 0, ist_beat: 0, grund } });
  };
  // the core stand-in: every control row is acknowledged and reported at once
  let fertig = 0;
  const pumpe = setInterval(() => {
    const z = zeilen();
    for (; fertig < z.length; fertig++) {
      o.vomKern({ adresse: '/e/regler', felder: { pfad: z[fertig].felder.pfad, wert: z[fertig].felder.nach, halter: '' } });
      quittiere(z[fertig]);
    }
  }, 5);
  t.after(() => clearInterval(pumpe));
  const post = (pfad, daten, kopf = {}) => hol(`${url}${pfad}`, { method: 'POST', headers: { 'content-type': 'application/json', ...kopf }, body: JSON.stringify(daten) })
    .then(async (r) => ({ code: r.status, j: await r.json() }));
  const get = async (pfad) => { const r = await hol(`${url}${pfad}`); return { code: r.status, j: await r.json() }; };
  async function lade(kanal, name, extra = {}, kopf = {}) {
    const n0 = sendungen().length;
    const p = post('/graph', { kanal, name, ...extra }, kopf);
    assert.ok(await bis(() => sendungen().length > n0), 'the load reaches the core');
    const s = sendungen().at(-1);
    o.vomKern({ adresse: '/e/graph', felder: { kanal, name } });
    quittiere(s);
    const r = await p;
    assert.equal(r.code, 200, JSON.stringify(r.j));
    return r;
  }
  const neustart = (generation) => o.vomKern({ adresse: '/e/neustart', felder: { generation, sample: 0 } });
  const report = (strip, slot, f = {}) => o.vomKern({ adresse: '/zustand/chain', felder: { strip, order: 0, slot, on: 1, mix: 1, asleep: 0, leaving: 0, cost: 0, ...f } });
  return { o, log, post, get, lade, sendungen, zeilen, quittiere, neustart, report };
}
const rows = (z) => z.map((x) => [x.felder.pfad, Math.round(x.felder.nach * 100) / 100]);

test('the start rows leave right behind the load, not after its receipt, due at once: the core holds the new graph until they are there', async (t) => {
  const { post, sendungen, zeilen, quittiere, log, o } = await stapel(t);
  Object.defineProperty(o.kern, 'uhr', { get: () => ({ beat: 100, bpm: 128 }), configurable: true });
  const p = post('/graph', { kanal: 'deck/1.2', name: 'eff' });
  assert.ok(await bis(() => sendungen().length === 1 && zeilen().length === 1, 300), 'the row does not wait for the receipt of the load');
  assert.ok(log.indexOf(zeilen()[0]) > log.indexOf(sendungen()[0]), 'behind the load, never before it');
  assert.equal(zeilen()[0].felder.ab_beat, 100, 'no lead: a row with a beat ahead would reach the new graph after its first block');
  assert.equal(zeilen()[0].felder.politik, 1);
  o.vomKern({ adresse: '/e/graph', felder: { kanal: 'deck/1.2', name: 'eff' } });
  quittiere(sendungen()[0]);
  assert.equal((await p).code, 200);
  assert.deepEqual(rows(zeilen()), [['deck/1.2/bk/1', 0.35]]);
});

test('a load without a receipt has its start rows out already; the report of the core writes nothing more', async (t) => {
  const { post, sendungen, zeilen, o } = await stapel(t);
  const p = post('/graph', { kanal: 'deck/1.3', name: 'eff2' });
  assert.ok(await bis(() => sendungen().length === 1));
  const r = await p;   // no receipt: the wait runs out
  assert.equal(r.code, 200);
  assert.equal(r.j.quittung, null);
  o.vomKern({ adresse: '/e/graph', felder: { kanal: 'deck/1.3', name: 'eff2' } });
  await warte(150);
  assert.deepEqual(rows(zeilen()), [['deck/1.3/bk/1', 0.2]]);
});

test('a refused load puts the rows back to what they were', async (t) => {
  const { post, sendungen, zeilen, quittiere, o } = await stapel(t);
  o.stand.regler['master.2/bk/1'] = 0.7;
  const p = post('/graph', { kanal: 'master.2', name: 'eff' });
  assert.ok(await bis(() => sendungen().length === 1 && zeilen().length === 1));
  quittiere(sendungen()[0], 6, 'pruefung');
  const r = await p;
  assert.equal(r.j.quittung.status, 6);
  assert.deepEqual(rows(zeilen()), [['master.2/bk/1', 0.35], ['master.2/bk/1', 0.7]]);
});

test('replacing an effect the overload protection switched off brings the new one in switched on', async (t) => {
  const { lade, zeilen, get, o } = await stapel(t);
  await lade('deck/1.2', 'eff');
  o.vomKern({ adresse: '/e/regler', felder: { pfad: 'deck/1.2/on', wert: 0, halter: '' } });
  o.vomKern({ adresse: '/e/chain_overload', felder: { strip: 'deck/1', slot: 2, cost: 31.4, load: 92 } });
  const n = zeilen().length;
  await lade('deck/1.2', 'eff2');
  assert.deepEqual(rows(zeilen().slice(n)), [['deck/1.2/bk/1', 0.2], ['deck/1.2/on', 1]]);
  assert.equal((await get('/graph/chain?channel=deck/1')).j.slots[0].on, true);
});

test('remove while the effect is still loading takes it out', async (t) => {
  const { post, sendungen, quittiere, o } = await stapel(t);
  const laden = post('/graph', { kanal: 'deck/1.3', name: 'eff' });
  assert.ok(await bis(() => sendungen().length === 1));
  const weg = post('/graph/chain', { channel: 'deck/1', slot: 3, remove: true });
  assert.ok(await bis(() => sendungen().length === 2, 1000), 'the unload reaches the core');
  assert.deepEqual([sendungen()[1].felder.kanal, sendungen()[1].felder.name], ['deck/1.3', '']);
  quittiere(sendungen()[0]);
  await laden;
  quittiere(sendungen()[1]);
  assert.equal((await weg).code, 200);
  assert.deepEqual(o.stand.graphen_geladen, {});
});

test('an empty slot that was switched off or mixed down starts on with mix 1 again; a replacement keeps both', async (t) => {
  const { lade, zeilen, o } = await stapel(t);
  o.stand.regler['deck/1.2/on'] = 0;
  o.stand.regler['deck/1.2/mix'] = 0.3;
  await lade('deck/1.2', 'eff');
  assert.deepEqual(rows(zeilen()), [['deck/1.2/bk/1', 0.35], ['deck/1.2/on', 1], ['deck/1.2/mix', 1]]);
  o.stand.regler['deck/1.2/on'] = 0;
  const n = zeilen().length;
  await lade('deck/1.2', 'eff2');
  assert.deepEqual(rows(zeilen().slice(n)), [['deck/1.2/bk/1', 0.2]]);
});

test('the latency of a chain is the sum of its slots: refused before anything reaches the core, with the sum in the text; the master takes none', async (t) => {
  const { lade, post, sendungen } = await stapel(t);
  await lade('deck/2', 'spaet');
  const n = sendungen().length;
  let r = await post('/graph', { kanal: 'deck/2.4', name: 'spaet2' });
  assert.equal(r.code, 409, JSON.stringify(r.j));
  assert.deepEqual([r.j.fehler, r.j.latenz_samples, r.j.latenz_summe, r.j.latenz_max], ['latenz_zu_hoch', 69, 138, 128]);
  assert.match(r.j.text, /138/);
  assert.equal(sendungen().length, n);
  r = await post('/graph', { kanal: 'master.3', name: 'spaet' });
  assert.deepEqual([r.code, r.j.latenz_max], [409, 0]);
  await lade('deck/2', 'spaet2');   // replacing the slot that holds the latency is fine: the sum counts the OTHER slots
});

test('POST /graph/chain reorders, switches and mixes with rows; the answer and GET /graph/chain show the order, never the code', async (t) => {
  const { lade, post, get, zeilen, report } = await stapel(t);
  await lade('deck/1', 'eff');
  await lade('deck/1.2', 'eff2');
  let n = zeilen().length;
  let r = await post('/graph/chain', { channel: 'deck/1', order: [2, 1, 3, 4] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(rows(zeilen().slice(n)), [['deck/1/order', 6]]);
  assert.deepEqual(r.j.order, [2, 1, 3, 4]);
  assert.deepEqual(r.j.slots.map((s) => [s.id, s.graph]), [['deck/1.2', 'eff2'], ['deck/1', 'eff']]);
  n = zeilen().length;
  r = await post('/graph/chain', { channel: 'deck/1', slot: 2, on: false });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(rows(zeilen().slice(n)), [['deck/1.2/on', 0]]);
  n = zeilen().length;
  r = await post('/graph/chain', { channel: 'deck/1.2', mix: 0.5 });
  assert.deepEqual(rows(zeilen().slice(n)), [['deck/1.2/mix', 0.5]]);
  // order, on and mix are switches: a row that arrives after its beat is carried out then, not dropped (measured on a real core: 2 of 6 mix writes were)
  assert.deepEqual(zeilen().filter((z) => /\/(order|on|mix)$/.test(z.felder.pfad)).map((z) => z.felder.politik), [1, 1, 1]);
  report('deck/1', 1, { asleep: 0, cost: 1.25 });
  report('deck/1', 2, { asleep: 1, leaving: 0, cost: 0 });
  r = await get('/graph/chain?channel=deck/1');
  assert.equal(r.code, 200);
  assert.deepEqual(r.j.slots.map((s) => [s.slot, s.on, s.mix, s.asleep, s.leaving, s.cost]), [[2, false, 0.5, true, false, 0], [1, true, 1, false, false, 1.25]]);
  const alle = await get('/graph/chain');
  assert.deepEqual(alle.j.chains.map((c) => c.strip), ['deck/1']);
  const plaetze = await get('/graph/plaetze?ebene=pult');
  assert.deepEqual(plaetze.j.chains.map((c) => [c.strip, c.order]), [['deck/1', [2, 1, 3, 4]]]);
});

test('POST /graph/chain refusals and remove', async (t) => {
  const { lade, post, sendungen, quittiere, o } = await stapel(t);
  for (const [daten, fehler] of [
    [{ channel: 'fx/3', order: CHAIN_NUMBERS }, 'ausserhalb_bereich'], [{ channel: 'deck/1', order: CHAIN_NUMBERS.slice(1) }, 'order'], [{ channel: 'deck/1', on: false }, 'slot'],
    [{ channel: 'deck/1', slot: 5, on: false }, 'slot'], [{ channel: 'deck/1.2', slot: 3, on: false }, 'slot'], [{ channel: 'deck/1', slot: 2, mix: 2 }, 'mix'],
    [{ channel: 'deck/1', slot: 2, on: 1 }, 'on'], [{ channel: 'deck/1' }, 'nichts']]) {
    const r = await post('/graph/chain', daten);
    assert.deepEqual([r.code, r.j.fehler], [400, fehler], JSON.stringify(daten));
  }
  await lade('pad/1.4', 'eff');
  const n = sendungen().length;
  const p = post('/graph/chain', { channel: 'pad/1', slot: 4, remove: true });
  assert.ok(await bis(() => sendungen().length > n));
  assert.deepEqual([sendungen().at(-1).felder.kanal, sendungen().at(-1).felder.name], ['pad/1.4', '']);
  o.vomKern({ adresse: '/e/graph', felder: { kanal: 'pad/1.4', name: '' } });
  quittiere(sendungen().at(-1));
  const r = await p;
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.slots, []);
  o.vomKern({ adresse: '/e/ki', felder: { gestoppt: 1 } });
  const g = await post('/graph/chain', { channel: 'pad/1', order: [2, 1, 3, 4] }, { 'x-djk-quelle': 'cypher' });
  assert.deepEqual([g.code, g.j.fehler], [409, 'ki_gestoppt']);
});

test('the overload protection shows as a reason on the slot until it is switched on again', async (t) => {
  const { lade, get, o } = await stapel(t);
  await lade('deck/1.2', 'eff');
  o.vomKern({ adresse: '/e/regler', felder: { pfad: 'deck/1.2/on', wert: 0, halter: '' } });
  o.vomKern({ adresse: '/e/chain_overload', felder: { strip: 'deck/1', slot: 2, cost: 31.4, load: 92 } });
  let s = (await get('/graph/chain?channel=deck/1')).j.slots[0];
  assert.equal(s.on, false);
  assert.match(s.switched_off, /overload protection.*31 %.*92 %/);
  o.vomKern({ adresse: '/e/regler', felder: { pfad: 'deck/1.2/on', wert: 1, halter: '' } });
  s = (await get('/graph/chain?channel=deck/1')).j.slots[0];
  assert.equal(s.switched_off, undefined);
});

test('lage shows a loaded slot that is off or mixed down and its moved knobs, never the order code', async (t) => {
  const { lade, get, o } = await stapel(t);
  await lade('deck/1.2', 'eff');
  Object.assign(o.stand.regler, { 'deck/1.2/on': 0, 'deck/1.2/mix': 0.456, 'deck/1.2/bk/1': 0.9, 'deck/1/order': 6, 'deck/2/on': 0 });
  const r = (await get('/lage')).j.regler;
  assert.deepEqual([r['deck/1.2/on'], r['deck/1.2/mix'], r['deck/1.2/bk/1'], r['deck/1/order'], r['deck/2/on']], [0, 0.46, 0.9, undefined, undefined]);
});

test('kern restart: every slot of a chain comes back, without start rows and without resetting on or mix', async (t) => {
  const { lade, sendungen, zeilen, quittiere, neustart, o } = await stapel(t);
  neustart(1);
  await lade('deck/1', 'eff');
  await lade('deck/1.2', 'eff2');
  await lade('master.2', 'eff');
  const n = sendungen().length, z = zeilen().length;
  neustart(2);
  assert.deepEqual(o.stand.graphen_geladen, {}, 'a new core holds no graph');
  assert.ok(await bis(() => sendungen().length >= n + 3), 'all three slots are loaded again');
  for (const s of sendungen().slice(n)) quittiere(s);
  await warte(200);
  assert.deepEqual(sendungen().slice(n).map((s) => [s.felder.kanal, s.felder.name]).sort(), [['deck/1', 'eff'], ['deck/1.2', 'eff2'], ['master.2', 'eff']]);
  assert.equal(zeilen().length, z, 'order, on, mix and knobs are in the restart state of the core');
});
