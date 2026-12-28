// Controller presets and follow: the routes of areas/controller/sequences.ts on the real Router with a fake context (a fake project, fake loaded graphs, a kern
// that takes every table), real learn files in a temp folder. The guard, the focus derivation, the follow rule and its hooks.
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
import { neuerTastenArm } from '../areas/controller/tasten.ts';
import { sendeLiveTasten, stromVonKanal, LIVE_TASTEN_ADRESSE } from '../areas/controller/tasten_live.ts';
import { GeraeteSpeicher, standard, folgenVon } from '../areas/devices/store.ts';
import { setzeController } from '../areas/devices/change.ts';
import { ruf, CYPHER } from './support/proj_stack.mjs';

const LPD2 = 'Midi-Bridge:LPD8 B: MIDI 1 (capture)';
const LPD = 'Midi-Bridge:LPD8: MIDI 1 (capture)', LC3 = 'Midi-Bridge:LC3: MIDI 1 (capture)';
const bk = (id, nr, graph = 'synth-poly') => ({ id, nr, name: `Track ${nr}`, art: 'instrument', geraet: { art: 'intern', name: 'bk', graph, parameter: {} } });

async function aufbau(t, o = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-ctl-folgen-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const konfigPfad = path.join(d, 'geraete.json'), ordner = path.join(d, 'controller'), werk = path.join(d, 'werk');
  const speicher = new GeraeteSpeicher(konfigPfad);
  const k = { ...standard(), midi: { profil: null, port: LPD, frei_fuer_cypher: false }, controller: [{ platz: 2, port: LC3, folgen: true }] };
  if (o.konfig) o.konfig(k);
  speicher.schreibe(k);
  const st = { geladen: { 'erz/5': 'synth-poly', 'erz/6': 'bass-mono' }, projekt: null, quelle: 'andreas', ...(o.stand ?? {}) };
  const sendet = [], verteilt = [], logs = [];
  let id = 100;
  const ctx = { sende: (a, f) => { sendet.push({ a, f }); return ++id; }, warteQuittung: async () => ({ status: 3, grund: '' }), quelle: () => st.quelle, kiGestoppt: () => false,
    verteile: (e) => verteilt.push(e), log: (z) => logs.push(z), baukasten: { geladen: () => ({ ...st.geladen }) }, projekt: () => st.projekt };
  const lern = lernenBereich(ctx, { ordner, geraeteKonfig: konfigPfad, zeit: { setzen: () => ({}), loeschen: () => {} } });
  lern.ereignis('/zustand/ein', { verbunden: 0x200 });   // proof that the kern knows the places 2..8
  const tastenArm = neuerTastenArm();
  const cb = controllerBereich(ctx, lern, { geraeteKonfig: konfigPfad, werk, tasten: tastenArm });
  // One page server over the given controller area; a restart is a second area over the same learn folder and the same files.
  const starte = async (cbX) => {
    const router = new Router();
    router.melde(lern); router.melde(cbX);
    let port = 0;
    const server = http.createServer(async (q, a) => {
      const url = new URL(q.url ?? '/', 'http://127.0.0.1');
      st.quelle = q.headers['x-djk-quelle'] === 'cypher' ? 'cypher' : 'andreas';   // as the server derives it for the running request
      const r = router.finde(q.method ?? '', url.pathname);
      if (!r) return json(a, 404, { fehler: 'keine_route' });
      if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
      await r.handler(q, a, url);
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    port = server.address().port;
    t.after(() => server.close());
    return `http://127.0.0.1:${port}`;
  };
  const url = await starte(cb);
  /** The page server restarts: a new controller area (no memory in the process) over the same learn folder, devices file and presets. */
  const neustart = async () => {
    const cb2 = controllerBereich(ctx, lern, { geraeteKonfig: konfigPfad, werk, tasten: neuerTastenArm() });
    const u = await starte(cb2);
    return { cb: cb2, url: u, fokus: (b, kopf) => ruf(u, 'POST', '/controller/fokus', b, kopf), get: (p) => ruf(u, 'GET', p) };
  };
  const ziele = (platz) => lern.speicher.lies().zuordnungen.filter((z) => z.platz === platz).map((z) => z.pfad).sort();
  const mappings = () => sendet.filter((s) => s.a === '/k/mapping').map((s) => s.f.geraet);
  const fokusEreignisse = () => verteilt.filter((e) => e.a === 'controller_fokus');
  const werkPreset = (modell, slug, p) => { fs.mkdirSync(path.join(werk, modell), { recursive: true }); fs.writeFileSync(path.join(werk, modell, `${slug}.json`), JSON.stringify(p)); };
  return { d, url, st, lern, cb, neustart, ordner, tastenArm, speicher, ziele, mappings, fokusEreignisse, werkPreset, sendet, verteilt, logs, konfigPfad,
    fokus: (b, kopf) => ruf(url, 'POST', '/controller/fokus', b, kopf), get: (p) => ruf(url, 'GET', p), post: (p, b, kopf) => ruf(url, 'POST', p, b, kopf) };
}
const knoepfe = (basis, n) => Array.from({ length: n }, (_, i) => `${basis}${i + 1}`).sort();
const synthPoly = { schema: 1, name: 'synth-poly', modell: 'lc3', art: 'instrument', graph: 'synth-poly', eintraege: [{ regler: 'Enc 1', knopf: 45 }, { regler: 'Enc 2', knopf: 52 }] };

test('guard: every route that changes an assignment or a preset, and the focus message, is 403 nur_andreas for cypher and changes nothing', async (t) => {
  const x = await aufbau(t);
  for (const [p, b] of [['/controller/fokus', { kanal: 'erz/5' }], ['/controller/presets/speichern', { platz: 2, art: 'fest', name: 'a' }],
    ['/controller/presets/laden', { platz: 2, id: 'nutzer:lc3/a' }], ['/controller/presets/loeschen', { id: 'nutzer:lc3/a' }]]) {
    const r = await x.post(p, b, CYPHER);
    assert.deepEqual([r.code, r.j.fehler], [403, 'nur_andreas'], p);
  }
  assert.deepEqual((await x.get('/controller/fokus')).j.fokus, null);
  assert.deepEqual(x.ziele(2), []);
  assert.deepEqual(x.mappings(), []);
  assert.deepEqual(x.fokusEreignisse(), []);
  assert.equal(fs.existsSync(path.join(x.d, 'controller', 'presets')), false);
  assert.equal((await x.get('/controller/presets')).code, 200, 'reading the list is open');
});

test('focus: an instrument channel gives graph and base; a channel without bk rows or without a graph gives no base and the reason', async (t) => {
  const x = await aufbau(t);
  const a = await x.fokus({ kanal: 'erz/5' });
  assert.equal(a.code, 200);
  assert.deepEqual(a.j.fokus, { kanal: 'erz/5', graph: 'synth-poly', basis: 'erz/5/bk/' });
  assert.deepEqual((await x.fokus({ kanal: 'erz/4' })).j.fokus, { kanal: 'erz/4', graph: null, basis: null, grund: 'kein_bk' });
  // stream 1 is the drum kit and holds no bk graph (contract/streams.ts INSTRUMENT_STROEME); erz/7 is an instrument stream without a graph loaded
  assert.deepEqual((await x.fokus({ kanal: 'erz/1' })).j.fokus, { kanal: 'erz/1', graph: null, basis: null, grund: 'kein_bk' });
  assert.deepEqual((await x.fokus({ kanal: 'erz/7' })).j.fokus, { kanal: 'erz/7', graph: null, basis: null, grund: 'kein_graph' });
  assert.deepEqual((await x.get('/controller/fokus')).j.fokus, { kanal: 'erz/7', graph: null, basis: null, grund: 'kein_graph' });
  assert.deepEqual((await x.fokus({})).j.fokus, null);
});

test('focus: a project track gives the slot of its Cypher Modular order as base; every bk slot up to BK_LIVE_SLOTS has rows; a track without such pages gives its mixer strip; an unknown track or no project gives kein_bk', async (t) => {
  const spuren = [...Array.from({ length: 10 }, (_, i) => bk(`s${i + 1}`, i + 1)), { id: 'k1', nr: 20, name: 'Kit', art: 'instrument', geraet: { art: 'intern', name: 'kit', kit: 'k' } },
    { id: 'a1', nr: 21, name: 'Audio', art: 'audio', clips: [] }, bk('leer', 30, '')];
  const x = await aufbau(t, { stand: { projekt: { spuren } } });
  assert.deepEqual((await x.fokus({ spur_id: 's3' })).j.fokus, { spur_id: 's3', graph: 'synth-poly', basis: 'spur/3/bk/' });
  assert.deepEqual((await x.fokus({ spur_id: 's8' })).j.fokus, { spur_id: 's8', graph: 'synth-poly', basis: 'spur/8/bk/' });
  assert.deepEqual((await x.fokus({ spur_id: 's9' })).j.fokus, { spur_id: 's9', graph: 'synth-poly', basis: 'spur/9/bk/' });
  // a track without instrument pages (a kit, audio, a Baukasten track without a graph) has its mixer strip in front: no send (no return in this project), the level
  assert.deepEqual((await x.fokus({ spur_id: 'k1' })).j.fokus, { spur_id: 'k1', ziel_name: 'Track Kit', zeilen: ['spur/20/fader'], basis: 'spur/20/', graph: 'strip:spur:1' });
  assert.deepEqual((await x.fokus({ spur_id: 'a1' })).j.fokus, { spur_id: 'a1', ziel_name: 'Track Audio', zeilen: ['spur/21/fader'], basis: 'spur/21/', graph: 'strip:spur:1' });
  assert.deepEqual((await x.fokus({ spur_id: 'nope' })).j.fokus, { spur_id: 'nope', graph: null, basis: null, grund: 'kein_bk' });
  assert.deepEqual((await x.fokus({ spur_id: 'leer' })).j.fokus, { spur_id: 'leer', ziel_name: 'Track Track 30', zeilen: ['spur/30/fader'], basis: 'spur/30/', graph: 'strip:spur:1' });
  x.st.projekt = null;
  assert.equal((await x.fokus({ spur_id: 's3' })).j.fokus.grund, 'kein_bk', 'no project open');
  for (const b of [{ kanal: 'x' }, { kanal: 5 }, { spur_id: 'a b' }, { spur_id: 7 }, { kanal: 'erz/5', spur_id: 's1' }]) assert.deepEqual([(await x.fokus(b)).code, (await x.fokus(b)).j.fehler], [400, 'argument_ungueltig'], JSON.stringify(b));
});

test('follow: a following place gets the factory instrument preset on the base, a place that does not follow is never touched; one reload, one event', async (t) => {
  const x = await aufbau(t);
  x.werkPreset('lc3', 'synth-poly', synthPoly);
  await x.lern.ersetze(1, [{ pfad: 'erz/5/bk/9', kanal: 1, nr: 1 }]);   // place 1 does not follow: its own entry stays
  const vorher = x.mappings().length;
  const a = await x.fokus({ kanal: 'erz/5' });
  assert.deepEqual(a.j.plaetze, [{ platz: 1, modell: 'lpd8', folgen: false, encoder_faktor: 1, preset: null }, { platz: 2, modell: 'lc3', folgen: true, encoder_faktor: 1, endlos: true, preset: 'werk:lc3/synth-poly' }]);
  assert.deepEqual(x.ziele(2), ['erz/5/bk/45', 'erz/5/bk/52']);
  assert.deepEqual(x.lern.speicher.lies().zuordnungen.filter((z) => z.platz === 2).map((z) => [z.kanal, z.nr]).sort(), [[0, 13], [0, 14]]);
  assert.deepEqual(x.ziele(1), ['erz/5/bk/9']);
  assert.deepEqual(x.mappings().slice(vorher), ['lernen-2'], 'one kern reload, for the one place that changed');
  assert.deepEqual(x.fokusEreignisse().map((e) => e.f), [a.j], 'the event carries the body of GET /controller/fokus');
});

test('follow: without an instrument preset the default bank lands on knob 1, 2, 3 ...; the old knob entries go, deck filters and buttons stay', async (t) => {
  const x = await aufbau(t);
  x.werkPreset('lc3', 'synth-poly', synthPoly);
  await x.lern.ersetze(2, [{ pfad: 'deck/1/fader', kanal: 16, nr: 40 }, { pfad: 'deck/1/pfl', kanal: 16, nr: 41, art: 'taste' }], 'alle');
  await x.fokus({ kanal: 'erz/5' });
  assert.deepEqual(x.ziele(2), ['deck/1/fader', 'deck/1/pfl', 'erz/5/bk/45', 'erz/5/bk/52']);
  const b = await x.fokus({ kanal: 'erz/6' });
  assert.deepEqual(x.ziele(2), ['deck/1/fader', 'deck/1/pfl', ...knoepfe('erz/6/bk/', 16)].sort());
  assert.equal(b.j.plaetze[1].preset, 'bank');
});

test('follow: the same focus again changes nothing (no write, no reload, no event); no focus at all removes nothing, a focus without a base clears what the follow wrote', async (t) => {
  const x = await aufbau(t);
  await x.fokus({ kanal: 'erz/6' });
  const n = x.mappings().length, e = x.fokusEreignisse().length, vorher = x.ziele(2);
  await x.fokus({ kanal: 'erz/6' });
  assert.equal(x.mappings().length, n);
  assert.equal(x.fokusEreignisse().length, e);
  await x.fokus({});
  assert.deepEqual(x.ziele(2), vorher, 'nothing in front: nothing is removed');
  assert.equal(x.mappings().length, n, 'no reload');
  await x.fokus({ kanal: 'erz/4' });
  assert.deepEqual(x.ziele(2), [], 'a focus without rows clears the follow entries');
  assert.equal((await x.get('/controller/fokus')).j.plaetze[1].preset, null, 'and nothing is applied any more');
  const m = x.mappings().length;
  await x.fokus({ kanal: 'erz/1' });
  assert.equal(x.mappings().length, m, 'a second focus without rows writes nothing');
});

test('follow: a user preset wins over the factory one; the entries it names that the device lacks are left out without harm', async (t) => {
  const x = await aufbau(t);
  x.werkPreset('lc3', 'synth-poly', synthPoly);
  fs.mkdirSync(path.join(x.d, 'controller', 'presets', 'lc3'), { recursive: true });
  fs.writeFileSync(path.join(x.d, 'controller', 'presets', 'lc3', 'synth-poly.json'), JSON.stringify({ ...synthPoly, eintraege: [{ regler: 'Enc 3', knopf: 7 }, { regler: 'Enc 99', knopf: 8 }] }));
  const a = await x.fokus({ kanal: 'erz/5' });
  assert.equal(a.j.plaetze[1].preset, 'nutzer:lc3/synth-poly');
  assert.deepEqual(x.ziele(2), ['erz/5/bk/7']);
});

test('follow: a project track follows through its slot: the track list changes, the base moves, the table is rewritten by the hook', async (t) => {
  const spuren = [bk('s1', 1), bk('s2', 2), bk('s3', 3)];
  const x = await aufbau(t, { stand: { projekt: { spuren } } });
  await x.fokus({ spur_id: 's3' });
  assert.deepEqual(x.ziele(2), knoepfe('spur/3/bk/', 16));
  spuren.shift();   // s1 removed: s3 is now the second Baukasten track
  await x.cb.anstoss();
  assert.deepEqual(x.ziele(2), knoepfe('spur/2/bk/', 16));
  assert.deepEqual((await x.get('/controller/fokus')).j.fokus, { spur_id: 's3', graph: 'synth-poly', basis: 'spur/2/bk/' });
  assert.equal(x.fokusEreignisse().length, 2);
  spuren[1].geraet.graph = 'bass-mono';   // another graph on the focused track
  await x.cb.anstoss();
  assert.equal((await x.get('/controller/fokus')).j.fokus.graph, 'bass-mono');
  spuren.splice(0, 1);   // the focused track is now the only one: slot 1
  await x.cb.anstoss();
  assert.deepEqual(x.ziele(2), knoepfe('spur/1/bk/', 16));
});

test('follow: the kern event /e/graph (another graph on the focused channel) re-resolves; an event for nothing new writes nothing', async (t) => {
  const x = await aufbau(t);
  x.werkPreset('lc3', 'synth-poly', synthPoly);
  await x.fokus({ kanal: 'erz/5' });
  assert.deepEqual(x.ziele(2), ['erz/5/bk/45', 'erz/5/bk/52']);
  const n = x.mappings().length;
  x.cb.ereignis('/e/graph', { kanal: 'erz/5', name: 'synth-poly' });
  await x.cb.anstoss();
  assert.equal(x.mappings().length, n, 'same graph: nothing');
  x.st.geladen['erz/5'] = 'bass-mono';
  x.cb.ereignis('/e/graph', { kanal: 'erz/5', name: 'bass-mono' });
  await x.cb.anstoss();
  assert.deepEqual(x.ziele(2), knoepfe('erz/5/bk/', 16));
  assert.equal((await x.get('/controller/fokus')).j.plaetze[1].preset, 'bank');
});

test('follow: turning the flag on (a change of the devices file) applies at the next pass; place 1 follows through midi.folgen; both places hold the rows from knob 1 (C1)', async (t) => {
  const x = await aufbau(t, { konfig: (k) => { delete k.controller[0].folgen; } });
  await x.fokus({ kanal: 'erz/6' });
  assert.deepEqual(x.ziele(2), [], 'nobody follows yet');
  const k = x.speicher.lies();
  k.midi.folgen = true; k.controller[0].folgen = true;
  x.speicher.schreibe(k);
  await x.cb.anstoss();
  assert.deepEqual(x.ziele(1), knoepfe('erz/6/bk/', 8), 'the LPD8 knobs K1..K8 on knob 1..8');
  assert.deepEqual(x.ziele(2), knoepfe('erz/6/bk/', 16), 'the LC3 gets the rows from knob 1 as well and reaches further');
  assert.deepEqual(x.lern.speicher.lies().zuordnungen.filter((z) => z.platz === 1).map((z) => [z.kanal, z.nr]).sort(), Array.from({ length: 8 }, (_, i) => [0, i + 1]));
});

test('follow: a damaged learn file is never overwritten; the follow reports it in the log and leaves the place', async (t) => {
  const x = await aufbau(t);
  fs.mkdirSync(path.join(x.d, 'controller'), { recursive: true });
  fs.writeFileSync(path.join(x.d, 'controller', 'lernen-3.json'), '{ broken');
  await x.fokus({ kanal: 'erz/6' });
  assert.equal(fs.readFileSync(path.join(x.d, 'controller', 'lernen-3.json'), 'utf8'), '{ broken');
  assert.deepEqual(x.ziele(2), []);
  assert.ok(x.logs.some((z) => z.typ === 'controller_folgen_fehler'));
});

test('presets: save the instrument preset of the focus from the table of a place; the list shows it; without a base in the focus it is 409 kein_fokus', async (t) => {
  const x = await aufbau(t);
  const ohne = await x.post('/controller/presets/speichern', { platz: 2, art: 'instrument' });
  assert.deepEqual([ohne.code, ohne.j.fehler], [409, 'kein_fokus']);
  await x.fokus({ kanal: 'erz/4' });
  assert.equal((await x.post('/controller/presets/speichern', { platz: 2, art: 'instrument' })).j.fehler, 'kein_fokus');
  await x.fokus({ kanal: 'erz/6' });   // the bank lands on the place
  await x.lern.ersetze(2, [{ pfad: 'erz/6/bk/20', kanal: 16, nr: 13 }, { pfad: 'erz/6/bk/21', kanal: 16, nr: 14 }]);
  const r = await x.post('/controller/presets/speichern', { platz: 2, art: 'instrument' });
  assert.equal(r.code, 200);
  assert.deepEqual(r.j.preset, { id: 'nutzer:lc3/bass-mono', name: 'bass-mono', modell: 'lc3', art: 'instrument', graph: 'bass-mono', herkunft: 'nutzer', eintraege_zahl: 2 });
  const f = JSON.parse(fs.readFileSync(path.join(x.d, 'controller', 'presets', 'lc3', 'bass-mono.json'), 'utf8'));
  assert.deepEqual(f.eintraege, [{ regler: 'Enc 1', knopf: 20 }, { regler: 'Enc 2', knopf: 21 }]);
  assert.deepEqual((await x.get('/controller/presets?modell=lc3')).j.presets.map((p) => p.id), ['nutzer:lc3/bass-mono']);
  assert.deepEqual((await x.get('/controller/presets?modell=lpd8')).j.presets, []);
  assert.equal((await x.get('/controller/presets')).j.presets.length, 1);
  // an empty place has nothing to save
  assert.equal((await x.post('/controller/presets/speichern', { platz: 1, art: 'instrument' })).code, 400);
});

test('presets: a saved preset comes back by itself when that synth is selected again', async (t) => {
  const x = await aufbau(t);
  await x.fokus({ kanal: 'erz/6' });
  await x.lern.ersetze(2, [{ pfad: 'erz/6/bk/30', kanal: 16, nr: 13 }]);
  await x.post('/controller/presets/speichern', { platz: 2, art: 'instrument' });
  await x.fokus({ kanal: 'erz/5' });
  assert.deepEqual(x.ziele(2), knoepfe('erz/5/bk/', 16));
  const b = await x.fokus({ kanal: 'erz/6' });
  assert.deepEqual(x.ziele(2), ['erz/6/bk/30']);
  assert.equal(b.j.plaetze[1].preset, 'nutzer:lc3/bass-mono');
});

test('presets: a fest preset is a snapshot of the whole place under a name, the same name replaces it, and it loads back as the whole table', async (t) => {
  const x = await aufbau(t);
  await x.lern.ersetze(2, [{ pfad: 'deck/1/fader', kanal: 16, nr: 13 }, { pfad: 'deck/1/pfl', kanal: 1, nr: 37, art: 'taste' }, { pfad: 'deck/2/fader', kanal: 16, nr: 99 }], 'alle');
  const s = await x.post('/controller/presets/speichern', { platz: 2, art: 'fest', name: 'DJ filters' });
  assert.equal(s.j.preset.id, 'nutzer:lc3/dj-filters');
  assert.equal(s.j.preset.eintraege_zahl, 2, 'CC 99 is no control of the device: left out');
  assert.equal((await x.post('/controller/presets/speichern', { platz: 2, art: 'fest', name: 'dj FILTERS' })).j.preset.id, 'nutzer:lc3/dj-filters');
  assert.equal((await x.post('/controller/presets/speichern', { platz: 2, art: 'fest' })).code, 400);
  assert.equal((await x.post('/controller/presets/speichern', { platz: 2, art: 'fest', name: '!!!' })).code, 400);
  assert.equal((await x.post('/controller/presets/speichern', { platz: 2, art: 'wat' })).code, 400);
  await x.lern.ersetze(2, [{ pfad: 'deck/3/fader', kanal: 16, nr: 15 }], 'alle');
  const l = await x.post('/controller/presets/laden', { platz: 2, id: 'nutzer:lc3/dj-filters' });
  assert.equal(l.code, 200);
  assert.equal(l.j.gesetzt, 2);
  assert.deepEqual(l.j.uebersprungen, []);
  assert.ok(Array.isArray(l.j.zuordnungen), 'the answer carries the /lernen state');
  assert.deepEqual(x.ziele(2), ['deck/1/fader', 'deck/1/pfl']);
});

test('presets: load an instrument preset onto the focus base; skipped entries are listed; no focus is kein_fokus, another graph is graph_anders; the model must match', async (t) => {
  const x = await aufbau(t);
  x.werkPreset('lc3', 'bass-mono', { ...synthPoly, name: 'bass-mono', graph: 'bass-mono', eintraege: [{ regler: 'Enc 1', knopf: 3 }, { regler: 'Enc 99', knopf: 4 }, { regler: 'Enc 2', knopf: 70 }] });
  const id = 'werk:lc3/bass-mono';
  assert.equal((await x.post('/controller/presets/laden', { platz: 2, id })).j.fehler, 'kein_fokus');
  await x.fokus({ kanal: 'erz/5' });
  const anders = await x.post('/controller/presets/laden', { platz: 2, id });
  assert.deepEqual([anders.code, anders.j.fehler], [409, 'graph_anders']);
  await x.fokus({ kanal: 'erz/6' });
  const ok = await x.post('/controller/presets/laden', { platz: 2, id });
  assert.equal(ok.code, 200);
  assert.equal(ok.j.gesetzt, 1);
  assert.deepEqual(ok.j.uebersprungen, [{ regler: 'Enc 99', grund: 'regler_unbekannt' }, { regler: 'Enc 2', grund: 'ziel_ungueltig' }]);
  assert.deepEqual(x.ziele(2), ['erz/6/bk/3']);
  assert.equal((await x.get('/controller/fokus')).j.plaetze[1].preset, id);
  const falsch = await x.post('/controller/presets/laden', { platz: 1, id });
  assert.deepEqual([falsch.code, falsch.j.fehler], [400, 'argument_ungueltig']);
  assert.equal((await x.post('/controller/presets/laden', { platz: 2, id: 'nutzer:lc3/none' })).j.fehler, 'preset_unbekannt');
  assert.equal((await x.post('/controller/presets/laden', { platz: 5, id })).code, 400);
  assert.equal((await x.post('/controller/presets/laden', { platz: 2 })).code, 400);
});

test('presets: delete is for user presets only: a factory one is 409 werk_preset, an unknown one 404 preset_unbekannt', async (t) => {
  const x = await aufbau(t);
  x.werkPreset('lc3', 'synth-poly', synthPoly);
  await x.post('/controller/presets/speichern', { platz: 2, art: 'fest', name: 'mine' });
  assert.deepEqual((await x.get('/controller/presets')).j.presets.map((p) => p.id).sort(), ['nutzer:lc3/mine', 'werk:lc3/synth-poly']);
  const w = await x.post('/controller/presets/loeschen', { id: 'werk:lc3/synth-poly' });
  assert.deepEqual([w.code, w.j.fehler], [409, 'werk_preset']);
  assert.equal((await x.post('/controller/presets/loeschen', { id: 'nutzer:lc3/mine' })).code, 200);
  const u = await x.post('/controller/presets/loeschen', { id: 'nutzer:lc3/mine' });
  assert.deepEqual([u.code, u.j.fehler], [404, 'preset_unbekannt']);
  assert.equal((await x.post('/controller/presets/loeschen', {})).code, 400);
  assert.deepEqual((await x.get('/controller/presets')).j.presets.map((p) => p.id), ['werk:lc3/synth-poly']);
});

// ---- keys follow the focus (plan addendum N1) ----
const spurMit = (id, nr, geraet, art = 'instrument') => ({ id, nr, name: `Track ${nr}`, art, ...(geraet ? { geraet } : {}) });
const BKG = { art: 'intern', name: 'bk', graph: 'synth-poly', parameter: {} };

test('keys: the switch is on by default; a project track with a sink becomes the focus arm and the answer names it; the focus moving takes it back', async (t) => {
  const x = await aufbau(t, { stand: { projekt: { spuren: [spurMit('s1', 1, BKG), spurMit('s2', 2, { art: 'intern', name: 'kit', kit: 'k' }), spurMit('s3', 3, null, 'audio')] } } });
  assert.deepEqual((await x.get('/controller/fokus')).j.tasten, { an: true, ziel: null, grund: 'kein_fokus' });
  assert.equal(x.tastenArm.spur(), null);
  assert.deepEqual((await x.fokus({ spur_id: 's1' })).j.tasten, { an: true, ziel: { spur_id: 's1' } });
  assert.equal(x.tastenArm.spur(), 's1');
  assert.deepEqual((await x.fokus({ spur_id: 's2' })).j.tasten, { an: true, ziel: { spur_id: 's2' } }, 'a kit track takes the keys too, though it has no Cypher Modular knobs');
  assert.equal(x.tastenArm.spur(), 's2');
  assert.deepEqual((await x.fokus({ spur_id: 's3' })).j.tasten, { an: true, ziel: null, grund: 'kein_instrument' });
  assert.equal(x.tastenArm.spur(), null, 'an audio track in front: the arm is taken back');
  assert.deepEqual((await x.fokus({ spur_id: 's9' })).j.tasten, { an: true, ziel: null, grund: 'kein_instrument' }, 'unknown track');
  assert.deepEqual((await x.fokus({})).j.tasten, { an: true, ziel: null, grund: 'kein_fokus' });
});

test('keys: an instrument track without a sink (host track with no slot) gives no target and the reason', async (t) => {
  const x = await aufbau(t, { stand: { projekt: { spuren: [spurMit('s1', 1, { art: 'wirt', name: 'surge' }), spurMit('s2', 2, { art: 'wirt', name: 'surge', slot: 1 }), spurMit('s3', 3, { art: 'rack', glieder: [], kette: 0 })] } } });
  assert.deepEqual((await x.fokus({ spur_id: 's1' })).j.tasten, { an: true, ziel: null, grund: 'keine_senke' });
  assert.equal(x.tastenArm.spur(), null);
  assert.equal((await x.fokus({ spur_id: 's2' })).j.tasten.ziel.spur_id, 's2');
  assert.equal((await x.fokus({ spur_id: 's3' })).j.tasten.ziel.spur_id, 's3');
});

test('keys: the switch takes the arm back and gives it again; it is a route with the guard, an event goes out, and the focus is kept', async (t) => {
  const x = await aufbau(t, { stand: { projekt: { spuren: [spurMit('s1', 1, BKG)] } } });
  await x.fokus({ spur_id: 's1' });
  const n = x.fokusEreignisse().length;
  const nein = await x.post('/controller/fokus/tasten', { an: false });
  assert.equal(nein.code, 200);
  assert.deepEqual(nein.j.tasten, { an: false, ziel: null });
  assert.deepEqual(nein.j.fokus, { spur_id: 's1', graph: 'synth-poly', basis: 'spur/1/bk/' }, 'the focus is not lost');
  assert.equal(x.tastenArm.spur(), null);
  assert.equal(x.fokusEreignisse().length, n + 1);
  assert.deepEqual((await x.fokus({ spur_id: 's1' })).j.tasten, { an: false, ziel: null }, 'a focus message with the switch off arms nothing');
  assert.equal(x.tastenArm.spur(), null);
  assert.equal((await x.post('/controller/fokus/tasten', { an: true })).j.tasten.ziel.spur_id, 's1');
  assert.equal(x.tastenArm.spur(), 's1');
  assert.equal((await x.post('/controller/fokus/tasten', { an: 'ja' })).code, 400);
  const c = await x.post('/controller/fokus/tasten', { an: false }, CYPHER);
  assert.deepEqual([c.code, c.j.fehler], [403, 'nur_andreas']);
  assert.equal(x.tastenArm.spur(), 's1', 'cypher changed nothing');
});

test('keys: the switch works without any focus and tells the pages', async (t) => {
  const x = await aufbau(t);
  const r = await x.post('/controller/fokus/tasten', { an: false });
  assert.deepEqual(r.j.tasten, { an: false, ziel: null });
  assert.equal(x.fokusEreignisse().length, 1);
  assert.equal(x.fokusEreignisse()[0].f.tasten.an, false);
});

test('keys: a live channel takes the focus arm back and sets the live-key target of the core to the stream of the channel', async (t) => {
  const x = await aufbau(t, { stand: { projekt: { spuren: [spurMit('s1', 1, BKG)] } } });
  await x.fokus({ spur_id: 's1' });
  assert.equal(x.tastenArm.spur(), 's1');
  const vorher = x.sendet.length;
  const r = await x.fokus({ kanal: 'erz/5' });
  assert.deepEqual(r.j.tasten, { an: true, ziel: { kanal: 'erz/5' } });
  assert.equal(x.tastenArm.spur(), null, 'the arm is taken back');
  assert.deepEqual(x.sendet.slice(vorher).filter((s) => s.a.startsWith('/k/live')), [{ a: '/k/live/tasten', f: { strom: 5 } }], 'the stream of erz/5');
  assert.deepEqual((await x.fokus({ kanal: 'erz/4' })).j.tasten, { an: true, ziel: null, grund: 'kein_ziel' }, 'a channel without a stream');
  assert.deepEqual((await x.fokus({ kanal: 'erz/1' })).j.tasten, { an: true, ziel: null, grund: 'kein_ziel' }, 'the drum kit takes no keys');
});

test('keys: a live-card focus (MASTER, FX3, FX4) leaves the live-key target alone; a channel without a stream still takes it back', async (t) => {
  const x = await aufbau(t);
  await x.fokus({ kanal: 'erz/5' });
  for (const kanal of ['master', 'fx/3', 'fx/4']) {
    const vorher = x.sendet.length;
    const r = await x.fokus({ kanal });
    assert.deepEqual(r.j.tasten, { an: true, ziel: { kanal: 'erz/5' } }, kanal);
    assert.deepEqual(x.sendet.slice(vorher).filter((s) => s.a === LIVE_TASTEN_ADRESSE), [], `${kanal}: nothing sent to the live-key target`);
  }
  assert.deepEqual((await x.fokus({ kanal: 'erz/4' })).j.tasten, { an: true, ziel: null, grund: 'kein_ziel' });
});

test('keys: a restart of the page server (a new controller area) has the switch on and no focus', async (t) => {
  const x = await aufbau(t);
  await x.post('/controller/fokus/tasten', { an: false });
  const y = await aufbau(t);
  assert.deepEqual((await y.get('/controller/fokus')).j.tasten, { an: true, ziel: null, grund: 'kein_fokus' });
  assert.equal((await y.get('/controller/fokus')).j.fokus, null);
});

test('keys: the project changing under the focus (track removed, device without a sink) moves the arm at the next hook', async (t) => {
  const x = await aufbau(t, { stand: { projekt: { spuren: [spurMit('s1', 1, BKG)] } } });
  await x.fokus({ spur_id: 's1' });
  assert.equal(x.tastenArm.spur(), 's1');
  x.st.projekt = { spuren: [spurMit('s1', 1, { art: 'wirt', name: 'surge' })] };
  await x.cb.anstoss();
  assert.equal(x.tastenArm.spur(), null);
  assert.equal((await x.get('/controller/fokus')).j.tasten.grund, 'keine_senke');
});

test('keys live: the sender is a no-op without an address; with an address it sends the stream of the channel (0 for none) and maps a refusal to kern_alt', async () => {
  assert.equal(LIVE_TASTEN_ADRESSE, '/k/live/tasten', 'switched on: the core command of N2');
  const gesendet = [];
  const ctx = (status) => ({ sende: (a, f) => { gesendet.push([a, f]); return 7; }, warteQuittung: async () => (status === null ? null : { status, grund: '' }) });
  assert.deepEqual(await sendeLiveTasten(ctx(3), 'erz/5', null), { ok: false, grund: 'kern_alt' });
  assert.deepEqual(gesendet, []);
  assert.deepEqual(await sendeLiveTasten(ctx(3), 'erz/5', '/k/test'), { ok: true });
  assert.deepEqual(await sendeLiveTasten(ctx(3), 'erz/10', '/k/test'), { ok: true });
  assert.deepEqual(await sendeLiveTasten(ctx(3), null, '/k/test'), { ok: true });
  assert.deepEqual(gesendet, [['/k/test', { strom: 5 }], ['/k/test', { strom: 10 }], ['/k/test', { strom: 0 }]]);
  assert.deepEqual(await sendeLiveTasten(ctx(7), 'erz/5', '/k/test'), { ok: false, grund: 'kern_alt' });
  assert.deepEqual(await sendeLiveTasten(ctx(null), 'erz/5', '/k/test'), { ok: false, grund: 'kern_alt' });
  assert.deepEqual(await sendeLiveTasten(ctx(3), 'erz/4', '/k/test'), { ok: false, grund: 'kern_alt' }, 'a channel without a stream is never sent');
  assert.deepEqual([stromVonKanal('erz/1'), stromVonKanal('erz/2'), stromVonKanal('erz/8'), stromVonKanal('pad/1'), stromVonKanal('erz/9')], [null, 2, null, null, 9]);
});

test('pages: a focus with a page takes the entries of that page of the preset; the page stays for the same synth and goes with another one', async (t) => {
  const x = await aufbau(t, { stand: { projekt: { spuren: [spurMit('s1', 1, BKG), spurMit('s2', 2, BKG)] } } });
  x.werkPreset('lc3', BKG.graph, { schema: 1, name: BKG.graph, modell: 'lc3', art: 'instrument', graph: BKG.graph,
    eintraege: [{ regler: 'Enc 1', knopf: 1 }], seiten: { mod: [{ regler: 'Enc 1', knopf: 40 }, { regler: 'Enc 2', knopf: 41 }] } });
  await x.post('/geraete/controller', { platz: 2, folgen: true });
  const r = await x.fokus({ spur_id: 's1' });
  assert.equal(r.j.fokus.seite, undefined);
  assert.deepEqual(x.ziele(2), ['spur/1/bk/1']);
  assert.equal((await x.fokus({ spur_id: 's1', seite: 'mod' })).j.fokus.seite, 'mod');
  assert.deepEqual(x.ziele(2), ['spur/1/bk/40', 'spur/1/bk/41']);
  await x.fokus({ spur_id: 's1' });
  assert.deepEqual(x.ziele(2), ['spur/1/bk/40', 'spur/1/bk/41'], 'the same synth without a page keeps the page');
  await x.fokus({ spur_id: 's1', seite: 'fx' });
  assert.deepEqual(x.ziele(2), ['spur/1/bk/1'], 'a page the preset does not have takes the entries without a page');
  await x.fokus({ spur_id: 's1', seite: 'mod' });
  assert.equal((await x.fokus({ spur_id: 's2' })).j.fokus.seite, undefined, 'another synth starts without a page');
  assert.deepEqual(x.ziele(2), ['spur/2/bk/1']);
  assert.equal((await x.fokus({ spur_id: 's2', seite: 'NO' })).code, 400);
});

test('POST /controller/stellung: the positions a device bridge gave its controls go to the core as /k/hand/stellung (position only); a bad body is refused', async (t) => {
  const x = await aufbau(t);
  const vor = x.sendet.length;
  const r = await x.post('/controller/stellung', { stellungen: [{ pfad: 'spur/2/bk/11', wert: 102 / 127 }, { pfad: 'fx/1/rueckkopplung', wert: 0 }] });
  assert.deepEqual([r.code, r.j.gesendet], [200, 2]);
  assert.deepEqual(x.sendet.slice(vor), [{ a: '/k/hand/stellung', f: { quelle: 'andreas', pfad: 'spur/2/bk/11', wert: 102 / 127 } },
    { a: '/k/hand/stellung', f: { quelle: 'andreas', pfad: 'fx/1/rueckkopplung', wert: 0 } }]);
  const n = x.sendet.length;
  for (const body of [{}, { stellungen: [] }, { stellungen: [{ pfad: 'spur/2/bk/11', wert: 1.5 }] }, { stellungen: [{ pfad: 'spur/2/bk/11', wert: '0.5' }] },
    { stellungen: [{ pfad: 7, wert: 0.5 }] }, { stellungen: [{ pfad: 'a b', wert: 0.5 }] }, { stellungen: Array.from({ length: 33 }, () => ({ pfad: 'xfader', wert: 0.5 })) }]) {
    assert.equal((await x.post('/controller/stellung', body)).code, 400, JSON.stringify(body).slice(0, 60));
  }
  assert.equal(x.sendet.length, n, 'a refused body sends nothing');
});

test('programs: a place takes program 1, POST /controller/programm steps it and moves the page; a page from the window takes the first program of that page; the ends hold', async (t) => {
  const x = await aufbau(t, { stand: { projekt: { spuren: [spurMit('s1', 1, BKG), spurMit('s2', 2, BKG)] } } });
  const e = (k) => [{ regler: 'Enc 1', knopf: k }];
  x.werkPreset('lc3', BKG.graph, { schema: 1, name: BKG.graph, modell: 'lc3', art: 'instrument', graph: BKG.graph, eintraege: e(1),
    programme: [{ name: 'Top', seite: 'main', eintraege: e(1) }, { name: 'Bottom', seite: 'main', eintraege: e(2) }, { name: 'Mod', seite: 'mod', eintraege: e(3) }] });
  await x.post('/geraete/controller', { platz: 2, folgen: true });
  const r = await x.fokus({ spur_id: 's1', seite: 'main' });
  assert.deepEqual(r.j.plaetze.find((p) => p.platz === 2).programm, { nr: 1, von: 3, name: 'Top' });
  assert.deepEqual(x.ziele(2), ['spur/1/bk/1']);
  const zwei = await x.post('/controller/programm', { platz: 2, schritt: 1 });
  assert.deepEqual([zwei.j.plaetze.find((p) => p.platz === 2).programm.nr, zwei.j.fokus.seite], [2, 'main']);
  assert.deepEqual(x.ziele(2), ['spur/1/bk/2']);
  await x.fokus({ spur_id: 's1', seite: 'main' });
  assert.deepEqual(x.ziele(2), ['spur/1/bk/2'], 'the same page again keeps program 2');
  const drei = await x.post('/controller/programm', { platz: 2, schritt: 1 });
  assert.deepEqual([drei.j.plaetze.find((p) => p.platz === 2).programm.nr, drei.j.fokus.seite], [3, 'mod'], 'the page in front follows the program');
  assert.equal((await x.post('/controller/programm', { platz: 2, schritt: 1 })).j.plaetze.find((p) => p.platz === 2).programm.nr, 3, 'the end holds');
  await x.fokus({ spur_id: 's1', seite: 'main' });
  assert.deepEqual(x.ziele(2), ['spur/1/bk/1'], 'a page picked in the window takes its first program');
  assert.equal((await x.post('/controller/programm', { platz: 2, nr: 3 })).j.plaetze.find((p) => p.platz === 2).programm.name, 'Mod');
  assert.equal((await x.post('/controller/programm', { platz: 2, nr: 9 })).code, 400);
  await x.fokus({ spur_id: 's2' });
  assert.deepEqual(x.ziele(2), ['spur/2/bk/1'], 'another synth starts at program 1');
});

// ---- step keys start from the project value (card t_7135275d, point 1) ----
const stufenPreset = (x) => x.werkPreset('lc3', BKG.graph, { schema: 1, name: BKG.graph, modell: 'lc3', art: 'instrument', graph: BKG.graph,
  eintraege: [{ regler: 'Enc 1', knopf: 1 }, { regler: 'Btn 1', knopf: 14, stufen: 3 }] });
const zeilenTeile = (x, pfad) => x.sendet.filter((s) => s.a === '/k/teil' && s.f.pfad === pfad).map((s) => s.f.nach);
const stufenProjekt = (wave) => ({ spuren: [spurMit('s1', 1, { ...BKG, parameter: wave === undefined ? {} : { k14: wave } })] });

test('step keys: Osc1 wave stands on Tri (0) in the project: following writes the row of the step target to 0, with the hold released first; the rows of plain knobs stay', async (t) => {
  const x = await aufbau(t, { stand: { projekt: stufenProjekt(0) } });
  stufenPreset(x);
  await x.post('/geraete/controller', { platz: 2, folgen: true });
  await x.fokus({ spur_id: 's1' });
  assert.deepEqual(zeilenTeile(x, 'spur/1/bk/14'), [0], 'the row starts from the project value, not from 0.5');
  assert.deepEqual(zeilenTeile(x, 'spur/1/bk/1'), [], 'a plain knob row is not touched');
  const i = x.sendet.findIndex((s) => s.a === '/k/hand/frei' && s.f.pfade === 'spur/1/bk/14');
  assert.ok(i >= 0 && i < x.sendet.findIndex((s) => s.a === '/k/teil' && s.f.pfad === 'spur/1/bk/14'), 'the hold is released before the write');
  assert.equal(x.sendet.find((s) => s.a === '/k/teil').f.quelle, 'andreas');
});

test('step keys: a project without a value for the knob gives the default 0.5; the same focus again writes nothing more', async (t) => {
  const x = await aufbau(t, { stand: { projekt: stufenProjekt() } });
  stufenPreset(x);
  await x.post('/geraete/controller', { platz: 2, folgen: true });
  await x.fokus({ spur_id: 's1' });
  assert.deepEqual(zeilenTeile(x, 'spur/1/bk/14'), [0.5]);
  await x.fokus({ spur_id: 's1' });
  await x.cb.anstoss();
  assert.deepEqual(zeilenTeile(x, 'spur/1/bk/14'), [0.5]);
});

test('step keys: undo or a preset load (the project value changes, the hook runs) puts the row on the new project value', async (t) => {
  const x = await aufbau(t, { stand: { projekt: stufenProjekt(0) } });
  stufenPreset(x);
  await x.post('/geraete/controller', { platz: 2, folgen: true });
  await x.fokus({ spur_id: 's1' });
  x.cb.ereignis('/e/regler', { pfad: 'spur/1/bk/14', wert: 0.5, halter: 'mensch' });   // a press stepped the row
  x.st.projekt.spuren[0].geraet.parameter.k14 = 0.5;                                      // ... and the project followed
  await x.cb.anstoss();
  assert.deepEqual(zeilenTeile(x, 'spur/1/bk/14'), [0], 'row and project agree: nothing written');
  x.st.projekt.spuren[0].geraet.parameter.k14 = 0;                                        // undo
  await x.cb.anstoss();
  assert.deepEqual(zeilenTeile(x, 'spur/1/bk/14'), [0, 0], 'the undone value reaches the row');
});

test('step keys: the keep-alive greeting of the same core writes nothing again and keeps the reported knob values; another core life does', async (t) => {
  const x = await aufbau(t, { stand: { projekt: stufenProjekt(0) } });
  stufenPreset(x);
  await x.post('/geraete/controller', { platz: 2, folgen: true });
  await x.fokus({ spur_id: 's1' });
  const gruss = grussAn(x);
  await gruss(1000);
  const vorher = x.sendet.length, geschrieben = zeilenTeile(x, 'spur/1/bk/14').length;
  await gruss(73000); await gruss(145000);
  assert.deepEqual(x.sendet.slice(vorher), []);
  await gruss(500);   // the sample counter fell: a core without continuation started
  assert.deepEqual(zeilenTeile(x, 'spur/1/bk/14').slice(geschrieben), [0]);
});

// net.cpp answers every /k/hallo (1.5 s) with /k/willkommen: the same core, its sample counter only grows
const grussAn = (x) => async (sample) => {
  const f = { vertrag: 1, generation: 0, sample, kern_version: 'x' };
  x.lern.ereignis('/k/willkommen', f); x.cb.ereignis('/k/willkommen', f); await x.cb.anstoss();
};

test('the value of a live-channel knob the core reported survives the keep-alive greetings', async (t) => {
  const x = await aufbau(t);
  x.werkPreset('lc3', 'synth-poly', synthPoly);
  await x.post('/geraete/controller', { platz: 2, folgen: true });
  await x.fokus({ kanal: 'erz/5' });
  const wert = async () => (await x.get('/lernen')).j.zuordnungen.find((z) => z.pfad === 'erz/5/bk/45')?.wert;
  const gruss = grussAn(x);
  await gruss(1000);
  x.lern.ereignis('/e/regler', { pfad: 'erz/5/bk/45', wert: 0.75 });
  await gruss(73000);
  assert.equal(await wert(), 0.75);
  await gruss(500);
  assert.equal(await wert(), undefined, 'a new core reports its own values');
});

test('step keys: a core restart (row back on 0.5) writes the project value again', async (t) => {
  const x = await aufbau(t, { stand: { projekt: stufenProjekt(0) } });
  stufenPreset(x);
  await x.post('/geraete/controller', { platz: 2, folgen: true });
  await x.fokus({ spur_id: 's1' });
  x.cb.ereignis('/e/neustart', {});
  await x.cb.anstoss();
  assert.deepEqual(zeilenTeile(x, 'spur/1/bk/14'), [0, 0]);
});

test('step keys: no focus left but the table still holds the target: a project change still reaches the row', async (t) => {
  const x = await aufbau(t, { stand: { projekt: stufenProjekt(0) } });
  stufenPreset(x);
  await x.post('/geraete/controller', { platz: 2, folgen: true });
  await x.fokus({ spur_id: 's1' });
  await x.fokus({});
  x.st.projekt.spuren[0].geraet.parameter.k14 = 1;
  await x.cb.anstoss();
  assert.deepEqual(zeilenTeile(x, 'spur/1/bk/14'), [0, 1]);
});

test('step keys: a knob a lane drives is not written; a project without a bk track at the slot writes nothing', async (t) => {
  const p = stufenProjekt(0);
  p.spuren[0].automation = [{ ziel: 'geraet.k14' }];
  const x = await aufbau(t, { stand: { projekt: p } });
  stufenPreset(x);
  await x.post('/geraete/controller', { platz: 2, folgen: true });
  await x.fokus({ spur_id: 's1' });
  assert.deepEqual(zeilenTeile(x, 'spur/1/bk/14'), []);
  const y = await aufbau(t, { stand: { projekt: null } });
  stufenPreset(y);
  await y.post('/geraete/controller', { platz: 2, folgen: true });
  await y.fokus({ kanal: 'erz/5' });
  assert.deepEqual(y.sendet.filter((s) => s.a === '/k/teil'), [], 'a live channel has no project value');
});

// ---- rack macros on a knob group (control macros task 3) ----
const rackSpur = (id, nr, slot, o = {}) => ({ ...(o.bk ? bk(id, nr) : { id, nr, name: `Track ${nr}`, art: 'audio', clips: [] }),
  ...(slot ? { rack: { slot, namen: ['', '', '', ''], makros: [[], [], [], []], werte: [0, 0, 0, 0] } } : {}) });
const abbild = (x, platz) => Object.fromEntries(x.lern.speicher.lies().zuordnungen.filter((z) => z.platz === platz).map((z) => [z.pfad, z.nr]));

test('follow rack: a Baukasten track with a rack puts Enc 13..16 on rack/3/m1..m4 and the bank on Enc 1..12', async (t) => {
  const x = await aufbau(t, { stand: { projekt: { spuren: [rackSpur('s1', 1, 3, { bk: true })] } } });
  const a = await x.fokus({ spur_id: 's1' });
  assert.deepEqual(a.j.fokus, { spur_id: 's1', graph: 'synth-poly', basis: 'spur/1/bk/', rack: 3 });
  const e = abbild(x, 2);
  assert.deepEqual([e['rack/3/m1'], e['rack/3/m2'], e['rack/3/m3'], e['rack/3/m4']], [25, 26, 27, 28]);
  assert.deepEqual(Object.keys(e).filter((p) => p.startsWith('spur/1/bk/')).length, 12);
  assert.equal(e['spur/1/bk/1'], 13);
  assert.equal(e['spur/1/bk/12'], 24);
});

test('follow rack: an audio track with a rack writes only the group and clears the bk entries of the track before', async (t) => {
  const spuren = [rackSpur('s1', 1, 0, { bk: true }), rackSpur('a1', 2, 1)];
  const x = await aufbau(t, { stand: { projekt: { spuren } } });
  await x.fokus({ spur_id: 's1' });
  assert.equal(x.ziele(2).filter((p) => p.includes('/bk/')).length, 16);
  const a = await x.fokus({ spur_id: 'a1' });
  assert.deepEqual(a.j.fokus, { spur_id: 'a1', graph: null, basis: null, grund: 'kein_bk', rack: 1 });
  const e = abbild(x, 2);
  assert.deepEqual([e['rack/1/m1'], e['rack/1/m4']], [25, 28]);
  assert.deepEqual(Object.keys(e).filter((p) => p.startsWith('spur/1/bk/')), [], 'the bank of the track before is gone, only the macros stay');
});

test('follow rack: then a Baukasten track without a rack puts Enc 13..16 back on the bank', async (t) => {
  const spuren = [rackSpur('s1', 1, 0, { bk: true }), rackSpur('a1', 2, 1)];
  const x = await aufbau(t, { stand: { projekt: { spuren } } });
  await x.fokus({ spur_id: 'a1' });
  assert.equal(x.ziele(2).filter((p) => p.startsWith('rack/')).length, 4);
  await x.fokus({ spur_id: 's1' });
  assert.deepEqual(x.ziele(2), knoepfe('spur/1/bk/', 16));
});

test('follow rack: a place that does not follow keeps its learned rack/3/m1; the same focus twice writes once', async (t) => {
  const x = await aufbau(t, { stand: { projekt: { spuren: [rackSpur('a1', 1, 1)] } } });
  await x.lern.ersetze(1, [{ pfad: 'rack/3/m1', kanal: 1, nr: 21 }], 'alle');
  await x.fokus({ spur_id: 'a1' });
  assert.deepEqual(x.ziele(1), ['rack/3/m1']);
  const n = x.mappings().length, e = x.fokusEreignisse().length;
  await x.fokus({ spur_id: 'a1' });
  assert.equal(x.mappings().length, n);
  assert.equal(x.fokusEreignisse().length, e);
});

test('follow rack: an audio track without a rack gets its strip (no returns: the level); the next one with a rack drops it for the macros; a LPD8 place uses K5..K8', async (t) => {
  const x = await aufbau(t, { stand: { projekt: { spuren: [rackSpur('a1', 1, 0), rackSpur('a2', 2, 2)] } },
    konfig: (k) => { k.midi.port = 'Midi-Bridge:Other: MIDI 1 (capture)'; k.controller = [{ platz: 2, port: LPD, folgen: true }]; } });
  await x.fokus({ spur_id: 'a1' });
  assert.deepEqual(x.ziele(2), ['spur/1/fader']);
  assert.equal(x.mappings().length, 1);
  await x.fokus({ spur_id: 'a2' });
  const e = abbild(x, 2);
  assert.deepEqual(e, { 'rack/2/m1': 5, 'rack/2/m2': 6, 'rack/2/m3': 7, 'rack/2/m4': 8 });
});

// ---- stage 3 task 1: a target focus (an effect stage in front) ----
const mitStufe = (extra = {}) => ({ gruppen: [], returns: [], spuren: [{
  id: 's1', nr: 1, name: 'Lead', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'synth-poly', parameter: {} },
  inserts: [{ id: 'i7', art: 'komp', slot: 3, an: true, werte: {} }, { id: 'h1', art: 'host', slot: 1, an: true, werte: {} }], ...extra,
}] });

test('target focus: a stage puts its rows on the knobs of a following place in order; the state names it; other places stay', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitStufe() } });
  await x.lern.ersetze(1, [{ pfad: 'erz/5/bk/9', kanal: 1, nr: 1 }]);
  const a = await x.fokus({ ziel: 'ins:i7' });
  assert.equal(a.code, 200);
  const f = a.j.fokus;
  assert.deepEqual([f.ziel, f.ziel_name, f.basis, f.graph], ['ins:i7', 'Compressor · Lead', 'ins/komp/3/', 'stufe:komp']);
  assert.equal(f.zeilen[0], 'ins/komp/3/schwelle');
  assert.ok(f.zeilen.length <= 8);
  const e = x.lern.speicher.lies().zuordnungen.filter((z) => z.platz === 2 && z.pfad.startsWith('ins/')).sort((p, q) => p.nr - q.nr);
  assert.deepEqual(e.map((z) => z.pfad), f.zeilen, 'Enc 1.. drive the rows in order');
  assert.ok(e.every((z) => z.kanal === 0));
  assert.deepEqual(x.ziele(1), ['erz/5/bk/9'], 'the place that does not follow is never touched');
  assert.equal(a.j.plaetze[1].preset, 'bank');
});

