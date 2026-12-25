// D4 S2: POST /graph checks the latency of an effect graph against the place before anything reaches the core. The strips, the sends and the insert of erz/1..3 take up to
// 128 samples (uncompensated), the master none; the answer is 409 latenz_zu_hoch with a text a player understands. A core receipt 6 `latenz` maps to the same answer, the other
// receipt-6 reasons carry a text. Server in-process without a kern (stand-in as in graph_master.test.mjs).
import { pultChainExtraSlots, pultContainerPfad } from '../../contract/pult.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Oberflaeche } from '../server.ts';
import { schreibeLeerenRing } from './support/ring.mjs';
import { K, TEST_INSTANZ, belegeTestInstanz, starteOberflaeche } from './support/instance.mjs';

belegeTestInstanz();
const hol = (u, o = {}) => fetch(u, { ...o, headers: { connection: 'close', ...(o.headers ?? {}) } });
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const bis = async (f, ms = 3000) => { for (let i = 0; i < ms / 20 && !(await f()); i++) await warte(20); return f(); };

// the effect graph defines knob 1 with a vorgabe: a normal load pushes that row before the load message (positive control for "no default rows")
const INST = { format: 'baukasten/2', name: 'inst', stimmen: 1, regler_namen: { 1: 'Rate' },
  knoten: [{ id: 'n', art: 'note' }, { id: 'o', art: 'ausgang' }, { id: 'k1', art: 'regler', nr: 1, min: 0, max: 1, vorgabe: 0.2 }], kanten: [] };
const EFF = { format: 'baukasten/2', name: 'eff', stimmen: 1, regler_namen: { 1: 'Mix' },
  knoten: [{ id: 'e', art: 'eingang' }, { id: 'o', art: 'ausgang' }, { id: 'k1', art: 'regler', nr: 1, min: 0, max: 1, vorgabe: 0.35 }], kanten: [] };

const lat = (name, vorlauf) => ({ format: 'baukasten/2', name, stimmen: 1, regler_namen: { 1: 'Mix' },
  knoten: [{ id: 'e', art: 'eingang' }, { id: 'l', art: 'limiter', vorlauf }, { id: 'o', art: 'ausgang' }], kanten: [{ von: 'e.l', nach: 'l.x' }, { von: 'l.l', nach: 'o.x' }] });
const LAT23 = lat('lat23', 0.5);      // round(0.5 * 48) - 1 = 23 samples, the size of the devices of wave 32
const LAT215 = lat('lat215', 4.5);    // round(4.5 * 48) - 1 = 215 samples, over every bound

