// ADR 051: the rows of a built-in insert stage (ins/komp/<n>/schwelle, ins/eq/<n>/b3/freq ...) sit in a box with a schema, so /lernen and the controller pages give them the
// family and the fixed colour of that box, like the strip rows of ADR 050. Pure resolver (areas/learn/einfuege_box.ts) plus its wiring into boxVon and stelleVon.
import test from 'node:test';
import assert from 'node:assert/strict';
import { einfuegeStelle } from '../areas/learn/einfuege_box.ts';
import { boxVon } from '../areas/learn/box.ts';
import { stelleVon, boxFarben } from '../areas/learn/box_farbe.ts';

const ctx = { baukasten: { geladen: () => ({}) }, projekt: () => null };

test('a compressor row resolves to the box of its role and the family of that box', () => {
  const r = (p) => einfuegeStelle(p);
  assert.deepEqual([r('ins/komp/1/schwelle')?.schema, r('ins/komp/1/schwelle')?.box], ['ins-komp.curve', 0]);
  assert.deepEqual([r('ins/komp/3/release')?.schema, r('ins/komp/3/release')?.box], ['ins-komp.timing', 1]);
  assert.equal(r('ins/komp/1/sc')?.schema, 'ins-komp.sidechain');
  assert.equal(r('ins/komp/1/an')?.schema, 'ins-komp.out');
  assert.equal(r('ins/komp/1/an')?.graph, 'ins-komp');
});

test('the eight EQ bands are eight boxes of one family: the shade follows the band, capped at the third; the dynamic rows sit in their band', () => {
  assert.deepEqual(['b1', 'b2', 'b3', 'b5', 'b8'].map((b) => einfuegeStelle(`ins/eq/2/${b}/freq`).variante), [0, 1, 2, 2, 2]);
  assert.deepEqual([einfuegeStelle('ins/eq/2/b4/gain').box, einfuegeStelle('ins/eq/2/d4/dyn').box], [3, 3]);
  assert.equal(einfuegeStelle('ins/eq/2/d4/dyn').schema, 'ins-eq.band4');
  assert.equal(einfuegeStelle('ins/eq/2/dyn_attack').schema, 'ins-eq.dynamics');
  assert.equal(einfuegeStelle('ins/eq/2/out').schema, 'ins-eq.out');
});

test('every kind but the Baukasten stage and the rack has boxes; a field no element has resolves to nothing', () => {
  for (const art of ['komp', 'eq', 'saett', 'lim', 'utility', 'gate', 'mb', 'trans', 'bild', 'host']) assert.ok(einfuegeStelle(`ins/${art}/1/an`), art);
  assert.equal(einfuegeStelle('ins/bk/1/k2'), undefined);
  assert.equal(einfuegeStelle('ins/rack/1/m1'), undefined);
  assert.equal(einfuegeStelle('ins/komp/1/nope'), undefined);
  assert.equal(einfuegeStelle('spur/1/fader'), undefined);
  assert.equal(einfuegeStelle('ins/komp/0/an'), undefined);
});

test('boxVon and stelleVon read the insert rows; the colours are the fixed family colours (no row stays white)', () => {
  assert.equal(boxVon(ctx, 'ins/gate/1/hold'), 1);
  const st = stelleVon(ctx, 'ins/mb/1/b2/ratio');
  assert.deepEqual([st.schema, st.variante, st.graph], ['ins-mb.mid', 1, 'ins-mb']);
  const zeilen = ['ins/komp/1/schwelle', 'ins/komp/1/attack', 'ins/komp/1/schp', 'ins/komp/1/mix'].map((pfad) => {
    const s = stelleVon(ctx, pfad);
    return { platz: 2, box: boxVon(ctx, pfad), schema: s.schema, variante: s.variante, graph: s.graph };
  });
  const f = boxFarben(zeilen);
  assert.deepEqual(f.map((x) => x.familie), ['dynamics', 'envelope', 'filter', 'output']);
  assert.deepEqual(f.map((x) => x.farbe), [[127, 64, 64], [0, 127, 0], [127, 0, 0], [0, 102, 127]]);
});
