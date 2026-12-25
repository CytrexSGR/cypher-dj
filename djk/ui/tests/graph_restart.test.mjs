// Kanban t_e998388c: the kern keeps no Baukasten graph over a restart (S12). The page server remembers what was loaded BEFORE it clears its map and
// loads it again 500 ms after the new kern said hello, the same way it brings back loop boxes and FX units (boxFxPlanen). The knob rows are in the kern's
// restart state, so the reload sends no default rows. Server in-process without a kern; sends are read from the log (typ 'an_kern').
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Oberflaeche } from '../server.ts';
import { schreibeLeerenRing } from './support/ring.mjs';
import { K, TEST_INSTANZ, belegeTestInstanz, starteOberflaeche } from './support/instance.mjs';
import { setzeAutonom } from '../../generator/src/pattern_state.mjs';
import { graphenNachNeustart } from '../graphs.ts';
import { GraphenGedaechtnis } from '../graphs_gedaechtnis.ts';

belegeTestInstanz();
const hol = (u, o = {}) => fetch(u, { ...o, headers: { connection: 'close', ...(o.headers ?? {}) } });
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const bis = async (f, ms = 3000) => { for (let i = 0; i < ms / 20 && !(await f()); i++) await warte(20); return f(); };

// both graphs define knob 1 with a vorgabe: a normal load pushes that row before the load message (positive control for "no default rows")
const INST = { format: 'baukasten/2', name: 'inst', stimmen: 1, regler_namen: { 1: 'Rate' },
  knoten: [{ id: 'n', art: 'note' }, { id: 'o', art: 'ausgang' }, { id: 'k1', art: 'regler', nr: 1, min: 0, max: 1, vorgabe: 0.2 }], kanten: [] };
const INST2 = { ...INST, name: 'inst2' };
const EFF = { format: 'baukasten/2', name: 'eff', stimmen: 1, regler_namen: { 1: 'Mix' },
  knoten: [{ id: 'e', art: 'eingang' }, { id: 'o', art: 'ausgang' }, { id: 'k1', art: 'regler', nr: 1, min: 0, max: 1, vorgabe: 0.35 }], kanten: [] };