async function stapel(t) {
  const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
  const bkOrdner = tmp('bkn-');
  for (const g of [INST, EFF, LAT23, LAT215]) fs.writeFileSync(path.join(bkOrdner, `${g.name}.json`), JSON.stringify(g));
  fs.mkdirSync(path.join(bkOrdner, 'samples'));
  const huellen = path.join(tmp('bkn-huellen-'), 'huellen'); schreibeLeerenRing(huellen);
  const log = [];
  const alt = { inst: process.env.CYPHERDJ_INSTANZ, bk: process.env.CYPHERDJ_BK_ORDNER };
  process.env.CYPHERDJ_INSTANZ = TEST_INSTANZ;
  process.env.CYPHERDJ_BK_ORDNER = bkOrdner;
  const muster = tmp('bkn-muster-');
  const o = new Oberflaeche({ port: 47300 + K, kernPort: 47100 + K, aboPort: 47150 + K, leitstandWs: 47200 + K, bestand: tmp('bkn-bestand-'), arbeitsbestand: tmp('bkn-ab-'),
    mutationen: [], loops: tmp('bkn-loops-'), kits: tmp('bkn-kits-'), welleCache: tmp('bkn-welle-'), musterOrdner: muster, hotcueOrdner: tmp('bkn-hc-'),
    rasterOrdner: tmp('bkn-raster-'), huellen, wirtOrdner: tmp('bkn-wirt-'), sammlungen: tmp('bkn-sets-'), musterBibliothek: tmp('bkn-mb-'), musterSets: tmp('bkn-ms-'),
    mediathek: path.join(tmp('bkn-med-'), 'nix.sqlite'), katalog: path.join(tmp('bkn-kat-'), 'nix.sqlite'), digitalout: path.join(tmp('bkn-do-'), 'nix'),
    kernPruefmodus: true, geraete: { konfigPfad: path.join(tmp('bkn-ger-'), 'geraete.json'), kantenPfad: path.join(tmp('bkn-ger-'), 'kanten'), cacheMs: 0, erkenne: async () => ({ audio: [], midi: [] }) },
    log: (z) => log.push(z) });
  Object.defineProperty(o.kern, 'zustand', { get: () => 'verbunden', configurable: true });   // the default rows need a kern; the pump below answers for it
  await starteOberflaeche(o);
  t.after(async () => {
    await o.stoppe();
    if (alt.inst === undefined) delete process.env.CYPHERDJ_INSTANZ; else process.env.CYPHERDJ_INSTANZ = alt.inst;
    if (alt.bk === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt.bk;
  });
  const url = `http://127.0.0.1:${47300 + K}`;
  const istLaden = (z) => z.typ === 'an_kern' && (z.adresse === '/erz/strom' || z.adresse === '/k/kanal/graph');
  const sendungen = () => log.filter(istLaden);
  const bkZeilen = () => log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/teil' && /\/bk\/\d+$/.test(String(z.felder.pfad)));
  const quittiere = (s, status = 3) => {
    o.vomKern({ adresse: '/q', felder: { id: s.felder.id, quelle: s.felder.quelle, status: 1, ist_sample: 0, ist_beat: 0, grund: '' } });
    o.vomKern({ adresse: '/q', felder: { id: s.felder.id, quelle: s.felder.quelle, status, ist_sample: 0, ist_beat: 0, grund: '' } });
  };
  // the kern stand-in of this file: every knob row is acknowledged at once (the batch waits for the end status of each row)
  let zeilenQuittiert = 0;
  const pumpe = setInterval(() => { const z = bkZeilen(); for (; zeilenQuittiert < z.length; zeilenQuittiert++) quittiere(z[zeilenQuittiert]); }, 5);
  t.after(() => clearInterval(pumpe));
  const post = (daten, kopf = {}) => hol(`${url}/graph`, { method: 'POST', headers: { 'content-type': 'application/json', ...kopf }, body: JSON.stringify(daten) }).then(async (r) => ({ code: r.status, j: await r.json() }));
  async function lade(daten, kopf = {}) {
    const n0 = sendungen().length;
    const p = post(daten, kopf);
    assert.ok(await bis(() => sendungen().length > n0), 'the command reaches the kern');
    quittiere(sendungen().at(-1));
    const r = await p;
    assert.equal(r.code, 200, JSON.stringify(r.j));
    return r;
  }
  const geladen = async () => (await (await hol(`${url}/graphen`)).json()).geladen;
  const neustart = (generation) => o.vomKern({ adresse: '/e/neustart', felder: { generation, sample: 0 } });
  const wieder = () => log.filter((z) => typeof z.typ === 'string' && z.typ.startsWith('graph_wieder'));
  return { o, log, muster, post, lade, sendungen, bkZeilen, quittiere, geladen, neustart, wieder };
}

const sendungen0 = (s) => s.map((z) => [z.felder.kanal, z.felder.name]);

test('POST /graph master: a graph with latency is refused 409 latenz_zu_hoch before the kern hears of it, the text names device, samples, ms and where it fits', async (t) => {
  const { post, sendungen, bkZeilen, geladen } = await stapel(t);
  const r = await post({ kanal: 'master', name: 'lat23' });
  assert.equal(r.code, 409, JSON.stringify(r.j));
  assert.equal(r.j.fehler, 'latenz_zu_hoch');
  assert.deepEqual([r.j.graph, r.j.latenz_samples, r.j.latenz_max], ['lat23', 23, 0]);
  for (const wort of ['lat23', '23 samples', '0.5 ms', '48000 Hz', 'master takes none', 'FX3, FX4, a deck or pad strip and an insert of a production track']) assert.ok(r.j.text.includes(wort), `${wort} in: ${r.j.text}`);
  assert.equal(sendungen().length, 0, 'nothing was sent to the kern');
  assert.equal(bkZeilen().length, 0, 'no default row was pushed either');
  assert.deepEqual(await geladen(), {});
});

test('POST /graph: every channel insert takes 23 samples, deck/1 .. fx/4 and erz/<n> as an insert alike', async (t) => {
  const { lade, sendungen, geladen } = await stapel(t);
  for (const kanal of ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'fx/3', 'fx/4']) await lade({ kanal, name: 'lat23' });
  assert.deepEqual(sendungen0(sendungen()), ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'fx/3', 'fx/4'].map((k) => [k, 'lat23']));
  assert.equal(Object.keys(await geladen()).length, 6);
});

