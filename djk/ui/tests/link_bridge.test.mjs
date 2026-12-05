// LINK on the page server: the talk to the Link bridge, the answers of GET and POST /link, the state in lage(), the SSE event, the wish kept per instance.
// Runs the real in-process server (the pattern of state_controls_generator.test.mjs) against a fake bridge socket that answers /link/frage and /link/an like the real one.
import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Oberflaeche } from '../server.ts';
import { kodiere, lies } from '../../conductor/src/osc.ts';
import { schreibeLeerenRing } from './support/ring.mjs';
import { K, TEST_INSTANZ, belegeTestInstanz, starteOberflaeche } from './support/instance.mjs';

belegeTestInstanz();
const hol = (u, o = {}) => fetch(u, { ...o, headers: { connection: 'close', ...(o.headers ?? {}) } });
const post = (u, body) => hol(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const schlaf = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function bis(f, ms = 4000) { const t0 = Date.now(); for (;;) { const r = await f(); if (r) return r; if (Date.now() - t0 > ms) throw new Error('timeout'); await schlaf(20); } }

/** A stand-in for the bridge: answers /link/frage with /link/stand, switches on /link/an; `still` makes it say nothing. */
async function attrappe(t, { an = false, teilnehmer = 0, still = false } = {}) {
  const f = { an, teilnehmer, still, empfangen: [] };
  const s = dgram.createSocket('udp4');
  s.on('message', (b, r) => {
    const m = lies(b);
    f.empfangen.push([m.adresse, ...m.werte]);
    if (f.still) return;
    if (m.adresse === '/link/an') f.an = m.werte[0] === 1;
    if (m.adresse === '/link/an' || m.adresse === '/link/frage') {
      const nr = m.adresse === '/link/frage' ? m.werte[0] : 0;
      s.send(kodiere('/link/stand', 'iiiiddi', [nr, f.an ? 1 : 0, f.teilnehmer, 1, 0, 0, 12000]), r.port, r.address);
    }
  });
  await new Promise((ok) => s.bind(0, '127.0.0.1', ok));
  f.port = s.address().port;
  f.an_wunsch = () => f.empfangen.filter((e) => e[0] === '/link/an').map((e) => e[1]);
  t.after(() => s.close());
  return f;
}

async function server(t, fake, hotcue = fs.mkdtempSync(path.join(os.tmpdir(), 'lb-hc-'))) {
  const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
  const huellen = path.join(tmp('lb-huellen-'), 'huellen'); schreibeLeerenRing(huellen);
  const alt = { inst: process.env.CYPHERDJ_INSTANZ, bk: process.env.CYPHERDJ_BK_ORDNER };
  process.env.CYPHERDJ_INSTANZ = TEST_INSTANZ;
  process.env.CYPHERDJ_BK_ORDNER = tmp('lb-graphen-');
  fs.mkdirSync(path.join(process.env.CYPHERDJ_BK_ORDNER, 'samples'));
  const o = new Oberflaeche({ port: 47340 + K, kernPort: 47140 + K, aboPort: 47190 + K, leitstandWs: 47240 + K, linkPort: fake.port, bestand: tmp('lb-bestand-'), arbeitsbestand: tmp('lb-ab-'),
    mutationen: [], loops: tmp('lb-loops-'), kits: tmp('lb-kits-'), welleCache: tmp('lb-welle-'), musterOrdner: tmp('lb-muster-'), hotcueOrdner: hotcue,
    rasterOrdner: tmp('lb-raster-'), huellen, wirtOrdner: tmp('lb-wirt-'), sammlungen: tmp('lb-sets-'), musterBibliothek: tmp('lb-mb-'), musterSets: tmp('lb-ms-'),
    mediathek: path.join(tmp('lb-med-'), 'nix.sqlite'), katalog: path.join(tmp('lb-kat-'), 'nix.sqlite'), digitalout: path.join(tmp('lb-do-'), 'nix'),
    kernPruefmodus: true, geraete: { konfigPfad: path.join(tmp('lb-ger-'), 'geraete.json'), kantenPfad: path.join(tmp('lb-ger-'), 'kanten'), cacheMs: 0, erkenne: async () => ({ audio: [], midi: [] }) } });
  await starteOberflaeche(o);
  const ende = async () => {
    await o.stoppe();
    if (alt.inst === undefined) delete process.env.CYPHERDJ_INSTANZ; else process.env.CYPHERDJ_INSTANZ = alt.inst;
    if (alt.bk === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt.bk;
  };
  t.after(ende);
  return { o, url: `http://127.0.0.1:${47340 + K}`, hotcue, ende };
}

test('a silent bridge: GET /link says not running with a text, POST /link is 409 link_bruecke_fehlt, lage().uhr has no link', { timeout: 60000 }, async (t) => {
  const fake = await attrappe(t, { still: true });
  const { url, hotcue } = await server(t, fake);
  const g = await (await hol(`${url}/link`)).json();
  assert.equal(g.laeuft, false);
  assert.ok(typeof g.text === 'string' && g.text.length > 0);
  const r = await post(`${url}/link`, { an: true });
  assert.equal(r.status, 409);
  const j = await r.json();
  assert.equal(j.fehler, 'link_bruecke_fehlt');
  assert.equal(j.text, g.text);
  assert.equal('link' in (await (await hol(`${url}/lage`)).json()).uhr, false);
  assert.equal(fs.existsSync(path.join(hotcue, 'link_stand.json')), false);
});

test('an answering bridge: POST /link switches it, lage().uhr.link follows, a change of participants arrives as an SSE link event', { timeout: 60000 }, async (t) => {
  const fake = await attrappe(t);
  const { url, hotcue } = await server(t, fake);
  await bis(async () => (await (await hol(`${url}/link`)).json()).laeuft);
  const r = await post(`${url}/link`, { an: true });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, an: true, teilnehmer: 0 });
  assert.deepEqual(fake.an_wunsch(), [1]);
  assert.deepEqual((await (await hol(`${url}/lage`)).json()).uhr.link, { an: true, teilnehmer: 0 });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(hotcue, 'link_stand.json'), 'utf8')), { v: 1, an: true });
  const g = await (await hol(`${url}/link`)).json();
  assert.equal(g.laeuft, true); assert.equal(g.an, true); assert.equal(g.kern_verbunden, true); assert.equal(g.latenz_ms, 12);
  assert.equal('letzte_korrektur' in g, false);

  // the SSE stream: the start frame carries link, a later change of participants is an event
  const ac = new AbortController();
  const strom = await fetch(`${url}/strom`, { signal: ac.signal });
  const leser = strom.body.getReader();
  let puffer = '';
  const zeilen = [];
  const lese = (async () => { try { for (;;) { const { value, done } = await leser.read(); if (done) break; puffer += Buffer.from(value).toString(); let i; while ((i = puffer.indexOf('\n\n')) >= 0) { zeilen.push(puffer.slice(0, i)); puffer = puffer.slice(i + 2); } } } catch { /* aborted */ } })();
  const ereignis = (a) => zeilen.map((z) => JSON.parse(z.replace(/^data: /, ''))).filter((e) => e.a === a);
  await bis(() => ereignis('stand').length > 0);
  assert.deepEqual(ereignis('stand')[0].f.link, { laeuft: true, an: true, teilnehmer: 0 });
  fake.teilnehmer = 2;
  await bis(() => ereignis('link').some((e) => e.f.teilnehmer === 2));
  assert.deepEqual(ereignis('link').find((e) => e.f.teilnehmer === 2).f, { laeuft: true, an: true, teilnehmer: 2 });
  ac.abort(); await lese;
});

