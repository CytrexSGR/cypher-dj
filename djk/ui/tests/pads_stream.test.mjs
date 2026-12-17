// Rack W3-C: the pads of a controller play the rack of stream 1 (plan 2026-12-16-plan, task W3-C).
//  - pads_stream.ts (pure): the page of the rack the page announced (`rack-<pro>-<n>`, 1-based n) gives the map: pad k plays the note of rack pad k of that page, as a
//    stream target (spur 128 + stream) of /k/live/pads (INTERFACES 4.7); only occupied pads are mapped; a device with fewer pads plays the first of the page.
//  - sequences.ts: the focus {kanal: 'erz/1', seite: 'rack-<pro>-<n>'} sends that map to every place with pads, again when the page or the notes of the kit change,
//    nothing again when nothing changed, and an empty map when the focus leaves the rack. A focus on stream 1 without a rack page keeps the old behaviour (no map).
//  - the real server wires `rackNoten` (the notes of the kit of the stream), and the page announces the rack page (public/rack/rack_fokus.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { lernenBereich } from '../areas/learn/area.ts';
import { controllerBereich } from '../areas/controller/sequences.ts';
import { KATALOG } from '../areas/controller/catalog.ts';
import { schwanzVon } from '../areas/controller/pads.ts';
import { padKarteStrom, seiteVonRack, SPUR_STROM } from '../areas/controller/pads_stream.ts';
import { rackNotenVon } from '../areas/controller/rack_notes.ts';
import { neuerTastenArm } from '../areas/controller/tasten.ts';
import { GeraeteSpeicher, standard } from '../areas/devices/store.ts';
import { liveAufbau } from './support/live_module.mjs';
import { ruf } from './support/proj_stack.mjs';

const LK = 'Midi-Bridge:Launchkey Mini MK4 25: MIDI In (capture)', LPD = 'Midi-Bridge:LPD8: MIDI 1 (capture)';
const flaeche = (id) => KATALOG.find((k) => k.id === id).pads;
const LKP = flaeche('launchkey-mini-mk4'), LPD8P = flaeche('lpd8');
/** a kit of 40 notes 36..75, then two notes of an extra kit (128, 129) */
const NOTEN = [...Array.from({ length: 40 }, (_, i) => 36 + i), 128, 129];

test('the page id of the rack: rack-<pro>-<n> with n from 1 (the map uses it 0-based); anything else is no rack page', () => {
  assert.deepEqual(seiteVonRack('rack-16-2'), { pro: 16, seite: 1 });
  assert.deepEqual(seiteVonRack('rack-8-1'), { pro: 8, seite: 0 });
  for (const s of [null, undefined, '', 'main', 'mod', 'rack', 'rack-0-1', 'rack-17-1', 'rack-16-0', 'rack-16-x', 'rack-16-2-3', 'rack-016-1', 'rack-16-100'])
    assert.equal(seiteVonRack(s), null, String(s));
  assert.equal(SPUR_STROM, 128);
});

test('rack page 2 of 16 on the Launchkey: pad k plays note 16 + k of the kit, as a stream target of stream 1 (spur 129)', () => {
  const k = padKarteStrom(1, LKP, NOTEN, { pro: 16, seite: 1 });
  assert.equal(k.art, 'strom');
  assert.equal(k.grund, undefined);
  assert.equal(k.eintraege.length, 16);
  assert.deepEqual(k.eintraege.map((e) => e.ton_ziel), NOTEN.slice(16, 32), 'notes 16..31 of the kit');
  assert.deepEqual(k.eintraege.map((e) => e.ton), LKP.noten, 'every pad of the device, in its order');
  assert.ok(k.eintraege.every((e) => e.spur === 129));
  assert.deepEqual(schwanzVon(k).slice(0, 6), [LKP.noten[0], 129, NOTEN[16], LKP.noten[1], 129, NOTEN[17]]);
  assert.equal(padKarteStrom(3, LKP, NOTEN, { pro: 16, seite: 0 }).eintraege[0].spur, 131, 'stream 3 is spur 131');
});

test('a device with fewer pads than the page plays the first pads of the page; the compact rack (8 per page) fills the LPD8', () => {
  const gross = padKarteStrom(1, LPD8P, NOTEN, { pro: 16, seite: 1 });
  assert.deepEqual(gross.eintraege.map((e) => e.ton_ziel), NOTEN.slice(16, 24));
  assert.deepEqual(gross.eintraege.map((e) => e.ton), LPD8P.noten);
  const klein = padKarteStrom(1, LPD8P, NOTEN, { pro: 8, seite: 1 });
  assert.deepEqual(klein.eintraege.map((e) => e.ton_ziel), NOTEN.slice(8, 16));
});