// `geteilt` (a second server of the same test, after a stop of the first): the folders that outlive a restart of the studio
async function stapel(t, geteilt = {}) {
  const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
  const bkOrdner = geteilt.bk ?? tmp('bkn-');
  if (!geteilt.bk) {
    for (const g of [INST, INST2, EFF]) fs.writeFileSync(path.join(bkOrdner, `${g.name}.json`), JSON.stringify(g));
    fs.mkdirSync(path.join(bkOrdner, 'samples'));
  }
  const hc = geteilt.hc ?? tmp('bkn-hc-');
  const muster = geteilt.muster ?? tmp('bkn-muster-');
  const huellen = path.join(tmp('bkn-huellen-'), 'huellen'); schreibeLeerenRing(huellen);
  const log = [];
  const alt = { inst: process.env.CYPHERDJ_INSTANZ, bk: process.env.CYPHERDJ_BK_ORDNER };
  process.env.CYPHERDJ_INSTANZ = TEST_INSTANZ;
  process.env.CYPHERDJ_BK_ORDNER = bkOrdner;
  const o = new Oberflaeche({ port: 47300 + K, kernPort: 47100 + K, aboPort: 47150 + K, leitstandWs: 47200 + K, bestand: tmp('bkn-bestand-'), arbeitsbestand: tmp('bkn-ab-'),
    mutationen: [], loops: tmp('bkn-loops-'), kits: tmp('bkn-kits-'), welleCache: tmp('bkn-welle-'), musterOrdner: muster, hotcueOrdner: hc,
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
  return { o, log, muster, hc, bk: bkOrdner, post, lade, sendungen, bkZeilen, quittiere, geladen, neustart, wieder };
}
const kurz = (s) => s.map((z) => [z.adresse, z.adresse === '/erz/strom' ? `erz/${z.felder.strom}` : z.felder.kanal, z.adresse === '/erz/strom' ? z.felder.ziel : z.felder.name, z.felder.quelle]);

test('kern restart: what was loaded comes back after 500 ms, with the source of the last load and without default rows', async (t) => {
  const { lade, sendungen, bkZeilen, quittiere, geladen, neustart, wieder } = await stapel(t);
  neustart(1);
  await lade({ kanal: 'erz/3', name: 'inst' });
  await lade({ kanal: 'deck/2', name: 'eff' }, { 'x-djk-quelle': 'cypher' });
  assert.ok(bkZeilen().length >= 2, 'positive control: a normal load pushes the default rows of the graph');
  assert.deepEqual(await geladen(), { 'erz/3': 'inst', 'deck/2': 'eff' });
  const n0 = sendungen().length, z0 = bkZeilen().length;
  neustart(2);
  assert.deepEqual(await geladen(), {}, 'the map is cleared at once: the new kern has no graph');
  await warte(300);
  assert.equal(sendungen().length, n0, 'nothing is sent before the 500 ms are over');
  assert.ok(await bis(() => sendungen().length === n0 + 2), `both graphs are loaded again: ${JSON.stringify(kurz(sendungen().slice(n0)))}`);
  const neu = sendungen().slice(n0);
  assert.deepEqual(kurz(neu).sort(), [['/erz/strom', 'erz/3', 'bk:inst', 'andreas'], ['/k/kanal/graph', 'deck/2', 'eff', 'cypher']].sort());
  for (const s of neu) quittiere(s);
  assert.ok(await bis(async () => Object.keys(await geladen()).length === 2));
  assert.deepEqual(await geladen(), { 'erz/3': 'inst', 'deck/2': 'eff' });
  assert.equal(bkZeilen().length, z0, 'no default rows: the knob values are in the restart state of the kern');
  assert.deepEqual(wieder().map((z) => z.typ), ['graph_wieder', 'graph_wieder']);
  // negative control: the same generation again restores nothing
  neustart(2);
  await warte(700);
  assert.equal(sendungen().length, n0 + 2);
});

// Root cause of the lost graphs on streams 5 to 9 (and 10): the restore went through the same "an erzeuger process serves this stream" check as a new load.
// The multi-stream erzeuger writes its heartbeat once per bar and only after the first /uhr, so right after a kern restart it is stale (or the process is
// restarting with the kern) and every Baukasten stream was refused with kein_erzeuger, silently (graph_wieder_ausgelassen). Streams 2 and 3 never needed the
// process, which is why the first test of this card (erz/3) passed.
test('kern restart: the graphs of the Baukasten streams 5, 6, 7, 9, 10 come back although their erzeuger heartbeat is stale', async (t) => {
  const { post, lade, sendungen, bkZeilen, quittiere, geladen, neustart, wieder, muster } = await stapel(t);
  const STROEME = [5, 6, 7, 9, 10];
  const herzschlag = (strom, zeit) => {
    const dir = `${muster}${strom}`;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'lebt.json'), JSON.stringify({ zeit, strom, ziel: 'x' }));
  };
  neustart(1);
  for (const s of STROEME) { herzschlag(s, Date.now()); await lade({ kanal: `erz/${s}`, name: 'inst' }); }
  const soll = Object.fromEntries(STROEME.map((s) => [`erz/${s}`, 'inst']));
  assert.deepEqual(await geladen(), soll);
  const n0 = sendungen().length, z0 = bkZeilen().length;
  for (const s of STROEME) herzschlag(s, Date.now() - 60000);   // the kern restarted: no /uhr yet, the erzeuger is silent
  neustart(2);
  assert.ok(await bis(() => sendungen().length === n0 + STROEME.length), `all five are loaded again: ${JSON.stringify(wieder())}`);
  assert.deepEqual(kurz(sendungen().slice(n0)).map((z) => z[1]).sort(), STROEME.map((s) => `erz/${s}`).sort());
  for (const s of sendungen().slice(n0)) quittiere(s);
  assert.ok(await bis(async () => Object.keys(await geladen()).length === STROEME.length));
  assert.deepEqual(await geladen(), soll);
  assert.equal(bkZeilen().length, z0, 'no default rows: the knob rows are in the restart state of the kern');
  assert.deepEqual([...new Set(wieder().map((z) => z.typ))], ['graph_wieder']);
  // a NEW load on a stream without a heartbeat stays refused (the restore exemption must not open that door)
  herzschlag(5, Date.now() - 60000);
  const r = await post({ kanal: 'erz/5', name: 'inst2' });
  assert.deepEqual([r.code, r.j.fehler], [409, 'kein_erzeuger']);
});

