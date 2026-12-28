// Protected presets (presets/protected/) still go onto the studio: through the real routes (catalogue and apply plan), the real
// store and graph catalogue, onto a track and a channel, without a refusal, and every knob is set. Their sound is checked by the
// Rust test instruments/modular_dsp/tests/preset_guard.rs. No core: the graph folder is a temp folder of this test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json } from '../http/transport.ts';
import { presetsBereich } from '../presets/area.ts';
import { PresetSpeicher, WERK_VORGABE, werkOrdner } from '../presets/store.ts';
import { neuesProjekt, RB_PARAMETER, BK_PARAMETER } from '../project/model.ts';
import { rbNorm } from '../project/rb_mapping.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { INSTRUMENT_STROEME, kanalVonStrom } from '../../contract/streams.ts';
import { ruf } from './support/proj_stack.mjs';

// the graph folder of the "studio": only what this test installs, nothing of this machine
const GRAPHS = fs.mkdtempSync(path.join(os.tmpdir(), 'preset-protected-'));
process.env.CYPHERDJ_BK_ORDNER = GRAPHS;
test.after(() => fs.rmSync(GRAPHS, { recursive: true, force: true }));

const DSP = path.resolve(import.meta.dirname, '..', '..', 'instruments', 'modular_dsp');
const LIST = path.join(WERK_VORGABE, '..', 'protected');
// one file per preset: protected/<device>/<slug>.json
const protectedIds = () => fs.readdirSync(LIST, { recursive: true }).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(LIST, f), 'utf8')).id).sort();
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const RECIPES = new Set(readJson(path.join(DSP, 'demos/recipes/MANIFEST.json')).patches.map((p) => p.datei));
const graphFile = (name) => path.join(DSP, RECIPES.has(`${name}.json`) ? 'demos/recipes' : 'demos', `${name}.json`);
const graphOf = (name) => readJson(graphFile(name));
const nodesOf = (g) => [...g.knoten, ...Object.values(g.makros ?? {}).flatMap((m) => m.knoten)];
// the knobs something listens to (an edge, or a modulation slot): the same rule as the Rust guard
function knobsOf(g, preset) {
  const read = [...(g.modulation ?? []), ...(preset.modulation ?? [])].flatMap((s) => [s.quelle, s.via]).filter(Boolean);
  const edges = [g, ...Object.values(g.makros ?? {})].flatMap((x) => x.kanten ?? []);
  const sources = new Set(edges.map((e) => e.von.split('.')[0]));
  return [...new Set(nodesOf(g).filter((k) => k.art === 'regler'
    && (sources.has(k.id) || read.some((r) => r === `regler:k${k.nr}` || r.split('.')[0] === k.id))).map((k) => k.nr))];
}
const isEffect = (g) => nodesOf(g).some((k) => k.art === 'eingang');
const CHANNEL = kanalVonStrom(INSTRUMENT_STROEME[0]);

/** a project with one instrument track on `geraet` */
function projectWith(geraet) {
  return fuehreListeAus(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'instrument', name: 'Track', geraet }], { quelle: 'andreas' }).projekt;
}
const run = (p, plan) => fuehreListeAus(p, plan.befehle, { quelle: 'andreas' }).projekt;

/** the preset routes on a real router, with `store` as preset store */
async function studio(t, store) {
  const open = { project: null };
  const router = new Router();
  router.melde(presetsBereich({ log: () => {}, quelle: () => 'andreas' }, { speicher: store, projekt: () => open.project,
    graphVon: () => open.loaded }));
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'no_route' });
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  /** POST /presets/anwenden on `project`; a refusal fails with its reason */
  open.apply = async (id, ziel, project, loaded) => {
    open.project = project;
    open.loaded = loaded;
    const r = await ruf(url, 'POST', '/presets/anwenden', { id, ziel, graph_laden: true });
    assert.equal(r.code, 200, `${id}: ${r.j?.fehler} ${r.j?.text ?? ''}`);
    return r.j;
  };
  open.catalogue = async () => (await ruf(url, 'GET', '/presets/katalog')).j;
  return open;
}

async function checkRb338(s, id, preset) {
  const dirty = Object.fromEntries(RB_PARAMETER.map((k) => [k, 0.111]));
  const p = projectWith({ art: 'intern', name: 'rb338', parameter: dirty });
  const plan = await s.apply(id, { art: 'spur', spur_id: p.spuren[0].id }, p);
  assert.deepEqual(plan.uebersprungen, [], id);
  const set = run(p, plan).spuren[0].geraet.parameter;
  for (const k of RB_PARAMETER) {
    assert.ok(k in preset.werte, `${id}: ${k} is not in the preset, the track would keep its own`);
    assert.equal(set[k], rbNorm(k, preset.werte[k]), `${id}: ${k}`);
  }
  // the RB-338 is a plugin: it sits on a track only, a mixer channel has no place for it
}