test('POST /graph: 215 samples are refused everywhere, the text says that no place takes it as an effect', async (t) => {
  const { post, sendungen } = await stapel(t);
  for (const kanal of ['deck/1', 'fx/3', 'master', 'erz/2']) {
    const r = await post({ kanal, name: 'lat215' });
    assert.deepEqual([kanal, r.code, r.j.fehler, r.j.latenz_samples], [kanal, 409, 'latenz_zu_hoch', 215]);
    assert.ok(r.j.text.includes('215 samples') && r.j.text.includes('4.5 ms') && r.j.text.includes('at most 128 samples') && r.j.text.includes('no place takes it as an effect'), r.j.text);
  }
  assert.equal(sendungen().length, 0);
});

test('POST /graph: a core receipt 6 latenz (an older page server state, a race) answers the same 409; pruefung and kein_eingang keep 200 and carry a text', async (t) => {
  const { post, sendungen, quittiere, o } = await stapel(t);
  const refuse = async (daten, grund) => {
    const n0 = sendungen().length;
    const p = post(daten);
    assert.ok(await bis(() => sendungen().length > n0));
    const s = sendungen().at(-1);
    o.vomKern({ adresse: '/q', felder: { id: s.felder.id, quelle: s.felder.quelle, status: 6, ist_sample: 0, ist_beat: 0, grund } });
    return p;
  };
  const a = await refuse({ kanal: 'deck/1', name: 'lat23' }, 'latenz');
  assert.deepEqual([a.code, a.j.fehler], [409, 'latenz_zu_hoch']);
  assert.ok(/the core refused lat23 for its latency/.test(a.j.text) && a.j.text.includes('23 samples'), a.j.text);
  const b = await refuse({ kanal: 'deck/1', name: 'eff' }, 'pruefung');
  assert.deepEqual([b.code, b.j.quittung.status, b.j.quittung.grund], [200, 6, 'pruefung']);
  assert.ok(b.j.text.includes('unreadable or fails'), b.j.text);
  const c = await refuse({ kanal: 'deck/1', name: 'eff' }, 'kein_eingang');
  assert.ok(c.j.text.includes('no input node'), c.j.text);
  const d = await refuse({ kanal: 'deck/1', name: 'eff' }, 'ausserhalb_bereich');
  assert.ok(d.j.text.includes('outside what the core takes'), d.j.text);
  void quittiere;
});

test('GET /graph/plaetze: strips and sends say 128, the master 0', async (t) => {
  const { o } = await stapel(t);
  const { plaetze } = await (await hol(`http://127.0.0.1:${47300 + K}/graph/plaetze?ebene=pult`)).json();
  assert.deepEqual(plaetze.map((p) => [p.id, p.latenz_max]), [...[...pultContainerPfad, 'fx/3', 'fx/4'].map((id) => [id, 128]), ['master', 0],
    ...pultChainExtraSlots.map((id) => [id, id.startsWith('master') ? 0 : 128])]);   // the further slots of the effect chains follow the strips
  void o;
});