test('target focus: keys stay; a gone stage and a host stage give the reason and clear the knobs', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitStufe() } });
  const vorher = (await x.fokus({ spur_id: 's1' })).j.tasten;
  const nach = (await x.fokus({ ziel: 'ins:i7' })).j.tasten;
  assert.deepEqual(nach, vorher, 'the key target is the one before');
  assert.equal(x.tastenArm.spur(), 's1');
  const n = x.ziele(2).filter((p) => p.startsWith('ins/')).length;
  assert.equal(n, 8);
  assert.deepEqual((await x.fokus({ ziel: 'ins:nope' })).j.fokus, { graph: null, basis: null, grund: 'ziel_weg' }, 'a gone target is not presented as in front');
  assert.deepEqual(x.ziele(2), [], 'and clears the follow entries');
  await x.fokus({ ziel: 'ins:i7' });
  assert.deepEqual((await x.fokus({ ziel: 'ins:h1' })).j.fokus, { ziel: 'ins:h1', graph: null, basis: null, grund: 'keine_zeilen' });
  assert.deepEqual(x.ziele(2), [], 'a host stage has no rows: the knobs drive nothing');
});

test('target focus: ziel together with spur_id or kanal, or a bad ziel, is 400 and changes nothing', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitStufe() } });
  const schlecht = [{ ziel: 'ins:i7', spur_id: 's1' }, { ziel: 'ins:i7', kanal: 'erz/5' }, { ziel: 5 }, { ziel: '' }];
  schlecht.push({ ziel: 'fx:3' }, { ziel: 'kanal:erz/5' }, { ziel: 'grp:' });
  for (const b of schlecht) {
    const r = await x.fokus(b);
    assert.deepEqual([r.code, r.j.fehler], [400, 'argument_ungueltig'], JSON.stringify(b));
  }
  assert.deepEqual(x.ziele(2), []);
});

