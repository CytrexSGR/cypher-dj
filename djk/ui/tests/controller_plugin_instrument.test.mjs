// ADR 052: the plugin INSTRUMENT of a track in front gets the generated pages of ADR 049 on the rows plugi/<slot>/k1..16 of its instrument host. Same harness as
// controller_plugin_pages.test.mjs (a fake plugin host with the panel of a recorded ACE Delay), the plugin sits on a track `geraet {art: 'wirt', name: 'plugin'}`.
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
import { pluginPanel } from '../plugins/plugin_panel_build.ts';
import { ReglerWeiterleitung } from '../plugins/controls_weiterleitung.ts';
import { zeilenAus } from './helpers/plugin_fixture_lines.mjs';
import { ruf } from './support/proj_stack.mjs';

const LK = 'Midi-Bridge:Launchkey Mini MK4 25: MIDI In (capture)', LC3 = 'Midi-Bridge:LC3: MIDI 1 (capture)', LPD = 'Midi-Bridge:LPD8: MIDI 1 (capture)';
const ACE = { format: 'lv2', pfad: 'urn:ardour:a-delay', uid: 'urn:ardour:a-delay', name: 'ACE Delay' };
const fixture = JSON.parse(fs.readFileSync(new URL('../../hosts/carla/tests/data/plugins_beschreibung/ace-delay.json', import.meta.url), 'utf8'));
const zeilen = zeilenAus(fixture);
const idx = (s) => zeilen.find((r) => r.symbol === s).index;
const projekt = () => ({ gruppen: [], returns: [{ id: 'r1', nr: 1, name: 'Hall' }], spuren: [
  { id: 'p1', nr: 1, name: 'Keys', art: 'instrument', geraet: { art: 'wirt', name: 'plugin', slot: 1, plugin: ACE }, inserts: [] },
  { id: 'p2', nr: 2, name: 'Pad', art: 'instrument', geraet: { art: 'wirt', name: 'plugin', slot: 2, plugin: { ...ACE, uid: 'urn:other', pfad: 'urn:other', name: 'Other' } }, inserts: [] },
  { id: 's3', nr: 3, name: 'Drums', art: 'audio', geraet: null, inserts: [] }] });

async function aufbau(t, o = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-ctl-plug-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const konfigPfad = path.join(d, 'geraete.json'), ordner = path.join(d, 'controller'), werk = path.join(d, 'werk');
  const speicher = new GeraeteSpeicher(konfigPfad);
  speicher.schreibe({ ...standard(), midi: { profil: null, port: LPD, frei_fuer_cypher: false }, controller: [{ platz: 2, port: LC3, folgen: o.folgen !== false }, { platz: 4, port: LK, folgen: o.folgen !== false }] });
  const st = { projekt: projekt(), bereit: o.bereit !== false };
  const belegt = [];
  const ctx = { sende: () => 1, warteQuittung: async () => ({ status: 3, grund: '' }), quelle: () => 'andreas', kiGestoppt: () => false,
    verteile: () => {}, log: () => {}, baukasten: { geladen: () => ({}) }, projekt: () => st.projekt };
  const lern = lernenBereich(ctx, { ordner, geraeteKonfig: konfigPfad, zeit: { setzen: () => ({}), loeschen: () => {} } });
  lern.ereignis('/zustand/ein', { verbunden: 0x200 });
  const pluginSeiten = {
    kennung: () => null, panel: async () => null, belegung: () => {},
    kennungSpur: (id) => { const g = st.projekt.spuren.find((x) => x.id === id)?.geraet; return g?.plugin ? { schluessel: `plugin:${g.plugin.format}:${g.plugin.uid}`, slot: g.slot, name: g.plugin.name } : null; },
    panelSpur: async (id) => (st.bereit && id === 'p1' ? pluginPanel(zeilen, ACE, 'ACE Delay').panel : null),
    zeilenSpur: (id) => (id === 'p1' ? zeilen : null),
    belegungSpur: (slot, l, id) => belegt.push([slot, l, id]),
  };
  const cb = controllerBereich(ctx, lern, { geraeteKonfig: konfigPfad, werk, tasten: neuerTastenArm(), pluginSeiten, pluginNochmalMs: o.nochmalMs });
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
  const tab = (platz) => lern.speicher.lies().zuordnungen.filter((z) => z.platz === platz).sort((a, b) => a.nr - b.nr);
  return { st, belegt, ctx, tab, get: (p) => ruf(url, 'GET', p), fokus: (b) => ruf(url, 'POST', '/controller/fokus', b), post: (p, b) => ruf(url, 'POST', p, b) };
}

