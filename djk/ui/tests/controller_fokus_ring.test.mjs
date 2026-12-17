// S7: the ring of the last synths in front (fokus_ring.ts) and the step route of controller/sequences.ts (POST /controller/fokus/schritt), which Track left/right of the
// Launch Control 3 call. Order, duplicates, the cap, what never enters the ring (stage, group, return, master, send), the file and a restart, a track of another project, the guards.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen, quelleAusKopf } from '../http/transport.ts';
import { lernenBereich } from '../areas/learn/area.ts';
import { controllerBereich } from '../areas/controller/sequences.ts';
import { neuerTastenArm } from '../areas/controller/tasten.ts';
import { GeraeteSpeicher, standard } from '../areas/devices/store.ts';
import { FOKUS_DATEI } from '../areas/controller/fokus_store.ts';
import { RING_DATEI, RING_MAX, istSynth, liesRing, ringMit, ringSchritt, schreibRing } from '../areas/controller/fokus_ring.ts';
import { registerBereich } from '../areas/controller/register.ts';
import { ruf } from './support/proj_stack.mjs';

const LPD = 'Midi-Bridge:LPD8: MIDI 1 (capture)', LC3 = 'Midi-Bridge:LC3: MIDI 1 (capture)';
const bk = (id, nr, graph = 'synth-poly') => ({ id, nr, name: `Track ${nr}`, art: 'instrument', geraet: { art: 'intern', name: 'bk', graph, parameter: {} } });
const projektA = () => ({ spuren: [bk('s1', 1), bk('s2', 2, 'bass-mono')], gruppen: [], returns: [], master: { fader_db: 0 } });
const K = (kanal) => ({ eingabe: { kanal }, projekt: null });
const S = (spur_id, projekt = 'set-a') => ({ eingabe: { spur_id }, projekt });

// ---- the ring itself ----
test('ringMit: the newest is last, a duplicate moves to the end, the oldest fall out beyond the cap', () => {
  let r = [];
  for (const k of ['erz/2', 'erz/3', 'erz/5']) r = ringMit(r, K(k));
  assert.deepEqual(r.map((x) => x.eingabe.kanal), ['erz/2', 'erz/3', 'erz/5']);
  r = ringMit(r, K('erz/2'));
  assert.deepEqual(r.map((x) => x.eingabe.kanal), ['erz/3', 'erz/5', 'erz/2'], 'touched again: no duplicate, now the newest');
  r = ringMit(ringMit(r, S('s1')), S('s1', 'set-b'));
  assert.equal(r.filter((x) => x.eingabe.spur_id === 's1').length, 2, 'the same track id of two projects are two synths');
  r = [];
  for (let i = 1; i <= RING_MAX + 3; i++) r = ringMit(r, K(`erz/${i}`));
  assert.equal(r.length, RING_MAX);
  assert.deepEqual([r[0].eingabe.kanal, r.at(-1).eingabe.kanal], ['erz/4', `erz/${RING_MAX + 3}`]);
});

test('ringSchritt: wraps around both ways; a focus outside the ring goes to the oldest (+1) or the newest (-1); an empty ring gives null', () => {
  const l = [K('erz/2'), K('erz/3'), S('s1')];
  assert.deepEqual(ringSchritt(l, l[0], 1), { eintrag: l[1], index: 1 });
  assert.deepEqual(ringSchritt(l, l[2], 1), { eintrag: l[0], index: 0 });
  assert.deepEqual(ringSchritt(l, l[0], -1), { eintrag: l[2], index: 2 });
  assert.deepEqual(ringSchritt(l, null, 1), { eintrag: l[0], index: 0 });
  assert.deepEqual(ringSchritt(l, null, -1), { eintrag: l[2], index: 2 });
  assert.deepEqual(ringSchritt(l, K('erz/9'), -1), { eintrag: l[2], index: 2 });
  assert.equal(ringSchritt([], null, 1), null);
  assert.deepEqual(ringSchritt([l[1]], l[1], 1), { eintrag: l[1], index: 0 }, 'a ring of one stays on it');
});