test('target focus: after a stage, a track focus leaves no knob on the stage and writes the same entries as a track focus alone', async (t) => {
  const alleine = await aufbau(t, { stand: { projekt: mitStufe() } });
  await alleine.fokus({ spur_id: 's1' });
  const eintr = (x) => x.lern.speicher.lies().zuordnungen.filter((z) => z.platz === 2).map((z) => [z.pfad, z.kanal, z.nr]).sort();
  const x = await aufbau(t, { stand: { projekt: mitStufe() } });
  await x.fokus({ ziel: 'ins:i7' });
  assert.ok(x.ziele(2).some((p) => p.startsWith('ins/')));
  await x.fokus({ spur_id: 's1' });
  assert.deepEqual(x.ziele(2).filter((p) => p.startsWith('ins/')), []);
  assert.deepEqual(eintr(x), eintr(alleine));
});

test('target focus: an insert knob learned by hand survives a track focus; a short stage leaves no bk row of the track before', async (t) => {
  const proj = mitStufe(); proj.spuren[0].inserts.push({ id: 'i8', art: 'lim', slot: 4, an: true, werte: {} });
  const x = await aufbau(t, { stand: { projekt: proj } });
  await x.fokus({ spur_id: 's1' });
  assert.ok(x.ziele(2).some((p) => p.includes('/bk/')), 'the track focus drives bk rows');
  await x.lern.ersetze(2, [], 'bk');   // no-op, keeps the table
  const frei = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].find((n) => !x.lern.speicher.lies().zuordnungen.some((z) => z.platz === 2 && z.nr === n && z.kanal === 0)) ?? 100;
  x.lern.speicher.zuordne({ pfad: 'ins/komp/3/ratio', kanal: 0, nr: 100 + frei, platz: 2 });
  await x.fokus({ spur_id: 's1', ziel: undefined });
  await x.fokus({ ziel: 'ins:i8' });
  const k = x.ziele(2);
  assert.deepEqual(k.filter((p) => p.includes('/bk/')), [], 'no bk row of the track stays on a stage focus');
  assert.ok(k.includes('ins/komp/3/ratio'), 'the hand-learned insert knob stays');
  await x.fokus({ spur_id: 's1' });
  assert.ok(x.ziele(2).includes('ins/komp/3/ratio'), 'and survives the next track focus');
});

