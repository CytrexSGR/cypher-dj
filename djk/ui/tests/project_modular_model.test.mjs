// S17 task 1: the sound snapshot field `baukasten` in the project model. Plan archiv/vor-aufraeumen-2026-12-07:docs/superpowers/plans/2026-11-01-baukasten-s17.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { neuesProjekt, pruefeFehler } from '../project/model.ts';
import { BK_KANAELE, BK_GRAPH_NAME, bkKanalVon, bkDefVonId } from '../project/modular.ts';
import { GRAPH_NAME } from '../graphs.ts';
import { KONSOLE_PLAETZE } from '../graph_platz_table.ts';
import { INSTRUMENT_STROEME } from '../../contract/streams.ts';
import { pultChainExtraSlots, pultChainStrips } from '../../contract/pult.ts';
import { Projekte } from '../project/storage.ts';
import { specProjekt, tmpOrdner } from './support/project.mjs';

const gueltig = () => {
  const p = neuesProjekt('T');
  p.baukasten = [
    { id: 'erz2', graph: 'juno-pad-dyn', regler: [0.5, 0.5, 0.9, 0.5, 0.5, 0.5, 0.5, 0.5] },
    { id: 'deck1', graph: 'fx-bandecho', regler: Array(8).fill(0.5), sha256: 'a'.repeat(64) },
  ];
  return p;
};

test('S17 T1.1 a valid snapshot is accepted', () => {
  assert.equal(pruefeFehler(gueltig()), null);
});

test('S17 T1.2 every refusal from the valid case by one changed field', () => {
  const faelle = [
    ['id with slash', (p) => { p.baukasten[0].id = 'erz/2'; }],
    ['id not in the table', (p) => { p.baukasten[0].id = 'erz4'; }],
    ['empty graph', (p) => { p.baukasten[0].graph = ''; }],
    ['graph with upper case', (p) => { p.baukasten[0].graph = 'Lead'; }],
    ['regler length 7', (p) => { p.baukasten[0].regler = Array(7).fill(0.5); }],
    ['regler value 1.5', (p) => { p.baukasten[0].regler[2] = 1.5; }],
    ['regler value NaN', (p) => { p.baukasten[0].regler[2] = NaN; }],
    ['regler value -0.1', (p) => { p.baukasten[0].regler[0] = -0.1; }],
    ['sha256 xyz', (p) => { p.baukasten[1].sha256 = 'xyz'; }],
    ['duplicate id', (p) => { p.baukasten[1].id = 'erz2'; }],
    ['empty list', (p) => { p.baukasten = []; }],
    ['unknown key', (p) => { p.baukasten[0].extra = 1; }],
    ['not a list', (p) => { p.baukasten = {}; }],
  ];
  for (const [name, mut] of faelle) {
    const p = gueltig(); mut(p);
    const f = pruefeFehler(p);
    assert.match(f ?? '', /baukasten/, `${name} must be refused (got ${f})`);
    assert.equal(pruefeFehler(gueltig()), null, `control for ${name}: valid`);
  }
  const grenzen = gueltig(); grenzen.baukasten[0].regler = [0, 1, 0, 1, 0, 1, 0, 1];
  assert.equal(pruefeFehler(grenzen), null, 'bounds 0 and 1 inclusive');
});

test('S17 T1.4 an old project stays byte-identical through open and save', (t) => {
  const wurzel = tmpOrdner(t);
  const pr = new Projekte(wurzel);
  const { slug } = pr.lege('Alt');
  const datei = path.join(wurzel, slug, 'project.json');
  const b0 = fs.readFileSync(datei);
  const o = pr.oeffne(slug);
  pr.speichere(slug, o.projekt);
  o.verlauf.schliesse();
  assert.ok(fs.readFileSync(datei).equals(b0), 'bytes unchanged');
  assert.equal('baukasten' in JSON.parse(b0.toString()), false);
});

test('S17 T1.5 the BK_KANAELE table', () => {
  const ids = BK_KANAELE.map((d) => d.id);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  for (const d of BK_KANAELE) {
    assert.ok(!d.id.includes('/'), `${d.id} has no slash`);
    assert.equal(bkKanalVon(d.kanal)?.id, d.id); assert.equal(bkDefVonId(d.id)?.kanal, d.kanal);
  }
  // wave 4 lane A (D3): the table derives from the graph slot table (console slots + the instrument streams), no deck/3, deck/4 any more, master present
  assert.deepEqual(BK_KANAELE.filter((d) => !d.regler).map((d) => d.id), [], 'every channel has kern knob rows (fx/3, fx/4, master too)');
  // a plain "save sound" takes every effect chain (all slots of the strips and the master) and the two melodic streams
  assert.deepEqual(BK_KANAELE.filter((d) => d.vorgabe).map((d) => d.kanal), [...pultChainStrips, ...pultChainExtraSlots, 'erz/2', 'erz/3']);
  assert.deepEqual(ids.slice().sort(), ['deck1', 'deck2', 'erz10', 'erz2', 'erz3', 'erz5', 'erz6', 'erz7', 'erz9', 'fx3', 'fx4', 'loops1', 'master', 'pad1', 'pad2', 'place5', 'place6', 'place7', 'place8',
    ...pultChainExtraSlots.map((s) => s.replace('/', ''))].sort());
  assert.deepEqual(BK_KANAELE.map((d) => d.kanal), [...KONSOLE_PLAETZE.map((p) => p.id), ...INSTRUMENT_STROEME.map((n) => `erz/${n}`)], 'one table: the slot table');
  for (const k of ['deck/3', 'deck/4', 'erz/1', 'erz/4', 'bus/1']) assert.equal(bkKanalVon(k), null, k);
  assert.equal(BK_GRAPH_NAME.source, GRAPH_NAME.source, 'the two name rules cannot drift');
  assert.equal(bkKanalVon('erz/4'), null);
});
