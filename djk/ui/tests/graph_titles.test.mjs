// The name a person reads for a device: GET /graphen `titel`, one source for the page, the controller screens and the agent hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { listeGraphen, graphTitel } from '../graphs.ts';
import { shortTitle, chipLines, CHIP_LINE, CHIP_LINES, SHORT_MAX, TITLE_MAX } from '../public/device_names.js';
import { stockFolder } from './support/stock_graphs.mjs';

const dir = stockFolder('titles-');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const liste = (d = dir) => listeGraphen(d, { ordner: path.join(d, 'no-sampler-store') }).graphen;
const doppelt = (werte) => [...new Set(werte.filter((w, i) => werte.indexOf(w) !== i))];

test('short title: the leading word Cypher goes, a title that is only that word stays', () => {
  assert.equal(shortTitle('Cypher Space Room'), 'Space Room');
  assert.equal(shortTitle('Tape Dub'), 'Tape Dub');
  assert.equal(shortTitle('Cypher'), 'Cypher');
  assert.equal(shortTitle('Cyphers Drum'), 'Cyphers Drum');
});

test('stock: every graph has a title, no two graphs share one, not even without the word Cypher', () => {
  const g = liste();
  assert.ok(g.length > 150, `the whole stock is listed (${g.length})`);
  for (const x of g) {
    assert.ok(typeof x.titel === 'string' && x.titel.trim() !== '', `${x.name} has no title`);
    assert.ok(x.titel.length <= TITLE_MAX, `${x.name}: "${x.titel}" is longer than ${TITLE_MAX}`);
    assert.ok(shortTitle(x.titel).length <= SHORT_MAX, `${x.name}: "${shortTitle(x.titel)}" is longer than ${SHORT_MAX}`);
    assert.notEqual(x.titel, x.name, `${x.name} shows its file name`);
    assert.doesNotMatch(x.titel, / \(\d+\)$/, `${x.name}: two stock graphs carry one name and were numbered`);
  }
  assert.deepEqual(doppelt(g.map((x) => x.titel.toLowerCase())), [], 'titles used twice');
  assert.deepEqual(doppelt(g.map((x) => shortTitle(x.titel).toLowerCase())), [], 'short titles used twice');
});

test('stock: the name of every effect fits the chip of an effect chain', () => {
  const zuLang = liste().filter((g) => g.art === 'effekt').map((g) => shortTitle(g.titel))
    .filter((t) => { const z = chipLines(t); return z.length > CHIP_LINES || z.some((x) => x.length > CHIP_LINE); });
  assert.deepEqual(zuLang, []);
});

test('the four rooms of Space are told apart', () => {
  const nach = new Map(liste().map((g) => [g.name, g.titel]));
  assert.deepEqual(['fx-space', 'space-raum', 'space-platte', 'space-kammer'].map((n) => shortTitle(nach.get(n))), ['Space', 'Space Room', 'Space Plate', 'Space Chamber']);
});

test('graphTitel gives the listed title for every stock graph, the name itself for an unknown one', () => {
  const falsch = liste().filter((g) => graphTitel(g.name, dir) !== g.titel).map((g) => g.name);
  assert.deepEqual(falsch, []);
  assert.equal(graphTitel('no-such-graph', dir), 'no-such-graph');
  assert.equal(graphTitel('../etc', dir), '../etc');
});

test('a graph the user saved keeps his name; a stock graph that would then share it is numbered', () => {
  const d = stockFolder('titles-own-');
  try {
    const roehre = fs.readFileSync(path.join(d, 'fx-roehre.json'), 'utf8');
    fs.writeFileSync(path.join(d, 'tube.json'), roehre);                 // his own copy, no panel
    fs.writeFileSync(path.join(d, 'my_bass-2.json'), roehre);
    const nach = new Map(liste(d).map((g) => [g.name, g.titel]));
    assert.equal(nach.get('my_bass-2'), 'my_bass-2');
    assert.equal(nach.get('tube'), 'tube');
    assert.equal(nach.get('fx-roehre'), 'Tube (2)');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('generated copies are named from their own data: the impulse response of a Space copy, the slot bank of an Amiga', () => {
  const d = stockFolder('titles-copies-');
  try {
    const kopie = (von, name, titel, label) => {
      fs.copyFileSync(path.join(d, `${von}.json`), path.join(d, `${name}.json`));
      const p = JSON.parse(fs.readFileSync(path.join(d, 'panels', `${von}.json`), 'utf8'));
      p.geraet.graph = name; p.title = titel;
      if (label) p.sections.flatMap((s) => s.controls).find((c) => c.type === 'label').text = label;
      fs.writeFileSync(path.join(d, 'panels', `${name}.json`), JSON.stringify(p));
    };
    kopie('fx-space', 'space-0a1b2c', 'Cypher Space', 'Room: church.wav');
    kopie('fx-space', 'space-0a1b2d', 'Cypher Space', 'Room: church.wav');
    kopie('amiga', 'amiga-0a1b2c', 'Amiga');
    const nach = new Map(liste(d).map((g) => [g.name, g.titel]));
    assert.equal(nach.get('space-0a1b2c'), 'Cypher Space IR · church.wav');
    assert.equal(nach.get('space-0a1b2d'), 'Cypher Space IR · church.wav (2)');
    assert.equal(nach.get('amiga-0a1b2c'), 'Amiga bank 0a1b2c');
    assert.equal(nach.get('fx-space'), 'Cypher Space');
    assert.equal(nach.get('amiga'), 'Amiga');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
