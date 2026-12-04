// Wave 4 (D6): the GRAPH view. svgText() is pure (fixture answer in, markup out); bindeGraph() runs against the DOM stand-in with a stub for the two
// GET routes and POST /graph/platz. No server, no timers (the stand-in has none: a test drives hole()).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere();
const { svgText, bindeGraph, GRAPH_TEXT } = await import('../public/graph/graph_view.js');
const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const PULT = {
  ebene: 'pult',
  knoten: [
    { id: 'A', art: 'container', name: 'seq SEQ 1', platz_ids: ['deck/1'], info: { pfad: 'deck/1', typ: 'seq' } },
    { id: 'B', art: 'container', name: 'leer', platz_ids: ['deck/2'], info: { pfad: 'deck/2', typ: 'leer' } },
    { id: 'bus/1', art: 'bus', name: 'Bus 1' }, { id: 'fx/3', art: 'fx', name: 'FX 3', platz_ids: ['fx/3'] },
    { id: 'master', art: 'master', name: 'Master', platz_ids: ['master'] },
  ],
  kanten: [{ von: 'A', nach: 'master', art: 'signal' }, { von: 'B', nach: 'bus/1', art: 'signal' }, { von: 'bus/1', nach: 'master', art: 'signal' },
    { von: 'A', nach: 'fx/3', art: 'send', wert: -9.25 }, { von: 'fx/3', nach: 'master', art: 'signal' }],
};
const BLOCK = {
  ebene: 'block',
  knoten: [{ id: 'n', art: 'note', name: 'n' }, { id: 'k1', art: 'regler', name: 'Cutoff', info: { nr: 1, wert: 0.25 } }, { id: 'k2', art: 'regler', name: 'Decay', info: { nr: 2 } },
    { id: 'osc', art: 'saw', name: 'osc' }, { id: 'o', art: 'ausgang', name: 'o' }],
  kanten: [{ von: 'n', nach: 'osc', art: 'noten' }, { von: 'k1', nach: 'osc', art: 'signal' }, { von: 'osc', nach: 'o', art: 'signal' }],
};
const MODUL = { ebene: 'modul', knoten: [{ id: 's1', art: 'spur', name: 'Sub', platz_ids: ['spur/2/bk', 'ins/bk/3'] }, { id: 'A', art: 'container', name: 'Container A' }],
  kanten: [{ von: 's1', nach: 'A', art: 'signal' }] };

