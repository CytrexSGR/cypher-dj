// The fixed colour of a box (ADR 047) in GET /lernen: schemaIndexe (pure), boxFarben (family colour; the shade is the rank of the box among its family in the panel, so one box has one colour), the index file, the index file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { schemaIndex, schattiert, schemaIndexe, variantenIndexe, boxFarben, familieVon, schemaVon, stelleVon, panelSchemata } from '../areas/learn/box_farbe.ts';

const IDX = { shades: [1, 0.5, 0.25], families: { filter: { colour: [127, 0, 0], title: 'Filter' }, source: { colour: [127, 102, 0], title: 'Source' }, eq: { colour: [127, 127, 127], title: 'EQ' } }, schemas: { filter: 'filter', 'rawline.filter': 'filter', 'rawline.tone': 'source', eq: 'eq' } };

test('schattiert: factor per variant, rounded half up, the last factor holds for more boxes', () => {
  assert.deepEqual(schattiert([127, 51, 0], 0, [1, 0.5, 0.25]), [127, 51, 0]);
  assert.deepEqual(schattiert([127, 51, 0], 1, [1, 0.5, 0.25]), [64, 26, 0]);   // 63.5 and 25.5 round up, like Python farbe_schattiert
  assert.deepEqual(schattiert([127, 51, 0], 2, [1, 0.5, 0.25]), [32, 13, 0]);
  assert.deepEqual(schattiert([127, 51, 0], 7, [1, 0.5, 0.25]), [32, 13, 0]);
  assert.deepEqual(schattiert([50, 50, 50], 2, [1, 0.5, 0.25]), [13, 13, 13]);  // 12.5
});

test('schemaIndexe: the schema of the section a knob sits in, xy binds both axes, sections without schema give nothing', () => {
  const p = { format: 'cypherdj-panel/2', sections: [
    { id: 'a', schema: 'filter', controls: [{ id: 'c1', type: 'knob', bind: { param: 'k1' } }, { id: 'c2', type: 'knob', bind: { param: 'k2' } }] },
    { id: 'b', schema: 'rawline.tone', controls: [{ id: 'xy', type: 'xy', bind: { x: { param: 'k3' }, y: { param: 'k4' } } }] },
    { id: 'c', controls: [{ id: 'c5', type: 'knob', bind: { param: 'k5' } }] },
    { id: 'd', schema: 'eq', controls: [{ id: 'c1b', type: 'knob', bind: { param: 'k1' } }] }] };
  assert.deepEqual(schemaIndexe(p), { 1: 'filter', 2: 'filter', 3: 'rawline.tone', 4: 'rawline.tone' });
  assert.deepEqual(schemaIndexe(null), {});
  assert.deepEqual(schemaIndexe({ sections: 5 }), {});
});

test('boxFarben: one colour per family, the second box of a family at one place is darker, other places count separately', () => {
  const r = boxFarben([
    { platz: 1, box: 0, schema: 'filter' },
    { platz: 1, box: 0, schema: 'rawline.filter' },       // same box, same family: same shade
    { platz: 1, box: 4, schema: 'filter' },               // second filter box at the place
    { platz: 1, box: 2, schema: 'rawline.tone' },
    { platz: 2, box: 4, schema: 'filter' },               // other place: first of its family again
  ], IDX);
  assert.deepEqual(r[0], { familie: 'filter', farbe: [127, 0, 0] });
  assert.deepEqual(r[1], r[0]);
  assert.deepEqual(r[2], { familie: 'filter', farbe: [64, 0, 0] });
  assert.deepEqual(r[3], { familie: 'source', farbe: [127, 102, 0] });
  assert.deepEqual(r[4], { familie: 'filter', farbe: [127, 0, 0] });
});

