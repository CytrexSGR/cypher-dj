// S3: the focus survives a restart of the page server. fokus_store.ts (read, write, schema) and the use in controller/sequences.ts: a second controller area over the
// same folder (a restart) shows the same focus and wants the same keys; a track of another project stays dormant until its project is open; an empty POST deletes the file.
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
import { neuerTastenArm } from '../areas/controller/tasten.ts';
import { GeraeteSpeicher, standard } from '../areas/devices/store.ts';
import { FOKUS_DATEI, liesFokus, schreibFokus } from '../areas/controller/fokus_store.ts';
import { registerBereich } from '../areas/controller/register.ts';
import { ruf } from './support/proj_stack.mjs';

const LPD = 'Midi-Bridge:LPD8: MIDI 1 (capture)', LC3 = 'Midi-Bridge:LC3: MIDI 1 (capture)';
const bk = (id, nr, graph = 'synth-poly') => ({ id, nr, name: `Track ${nr}`, art: 'instrument', geraet: { art: 'intern', name: 'bk', graph, parameter: {} } });
const projektA = () => ({ spuren: [bk('s1', 1), bk('s2', 2, 'bass-mono')], gruppen: [], returns: [], master: { fader_db: 0 } });

async function aufbau(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-ctl-fokusspeicher-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const konfigPfad = path.join(d, 'geraete.json'), ordner = path.join(d, 'controller'), werk = path.join(d, 'werk');
  const k = { ...standard(), midi: { profil: null, port: LPD, frei_fuer_cypher: false }, controller: [{ platz: 2, port: LC3, folgen: true }] };
  new GeraeteSpeicher(konfigPfad).schreibe(k);
  const st = { geladen: { 'erz/5': 'synth-poly' }, projekt: null, slug: null };
  const logs = [], verteilt = [];
  let id = 100;
  const ctx = { sende: () => ++id, warteQuittung: async () => ({ status: 3, grund: '' }), quelle: () => 'andreas', kiGestoppt: () => false,
    verteile: (e) => verteilt.push(e), log: (z) => logs.push(z), baukasten: { geladen: () => ({ ...st.geladen }) }, projekt: () => st.projekt };
  const lern = lernenBereich(ctx, { ordner, geraeteKonfig: konfigPfad, zeit: { setzen: () => ({}), loeschen: () => {} } });
  lern.ereignis('/zustand/ein', { verbunden: 0x200 });
  const datei = path.join(ordner, FOKUS_DATEI);
  /** One page server: a new controller area over the same folder and files. */
  const starte = async (o = {}) => {
    const arm = neuerTastenArm();
    const cb = controllerBereich(ctx, lern, { geraeteKonfig: konfigPfad, werk, tasten: arm, fokusDatei: datei, projektSlug: () => st.slug, ...o });
    const router = new Router();
    router.melde(lern); router.melde(cb);
    let port = 0;
    const server = http.createServer(async (q, a) => {
      const url = new URL(q.url ?? '/', 'http://127.0.0.1');
      const r = router.finde(q.method ?? '', url.pathname);
      if (!r) return json(a, 404, { fehler: 'keine_route' });
      if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
      await r.handler(q, a, url);
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    port = server.address().port;
    t.after(() => server.close());
    const url = `http://127.0.0.1:${port}`;
    return { cb, arm, url, fokus: (b) => ruf(url, 'POST', '/controller/fokus', b), get: () => ruf(url, 'GET', '/controller/fokus') };
  };
  const inhalt = () => JSON.parse(fs.readFileSync(datei, 'utf8'));
  const werkPreset = (modell, slug, p) => { fs.mkdirSync(path.join(werk, modell), { recursive: true }); fs.writeFileSync(path.join(werk, modell, `${slug}.json`), JSON.stringify(p)); };
  return { d, ordner, datei, st, logs, verteilt, starte, inhalt, werkPreset, lern };
}
/** Waits for the first pass after a start (it runs on its own after the area is built). */
const fertig = (a) => a.cb.anstoss();

test('speicher: write then read gives the same; a missing file is no focus; delete removes the file', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-fokusdatei-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const f = path.join(d, 'neu', FOKUS_DATEI);   // the folder is made
  assert.equal(liesFokus(f), null);
  for (const stand of [{ eingabe: { kanal: 'erz/5' }, seite: null, projekt: null }, { eingabe: { spur_id: 's3' }, seite: 'mod', projekt: 'mein-set' },
    { eingabe: { ziel: 'ins:i7' }, seite: null, projekt: 'a1' }, { eingabe: { ziel: 'master' }, seite: null, projekt: null }]) {
    schreibFokus(f, stand);
    assert.deepEqual(liesFokus(f), stand);
  }
  assert.deepEqual(fs.readdirSync(path.dirname(f)), [FOKUS_DATEI], 'no temp file stays');
  schreibFokus(f, null);
  assert.equal(fs.existsSync(f), false);
  schreibFokus(f, null);   // deleting twice is fine
});

test('speicher: a damaged or foreign file is ignored and reported, never thrown', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-fokusdatei-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const f = path.join(d, FOKUS_DATEI);
  const ok = { version: 1, eingabe: { spur_id: 's1' }, seite: null, projekt: 'a' };
  for (const kaputt of ['{not json', '[]', 'null', '{"version":2}', JSON.stringify({ ...ok, eingabe: {} }), JSON.stringify({ ...ok, eingabe: { spur_id: 'a b' } }),
    JSON.stringify({ ...ok, eingabe: { kanal: 'x' } }), JSON.stringify({ ...ok, eingabe: { spur_id: 's1', kanal: 'erz/5' } }), JSON.stringify({ ...ok, eingabe: { ziel: 'bogus' } }),
    JSON.stringify({ ...ok, seite: 'Not A Page!' }), JSON.stringify({ ...ok, projekt: '../x' }), JSON.stringify({ ...ok, seite: 5 })]) {
    fs.writeFileSync(f, kaputt);
    const meldungen = [];
    assert.equal(liesFokus(f, (m) => meldungen.push(m)), null, kaputt);
    assert.equal(meldungen.length, 1, kaputt);
  }
});