test('a plugin instrument track in front: PLAY on the LC3 and the Launchkey, the assignment goes to the routing, the rows are plugi/<slot>/k1..', async (t) => {
  const x = await aufbau(t);
  const a = await x.fokus({ spur_id: 'p1' });
  assert.equal(a.code, 200);
  const f = a.j.fokus;
  assert.deepEqual([f.spur_id, f.ziel, f.basis, f.zeilen.length, f.zeilen[0], f.graph], ['p1', undefined, 'plugi/1/k', 8, 'plugi/1/k1', 'plugin:lv2:urn:ardour:a-delay']);
  const lc3 = x.tab(2), lk = x.tab(4);
  assert.deepEqual(lc3.filter((z) => z.art !== 'taste').map((z) => z.pfad), ['plugi/1/k1', 'plugi/1/k2', 'plugi/1/k3']);
  assert.deepEqual(lc3.filter((z) => z.art === 'taste').map((z) => [z.pfad, z.stufen]), [['plugi/1/k4', 10]]);
  assert.deepEqual(lk.map((z) => z.pfad), ['plugi/1/k1', 'plugi/1/k2', 'plugi/1/k3'], 'the Launchkey knobs are the play knobs');
  assert.deepEqual(x.belegt.at(-1), [1, [idx('feedback'), idx('drywet'), idx('lpf'), idx('div')], 'p1']);
});