test('istSynth: a channel or a track; never a stage, group, return, the master or a send channel', () => {
  for (const e of [{ kanal: 'erz/5' }, { spur_id: 's1' }]) assert.equal(istSynth(e), true, JSON.stringify(e));
  for (const e of [null, { ziel: 'master' }, { ziel: 'ins:i7' }, { ziel: 'grp:g1' }, { ziel: 'ret:r1' }, { kanal: 'master' }, { kanal: 'fx/3' }, { kanal: 'fx/4' }]) assert.equal(istSynth(e), false, JSON.stringify(e));
});

test('file: write then read gives the same; missing is empty; a damaged or foreign file is reported and ignored; a foreign entry is never taken', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-ring-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const f = path.join(d, 'neu', RING_DATEI);
  assert.deepEqual(liesRing(f), []);
  const ring = [K('erz/2'), S('s1'), K('erz/5')];
  schreibRing(f, ring);
  assert.deepEqual(liesRing(f), ring);
  assert.deepEqual(fs.readdirSync(path.dirname(f)), [RING_DATEI], 'no temp file stays');
  assert.ok(!RING_DATEI.endsWith('.json'), 'the register lists every *.json of the folder as a device');
  const ok = { version: 1, ring: [K('erz/2')] };
  for (const kaputt of ['{nope', '[]', 'null', '{"version":2,"ring":[]}', '{"version":1}', JSON.stringify({ ...ok, ring: [{ eingabe: { ziel: 'master' }, projekt: null }] }),
    JSON.stringify({ ...ok, ring: [K('master')] }), JSON.stringify({ ...ok, ring: [K('fx/3')] }), JSON.stringify({ ...ok, ring: [{ eingabe: {}, projekt: null }] }),
    JSON.stringify({ ...ok, ring: [{ eingabe: { spur_id: 'a b' }, projekt: null }] }), JSON.stringify({ ...ok, ring: [{ eingabe: { kanal: 'erz/2' }, projekt: '../x' }] }), JSON.stringify({ ...ok, ring: [5] })]) {
    fs.writeFileSync(f, kaputt);
    const meldungen = [];
    assert.deepEqual(liesRing(f, (m) => meldungen.push(m)), [], kaputt);
    assert.equal(meldungen.length, 1, kaputt);
  }
  fs.writeFileSync(f, JSON.stringify({ version: 1, ring: [K('erz/2'), K('erz/3'), K('erz/2')] }));
  assert.deepEqual(liesRing(f).map((x) => x.eingabe.kanal), ['erz/3', 'erz/2'], 'a file with a duplicate is read as the ring would be');
});

// ---- the route ----
async function aufbau(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-ctl-ring-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const konfigPfad = path.join(d, 'geraete.json'), ordner = path.join(d, 'controller'), werk = path.join(d, 'werk');
  const k = { ...standard(), midi: { profil: null, port: LPD, frei_fuer_cypher: false }, controller: [{ platz: 2, port: LC3, folgen: true }] };
  new GeraeteSpeicher(konfigPfad).schreibe(k);
  const st = { geladen: { 'erz/5': 'synth-poly', 'erz/6': 'bass-mono', 'erz/1': 'kit', 'erz/4': 'prod', 'deck/1': 'synth-poly' }, projekt: null, slug: null, quelle: 'andreas', kaputt: false, verzoegerung: 0 };
  const logs = [];
  let id = 100;
  const ctx = { sende: () => ++id, warteQuittung: async () => { if (st.verzoegerung) await new Promise((r) => setTimeout(r, st.verzoegerung)); if (st.kaputt) throw new Error('core away'); return { status: 3, grund: '' }; }, quelle: () => st.quelle, kiGestoppt: () => false,
    verteile: () => {}, log: (z) => logs.push(z), baukasten: { geladen: () => ({ ...st.geladen }) }, projekt: () => st.projekt };
  const lern = lernenBereich(ctx, { ordner, geraeteKonfig: konfigPfad, zeit: { setzen: () => ({}), loeschen: () => {} } });
  lern.ereignis('/zustand/ein', { verbunden: 0x200 });
  const datei = path.join(ordner, FOKUS_DATEI), ringDatei = path.join(ordner, RING_DATEI);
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
    return { cb, arm, url, fokus: (b) => ruf(url, 'POST', '/controller/fokus', b), get: () => ruf(url, 'GET', '/controller/fokus'),
      schritt: (richtung) => ruf(url, 'POST', '/controller/fokus/schritt', { richtung }), ring: async () => (await ruf(url, 'GET', '/controller/fokus/ring')).j.ring };
  };
  const dateiRing = () => JSON.parse(fs.readFileSync(ringDatei, 'utf8'));
  return { d, ordner, datei, ringDatei, st, logs, starte, dateiRing };
}
const ids = (ring) => ring.map((x) => x.eingabe.kanal ?? x.eingabe.spur_id);
const vorn = async (a) => { const f = (await a.get()).j.fokus; return f.kanal ?? f.spur_id; };