test('boxFarben: no schema, no box, an unknown schema or no index gives nothing (rank rule as before)', () => {
  const e = [{ platz: 1, box: 0 }, { platz: 1, schema: 'filter' }, { platz: 1, box: 1, schema: 'nope' }, { platz: 1, box: -1, schema: 'filter' }];
  assert.deepEqual(boxFarben(e, IDX), [undefined, undefined, undefined, undefined]);
  assert.deepEqual(boxFarben([{ platz: 1, box: 0, schema: 'filter' }], null), [undefined]);
});

test('the shipped index: every schema has a family with a colour of 0..127, the three machines resolve', () => {
  const idx = schemaIndex();
  assert.ok(idx, 'schemas/index.json is read');
  for (const [id, fam] of Object.entries(idx.schemas)) {
    assert.ok(idx.families[fam], `${id} -> ${fam}`);
    for (const c of idx.families[fam].colour) assert.ok(Number.isInteger(c) && c >= 0 && c <= 127);
  }
  assert.equal(familieVon('rawline.filter', idx), 'filter');
  assert.equal(familieVon('nope', idx), undefined);
  assert.equal(familieVon(undefined, idx), undefined);
});

test('the shipped panels: every section of the three voice panels has a schema the index knows', () => {
  const idx = schemaIndex();
  for (const n of ['rawline-stimme', 'lowline-stimme', 'takt-stimme']) {
    const p = JSON.parse(fs.readFileSync(new URL(`../../instruments/modular_dsp/paneele/${n}.json`, import.meta.url), 'utf8'));
    for (const s of p.sections) assert.ok(idx.schemas[s.schema], `${n} ${s.id}: ${s.schema}`);
    const m = schemaIndexe(p);
    assert.ok(Object.keys(m).length > 20, `${n}: knobs mapped`);
    for (const schema of Object.values(m)) assert.ok(familieVon(schema, idx));
  }
});

test('schemaVon: channel and track path via the graph panel, a changed panel is followed, no schema or no graph gives none', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-farbe-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.mkdirSync(path.join(d, 'panels'));
  fs.writeFileSync(path.join(d, 'g.json'), JSON.stringify({ format: 'baukasten/2', name: 'g', stimmen: 1, regler_namen: { 1: 'A' }, knoten: [{ id: 'n', art: 'note' }, { id: 'r1', art: 'regler', nr: 1, min: 0, max: 1 }, { id: 'r2', art: 'regler', nr: 2, min: 0, max: 1 }, { id: 'o', art: 'ausgang' }], kanten: [] }));
  const panel = (sections) => fs.writeFileSync(path.join(d, 'panels', 'g.json'), JSON.stringify({ format: 'cypherdj-panel/2', geraet: { art: 'bk', graph: 'g' }, sections }));
  const knob = (id, k) => ({ id, type: 'knob', bind: { param: `k${k}` } });
  panel([{ id: 'a', schema: 'rawline.filter', controls: [knob('c1', 1)] }, { id: 'b', controls: [knob('c2', 2)] }]);
  const projekt = { spuren: [{ id: 's1', name: 'Lead', nr: 1, geraet: { art: 'intern', name: 'bk', graph: 'g' } }] };
  const ctx = { baukasten: { geladen: () => ({ 'erz/5': 'g' }) }, projekt: () => projekt };
  assert.equal(schemaVon(ctx, 'erz/5/bk/1', d), 'rawline.filter');
  assert.equal(schemaVon(ctx, 'spur/1/bk/1', d), 'rawline.filter');
  assert.equal(schemaVon(ctx, 'erz/5/bk/2', d), undefined, 'a section without schema');
  assert.equal(schemaVon(ctx, 'erz/6/bk/1', d), undefined, 'no graph on the channel');
  assert.equal(schemaVon(ctx, 'deck/1/filter', d), undefined);
  assert.deepEqual(panelSchemata('../x', d), {});
  const spaeter = new Date(Date.now() + 5000);
  panel([{ id: 'a', schema: 'rawline.echo', controls: [knob('c1', 1)] }]);
  fs.utimesSync(path.join(d, 'panels', 'g.json'), spaeter, spaeter);
  assert.equal(schemaVon(ctx, 'erz/5/bk/1', d), 'rawline.echo');
});