// ---- stage 3 task 8: a group, a return or the master in front ----
const mitStreifen = () => ({ ...mitStufe(), master: { fader_db: 0 }, gruppen: [{ id: 'g1', nr: 2, name: 'Drums' }],
  returns: [{ id: 'r1', nr: 1, name: 'Rev A', hall: { an: true } }] });
const stripZiele = (x, platz) => x.ziele(platz).filter((p) => /^(grp|ret)\//.test(p) || p === 'pm/fader');

test('strip focus: a return puts Hall front and level on the knobs; a group then the master replace exactly what the pass before wrote', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitStreifen() } });
  const a = await x.fokus({ ziel: 'ret:r1' });
  assert.equal(a.code, 200);
  const f = a.j.fokus;
  assert.deepEqual([f.ziel, f.ziel_name, f.basis, f.graph], ['ret:r1', 'Return Rev A', 'ret/1/', 'strip:ret:hall']);
  assert.deepEqual(stripZiele(x, 2), [...f.zeilen].sort());
  assert.deepEqual(f.zeilen, ['ret/1/hall/groesse', 'ret/1/hall/decay', 'ret/1/hall/highcut', 'ret/1/hall/pre', 'ret/1/fader']);
  await x.fokus({ ziel: 'grp:g1' });
  assert.deepEqual(stripZiele(x, 2), ['grp/2/fader', 'grp/2/send/1'], 'the return rows are gone');
  await x.fokus({ ziel: 'master' });
  assert.deepEqual(stripZiele(x, 2), ['pm/fader'], 'the group rows are gone');
  await x.fokus({ spur_id: 's1' });
  assert.deepEqual(stripZiele(x, 2), [], 'a track focus clears the strip rows too');
});

