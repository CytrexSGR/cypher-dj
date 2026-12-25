// Master fader fill (public/bedien/fuellung.js, bedien.css): the position of every range input as --k / --k0, and the CSS that reads it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const { fuellung, zeichneFuellung } = await import('../public/bedien/fuellung.js');
const lies = (p) => fs.readFileSync(path.join(PUBLIC, p), 'utf8');

// imported before the first test: node ends a file whose registered tests are done while a later top-level import is still under way (seen under load)
const { starteFuellung } = await import('../public/bedien/fuellung.js');

test('fuellung: position from value, min and max; clamped; browser defaults 0..100', () => {
  assert.deepEqual(fuellung(0.25, 0, 1), { k: 0.25, k0: 0 });
  assert.deepEqual(fuellung(-60, -60, 6), { k: 0, k0: 0 });
  assert.equal(fuellung(9, 0, 4).k, 1);
  assert.equal(fuellung(-3, 0, 4).k, 0);
  assert.equal(fuellung(50, NaN, NaN).k, 0.5, 'no min / max: 0..100 like the browser');
  assert.equal(fuellung(5, 3, 3).k, 0, 'an empty range does not divide by zero');
  assert.equal(fuellung(NaN, 2, 4).k, 0);
});

test('fuellung: a symmetric range fills from the centre, an asymmetric one (dB fader) from the minimum', () => {
  assert.deepEqual(fuellung(-0.5, -1, 1), { k: 0.25, k0: 0.5 });
  assert.equal(fuellung(100, -100, 100).k0, 0.5);
  assert.equal(fuellung(-20, -60, 6).k0, 0);
  assert.equal(fuellung(0.5, 0, 1).k0, 0);
});

test('zeichneFuellung writes --k and --k0 on a range input only, and only when they change', () => {
  const stil = new Map(); let schreibt = 0;
  const el = { type: 'range', value: '0.5', min: '0', max: '2', style: { getPropertyValue: (k) => stil.get(k) ?? '', setProperty: (k, v) => { schreibt++; stil.set(k, v); } } };
  zeichneFuellung(el);
  assert.equal(stil.get('--k'), '0.25'); assert.equal(stil.get('--k0'), '0');
  const n = schreibt; zeichneFuellung(el); assert.equal(schreibt, n, 'unchanged: no write');
  el.value = '2'; zeichneFuellung(el); assert.equal(stil.get('--k'), '1');
  zeichneFuellung({ type: 'text', value: '5', style: { getPropertyValue: () => '', setProperty() { throw new Error('a text input is left alone'); } } });
});