test('route: touched synths form the ring in order; a step moves to the next or the previous one, wraps, and keeps the order', async (t) => {
  const x = await aufbau(t);
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  const a = await x.starte();
  for (const e of [{ kanal: 'erz/5' }, { spur_id: 's1' }, { kanal: 'erz/6' }]) assert.equal((await a.fokus(e)).code, 200);
  assert.deepEqual(ids(await a.ring()), ['erz/5', 's1', 'erz/6']);
  let r = await a.schritt(1);   // the newest is in front: +1 wraps to the oldest
  assert.equal(r.code, 200);
  assert.equal(r.j.ok, true); assert.equal(r.j.gewechselt, true);
  assert.deepEqual([r.j.name, r.j.graph, r.j.nr, r.j.von], ['erz/5', 'synth-poly', 1, 3]);
  assert.equal(r.j.fokus.kanal, 'erz/5');
  assert.equal(await vorn(a), 'erz/5');
  r = await a.schritt(1);
  assert.deepEqual([r.j.name, r.j.graph, r.j.nr], ['Track 1', 'synth-poly', 2], 'a track is named by the project');
  assert.equal(await vorn(a), 's1');
  assert.deepEqual(a.arm.spur(), 's1', 'the keys follow the stepped focus: the focus arm is on the track');
  r = await a.schritt(-1);
  assert.equal(await vorn(a), 'erz/5');
  r = await a.schritt(-1);   // before the first: wraps to the last
  assert.deepEqual([r.j.name, r.j.nr], ['erz/6', 3]);
  assert.deepEqual(ids(await a.ring()), ['erz/5', 's1', 'erz/6'], 'stepping does not reorder the ring');
});

test('route: a new touch of a synth moves it to the end (no duplicate); a stage, the master and a send are never in the ring', async (t) => {
  const x = await aufbau(t);
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  const a = await x.starte();
  await a.fokus({ kanal: 'erz/5' }); await a.fokus({ kanal: 'erz/6' });
  await a.fokus({ ziel: 'master' }); await a.fokus({ kanal: 'master' }); await a.fokus({ kanal: 'fx/3' }); await a.fokus({ ziel: 'ins:i7' });
  assert.deepEqual(ids(await a.ring()), ['erz/5', 'erz/6']);
  await a.fokus({ kanal: 'erz/5' });
  assert.deepEqual(ids(await a.ring()), ['erz/6', 'erz/5']);
  await a.fokus({ kanal: 'erz/5' });
  assert.deepEqual(ids(await a.ring()), ['erz/6', 'erz/5'], 'the same synth again changes nothing');
  assert.equal((await a.fokus({ kanal: 'nope' })).code, 400);
  assert.equal((await a.fokus({})).code, 200, 'no synth in front');
  assert.deepEqual(ids(await a.ring()), ['erz/6', 'erz/5'], 'no synth in front does not empty the ring');
});

test('route: from the master or from no focus a step goes to the oldest (+1) or the newest (-1) synth', async (t) => {
  const x = await aufbau(t);
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  const a = await x.starte();
  await a.fokus({ kanal: 'erz/5' }); await a.fokus({ kanal: 'erz/6' }); await a.fokus({ ziel: 'master' });
  let r = await a.schritt(-1);
  assert.equal(r.j.name, 'erz/6');
  await a.fokus({ ziel: 'master' });
  r = await a.schritt(1);
  assert.equal(r.j.name, 'erz/5');
  await a.fokus({});
  assert.equal((await a.get()).j.fokus, null);
  r = await a.schritt(1);
  assert.equal(r.j.name, 'erz/5', 'a step is a way to a synth without a click');
  assert.equal(await vorn(a), 'erz/5');
});

