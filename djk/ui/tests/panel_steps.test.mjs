// A step section as a click matrix (panel section key `stepgrid`, public/panel_steps.js): one column per step, one row per action, the row
// names once. Checked with the Mangler panel as shipped, on a tiny fake DOM; also what the server check accepts, and the learn hint of its
// held switches.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalisierePanel, pruefePanel, reglerBereiche } from '../graphs.ts';
import { baueFrontplatte } from '../public/panel.js';
import { werksgraphPfad } from './werksgraph_path.mjs';

// ---- a tiny fake DOM (file-local, as in panel_layout_render.test.mjs) ----
class K {
  constructor(tag) {
    this.tag = tag; this.kinder = []; this.attr = {}; this.ev = {}; this.dataset = {}; this.textContent = ''; this.tabIndex = -1; this.hidden = false;
    this.style = { vars: {}, setProperty: (k, v) => { this.style.vars[k] = v; } };
    const klassen = new Set();
    this.classList = { add: (c) => klassen.add(c), remove: (c) => klassen.delete(c), toggle: (c, an) => (an ?? !klassen.has(c) ? klassen.add(c) : klassen.delete(c)), contains: (c) => klassen.has(c) };
    this.klassen = klassen;
  }
  setAttribute(k, v) { this.attr[k] = String(v); if (k === 'class') for (const c of String(v).split(' ')) this.classList.add(c); }
  getAttribute(k) { return this.attr[k]; }
  append(...k) { for (const x of k) if (x && typeof x === 'object') x.eltern = this; this.kinder.push(...k); }
  replaceChildren() { this.kinder = []; }
  addEventListener(t, f) { (this.ev[t] ??= []).push(f); }
  setPointerCapture() {}
  focus() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 100 }; }
  feuere(t, e = {}) { const ev = { preventDefault() {}, pointerId: 1, button: 0, shiftKey: false, detail: 1, clientX: 0, clientY: 0, target: this, ...e }; for (let x = this; x; x = x.eltern) for (const f of x.ev[t] ?? []) f(ev); return ev; }
  finde(klasse, aus = []) { if (this.klassen.has(klasse)) aus.push(this); for (const k of this.kinder) k.finde(klasse, aus); return aus; }
  alles(aus = []) { aus.push(this); for (const k of this.kinder) k.alles(aus); return aus; }
}
const DOK = { createElement: (t) => new K(t), createElementNS: (_n, t) => new K(t), addEventListener() {}, removeEventListener() {} };

const PANEL = JSON.parse(fs.readFileSync(new URL('../../instruments/modular_dsp/paneele/fx-mangler.json', import.meta.url), 'utf8'));
const GRAPH = JSON.parse(fs.readFileSync(werksgraphPfad('fx-mangler'), 'utf8'));
const ROWS = ['HALF', 'RPT', 'REV', 'STOP', 'UP', 'GATE'];
const STEPS_ON = 1;   // Pattern knob at its last option

function baue(stand = {}, opt = {}) {
  const host = new K('div'), gesetzt = [], rahmen = [];
  let ende = 0;
  const adapter = { get: (n) => stand[n], set: (n, v) => { stand[n] = v; gesetzt.push([n, v]); }, ende: () => { ende++; }, lernPfad: (n) => `deck/1/bk/${n.slice(1)}` };
  const fp = baueFrontplatte(host, { panel: normalisierePanel(PANEL), regler: reglerBereiche(GRAPH), adapter, dokument: DOK, rahmen: (f) => rahmen.push(f), rahmenAbbrechen: () => {}, sichtbar: () => true, beiLernen: () => {}, ...opt });
  const sek = () => host.alles().find((e) => e.dataset?.sektion === 'lanesec');
  const zelle = (step) => sek().alles().find((e) => e.dataset?.id === `s${step}`);
  const cell = (step, row) => zelle(step).finde('fp-step')[ROWS.indexOf(row)];
  const lit = (step) => { const i = zelle(step).finde('fp-step').findIndex((c) => c.klassen.has('an')); return i < 0 ? '-' : ROWS[i]; };
  const klick = (step, row) => { cell(step, row).feuere('pointerdown'); cell(step, row).feuere('pointerup'); };
  const frame = () => { for (const f of rahmen.splice(0)) f(); };
  // where the columns stand: 40 px each
  const lege = () => { for (let s = 1; s <= 16; s++) zelle(s).getBoundingClientRect = () => ({ left: 40 * s, width: 40, top: 0, height: 120 }); };
  return { fp, host, stand, gesetzt, sek, zelle, cell, lit, klick, frame, lege, ende: () => ende };
}

test('the server check accepts the Mangler panel and refuses a broken step grid', () => {
  assert.deepEqual(pruefePanel(PANEL, 'fx-mangler', reglerBereiche(GRAPH)), []);
  const mit = (f) => { const p = structuredClone(PANEL); f(p.sections.find((s) => s.id === 'lanesec')); return pruefePanel(p, 'fx-mangler', reglerBereiche(GRAPH)).join('\n'); };
  assert.match(mit((s) => { s.stepgrid = 1; }), /stepgrid must be an object/);
  assert.match(mit((s) => { s.stepgrid.play.of = 'nope'; }), /stepgrid\.play/);
  assert.match(mit((s) => { s.stepgrid.rate.beats = [0]; }), /stepgrid\.rate/);
  assert.match(mit((s) => { s.controls[3].scale.labels = ['-', 'X']; }), /stepgrid needs knobs with the same scale labels/);
});