async function checkModular(s, id, preset) {
  const graph = graphOf(preset.graph);
  const effect = isEffect(graph);
  fs.copyFileSync(graphFile(preset.graph), path.join(GRAPHS, `${preset.graph}.json`));   // as djk-start installs it
  const catalogue = await s.catalogue();
  assert.ok(catalogue[effect ? 'effekte' : 'instrumente'].some((e) => e.graph === preset.graph), `${id}: the studio does not offer ${preset.graph}`);
  // a knob of the graph's `anfang` map (Velocity) that the preset does not carry is not the track's own either: applying the preset puts it back to
  // its start value, on a track by dropping it and on a channel by sending it
  const late = knobsOf(graph, preset).filter((n) => graph.anfang && graph.regler_namen[n] in graph.anfang && !(`knob${n}` in preset.werte));
  const start = (n) => nodesOf(graph).find((k) => k.art === 'regler' && k.nr === n).vorgabe ?? 0.5;
  const knobs = knobsOf(graph, preset).filter((n) => !late.includes(n));
  for (const n of knobs) assert.equal(typeof preset.werte[`knob${n}`], 'number', `${id}: knob ${n} is not in the preset`);
  const asKnobs = (of) => knobs.map((n) => [n, of(n)]);
  const wanted = asKnobs((n) => preset.werte[`knob${n}`]);
  if (effect) {
    const p = projectWith({ art: 'intern', name: 'rb338', parameter: {} });
    const plan = await s.apply(id, { art: 'insert_neu', strang_id: p.spuren[0].id }, p);
    assert.deepEqual(plan.uebersprungen, [], id);
    const stage = run(p, plan).spuren[0].inserts.at(-1);
    assert.deepEqual(asKnobs((n) => stage.werte[`k${n}`]), wanted, id);
  } else {
    const dirty = Object.fromEntries(BK_PARAMETER.map((k) => [k, 0.111]));
    const p = projectWith({ art: 'intern', name: 'bk', graph: preset.graph, parameter: dirty });
    const plan = await s.apply(id, { art: 'spur', spur_id: p.spuren[0].id }, p);
    assert.deepEqual(plan.uebersprungen, [], id);
    const device = run(p, plan).spuren[0].geraet;
    assert.deepEqual(asKnobs((n) => device.parameter[`k${n}`]), wanted, id);
    for (const n of late) assert.equal(device.parameter[`k${n}`], undefined, `${id}: knob ${n} goes back to its start value`);
    assert.deepEqual(device.stifte, preset.stifte, `${id}: pins`);
    assert.deepEqual(device.modulation, preset.modulation, `${id}: modulation`);
  }
  // the channel: an effect graph is loaded there already, an instrument graph comes with the preset
  const plan = await s.apply(id, { art: 'kanal', kanal: CHANNEL }, null, effect ? preset.graph : undefined);
  const sent = new Map(plan.anfragen.map((a) => [a.pfad, a.nach]));
  assert.deepEqual(asKnobs((n) => sent.get(`${CHANNEL}/bk/${n}`)), wanted, id);
  for (const n of late) assert.equal(sent.get(`${CHANNEL}/bk/${n}`), start(n), `${id}: knob ${n} is sent at its start value`);
  // pins and a modulation list have no place on a channel, the plan says so; nothing else may be left out
  assert.deepEqual(plan.uebersprungen, ['stifte', 'modulation'].filter((k) => preset[k]), id);
}

async function check(s, store, id) {
  const [, geraet, slug] = /^werk:([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(id);
  const preset = store.lies('werk', geraet, slug);
  await (geraet === 'rb338' ? checkRb338(s, id, preset) : checkModular(s, id, preset));
}

test('every protected preset goes onto a track and a channel and sets every knob', async (t) => {
  const store = new PresetSpeicher({ nutzer: '/nonexistent-protected' });
  const s = await studio(t, store);
  for (const id of protectedIds()) await check(s, store, id);
});

// the list may be empty: the same check on factory presets of each kind, so it is known to work before the first entry
test('the check itself: an instrument, pins, an effect and an RB-338 preset pass, a preset with a missing knob fails', async (t) => {
  const werk = fs.mkdtempSync(path.join(os.tmpdir(), 'preset-protected-werk-'));
  t.after(() => fs.rmSync(werk, { recursive: true, force: true }));
  const store = new PresetSpeicher({ werk, nutzer: '/nonexistent-protected' });
  const s = await studio(t, store);
  const put = (geraet, slug, change = () => {}) => {
    const j = readJson(path.join(WERK_VORGABE, werkOrdner(geraet), `${slug}.preset.json`));
    change(j);
    fs.mkdirSync(path.join(werk, werkOrdner(geraet)), { recursive: true });
    fs.writeFileSync(path.join(werk, werkOrdner(geraet), `${slug}.preset.json`), JSON.stringify(j));
    return `werk:${geraet}/${slug}`;
  };
  const slugs = (geraet) => fs.readdirSync(path.join(WERK_VORGABE, werkOrdner(geraet)))
    .filter((f) => f.endsWith('.preset.json')).map((f) => f.replace('.preset.json', '')).sort();
  const first = (want) => slugs('baukasten').find((x) => want(readJson(path.join(WERK_VORGABE, 'modular', `${x}.preset.json`))));
  const pins = first((j) => j.stifte && !isEffect(graphOf(j.graph)));
  const effect = first((j) => isEffect(graphOf(j.graph)));
  await check(s, store, put('baukasten', 'bass-acid-acid'));
  await check(s, store, put('baukasten', pins));
  await check(s, store, put('baukasten', effect));
  await check(s, store, put('rb338', slugs('rb338')[0], (j) => { j.werte.tune = 0; }));
  await assert.rejects(check(s, store, put('baukasten', 'bass-acid-acid', (j) => { delete j.werte.knob3; })), /knob 3 is not in the preset/);
  await assert.rejects(check(s, store, put('rb338', slugs('rb338')[0], (j) => { delete j.werte.tune; })), /tune is not in the preset/);
});
