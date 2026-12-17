// The knob grid of the plain knob field (public/button_list.js): master knobs with their real names, readout in real units, bipolar arc, no "Knob n" placeholder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installiere } from './helpers/pages_mock.mjs';

installiere({});
const { bogenMitte, knopfWertText, neueKnopfZelle, baueKnopfGitter, drosselProKnopf, BELEGT_MS } = await import('../public/button_list.js');

test('bogenMitte: a range across zero starts its arc in the middle, any other from the minimum', () => {
  assert.equal(bogenMitte(undefined), null);
  assert.equal(bogenMitte({ min: 0, max: 1 }), null);
  assert.equal(bogenMitte({ min: -1, max: 1 }), 0.5);
  assert.equal(bogenMitte({ min: -12, max: 12, mitte: 0 }), 0.5);
  assert.equal(bogenMitte({ min: -12, max: 12, mitte: 3 }), null, 'a pinned middle that is not zero: the arc starts at the minimum');
  assert.ok(Math.abs(bogenMitte({ min: -1, max: 3 }) - 0.25) < 1e-9);
});

test('knopfWertText: the real value when the range is known, else the percent of travel', () => {
  assert.equal(knopfWertText(0.5, undefined), '50 %');
  assert.equal(knopfWertText(0, { min: 20, max: 20000, log: true }), '20.0');
  assert.equal(knopfWertText(1, { min: 20, max: 20000, log: true }), '20000');
  assert.equal(knopfWertText(0.5, { min: 0, max: 4, log: false }), '2.00');
});

test('neueKnopfZelle / baueKnopfGitter: one cell per knob with its name, the master knob and the learn place; the values arrive through beiWert', () => {
  const liste = globalThis.document.createElement('div');
  const gehoert = [];
  const knobs = [{ nr: 1, pfad: 'erz/5/bk/1', name: 'Cutoff', wert: 0.25, bereich: { min: 0, max: 4, log: false, vorgabe: 0.5 } }, { nr: 3, pfad: 'erz/5/bk/3', name: 'Depth', wert: 1 }];
  const zellen = baueKnopfGitter(liste, knobs, { beiWert: (x, v) => gehoert.push([x.pfad, v]), lern: true });
  assert.deepEqual([...zellen.keys()], ['erz/5/bk/1', 'erz/5/bk/3']);
  assert.equal(liste._knopfZellen, zellen);
  const html = liste.querySelector ? liste.querySelector('.kl-gitter') : null;
  assert.ok(html, 'the grid is in the list');
  const z = zellen.get('erz/5/bk/1');
  assert.equal(z.gegriffen(), false);
  z.setze(0.75);
  assert.deepEqual(gehoert, [], 'setze (the page redraws) does not send');
  const a = neueKnopfZelle({ name: 'Mix', wert: 0.5, beiWert() {}, lernPlatz: 'erz/5/bk/9' });
  assert.equal(a.zelle.className, 'kl');
});

test('no cell, view or message of the knob field uses the placeholder name "Knob n"', () => {
  for (const f of ['../public/button_list.js', '../public/learn_view.js']) {
    const q = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(q.replace(/\/\/.*$/gm, ''), /`Knob \$\{/, f);
  }
});

test('button_list.css: the cell sets layout only, no own knob or key look; the class names do not collide with machine.css (.kz)', () => {
  const css = readFileSync(new URL('../public/button_list.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.kz\b/);
  assert.doesNotMatch(css, /<input|input\[type="range"\]/);
  assert.match(css, /\.kl-name \{[^}]*min-height/, 'the name zone is two lines high: the knobs of a row stay level');
  const index = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(index, /<link rel="stylesheet" href="knopf_liste\.css">/);
});

test('drosselProKnopf: at most one send per knob and 40 ms, the last value wins, knobs are independent', () => {
  const timer = []; const gesendet = [];
  const sende = drosselProKnopf((x, w) => gesendet.push([x.pfad, w]), 40, (f, ms) => { timer.push({ f, ms }); return timer.length; });
  const a = { pfad: 'a' }, b = { pfad: 'b' };
  sende(a, 0.1); sende(a, 0.2); sende(a, 0.3); sende(b, 0.9);
  assert.equal(timer.length, 2, 'one timer per knob, not per change');
  assert.deepEqual(timer.map((t) => t.ms), [40, 40]);
  assert.deepEqual(gesendet, [], 'nothing is sent before the timer fires');
  timer[0].f(); timer[1].f();
  assert.deepEqual(gesendet, [['a', 0.3], ['b', 0.9]], 'the last value of each knob');
  sende(a, 0.4);
  assert.equal(timer.length, 3, 'after the send a new change arms a new timer');
});

test('the cell: keys (arrows, PageUp/PageDown, Home/End) and double click reach beiWert; belegt() holds the page value back for BELEGT_MS after a change, gegriffen() only while held', () => {
  const gehoert = [];
  const z = neueKnopfZelle({ name: 'Cutoff', wert: 0.25, vorgabe: 0.5, beiWert: (v) => gehoert.push(v) });
  const knopf = z.zelle.querySelector('.kl-knopf');
  assert.ok(knopf, 'the master knob is in the cell');
  assert.equal(knopf.getAttribute('aria-valuemin'), '0');
  assert.equal(knopf.getAttribute('aria-valuemax'), '1');
  assert.equal(z.belegt(), false, 'untouched');
  knopf.dispatch('keydown', { key: 'ArrowUp' });
  knopf.dispatch('keydown', { key: 'PageUp' });
  knopf.dispatch('keydown', { key: 'End' });
  knopf.dispatch('keydown', { key: 'Home' });
  knopf.dispatch('keydown', { key: 'PageDown' });
  knopf.dispatch('keydown', { key: 'x' });
  assert.deepEqual(gehoert, [0.26, 0.36, 1, 0, 0], 'arrow 0.01, PageUp 0.1, End/Home the ends, PageDown clamped at 0, other keys nothing');
  knopf.dispatch('dblclick');
  assert.equal(gehoert.at(-1), 0.5, 'double click resets to the default');
  assert.equal(z.gegriffen(), false);
  assert.equal(z.belegt(), true, 'just changed: the older control state must not set the knob back');
  const jetzt = Date.now; Date.now = () => jetzt() + BELEGT_MS + 50;
  try { assert.equal(z.belegt(), false, 'later the control state may set it again'); } finally { Date.now = jetzt; }
  z.setze(0.9);
  assert.equal(gehoert.length, 6, 'setze never sends');
});