// Finding 5, the deliberate stop: djk-stop clears the core state and neustart_stand.json, so a started studio has a fresh kern life (generation 0, no graph, every
// knob row at its default). graphen_gedaechtnis.json is the one file that survives it: instrument graphs, owner and knob rows.
const STROEME = [5, 6, 7, 9, 10];
const lebt = (muster, strom) => {
  fs.mkdirSync(`${muster}${strom}`, { recursive: true });
  fs.writeFileSync(path.join(`${muster}${strom}`, 'lebt.json'), JSON.stringify({ zeit: Date.now(), strom, ziel: 'x' }));
};
const frischerKern = (o, kanaele = []) => {   // the greeting of a new kern life and its answer to the graph question (/k/graph/frage answers every slot)
  o.vomKern({ adresse: '/k/willkommen', felder: { generation: 0, sample: 0 } });
  for (const [kanal, name] of kanaele.length ? kanaele : [['strom/5', '']]) o.vomKern({ adresse: '/e/graph', felder: { kanal, name } });
};
// the kern stand-in of a second server: it accepts every graph load at once
const nimmGraphenAn = (t, d) => {
  let n = 0;
  const pumpe = setInterval(() => { const z = d.sendungen(); for (; n < z.length; n++) d.quittiere(z[n]); }, 5);
  t.after(() => clearInterval(pumpe));
};

