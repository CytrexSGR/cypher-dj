// Panel pages lie open in a wide device view (owner, 2026-12-23: knobs that are turned are not behind tabs). The pages stand as labelled
// groups, their former tabs are jump marks that choose the group a controller's eight encoders grab; a narrow window keeps the tabs.
import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { normalisierePanel } from '../graphs.ts';
import { baueFrontplatte } from '../public/panel.js';
import { OFFEN_AB } from '../public/panel_pages.js';

// ---- a tiny fake DOM (file-local, as in panel_layout_render.test.mjs, plus a host width) ----
class K {
  constructor(tag) {
    this.tag = tag; this.kinder = []; this.attr = {}; this.ev = {}; this.dataset = {}; this.textContent = ''; this.tabIndex = -1; this.gescrollt = 0;
    this.style = { vars: {}, setProperty: (k, v) => { this.style.vars[k] = v; } };
    const klassen = new Set();
    this.classList = { add: (c) => klassen.add(c), remove: (c) => klassen.delete(c), toggle: (c, an) => (an ?? !klassen.has(c) ? klassen.add(c) : klassen.delete(c)), contains: (c) => klassen.has(c) };
    this.klassen = klassen;
  }
  setAttribute(k, v) { this.attr[k] = String(v); if (k === 'class') for (const c of String(v).split(' ')) this.classList.add(c); }
  getAttribute(k) { return this.attr[k]; }
  removeAttribute(k) { delete this.attr[k]; }
  append(...k) { this.kinder.push(...k); }
  replaceChildren() { this.kinder = []; }
  addEventListener(t, f) { (this.ev[t] ??= []).push(f); }
  setPointerCapture() {}
  focus() {}
  scrollIntoView() { this.gescrollt++; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 100 }; }
  klick() { for (const f of this.ev.click ?? []) f({ preventDefault() {}, stopPropagation() {} }); }
  finde(klasse, aus = []) { if (this.klassen.has(klasse)) aus.push(this); for (const k of this.kinder) k.finde(klasse, aus); return aus; }
  alles(aus = []) { aus.push(this); for (const k of this.kinder) k.alles(aus); return aus; }
}
const DOK = { createElement: (t) => new K(t), createElementNS: (_n, t) => new K(t) };
const knob = (id, n) => ({ id, type: 'knob', label: id, bind: { param: `k${n}` }, default: 0.5 });
const PANEL = (over = {}) => ({
  format: 'cypherdj-panel/2', geraet: { art: 'bk', graph: 'g' }, title: 'G',
  pages: [{ id: 'main', title: 'Main' }, { id: 'mod', title: 'Mod' }],
  layout: { rows: [['osc', 'flt', 'lfo'], ['env']] },
  sections: [
    { id: 'osc', title: 'OSC', cols: 2, controls: [knob('a', 1), knob('b', 2)] },
    { id: 'flt', title: 'FILTER', cols: 1, controls: [knob('c', 3)] },
    { id: 'lfo', title: 'LFO', cols: 3, page: 'mod', controls: [knob('d', 4)] },
    { id: 'env', title: 'ENV', cols: 4, page: 'mod', controls: [knob('e', 5)] },
  ],
  ...over,
});
function baue(panel, { weite, ...opt } = {}) {
  const host = new K('div');
  if (weite !== undefined) host.clientWidth = weite;
  const seiten = [];
  const fp = baueFrontplatte(host, { panel: normalisierePanel(panel), regler: {}, adapter: { get: () => undefined, set: () => {} }, dokument: DOK, beiSeite: (id) => seiten.push(id), ...opt });
  const sek = (id) => host.alles().find((e) => e.dataset?.sektion === id);
  const gruppe = (id) => host.finde('fp-gruppe').find((g) => g.dataset.seite === id);
  const chip = (text) => host.finde('fp-seite').find((t) => t.textContent === text);
  const versteckt = () => host.alles().filter((e) => e.klassen.has('fp-aus'));
  return { fp, host, sek, gruppe, chip, versteckt, seiten, platte: () => host.finde('frontplatte')[0] };
}

test('wide: every page lies open as a labelled group, nothing is hidden, the first group is marked for the controller', () => {
  const a = baue(PANEL(), { breit: true });
  assert.equal(a.versteckt().length, 0);
  assert.ok(a.platte().klassen.has('fp-offen'));
  assert.deepEqual(a.host.finde('fp-gruppe').map((g) => g.dataset.seite), ['main', 'mod']);
  assert.deepEqual(a.host.finde('fp-gruppenname').map((t) => t.textContent), ['Main', 'Mod']);
  assert.deepEqual(a.gruppe('main').finde('fp-modul').map((m) => m.dataset.sektion), ['osc', 'flt']);
  assert.deepEqual(a.gruppe('mod').finde('fp-modul').map((m) => m.dataset.sektion), ['lfo', 'env'], 'a row that mixes pages is split by page');
  assert.ok(a.gruppe('main').klassen.has('fp-greift') && !a.gruppe('mod').klassen.has('fp-greift'));
  assert.deepEqual(a.seiten, ['main'], 'the controller takes the mapping of the first page at build, as before');
});