test('only occupied pads are mapped: the last page may be short, the notes of an extra kit (128 and up) pass unchanged, a page past the kit has no map', () => {
  const letzte = padKarteStrom(1, LKP, NOTEN, { pro: 16, seite: 2 });   // 42 notes: page 3 holds notes 32..41
  assert.deepEqual(letzte.eintraege.map((e) => e.ton_ziel), NOTEN.slice(32));
  assert.equal(letzte.eintraege.length, 10);
  assert.deepEqual(letzte.eintraege.slice(-2).map((e) => e.ton_ziel), [128, 129]);
  assert.deepEqual(letzte.eintraege.map((e) => e.ton), LKP.noten.slice(0, 10));
  const hinaus = padKarteStrom(1, LKP, NOTEN, { pro: 16, seite: 3 });
  assert.deepEqual([hinaus.eintraege.length, hinaus.grund], [0, 'kein_kit']);
});

test('no map without a device, a kit, a page or a valid stream; never throws', () => {
  assert.equal(padKarteStrom(1, null, NOTEN, { pro: 16, seite: 0 }).grund, 'kein_geraet');
  assert.equal(padKarteStrom(1, { ...LKP, noten: [] }, NOTEN, { pro: 16, seite: 0 }).grund, 'kein_geraet');
  assert.equal(padKarteStrom(1, LKP, null, { pro: 16, seite: 0 }).grund, 'kein_kit');
  assert.equal(padKarteStrom(1, LKP, [], { pro: 16, seite: 0 }).grund, 'kein_kit');
  assert.equal(padKarteStrom(1, LKP, NOTEN, null).grund, 'kein_fokus');
  for (const s of [0, 17, 1.5, NaN]) assert.equal(padKarteStrom(s, LKP, NOTEN, { pro: 16, seite: 0 }).grund, 'kein_fokus', String(s));
  assert.deepEqual(padKarteStrom(1, LKP, NOTEN, null).eintraege, []);
});

test('a note outside 0..255 in the kit list is left out (the core refuses the whole map for it)', () => {
  const k = padKarteStrom(1, LKP, [36, 300, -1, 37.5, 38], { pro: 16, seite: 0 });
  assert.deepEqual(k.eintraege.map((e) => e.ton_ziel), [36, 38]);
});

// ---------- the notes of the kit of a stream (the files of the rack) ----------

