// ADR 048: the housings of RAWLINE, LOWLINE and TAKT show the fixed colour of every box (the family colour of its schema, a darker shade for the second and third box of a
// family) WITHOUT any controller: no /lernen, no assignment. The colours come from the server (GET /graphen/panel `farben`, areas/learn/box_farbe.ts panelFarben), the
// page paints them (ctl_farben_stream.js faerbeGehaeuse); a controller that drives a box overlays them. Runs the real panels and the real painter on the DOM stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installiere } from './helpers/pages_mock.mjs';
import { panelFarben, schemaIndex, schattiert } from '../areas/learn/box_farbe.ts';

const DSP = new URL('../../instruments/modular_dsp/', import.meta.url);
let faerbeGehaeuse, grund, ordner;
const panelVon = (n) => JSON.parse(fs.readFileSync(new URL(`paneele/${n}.json`, DSP), 'utf8'));
const nrVon = (panel, id) => /^k(\d+)$/.exec(panel.sections.find((s) => s.id === id).controls.find((c) => c.bind?.param).bind.param)[1];
const hex = (rgb) => grund.festeFarbe({ familie: 'x', farbe: rgb }).schluessel.replace('x:', '');

test.before(async () => {
  installiere({ html: '' });
  ({ faerbeGehaeuse } = await import('../public/ctl_farben_stream.js'));
  grund = { ...(await import('../public/ctl_grundfarbe.js')), ...(await import('../public/ctl_farbe.js')) };
  ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-grund-'));
  fs.mkdirSync(path.join(ordner, 'panels'));
  for (const n of ['rawline-stimme', 'lowline-stimme', 'takt-stimme']) {
    fs.copyFileSync(new URL(`demos/${n}.json`, DSP), path.join(ordner, `${n}.json`));
    fs.copyFileSync(new URL(`paneele/${n}.json`, DSP), path.join(ordner, 'panels', `${n}.json`));
  }
});
test.beforeEach(() => grund.vergissGrundfarben());
test.after(() => fs.rmSync(ordner, { recursive: true, force: true }));

/** The DOM stand-in keeps no style: give every element below `g` a style that remembers its custom properties. */
function merkeStile(g) {
  const merke = (e) => {
    const m = new Map();
    e.eigen.style = { setProperty: (k, v) => m.set(k, v), removeProperty: (k) => m.delete(k), getPropertyValue: (k) => m.get(k) ?? '' };
    for (const c of e.children) if (typeof c !== 'string') merke(c);
  };
  merke(g);
  return g;
}

/** A housing stand-in with one knob box per given section of the panel, in the markup of the housing `klasse`. */
function gehaeuse(panel, klasse, sektionen, name) {
  const g = document.createElement('div');
  g.dataset.ctlGrund = name;
  g.innerHTML = sektionen.map((id) => `<div class="${klasse}-sektion" data-sektion="${id}"><span class="${klasse}-sektion-name">${id}</span>`
    + `<div class="${klasse}-knopf-box" data-regler="k${nrVon(panel, id)}"><div class="knopf"></div></div></div>`).join('');
  return merkeStile(g);
}
const box = (g, panel, id) => g.querySelector(`[data-regler="k${nrVon(panel, id)}"]`);
const titel = (g, id) => g.querySelector(`[data-sektion="${id}"]`);

test('panelFarben: the family colour per box of the three shipped panels, the shade is the rank of the box among its family', () => {
  const idx = schemaIndex();
  const rw = panelFarben('rawline-stimme', ordner), panel = panelVon('rawline-stimme');
  assert.deepEqual(rw[nrVon(panel, 'filter')], { familie: 'filter', farbe: idx.families.filter.colour });
  assert.deepEqual(rw[nrVon(panel, 'mod1')].farbe, idx.families.mod_lfo.colour);
  assert.deepEqual(rw[nrVon(panel, 'mod2')].farbe, schattiert(idx.families.mod_lfo.colour, 1, idx.shades));
  const tk = panelFarben('takt-stimme', ordner), tp = panelVon('takt-stimme');
  assert.deepEqual(tk[nrVon(tp, 'lfo3')].farbe, schattiert(idx.families.mod_lfo.colour, 2, idx.shades));
  const ll = panelFarben('lowline-stimme', ordner), lp = panelVon('lowline-stimme');
  assert.equal(ll[nrVon(lp, 'filter')].familie, idx.schemas['lowline.filter']);
  assert.deepEqual(panelFarben('nope', ordner), {});
  assert.deepEqual(panelFarben('rawline-stimme', ordner, null), {}, 'no index: no colour, no invented palette');
});

test('RAWLINE without a controller: box titles and knob arcs carry the family colour, Mod 2 the half shade', () => {
  const panel = panelVon('rawline-stimme');
  const g = gehaeuse(panel, 'rw', ['filter', 'mod1', 'mod2', 'echo'], 'rawline-stimme');
  faerbeGehaeuse(g, '', []);   // no track, no /lernen: nothing is painted before the server has answered
  assert.equal(box(g, panel, 'filter').dataset.ctlFarbe, undefined);
  grund.merkeGrundfarben('rawline-stimme', panelFarben('rawline-stimme', ordner));   // the answer of GET /graphen/panel arrived
  faerbeGehaeuse(g, '', []);
  const f = panelFarben('rawline-stimme', ordner);
  for (const id of ['filter', 'mod1', 'mod2', 'echo']) {
    const nr = nrVon(panel, id), erwartet = grund.festeFarbe(f[nr]);
    assert.equal(box(g, panel, id).dataset.ctlFarbe, erwartet.schluessel, id);
    assert.equal(box(g, panel, id).querySelector('.knopf').style.getPropertyValue('--farbe'), erwartet.led, `${id}: the arc`);
    assert.equal(titel(g, id).dataset.ctlBox, '1', `${id}: the title`);
    assert.equal(titel(g, id).style.getPropertyValue('--ctl-led'), erwartet.led);
  }
  assert.equal(box(g, panel, 'filter').dataset.ctlFarbe, `filter:${hex(f[nrVon(panel, 'filter')].farbe)}`);
  assert.equal(box(g, panel, 'filter').dataset.ctlFarbe, 'filter:127-0-0', 'the filter family is red');
  assert.notEqual(box(g, panel, 'mod1').dataset.ctlFarbe, box(g, panel, 'mod2').dataset.ctlFarbe, 'two Mod boxes: two shades');
});

