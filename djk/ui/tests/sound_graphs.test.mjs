// Find sound part 2 task 2: hidden round graphs (kr-<12 hex>) and picked devices in the graph folder. Own temp folder, never the studio's.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KR_NAME, schreibeRundenGraph, loescheRundenGraphen, geraetName, schreibeGeraet } from '../project/sound_graphs.ts';
import { GRAPH_NAME } from '../graphs.ts';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEMO = path.join(WURZEL, 'instruments', 'modular_dsp', 'demos', 'sem-house-akkord.json');
const PANEL = path.join(WURZEL, 'instruments', 'modular_dsp', 'paneele', 'sem-house-akkord.json');
const start = () => JSON.parse(fs.readFileSync(DEMO, 'utf8'));

function ordner() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-'));
  fs.copyFileSync(DEMO, path.join(dir, 'sem-house-akkord.json'));
  if (fs.existsSync(PANEL)) { fs.mkdirSync(path.join(dir, 'panels')); fs.copyFileSync(PANEL, path.join(dir, 'panels', 'sem-house-akkord.json')); }
  return dir;
}
const andere = () => { const g = start(); g.knoten.find((k) => k.id === 'pegel').b = 0.3; return g; };

test('round graph is written under a hidden name', () => {
  const dir = ordner();
  const g = andere();
  const name = schreibeRundenGraph(g, dir);
  assert.match(name, KR_NAME);
  const datei = path.join(dir, `${name}.json`);
  assert.equal(JSON.parse(fs.readFileSync(datei, 'utf8')).name, name);
  assert.equal(g.name, 'sem-house-akkord', 'the input object is not changed');
  const m = fs.statSync(datei).mtimeMs;
  fs.utimesSync(datei, new Date(m - 5000), new Date(m - 5000));
  const vorher = fs.statSync(datei).mtimeMs;
  assert.equal(schreibeRundenGraph(andere(), dir), name, 'same content, same name');
  assert.equal(fs.statSync(datei).mtimeMs, vorher, 'second write skipped');
  assert.deepEqual(fs.readdirSync(dir).filter((d) => d.endsWith('.tmp')), []);
  // the name does not depend on the graph's own name field
  assert.equal(schreibeRundenGraph({ ...andere(), name: 'x' }, dir), name);
  assert.notEqual(schreibeRundenGraph(start(), dir), name, 'another structure, another name');
});

test('only round files are deleted', () => {
  const dir = ordner();
  const name = schreibeRundenGraph(andere(), dir);
  loescheRundenGraphen([name, 'sem-house-akkord', '../sem-house-akkord', 'kr-0123456789abc'], dir);
  assert.ok(!fs.existsSync(path.join(dir, `${name}.json`)));
  assert.ok(fs.existsSync(path.join(dir, 'sem-house-akkord.json')));
  loescheRundenGraphen([name], dir);   // a missing file is no error
});

test('device name', () => {
  const g = andere();
  const n = geraetName('sem-house-akkord-a1b2c3', g);
  assert.match(n, /^sem-house-akkord-[0-9a-f]{6}$/);
  assert.ok(n.startsWith('sem-house-akkord-') && n !== 'sem-house-akkord-a1b2c3');
  const lang = geraetName('a'.repeat(32), g);
  assert.ok(lang.length <= 32);
  assert.match(lang, GRAPH_NAME);
  assert.match(lang, /^a{25}-[0-9a-f]{6}$/);
  assert.equal(geraetName('sem-house-akkord', g), n, 'a base with or without a hash suffix gives the same device');
});

test('pick writes graph and panel', () => {
  const dir = ordner();
  const name = schreibeGeraet(andere(), 'sem-house-akkord', dir);
  assert.match(name, /^sem-house-akkord-[0-9a-f]{6}$/);
  const graph = JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));
  assert.equal(graph.name, name);
  const panel = JSON.parse(fs.readFileSync(path.join(dir, 'panels', `${name}.json`), 'utf8'));
  assert.equal(panel.geraet.graph, name);
  assert.equal(panel.format, 'cypherdj-panel/2');
  assert.deepEqual(fs.readdirSync(dir).filter((d) => d.endsWith('.tmp')), []);
  // an existing device is kept as it is; only a missing panel is written
  const datei = path.join(dir, `${name}.json`);
  const text = fs.readFileSync(datei, 'utf8');
  fs.rmSync(path.join(dir, 'panels', `${name}.json`));
  assert.equal(schreibeGeraet(andere(), 'sem-house-akkord', dir), name);
  assert.equal(fs.readFileSync(datei, 'utf8'), text);
  assert.ok(fs.existsSync(path.join(dir, 'panels', `${name}.json`)));
});

test('pick with a new knob falls back to an automatic panel', () => {
  const dir = ordner();
  const g = start();
  g.knoten.push({ id: 'k_neu', art: 'regler', nr: 7, min: 0, max: 1 });
  g.regler_namen['7'] = 'Extra';
  const name = schreibeGeraet(g, 'sem-house-akkord', dir);
  const panel = JSON.parse(fs.readFileSync(path.join(dir, 'panels', `${name}.json`), 'utf8'));
  assert.equal(panel.geraet.graph, name);
  assert.match(JSON.stringify(panel), /"k7"/);
});
