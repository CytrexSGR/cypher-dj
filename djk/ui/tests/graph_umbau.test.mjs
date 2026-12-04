// Find sound part 2 task 1: pure graph operations on baukasten/2 JSON (project/graph_umbau.ts), on the start graph sem-house-akkord.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wendeAn, graphHash, pruefeOp } from '../project/graph_umbau.ts';

const hier = path.dirname(fileURLToPath(import.meta.url));
const start = () => JSON.parse(fs.readFileSync(
  path.join(hier, '../../instruments/modular_dsp/demos/sem-house-akkord.json'), 'utf8'));
const kanteInto = (g, nach) => g.kanten.find((e) => e.nach === nach);

test('quelle_umlegen moves the filter output to bp', () => {
  const g = start();
  const kopie = structuredClone(g);
  const r = wendeAn(g, [{ op: 'quelle_umlegen', alt: 'filter.aus', neu: 'filter.bp' }]);
  assert.ok(!('fehler' in r));
  assert.equal(kanteInto(r.graph, 'vca.a').von, 'filter.bp');
  assert.deepEqual(g, kopie);
  assert.notEqual(r.graph, g);
});

test('block_einfuegen puts krume before vca.a, then quelle_umlegen still reaches it', () => {
  const g = start();
  const r = wendeAn(g, [
    { op: 'block_einfuegen', vor: 'vca.a', knoten: { id: 'bits', art: 'krume', bits: 6 }, ein: 'x', aus: 'aus' },
  ]);
  assert.ok(!('fehler' in r), JSON.stringify(r));
  assert.equal(kanteInto(r.graph, 'bits.x').von, 'filter.aus');
  assert.equal(kanteInto(r.graph, 'vca.a').von, 'bits.aus');
  assert.equal(r.graph.knoten.find((k) => k.id === 'bits').bits, 6);
  const r2 = wendeAn(r.graph, [{ op: 'quelle_umlegen', alt: 'filter.aus', neu: 'filter.bp' }]);
  assert.ok(!('fehler' in r2));
  assert.equal(kanteInto(r2.graph, 'bits.x').von, 'filter.bp');
});

test('knopf_neu takes the lowest free nr and names it', () => {
  const g = start();
  const r = wendeAn(g, [{ op: 'knopf_neu', id: 'k_a', name: 'Alpha', min: 0, max: 1, nach: 'pegel.b' }]);
  assert.ok(!('fehler' in r), JSON.stringify(r));
  const k = r.graph.knoten.find((n) => n.id === 'k_a');
  assert.equal(k.art, 'regler');
  assert.equal(k.nr, 7);
  assert.equal(r.graph.regler_namen['7'], 'Alpha');
  assert.equal(kanteInto(r.graph, 'pegel.b').von, 'k_a.aus');
  const r2 = wendeAn(r.graph, [{ op: 'knopf_neu', id: 'k_b', name: 'Beta', min: 0, max: 2, log: 1, vorgabe: 0.3, nach: 'p_puls.b' }]);
  assert.ok(!('fehler' in r2), JSON.stringify(r2));
  const k2 = r2.graph.knoten.find((n) => n.id === 'k_b');
  assert.equal(k2.nr, 8);
  assert.equal(k2.log, 1);
  assert.equal(k2.vorgabe, 0.3);
  assert.equal(g.regler_namen['7'], undefined);
});

test('regler_bereich changes every node of the nr', () => {
  const g = start();
  const r = wendeAn(g, [{ op: 'regler_bereich', nr: 3, max: 1 }]);
  assert.ok(!('fehler' in r));
  assert.equal(r.graph.knoten.find((k) => k.id === 'k_form').max, 1);
  assert.equal(g.knoten.find((k) => k.id === 'k_form').max, 0.7);
  const bad = wendeAn(g, [{ op: 'regler_bereich', nr: 9 }]);
  assert.ok('fehler' in bad);
  assert.match(bad.fehler, /9/);
});

test('knoten_wert sets a fixed value', () => {
  const r = wendeAn(start(), [{ op: 'knoten_wert', id: 'env', feld: 'd', wert: 0.4 }]);
  assert.ok(!('fehler' in r));
  assert.equal(r.graph.knoten.find((k) => k.id === 'env').d, 0.4);
  assert.ok('fehler' in wendeAn(start(), [{ op: 'knoten_wert', id: 'nope', feld: 'd', wert: 1 }]));
});

test('refusals', () => {
  const g = start();
  const kopie = structuredClone(g);
  const a = wendeAn(g, [{ op: 'kante_neu', von: 'saege.aus', nach: 'filter.x' }]);
  assert.ok('fehler' in a);
  assert.equal(a.op, 0);
  assert.equal(typeof a.fehler, 'string');
  const b = wendeAn(g, [{ op: 'knoten_neu', knoten: { id: 'vca', art: 'mul' } }]);
  assert.ok('fehler' in b);
  assert.equal(b.op, 0);
  const c = wendeAn(g, [{ op: 'block_einfuegen', vor: 'filter.cutoff2', knoten: { id: 'x1', art: 'krume' }, ein: 'x', aus: 'aus' }]);
  assert.ok('fehler' in c);
  const c2 = wendeAn(g, [{ op: 'block_einfuegen', vor: 'saege.nope', knoten: { id: 'x1', art: 'krume' }, ein: 'x', aus: 'aus' }]);
  assert.ok('fehler' in c2);
  // second op fails: no partial result, index 1
  const d = wendeAn(g, [
    { op: 'knoten_neu', knoten: { id: 'neu1', art: 'mul' } },
    { op: 'quelle_umlegen', alt: 'nirgends.aus', neu: 'filter.bp' },
  ]);
  assert.ok('fehler' in d);
  assert.equal(d.op, 1);
  assert.ok(!('graph' in d));
  assert.deepEqual(g, kopie);
});

test('graphHash ignores the name and node key order', () => {
  const g = start();
  const h = graphHash(g);
  assert.match(h, /^[0-9a-f]{64}$/);
  const g2 = structuredClone(g);
  g2.name = 'other';
  g2.knoten = g2.knoten.map((k) => Object.fromEntries(Object.entries(k).reverse()));
  assert.equal(graphHash(g2), h);
  const g3 = structuredClone(g);
  g3.knoten.find((k) => k.id === 'env').d = 0.26;
  assert.notEqual(graphHash(g3), h);
});

test('pruefeOp refuses unknown fields and ops', () => {
  assert.equal(pruefeOp({ op: 'quelle_umlegen', alt: 'a.b', neu: 'a.c' }), null);
  assert.equal(pruefeOp({ op: 'knoten_neu', knoten: { id: 'a', art: 'mul', b: 2 } }), null);
  assert.ok(pruefeOp({ op: 'quelle_umlegen', alt: 'a.b', neu: 'a.c', extra: 1 }));
  assert.ok(pruefeOp({ op: 'zaubern' }));
  assert.ok(pruefeOp({ op: 'kante_neu', von: 'a.b' }));
  assert.ok(pruefeOp(null));
  assert.ok(pruefeOp({ op: 'regler_bereich', nr: 'x' }));
});