test('bedien.css: the groove of a range input is one gradient from --k (every browser), the cap carries the line, the colour is --farbe', () => {
  const css = lies('bedien/bedien.css');
  assert.match(css, /--fader-rille: linear-gradient\(var\(--fader-richtung\)/);
  assert.match(css, /::-webkit-slider-runnable-track \{ background: var\(--fader-rille\)/);
  assert.match(css, /::-moz-range-track \{ background: var\(--fader-rille\)/);
  assert.match(css, /::-webkit-slider-thumb \{[^}]*background: var\(--fader-kappe-mit-strich\)/);
  assert.match(css, /--fader-kappe-strich, var\(--farbe/, 'the cap line follows --farbe unless a theme sets it');
  assert.doesNotMatch(css, /^\s*--fader-kappe-strich:/m, 'not fixed at :root (var(--farbe) there would resolve to the root colour)');
});

test('a vertical range input sets the run of its groove next to its writing mode', () => {
  assert.match(lies('maschine/machine.css'), /\.kz-fader \{ writing-mode: vertical-lr;[^}]*--fader-richtung: to top/);
  assert.match(lies('loopdeck/gross.css'), /\.zug-fader \{[^}]*writing-mode: vertical-lr;[^}]*--fader-richtung: to top/);
  assert.match(lies('maschine/machine.css'), /\.kz-kompakt \.kz-fader \{ writing-mode: horizontal-tb;[^}]*--fader-richtung: to right/);
});

test('index.html loads the helper once, as a module', () => {
  const html = lies('index.html');
  assert.equal((html.match(/src="bedien\/fuellung\.js"/g) ?? []).length, 1);
  assert.match(html, /<script type="module" src="bedien\/fuellung\.js">/);
});

// ---- starteFuellung() against a small fake DOM: setter wrap, step, events, reset, observer, start once ----

function baueUmgebung() {
  class Stil { constructor() { this.m = new Map(); } getPropertyValue(k) { return this.m.get(k) ?? ''; } setProperty(k, v) { this.m.set(k, v); } }
  class Eingabe {
    constructor(typ, wert, min, max, step = '1') { this.nodeType = 1; this.type = typ; this.min = min; this.max = max; this.step = step; this.w = String(wert); this.style = new Stil(); }
    get value() { return this.w; } set value(v) { this.w = String(v); }
    get valueAsNumber() { return Number(this.w); } set valueAsNumber(v) { this.w = String(v); }
    stepUp(n = 1) { this.w = String(Number(this.w) + n * Number(this.step)); }
    stepDown(n = 1) { this.w = String(Number(this.w) - n * Number(this.step)); }
    matches(sel) { return sel === 'input[type="range"]' && this.type === 'range'; }
    querySelectorAll() { return []; }
  }
  class Beobachter { constructor(f) { this.f = f; Beobachter.letzter = this; } observe(ziel, opt) { this.ziel = ziel; this.opt = opt; } }
  const hoerer = {};
  const vorhanden = [];
  const wurzel = { nodeType: 1, matches: () => false, querySelectorAll: () => vorhanden };
  const doc = { documentElement: wurzel, addEventListener: (t, f, erfasse) => { hoerer[t] = { f, erfasse }; } };
  const fenster = { HTMLInputElement: Eingabe, MutationObserver: Beobachter };
  return { Eingabe, Beobachter, hoerer, vorhanden, wurzel, doc, fenster };
}
const k = (el) => el.style.getPropertyValue('--k'), k0 = (el) => el.style.getPropertyValue('--k0');

test('starteFuellung: draws the inputs that are already there, once, and observes the document', () => {
  const u = baueUmgebung();
  const a = new u.Eingabe('range', 50, '0', '100'), t = new u.Eingabe('text', 'x', '', '');
  u.vorhanden.push(a, t);
  starteFuellung(u.doc, u.fenster);
  assert.equal(k(a), '0.5'); assert.equal(k(t), '', 'a text input is left alone');
  assert.equal(u.Beobachter.letzter.ziel, u.wurzel);
  assert.deepEqual(u.Beobachter.letzter.opt, { childList: true, subtree: true, attributes: true, attributeFilter: ['min', 'max', 'step', 'value', 'type'] });
  const n = Object.getOwnPropertyDescriptor(u.Eingabe.prototype, 'value').set;
  starteFuellung(u.doc, u.fenster);
  assert.equal(Object.getOwnPropertyDescriptor(u.Eingabe.prototype, 'value').set, n, 'a second start wraps nothing again');
});

test('starteFuellung: el.value, el.valueAsNumber, stepUp and stepDown from code move the fill at once', () => {
  const u = baueUmgebung(); starteFuellung(u.doc, u.fenster);
  const el = new u.Eingabe('range', 0, '-1', '1', '0.5');
  el.value = '0.5'; assert.equal(k(el), '0.75'); assert.equal(k0(el), '0.5', 'symmetric range: fill from the centre');
  el.valueAsNumber = -1; assert.equal(k(el), '0');
  el.stepUp(2); assert.equal(k(el), '0.5');
  el.stepDown(); assert.equal(k(el), '0.25');
  assert.equal(el.value, '-0.5', 'the value itself is not changed by the helper');
  const text = new u.Eingabe('text', '', '', ''); text.value = 'abc';
  assert.equal(k(text), '', 'a text input gets no custom property');
});

test('starteFuellung: user input / change events (captured on the document) and form reset', async () => {
  const u = baueUmgebung(); starteFuellung(u.doc, u.fenster);
  assert.ok(u.hoerer.input.erfasse && u.hoerer.change.erfasse && u.hoerer.reset.erfasse, 'captured, so no component can stop them');
  const el = new u.Eingabe('range', 0, '0', '10'); el.w = '5';   // like a drag: the browser sets the value without the JS setter
  u.hoerer.input.f({ target: el }); assert.equal(k(el), '0.5');
  el.w = '10'; u.hoerer.change.f({ target: el }); assert.equal(k(el), '1');
  const form = { nodeType: 1, matches: () => false, querySelectorAll: () => [el] };
  el.w = '2'; u.hoerer.reset.f({ target: form });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(k(el), '0.2', 'after reset the inputs of the form are drawn again');
});

test('starteFuellung: MutationObserver draws new inputs and follows min / max / value attributes', () => {
  const u = baueUmgebung(); starteFuellung(u.doc, u.fenster);
  const neu = new u.Eingabe('range', 3, '0', '6');
  const huelle = { nodeType: 1, matches: () => false, querySelectorAll: () => [neu] };   // a container added with innerHTML
  u.Beobachter.letzter.f([{ type: 'childList', addedNodes: [huelle] }, { type: 'childList', addedNodes: [{ nodeType: 3 }] }]);
  assert.equal(k(neu), '0.5');
  neu.max = '12'; u.Beobachter.letzter.f([{ type: 'attributes', target: neu }]);
  assert.equal(k(neu), '0.25', 'max set after value: the observer pulls the fill after');
  const direkt = new u.Eingabe('range', 100, '-100', '100');
  u.Beobachter.letzter.f([{ type: 'childList', addedNodes: [direkt] }]);
  assert.equal(k(direkt), '1'); assert.equal(k0(direkt), '0.5');
});

test('no helper, no stub: an unset --k puts the fill before the groove (not a 6 px stump)', () => {
  assert.match(lies('bedien/bedien.css'), /--fader-kappe-mitte: calc\(6px \+ var\(--k, -1\) \* \(100% - 12px\)\)/);
});

test('hand override at the track head: the fader and pan fill take the override colour via --farbe (accent-color has no effect)', () => {
  assert.match(lies('production/production.css'), /\.p-kopf\.ueber-fader \.p-fader, \.p-kopf\.ueber-pan \.p-pan \{[^}]*--farbe: var\(--ueber\)/);
});