test('studio restart (djk-stop, djk-start): the graphs on the streams 5, 6, 7, 9, 10 come back with owner and knob rows, rows first', async (t) => {
  const a = await stapel(t);
  frischerKern(a.o);
  for (const s of STROEME) lebt(a.muster, s);
  for (const s of STROEME) await a.lade({ kanal: `erz/${s}`, name: s === 9 ? 'inst2' : 'inst' }, s === 7 ? { 'x-djk-quelle': 'cypher' } : {});
  for (const s of STROEME) for (const [nr, w] of [[1, 0.85 + s / 1000], [2, 0.25]]) a.o.vomKern({ adresse: '/e/regler', felder: { pfad: `strom/${s}/bk/${nr}`, wert: w } });
  await a.o.stoppe();   // the unit stops: pending rows are written
  const datei = path.join(a.hc, 'graphen_gedaechtnis.json');
  const gesichert = JSON.parse(fs.readFileSync(datei, 'utf8'));
  assert.deepEqual(Object.keys(gesichert.kanaele).sort(), STROEME.map((s) => `erz/${s}`).sort());
  assert.ok(Math.abs(gesichert.kanaele['erz/5'].regler['1'] - 0.855) < 1e-6, JSON.stringify(gesichert.kanaele['erz/5']));
  fs.rmSync(path.join(a.hc, 'neustart_stand.json'), { force: true });   // what djk-stop does

  GraphenGedaechtnis.WARTE_MS = 20;
  const b = await stapel(t, a);
  nimmGraphenAn(t, b);
  frischerKern(b.o);
  assert.ok(await bis(() => b.sendungen().length === STROEME.length, 6000), `five graphs are sent: ${JSON.stringify(kurz(b.sendungen()))}`);
  assert.ok(await bis(async () => Object.keys(await b.geladen()).length === STROEME.length));
  assert.deepEqual(await b.geladen(), { 'erz/5': 'inst', 'erz/6': 'inst', 'erz/7': 'inst', 'erz/9': 'inst2', 'erz/10': 'inst' });
  assert.deepEqual(kurz(b.sendungen()).map((z) => [z[1], z[3]]).sort(), [['erz/10', 'andreas'], ['erz/5', 'andreas'], ['erz/6', 'andreas'], ['erz/7', 'cypher'], ['erz/9', 'andreas']]);
  const reihe = b.log.filter((z) => z.typ === 'an_kern' && (z.adresse === '/erz/strom' || (z.adresse === '/k/teil' && /^strom\/\d+\/bk\/\d+$/.test(String(z.felder.pfad)))));
  const werte = reihe.filter((z) => z.adresse === '/k/teil').map((z) => [z.felder.pfad, Math.round(z.felder.nach * 1e6) / 1e6]);
  for (const s of STROEME) {
    assert.ok(werte.some(([p, w]) => p === `strom/${s}/bk/1` && Math.abs(w - (0.85 + s / 1000)) < 1e-5), `row 1 of stream ${s} is sent with its remembered value: ${JSON.stringify(werte)}`);
    assert.ok(reihe.findIndex((z) => z.felder.pfad === `strom/${s}/bk/2`) < reihe.findIndex((z) => z.adresse === '/erz/strom' && z.felder.strom === s), `rows of stream ${s} go before its graph`);
  }
  assert.ok(!werte.some(([, w]) => w === 0.2), 'no default row of the graph (vorgabe 0.2) is pushed over the remembered ones');
  assert.deepEqual([...new Set(b.log.filter((z) => z.typ?.startsWith('graph_gedaechtnis')).map((z) => z.typ))], ['graph_gedaechtnis_wieder']);
});

// Review blocker: the erzeuger-bk announces every stream with its midi target on its first /uhr and after each restart; the kern drops the stream's graph for it
// (/e/graph with an empty name). At djk-start the restore comes first and the erzeuger seconds later, so the graphs must come back after the announcements too.
test('studio restart: the erzeuger announces its streams after the restore, the graphs come back once more; a removal through the page is not undone', async (t) => {
  const a = await stapel(t);
  frischerKern(a.o);
  for (const s of STROEME) lebt(a.muster, s);
  for (const s of STROEME) await a.lade({ kanal: `erz/${s}`, name: 'inst' });
  for (const s of STROEME) a.o.vomKern({ adresse: '/e/regler', felder: { pfad: `strom/${s}/bk/1`, wert: 0.7 } });
  await a.o.stoppe();
  fs.rmSync(path.join(a.hc, 'neustart_stand.json'), { force: true });
  GraphenGedaechtnis.WARTE_MS = 20;
  GraphenGedaechtnis.VERDRAENGT_MS = 40;
  const b = await stapel(t, a);
  nimmGraphenAn(t, b);
  frischerKern(b.o);
  assert.ok(await bis(() => b.sendungen().length === STROEME.length, 6000), 'first restore');
  await warte(100);
  for (const s of STROEME) b.o.vomKern({ adresse: '/e/graph', felder: { kanal: `strom/${s}`, name: '' } });   // the erzeuger's midi announce
  assert.deepEqual(await b.geladen(), {}, 'the announcements emptied the slots');
  assert.ok(await bis(() => b.sendungen().length === 2 * STROEME.length, 6000), `second restore: ${b.sendungen().length} sends`);
  assert.ok(await bis(async () => Object.keys(await b.geladen()).length === STROEME.length));
  assert.ok(b.bkZeilen().filter((z) => z.felder.pfad === 'strom/5/bk/1').length >= 2, 'the remembered row goes along again');
  // a removal through the page forgets the channel: the kern's empty report afterwards restores nothing
  const n = b.sendungen().length;
  const p = b.post({ kanal: 'erz/6', name: '' });
  assert.ok(await bis(() => b.sendungen().length > n));
  const r = await p;
  assert.equal(r.code, 200);
  b.o.vomKern({ adresse: '/e/graph', felder: { kanal: 'strom/6', name: '' } });
  await warte(300);
  assert.equal(b.sendungen().length, n + 1, 'only the removal itself was sent');
  assert.ok(!('erz/6' in await b.geladen()));
  GraphenGedaechtnis.VERDRAENGT_MS = 1500;
});