test('the next program is the boxes and the assignment follows; leaving the track takes it back', async (t) => {
  const x = await aufbau(t);
  await x.fokus({ spur_id: 'p1' });
  const r = await x.post('/controller/programm', { platz: 2, schritt: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.match(r.j.plaetze.find((q) => q.platz === 2).programm.name, /TIME/);
  assert.ok(x.tab(2).every((z) => /^plugi\/1\/k([1-9]|1[0-6])$/.test(z.pfad)));
  assert.equal(x.belegt.at(-1)[2], 'p1');
  await x.fokus({ spur_id: 's3' });
  assert.deepEqual(x.belegt.at(-1), [1, null, 'p1'], 'taken back');
  assert.ok(x.tab(2).every((z) => z.pfad.startsWith('spur/3/')), 'a track without a plugin has its strip');
});

test('a plugin instrument whose host is not ready has the strip of the track, then the pages once it is ready (timer)', async (t) => {
  const x = await aufbau(t, { bereit: false, nochmalMs: 15 });
  const a = await x.fokus({ spur_id: 'p1' });
  assert.equal(a.j.fokus.basis, 'spur/1/');
  x.st.bereit = true;
  let g = null;
  for (let i = 0; i < 40 && g !== 'plugin:lv2:urn:ardour:a-delay'; i++) { await new Promise((ok) => setTimeout(ok, 15)); g = (await x.get('/controller/fokus')).j.fokus.graph; }
  assert.equal(g, 'plugin:lv2:urn:ardour:a-delay', 'the pages appeared on their own');
  assert.equal((await x.get('/controller/fokus')).j.fokus.spur_id, 'p1', 'still told as the track');
  assert.ok(x.tab(2).every((z) => z.pfad.startsWith('plugi/1/')));
});

test('another plugin on a track whose host is not running has no pages: the strip, nothing assigned', async (t) => {
  const x = await aufbau(t);
  assert.equal((await x.fokus({ spur_id: 'p2' })).j.fokus.basis, 'spur/2/');
  assert.deepEqual(x.belegt, []);
});

test('GET /lernen: the plugi rows carry the box and the family colour, and lose them with the focus', async (t) => {
  const x = await aufbau(t);
  await x.fokus({ spur_id: 'p1' });
  const z = (await x.get('/lernen')).j.zuordnungen.filter((e) => e.platz === 2 && e.pfad.startsWith('plugi/1/'));
  const nach = Object.fromEntries(z.map((e) => [e.pfad, e]));
  assert.ok(z.length >= 4);
  assert.equal(nach['plugi/1/k1'].box, nach['plugi/1/k3'].box, 'Feedback and Low-pass sit in the same box');
  assert.notEqual(nach['plugi/1/k1'].box, nach['plugi/1/k2'].box);
  assert.ok(nach['plugi/1/k1'].familie && nach['plugi/1/k1'].farbe.length === 3);
  await x.fokus({ spur_id: 's3' });
  assert.deepEqual((await x.get('/lernen')).j.zuordnungen.filter((e) => e.pfad.startsWith('plugi/')), []);
});

test('routing: the page assignment drives the parameter of the track, no assignment or a moved track drives nothing', async () => {
  const gesendet = [];
  const p = projekt();
  const dep = { projekt: () => p, param: async () => ({ ok: true }), parameter: async () => ({ ok: true, parameter: [] }), setzeRegler: async () => undefined, spielt: () => false, log: () => {},
    paramSpur: async (id, w, ab) => { gesendet.push([id, w, ab]); return { ok: true }; } };
  const r = new ReglerWeiterleitung(dep);
  const warte = () => new Promise((ok) => setTimeout(ok, 5));
  r.ereignis('/e/hand', { pfad: 'plugi/1/k2', wert: 0.4 }); await warte();
  assert.deepEqual(gesendet, []);
  r.setzeSeitenbelegungSpur(1, 'p1', [7, 9]);
  r.ereignis('/e/hand', { pfad: 'plugi/1/k2', wert: 0.4 }); await warte();
  r.ereignis('/e/hand', { pfad: 'plugi/1/k3', wert: 0.4 }); await warte();   // a row without a parameter
  r.ereignis('/e/hand', { pfad: 'plugi/2/k2', wert: 0.4 }); await warte();   // another host slot
  assert.deepEqual(gesendet, [['p1', { 9: 0.4 }, 1]], 'the described mapping (abbildung 1)');
  p.spuren[0].geraet.slot = 2;   // the track left the slot: the stale assignment drives nothing
  r.ereignis('/e/hand', { pfad: 'plugi/1/k2', wert: 0.5 }); await warte();
  assert.equal(gesendet.length, 1);
  p.spuren[0].geraet.slot = 1;
  r.setzeSeitenbelegungSpur(1, 'p2', null);   // another track's take-back does not drop it
  r.ereignis('/e/hand', { pfad: 'plugi/1/k2', wert: 0.6 }); await warte();
  assert.equal(gesendet.length, 2);
  r.setzeSeitenbelegungSpur(1, 'p1', null);
  r.ereignis('/e/hand', { pfad: 'plugi/1/k2', wert: 0.7 }); await warte();
  assert.equal(gesendet.length, 2);
});

test('routing: the pickup sets the rows to the position of the plugin, a stage row is not touched', async () => {
  const gesetzt = [];
  const p = projekt();
  const dep = { projekt: () => p, param: async () => ({ ok: true }), parameter: async () => ({ ok: true, parameter: [] }), setzeRegler: async (pf, w) => { gesetzt.push([pf, w]); }, spielt: () => false, log: () => {},
    paramSpur: async () => ({ ok: true }), parameterSpur: async () => ({ ok: true, parameter: [{ index: 7, wert: 0.2, position: 0.3 }, { index: 9, wert: 0.8 }] }) };
  const r = new ReglerWeiterleitung(dep);
  r.setzeSeitenbelegungSpur(1, 'p1', [7, 9, null]);
  await r.pickupSpur('p1');
  assert.deepEqual(gesetzt.sort(), [['plugi/1/k1', 0.3], ['plugi/1/k2', 0.8]]);
});

test('plugin_stellen: plug and plugi keep their own boxes', async () => {
  const { setzePluginStellen, pluginStelle } = await import('../areas/learn/plugin_stellen.ts');
  setzePluginStellen(1, [{ box: 3, variante: 0, graph: 'g' }]);
  setzePluginStellen(1, [{ box: 5, variante: 0, graph: 'g' }], 'plugi');
  assert.deepEqual([pluginStelle('plug/1/k1')?.box, pluginStelle('plugi/1/k1')?.box, pluginStelle('plugi/3/k1')], [3, 5, undefined]);
  setzePluginStellen(1, null, 'plugi');
  assert.equal(pluginStelle('plugi/1/k1'), undefined);
  assert.equal(pluginStelle('plug/1/k1')?.box, 3);
  setzePluginStellen(1, null);
});