test('one column per step, one button per action, the row names once', () => {
  const { sek, zelle } = baue();
  for (let s = 1; s <= 16; s++) assert.equal(zelle(s).finde('fp-step').length, ROWS.length, `step ${s}`);
  assert.deepEqual(sek().finde('fp-steprow').map((e) => e.textContent), ROWS);
  assert.equal(sek().finde('fp-knopf').length, 0, 'no rotary selectors');
  assert.equal(zelle(3).finde('fp-step')[1].attr['aria-label'], 'Step 3: RPT');
});

test('a click sets the action of the step, a click on the lit cell clears it', () => {
  const { klick, lit, stand, ende } = baue({ k17: 0 });
  klick(3, 'REV');
  assert.equal(stand.k19, 0.5);
  assert.equal(lit(3), 'REV');
  klick(3, 'RPT');
  assert.equal(lit(3), 'RPT');
  klick(3, 'RPT');
  assert.equal(stand.k19, 0);
  assert.equal(lit(3), '-');
  assert.equal(ende(), 3, 'every gesture ends once');
});

test('a drag across the columns paints the same action, also over columns a fast move skipped; from a lit cell it clears', () => {
  const t = baue({ k17: 0 });
  t.lege();
  t.cell(2, 'GATE').feuere('pointerdown', { clientX: 90 });
  t.cell(2, 'GATE').feuere('pointermove', { clientX: 210 });   // inside step 5
  t.cell(2, 'GATE').feuere('pointerup', { clientX: 210 });
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(t.lit), ['-', 'GATE', 'GATE', 'GATE', 'GATE', '-']);
  t.cell(4, 'GATE').feuere('pointerdown', { clientX: 170 });
  t.cell(4, 'GATE').feuere('pointermove', { clientX: 95 });
  t.cell(4, 'GATE').feuere('pointerup', { clientX: 95 });
  assert.deepEqual([2, 3, 4, 5].map(t.lit), ['-', '-', '-', 'GATE']);
  t.cell(4, 'GATE').feuere('pointermove', { clientX: 500 });
  assert.equal(t.lit(10), '-', 'no painting after the release');
});

test('the keyboard sets a cell, a mouse click does not set it twice', () => {
  const { cell, lit } = baue({ k17: 0 });
  cell(1, 'HALF').feuere('click', { detail: 0 });
  assert.equal(lit(1), 'HALF');
  cell(1, 'HALF').feuere('click', { detail: 1 });
  assert.equal(lit(1), 'HALF');
});

test('a loaded preset shows in the grid; in learn mode a click only arms the step', () => {
  const armed = [];
  const t = baue({ k17: 0 }, { beiLernen: (p) => armed.push(p) });
  t.stand.k32 = 1 / 6 * 4;
  t.fp.aktualisiere(true);
  assert.equal(t.lit(16), 'STOP');
  t.fp.setzeLernen({ an: true });
  t.klick(5, 'REV');
  assert.equal(t.lit(5), '-');
  assert.deepEqual(armed, ['deck/1/bk/21']);
});

test('the step that plays is marked while the own lane plays, and nothing otherwise', () => {
  let beat = 0.3;
  const t = baue({ k8: STEPS_ON, k10: 0 }, { beat: () => beat });
  const lauf = () => [...Array(16).keys()].map((i) => i + 1).filter((s) => t.zelle(s).klassen.has('lauf'));
  t.frame();
  assert.deepEqual(lauf(), [2]);
  beat = 5.1;   // the lane of one bar wraps
  t.frame();
  assert.deepEqual(lauf(), [5]);
  t.stand.k10 = 1;   // eight bars: two beats a step
  t.fp.aktualisiere(true);
  t.frame();
  assert.deepEqual(lauf(), [3]);
  beat = null;   // the transport stands
  t.frame();
  assert.deepEqual(lauf(), []);
  beat = 2;
  t.stand.k8 = 0;   // Pattern off
  t.fp.aktualisiere(true);
  t.frame();
  assert.deepEqual(lauf(), []);
  assert.ok(t.sek().klassen.has('fp-stepruht'), 'the grid says that it rests');
  assert.equal(t.sek().finde('fp-stepnote')[0].textContent, 'Pattern STEPS plays this grid');
  t.stand.k8 = STEPS_ON;
  t.fp.aktualisiere(true);
  assert.ok(!t.sek().klassen.has('fp-stepruht'));
});

test('learning a held switch says where a pad that sends notes is assigned', () => {
  const t = baue({});
  const hinweis = () => t.host.finde('fp-holdnote')[0];
  assert.equal(hinweis().hidden, true);
  t.fp.setzeLernen({ an: true, wartet: 'deck/1/bk/12' });
  assert.equal(hinweis().hidden, false);
  assert.match(hinweis().textContent, /CONTROLLERS/);
  t.fp.setzeLernen({ an: true, wartet: 'deck/1/bk/2' });
  assert.equal(hinweis().hidden, true, 'a knob needs no such note');
});