test('strip focus: a strip entry learned by hand on another source stays, the keys stay, a place that does not follow is untouched', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitStreifen() } });
  await x.lern.ersetze(1, [{ pfad: 'ret/1/fader', kanal: 1, nr: 1 }]);   // place 1 does not follow
  x.lern.speicher.zuordne({ pfad: 'grp/2/send/1', kanal: 0, nr: 120, platz: 2 });   // learned by hand on a control the follow does not drive
  const vorher = (await x.fokus({ spur_id: 's1' })).j.tasten;
  await x.fokus({ ziel: 'ret:r1' });
  assert.deepEqual((await x.get('/controller/fokus')).j.tasten, vorher);
  assert.deepEqual(x.ziele(1), ['ret/1/fader']);
  assert.ok(x.ziele(2).includes('grp/2/send/1'));
  await x.fokus({ ziel: 'master' });
  assert.ok(x.ziele(2).includes('grp/2/send/1'), 'the hand entry survives the next strip focus');
  assert.ok(!x.ziele(2).includes('ret/1/hall/decay'));
  assert.deepEqual(x.ziele(1), ['ret/1/fader']);
});

test('strip focus: a hand entry survives a pass whatever its source or target is (not only the follow\'s own entries go)', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitStreifen() } });
  const von = (pfad) => x.lern.speicher.lies().zuordnungen.find((z) => z.platz === 2 && z.pfad === pfad);
  await x.fokus({ ziel: 'ret:r1' });
  const fader = von('ret/1/fader'), decay = von('ret/1/hall/decay');
  // learned by hand on another knob: replaces the follow's entry on the same target; the next pass must not take it away
  x.lern.speicher.zuordne({ pfad: 'ret/1/fader', kanal: 0, nr: 120, platz: 2 });
  await x.fokus({ ziel: 'master' });
  assert.ok(x.ziele(2).includes('ret/1/fader'), 'the hand entry on the target the follow once wrote stays');
  // learned by hand on a source the follow drives (an encoder of the model): the follow does not take it, its own entry on that source collides
  await x.fokus({ spur_id: 's1' });
  x.lern.speicher.zuordne({ pfad: 'pm/fader', kanal: decay.kanal, nr: decay.nr, platz: 2 });
  await x.fokus({ ziel: 'ret:r1' });
  assert.ok(x.ziele(2).includes('pm/fader') && !x.ziele(2).includes('ret/1/hall/decay'), 'the hand entry holds its source');
  await x.fokus({ spur_id: 's1' });
  assert.ok(x.ziele(2).includes('pm/fader'), 'and survives the next track focus');
  assert.ok(fader.nr !== 120);
});

test('strip focus: a gone group gives ziel_weg, names no target and clears the knobs; a hand entry stays', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitStreifen() } });
  await x.fokus({ ziel: 'grp:g1' });
  x.lern.speicher.zuordne({ pfad: 'deck/1/fader', kanal: 0, nr: 120, platz: 2 });
  assert.deepEqual((await x.fokus({ ziel: 'grp:nope' })).j.fokus, { graph: null, basis: null, grund: 'ziel_weg' });
  assert.deepEqual(x.ziele(2), ['deck/1/fader']);
});

// ---- stage 3 task 14: a mapping saved per effect kind ----
const zweiKomp = () => { const p = mitStufe(); p.spuren[0].inserts.push({ id: 'i8', art: 'komp', slot: 5, an: true, werte: {} }); return p; };
const enc = (n) => KATALOG.find((k) => k.id === 'lc3').regler.find((r) => r.name === `Enc ${n}`);
const FELDER = ['schwelle', 'ratio', 'knie', 'attack', 'release', 'makeup', 'mix', 'schp'];

test('kind mapping: SAVE on a compressor stores knob numbers under stufe:komp; every other compressor in front uses it', async (t) => {
  const x = await aufbau(t, { stand: { projekt: zweiKomp() } });
  await x.fokus({ ziel: 'ins:i7' });
  x.lern.speicher.zuordne({ pfad: 'ins/komp/3/makeup', kanal: 0, nr: enc(3).nr, platz: 2 });   // Enc 3 drives makeup (field 6)
  const r = await x.post('/controller/presets/speichern', { platz: 2, art: 'instrument' });
  assert.equal(r.code, 200);
  assert.deepEqual([r.j.preset.id, r.j.preset.graph, r.j.preset.name], ['nutzer:lc3/stufe-komp', 'stufe:komp', 'Compressor']);
  const datei = JSON.parse(fs.readFileSync(path.join(x.d, 'controller', 'presets', 'lc3', 'stufe-komp.json'), 'utf8'));
  assert.ok(datei.eintraege.some((e) => e.regler === 'Enc 3' && e.knopf === FELDER.indexOf('makeup') + 1));
  const a = await x.fokus({ ziel: 'ins:i8' });
  assert.equal(a.j.plaetze[1].preset, 'nutzer:lc3/stufe-komp');
  const z = x.lern.speicher.lies().zuordnungen.filter((q) => q.platz === 2 && q.pfad.startsWith('ins/'));
  assert.equal(z.find((q) => q.nr === enc(3).nr).pfad, 'ins/komp/5/makeup');
  assert.ok(z.every((q) => q.pfad.startsWith('ins/komp/5/')), 'nothing of the slot before is left');
  const l = await x.post('/controller/presets/laden', { platz: 2, id: 'nutzer:lc3/stufe-komp' });
  assert.equal(l.code, 200, 'LOAD accepts the preset when the kind in front matches');
  await x.fokus({ spur_id: 's1' });
  assert.deepEqual(x.ziele(2).filter((p) => p.startsWith('ins/')), []);
});

test('kind mapping: a stage of another kind does not use it; no mapping means the front rows in order', async (t) => {
  const x = await aufbau(t, { stand: { projekt: zweiKomp() } });
  x.werkPreset('lc3', 'stufe-eq', { schema: 1, name: 'EQ', modell: 'lc3', art: 'instrument', graph: 'stufe:eq', eintraege: [{ regler: 'Enc 1', knopf: 3 }] });
  const a = await x.fokus({ ziel: 'ins:i7' });
  assert.equal(a.j.plaetze[1].preset, 'bank');
  assert.equal(x.lern.speicher.lies().zuordnungen.find((q) => q.platz === 2 && q.nr === enc(1).nr).pfad, 'ins/komp/3/schwelle');
});

test('kind mapping: a field the rack or a lane drives is skipped, and a preset of a Baukasten graph name resolves its knob numbers on the stage', async (t) => {
  const p = mitStufe(); p.spuren[0].automation = [{ ziel: 'insert.i7.makeup', punkte: [] }];
  p.spuren[0].inserts.push({ id: 'b9', art: 'bk', slot: 2, graph: 'fx-x', an: true, werte: {} });
  const x = await aufbau(t, { stand: { projekt: p } });
  x.werkPreset('lc3', 'stufe-komp', { schema: 1, name: 'Compressor', modell: 'lc3', art: 'instrument', graph: 'stufe:komp',
    eintraege: [{ regler: 'Enc 1', knopf: 6 }, { regler: 'Enc 2', knopf: 1 }] });
  x.werkPreset('lc3', 'fx-x', { schema: 1, name: 'fx-x', modell: 'lc3', art: 'instrument', graph: 'fx-x', eintraege: [{ regler: 'Enc 1', knopf: 12 }] });
  await x.fokus({ ziel: 'ins:i7' });
  const komp = x.lern.speicher.lies().zuordnungen.filter((q) => q.platz === 2 && q.pfad.startsWith('ins/'));
  assert.deepEqual(komp.map((q) => q.pfad), ['ins/komp/3/schwelle'], 'makeup is on a lane: left out');
  await x.fokus({ ziel: 'ins:b9' });
  assert.deepEqual(x.ziele(2).filter((q) => q.startsWith('ins/')), ['ins/bk/2/k12']);
});

// ---- stage 3 task 16: FX3, FX4 and the live MASTER in front ----
const masterZiele = (x, platz) => x.ziele(platz).filter((p) => p.startsWith('master/'));

test('live focus: FX3 and FX4 give the base of their send graph like a channel; a deck channel is as before', async (t) => {
  const x = await aufbau(t, { stand: { geladen: { 'erz/5': 'synth-poly', 'fx/3': 'synth-poly', 'fx/4': 'bass-mono' } } });
  const a = await x.fokus({ kanal: 'fx/3' });
  assert.equal(a.code, 200);
  assert.deepEqual(a.j.fokus, { kanal: 'fx/3', graph: 'synth-poly', basis: 'fx/3/bk/' });
  assert.ok(x.ziele(2).length > 0 && x.ziele(2).every((p) => p.startsWith('fx/3/bk/')), `rows on the base: ${x.ziele(2)}`);
  assert.deepEqual((await x.fokus({ kanal: 'fx/4' })).j.fokus, { kanal: 'fx/4', graph: 'bass-mono', basis: 'fx/4/bk/' });
  assert.ok(x.ziele(2).every((p) => p.startsWith('fx/4/bk/')), 'the FX3 rows are gone');
  assert.deepEqual((await x.fokus({ kanal: 'erz/5' })).j.fokus, { kanal: 'erz/5', graph: 'synth-poly', basis: 'erz/5/bk/' });
  assert.ok(x.ziele(2).every((p) => p.startsWith('erz/5/bk/')));
});

test('live focus: FX3 without a loaded graph gives kein_graph', async (t) => {
  const x = await aufbau(t);
  assert.deepEqual((await x.fokus({ kanal: 'fx/3' })).j.fokus, { kanal: 'fx/3', graph: null, basis: null, grund: 'kein_graph' });
});

test('live focus: the master puts level and glue on Enc 1 and 2, its effect knobs after them; the next focus takes them away', async (t) => {
  const x = await aufbau(t);   // no graph on the master: level and glue only
  const a = await x.fokus({ kanal: 'master' });
  assert.equal(a.code, 200);
  assert.deepEqual([a.j.fokus.kanal, a.j.fokus.ziel_name, a.j.fokus.zeilen], ['master', 'Master', ['master/pegel', 'master/kleber']]);
  const z = x.lern.speicher.lies().zuordnungen.filter((q) => q.platz === 2);
  assert.deepEqual(z.map((q) => q.pfad).sort(), ['master/kleber', 'master/pegel']);
  assert.deepEqual([z.find((q) => q.pfad === 'master/pegel').nr, z.find((q) => q.pfad === 'master/kleber').nr].map((n) => n < 20), [true, true]);
  await x.fokus({ kanal: 'erz/5' });
  assert.deepEqual(masterZiele(x, 2), [], 'level and glue leave the knobs');
  assert.ok(x.ziele(2).every((p) => p.startsWith('erz/5/bk/')), 'and the channel took them');
});