test('the notes of the kit of a stream: every sound of its parts, the extra kit from 128, ascending; null for no target, an unknown kit or no sounds', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-rack-noten-'));
  try {
    const kit = (name, noten) => { fs.mkdirSync(path.join(d, 'kits', name), { recursive: true }); fs.writeFileSync(path.join(d, 'kits', name, 'kit.json'), JSON.stringify({ schema: 1, klaenge: noten.map((note) => ({ note, name: `k${note}`, datei: `k${note}.wav`, frames: 10 })) })); };
    kit('basis', [42, 36, 38]);
    kit('extra', [0, 5]);
    kit('leer', []);
    const muster = (ziel) => { fs.mkdirSync(path.join(d, 'm'), { recursive: true }); fs.rmSync(path.join(d, 'm', 'kit_ziel'), { force: true }); if (ziel !== null) fs.writeFileSync(path.join(d, 'm', 'kit_ziel'), `kit:${ziel}\n`); return path.join(d, 'm'); };
    const noten = (ziel) => rackNotenVon(path.join(d, 'kits'), () => muster(ziel), 1);
    assert.deepEqual(noten('basis'), [36, 38, 42]);
    assert.deepEqual(noten('basis+extra'), [36, 38, 42, 128, 133]);
    assert.equal(noten(null), null);
    assert.equal(noten('gibtsnicht'), null);
    assert.equal(noten('leer'), null);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

// ---------- the area: sending ----------

async function aufbau(t, rackNoten) {
  const z = await liveAufbau(t);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-pads-strom-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const konfigPfad = path.join(d, 'geraete.json'), ordner = path.join(d, 'controller');
  new GeraeteSpeicher(konfigPfad).schreibe({ ...standard(), midi: { profil: null, port: LPD, frei_fuer_cypher: false }, controller: [{ platz: 4, port: LK, folgen: false }] });
  const kern = { gesendet: [], id: 1000, status: 3 };
  const ctx = { ...z.ctx, projekt: () => z.projekt(), kiGestoppt: () => false, quelle: () => 'andreas', verteile: () => {}, log: () => {},
    baukasten: { geladen: () => ({ 'erz/5': 'synth-mono' }) },
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung() { return { status: kern.status, grund: '' }; } };
  const lern = lernenBereich(ctx, { ordner, geraeteKonfig: konfigPfad, zeit: { setzen: () => ({}), loeschen: () => {} } });
  lern.ereignis('/zustand/ein', { verbunden: 0x200 });
  const stand = { noten: rackNoten };   // the test swaps the notes
  const cb = controllerBereich(ctx, lern, { geraeteKonfig: konfigPfad, werk: path.join(d, 'werk'), tasten: neuerTastenArm(), rackNoten: (strom) => (typeof stand.noten === 'function' ? stand.noten(strom) : stand.noten) });
  const router = new Router();
  router.melde(lern); router.melde(cb);
  let port = 0;
  const server = http.createServer(async (q, a) => {
    const r = router.finde(q.method ?? '', new URL(q.url ?? '/', 'http://127.0.0.1').pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, new URL(q.url ?? '/', 'http://127.0.0.1'));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  t.after(() => server.close());
  const url = `http://127.0.0.1:${port}`;
  const pads = () => kern.gesendet.filter((g) => g.adresse === '/k/live/pads');
  return { kern, cb, stand, pads, letzte: (platz) => pads().filter((g) => g.felder.port === platz).at(-1)?.felder,
    fokus: (b) => ruf(url, 'POST', '/controller/fokus', b), lage: () => ruf(url, 'GET', '/controller/fokus') };
}

test('focus on the rack page 2: both places with pads get the stream map (port, channel, triples with spur 129), the lage names it', async (t) => {
  const x = await aufbau(t, NOTEN);
  assert.equal((await x.fokus({ kanal: 'erz/1', seite: 'rack-16-2' })).code, 200);
  const lpd = x.letzte(1), lk = x.letzte(4);
  assert.deepEqual([lpd.kanal, lpd.schwanz.length / 3, lk.kanal, lk.schwanz.length / 3], [1, 8, 10, 16]);
  assert.deepEqual(lk.schwanz.slice(0, 3), [LKP.noten[0], 129, NOTEN[16]]);
  assert.deepEqual(lk.schwanz.slice(45, 48), [LKP.noten[15], 129, NOTEN[31]]);
  assert.deepEqual(lpd.schwanz.slice(0, 3), [LPD8P.noten[0], 129, NOTEN[16]]);
  const pl = (await x.lage()).j.pads;
  assert.deepEqual(pl.map((p) => [p.platz, p.kanal, p.art, p.anzahl]), [[1, 1, 'strom', 8], [4, 10, 'strom', 16]]);
});

test('another page sends the new map, the same page again sends nothing, new notes of the kit under the same page send it again', async (t) => {
  const x = await aufbau(t, NOTEN);
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-2' });
  const n = x.pads().length;
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-2' });
  assert.equal(x.pads().length, n, 'nothing changed: nothing sent');
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-1' });
  assert.equal(x.pads().length, n + 2);
  assert.equal(x.letzte(4).schwanz[2], NOTEN[0]);
  x.stand.noten = NOTEN.map((n2) => n2 + 100).slice(0, 20);   // another kit
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-1' });
  assert.equal(x.pads().length, n + 4);
  assert.equal(x.letzte(4).schwanz[2], 136);
});

test('the stream map is for the rack of stream 1 only: no page, another page id, no kit, another stream and another focus leave no map (an empty tail clears it)', async (t) => {
  const x = await aufbau(t, NOTEN);
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-1' });
  assert.equal(x.letzte(4).schwanz.length, 48);
  await x.fokus({ kanal: 'erz/1', seite: 'main' });
  assert.deepEqual([x.letzte(4).schwanz, x.letzte(1).schwanz], [[], []], 'a page that is no rack page');
  assert.equal((await x.lage()).j.pads[1].grund, 'kein_fokus');
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-1' });
  await x.fokus({ kanal: 'erz/5' });
  await x.fokus({ kanal: 'erz/1' });
  assert.deepEqual(x.letzte(4).schwanz, [], 'stream 1 without a page (a focus that came from elsewhere): as before');
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-1' });
  await x.fokus({ kanal: 'erz/5' });
  assert.deepEqual(x.letzte(4).schwanz, [], 'a synth channel');
  x.stand.noten = null;
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-1' });
  assert.equal((await x.lage()).j.pads[1].grund, 'kein_kit', 'the kit is not known: no map, the pads stay as they were');
  x.stand.noten = NOTEN;
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-1' });
  await x.fokus({ kanal: 'erz/2', seite: 'rack-16-1' });
  assert.deepEqual(x.letzte(4).schwanz, [], 'only stream 1 plays from the pads (W3-C)');
});

test('a core restart sends the stream map again; a refused map is not hammered at the core', async (t) => {
  const x = await aufbau(t, NOTEN);
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-1' });
  const n = x.pads().length;
  x.cb.ereignis('/e/neustart', { generation: 2 });
  await x.cb.anstoss();
  assert.equal(x.pads().length, n + 2);
  x.kern.status = 6;
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-2' });
  const m = x.pads().length;
  await x.cb.anstoss();
  assert.equal(x.pads().length, m, 'refused once, the same map is not sent again');
});

test('wiring: the real server hands the controller area the notes of the kit of the stream, and the rack pages announce their page', () => {
  const q = fs.readFileSync(new URL('../areas/server/areas.ts', import.meta.url), 'utf8');
  assert.match(q, /rackNoten: /);
  const r = fs.readFileSync(new URL('../public/rack/rack.js', import.meta.url), 'utf8');
  assert.match(r, /rack_fokus\.js/);
  const k = fs.readFileSync(new URL('../public/rack/rack_kompakt.js', import.meta.url), 'utf8');
  assert.match(k, /rack_fokus\.js/);
});