test('route: a ring of one stays on it and says so; an empty ring is a 409 and nothing changes', async (t) => {
  const x = await aufbau(t);
  const a = await x.starte();
  let r = await a.schritt(1);
  assert.equal(r.code, 409); assert.equal(r.j.fehler, 'kein_synth_im_ring');
  await a.fokus({ kanal: 'erz/5' });
  r = await a.schritt(1);
  assert.equal(r.code, 200); assert.equal(r.j.gewechselt, false); assert.deepEqual([r.j.name, r.j.nr, r.j.von], ['erz/5', 1, 1]);
  assert.equal(await vorn(a), 'erz/5');
});

test('route: the guards: only the human, a direction of 1 or -1, JSON from the own origin', async (t) => {
  const x = await aufbau(t);
  const a = await x.starte();
  await a.fokus({ kanal: 'erz/5' }); await a.fokus({ kanal: 'erz/6' });
  for (const falsch of [0, 2, '1', null, undefined, 1.5]) assert.equal((await a.schritt(falsch)).code, 400, String(falsch));
  x.st.quelle = 'cypher';
  const r = await a.schritt(1);
  assert.equal(r.code, 403); assert.equal(r.j.fehler, 'nur_andreas');
  x.st.quelle = 'andreas';
  assert.equal(await vorn(a), 'erz/6', 'nothing moved');
});

test('restart: the ring comes back from its file in the same order; the step works at once, also without a focus message', async (t) => {
  const x = await aufbau(t);
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  const a = await x.starte();
  await a.fokus({ kanal: 'erz/5' }); await a.fokus({ spur_id: 's1' }); await a.fokus({ kanal: 'erz/6' });
  assert.deepEqual(x.dateiRing(), { version: 1, ring: [K('erz/5'), S('s1'), K('erz/6')] });
  const b = await x.starte(); await b.cb.anstoss();
  assert.deepEqual(ids(await b.ring()), ['erz/5', 's1', 'erz/6']);
  assert.equal(await vorn(b), 'erz/6', 'the focus itself came back too');
  const r = await b.schritt(-1);
  assert.equal(r.j.name, 'Track 1');
  // the focus file is gone (an empty POST), the ring file stays: the step still has somewhere to go
  await b.fokus({});
  assert.equal(fs.existsSync(x.datei), false);
  const c = await x.starte(); await c.cb.anstoss();
  assert.equal((await c.get()).j.fokus, null);
  assert.equal((await c.schritt(-1)).j.name, 'erz/6');
});

test('restart: a focus from an older file that is no ring entry yet is put in the ring', async (t) => {
  const x = await aufbau(t);
  fs.mkdirSync(x.ordner, { recursive: true });
  fs.writeFileSync(x.datei, JSON.stringify({ version: 1, eingabe: { kanal: 'erz/5' }, seite: null, projekt: null }));
  const a = await x.starte(); await a.cb.anstoss();
  assert.deepEqual(ids(await a.ring()), ['erz/5']);
  assert.deepEqual(x.dateiRing().ring, [K('erz/5')]);
});

test('project: a track of another project is skipped in the steps (and marked in the listing), a channel is not; it counts again in its project', async (t) => {
  const x = await aufbau(t);
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  const a = await x.starte();
  await a.fokus({ spur_id: 's1' }); await a.fokus({ kanal: 'erz/5' }); await a.fokus({ spur_id: 's2' });
  x.st.slug = 'set-b'; x.st.projekt = { ...projektA(), spuren: [bk('s2', 1)] };   // another project: s1 does not exist there, s2 is another track
  const ring = await a.ring();
  assert.deepEqual(ring.map((e) => e.gueltig), [false, true, false]);
  let r = await a.schritt(1);
  assert.equal(r.j.name, 'erz/5');
  assert.equal(r.j.von, 1, 'only what is valid now counts');
  r = await a.schritt(1);
  assert.equal(r.j.gewechselt, false);
  await a.fokus({ spur_id: 's2' });   // a track of set-b: its own ring entry
  assert.deepEqual(ids(await a.ring()), ['s1', 'erz/5', 's2', 's2']);
  r = await a.schritt(-1);
  assert.equal(r.j.name, 'erz/5');
  x.st.slug = 'set-a'; x.st.projekt = projektA();
  r = await a.schritt(1);   // back in set-a: erz/5 -> the next valid is the track s2 of set-a
  assert.equal(r.j.name, 'Track 2');
  assert.equal(r.j.von, 3);
});