test('LOWLINE and TAKT without a controller: the same, from their own panel', () => {
  for (const [name, klasse, ids] of [['lowline-stimme', 'll', ['osc', 'filter', 'amp']], ['takt-stimme', 'tk', ['source', 'filter', 'lfo1', 'lfo3']]]) {
    const panel = panelVon(name);
    const g = gehaeuse(panel, klasse, ids, name);
    grund.merkeGrundfarben(name, panelFarben(name, ordner));
    faerbeGehaeuse(g, '', []);
    const f = panelFarben(name, ordner);
    for (const id of ids) {
      assert.equal(box(g, panel, id).dataset.ctlFarbe, grund.festeFarbe(f[nrVon(panel, id)]).schluessel, `${name} ${id}`);
      assert.equal(titel(g, id).dataset.ctlBox, '1', `${name} ${id}: the title`);
    }
  }
});

test('a controller overlays the panel colour: the driven box takes the colour of the assignment, the others keep the panel colour; letting go returns to the panel colour', () => {
  const panel = panelVon('rawline-stimme');
  const g = gehaeuse(panel, 'rw', ['filter', 'echo'], 'rawline-stimme');
  grund.merkeGrundfarben('rawline-stimme', panelFarben('rawline-stimme', ordner));
  const nrF = nrVon(panel, 'filter'), nrE = nrVon(panel, 'echo');
  const z = [{ pfad: `spur/1/bk/${nrF}`, platz: 1, box: 0, familie: 'filter', farbe: [64, 0, 0] }];   // a clash bump: the controller shows the half shade
  faerbeGehaeuse(g, 'spur/1/bk/', z);
  assert.equal(box(g, panel, 'filter').dataset.ctlFarbe, 'filter:64-0-0');
  assert.equal(box(g, panel, 'echo').dataset.ctlFarbe, grund.festeFarbe(panelFarben('rawline-stimme', ordner)[nrE]).schluessel);
  faerbeGehaeuse(g, 'spur/1/bk/', []);
  assert.equal(box(g, panel, 'filter').dataset.ctlFarbe, 'filter:127-0-0');
});

test('a section title takes the colour of a driven knob over the panel colour of the first knob', () => {
  const g = document.createElement('div');
  g.dataset.ctlGrund = 'p';
  g.innerHTML = '<div class="ll-sektion"><span class="ll-sektion-name">X</span><div class="ll-knopf-box" data-regler="k1"><div class="knopf"></div></div><div class="ll-knopf-box" data-regler="k2"><div class="knopf"></div></div></div>';
  merkeStile(g);
  grund.merkeGrundfarben('p', { 1: { familie: 'a', farbe: [127, 0, 0] }, 2: { familie: 'a', farbe: [127, 0, 0] } });
  faerbeGehaeuse(g, 'spur/1/bk/', [{ pfad: 'spur/1/bk/2', platz: 1, box: 0, familie: 'b', farbe: [0, 0, 127] }]);
  assert.equal(g.querySelector('.ll-sektion').style.getPropertyValue('--ctl-led'), '#0000ff');
});

test('a housing without a panel name, with an unknown one or with a damaged answer stays plain; the fetch asks once and forgets a failure', async () => {
  const panel = panelVon('rawline-stimme');
  const g = gehaeuse(panel, 'rw', ['filter'], 'rawline-stimme');
  faerbeGehaeuse(g, '', []);
  assert.equal(box(g, panel, 'filter').dataset.ctlFarbe, undefined);
  grund.merkeGrundfarben('rawline-stimme', { 1: { familie: 'a', farbe: [200, 0, 0] }, x: { farbe: [1, 2, 3] }, 2: 'rot', 3: null });
  assert.equal(grund.grundfarbenVon('rawline-stimme').size, 0, 'damaged colours are dropped');
  grund.vergissGrundfarben();
  let n = 0;
  const hol = async (url) => { n++; return { ok: true, json: async () => ({ farben: { 3: { familie: 'filter', farbe: [127, 0, 0] } } }), url }; };
  const [a, b] = await Promise.all([grund.holeGrundfarben('rawline-stimme', hol), grund.holeGrundfarben('rawline-stimme', hol)]);
  assert.equal(n, 1, 'asked once');
  assert.equal(a.get('k3').schluessel, 'filter:127-0-0'); assert.equal(a, b);
  await grund.holeGrundfarben('rawline-stimme', hol);
  assert.equal(n, 1, 'known: no second ask');
  grund.vergissGrundfarben();
  await grund.holeGrundfarben('rawline-stimme', async () => { throw new Error('down'); });
  assert.equal(grund.grundfarbenVon('rawline-stimme'), null, 'a failed ask is forgotten');
});