test('wide: a former tab is a jump mark: it marks its group, scrolls there and tells the page; the group head does the same', () => {
  const a = baue(PANEL(), { breit: true });
  assert.equal(a.gruppe('mod').gescrollt, 0, 'nothing scrolls at build');
  a.chip('Mod').klick();
  assert.ok(a.gruppe('mod').klassen.has('fp-greift') && !a.gruppe('main').klassen.has('fp-greift'));
  assert.equal(a.versteckt().length, 0);
  assert.equal(a.gruppe('mod').gescrollt, 1);
  assert.equal(a.chip('Mod').attr['aria-selected'], 'true');
  a.gruppe('main').finde('fp-gruppenkopf')[0].klick();
  assert.ok(a.gruppe('main').klassen.has('fp-greift'));
  assert.deepEqual(a.seiten, ['main', 'mod', 'main']);
  a.fp.zeigeSeite('mod');   // a controller program of another page
  assert.ok(a.gruppe('mod').klassen.has('fp-greift'));
  assert.equal(a.fp.zeigtAlles(), false, 'open: a controller program moves the mark');
});

test('narrow windows keep the tabs: one page shows, the other is hidden, no group is marked', () => {
  const a = baue(PANEL(), { breit: true, weite: OFFEN_AB - 1 });
  assert.ok(!a.platte().klassen.has('fp-offen'));
  assert.ok(a.sek('lfo').klassen.has('fp-aus') && !a.sek('osc').klassen.has('fp-aus'));
  a.chip('Mod').klick();
  assert.ok(a.sek('osc').klassen.has('fp-aus') && !a.sek('lfo').klassen.has('fp-aus'));
  assert.equal(a.host.finde('fp-greift').length, 0);
});

test('a wide host opens the pages also without the device page flag (the device strip of PRODUCTION), modules side by side', () => {
  const a = baue(PANEL(), { weite: OFFEN_AB });
  assert.ok(a.platte().klassen.has('fp-offen') && a.platte().klassen.has('fp-breit'));
  assert.equal(a.versteckt().length, 0);
});

test('a host that changes its width switches between open and tabs without a rebuild, and says no page again', () => {
  let ruf = null, getrennt = 0;
  const beobachter = class { constructor(f) { ruf = f; } observe() {} disconnect() { getrennt++; } };
  const a = baue(PANEL(), { breit: true, weite: 1600, beobachter });
  const zellen = a.host.finde('fp-zelle');
  a.host.clientWidth = 700; ruf();
  assert.ok(!a.platte().klassen.has('fp-offen') && a.sek('lfo').klassen.has('fp-aus'));
  a.host.clientWidth = 1600; ruf();
  assert.ok(a.platte().klassen.has('fp-offen') && a.versteckt().length === 0);
  assert.deepEqual(a.host.finde('fp-zelle'), zellen);
  assert.deepEqual(a.seiten, ['main']);
  a.fp.zerstoere();
  assert.equal(getrennt, 1);
});

test('a panel with a page that shows everything keeps its layout: the sections of the chosen page are marked', () => {
  const p = PANEL({ pages: [{ id: 'rack', title: 'Cabinet', all: true }, { id: 'mod', title: 'Mod' }] });
  const a = baue(p, { breit: true });
  assert.equal(a.host.finde('fp-gruppe').length, 0);
  assert.equal(a.host.finde('fp-reihe').length, 2);
  assert.equal(a.versteckt().length, 0);
  assert.ok(a.sek('osc').klassen.has('fp-gegriffen'), 'sections without a page belong to the first page');
  a.chip('Mod').klick();
  assert.ok(a.sek('lfo').klassen.has('fp-gegriffen') && !a.sek('osc').klassen.has('fp-gegriffen'));
  assert.equal(a.versteckt().length, 0);
});

test('one page needs no groups and no jump marks', () => {
  const a = baue(PANEL({ pages: [{ id: 'main', title: 'Main' }], sections: PANEL().sections.map(({ page: _p, ...s }) => s) }), { breit: true });
  assert.equal(a.host.finde('fp-gruppe').length, 0);
  const css = fs.readFileSync(new URL('../public/panel.css', import.meta.url), 'utf8');
  assert.match(css, /\.fp-offen \.fp-seitenzeile\[data-n="1"\] \{ display: none; \}/);
  assert.equal(a.host.finde('fp-seitenzeile')[0].dataset.n, '1');
});