test('studio restart: a kern that kept its graphs, a removed graph, a project channel and Stop Cypher restore nothing', async (t) => {
  const a = await stapel(t);
  frischerKern(a.o);
  for (const s of [5, 6, 7]) lebt(a.muster, s);
  await a.lade({ kanal: 'erz/5', name: 'inst' });
  await a.lade({ kanal: 'erz/6', name: 'inst' }, { 'x-djk-quelle': 'cypher' });
  await a.lade({ kanal: 'erz/7', name: 'inst' });
  await a.lade({ kanal: 'erz/7', name: '' });   // taken off on purpose: forgotten
  await a.o.stoppe();
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(a.hc, 'graphen_gedaechtnis.json'), 'utf8')).kanaele).sort(), ['erz/5', 'erz/6']);

  // the page server restarts, the kern lives on and names erz/5: nothing to restore there; Stop Cypher holds the Cypher graph of erz/6 back
  GraphenGedaechtnis.WARTE_MS = 20;
  const b = await stapel(t, a);
  nimmGraphenAn(t, b);
  b.o.vomKern({ adresse: '/e/ki', felder: { gestoppt: 1 } });
  frischerKern(b.o, [['strom/5', 'inst'], ['strom/6', '']]);
  await warte(600);
  assert.equal(b.sendungen().length, 0, JSON.stringify(kurz(b.sendungen())));
  assert.deepEqual(b.log.filter((z) => z.typ === 'graph_gedaechtnis_ausgelassen').map((z) => [z.kanal, z.grund]).sort(), [['erz/5', 'schon_geladen'], ['erz/6', 'ki_gestoppt']]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(a.hc, 'graphen_gedaechtnis.json'), 'utf8')).kanaele['erz/6'].name, 'inst', 'a graph that stayed away is still remembered');
});

test('kern restart: a braked start (smaller generation, only /k/willkommen) restores no graph', async (t) => {
  const { o, lade, sendungen, geladen, neustart } = await stapel(t);
  neustart(5);
  await lade({ kanal: 'erz/3', name: 'inst' });
  const n0 = sendungen().length;
  o.vomKern({ adresse: '/k/willkommen', felder: { generation: 0, sample: 0 } });
  assert.deepEqual(await geladen(), {});
  await warte(700);
  assert.equal(sendungen().length, n0, 'the brake discarded the state on purpose');
});

test('kern restart with Stop Cypher: Cypher\'s graph stays away, Andreas\'s comes back', async (t) => {
  const { o, lade, sendungen, quittiere, geladen, neustart, wieder } = await stapel(t);
  neustart(1);
  await lade({ kanal: 'erz/3', name: 'inst' });
  await lade({ kanal: 'deck/2', name: 'eff' }, { 'x-djk-quelle': 'cypher' });
  o.vomKern({ adresse: '/e/ki', felder: { gestoppt: 1 } });
  const n0 = sendungen().length;
  neustart(2);
  assert.ok(await bis(() => sendungen().length > n0));
  await warte(200);
  assert.deepEqual(kurz(sendungen().slice(n0)), [['/erz/strom', 'erz/3', 'bk:inst', 'andreas']]);
  assert.ok(wieder().some((z) => z.typ === 'graph_wieder_ausgelassen' && z.kanal === 'deck/2' && z.grund === 'ki_gestoppt'));
  quittiere(sendungen().at(-1));
  assert.ok(await bis(async () => (await geladen())['erz/3'] === 'inst'));
});