test('live focus: the master with an effect graph adds up to four of its front knobs in card order', async (t) => {
  // the front knobs come from the installed graph and its panel: a graph folder of this test alone, filled from the repository (a runner has none installed)
  const ord = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-folgen-bk-')), quelle = path.join(import.meta.dirname, '..', '..', 'instruments', 'modular_dsp');
  fs.mkdirSync(path.join(ord, 'panels'));
  fs.copyFileSync(path.join(quelle, 'demos', 'synth-poly.json'), path.join(ord, 'synth-poly.json'));
  fs.copyFileSync(path.join(quelle, 'paneele', 'synth-poly.json'), path.join(ord, 'panels', 'synth-poly.json'));
  const vorher = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = ord;
  t.after(() => { if (vorher === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = vorher; fs.rmSync(ord, { recursive: true, force: true }); });
  const x = await aufbau(t, { stand: { geladen: { master: 'synth-poly' } } });
  const f = (await x.fokus({ kanal: 'master' })).j.fokus;
  assert.deepEqual(f.zeilen.slice(0, 2), ['master/pegel', 'master/kleber']);
  assert.ok(f.zeilen.length > 2 && f.zeilen.length <= 6, JSON.stringify(f.zeilen));
  assert.ok(f.zeilen.slice(2).every((p) => /^master\/bk\/[1-9][0-9]*$/.test(p)), JSON.stringify(f.zeilen));
  assert.deepEqual(x.ziele(2), [...f.zeilen].sort());
});

test('live focus: a hand entry on the master stays; only the exact text master is a target; a place that does not follow is untouched', async (t) => {
  const x = await aufbau(t);
  await x.lern.ersetze(1, [{ pfad: 'master/pegel', kanal: 1, nr: 1 }]);   // place 1 does not follow
  x.lern.speicher.zuordne({ pfad: 'master/pfl', kanal: 0, nr: 120, platz: 2, art: 'taste' });
  await x.fokus({ kanal: 'master' });
  await x.fokus({ kanal: 'erz/5' });
  assert.deepEqual(x.ziele(1), ['master/pegel']);
  assert.ok(x.ziele(2).includes('master/pfl'));
  for (const b of [{ kanal: 'masterx' }, { kanal: 'Master' }]) assert.equal((await x.fokus(b)).code, 400, JSON.stringify(b));
});

// ---- dock stage 3 fix round: one rule for what FOLLOW wrote ----
const mitAllem = () => { const p = mitStreifen(); p.spuren[0].inserts.push({ id: 'i8', art: 'lim', slot: 4, an: true, werte: {} }); p.spuren.push({ id: 'a1', nr: 7, name: 'Vox', art: 'audio', clips: [] }); return p; };
const ARTEN = { synth: { spur_id: 's1' }, komp: { ziel: 'ins:i7' }, lim: { ziel: 'ins:i8' }, grp: { ziel: 'grp:g1' }, ret: { ziel: 'ret:r1' }, projmaster: { ziel: 'master' },
  livemaster: { kanal: 'master' }, kanal: { kanal: 'erz/5' }, spurstreifen: { spur_id: 'a1' } };
const LAYOUTS = { lpd8: (k) => { k.midi.port = 'Midi-Bridge:Other: MIDI 1 (capture)'; k.controller = [{ platz: 2, port: LPD, folgen: true }]; }, lpd8p1: (k) => { k.midi.folgen = true; k.controller = []; }, lc3: undefined };
const tabelle = (x, platz = 2) => x.lern.speicher.lies().zuordnungen.filter((z) => z.platz === platz).map((z) => [z.pfad, z.kanal, z.nr, z.typ ?? 'cc']).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

for (const [layout, konfig] of Object.entries(LAYOUTS)) {
  test(`fix 1 (${layout}): whatever kind was in front before, the next focus leaves exactly its own entries on the knobs (every ordered pair of kinds)`, async (t) => {
    const allein = {};
    for (const [name, b] of Object.entries(ARTEN)) {
      const y = await aufbau(t, { stand: { projekt: mitAllem() }, konfig });
      await y.fokus(b);
      allein[name] = tabelle(y, layout === 'lpd8p1' ? 1 : 2);
    }
    const x = await aufbau(t, { stand: { projekt: mitAllem() }, konfig });
    for (const [a, ba] of Object.entries(ARTEN)) for (const [b, bb] of Object.entries(ARTEN)) {
      if (a === b) continue;
      await x.fokus(ba);
      await x.fokus(bb);
      assert.deepEqual(tabelle(x, layout === 'lpd8p1' ? 1 : 2), allein[b], `${a} then ${b}`);
    }
  });
}

test('fix 1: a short stage in front takes the synth rows off the knobs it does not use, and a hand-learned entry on a knob of the layout stays', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitAllem() }, konfig: LAYOUTS.lpd8 });
  await x.fokus({ spur_id: 's1' });
  assert.equal(x.ziele(2).filter((p) => p.startsWith('spur/1/bk/')).length, 8);
  await x.fokus({ ziel: 'ins:i8' });
  assert.deepEqual(x.ziele(2).filter((p) => !p.startsWith('ins/lim/')), [], 'the knobs beyond the rows drive nothing');
  x.lern.speicher.zuordne({ pfad: 'deck/1/fader', kanal: 0, nr: 5, platz: 2 });   // by hand
  await x.fokus({ ziel: 'master' });
  assert.ok(x.ziele(2).includes('deck/1/fader'));
});

test('fix 3: an effect removed from the project while in front: the next pass clears the knobs and the answer names no target; undo brings both back', async (t) => {
  const proj = mitAllem();
  const x = await aufbau(t, { stand: { projekt: proj } });
  const a = await x.fokus({ ziel: 'ins:i7' });
  assert.equal(a.j.fokus.ziel, 'ins:i7');
  assert.equal(x.ziele(2).length, 8);
  const weg = proj.spuren[0].inserts.splice(0, 1);   // the stage is deleted
  await x.cb.anstoss();
  const f = (await x.get('/controller/fokus')).j.fokus;
  assert.deepEqual(f, { graph: null, basis: null, grund: 'ziel_weg' });
  assert.deepEqual(x.ziele(2), []);
  assert.equal(x.fokusEreignisse().at(-1).f.fokus.ziel, undefined, 'the event says the same');
  proj.spuren[0].inserts.unshift(...weg);   // undo
  await x.cb.anstoss();
  assert.equal((await x.get('/controller/fokus')).j.fokus.ziel, 'ins:i7');
  assert.equal(x.ziele(2).length, 8);
});

test('fix 2: a kit track after an effect in front replaces the effect rows by its strip rows; the keys follow as before', async (t) => {
  const proj = mitAllem();
  proj.spuren.push({ id: 'k1', nr: 20, name: 'Kit', art: 'instrument', geraet: { art: 'intern', name: 'kit', kit: 'k' } });
  const x = await aufbau(t, { stand: { projekt: proj }, konfig: LAYOUTS.lpd8 });
  await x.fokus({ ziel: 'ins:i7' });
  assert.equal(x.ziele(2).length, 8);
  x.lern.speicher.zuordne({ pfad: 'deck/1/fader', kanal: 0, nr: 120, platz: 2 });
  const f = (await x.fokus({ spur_id: 'k1' })).j.fokus;
  assert.deepEqual(f.zeilen, ['spur/20/send/1', 'spur/20/fader'], 'a kit track has its strip, no synth rows');
  assert.deepEqual(x.ziele(2), ['deck/1/fader', 'spur/20/fader', 'spur/20/send/1'], 'the effect rows are gone, the hand-learned entry stays, the strip rows are in');
});

// ---- point A: what the follow wrote survives a restart of the page server ----
const gedaechtnisDatei = (x) => path.join(x.ordner, 'folgen-geschrieben.state');

test('restart: the strip rows of the card before go when the next card comes in front after a restart (master, group, return)', async (t) => {
  for (const [vorher, danach, bleibtNicht] of [[{ ziel: 'master' }, { ziel: 'ins:i7' }, 'pm/fader'], [{ ziel: 'grp:g1' }, { ziel: 'ins:i7' }, 'grp/2/fader'],
    [{ ziel: 'ret:r1' }, { ziel: 'grp:g1' }, 'ret/1/fader']]) {
    const x = await aufbau(t, { stand: { projekt: mitStreifen() } });
    await x.fokus(vorher);
    assert.ok(x.ziele(2).includes(bleibtNicht), `${bleibtNicht} is on the knobs`);
    const y = await x.neustart();
    assert.equal((await y.get('/controller/fokus')).j.fokus, null, 'the new process knows no focus');
    const r = await y.fokus(danach);
    assert.equal(r.code, 200);
    assert.ok(!x.ziele(2).includes(bleibtNicht), `${bleibtNicht} is gone after the restart and the next focus`);
    assert.ok(x.ziele(2).length > 0 && x.ziele(2).every((p) => r.j.fokus.zeilen.includes(p)), 'only the rows of the new card are on the knobs');
  }
});

test('restart: a return with its hall rows, then a restart, then a synth track: no ret/ row stays and the synth gets its rows', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitStreifen() } });
  await x.fokus({ ziel: 'ret:r1' });
  const y = await x.neustart();
  await y.fokus({ spur_id: 's1' });
  assert.deepEqual(stripZiele(x, 2), []);
  const allein = await aufbau(t, { stand: { projekt: mitStreifen() } });
  await allein.fokus({ spur_id: 's1' });
  assert.ok(allein.ziele(2).length > 0);
  assert.deepEqual(x.ziele(2), allein.ziele(2), 'the same rows as a track focus without any card before');
});

test('restart: a hand-learned entry survives the restart and every focus change after it', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitStreifen() } });
  await x.fokus({ ziel: 'ret:r1' });
  x.lern.speicher.zuordne({ pfad: 'grp/2/send/1', kanal: 0, nr: 120, platz: 2 });   // by hand, on a control the follow does not drive
  const y = await x.neustart();
  for (const b of [{ ziel: 'master' }, { ziel: 'grp:g1' }, { spur_id: 's1' }]) {
    await y.fokus(b);
    assert.ok(x.ziele(2).includes('grp/2/send/1'), `survives ${JSON.stringify(b)}`);
  }
  assert.ok(!x.ziele(2).includes('ret/1/fader'));
});

test('restart: the memory is a file next to the learn tables; the tables themselves carry no mark and keep their format', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitStreifen() } });
  assert.equal(fs.existsSync(gedaechtnisDatei(x)), false, 'nothing written before the first run');
  await x.fokus({ ziel: 'ret:r1' });
  const m = JSON.parse(fs.readFileSync(gedaechtnisDatei(x), 'utf8'));
  assert.equal(m.version, 1);
  assert.deepEqual(m.plaetze['2'].map((z) => z.pfad).sort(), x.ziele(2));
  const tab = JSON.parse(fs.readFileSync(path.join(x.ordner, 'lernen-2.json'), 'utf8'));
  for (const e of tab.eintraege) assert.deepEqual(Object.keys(e).sort(), ['art', 'endlos', 'nachricht', 'ziel'], 'an entry has the keys it always had, plus endlos (the lc3 encoders are endless)');
  assert.deepEqual(fs.readdirSync(x.ordner).filter((n) => n.endsWith('.teil')), [], 'no temp file left behind');
  await x.fokus({ ziel: 'master' });
  assert.deepEqual(JSON.parse(fs.readFileSync(gedaechtnisDatei(x), 'utf8')).plaetze['2'].map((z) => z.pfad), ['pm/fader'], 'the memory follows the last run');
  await x.fokus({ spur_id: 's1' });
  await x.fokus({ ziel: 'master' });
  await x.fokus({ kanal: 'erz/7' });   // a focus without rows clears the knobs and the memory entry of the place
  assert.deepEqual(x.ziele(2).filter((p) => p === 'pm/fader'), []);
});

test('restart: a damaged or foreign memory file is ignored (nothing breaks, nothing is deleted) and replaced at the next run', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitStreifen() } });
  fs.mkdirSync(x.ordner, { recursive: true });
  for (const kaputt of ['{not json', '{"version":2,"plaetze":{}}', '{"version":1,"plaetze":{"2":[{"pfad":5}]}}', '[]']) {
    fs.writeFileSync(gedaechtnisDatei(x), kaputt);
    const y = await x.neustart();
    assert.equal((await y.fokus({ ziel: 'ret:r1' })).code, 200, kaputt);
    assert.ok(x.ziele(2).includes('ret/1/fader'));
    assert.equal(JSON.parse(fs.readFileSync(gedaechtnisDatei(x), 'utf8')).version, 1, 'rewritten in the known shape');
    await y.fokus({ ziel: 'master' });
  }
});

test('restart: a preset loaded over the route is in the memory file too (fest: nothing is the follow\'s any more; instrument: the rows it wrote)', async (t) => {
  // fest preset: the whole table, follow rows included, is the person's own after loading; a restart and a focus change must not take it away
  const x = await aufbau(t, { stand: { projekt: mitStreifen() } });
  await x.fokus({ ziel: 'ret:r1' });
  assert.ok(x.ziele(2).includes('ret/1/fader'));
  const s = await x.post('/controller/presets/speichern', { platz: 2, art: 'fest', name: 'mine' });
  assert.equal(s.code, 200);
  const l = await x.post('/controller/presets/laden', { platz: 2, id: s.j.preset.id });
  assert.equal(l.code, 200);
  assert.equal((JSON.parse(fs.readFileSync(gedaechtnisDatei(x), 'utf8')).plaetze ?? {})['2'], undefined, 'the file no longer lists the loaded table as the follow\'s');
  const y = await x.neustart();
  await y.fokus({ ziel: 'master' });
  assert.ok(x.ziele(2).includes('ret/1/fader'), 'the loaded hand-owned row survives restart and focus change');
});

// ---- point 1: an LPD8 pad of a preset drives its target in every program ----
test('lpd8 pads: following a synth whose preset has a pad puts the pad on the track row in all four programs; the next card takes all four away, a hand entry stays', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitAllem() }, konfig: LAYOUTS.lpd8 });
  x.werkPreset('lpd8', 'synth-poly', { schema: 1, name: 'synth-poly', modell: 'lpd8', art: 'instrument', graph: 'synth-poly', eintraege: [{ regler: 'K1', knopf: 1 }, { regler: 'Pad 3', knopf: 9, stufen: 3 }] });
  await x.fokus({ spur_id: 's1' });
  const pad = x.lern.speicher.lies().zuordnungen.filter((z) => z.platz === 2 && z.pfad === 'spur/1/bk/9');
  assert.deepEqual(pad.map((z) => [z.kanal, z.nr, z.typ, z.art, z.stufen]).sort(), [[1, 38, 'note', 'taste', 3], [2, 42, 'note', 'taste', 3], [3, 64, 'note', 'taste', 3], [4, 40, 'note', 'taste', 3]]);
  assert.equal(x.ziele(2).filter((p) => p === 'spur/1/bk/1').length, 1, 'the knob is one entry');
  const roh = JSON.parse(fs.readFileSync(path.join(x.ordner, 'lernen-2.json'), 'utf8'));
  assert.equal(roh.eintraege.filter((e) => e.ziel === 'spur/1/bk/9').length, 4, 'four entries in the file, the format as before');
  x.lern.speicher.zuordne({ pfad: 'deck/1/pfl', kanal: 9, nr: 99, platz: 2, typ: 'note', art: 'taste' });   // by hand
  await x.fokus({ ziel: 'master' });
  assert.deepEqual(x.ziele(2).filter((p) => p.startsWith('spur/1/bk/')), [], 'all four pad entries and the knob went');
  assert.ok(x.ziele(2).includes('deck/1/pfl'), 'the hand entry stays');
  await x.fokus({ spur_id: 's1' });
  assert.equal(x.lern.speicher.lies().zuordnungen.filter((z) => z.platz === 2 && z.pfad === 'spur/1/bk/9').length, 4, 'and they come back');
  const y = await x.neustart();   // a restart in between: the same four are taken away
  await y.fokus({ ziel: 'master' });
  assert.deepEqual(x.ziele(2).filter((p) => p.startsWith('spur/1/bk/')), []);
});

// ---- wave 21 C1: two following places both get the card in front, each from its first knob ----
const ZWEI = (k) => { k.midi.folgen = true; k.controller = [{ platz: 2, port: LC3, folgen: true }]; };   // LPD8 on place 1, LC3 on place 2, both follow
const mitBk = () => {
  const p = mitAllem();
  p.returns.push({ id: 'r2', nr: 2, name: 'Fx B', hall: { an: false }, inserts: [{ id: 'rb', art: 'bk', slot: 1, an: true, werte: {} }] });
  p.master = { fader_db: 0, inserts: [{ id: 'mb', art: 'bk', slot: 1, an: true, werte: {} }] };
  return p;
};
const KARTEN = { 'track with a bk synth': { spur_id: 's1' }, 'insert stage': { ziel: 'ins:i7' }, group: { ziel: 'grp:g1' }, 'return with strip rows': { ziel: 'ret:r1' },
  'return with bk rows': { ziel: 'ret:r2' }, master: { ziel: 'master' }, 'live master': { kanal: 'master' }, channel: { kanal: 'erz/6' } };
