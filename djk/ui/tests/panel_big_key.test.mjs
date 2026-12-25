// A big switch in a panel (`big`) and the run it shows (`run`): what the server check accepts, and what the key of the shipped Build Up panel does
// while it idles, waits, builds and drops. A tiny fake DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalisierePanel, pruefePanel, reglerBereiche } from '../graphs.ts';
import { baueFrontplatte } from '../public/panel.js';
import { geraeteknopfHtml } from '../public/panel_kopf.js';
import { buildEvent, buildOf, buildsFromStand } from '../public/build_run.js';
import { werksgraphPfad } from './werksgraph_path.mjs';

class K {
  constructor(tag) {
    this.tag = tag; this.kinder = []; this.attr = {}; this.ev = {}; this.dataset = {}; this.textContent = ''; this.tabIndex = -1; this.hidden = false;
    this.isConnected = true; this.offsetParent = {};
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
  feuere(t, e = {}) { const ev = { preventDefault() {}, pointerId: 1, button: 0, shiftKey: false, target: this, ...e }; for (const f of this.ev[t] ?? []) f(ev); return ev; }
  finde(klasse, aus = []) { if (this.klassen.has(klasse)) aus.push(this); for (const k of this.kinder) k.finde(klasse, aus); return aus; }
}
const DOK = { createElement: (t) => new K(t), createElementNS: (_n, t) => new K(t), addEventListener() {}, removeEventListener() {}, hidden: false };

const PANEL = JSON.parse(fs.readFileSync(new URL('../../instruments/modular_dsp/paneele/fx-build-up.json', import.meta.url), 'utf8'));
const GRAPH = JSON.parse(fs.readFileSync(werksgraphPfad('fx-build-up'), 'utf8'));
const fehler = (f) => { const p = structuredClone(PANEL); f(p.sections[0].controls); return pruefePanel(p, 'fx-build-up', reglerBereiche(GRAPH)).join('\n'); };

test('the shipped panel has a big Fire key that shows the run, and the server accepts it', () => {
  const fire = PANEL.sections[0].controls.find((c) => c.id === 'fire');
  assert.equal(fire.big, true);
  assert.deepEqual(fire.run, { length: 'bars' });
  assert.deepEqual(pruefePanel(PANEL, 'fx-build-up', reglerBereiche(GRAPH)), []);
});

test('the server check: big is for switches, run needs a big switch and names a selector as its length', () => {
  assert.match(fehler((c) => { c[0].big = 1; }), /big is only for switch and must be true or false/);
  assert.match(fehler((c) => { c[1].big = true; }), /big is only for switch/);
  assert.match(fehler((c) => { delete c[0].big; }), /run is only for a big switch/);
  assert.match(fehler((c) => { c[0].run = 'bars'; }), /run must be an object/);
  assert.match(fehler((c) => { c[0].run = { length: 'fire' }; }), /run\.length must name a selector/);
  assert.match(fehler((c) => { c[0].run = { len: 'bars' }; }), /run\.len is unknown/);
  assert.equal(fehler((c) => { c[0].run = {}; }), '');
  assert.equal(fehler((c) => { delete c[0].run; }), '');
});

function baue({ run = true } = {}) {
  const host = new K('div'), stand = { k1: 0, k2: 0.6 }, gesetzt = [], rahmen = [], hoerer = [];
  const welt = { state: null, beat: 0, now: 0 };
  const adapter = { get: (n) => stand[n], set: (n, v) => { stand[n] = v; gesetzt.push([n, v]); } };
  const quelle = { view: () => welt.state, watch: (f) => { hoerer.push(f); return () => hoerer.splice(hoerer.indexOf(f), 1); } };
  const fp = baueFrontplatte(host, { panel: normalisierePanel(PANEL), regler: reglerBereiche(GRAPH), adapter, dokument: DOK, rahmen: (f) => rahmen.push(f),
    rahmenAbbrechen: () => {}, sichtbar: () => true, jetzt: () => welt.now, ...(run ? { run: quelle, beat: () => welt.beat } : {}) });
  const key = host.finde('fp-bigkey')[0];
  const text = () => [key.finde('fp-name')[0].textContent, key.finde('fp-bigkey-sub')[0].textContent];
  const frame = (ms = 100) => { welt.now += ms; for (const f of rahmen.splice(0)) f(); };
  const tell = (state) => { welt.state = state; for (const f of [...hoerer]) f(); };
  return { fp, key, text, stand, gesetzt, rahmen, hoerer, welt, frame, tell };
}

test('idle: FIRE and the length of the Bars selector; no frame runs', () => {
  const { fp, key, text, stand, rahmen } = baue();
  assert.deepEqual(text(), ['Fire', '8 BARS']);
  assert.equal(key.dataset.lauf, 'idle');
  assert.equal(rahmen.length, 0);
  stand.k2 = 0;
  fp.aktualisiere();
  assert.deepEqual(text(), ['Fire', '1 BAR']);
});

test('a run: waiting, bars, beats, DROP, idle again; the loop ends with it', () => {
  const t = baue();
  t.welt.beat = 5;
  t.tell({ state: 'waiting', start_beat: 8, drop_beat: 40 });
  assert.deepEqual(t.text(), ['ON THE ONE', '3 BEATS']);
  assert.equal(t.rahmen.length, 1);
  t.welt.beat = 24;
  t.frame();
  assert.deepEqual(t.text(), ['DROP IN 4 BARS', '']);
  assert.equal(t.key.style.vars['--fill'], '0.5');
  t.welt.beat = 39.5;
  t.frame();
  assert.deepEqual(t.text(), ['1', 'BEAT TO THE DROP']);
  t.welt.beat = 40.2;
  t.frame();
  assert.deepEqual(t.text(), ['DROP', '']);
  t.welt.beat = 41.1;
  t.frame();
  assert.deepEqual(t.text(), ['Fire', '8 BARS']);
  assert.equal(t.rahmen.length, 0, 'no frame is asked for once nothing runs');
});

test('the server reports the drop a moment before the page\'s clock is there: the key goes from 1 to DROP, never back to FIRE in between', () => {
  const t = baue();
  const run = { state: 'building', start_beat: 8, drop_beat: 40 };
  t.welt.beat = 39.5;
  buildEvent({ slot: 'deck/1', run });
  t.tell(buildOf('deck/1'));
  t.welt.beat = 39.95;
  buildEvent({ slot: 'deck/1', run: null, dropped_at: 40 });
  t.tell(buildOf('deck/1'));
  assert.deepEqual(t.text(), ['1', 'BEAT TO THE DROP']);
  t.welt.beat = 40.02;
  t.frame();
  assert.deepEqual(t.text(), ['DROP', '']);
  buildsFromStand({});
});

test('the loop draws at most 30 pictures a second, stops while the key cannot be seen and goes on when it is shown again', () => {
  const t = baue();
  t.welt.beat = 12;
  t.tell({ state: 'building', start_beat: 8, drop_beat: 40 });
  t.welt.beat = 16;
  t.frame(10);
  assert.deepEqual(t.text(), ['DROP IN 7 BARS', ''], 'too soon after the last picture');
  t.frame(30);
  assert.deepEqual(t.text(), ['DROP IN 6 BARS', '']);
  t.key.offsetParent = null;
  t.frame(600);
  assert.equal(t.rahmen.length, 0);
  t.key.offsetParent = {};
  t.fp.aktualisiere();
  assert.equal(t.rahmen.length, 1);
});

test('a panel that was taken off the page stops listening', () => {
  const t = baue();
  assert.equal(t.hoerer.length, 1);
  t.key.isConnected = false;
  t.tell({ state: 'building', start_beat: 8, drop_beat: 40 });
  assert.equal(t.hoerer.length, 0);
});

test('it is the same held switch: down is 1, up is 0, also with the space bar', () => {
  const t = baue();
  t.key.feuere('pointerdown');
  t.key.feuere('pointerup');
  t.key.feuere('keydown', { key: ' ' });
  t.key.feuere('keyup', { key: ' ' });
  assert.deepEqual(t.gesetzt.map(([, v]) => v), [1, 0, 1, 0]);
});

test('the key shares no class with the button that opens the device page, and the tablet view hides none of its classes', () => {
  const { key } = baue();
  const device = /class="([^"]+)"/.exec(geraeteknopfHtml(false))[1].split(' ');
  const css = fs.readFileSync(new URL('../public/panel.css', import.meta.url), 'utf8');
  const hidden = [...css.matchAll(/^(body\.tablet [^{]*)\{ display: none/gm)].flatMap((m) => [...m[1].matchAll(/\.([\w-]+)/g)].map((x) => x[1]));
  assert.ok(hidden.includes('fp-fenster'), 'the tablet rule was found');
  assert.ok(key.klassen.size >= 2);
  for (const c of key.klassen) {
    assert.ok(!device.includes(c), `${c} is the class of the device-page button`);
    assert.ok(!hidden.includes(c), `${c} is hidden on the tablet`);
  }
});

test('where no run is known it is simply a big key', () => {
  const t = baue({ run: false });
  assert.deepEqual(t.text(), ['Fire', '8 BARS']);
  assert.equal(t.rahmen.length, 0);
});