test('project: a track that is no instrument track any more is skipped', async (t) => {
  const x = await aufbau(t);
  x.st.projekt = projektA(); x.st.slug = 'set-a';
  const a = await x.starte();
  await a.fokus({ spur_id: 's1' }); await a.fokus({ kanal: 'erz/5' });
  x.st.projekt = { ...projektA(), spuren: [projektA().spuren[1]] };   // s1 deleted
  const r = await a.schritt(1);
  assert.equal(r.j.gewechselt, false);
  assert.equal(r.j.von, 1);
});

test('no focus file option: the ring lives in memory only, as the focus does', async (t) => {
  const x = await aufbau(t);
  const a = await x.starte({ fokusDatei: undefined });
  await a.fokus({ kanal: 'erz/5' }); await a.fokus({ kanal: 'erz/6' });
  assert.equal(fs.existsSync(x.ringDatei), false);
  assert.equal((await a.schritt(1)).j.name, 'erz/5');
  const b = await x.starte({ fokusDatei: undefined });
  assert.equal((await b.schritt(1)).code, 409);
});

test('a damaged ring file starts empty, is logged, and the next touch replaces it', async (t) => {
  const x = await aufbau(t);
  fs.mkdirSync(x.ordner, { recursive: true });
  fs.writeFileSync(x.ringDatei, '{kaputt');
  const a = await x.starte();
  assert.deepEqual(await a.ring(), []);
  assert.ok(x.logs.some((z) => z.typ === 'controller_folgen_fehler' && /ring file ignored/.test(z.fehler)));
  await a.fokus({ kanal: 'erz/5' });
  assert.deepEqual(x.dateiRing().ring, [K('erz/5')]);
});

test('register: the ring file is not listed as a device', async (t) => {
  const x = await aufbau(t);
  schreibRing(x.ringDatei, [K('erz/5')]);
  const router = new Router();
  router.melde(registerBereich({ log: () => {}, verteile: () => {}, quelle: () => 'andreas', sende: () => 1, warteQuittung: async () => null, kiGestoppt: () => false },
    { ordner: x.ordner, aktiv: () => null, midiPort: () => null, host: () => ({}) }));
  const r = router.finde('GET', '/register');
  let body = null;
  await r.handler({}, { writeHead() {}, end(s) { body = JSON.parse(s); }, setHeader() {} }, new URL('http://x/register'));
  assert.deepEqual(body.geraete, []);
});

// ---- what the review of S7 found ----
test('a channel that has no graph, or is no instrument stream, does not enter the ring and is not stepped to', async (t) => {
  const x = await aufbau(t);
  const a = await x.starte();
  await a.fokus({ kanal: 'erz/5' });
  await a.fokus({ kanal: 'erz/7' });    // an instrument stream with no graph loaded
  await a.fokus({ kanal: 'erz/1' });    // the kit stream: a graph name is there, but it takes no instrument graph
  await a.fokus({ kanal: 'erz/4' });    // the production stream
  await a.fokus({ kanal: 'pad/2' });    // a strip with no graph
  assert.deepEqual(ids(await a.ring()), ['erz/5']);
  await a.fokus({ kanal: 'erz/6' });
  x.st.geladen = { 'erz/5': 'synth-poly' };   // the graph of erz/6 is gone: a dead entry is skipped, not stepped to
  const ring = await a.ring();
  assert.deepEqual(ring.map((e) => [e.eingabe.kanal, e.gueltig]), [['erz/5', true], ['erz/6', false]]);
  await a.fokus({ ziel: 'master' });
  const r = await a.schritt(-1);
  assert.equal(r.j.name, 'erz/5'); assert.equal(r.j.von, 1);
});