test('variantenIndexe: the shade of a box is its rank among the sections of the same family in the panel, not what a place drives', () => {
  const k = (n) => ({ id: `c${n}`, type: 'knob', bind: { param: `k${n}` } });
  const p = { format: 'cypherdj-panel/2', sections: [
    { id: 'f', schema: 'rawline.filter', controls: [k(1)] },
    { id: 'm1', schema: 'eq', controls: [k(2)] },
    { id: 'f2', schema: 'filter', controls: [k(3), k(4)] },      // a second box of the filter family
    { id: 'm2', schema: 'eq', controls: [k(5), k(2)] },          // k2 is bound in the first eq box already
    { id: 'x', controls: [k(6)] }] };
  assert.deepEqual(variantenIndexe(p, IDX), { 1: 0, 2: 0, 3: 1, 4: 1, 5: 1 });
  assert.deepEqual(variantenIndexe(null, IDX), {});
  assert.deepEqual(variantenIndexe(p, null), {});
});

test('boxFarben with a variante: one box has one colour whatever else the place drives', () => {
  const alleine = boxFarben([{ platz: 1, box: 6, schema: 'filter', variante: 1, graph: 'g' }], IDX);
  const zusammen = boxFarben([{ platz: 1, box: 2, schema: 'filter', variante: 0, graph: 'g' }, { platz: 1, box: 6, schema: 'filter', variante: 1, graph: 'g' }], IDX);
  assert.deepEqual(alleine[0], { familie: 'filter', farbe: [64, 0, 0] }, 'the second filter box of its panel is the half shade also alone at a place');
  assert.deepEqual(zusammen[1], alleine[0]);
  assert.deepEqual(zusammen[0], { familie: 'filter', farbe: [127, 0, 0] });
});

test('boxFarben: boxes of two graphs with the same variante at one place take different shades, at most the darkest is shared', () => {
  const e = (graph, box, variante) => ({ platz: 1, box, schema: 'filter', variante, graph });
  const r = boxFarben([e('a', 0, 0), e('b', 0, 0), e('c', 0, 0), e('d', 0, 0)], IDX);
  assert.deepEqual(r.map((x) => x.farbe), [[127, 0, 0], [64, 0, 0], [32, 0, 0], [32, 0, 0]]);
  const andererPlatz = boxFarben([e('a', 0, 0), { ...e('b', 0, 0), platz: 2 }], IDX);
  assert.deepEqual(andererPlatz.map((x) => x.farbe), [[127, 0, 0], [127, 0, 0]], 'places count separately');
});

