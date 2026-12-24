// node --test tests/graph.test.mjs: /k/graph/frage and /e/graph (INTERFACES section 4.10 and 5.12, Baukasten S16).
// The fake kern holds no graphs, so it reports every graph-capable slot as empty.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fahre } from '../sequences_fast.mjs';
import { arbeitsbestand, sende, erwarte, q } from './help.mjs';
import { SLOTS } from '../graph.mjs';
import { pultPlaces } from '../../pult.ts';

const gruen = (r) => assert.ok(r.ok, r.fehler.join('\n'));
const cfg = { arbeitsbestand: arbeitsbestand() };
const osc = JSON.parse(fs.readFileSync(new URL('../../osc.json', import.meta.url).pathname, 'utf8'));
const SENDS_MIT_GRAPH = 2;   // fx/3 and fx/4
const frage = (id, quelle) => ['/k/graph/frage', 'hs', id, quelle];

test('graph: /k/graph/frage from andreas answers one /e/graph per slot, all empty, then quittung 1 and 3', () => {
  const r = fahre([
    sende(1000, frage(7, 'andreas')),
    erwarte(3000, q(7, 'andreas', 1)),
    erwarte(3000, q(7, 'andreas', 3)),
  ], { cfg });
  gruen(r);
  const g = r.log.filter((m) => m.adresse === '/e/graph');
  assert.equal(g.length, pultPlaces + SENDS_MIT_GRAPH + 1 + 7);   // the place strips, fx/3, fx/4, master, 7 instrument streams
  assert.deepEqual(g.map((m) => m.werte[0]), osc.werte.graph_platz.liste);
  assert.ok(g.every((m) => m.werte[1] === ''));
});

test('graph: a bad quelle gets 6 ausserhalb_bereich and no /e/graph', () => {
  const r = fahre([
    sende(1000, frage(8, 'x')),
    erwarte(3000, q(8, 'x', 6, null, 'ausserhalb_bereich')),
  ], { cfg });
  gruen(r);
  assert.equal(r.log.filter((m) => m.adresse === '/e/graph').length, 0);
});

test('graph: the slot list equals osc.json graph_platz', () => {
  assert.deepEqual(SLOTS, osc.werte.graph_platz.liste);
  assert.equal(SLOTS.length, pultPlaces + SENDS_MIT_GRAPH + 1 + 7);
});

// D4 latency rule of /k/kanal/graph (mirrors core net_erz.cpp): the channel inserts take an effect graph with up to 128 samples of latency (uncompensated),
// the master none; no input node = kein_eingang; unreadable or unknown = pruefung; too much latency = latenz. The mock has no graph files: cfg.graphen is its table.
const graphen = {
  frei: { eingang: true, latenz: 0 }, kurz: { eingang: true, latenz: 23 }, grenze: { eingang: true, latenz: 128 }, lang: { eingang: true, latenz: 129 },
  synth: { eingang: false, latenz: 0 },
};
const laden = (id, kanal, name, quelle = 'andreas') => ['/k/kanal/graph', 'hsss', id, quelle, kanal, name];
const lauf = (kanal, name) => fahre([sende(1000, laden(50, kanal, name)), erwarte(3000, q(50, 'andreas', 3))], { cfg: { ...cfg, graphen } });

test('graph: /k/kanal/graph takes up to 128 samples on every channel insert but the master', () => {
  for (const kanal of ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'fx/3', 'fx/4']) {
    for (const name of ['frei', 'kurz', 'grenze']) {
      const r = lauf(kanal, name);
      gruen(r);
      assert.ok(r.log.some((m) => m.adresse === '/e/graph' && m.werte[0] === kanal && m.werte[1] === name), `${kanal} ${name}: mirror reports the graph`);
    }
  }
  gruen(lauf('master', 'frei'));
});

test('graph: /k/kanal/graph refuses 129 samples everywhere and any latency on the master, reason latenz', () => {
  for (const [kanal, name] of [['deck/1', 'lang'], ['fx/4', 'lang'], ['master', 'kurz'], ['master', 'grenze']]) {
    const r = fahre([sende(1000, laden(51, kanal, name)), erwarte(3000, q(51, 'andreas', 6, null, 'latenz'))], { cfg: { ...cfg, graphen } });
    gruen(r);
    assert.equal(r.log.filter((m) => m.adresse === '/e/graph' && m.werte[1] === name).length, 0, `${kanal} ${name}: nothing mirrored`);
  }
});

test('graph: /k/kanal/graph keeps the other refusals: no input node, unknown graph, bad channel or name', () => {
  const grund = (kanal, name, g) => gruen(fahre([sende(1000, laden(52, kanal, name)), erwarte(3000, q(52, 'andreas', 6, null, g))], { cfg: { ...cfg, graphen } }));
  grund('deck/1', 'synth', 'kein_eingang');
  grund('deck/1', 'unbekannt', 'pruefung');
  grund('erz/2', 'frei', 'ausserhalb_bereich');
  grund('deck/1', 'Gross', 'ausserhalb_bereich');
});

test('graph: an empty name takes the graph off and the mirror says so', () => {
  const r = fahre([sende(1000, laden(53, 'deck/1', 'kurz')), sende(2000, laden(54, 'deck/1', '')), erwarte(4000, q(54, 'andreas', 3))], { cfg: { ...cfg, graphen } });
  gruen(r);
  const g = r.log.filter((m) => m.adresse === '/e/graph' && m.werte[0] === 'deck/1');
  assert.deepEqual(g.map((m) => m.werte[1]), ['kurz', '']);
});