test('the wish is kept per instance: a new server on the same folder sends /link/an 1 to a bridge that says off', { timeout: 60000 }, async (t) => {
  const hotcue = fs.mkdtempSync(path.join(os.tmpdir(), 'lb-wunsch-'));
  fs.writeFileSync(path.join(hotcue, 'link_stand.json'), JSON.stringify({ v: 1, an: true }));
  const fake = await attrappe(t, { an: false });
  await server(t, fake, hotcue);
  await bis(() => fake.an_wunsch().includes(1));
  assert.equal(fake.an, true);
});

test('no link_stand.json: the server never sends /link/an 1', { timeout: 60000 }, async (t) => {
  const fake = await attrappe(t, { an: false });
  const { url } = await server(t, fake);
  await bis(async () => (await (await hol(`${url}/link`)).json()).laeuft);
  await schlaf(1300);   // two more asks
  assert.equal(fake.an_wunsch().includes(1), false);
  assert.equal(fake.an, false);
});

test('a bridge that comes back on after being on without a wish is switched off (the file is the truth)', { timeout: 60000 }, async (t) => {
  const fake = await attrappe(t, { an: true });
  await server(t, fake);
  await bis(() => fake.an_wunsch().includes(0));
  assert.equal(fake.an, false);
});

test('POST /link with an that is not a boolean is 400 argument_ungueltig; with Stop Cypher set and source cypher it is 409 ki_gestoppt', { timeout: 60000 }, async (t) => {
  const fake = await attrappe(t);
  const { o, url } = await server(t, fake);
  await bis(async () => (await (await hol(`${url}/link`)).json()).laeuft);
  const r = await post(`${url}/link`, { an: 'ja' });
  assert.equal(r.status, 400);
  const j = await r.json();
  assert.equal(j.fehler, 'argument_ungueltig');
  assert.ok(j.text.length > 0);
  assert.equal((await post(`${url}/link`, {})).status, 400);
  o.setzeKiGestoppt(true);
  const k = await hol(`${url}/link`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-djk-quelle': 'cypher' }, body: JSON.stringify({ an: true }) });
  assert.equal(k.status, 409);
  assert.equal((await k.json()).fehler, 'ki_gestoppt');
  assert.deepEqual(fake.an_wunsch(), []);
  assert.equal((await post(`${url}/link`, { an: true })).status, 200);   // the human's hand is not held by Stop Cypher
});
