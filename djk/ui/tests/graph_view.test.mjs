// Wave 4 (D6): the GRAPH view. svgText() is pure (fixture answer in, markup out); bindeGraph() runs against the DOM stand-in with a stub for the two
// GET routes and POST /graph/platz. No server, no timers (the stand-in has none: a test drives hole()).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere();
const { svgText, bindeGraph, GRAPH_TEXT, waehlerOptionen } = await import('../public/graph/graph_view.js');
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
  assert.ok(html.includes('<button data-ansicht="graph" class="chip" aria-pressed="false"'));
  assert.ok(html.indexOf('data-ansicht="graph"') > html.indexOf('data-ansicht="tracker"'));
  assert.ok(html.includes('<section id="graph" aria-label="Graph"></section>') && html.includes('href="graph/graph.css"'));
  const rahmen = lies('public/seitenrahmen.js');
  assert.match(rahmen, /const ANSICHTEN = \[[^\]]*'graph'[^\]]*\]/);
  assert.match(rahmen, /for \(const k of \[[^\]]*'graph'[^\]]*\]\) document\.body\.classList\.toggle\(k, a === k\)/);
  assert.ok(rahmen.includes("if (a === 'graph') graph?.zeige(); else graph?.verberge();"));
  assert.match(lies('public/app.js'), /setzeGraph\(bindeGraph\(\{ post: jsonPost/);
  assert.match(lies('areas/controller/pult_production.ts'), /const ANSICHT = [^\n]*graph\)\$\//);
});

// ---- acceptance fixes (wave 19, S4): a sentence instead of the raw code, English kinds, no edge behind a foreign node
test('S4: a module open instead of the live set shows a sentence, not the code kein_liveprojekt', async () => {
  await aufbau();
  antworten['/graph/studio?ebene=modul&container=A'] = { code: 409, j: { fehler: 'kein_liveprojekt' } };
  eins('[data-gehe="A"]').click();
  await setzt();
  const t = eins('[data-g="flaeche"]').textContent;
  assert.ok(!/kein_liveprojekt/.test(t), t);
  assert.match(t, /^The live set is not open\. Open the live set/);
  antworten['/graph/studio?ebene=modul&container=A'] = { code: 409, j: { fehler: 'leerer_container' } };
  w.zustand.letzte = ''; await w.hole();
  assert.match(eins('[data-g="flaeche"]').textContent, /empty/i);
});

test('S4: node kinds and sub lines are English; a name the table does not know stays as it is', () => {
  const k = (art, info) => ({ id: art, art, name: 'x', info });
  const alles = { ebene: 'modul', knoten: [k('gruppe', { modul: 'gruppe' }), k('container', { typ: 'leer' }), k('eingang'), k('ausgang'), k('wahl'), k('zzz_neu')], kanten: [] };
  const { svg } = svgText(alles, {});
  const zeilen = [...svg.matchAll(/class="g-art" [^>]*>([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(zeilen, ['Group', 'Empty', 'Input', 'Output', 'Select', 'zzz_neu']);
  for (const wort of ['GRUPPE', 'LEER', 'EINGANG', 'AUSGANG', 'gruppe', 'leer', 'eingang', 'ausgang']) assert.ok(!zeilen.includes(wort), wort);
});

// points on the drawn edge (M, C and L segments of the path), 40 per curve
function pfadPunkte(d) {
  const zahlen = (s) => s.trim().split(/[ ,]+/).map(Number);
  const teile = [...d.matchAll(/([MCL])([^MCL]*)/g)];
  const pts = []; let p = null;
  for (const [, c, rest] of teile) {
    const z = zahlen(rest);
    if (c === 'M') { p = [z[0], z[1]]; pts.push(p); }
    else if (c === 'L') { const q = [z[0], z[1]]; for (let i = 1; i <= 40; i++) pts.push([p[0] + (q[0] - p[0]) * i / 40, p[1] + (q[1] - p[1]) * i / 40]); p = q; }
    else for (let o = 0; o + 5 < z.length; o += 6) {
      const [x1, y1, x2, y2, x3, y3] = z.slice(o, o + 6);
      for (let i = 1; i <= 40; i++) { const t = i / 40, u = 1 - t;
        pts.push([u ** 3 * p[0] + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x3, u ** 3 * p[1] + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3]); }
      p = [x3, y3];
    }
  }
  return pts;
}

test('S4: an edge that spans a layer does not run through a foreign node (DELAY 1 -> Container A behind MACHINE 1)', () => {
  const modul = { ebene: 'modul', knoten: [
    { id: 'm1', art: 'spur', name: 'M1.1' }, { id: 'm2', art: 'spur', name: 'M1.2' }, { id: 'g', art: 'gruppe', name: 'MACHINE 1' },
    { id: 'r', art: 'return', name: 'DELAY 1' }, { id: 'A', art: 'container', name: 'Container A' }],
  kanten: [{ von: 'm1', nach: 'g', art: 'signal' }, { von: 'm2', nach: 'g', art: 'signal' }, { von: 'g', nach: 'A', art: 'signal' }, { von: 'r', nach: 'A', art: 'signal' }] };
  const { svg } = svgText(modul, {});
  const boxen = [...svg.matchAll(/data-id="([^"]+)"><rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)]
    .map((m) => ({ id: m[1], x: +m[2], y: +m[3], b: +m[4], h: +m[5] }));
  const pfade = [...svg.matchAll(/<path class="g-kante[^"]*" d="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(pfade.length, 4);
  const innen = (p, b) => p[0] > b.x + 1 && p[0] < b.x + b.b - 1 && p[1] > b.y + 1 && p[1] < b.y + b.h - 1;
  const kanten = modul.kanten;
  kanten.forEach((e, i) => {
    for (const p of pfadPunkte(pfade[i])) for (const b of boxen) if (b.id !== e.von && b.id !== e.nach) assert.ok(!innen(p, b), `${e.von}->${e.nach} runs through ${b.id}`);
  });
});

test('two edges between the same nodes are drawn side by side, a single edge keeps its path', () => {
  const kn = [{ id: 'ein', art: 'eingang', name: 'ein' }, { id: 'echo', art: 'delay', name: 'echo' }, { id: 'aus', art: 'ausgang', name: 'aus' }];
  const pfade = (kanten) => [...svgText({ ebene: 'block', knoten: kn, kanten }, {}).svg.matchAll(/<path class="g-kante[^"]*" d="([^"]+)"/g)].map((m) => m[1]);
  const E = { von: 'ein', nach: 'echo', art: 'signal' }, F = { von: 'echo', nach: 'aus', art: 'signal' };
  const doppelt = pfade([E, E, F]);
  assert.equal(doppelt.length, 3);
  assert.notEqual(doppelt[0], doppelt[1], 'parallel edges do not lie on each other');
  assert.equal(new Set(doppelt).size, 3);
  assert.equal(doppelt[2], pfade([E, F])[1], 'a single edge keeps its path');
});

// P3 (wave 23): the feedback edge of fx-shimmer (le -> sum, target left of the source) was a line that overshot both ends and ran behind foreign nodes
test('P3: a back edge (target left of the source) runs above the boxes, inside the picture, from the source right to the target left', () => {
  const ids = ['in', 'sum', 'ol', 'nwl', 'hall', 'le', 'out'];
  const knoten = ids.map((id) => ({ id, art: 'effekt', name: id }));
  const kette = [['in', 'sum'], ['sum', 'ol'], ['ol', 'hall'], ['sum', 'nwl'], ['nwl', 'hall'], ['hall', 'le'], ['le', 'out']];
  const kanten = [...kette.map(([von, nach]) => ({ von, nach, art: 'signal' })), { von: 'le', nach: 'sum', art: 'signal' }];
  const { svg, grenzen } = svgText({ ebene: 'block', knoten, kanten }, {});
  const boxen = new Map([...svg.matchAll(/data-id="([^"]+)"><rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)]
    .map((m) => [m[1], { x: +m[2], y: +m[3], b: +m[4], h: +m[5] }]));
  const pfade = [...svg.matchAll(/<path class="g-kante[^"]*" d="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(pfade.length, kanten.length);
  const rueck = pfade.at(-1), le = boxen.get('le'), sum = boxen.get('sum');
  assert.ok(sum.x < le.x, 'the target lies left of the source');
  const punkte = pfadPunkte(rueck);
  assert.deepEqual(punkte[0], [le.x + le.b, le.y + le.h / 2], 'starts at the right edge of the source');
  assert.deepEqual(punkte.at(-1).map(Math.round), [sum.x, Math.round(sum.y + sum.h / 2)], 'ends at the left edge of the target');
  for (const [x, y] of punkte) {
    assert.ok(x >= grenzen.x && x <= grenzen.x + grenzen.b && y >= grenzen.y && y <= grenzen.y + grenzen.h, `inside the picture: ${x},${y}`);
    for (const [id, b] of boxen) {
      if (x > b.x + 1 && x < b.x + b.b - 1 && y > b.y + 1 && y < b.y + b.h - 1) assert.fail(`the back edge runs through ${id}`);
    }
  }
  const oberste = Math.min(...[...boxen.values()].map((b) => b.y));
  assert.ok(Math.min(...punkte.map((p) => p[1])) < oberste, 'the way back leaves the row band above the boxes');
});

// W24 U6: two parallel back edges shared one lane (the lane offset used |versatz|, equal for both), and the dB label of a back edge sat in the middle of the
// boxes, on no edge at all
const rueckAnsicht = (rueck) => {
  const ids = ['in', 'sum', 'ol', 'nwl', 'hall', 'le', 'out'];
  const knoten = ids.map((id) => ({ id, art: 'effekt', name: id }));
  const kette = [['in', 'sum'], ['sum', 'ol'], ['ol', 'hall'], ['sum', 'nwl'], ['nwl', 'hall'], ['hall', 'le'], ['le', 'out']];
  const kanten = [...kette.map(([von, nach]) => ({ von, nach, art: 'signal' })), ...rueck];
  const { svg, grenzen } = svgText({ ebene: 'pult', knoten, kanten }, {});
  const pfade = [...svg.matchAll(/<path class="g-kante[^"]*" d="([^"]+)"/g)].map((m) => m[1]).slice(kette.length);
  const werte = [...svg.matchAll(/<text class="g-wert" x="([-\d.]+)" y="([-\d.]+)"[^>]*>([^<]+)</g)].map((m) => ({ x: +m[1], y: +m[2], text: m[3] }));
  return { svg, grenzen, pfade, werte };
};
const bahn = (d) => +d.match(/ L[-\d.]+ ([-\d.]+) /)[1];   // the y of the lane: the straight leg of a back edge
const kreuzt = (p, q) => {   // a proper crossing of two sampled polylines
  const ccw = (a, b, c) => (c[1] - a[1]) * (b[0] - a[0]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 1; i < p.length; i++) for (let j = 1; j < q.length; j++) {
    const [a, b, c, d] = [p[i - 1], p[i], q[j - 1], q[j]];
    if (ccw(a, b, c) * ccw(a, b, d) < 0 && ccw(c, d, a) * ccw(c, d, b) < 0) return true;
  }
  return false;
};
const abstand = (pt, pts) => Math.min(...pts.map((q) => Math.hypot(q[0] - pt.x, q[1] - pt.y)));

test('W24 U6: two parallel back edges run on adjacent lanes on the same side and do not cross', () => {
  const E = { von: 'le', nach: 'sum', art: 'signal' };
  const { pfade } = rueckAnsicht([E, E]);
  assert.equal(pfade.length, 2);
  const [l0, l1] = pfade.map(bahn);
  assert.notEqual(l0, l1, 'one lane each');
  assert.ok(Math.abs(l0 - l1) >= 14 && Math.abs(l0 - l1) <= 20, `adjacent lanes, not far apart: ${l0} and ${l1}`);
  const [p0, p1] = pfade.map(pfadPunkte);
  assert.equal(kreuzt(p0, p1), false, 'the two ways do not cross');
  const drei = rueckAnsicht([E, E, E]).pfade.map(bahn);
  assert.equal(new Set(drei).size, 3, 'three parallel back edges: three lanes');
  const p3 = rueckAnsicht([E, E, E]).pfade.map(pfadPunkte);
  assert.equal(kreuzt(p3[0], p3[1]) || kreuzt(p3[1], p3[2]) || kreuzt(p3[0], p3[2]), false, 'three ways, no crossing');
});

test('W24 U6: the lanes of parallel back edges stay inside the picture', () => {
  const E = { von: 'le', nach: 'sum', art: 'signal' };
  const { pfade, grenzen } = rueckAnsicht([E, E, E]);
  for (const d of pfade) for (const [x, y] of pfadPunkte(d)) assert.ok(x >= grenzen.x && x <= grenzen.x + grenzen.b && y >= grenzen.y && y <= grenzen.y + grenzen.h, `inside: ${x},${y}`);
});

test('W24 U6: the dB label of a back edge of kind send sits on its own edge, each of two parallel send edges on its own', () => {
  const S1 = { von: 'le', nach: 'sum', art: 'send', wert: -6 }, S2 = { von: 'le', nach: 'sum', art: 'send', wert: -12 };
  const ein = rueckAnsicht([S1]);
  assert.equal(ein.werte.length, 1);
  assert.equal(ein.werte[0].text, '-6.0 dB');
  assert.ok(abstand(ein.werte[0], pfadPunkte(ein.pfade[0])) <= 14, 'the label lies next to its edge');
  const zwei = rueckAnsicht([S1, S2]);
  assert.equal(zwei.werte.length, 2);
  zwei.werte.forEach((w, i) => {
    const eigen = abstand(w, pfadPunkte(zwei.pfade[i])), fremd = abstand(w, pfadPunkte(zwei.pfade[1 - i]));
    assert.ok(eigen <= 14, `label ${w.text} lies next to its edge (${eigen})`);
    assert.ok(eigen < fremd, `label ${w.text} is nearer to its own edge (${eigen}) than to the other (${fremd})`);
  });
});

test('W24 U6: a forward send edge keeps its label in the middle of the edge', () => {
  const { werte } = rueckAnsicht([{ von: 'in', nach: 'out', art: 'send', wert: -3 }]);
  assert.equal(werte.length, 1);
  assert.equal(werte[0].text, '-3.0 dB');
});

// W28 U3: a forward edge that goes around a block (in -> out over the whole chain) took the lane of a back edge (le -> sum) of the same band: both ran on
// one line above the boxes (the lane is "above every box between the ends, 14 off", the same number for both), and their legs stood 30 and 24 off the boxes.
const umwegAnsicht = (zusatz) => rueckAnsicht(zusatz);
const naehe = (p, q, d = 2) => p.filter((a) => q.some((b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < d)).length;   // sample points of p within d of q
const beine = (d) => { const m = d.match(/C([-\d.]+) [-\d.]+ [-\d.]+ [-\d.]+ ([-\d.]+) /); return { xa: +m[1] }; };   // x of the first leg

test('W28 U3: a forward detour and a back edge of the same band run on different lanes and do not lie on each other', () => {
  const vor = { von: 'in', nach: 'out', art: 'signal' }, rueck = { von: 'le', nach: 'sum', art: 'signal' };
  const { pfade, grenzen } = umwegAnsicht([vor, rueck]);
  assert.equal(pfade.length, 2);
  const [pv, pr] = pfade.map(pfadPunkte);
  assert.ok(Math.abs(bahn(pfade[0]) - bahn(pfade[1])) >= 16, `two lanes, at least 16 apart (a label fits between): ${bahn(pfade[0])} and ${bahn(pfade[1])}`);
  assert.ok(naehe(pv, pr) <= 2 && naehe(pr, pv) <= 2, `the two ways touch in at most a crossing: ${naehe(pv, pr)} and ${naehe(pr, pv)} sample points within 2 units`);
  for (const [x, y] of pv) assert.ok(x >= grenzen.x && x <= grenzen.x + grenzen.b && y >= grenzen.y && y <= grenzen.y + grenzen.h, `the detour stays inside the picture: ${x},${y}`);
});

test('W28 U3: the order of the edges in the answer does not matter, and a back edge that comes later is not moved by the detour', () => {
  const vor = { von: 'in', nach: 'out', art: 'signal' }, rueck = { von: 'le', nach: 'sum', art: 'signal' };
  const a = umwegAnsicht([vor, rueck]).pfade, b = umwegAnsicht([rueck, vor]).pfade;
  assert.equal(bahn(a[0]), bahn(b[1]), 'the detour takes the same lane either way');
  assert.equal(bahn(a[1]), bahn(b[0]), 'the back edge keeps its lane either way');
  const allein = umwegAnsicht([rueck]).pfade[0];
  assert.equal(bahn(a[1]), bahn(allein), 'the back edge is where it is without any detour (it was drawn first)');
});

test('W28 U3: a detour alone keeps its lane (14 above the boxes it passes) and its legs; nothing else is moved', () => {
  const { pfade, svg } = umwegAnsicht([{ von: 'in', nach: 'out', art: 'signal' }]);
  const boxen = [...svg.matchAll(/data-id="(sum|ol|nwl|hall|le)"><rect x="[-\d.]+" y="([-\d.]+)"/g)].map((m) => +m[2]);
  assert.equal(bahn(pfade[0]), Math.min(...boxen) - 14);
  assert.equal(beine(pfade[0]).xa - +pfade[0].match(/^M([-\d.]+)/)[1], 30);
});

test('W28 U3: with two nested back edges above, the detour takes the free side below the boxes', () => {
  const vor = { von: 'in', nach: 'out', art: 'signal' }, rueck = { von: 'le', nach: 'sum', art: 'signal' };
  const { pfade, svg } = umwegAnsicht([vor, rueck, rueck]);   // two back edges: the lanes above are taken (nested), the detour must not join them
  const [pv, p1, p2] = pfade.map(pfadPunkte);
  assert.ok(naehe(pv, p1) <= 2 && naehe(pv, p2) <= 2, 'the detour lies on none of the back lanes');
  assert.equal(new Set(pfade.map(bahn)).size, 3, `three lanes: ${pfade.map(bahn)}`);
  const unterste = Math.max(...[...svg.matchAll(/data-id="(sum|ol|nwl|hall|le)"><rect x="[-\d.]+" y="([-\d.]+)" width="[\d.]+" height="([\d.]+)"/g)].map((m) => +m[2] + +m[3]));
  assert.equal(bahn(pfade[0]), unterste + 14, 'the free side: 14 below the lowest box of the band');
});

test('D4 waehlerOptionen: an effect over the latenz_max of the place stays listed but disabled with the reason; the loaded graph and instruments are untouched', () => {
  const g = [{ name: 'a', art: 'effekt', latenz: 0 }, { name: 'b', art: 'effekt', latenz: 23 }, { name: 'c', art: 'effekt', latenz: 215 }, { name: 'i', art: 'instrument', latenz: 40 }];
  const master = waehlerOptionen({ id: 'master', arten: ['effekt'], latenz_max: 0, graph: null }, g);
  assert.deepEqual(master.map((o) => [o.name, o.gesperrt]), [['a', false], ['b', true], ['c', true]]);
  assert.equal(master[1].text, 'b (0.5 ms latency: not on the master)');
  const deck = waehlerOptionen({ id: 'deck/1', arten: ['effekt'], latenz_max: 128, graph: 'c' }, g);
  assert.deepEqual(deck.map((o) => [o.name, o.gesperrt]), [['a', false], ['b', false], ['c', false]], 'c is loaded: never disabled');
  const strom = waehlerOptionen({ id: 'strom/5', arten: ['instrument'], latenz_max: 0, graph: null }, g);
  assert.deepEqual(strom.map((o) => [o.name, o.gesperrt]), [['i', false]], 'an instrument place has no latency rule here');
});