test('kern restart with AUTO off: a graph Cypher loaded while AUTO was on was sounding and comes back', async (t) => {
  const { post, lade, sendungen, neustart, muster } = await stapel(t);
  neustart(1);
  await lade({ kanal: 'erz/2', name: 'inst2' }, { 'x-djk-quelle': 'cypher' });
  setzeAutonom(`${muster}2`, false);   // Andreas holds stream 2 from here on
  const r = await post({ kanal: 'erz/2', name: 'inst' }, { 'x-djk-quelle': 'cypher' });
  assert.deepEqual([r.code, r.j.fehler], [409, 'auto_aus'], 'positive control: a fresh load by Cypher is refused');
  const n0 = sendungen().length;
  neustart(2);
  assert.ok(await bis(() => sendungen().length === n0 + 1));
  assert.deepEqual(kurz(sendungen().slice(n0)), [['/erz/strom', 'erz/2', 'bk:inst2', 'cypher']]);
});

test('kern restart: a channel that was set again before the 500 ms are over is left alone', async (t) => {
  const { lade, sendungen, geladen, neustart, wieder } = await stapel(t);
  neustart(1);
  await lade({ kanal: 'erz/3', name: 'inst' });
  neustart(2);
  await lade({ kanal: 'erz/3', name: 'inst2' });   // Andreas loads another graph on the new kern right away
  const n0 = sendungen().length;
  await warte(700);
  assert.equal(sendungen().length, n0, 'the restore does not overwrite the new choice');
  assert.deepEqual(await geladen(), { 'erz/3': 'inst2' });
  assert.ok(wieder().some((z) => z.typ === 'graph_wieder_ausgelassen' && z.kanal === 'erz/3' && z.grund === 'neu_gesetzt'));
});

test('kern restart: a second restart within 30 s restores nothing (a crash loop must not pump sound into a falling kern)', async (t) => {
  const { lade, sendungen, quittiere, geladen, neustart, log } = await stapel(t);
  neustart(1);
  await lade({ kanal: 'erz/3', name: 'inst' });
  let n0 = sendungen().length;
  neustart(2);
  assert.ok(await bis(() => sendungen().length === n0 + 1));
  quittiere(sendungen().at(-1));
  assert.ok(await bis(async () => (await geladen())['erz/3'] === 'inst'));
  n0 = sendungen().length;
  neustart(3);
  await warte(700);
  assert.equal(sendungen().length, n0);
  assert.ok(log.some((z) => z.typ === 'wiederherstellung_uebersprungen' && z.grund === 'zu_schnell'));
});

test('graphenNachNeustart: project channels belong to the project restore, empty names and unknown owners are handled', () => {
  const vorher = { 'erz/3': 'inst', 'deck/2': 'eff', 'pad/1': 'inst2', 'fx/3': '' };
  assert.deepEqual(graphenNachNeustart(vorher, { 'erz/3': 'cypher' }, ['deck/2']),
    [{ kanal: 'erz/3', name: 'inst', besitzer: 'cypher' }, { kanal: 'pad/1', name: 'inst2', besitzer: 'andreas' }]);
  assert.deepEqual(graphenNachNeustart({}, {}, []), []);
});

// Kanban t_7f487235: the kern keeps no FX3 assignments and no kind of a switched-off FX unit over a restart either.
const fxEinheit = (z) => z.typ === 'an_kern' && z.adresse === '/k/fx';
const fx3Zuweisung = (z) => z.typ === 'an_kern' && z.adresse === '/k/fx/zuweisung' && z.felder.einheit === 3;