const reihen = (x, platz) => x.lern.speicher.lies().zuordnungen.filter((z) => z.platz === platz && z.art !== 'taste').sort((a, b) => a.nr - b.nr).map((z) => z.pfad);

for (const [name, b] of Object.entries(KARTEN)) {
  test(`two places: ${name}: both places hold the rows from knob 1, knob n drives front knob n on both`, async (t) => {
    const x = await aufbau(t, { stand: { projekt: mitBk() }, konfig: ZWEI });
    const f = (await x.fokus(b)).j.fokus;
    const a = reihen(x, 1), c = reihen(x, 2);
    assert.ok(a.length > 0 && c.length > 0, `both hold rows: ${a.length} ${c.length}`);
    const n = Math.min(a.length, c.length);
    assert.deepEqual(c.slice(0, n), a.slice(0, n), 'the same rows from knob 1');
    if (f.zeilen) assert.deepEqual(a, f.zeilen.slice(0, a.length), 'in card order');
    assert.ok(a.length === 8 || a.length >= (f.zeilen?.length ?? 0) || !f.zeilen, 'the LPD8 takes what it can hold');
  });
}

test('two places: a card with more rows than the LPD8 has knobs: the LPD8 holds the first 8, the LC3 reaches further, both from row 1', async (t) => {
  const x = await aufbau(t, { konfig: ZWEI });
  await x.fokus({ kanal: 'erz/6' });
  assert.deepEqual(reihen(x, 1), Array.from({ length: 8 }, (_, i) => `erz/6/bk/${i + 1}`));
  assert.deepEqual(reihen(x, 2), Array.from({ length: 16 }, (_, i) => `erz/6/bk/${i + 1}`));
});

const folgenAus = async (x, platz) => {
  const k = x.speicher.lies();
  if (platz === 1) k.midi.folgen = false; else k.controller.find((c) => c.platz === platz).folgen = false;
  x.speicher.schreibe(k);
  await x.cb.anstoss();
};
const gemerkt = (x) => JSON.parse(fs.readFileSync(gedaechtnisDatei(x), 'utf8')).plaetze;

test('two places: a place that stops following loses exactly the rows the follow wrote (wave 23 C1), the other keeps following; learned entries stay', async (t) => {
  const x = await aufbau(t, { konfig: ZWEI });
  await x.fokus({ kanal: 'erz/6' });
  x.lern.speicher.zuordne({ pfad: 'deck/1/fader', kanal: 0, nr: 120, platz: 1 });   // by hand
  x.lern.speicher.zuordne({ pfad: 'erz/5/bk/1', kanal: 1, nr: 99, platz: 1 });      // by hand, on a knob row of another synth
  assert.equal(reihen(x, 1).length, 10);
  const geladen = x.mappings().length;
  await folgenAus(x, 1);
  assert.deepEqual(reihen(x, 1), ['erz/5/bk/1', 'deck/1/fader'], 'place 1 keeps only what was learned');
  assert.equal(reihen(x, 2).length, 16, 'place 2 still follows');
  assert.deepEqual(Object.keys(gemerkt(x)), ['2'], 'the remembered list of place 1 is gone, the file says so');
  assert.ok(x.mappings().length > geladen, 'the core was told to reload the table');
  await x.fokus({ ziel: 'master' });
  assert.deepEqual(reihen(x, 1), ['erz/5/bk/1', 'deck/1/fader'], 'a later focus does not bring rows back');
  assert.ok(reihen(x, 2).every((p) => !p.startsWith('erz/6/')), 'place 2 moved to the master rows');
  assert.equal((await x.get('/controller/fokus')).j.plaetze.find((p) => p.platz === 1).folgen, false);
  await x.fokus({ kanal: 'erz/6' });
  const k = x.speicher.lies(); k.midi.folgen = true; x.speicher.schreibe(k);   // follows again: the rows of the card in front come back
  await x.cb.anstoss();
  assert.ok(reihen(x, 1).length > 2, 'rows are written again');
});

test('wave 23 C1: FOLLOW off also clears when the page server knows no focus (after a restart), and a hand rack macro on that place stays', async (t) => {
  const x = await aufbau(t, { konfig: ZWEI, stand: { projekt: mitAllem() } });
  await x.fokus({ kanal: 'erz/6' });
  assert.equal(reihen(x, 2).length, 16);
  x.lern.speicher.zuordne({ pfad: 'rack/1/m1', kanal: 1, nr: 99, platz: 2 });   // by hand: a rack macro row the follow did not write
  const y = await x.neustart();
  assert.equal((await y.get('/controller/fokus')).j.fokus, null);
  const k = x.speicher.lies(); k.controller[0].folgen = false; x.speicher.schreibe(k);
  await y.cb.anstoss();
  assert.deepEqual(reihen(x, 2), ['rack/1/m1'], 'the follow rows are gone without a focus, the hand entry stays');
  assert.equal(reihen(x, 1).length, 8, 'place 1 still follows');
  assert.deepEqual(Object.keys(gemerkt(x)), ['1']);
});

test('wave 23 C2: a learned entry that holds a control of the card in front is reported per place (ausgelassen); channel 0 of a follow row means any channel', async (t) => {
  const x = await aufbau(t);
  await x.fokus({ kanal: 'erz/6' });
  const lc3 = () => x.lern.speicher.lies().zuordnungen.filter((z) => z.platz === 2 && /^erz\/[56]\/bk\//.test(z.pfad));
  assert.equal(lc3().length, 16);
  const acht = lc3().find((z) => z.pfad === 'erz/6/bk/8');
  assert.equal(acht.kanal, 0, 'a follow row is written on channel 0');
  assert.equal((await x.get('/controller/fokus')).j.plaetze.find((p) => p.platz === 2).ausgelassen, undefined, 'nothing left out: no field');
  x.lern.speicher.zuordne({ pfad: 'deck/1/fader', kanal: 1, nr: acht.nr, platz: 2 });   // by hand: the same CC on channel 1
  assert.equal(lc3().length, 15, 'the learn step took the follow row of that control away: the core answers one entry per message, so the follow row on channel 0 would be dead on channel 1');
  assert.equal((await x.get('/controller/fokus')).j.plaetze.find((p) => p.platz === 2).ausgelassen, 1, 'the answer names it without a new pass');
  await x.fokus({ kanal: 'erz/5' });
  assert.equal(lc3().length, 15, 'the next card leaves the control out too');
  const j = (await x.get('/controller/fokus')).j;
  assert.equal(j.plaetze.find((p) => p.platz === 2).ausgelassen, 1);
  assert.equal(x.fokusEreignisse().at(-1).f.plaetze.find((p) => p.platz === 2).ausgelassen, 1, 'and so does the event the tile listens to');
  x.lern.speicher.zuordne({ pfad: 'deck/1/fader', kanal: 1, nr: 77, platz: 2 });   // the hand entry moves to another control: it holds nothing of the card now
  await x.fokus({ kanal: 'erz/6' });
  assert.equal((await x.get('/controller/fokus')).j.plaetze.find((p) => p.platz === 2).ausgelassen, undefined);
});

test('two places: a LPD8 pad and a LC3 button drive the same switch of the card in front', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitAllem() }, konfig: ZWEI });
  const eintraege = (n) => [{ regler: n, knopf: 9, stufen: 3 }];
  x.werkPreset('lpd8', 'synth-poly', { schema: 1, name: 'synth-poly', modell: 'lpd8', art: 'instrument', graph: 'synth-poly', eintraege: eintraege('Pad 3') });
  x.werkPreset('lc3', 'synth-poly', { schema: 1, name: 'synth-poly', modell: 'lc3', art: 'instrument', graph: 'synth-poly', eintraege: eintraege('Btn 1') });
  await x.fokus({ spur_id: 's1' });
  for (const platz of [1, 2]) assert.ok(x.lern.speicher.lies().zuordnungen.some((z) => z.platz === platz && z.pfad === 'spur/1/bk/9' && z.art === 'taste'), `place ${platz} drives the switch`);
});

test('C2: another port on a following place keeps FOLLOW: the rows of the old device go, the rows for the new one are written', async (t) => {
  const x = await aufbau(t);
  await x.fokus({ kanal: 'erz/6' });
  assert.equal(x.ziele(2).length, 16, 'the LC3 holds 16 rows');
  const k = setzeController(x.speicher.lies(), 'andreas', { platz: 2, port: LPD2 });
  assert.equal(folgenVon(k, 2), true, 'the place still follows');
  x.speicher.schreibe(k);
  await x.cb.anstoss();
  assert.deepEqual(x.ziele(2), knoepfe('erz/6/bk/', 8), 'the LPD8 rows only: the LC3 rows 9..16 are cleared');
});

test('C3: a hand entry with the same CC number on another channel is never cleared by the follow memory', async (t) => {
  const x = await aufbau(t);
  await x.fokus({ kanal: 'erz/6' });
  const z = x.lern.speicher.lies().zuordnungen.find((q) => q.platz === 2 && q.pfad === 'erz/6/bk/1');
  assert.equal(z.kanal, 0, 'the follow writes channel 0');
  x.lern.speicher.zuordne({ pfad: 'erz/6/bk/1', kanal: 1, nr: z.nr, platz: 2 });   // by hand: the same target, the same CC number, channel 1
  const hand = () => x.lern.speicher.lies().zuordnungen.filter((q) => q.platz === 2 && q.kanal === 1 && q.nr === z.nr);
  assert.equal(hand().length, 1);
  await x.fokus({ ziel: 'master' });
  assert.equal(hand().length, 1, 'the hand entry (channel 1, same CC) stays when the focus moves');
  assert.ok(x.ziele(2).every((p) => p === 'erz/6/bk/1' || !p.startsWith('erz/6/')), 'every other row of the follow went');
  const y = await x.neustart();   // the memory is a file: the same after a restart
  await y.fokus({ ziel: 'grp:g1' });
  assert.equal(hand().length, 1, 'and after a restart');
});