test('stelleVon and a TAKT sample graph: tk-<cutid> with a frozen panel copy without schemas reads like the shipped takt-stimme panel', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-farbe-tk-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.mkdirSync(path.join(d, 'panels'));
  const graph = (n) => fs.writeFileSync(path.join(d, `${n}.json`), JSON.stringify({ format: 'baukasten/2', name: n, stimmen: 1, regler_namen: { 1: 'A' }, knoten: [{ id: 'n', art: 'note' }, { id: 'r1', art: 'regler', nr: 1, min: 0, max: 1 }, { id: 'o', art: 'ausgang' }], kanten: [] }));
  const knob = (id, k) => ({ id, type: 'knob', bind: { param: `k${k}` } });
  const taktPanel = JSON.parse(fs.readFileSync(new URL('../../instruments/modular_dsp/paneele/takt-stimme.json', import.meta.url), 'utf8'));
  const filterBox = taktPanel.sections.find((s) => s.schema === 'takt.filter');
  const filterKnopf = /^k(\d+)$/.exec(filterBox.controls[0].bind.param)[1];
  graph('tk-kick-38f7');
  fs.writeFileSync(path.join(d, 'panels', 'tk-kick-38f7.json'), JSON.stringify({ format: 'cypherdj-panel/2', geraet: { art: 'bk', graph: 'tk-kick-38f7' }, sections: [{ id: 'a', controls: [knob('c1', 1)] }] }));
  const ctx = { baukasten: { geladen: () => ({ 'erz/5': 'tk-kick-38f7' }) }, projekt: () => ({ spuren: [] }) };
  assert.equal(schemaVon(ctx, `erz/5/bk/${filterKnopf}`, d), 'takt.filter', 'the frozen copy has no schema: the shipped TAKT panel decides');
  const lfo2 = taktPanel.sections.filter((s) => s.schema === 'takt.lfo' || /lfo/.test(s.schema));
  assert.ok(lfo2.length >= 2, 'the TAKT panel has several LFO boxes');
  const knopfVon = (sec) => /^k(\d+)$/.exec(sec.controls[0].bind.param)[1];
  assert.equal(stelleVon(ctx, `erz/5/bk/${knopfVon(lfo2[1])}`, d).variante, 1, 'LFO 2 is the second box of its family wherever it is driven');
  assert.equal(stelleVon(ctx, `erz/5/bk/${knopfVon(lfo2[2])}`, d).variante, 2);
  assert.equal(stelleVon(ctx, `erz/5/bk/${knopfVon(lfo2[2])}`, d).graph, 'tk-kick-38f7');
  // a tk panel that already has schemas keeps its own
  fs.writeFileSync(path.join(d, 'panels', 'tk-kick-38f7.json'), JSON.stringify({ format: 'cypherdj-panel/2', geraet: { art: 'bk', graph: 'tk-kick-38f7' }, sections: [{ id: 'a', schema: 'rawline.echo', controls: [knob('c1', 1)] }] }));
  const spaeter = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(d, 'panels', 'tk-kick-38f7.json'), spaeter, spaeter);
  assert.equal(schemaVon(ctx, 'erz/5/bk/1', d), 'rawline.echo');
});

test('stelleVon + boxFarben as GET /lernen composes them: Mod 2 of the shipped RAWLINE panel is the half shade alone and with Mod 1 at the place', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-farbe-rw-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.mkdirSync(path.join(d, 'panels'));
  const panel = JSON.parse(fs.readFileSync(new URL('../../instruments/modular_dsp/paneele/rawline-stimme.json', import.meta.url), 'utf8'));
  const g = JSON.parse(fs.readFileSync(new URL('../../instruments/modular_dsp/demos/rawline-stimme.json', import.meta.url), 'utf8'));
  fs.writeFileSync(path.join(d, 'rawline-stimme.json'), JSON.stringify(g));
  fs.writeFileSync(path.join(d, 'panels', 'rawline-stimme.json'), JSON.stringify(panel));
  const ctx = { baukasten: { geladen: () => ({ 'erz/5': 'rawline-stimme' }) }, projekt: () => ({ spuren: [] }) };
  const knopfVon = (id) => /^k(\d+)$/.exec(panel.sections.find((s) => s.id === id).controls.find((c) => c.bind?.param).bind.param)[1];
  const m1 = `erz/5/bk/${knopfVon('mod1')}`, m2 = `erz/5/bk/${knopfVon('mod2')}`;
  const eintrag = (platz, box, pfad) => { const st = stelleVon(ctx, pfad, d); return { platz, box, schema: st?.schema, variante: st?.variante, graph: st?.graph }; };
  const alleine = boxFarben([eintrag(1, 7, m2)]);
  const zusammen = boxFarben([eintrag(1, 6, m1), eintrag(1, 7, m2)]);
  assert.deepEqual(alleine[0].farbe, [26, 64, 0]);
  assert.deepEqual(zusammen[1], alleine[0], 'one box, one colour');
  assert.deepEqual(zusammen[0].farbe, [51, 127, 0]);
});