test('kern restart: FX3 assignments come back', async (t) => {
  const { o, log, muster, neustart } = await stapel(t);
  fs.writeFileSync(path.join(muster, 'fx_von.json'), JSON.stringify({ '3': { von: 'andreas', zeit: 1 } }));
  neustart(1);
  o.vomKern({ adresse: '/e/fx/zuweisung', felder: { einheit: 3, kanal: 'deck/1', an: 1 } });
  o.vomKern({ adresse: '/e/fx/zuweisung', felder: { einheit: 3, kanal: 'pad/2', an: 1 } });
  neustart(2);
  assert.ok(await bis(() => log.filter(fx3Zuweisung).length >= 2), 'both assignments are sent again');
  await warte(200);
  const neu = log.filter(fx3Zuweisung);
  assert.deepEqual(neu.map((z) => [z.felder.kanal, z.felder.an, z.felder.quelle]), [['deck/1', 1, 'andreas'], ['pad/2', 1, 'andreas']]);
  assert.deepEqual(log.filter((z) => z.typ === 'fx_wieder').map((z) => [z.einheit, z.zuweisungen]), [[3, 2]]);
  // negative control: the same generation again sends nothing more
  neustart(2);
  await warte(700);
  assert.equal(log.filter(fx3Zuweisung).length, 2);
  // Stop Cypher: what Cypher set stays away (review focus 2)
  o.letzteBoxFxWieder = 0;
  fs.writeFileSync(path.join(muster, 'fx_von.json'), JSON.stringify({ '3': { von: 'cypher', zeit: 1 } }));
  neustart(3);
  o.vomKern({ adresse: '/e/fx/zuweisung', felder: { einheit: 3, kanal: 'deck/1', an: 1 } });
  o.vomKern({ adresse: '/e/ki', felder: { gestoppt: 1 } });
  neustart(4);
  assert.ok(await bis(() => log.some((z) => z.typ === 'fx_wieder_ausgelassen' && z.einheit === 3)), 'the skip is logged');
  await warte(200);
  assert.equal(log.filter(fx3Zuweisung).length, 2, 'nothing of Cypher is sent while Cypher is stopped');
  assert.ok(log.some((z) => z.typ === 'fx_wieder_ausgelassen' && z.einheit === 3 && z.grund === 'ki_gestoppt'));
});

test('kern restart: an FX unit that is off keeps its kind', async (t) => {
  const { o, log, neustart } = await stapel(t);
  neustart(1);
  o.vomKern({ adresse: '/e/fx', felder: { einheit: 1, art: 5, beats: 2, wet: 0.3, param1: 0.1, param2: 0.2, param3: 0.3, an: 0 } });
  neustart(2);
  assert.ok(await bis(() => log.filter(fxEinheit).length >= 1), 'the unit is sent again');
  await warte(200);
  const neu = log.filter(fxEinheit);
  assert.equal(neu.length, 1);
  assert.deepEqual([neu[0].felder.einheit, neu[0].felder.art, neu[0].felder.beats, neu[0].felder.an], [1, 5, 2, 0]);
  assert.deepEqual(log.filter((z) => z.typ === 'fx_wieder').map((z) => [z.einheit, z.an]), [[1, 0]]);
});

test('kern restart: with no FX state ever set nothing is sent and no 30 s lock starts', async (t) => {
  const { o, log, neustart } = await stapel(t);
  neustart(1);
  neustart(2);
  await warte(700);
  assert.equal(log.filter(fxEinheit).length, 0);
  assert.equal(log.filter(fx3Zuweisung).length, 0);
  assert.equal(o.letzteBoxFxWieder, 0, 'no plan, no lock');
  assert.ok(!log.some((z) => z.typ === 'wiederherstellung_uebersprungen'));
  neustart(3);
  await warte(300);
  assert.ok(!log.some((z) => z.typ === 'wiederherstellung_uebersprungen'));
});

