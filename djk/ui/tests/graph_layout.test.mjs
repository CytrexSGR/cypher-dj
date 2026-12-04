// Wave 4 (D6): the pure layered layout of the GRAPH view (public/graph/layout.js). No DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutSchichten, BOX } from '../public/graph/layout.js';

const n = (...ids) => ids.map((id) => ({ id }));
const k = (v, nach) => ({ von: v, nach });
const box = (l, id) => l.knoten.find((x) => x.id === id);
const kreuzungen = (l, kanten) => {   // number of crossing edge pairs between neighbouring layers (straight lines between the box centres)
  let z = 0;
  const e = kanten.map((x) => [box(l, x.von), box(l, x.nach)]).filter(([a, c]) => c.schicht === a.schicht + 1);
  for (let i = 0; i < e.length; i++) for (let j = i + 1; j < e.length; j++) {
    const [a, b] = e[i], [c, d] = e[j];
    if (a.schicht === c.schicht && (a.y - c.y) * (b.y - d.y) < 0) z++;
  }
  return z;
};

test('longest path: a node sits one layer right of its deepest predecessor', () => {
  const l = layoutSchichten(n('a', 'b', 'c', 'd'), [k('a', 'b'), k('b', 'c'), k('a', 'c'), k('a', 'd')]);
  assert.deepEqual(['a', 'b', 'c', 'd'].map((i) => box(l, i).schicht), [0, 1, 2, 1], 'c follows b, not a');
  assert.equal(box(l, 'c').x, 2 * (BOX.b + BOX.lueckeX));
  assert.equal(l.breite, 3 * BOX.b + 2 * BOX.lueckeX);
});

test('boxes of one layer do not overlap and every layer is centred on the tallest', () => {
  const l = layoutSchichten(n('a', 'b', 'c', 'd', 'e'), [k('a', 'b'), k('a', 'c'), k('a', 'd'), k('b', 'e')]);
  const s1 = l.knoten.filter((x) => x.schicht === 1).sort((p, q) => p.y - q.y);
  for (let i = 1; i < s1.length; i++) assert.ok(s1[i].y >= s1[i - 1].y + BOX.h + BOX.lueckeY - 1e-9, 'gap kept');
  const a = box(l, 'a');
  assert.equal(a.y + BOX.h / 2, l.hoehe / 2, 'the single source is centred on the three-high layer');
});

test('barycentre pass uncrosses a simple X', () => {
  // sources s1, s2 in this order; t1 listed before t2 but wired crosswise
  const kanten = [k('s1', 't2'), k('s2', 't1')];
  const l = layoutSchichten(n('s1', 's2', 't1', 't2'), kanten);
  assert.equal(kreuzungen(l, kanten), 0);
  assert.ok(box(l, 't2').y < box(l, 't1').y, 't2 moved above t1 to sit next to s1');
});

test('a feedback edge does not break the layering', () => {
  const l = layoutSchichten(n('a', 'b', 'c'), [k('a', 'b'), k('b', 'c'), k('c', 'a')]);
  assert.deepEqual(['a', 'b', 'c'].map((i) => box(l, i).schicht), [0, 1, 2]);
  const lauf = layoutSchichten(n('x', 'y'), [k('x', 'y'), k('y', 'x')]);
  assert.equal(lauf.knoten.length, 2, 'a pure loop still places both');
});

test('unknown ends, self loops and duplicates are ignored; isolated nodes sit in layer 0', () => {
  const l = layoutSchichten(n('a', 'b', 'z'), [k('a', 'b'), k('a', 'b'), k('a', 'a'), k('a', 'nope'), k('nope', 'b')]);
  assert.deepEqual(['a', 'b', 'z'].map((i) => box(l, i).schicht), [0, 1, 0]);
});

test('empty input and determinism', () => {
  assert.deepEqual(layoutSchichten([], []), { knoten: [], breite: 0, hoehe: 0 });
  const kn = n('a', 'b', 'c', 'd', 'e', 'f'), ke = [k('a', 'd'), k('b', 'd'), k('b', 'e'), k('c', 'e'), k('d', 'f'), k('e', 'f')];
  assert.deepEqual(layoutSchichten(kn, ke), layoutSchichten(kn, ke));
});

test('a large graph (271 nodes, 400 edges, deep chain) lays out without recursion trouble', () => {
  const kn = n(...Array.from({ length: 271 }, (_, i) => `n${i}`));
  const ke = [];
  for (let i = 1; i < 271; i++) ke.push(k(`n${i - 1}`, `n${i}`));   // 270 long chain: a recursive walk would be deep
  for (let i = 0; i < 130; i++) ke.push(k(`n${(i * 7) % 271}`, `n${Math.min(270, ((i * 7) % 271) + 3)}`));
  const l = layoutSchichten(kn, ke);
  assert.equal(l.knoten.length, 271);
  assert.equal(box(l, 'n270').schicht, 270);
});
