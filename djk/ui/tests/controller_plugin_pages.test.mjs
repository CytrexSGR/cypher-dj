// ADR 049: a host stage in front gets generated pages: the Launch Control 3 programs and the Launchkey knobs of the plugin, through the existing follow and
// program route. Same harness as controller_launchkey.test.mjs with a fake plugin host (the panel of a recorded ACE Delay).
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
const projekt = () => ({ gruppen: [], returns: [], spuren: [{ id: 's1', nr: 1, name: 'Lead', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'synth-poly', parameter: {} },
  inserts: [{ id: 'h1', art: 'host', slot: 1, an: true, werte: {}, plugin: ACE }, { id: 'h2', art: 'host', slot: 2, an: true, werte: {}, plugin: { ...ACE, uid: 'urn:other', pfad: 'urn:other', name: 'Other' } }] }] });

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
    kennung: (id) => { const i = st.projekt.spuren[0].inserts.find((x) => x.id === id); return i ? { schluessel: `plugin:${i.plugin.format}:${i.plugin.uid}`, slot: i.slot, name: i.plugin.name } : null; },
    panel: async (id) => (st.bereit && id === 'h1' ? pluginPanel(zeilen, ACE, 'ACE Delay').panel : null),
    belegung: (slot, l, id) => belegt.push([slot, l, id]),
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

test('a plugin stage in front: PLAY on the LC3 and the Launchkey, the page assignment goes to the routing, the rows are plug/<slot>/k1..', async (t) => {
  const x = await aufbau(t);
  const a = await x.fokus({ ziel: 'ins:h1' });
  assert.equal(a.code, 200);
  const f = a.j.fokus;
  assert.deepEqual([f.ziel, f.basis, f.zeilen.length, f.zeilen[0]], ['ins:h1', 'plug/1/k', 8, 'plug/1/k1']);
  const lc3 = x.tab(2), lk = x.tab(4);
  // PLAY: feedback, dry/wet, low-pass on Enc 1..3, the Divisor on Btn 1 (a select with 10 steps), all on the rows of the stage
  assert.deepEqual(lc3.filter((z) => z.art !== 'taste').map((z) => z.pfad), ['plug/1/k1', 'plug/1/k2', 'plug/1/k3']);
  const taste = lc3.filter((z) => z.art === 'taste');
  assert.deepEqual(taste.map((z) => [z.pfad, z.stufen]), [['plug/1/k4', 10]]);
  assert.deepEqual(lk.map((z) => z.pfad), ['plug/1/k1', 'plug/1/k2', 'plug/1/k3'], 'the Launchkey knobs are the play knobs');
  assert.deepEqual(a.j.plaetze.filter((p) => p.platz !== 1).map((p) => [p.platz, p.preset, p.programm?.name]), [[2, 'plugin:lc3', 'PLAY'], [4, 'plugin:launchkey-mini-mk4', 'PLAY']]);
  assert.deepEqual(x.belegt.at(-1), [1, [idx('feedback'), idx('drywet'), idx('lpf'), idx('div')], 'h1']);
});