test('kern restart: a graph on fx/3 comes back', async (t) => {
  const { lade, sendungen, quittiere, neustart } = await stapel(t);
  neustart(1);
  await lade({ kanal: 'fx/3', name: 'eff' });
  const n0 = sendungen().length;
  neustart(2);
  assert.ok(await bis(() => sendungen().length === n0 + 1), 'the graph is loaded again');
  assert.deepEqual(kurz(sendungen().slice(n0)), [['/k/kanal/graph', 'fx/3', 'eff', 'andreas']]);
  quittiere(sendungen().at(-1));
});

// Kanban t_7f487235: a restart inside the 30 s guard must not lose the plan. The plan is kept and restored once, when the guard time has passed.
test('kern restart: restarts inside the guard keep the plan and restore it once after the guard time', async (t) => {
  const { o, log, neustart } = await stapel(t);
  const sperre0 = Oberflaeche.BOX_FX_SPERRE_MS;
  Oberflaeche.BOX_FX_SPERRE_MS = 2500;   // the 30 s of production, shortened for the test
  t.after(() => { Oberflaeche.BOX_FX_SPERRE_MS = sperre0; });
  const kernEcho = () => {   // what the real kern says after it took the restored state
    o.vomKern({ adresse: '/e/fx', felder: { einheit: 1, art: 5, beats: 2, wet: 0.3, param1: 0.1, param2: 0.2, param3: 0.3, an: 0 } });
    o.vomKern({ adresse: '/e/fx/zuweisung', felder: { einheit: 3, kanal: 'deck/1', an: 1 } });
  };
  neustart(1);
  kernEcho();
  neustart(2);   // accepted: restores after 500 ms
  assert.ok(await bis(() => log.filter(fxEinheit).length === 1), 'first restore');
  kernEcho();
  const t0 = Date.now();
  await warte(600); neustart(3);   // too fast
  await warte(600); neustart(4);   // too fast
  await warte(800);
  assert.equal(log.filter(fxEinheit).length, 1, 'nothing is sent while the guard holds');
  assert.equal(log.filter((z) => z.typ === 'wiederherstellung_uebersprungen' && z.grund === 'zu_schnell').length, 2);
  assert.ok(await bis(() => log.filter(fxEinheit).length === 2, 5000), 'the plan is restored after the guard time');
  assert.ok(Date.now() - t0 >= 2400, 'not before the guard time is over');
  await warte(1000);
  assert.equal(log.filter(fxEinheit).length, 2, 'once per accepted restart, not more');
  assert.equal(log.filter(fx3Zuweisung).length, 2);
  assert.equal(log.filter(fxEinheit).at(-1).felder.art, 5);
});

// The project restore loads the saved sound of a project channel itself. A channel whose graph was swapped since the save is not the saved sound:
// it is in the server's plan, so the swapped graph comes back, and the server keeps the map from before it cleared it for the project restore.
test('kern restart: a project channel that holds another graph than the saved one is restored from the server\'s own map', async (t) => {
  const s = await stapel(t);
  s.neustart(1);
  lebt(s.muster, 5); lebt(s.muster, 6);
  await s.lade({ kanal: 'erz/5', name: 'inst' });
  await s.lade({ kanal: 'erz/6', name: 'inst2' });
  const offen = s.o.proj.zugang.offen;
  t.after(() => { s.o.proj.zugang.offen = offen; });
  s.o.proj.zugang.offen = () => ({ projekt: { baukasten: [{ id: 'erz5', graph: 'inst' }, { id: 'erz6', graph: 'inst' }] } });
  assert.deepEqual(s.o.boxFxSchnappschuss().graphen.map((g) => [g.kanal, g.name]), [['erz/6', 'inst2']]);
  s.o.proj.zugang.offen = offen;
  s.neustart(2);
  assert.deepEqual(s.o.graphenVorNeustart, { 'erz/5': 'inst', 'erz/6': 'inst2' });
  assert.deepEqual(await s.geladen(), {}, 'the live map is cleared as before');
});
