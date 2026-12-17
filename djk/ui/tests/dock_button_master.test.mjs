// The knob and the LEVEL of the dock cards use the masters of bedien/ (rule 1 of bedien/README.md): the knob IS the master knob with a readout, LEVEL is a range input on the
// fader taper. Behaviour (drag, Shift = fine, wheel, keys, double click, ende) is kept; the dock stylesheet draws no knob of its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere } from './helpers/pages_mock.mjs';

installiere();
const { neuerDrehknopf, neuerLevelFader, FEIN_PX } = await import('../public/dock/drehknopf.js');
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const lies = (...p) => fs.readFileSync(path.join(PUBLIC, ...p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

test('the dock knob is the master knob: class knopf, the SVG parts of button.js, readout and name inside, no own rad', () => {
  const k = neuerDrehknopf({ w: 'karte-knopf', name: 'Size', titel: 'Size of Hall', farbe: '#e0563b', lies: () => 0.5, setze() {}, text: (v) => v.toFixed(2), vorgabe: 0.3 });
  assert.ok(k.classList.contains('knopf') && k.classList.contains('w-dreh'));
  assert.equal(k.getAttribute('data-w'), 'karte-knopf');
  assert.equal(k.getAttribute('role'), 'slider');
  for (const teil of ['.spur', '.bogen', '.ring', '.zeiger']) assert.ok(k.querySelector(teil), `master part ${teil}`);
  assert.equal(k.querySelector('.w-dreh-rad'), null, 'a big knob has no own wheel element');
  assert.equal(k.querySelector('.w-dreh-name').textContent, 'Size');
  k.frisch(); assert.equal(k.querySelector('.w-dreh-wert').textContent, '0.50');
  assert.equal(k.getAttribute('aria-valuetext'), '0.50');
});

test('the dock knob keeps its gestures: Shift = fine drag, keys 0.02 / Shift 0.005 and ende, wheel with a debounced ende, double click = the default', async () => {
  const log = [];
  let wert = 0.5;
  const k = neuerDrehknopf({ w: 'x', name: 'N', titel: 'T', lies: () => wert, setze: (v) => { wert = v; log.push(['setze', Number(v.toFixed(4))]); }, ende: () => log.push(['ende']), text: (v) => v.toFixed(2), vorgabe: 0.25 });
  k.frisch();
  k.dispatch('pointerdown', { clientY: 100, pointerId: 1 });
  k.dispatch('pointermove', { clientY: 40, pointerId: 1, shiftKey: true });
  k.dispatch('pointerup', { pointerId: 1 });
  assert.deepEqual(log, [['setze', 0.6], ['ende']], 'Shift drags at a quarter of the speed');
  log.length = 0;
  k.dispatch('keydown', { key: 'ArrowUp' }); k.dispatch('keydown', { key: 'ArrowDown', shiftKey: true }); k.dispatch('keydown', { key: 'a' });
  assert.deepEqual(log, [['setze', 0.62], ['ende'], ['setze', 0.615], ['ende']]);
  log.length = 0;
  let gestoppt = 0;
  k.dispatch('keydown', { key: 'ArrowLeft', stopPropagation: () => { gestoppt++; } });
  assert.equal(gestoppt, 1, 'an arrow key does not reach the page shortcuts');
  log.length = 0;
  k.dispatch('wheel', { deltaY: -100 });
  assert.deepEqual(log, [['setze', 0.615]]);
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(log, [['setze', 0.615], ['ende']], 'the wheel gesture ends after the pause');
  log.length = 0;
  k.dispatch('dblclick');
  assert.deepEqual(log, [['setze', 0.25], ['ende']]);
});

test('a pan knob draws its arc from the centre; a small send knob keeps the number in the cap', () => {
  const pan = neuerDrehknopf({ w: 'p', name: 'Pan', titel: 'Pan', lies: () => 0.25, setze() {}, text: (v) => String(v), vorgabe: 0.5, mitte: 0.5 });
  pan.frisch();
  const d = pan.querySelector('.bogen').getAttribute('d');
  assert.ok(d && d.startsWith('M '), 'an arc is drawn');
  const voll = neuerDrehknopf({ w: 'p', name: 'Pan', titel: 'Pan', lies: () => 0.25, setze() {}, text: (v) => String(v), vorgabe: 0.5 });
  voll.frisch();
  assert.notEqual(voll.querySelector('.bogen').getAttribute('d'), d, 'without `mitte` the arc starts at the minimum');
  const klein = neuerDrehknopf({ w: 's', name: 'x', titel: 'Send A', lies: () => 0, setze() {}, text: () => 'off', klein: true, nummer: 3 });
  assert.ok(klein.classList.contains('knopf') && klein.classList.contains('klein'));
  assert.equal(klein.querySelector('.w-dreh-rad').textContent, '3');
  assert.equal(klein.querySelector('.w-dreh-wert'), null);
});

test('LEVEL is a range input on the fader taper (master fader look): shows the dB, writes dB, wheel and double click work, -60 dB and below is off', () => {
  const log = [];
  let db = -6;
  const e = neuerLevelFader({ w: 'karte-level', name: 'Level', titel: 'Level of Echo', farbe: '#e0a33e', lies: () => db, schreibe: (x) => { db = x; log.push(x); } });
  const r = e.querySelector('input');
  assert.equal(r.getAttribute('type') ?? r.type, 'range');
  assert.equal(r.getAttribute('max'), '1000');
  assert.equal(e.querySelector('.w-dreh'), null);
  e.frisch();
  assert.equal(e.querySelector('.w-level-wert').textContent, '-6.0 dB');
  assert.equal(r.value, '720');
  e.dispatch('wheel', { deltaY: -100 });
  assert.equal(log.at(-1), -5, 'the wheel moves 2 % of the travel');
  assert.equal(e.querySelector('.w-level-wert').textContent, '-5.0 dB');
  r.dispatch('dblclick');
  assert.equal(log.at(-1), 0); assert.equal(r.value, '850');
  r.value = '40'; r.dispatch('input');
  assert.equal(log.at(-1), -200, 'at the bottom of the travel the level is off');
  assert.equal(e.querySelector('.w-level-wert').textContent, '-inf');
  r.dispatch('pointerdown');
  db = -20; e.frisch();
  assert.equal(r.value, '40', 'not refreshed while the fader is dragged or was just moved');
});

test('LEVEL: Shift drag is fine (1/600 of the travel per pixel, the shell takes the drag over); without Shift the browser drags and the shell does not move the cap', () => {
  const log = [];
  let db = -6;
  const e = neuerLevelFader({ w: 'karte-level', name: 'Level', titel: 'Level of Echo', lies: () => db, schreibe: (x) => { db = x; log.push(x); } });
  const r = e.querySelector('input');
  e.frisch();
  assert.equal(FEIN_PX, 600);
  let verhindert = 0, gefangen = 0;
  r.setPointerCapture = () => { gefangen++; };
  r.dispatch('mousedown', { shiftKey: true, preventDefault: () => { verhindert++; } });
  r.dispatch('pointerdown', { shiftKey: true, clientX: 100, pointerId: 1, preventDefault: () => { verhindert++; } });
  assert.equal(verhindert, 2, 'with Shift the native drag is stopped'); assert.equal(gefangen, 1);
  r.dispatch('pointermove', { clientX: 160, shiftKey: true });   // 60 px = 0.1 of the travel = 100 steps
  assert.equal(r.value, '820', '60 px move the cap by 100 of 1000 steps, not by the 56 px of the input');
  assert.equal(log.length, 1);
  r.dispatch('pointerup', {});
  r.dispatch('pointermove', { clientX: 400 });
  assert.equal(r.value, '820', 'after the pointer is up the shell does not follow');
  r.value = '500'; log.length = 0;
  r.dispatch('mousedown', { preventDefault: () => { verhindert++; } });
  r.dispatch('pointerdown', { clientX: 100, pointerId: 2, preventDefault: () => { verhindert++; } });
  r.dispatch('pointermove', { clientX: 150 });
  assert.equal(verhindert, 2, 'without Shift nothing is stopped'); assert.equal(r.value, '500'); assert.equal(log.length, 0);
});

test('LEVEL: arrow keys step the dB by the rounding step even where the thumb step would be swallowed (tasteMerke / tasteWert), and do not reach the page shortcuts', () => {
  const log = [];
  let db = -6;
  const e = neuerLevelFader({ w: 'karte-level', name: 'Level', titel: 'Level of Echo', lies: () => db, schreibe: (x) => { db = x; log.push(x); } });
  const r = e.querySelector('input');
  e.frisch();
  let gestoppt = 0;
  r.dispatch('keydown', { key: 'ArrowUp', stopPropagation: () => { gestoppt++; } });
  r.dispatch('input');   // the browser has not moved the thumb (a swallowed step): the key still moves the level by 0.5 dB
  assert.equal(log.at(-1), -5.5, 'one arrow key = 0.5 dB at least'); assert.equal(gestoppt, 1);
  r.dispatch('keydown', { key: 'ArrowDown', stopPropagation: () => { gestoppt++; } });
  r.dispatch('input');
  assert.equal(log.at(-1), -6); assert.equal(gestoppt, 2);
  r.dispatch('keydown', { key: 'a', stopPropagation: () => { gestoppt++; } });
  assert.equal(gestoppt, 2, 'other keys are left alone');
});

test('the dock stylesheets draw no knob of their own (no conic ring, no own pointer): the master draws it', () => {
  for (const f of [['dock', 'dock.css'], ['werkbank', 'mix.css'], ['werkbank', 'tracks.css']]) {
    const css = lies(...f);
    assert.ok(!/conic-gradient/.test(css), `${f.join('/')}: no conic knob`);
    assert.ok(!/\.w-dreh-rad(::| \{[^}]*(border-radius|background))/.test(css), `${f.join('/')}: no own ring`);
  }
  assert.ok(!/\.w-dreh[^{]*\{[^}]*(background|conic)/.test(lies('dock', 'dock.css')), 'a knob rule only sizes, places and marks focus: no background');
});

test('the GLUE knob of the live dock is 80 px wide even under the live window (its rule outweighs the 56 px of dock.css)', () => {
  const css = lies('live_dock', 'master.css');
  assert.ok(/#live-fenster \.live-glue \.w-dreh[^{]*\{[^}]*width: 80px/.test(css));
  assert.ok(/:is\([^)]*#live-fenster[^)]*\) \.w-dreh \{[^}]*width: 56px/.test(lies('dock', 'dock.css')));
});