test('restart: the same focus and the same key wish come back from the file (a track, a channel)', async (t) => {
  const x = await aufbau(t);
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  const a = await x.starte();
  assert.equal((await a.get()).j.fokus, null, 'the first start: nothing stored, nothing in front');
  for (const eingabe of [{ spur_id: 's1' }, { kanal: 'erz/5' }]) {
    const vorher = (await a.fokus(eingabe)).j;
    assert.equal(vorher.fokus.wiederhergestellt, undefined);
    assert.deepEqual(x.inhalt(), { version: 1, eingabe, seite: null, projekt: 'set-a' });
    const b = await x.starte();   // the page server restarts
    await fertig(b);
    const nachher = (await b.get()).j;
    const { wiederhergestellt, ...rest } = nachher.fokus;
    assert.deepEqual(rest, vorher.fokus, JSON.stringify(eingabe));
    assert.equal(wiederhergestellt, true, 'the page and Cypher see where it came from');
    assert.deepEqual(nachher.tasten, vorher.tasten, 'the same key wish');
    assert.equal(b.arm.spur(), a.arm.spur(), 'the focus arm is set again');
  }
  assert.deepEqual((await (await x.starte()).get()).j.tasten.ziel, { kanal: 'erz/5' });
});

test('restart: the first pass makes the places follow again (the preset of the place), not only the keys', async (t) => {
  const x = await aufbau(t);
  x.werkPreset('lc3', 'synth-poly', { schema: 1, name: 'synth-poly', modell: 'lc3', art: 'instrument', graph: 'synth-poly', eintraege: [{ regler: 'Enc 1', knopf: 45 }] });
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  const a = await x.starte();
  const vorher = (await a.fokus({ spur_id: 's1' })).j;
  const platz = (j) => j.plaetze.find((p) => p.platz === 2);
  assert.equal(platz(vorher).preset, 'werk:lc3/synth-poly');
  const b = await x.starte(); await fertig(b);
  const nachher = (await b.get()).j;
  assert.deepEqual(nachher.plaetze, vorher.plaetze, 'the places follow again: same preset and signature as before the restart');
  assert.equal(platz(nachher).preset, 'werk:lc3/synth-poly');
  assert.ok(x.lern.speicher.lies().zuordnungen.some((z) => z.platz === 2 && /^spur\/1\/bk\//.test(z.pfad)), 'the table of the place holds the track of the stored focus');
});

test('restart: the page of the panel is stored with the focus', async (t) => {
  const x = await aufbau(t);
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  const a = await x.starte();
  await a.fokus({ spur_id: 's1', seite: 'mod' });
  assert.equal(x.inhalt().seite, 'mod');
  const b = await x.starte(); await fertig(b);
  assert.equal((await b.get()).j.fokus.seite, 'mod');
});

test('project: a track of another project stays dormant; its project coming back wakes it, a project change hook is enough', async (t) => {
  const x = await aufbau(t);
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  const a = await x.starte();
  await a.fokus({ spur_id: 's2' });
  x.st.slug = 'set-b'; x.st.projekt = { ...projektA(), spuren: [bk('s2', 1)] };   // another project is open after the restart
  const b = await x.starte(); await fertig(b);
  let g = (await b.get()).j;
  assert.equal(g.fokus, null, 'the stored track means nothing in set-b');
  assert.deepEqual(g.ruhend, { spur_id: 's2' });
  assert.equal(g.tasten.grund, 'kein_fokus');
  assert.equal(b.arm.spur(), null);
  assert.deepEqual(x.inhalt().eingabe, { spur_id: 's2' }, 'the file is not touched by the dormant wait');
  x.st.slug = null; x.st.projekt = null; await b.cb.anstoss();   // no project open: still dormant
  assert.equal((await b.get()).j.fokus, null);
  x.st.slug = 'set-a'; x.st.projekt = projektA();
  await b.cb.anstoss();   // the project listener
  g = (await b.get()).j;
  assert.equal(g.fokus.spur_id, 's2');
  assert.equal(g.fokus.graph, 'bass-mono');
  assert.equal(g.fokus.wiederhergestellt, true);
  assert.equal(g.ruhend, undefined);
  assert.deepEqual(g.tasten.ziel, { spur_id: 's2' });
  assert.equal(b.arm.spur(), 's2');
});

test('project: a dormant input is replaced by a new focus message; a channel never waits for a project', async (t) => {
  const x = await aufbau(t);
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  await (await x.starte()).fokus({ spur_id: 's1' });
  x.st.slug = 'set-b';
  const b = await x.starte(); await fertig(b);
  assert.equal((await b.get()).j.fokus, null);
  const r = await b.fokus({ kanal: 'erz/5' });
  assert.equal(r.j.ruhend, undefined);
  assert.deepEqual(x.inhalt(), { version: 1, eingabe: { kanal: 'erz/5' }, seite: null, projekt: 'set-b' });
  x.st.slug = 'set-a'; await b.cb.anstoss();
  assert.equal((await b.get()).j.fokus.kanal, 'erz/5', 'the old track does not come back over the newer input');
  // a stored channel is in front at once, in whatever project (here none open)
  x.st.slug = null; x.st.projekt = null;
  const c = await x.starte(); await fertig(c);
  assert.equal((await c.get()).j.fokus.kanal, 'erz/5');
});

test('empty POST: deletes the file; the next restart has no focus; nothing else gets to null', async (t) => {
  const x = await aufbau(t);
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  const a = await x.starte();
  await a.fokus({ kanal: 'erz/5' });
  assert.equal(fs.existsSync(x.datei), true);
  assert.equal((await a.fokus({})).j.fokus, null);
  assert.equal(fs.existsSync(x.datei), false);
  const b = await x.starte(); await fertig(b);
  assert.equal((await b.get()).j.fokus, null);
  assert.deepEqual((await b.get()).j.tasten, { an: true, ziel: null, grund: 'kein_fokus' });
  // a rejected message changes neither the focus nor the file
  await b.fokus({ spur_id: 's1' });
  const vorher = fs.readFileSync(x.datei, 'utf8');
  assert.equal((await b.fokus({ kanal: 'nope' })).code, 400);
  assert.equal(fs.readFileSync(x.datei, 'utf8'), vorher);
  assert.equal((await b.get()).j.fokus.spur_id, 's1');
});

test('restart: a damaged file starts without a focus, is logged, and is replaced by the next focus message', async (t) => {
  const x = await aufbau(t);
  fs.mkdirSync(x.ordner, { recursive: true });
  fs.writeFileSync(x.datei, '{kaputt');
  const a = await x.starte(); await fertig(a);
  assert.equal((await a.get()).j.fokus, null);
  assert.ok(x.logs.some((z) => z.typ === 'controller_folgen_fehler' && /focus file ignored/.test(z.fehler)));
  await a.fokus({ kanal: 'erz/5' });
  assert.deepEqual(x.inhalt().eingabe, { kanal: 'erz/5' });
});

test('without a focus file option the focus stays in memory only, as before', async (t) => {
  const x = await aufbau(t);
  const a = await x.starte({ fokusDatei: undefined });
  await a.fokus({ kanal: 'erz/5' });
  assert.equal(fs.existsSync(x.datei), false);
  const b = await x.starte({ fokusDatei: undefined }); await fertig(b);
  assert.equal((await b.get()).j.fokus, null);
});

test('register: the focus file in the controller folder is not listed as a device', async (t) => {
  const x = await aufbau(t);
  schreibFokus(x.datei, { eingabe: { kanal: 'erz/5' }, seite: null, projekt: null });
  const router = new Router();
  router.melde(registerBereich({ log: () => {}, verteile: () => {}, quelle: () => 'andreas', sende: () => 1, warteQuittung: async () => null, kiGestoppt: () => false },
    { ordner: x.ordner, aktiv: () => null, midiPort: () => null, host: () => ({}) }));
  const r = router.finde('GET', '/register');
  let body = null;
  await r.handler({}, { writeHead() {}, end(s) { body = JSON.parse(s); }, setHeader() {} }, new URL('http://x/register'));
  assert.ok(body, 'answered');
  assert.ok(Array.isArray(body.geraete), 'the register lists devices');
  assert.deepEqual(body.geraete.map((g) => g.id).filter((id) => id === 'fokus'), []);
  fs.writeFileSync(path.join(x.ordner, 'lernen.json'), JSON.stringify({ version: 1, eintraege: [] }));   // control: a real device file is listed
  await r.handler({}, { writeHead() {}, end(s) { body = JSON.parse(s); }, setHeader() {} }, new URL('http://x/register'));
  assert.deepEqual(body.geraete.map((g) => g.id), ['lernen']);
});

test('slug: the project is stamped when the input is accepted; a page turn after a project change does not re-stamp it', async (t) => {
  const x = await aufbau(t);
  const e = (k) => [{ regler: 'Enc 1', knopf: k }];
  x.werkPreset('lc3', 'synth-poly', { schema: 1, name: 'synth-poly', modell: 'lc3', art: 'instrument', graph: 'synth-poly', eintraege: e(1),
    programme: [{ name: 'Top', seite: 'main', eintraege: e(1) }, { name: 'Bottom', seite: 'main', eintraege: e(2) }] });
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  const a = await x.starte();
  await a.fokus({ spur_id: 's1' });
  assert.equal(x.inhalt().projekt, 'set-a');
  x.st.slug = 'set-b'; x.st.projekt = { ...projektA(), spuren: [bk('s1', 1)] };   // the project changes in the same run: the track id of set-a stays the input
  const r = await ruf(a.url, 'POST', '/controller/programm', { platz: 2, schritt: 1 });
  assert.equal(r.code, 200);
  assert.deepEqual(x.inhalt(), { version: 1, eingabe: { spur_id: 's1' }, seite: 'main', projekt: 'set-a', programme: { 2: 1 } }, 'the page turn keeps the slug of the project the track was told in (and the program the place stepped to)');
  const b = await x.starte(); await fertig(b);   // restart in set-b: the track of set-a does not serve a track of set-b
  const g = (await b.get()).j;
  assert.equal(g.fokus, null);
  assert.deepEqual(g.ruhend, { spur_id: 's1' });
  x.st.slug = 'set-a'; x.st.projekt = projektA(); await b.cb.anstoss();   // set-a is back: the track serves
  assert.equal((await b.get()).j.fokus.spur_id, 's1');
  assert.equal(x.inhalt().projekt, 'set-a', 'a woken input keeps its stored project');
});

test('write only on change: the same input again leaves the file alone; a file removed from outside is written again', async (t) => {
  const x = await aufbau(t);
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  const a = await x.starte();
  await a.fokus({ spur_id: 's1' });
  const ino = fs.statSync(x.datei).ino;
  await a.fokus({ spur_id: 's1' });
  assert.equal(fs.statSync(x.datei).ino, ino, 'unchanged content: no new file');
  await a.fokus({ spur_id: 's2' });
  assert.notEqual(fs.statSync(x.datei).ino, ino);
  assert.deepEqual(x.inhalt().eingabe, { spur_id: 's2' });
  fs.rmSync(x.datei);
  await a.fokus({ spur_id: 's2' });
  assert.deepEqual(x.inhalt().eingabe, { spur_id: 's2' }, 'the file is back');
  await a.fokus({});
  assert.equal(fs.existsSync(x.datei), false);
  await a.fokus({});   // an empty POST on no focus is fine
  assert.equal(fs.existsSync(x.datei), false);
});

test('programs: the program of a place comes back with the focus after a restart; a damaged programme field is dropped, the focus stays', async (t) => {
  const x = await aufbau(t);
  const e = (k) => [{ regler: 'Enc 1', knopf: k }];
  x.werkPreset('lc3', 'synth-poly', { schema: 1, name: 'synth-poly', modell: 'lc3', art: 'instrument', graph: 'synth-poly', eintraege: e(1),
    programme: [{ name: 'Top', seite: 'main', eintraege: e(1) }, { name: 'Bottom', seite: 'main', eintraege: e(2) }] });
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  const a = await x.starte();
  await a.fokus({ spur_id: 's1' });
  assert.deepEqual(x.inhalt().programme, { 2: 0 }, 'the place is on program 1');
  assert.equal((await ruf(a.url, 'POST', '/controller/programm', { platz: 2, schritt: 1 })).code, 200);
  assert.deepEqual(x.inhalt().programme, { 2: 1 });
  const b = await x.starte(); await fertig(b);
  const p = (await b.get()).j.plaetze.find((z) => z.platz === 2).programm;
  assert.deepEqual([p.nr, p.name], [2, 'Bottom'], 'the place is on its second program again after the restart');
  await b.fokus({ spur_id: 's2' });
  assert.equal(x.inhalt().programme, undefined, 'another synth (no programs of its own): the old program is not carried over');
  // a damaged field is dropped by the reader, the rest of the file counts
  const d = path.join(x.ordner, 'kaputt.json');
  for (const schlecht of [[1, 2], 'x', { 2: -1 }, { a: 1 }, { 2: 1.5 }, {}]) {
    fs.writeFileSync(d, JSON.stringify({ version: 1, eingabe: { spur_id: 's1' }, seite: null, projekt: 'set-a', programme: schlecht }));
    assert.deepEqual(liesFokus(d), { eingabe: { spur_id: 's1' }, seite: null, projekt: 'set-a' }, JSON.stringify(schlecht));
  }
  fs.writeFileSync(d, JSON.stringify({ version: 1, eingabe: { spur_id: 's1' }, seite: null, projekt: 'set-a', programme: { 2: 1, x: 3 } }));
  assert.deepEqual(liesFokus(d).programme, { 2: 1 });
});