test('svgText pult: a box per node, an edge per edge, send edge dashed with its dB, container clickable, badges "+" or the graph name', () => {
  const { svg, grenzen, badges } = svgText(PULT, { 'deck/1': 'fx-hall', 'master': 'limiter' });
  assert.equal((svg.match(/class="g-knoten /g) ?? []).length, 5);
  assert.equal((svg.match(/<path class="g-kante/g) ?? []).length, 5);
  assert.equal((svg.match(/g-kante g-send/g) ?? []).length, 1);
  assert.match(svg, /-9\.3 dB|-9\.2 dB/, 'the send value is written on the edge');
  assert.match(svg, /data-gehe="A"/); assert.match(svg, /data-gehe="B"/);
  assert.ok(!/data-gehe="master"/.test(svg), 'only containers drill down');
  assert.match(svg, /class="g-badge g-voll" data-platz="deck\/1" data-graph="fx-hall"/);
  assert.match(svg, /class="g-badge g-leer" data-platz="deck\/2" data-graph=""/);
  assert.match(svg, />\+<\/text>/);
  assert.deepEqual(badges.map((b) => b.id), ['deck/1', 'deck/2', 'fx/3', 'master']);
  assert.ok(grenzen.b > 300 && grenzen.h > 60);
});

test('svgText block: knobs leave the layered boxes and form the left column with their values; note edges are marked', () => {
  const { svg, grenzen } = svgText(BLOCK, {});
  assert.equal((svg.match(/class="g-knoten /g) ?? []).length, 3, 'note, osc, ausgang: the regler nodes are no boxes');
  assert.equal((svg.match(/class="g-knopf"/g) ?? []).length, 2);
  assert.match(svg, />Cutoff<\/text>/); assert.match(svg, />0\.25<\/text>/); assert.match(svg, />–<\/text>/, 'no mirror value: a dash');
  assert.equal((svg.match(/<path class="g-kante/g) ?? []).length, 2, 'edges from a knob are not drawn');
  assert.match(svg, /g-kante g-noten/);
  assert.ok(grenzen.x < -200, 'the column lies left of the layout');
});

test('svgText escapes names and survives a missing field', () => {
  const { svg } = svgText({ ebene: 'modul', knoten: [{ id: 'x', art: 'spur', name: '<b>"&' }], kanten: [] }, {});
  assert.ok(!svg.includes('<b>') && svg.includes('&lt;b&gt;&quot;&amp;'));
  assert.equal(svgText({}, {}).badges.length, 0);
});

// ---- the module against the stand-in
let wurzel, post, w;
const antworten = {};
async function aufbau({ plaetze, graphen = [{ name: 'fx-hall', art: 'effekt' }, { name: 'bass-fm', art: 'instrument' }, { name: 'limiter', art: 'effekt' }], poste } = {}) {
  installiere();
  const aufrufe = [];
  antworten['/graph/studio?ebene=pult'] = { code: 200, j: PULT };
  antworten['/graph/studio?ebene=modul&container=A'] = { code: 200, j: MODUL };
  antworten['/graph/studio?ebene=block&platz=deck%2F1'] = { code: 200, j: BLOCK };
  antworten['/graph/plaetze'] = { code: 200, j: { plaetze: plaetze ?? [
    { id: 'deck/1', graph: 'fx-hall', arten: ['effekt'] }, { id: 'deck/2', graph: null, arten: ['effekt'] }, { id: 'fx/3', graph: null, arten: ['effekt'] },
    { id: 'master', graph: null, arten: ['effekt'] }, { id: 'strom/1', graph: null, arten: [] }] } };
  wurzel = document.createElement('section');
  post = [];
  w = bindeGraph({ wurzel, graphenListe: () => graphen, melde: (t, f) => aufrufe.push([t, f]),
    holeJson: async (u) => { aufrufe.push(['GET', u]); return antworten[u] ?? { code: 404, j: { fehler: 'x' } }; },
    post: poste ?? (async (u, d) => { post.push([u, d]); return { ok: true, code: 200, j: { ok: true } }; }) });
  await w.hole();
  return aufrufe;
}
const eins = (sel) => wurzel.querySelector(sel);
const setzt = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };   // let the fetch the click started finish

test('pult level draws the console; the breadcrumb starts at Console', async () => {
  await aufbau();
  assert.equal(eins('[data-g="pfad"]').textContent, `${GRAPH_TEXT.pult}`);
  assert.equal(wurzel.querySelectorAll('.g-knoten').length, 5);
  assert.equal(wurzel.querySelectorAll('.g-badge').length, 4);
});

test('click a container -> modul level of that container; breadcrumb Console > A; Console goes back', async () => {
  const a = await aufbau();
  eins('[data-gehe="A"]').click();
  await setzt();
  assert.ok(a.some((x) => x[1] === '/graph/studio?ebene=modul&container=A'));
  assert.equal(eins('[data-g="pfad"]').textContent, 'Console>A');
  assert.equal(wurzel.querySelectorAll('.g-knoten').length, 2);
  eins('[data-krume="0"]').click();
  await setzt();
  assert.equal(w.zustand.ebene, 'pult');
});

test('click a badge with a graph -> block level; breadcrumb Console > A > name; the knob column shows', async () => {
  await aufbau();
  eins('.g-badge[data-platz="deck/1"]').click();   // the pult answer told the page that deck/1 sits in container A
  assert.equal(w.zustand.ebene, 'block');
  await setzt();
  assert.equal(eins('[data-g="pfad"]').textContent, 'Console>A>fx-hall');
  assert.equal(wurzel.querySelectorAll('.g-knopf').length, 2);
  eins('[data-krume="1"]').click();   // the letter goes back to the module of A
  assert.deepEqual([w.zustand.ebene, w.zustand.container], ['modul', 'A']);
});

test('badge "+" opens the picker with the graphs of the slot kind; choosing loads through POST /graph/platz and null clears', async () => {
  await aufbau();
  eins('.g-badge[data-platz="deck/2"]').click();
  const wahl = eins('[data-w="wahl"]');
  assert.ok(wahl, 'picker open');
  const namen = wahl.querySelectorAll('option').map((o) => o.getAttribute('value'));
  assert.deepEqual(namen, ['', 'fx-hall', 'limiter'], 'effect graphs only, Off first; bass-fm is an instrument');
  wahl.value = 'fx-hall';
  wahl.dispatch('change');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(post, [['/graph/platz', { id: 'deck/2', name: 'fx-hall' }]]);
  eins('.g-badge[data-platz="deck/1"]');   // still drawn
  const frei = await aufbau();
  eins('.g-badge[data-platz="deck/2"]').click();
  const w2 = eins('[data-w="wahl"]'); w2.value = ''; w2.dispatch('change');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(post.at(-1), ['/graph/platz', { id: 'deck/2', name: null }]);
  assert.ok(Array.isArray(frei));
});

test('a refused load is told to the person; a slot that takes no graph says so', async () => {
  const a = await aufbau({ poste: async () => ({ ok: false, code: 409, j: { fehler: 'x', text: 'no core' } }) });
  eins('.g-badge[data-platz="deck/2"]').click();
  const s = eins('[data-w="wahl"]'); s.value = 'fx-hall'; s.dispatch('change');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(a.find((x) => typeof x[0] === 'string' && x[0].startsWith('Graph refused')), ['Graph refused: no core', true]);
  const b = await aufbau({ plaetze: [{ id: 'deck/2', graph: null, arten: [] }] });
  eins('.g-badge[data-platz="deck/2"]').click();
  assert.match(eins('[data-g="waehler"]').textContent, new RegExp(GRAPH_TEXT.keinePlatz));
  assert.ok(Array.isArray(b));
});

test('polling: an unchanged answer leaves the drawing alone, a changed one redraws; errors show as text', async () => {
  await aufbau();
  const svg0 = eins('[data-g="svg"]');
  await w.hole();
  assert.equal(eins('[data-g="svg"]'), svg0, 'same answer: same element (the pan is kept)');
  antworten['/graph/studio?ebene=pult'] = { code: 200, j: { ...PULT, knoten: PULT.knoten.slice(0, 3), kanten: [] } };
  await w.hole();
  assert.equal(wurzel.querySelectorAll('.g-knoten').length, 3);
  antworten['/graph/studio?ebene=pult'] = { code: 409, j: { fehler: 'kein_liveprojekt', text: 'no live project is open' } };
  await w.hole();
  assert.match(eins('[data-g="flaeche"]').textContent, /no live project is open/);
});

test('wiring: the sixth view is pinned in the page files', () => {
  const lies = (n) => fs.readFileSync(path.join(UI, n), 'utf8');
  const html = lies('public/index.html');
  assert.ok(html.includes('<button data-ansicht="graph" aria-pressed="false"'));
  assert.ok(html.indexOf('data-ansicht="graph"') > html.indexOf('data-ansicht="tracker"'));
  assert.ok(html.includes('<section id="graph" aria-label="Graph"></section>') && html.includes('href="graph/graph.css"'));
  const rahmen = lies('public/seitenrahmen.js');
  assert.match(rahmen, /const ANSICHTEN = \[[^\]]*'graph'[^\]]*\]/);
  assert.match(rahmen, /for \(const k of \[[^\]]*'graph'[^\]]*\]\) document\.body\.classList\.toggle\(k, a === k\)/);
  assert.ok(rahmen.includes("if (a === 'graph') graph?.zeige(); else graph?.verberge();"));
  assert.match(lies('public/app.js'), /setzeGraph\(bindeGraph\(\{ post: jsonPost/);
  assert.match(lies('areas/controller/pult_production.ts'), /const ANSICHT = [^\n]*graph\)\$\//);
});