test('Page on the device: the next program is the boxes, the assignment follows; the Launchkey steps with it', async (t) => {
  const x = await aufbau(t);
  await x.fokus({ ziel: 'ins:h1' });
  const r = await x.post('/controller/programm', { platz: 2, schritt: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const p = r.j.plaetze.filter((q) => q.platz !== 1);
  assert.deepEqual(p.map((q) => [q.platz, q.programm.nr, q.programm.von]), [[2, 2, 2], [4, 2, 2]]);
  assert.match(p[0].programm.name, /TIME/);
  const lc3 = x.tab(2);
  assert.ok(lc3.filter((z) => z.art === 'taste').length >= 4, 'the selects and switches of the boxes are on buttons');
  assert.ok(lc3.every((z) => /^plug\/1\/k([1-9]|1[0-6])$/.test(z.pfad)));
  const b = x.belegt.at(-1)[1];
  assert.equal(b.length > 0, true);
  for (const z of lc3) assert.equal(typeof b[Number(z.pfad.split('/k')[1]) - 1], 'number', `${z.pfad} has a parameter`);
  assert.equal(r.j.fokus.graph, 'plugin:lv2:urn:ardour:a-delay');
});

test('leaving the stage takes the assignment back; a stage whose host is not ready, or another plugin, has no rows', async (t) => {
  const x = await aufbau(t);
  await x.fokus({ ziel: 'ins:h1' });
  assert.equal(x.belegt.length, 1);
  await x.fokus({ ziel: 'ins:h2' });
  assert.deepEqual(x.belegt.at(-1), [1, null, undefined], 'taken back from the first stage');
  assert.equal((await x.fokus({ ziel: 'ins:h2' })).j.fokus.grund, 'keine_zeilen');
  assert.deepEqual(x.tab(2), [], 'its knobs drive nothing');
  const y = await aufbau(t, { bereit: false });
  assert.equal((await y.fokus({ ziel: 'ins:h1' })).j.fokus.grund, 'keine_zeilen');
  y.st.bereit = true;
  assert.equal((await y.fokus({ ziel: 'ins:h1' })).j.fokus.graph, 'plugin:lv2:urn:ardour:a-delay', 'asked again once the host is ready');
});

test('routing: the page assignment drives the parameter, a hand-learned knob wins, no assignment drives nothing', async () => {
  const gesendet = [];
  const p = projekt();
  const dep = { projekt: () => p, param: async (id, w) => { gesendet.push([id, w]); return { ok: true }; }, parameter: async () => ({ ok: true, parameter: [] }), setzeRegler: async () => undefined, spielt: () => false, log: () => {} };
  const r = new ReglerWeiterleitung(dep);
  const warte = () => new Promise((ok) => setTimeout(ok, 5));
  r.ereignis('/e/hand', { pfad: 'plug/1/k2', wert: 0.4 }); await warte();
  assert.deepEqual(gesendet, []);
  r.setzeSeitenbelegung(1, [7, 9]);
  r.ereignis('/e/hand', { pfad: 'plug/1/k2', wert: 0.4 }); await warte();
  assert.deepEqual(gesendet, [['h1', { 9: 0.4 }]]);
  p.spuren[0].inserts[0].regler = [null, 3];
  r.ereignis('/e/hand', { pfad: 'plug/1/k2', wert: 0.6 }); await warte();
  assert.deepEqual(gesendet.at(-1), ['h1', { 3: 0.6 }], 'the hand assignment wins');
  r.setzeSeitenbelegung(1, null);
  r.ereignis('/e/hand', { pfad: 'plug/1/k1', wert: 0.1 }); await warte();
  assert.equal(gesendet.length, 2);
});

test('GET /lernen: the rows of a curated plugin carry the box and the fixed family colour of their parameter, and lose them with the focus', async (t) => {
  const { schemaIndex } = await import('../areas/learn/box_farbe.ts');
  const x = await aufbau(t);
  await x.fokus({ ziel: 'ins:h1' });
  const idx = schemaIndex();
  const z = (await x.get('/lernen')).j.zuordnungen.filter((e) => e.platz === 2 && e.pfad.startsWith('plug/1/'));
  const nach = Object.fromEntries(z.map((e) => [e.pfad, e]));
  assert.ok(z.length >= 4);
  const feedback = nach['plug/1/k1'], mix = nach['plug/1/k2'], lpf = nach['plug/1/k3'];
  assert.ok(Number.isInteger(feedback.box) && Number.isInteger(mix.box));
  assert.equal(feedback.box, lpf.box, 'Feedback and Low-pass sit in the same box');
  assert.notEqual(feedback.box, mix.box);
  assert.deepEqual(feedback.farbe, idx.families[feedback.familie].colour.map((c, i) => feedback.farbe[i]), 'the colour is the family colour (shade 0)');
  assert.ok(mix.familie && Array.isArray(mix.farbe) && mix.farbe.length === 3);
  await x.fokus({ ziel: 'ins:h2' });
  assert.deepEqual((await x.get('/lernen')).j.zuordnungen.filter((e) => e.pfad.startsWith('plug/')), []);
});

test('a host that is not ready when the stage comes to the front is asked again by a timer, without a second touch of the focus', async (t) => {
  const x = await aufbau(t, { bereit: false, nochmalMs: 15 });
  assert.equal((await x.fokus({ ziel: 'ins:h1' })).j.fokus.grund, 'keine_zeilen');
  x.st.bereit = true;
  let g = null;
  for (let i = 0; i < 40 && g !== 'plugin:lv2:urn:ardour:a-delay'; i++) { await new Promise((ok) => setTimeout(ok, 15)); g = (await x.get('/controller/fokus')).j.fokus.graph; }
  assert.equal(g, 'plugin:lv2:urn:ardour:a-delay', 'the pages appeared on their own');
  assert.ok(x.tab(2).length > 0, 'and the knobs got their rows');
});

test('the retry stops when the stage leaves the front', async (t) => {
  const x = await aufbau(t, { bereit: false, nochmalMs: 15 });
  await x.fokus({ ziel: 'ins:h1' });
  await x.fokus({ ziel: 'ins:h2' });
  x.st.bereit = true;
  await new Promise((ok) => setTimeout(ok, 80));
  assert.deepEqual(x.tab(2), [], 'the other stage stays without rows');
  assert.equal((await x.get('/controller/fokus')).j.fokus.ziel, 'ins:h2');
});

test('the generated pages of a plugin cannot be saved as a mapping (they would be stored under a plugin key)', async (t) => {
  const x = await aufbau(t);
  await x.fokus({ ziel: 'ins:h1' });
  const r = await x.post('/controller/presets/speichern', { platz: 2, art: 'instrument' });
  assert.equal(r.code, 400, JSON.stringify(r.j));
  assert.match(JSON.stringify(r.j), /generated/);
});

test('no assignment is made while no following place shows a page of the plugin (FOLLOW off on every place)', async (t) => {
  const x = await aufbau(t, { folgen: false });
  const a = await x.fokus({ ziel: 'ins:h1' });
  assert.equal(a.code, 200);
  assert.deepEqual(x.belegt.filter((b) => b[1] !== null), [], 'the rows drive no parameter: no place shows the page');
  assert.deepEqual(x.tab(2), []);
});