test('a track without a graph (or not on the Baukasten) does not enter the ring', async (t) => {
  const x = await aufbau(t);
  x.st.projekt = { ...projektA(), spuren: [bk('s1', 1), { ...bk('s2', 2), geraet: { art: 'intern', name: 'bk', parameter: {} } }, { ...bk('s3', 3), geraet: { art: 'extern', name: 'x' } }] };
  x.st.slug = 'set-a';
  const a = await x.starte();
  await a.fokus({ spur_id: 's1' }); await a.fokus({ spur_id: 's2' }); await a.fokus({ spur_id: 's3' });
  assert.deepEqual(ids(await a.ring()), ['s1']);
});

test('step: the focus message tells the page that a step moved it (fokus.schritt); a click clears it', async (t) => {
  const x = await aufbau(t);
  const a = await x.starte();
  await a.fokus({ kanal: 'erz/5' }); await a.fokus({ kanal: 'erz/6' });
  assert.equal((await a.get()).j.fokus.schritt, undefined);
  const r = await a.schritt(1);
  assert.equal(r.j.fokus.schritt, true, 'the answer of the step says it');
  assert.equal((await a.get()).j.fokus.schritt, true);
  await a.fokus({ kanal: 'erz/5' });   // a page told it
  assert.equal((await a.get()).j.fokus.schritt, undefined);
});

test('step: a pass that failed is not answered as a switch (502), the synth is still the focus', async (t) => {
  const x = await aufbau(t);
  const a = await x.starte();
  await a.fokus({ kanal: 'erz/5' }); await a.fokus({ kanal: 'erz/6' });
  x.st.kaputt = true;
  const r = await a.schritt(1);
  x.st.kaputt = false;
  assert.equal(r.code, 502); assert.equal(r.j.fehler, 'durchlauf_fehlgeschlagen'); assert.equal(r.j.angewandt, false);
  assert.ok(x.logs.some((z) => z.typ === 'controller_folgen_fehler' && /core away/.test(z.fehler)));
  assert.equal(await vorn(a), 'erz/5');
  assert.equal((await a.schritt(1)).code, 200, 'the next one goes through');
});

test('steps and focus messages run in one chain: a click that comes between two slow steps does not slip in between their awaits', async (t) => {
  const x = await aufbau(t);
  const a = await x.starte();
  await a.fokus({ kanal: 'erz/5' }); await a.fokus({ kanal: 'erz/6' }); await a.fokus({ kanal: 'deck/1' });
  x.st.verzoegerung = 40;   // every pass takes a while: the requests overlap
  const spaeter = (ms, f) => new Promise((ok) => setTimeout(() => ok(f()), ms));
  const rs = await Promise.all([a.schritt(1), spaeter(8, () => a.schritt(1)), spaeter(16, () => a.fokus({ kanal: 'erz/5' })), spaeter(24, () => a.schritt(1))]);
  x.st.verzoegerung = 0;
  assert.deepEqual(rs.map((r) => r.code), [200, 200, 200, 200]);
  assert.deepEqual([rs[0].j.name, rs[1].j.name], ['erz/5', 'erz/6']);
  assert.equal(rs[2].j.fokus.kanal, 'erz/5');
  assert.equal(rs[3].j.name, 'erz/6', 'ring after the click: erz/6, deck/1, erz/5; one step on from erz/5 wraps to erz/6');
  assert.equal(await vorn(a), 'erz/6');
});

test('guard: the bridge of the device sends no source header and counts as the human; only the cypher header is turned away (the route is a focus change like POST /controller/fokus)', async (t) => {
  assert.equal(quelleAusKopf({ headers: {} }), 'andreas', 'the pult bridge (no x-djk-quelle) is the hand on the device');
  assert.equal(quelleAusKopf({ headers: { 'x-djk-quelle': 'cypher' } }), 'cypher');
  const x = await aufbau(t);
  const a = await x.starte();
  await a.fokus({ kanal: 'erz/5' }); await a.fokus({ kanal: 'erz/6' });
  x.st.quelle = quelleAusKopf({ headers: {} });
  assert.equal((await a.schritt(1)).code, 200);
  x.st.quelle = quelleAusKopf({ headers: { 'x-djk-quelle': 'cypher' } });
  assert.equal((await a.schritt(1)).code, 403);
});