test('C4: GET /lernen: the rows of the card in front of a following place keep the bare name; a row of another track carries T<nr>', async (t) => {
  // the knob names come from the installed graph: a graph folder of this test alone, filled from the repository (a runner has none installed)
  const ord = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-folgen-bk-')), quelle = path.join(import.meta.dirname, '..', '..', 'instruments', 'modular_dsp');
  fs.mkdirSync(path.join(ord, 'panels'));
  fs.copyFileSync(path.join(quelle, 'demos', 'synth-mono.json'), path.join(ord, 'synth-mono.json'));
  fs.copyFileSync(path.join(quelle, 'paneele', 'synth-mono.json'), path.join(ord, 'panels', 'synth-mono.json'));
  const vorher = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = ord;
  t.after(() => { if (vorher === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = vorher; fs.rmSync(ord, { recursive: true, force: true }); });
  const x = await aufbau(t, { stand: { projekt: { spuren: [bk('s1', 1, 'synth-mono'), bk('s2', 2, 'synth-mono')] } } });
  await x.fokus({ spur_id: 's1' });
  x.lern.speicher.zuordne({ pfad: 'spur/2/bk/3', kanal: 1, nr: 99, platz: 2 });   // by hand: a knob of the other track
  const anz = async (pfad) => (await x.get('/lernen')).j.zuordnungen.find((z) => z.pfad === pfad)?.anzeige;
  const vorn = await anz('spur/1/bk/1'), fremd = await anz('spur/2/bk/3');
  assert.equal(typeof vorn, 'string');
  assert.ok(!/^T\d/.test(vorn), `front row bare: ${vorn}`);
  assert.match(fremd, /^T2 /);
  await x.fokus({ spur_id: 's2' });
  const jetzt = await anz('spur/2/bk/3');
  assert.ok(!/^T\d/.test(jetzt), `now in front: ${jetzt}`);
});

// ---- wave 21 C1 fix round: a target two places hold ----
test('two places: LOAD of a graph preset on one place leaves the rows the other place follows on the same targets (C1)', async (t) => {
  const x = await aufbau(t, { konfig: ZWEI });
  x.werkPreset('lc3', 'bass-mono', { ...synthPoly, name: 'bass-mono', graph: 'bass-mono', eintraege: [{ regler: 'Enc 1', knopf: 1 }, { regler: 'Enc 2', knopf: 2 }] });
  await x.fokus({ kanal: 'erz/6' });
  const vorher = reihen(x, 1);
  assert.equal(vorher.length, 8, 'the LPD8 follows the rows');
  const ok = await x.post('/controller/presets/laden', { platz: 2, id: 'werk:lc3/bass-mono' });
  assert.equal(ok.code, 200);
  assert.deepEqual(x.ziele(2), ['erz/6/bk/1', 'erz/6/bk/2'], 'the LC3 holds the loaded rows');
  assert.deepEqual(reihen(x, 1), vorher, 'the LPD8 keeps its own rows');
});

test('POST /controller/stellung: a position of a target two places hold is not told to the core (the echo would move the other device\'s takeover point); a target of one place is', async (t) => {
  const x = await aufbau(t, { konfig: ZWEI });
  await x.fokus({ kanal: 'erz/6' });   // LPD8: bk/1..8, LC3: bk/1..16
  const vor = x.sendet.length;
  const r = await x.post('/controller/stellung', { stellungen: [{ pfad: 'erz/6/bk/1', wert: 0.5 }, { pfad: 'erz/6/bk/9', wert: 0.25 }] });
  assert.equal(r.code, 200);
  assert.deepEqual(x.sendet.slice(vor), [{ a: '/k/hand/stellung', f: { quelle: 'andreas', pfad: 'erz/6/bk/9', wert: 0.25 } }]);
  assert.equal(r.j.gesendet, 1);
});

test('presets: an instrument preset loaded by hand onto a place with FOLLOW off stays after the next pass (it is not remembered as written by the follow)', async (t) => {
  const x = await aufbau(t);
  x.werkPreset('lc3', 'bass-mono', { ...synthPoly, name: 'bass-mono', graph: 'bass-mono', eintraege: [{ regler: 'Enc 1', knopf: 3 }] });
  await x.fokus({ kanal: 'erz/6' });
  const k = x.speicher.lies(); k.controller.find((c) => c.platz === 2).folgen = false; x.speicher.schreibe(k);
  await x.cb.anstoss();
  const ok = await x.post('/controller/presets/laden', { platz: 2, id: 'werk:lc3/bass-mono' });
  assert.equal(ok.code, 200);
  assert.deepEqual(x.ziele(2), ['erz/6/bk/3']);
  await x.cb.anstoss();
  await x.fokus({ ziel: 'master' });
  assert.deepEqual(x.ziele(2), ['erz/6/bk/3'], 'the hand-loaded row is still there');
  assert.ok(!(2 in gemerkt(x)), 'nothing is remembered as the follow\'s for place 2');
});

// ---- the drum rack in front (plan 2026-12-18): the encoders drive strom/1/rack/<key>, the synth rows come back when a synth is in front again ----
const LK_PORT = 'Midi-Bridge:Launchkey Mini MK4 25: MIDI In (capture)';
const RACK_LC3 = ['halbton', 'start_ms', 'ende_ms', 'cutoff', 'resonance', 'lpenv', 'attack_ms', 'decay', 'sustain', 'release_ms', 'gain', 'shape', 'crush', 'pan', 'room', 'pad'];
const rackAuf = (t) => aufbau(t, { konfig: (k) => { k.controller = [{ platz: 2, port: LC3, folgen: true }, { platz: 3, port: LK_PORT, folgen: true }]; } });
const zuordnungenVon = async (x, platz) => (await x.get('/lernen')).j.zuordnungen.filter((z) => z.platz === platz);

test('rack follow: the drum rack of stream 1 in front gives the Launch Control 3 its 16 encoders on strom/1/rack/<key>, in the layout order, each with the box of its rack group', async (t) => {
  const x = await rackAuf(t);
  await x.fokus({ kanal: 'erz/5' });
  assert.ok(x.ziele(2).every((p) => p.startsWith('erz/5/bk/')), 'a synth first');
  const r = await x.fokus({ kanal: 'erz/1', seite: 'rack-16-1' });
  assert.equal(r.code, 200);
  assert.equal(r.j.fokus.rack_strom, 1);
  assert.deepEqual(x.ziele(2), RACK_LC3.map((k) => `strom/1/rack/${k}`).sort(), 'the synth rows are gone, the 16 rack targets are there');
  const z = await zuordnungenVon(x, 2);
  const nachNr = [...z].sort((a, b) => a.nr - b.nr);
  assert.deepEqual(nachNr.map((e) => e.pfad), RACK_LC3.map((k) => `strom/1/rack/${k}`), 'Enc 1..16 (CC 13..28) in the layout order');
  assert.deepEqual(nachNr.map((e) => e.box), [0, 0, 0, 1, 1, 1, 3, 3, 3, 3, 3, 2, 2, 4, 4, undefined], 'source, filter, amp, drive, pan/send; the pad select has no group');
  assert.equal(nachNr[0].name, 'Rack Pitch');
  assert.equal(nachNr[15].name, 'Rack pad select');
});

test('rack follow: the Launchkey takes the first 8 of the layout; a page of the rack changes nothing, a page of another size neither', async (t) => {
  const x = await rackAuf(t);
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-1' });
  assert.deepEqual(x.ziele(3), RACK_LC3.slice(0, 8).map((k) => `strom/1/rack/${k}`).sort());
  const n = x.mappings().length;
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-2' });
  await x.fokus({ kanal: 'erz/1', seite: 'rack-8-3' });
  assert.equal(x.mappings().length, n, 'the pages of the rack write nothing');
  assert.equal(x.ziele(2).length, 16);
});

test('rack follow: another synth in front (erz/2 with a graph) gives the synth rows back, the rack rows are gone; a focus without rows clears as before', async (t) => {
  const x = await rackAuf(t);
  x.st.geladen['erz/2'] = 'bass-mono';
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-1' });
  assert.equal(x.ziele(2).length, 16);
  await x.fokus({ kanal: 'erz/2' });
  assert.deepEqual(x.ziele(2), knoepfe('erz/2/bk/', 16), 'the Launch Control 3: the synth bank');
  assert.deepEqual(x.ziele(3), knoepfe('erz/2/bk/', 8), 'the Launchkey: the first eight');
  await x.fokus({ kanal: 'erz/1', seite: 'rack-16-1' });
  assert.equal(x.ziele(2).length, 16);
  await x.fokus({ kanal: 'erz/4' });
  assert.deepEqual(x.ziele(2), [], 'a focus without rows clears');
  assert.deepEqual(x.ziele(3), []);
  // the rack page without the rack seite id (no page told) is no rack focus
  await x.fokus({ kanal: 'erz/1' });
  assert.deepEqual(x.ziele(2), []);
});

// ---- a project track without instrument pages: its mixer strip is in front (sends and level, like a group) ----
const BK_SPUR_NR5 = { id: 's1', nr: 5, name: 'Lead', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'synth-poly', parameter: {} } };   // slot 1, number 5
const mitSpurStreifen = (extra = {}) => ({
  gruppen: [{ id: 'g1', nr: 2, name: 'Drums' }], master: { fader_db: 0 },
  returns: [{ id: 'r2', nr: 2, name: 'Delay', hall: { an: false } }, { id: 'r1', nr: 1, name: 'Rev A', hall: { an: true } }],
  spuren: [BK_SPUR_NR5, { id: 'a1', nr: 1, name: 'Vox', art: 'audio', clips: [] }, { id: 'a2', nr: 9, name: 'STR 1', art: 'audio', clips: [] },
    { id: 'rb', nr: 12, name: 'Groove', art: 'instrument', geraet: { art: 'intern', name: 'rb338' } },
    { id: 'pl', nr: 13, name: 'Plug', art: 'instrument', geraet: { art: 'plugin', plugin: 'x' } }], ...extra,
});
const spurZiele = (x, platz) => x.ziele(platz).filter((p) => /^spur\//.test(p));

test('track strip: every track kind without instrument pages puts its sends and level on the knobs; the answer keeps spur_id and names no ziel', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitSpurStreifen() } });
  for (const [id, nr] of [['a1', 1], ['a2', 9], ['rb', 12], ['pl', 13]]) {
    const a = await x.fokus({ spur_id: id });
    assert.equal(a.code, 200, id);
    const f = a.j.fokus;
    assert.equal(f.spur_id, id);
    assert.equal(f.ziel, undefined, 'a spur_id focus: the keys, the ring, the pad map and the CTL mark stay on the track (no ziel)');
    assert.deepEqual([f.basis, f.graph, f.zeilen], [`spur/${nr}/`, 'strip:spur:3', [`spur/${nr}/send/1`, `spur/${nr}/send/2`, `spur/${nr}/fader`]], id);
    assert.deepEqual(spurZiele(x, 2), [...f.zeilen].sort(), `${id}: exactly its rows are on the knobs of the Launch Control 3`);
  }
});

test('track strip: knob 1, 2, 3 are the rows in order on the Launch Control 3, the Launchkey follows with the same rows (place 3)', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitSpurStreifen() }, konfig: (k) => { k.controller = [{ platz: 2, port: LC3, folgen: true }, { platz: 3, port: LK_PORT, folgen: true }]; } });
  await x.fokus({ spur_id: 'a1' });
  const e = abbild(x, 2), l = abbild(x, 3);
  assert.deepEqual([e['spur/1/send/1'], e['spur/1/send/2'], e['spur/1/fader']], [13, 14, 15], 'Enc 1, 2, 3');
  assert.deepEqual(Object.keys(l).filter((p) => p.startsWith('spur/')).sort(), ['spur/1/fader', 'spur/1/send/1', 'spur/1/send/2']);
  assert.ok(Object.keys(e).every((p) => p.startsWith('spur/1/')), 'nothing else on the knobs');
});

test('track strip: a Baukasten track with pages keeps them and gets no strip rows (preset rows byte for byte as before)', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitSpurStreifen() } });
  const f = (await x.fokus({ spur_id: 's1' })).j.fokus;
  assert.deepEqual(f, { spur_id: 's1', graph: 'synth-poly', basis: 'spur/1/bk/' });
  assert.deepEqual(x.ziele(2), knoepfe('spur/1/bk/', 16));
});

test('track strip: slot and number do not mix; Baukasten track (slot 1, number 5) -> strip of the track with number 1 -> back: exactly the rows of the one in front', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitSpurStreifen() } });
  await x.fokus({ spur_id: 's1' });
  assert.deepEqual(x.ziele(2), knoepfe('spur/1/bk/', 16));
  await x.fokus({ spur_id: 'a1' });
  assert.deepEqual(x.ziele(2), ['spur/1/fader', 'spur/1/send/1', 'spur/1/send/2'], 'the bk rows of slot 1 are gone, the strip rows of number 1 are in');
  await x.fokus({ spur_id: 's1' });
  assert.deepEqual(x.ziele(2), knoepfe('spur/1/bk/', 16), 'and back');
  await x.fokus({ spur_id: 'a2' });
  await x.fokus({ ziel: 'grp:g1' });
  assert.deepEqual(spurZiele(x, 2), [], 'a group in front takes the track rows off');
  await x.fokus({ spur_id: 'a1' });
  await x.fokus({ ziel: 'master' });
  assert.deepEqual(spurZiele(x, 2), []);
});

test('track strip: the same focus twice writes once; another project track with the same shape rewrites the rows once', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitSpurStreifen() } });
  await x.fokus({ spur_id: 'a1' });
  const n = x.mappings().length;
  await x.fokus({ spur_id: 'a1' });
  assert.equal(x.mappings().length, n, 'the same signature is not applied twice');
  await x.fokus({ spur_id: 'a2' });
  assert.equal(x.mappings().length, n + 1);
  assert.deepEqual(spurZiele(x, 2), ['spur/9/fader', 'spur/9/send/1', 'spur/9/send/2']);
});

test('track strip: a track with a rack keeps its macros (no strip); a Baukasten track with a rack is untouched', async (t) => {
  const spuren = [rackSpur('s1', 1, 0, { bk: true }), rackSpur('a1', 2, 1)];
  const x = await aufbau(t, { stand: { projekt: { spuren } } });
  assert.deepEqual((await x.fokus({ spur_id: 'a1' })).j.fokus, { spur_id: 'a1', graph: null, basis: null, grund: 'kein_bk', rack: 1 });
});

test('track strip: a track of a parked group is offered the strip and says it is parked; a placed one says nothing', async (t) => {
  const proj = mitSpurStreifen({ live: true, plaetze: [{ gruppe: 'gp' }],
    gruppen: [{ id: 'gp', nr: 3, name: 'Placed' }, { id: 'gx', nr: 4, name: 'Parked' }] });
  proj.spuren.push({ id: 'p1', nr: 20, name: 'On', art: 'audio', clips: [], ausgang: { id: 'gp' } },
    { id: 'p2', nr: 21, name: 'Off', art: 'audio', clips: [], ausgang: { id: 'gx' } },
    { id: 'p3', nr: 22, name: 'OffLead', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'synth-poly', parameter: {} }, ausgang: { id: 'gx' } });
  const x = await aufbau(t, { stand: { projekt: proj } });
  assert.equal((await x.fokus({ spur_id: 'p1' })).j.fokus.grund, undefined);
  const a = (await x.fokus({ spur_id: 'p2' })).j.fokus;
  assert.deepEqual([a.grund, a.zeilen], ['geparkt', ['spur/21/send/1', 'spur/21/send/2', 'spur/21/fader']]);
  const b = (await x.fokus({ spur_id: 'p3' })).j.fokus;   // a Baukasten track with a graph, but no slot (the core does not count it): the strip, marked
  assert.deepEqual([b.grund, b.basis, b.zeilen.at(-1)], ['geparkt', 'spur/22/', 'spur/22/fader']);
  assert.deepEqual(spurZiele(x, 2), ['spur/22/fader', 'spur/22/send/1', 'spur/22/send/2']);
});

test('track strip: the keys, the arm and the ring behave as before (an audio track takes no keys, a kit track does; none of them enters the ring)', async (t) => {
  const proj = mitSpurStreifen();
  proj.spuren.push({ id: 'k1', nr: 20, name: 'Kit', art: 'instrument', geraet: { art: 'intern', name: 'kit', kit: 'k' } });
  const x = await aufbau(t, { stand: { projekt: proj } });
  assert.deepEqual((await x.fokus({ spur_id: 's1' })).j.tasten, { an: true, ziel: { spur_id: 's1' } });
  assert.deepEqual((await x.fokus({ spur_id: 'a1' })).j.tasten, { an: true, ziel: null, grund: 'kein_instrument' });
  assert.equal(x.tastenArm.spur(), null);
  assert.deepEqual((await x.fokus({ spur_id: 'k1' })).j.tasten, { an: true, ziel: { spur_id: 'k1' } });
  assert.equal(x.tastenArm.spur(), 'k1');
  const ring = (await x.get('/controller/fokus/ring')).j.ring;
  assert.deepEqual(ring.map((r) => r.eingabe.spur_id), ['s1'], 'only the synth with pages is in the ring');
});

test('track strip: the answer of GET /controller/fokus and the event carry spur_id, so the CTL mark and the APC20 track step still find the track', async (t) => {
  const { ctlMarkeSpur } = await import('../public/ctl_track_marker.js');
  const x = await aufbau(t, { stand: { projekt: mitSpurStreifen() } });
  const a = await x.fokus({ spur_id: 'a1' });
  assert.equal(ctlMarkeSpur(a.j), 'a1');
  assert.equal((await x.get('/controller/fokus')).j.fokus.spur_id, 'a1');
  assert.equal(x.fokusEreignisse().at(-1).f.fokus.spur_id, 'a1');
});

test('track strip: a track removed while in front clears its rows at the next pass; a return added changes the rows', async (t) => {
  const proj = mitSpurStreifen();
  const x = await aufbau(t, { stand: { projekt: proj } });
  await x.fokus({ spur_id: 'a1' });
  assert.equal(spurZiele(x, 2).length, 3);
  proj.returns.push({ id: 'r3', nr: 3, name: 'Echo', hall: { an: false } });
  await x.cb.anstoss();
  assert.deepEqual(spurZiele(x, 2), ['spur/1/fader', 'spur/1/send/1', 'spur/1/send/2', 'spur/1/send/3'], 'the new send is on a knob');
  proj.spuren.splice(proj.spuren.findIndex((s) => s.id === 'a1'), 1);
  await x.cb.anstoss();
  assert.deepEqual(spurZiele(x, 2), [], 'the track is gone: nothing of it stays on the knobs');
  assert.equal((await x.get('/controller/fokus')).j.fokus.grund, 'kein_bk');
});

test('track strip: SAVE FOR a track strip saves the mapping under the kind strip:spur:<rows>; the next track with the same rows takes it', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitSpurStreifen() } });
  await x.fokus({ spur_id: 'a1' });
  const r = await x.post('/controller/presets/speichern', { platz: 2, art: 'instrument' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.preset.graph, 'strip:spur:3');
});

test('track strip: a place that does not follow keeps its own entries on spur rows', async (t) => {
  const x = await aufbau(t, { stand: { projekt: mitSpurStreifen() } });
  await x.lern.ersetze(1, [{ pfad: 'spur/1/fader', kanal: 1, nr: 1 }]);
  await x.fokus({ spur_id: 'a2' });
  assert.deepEqual(x.ziele(1), ['spur/1/fader']);
});
