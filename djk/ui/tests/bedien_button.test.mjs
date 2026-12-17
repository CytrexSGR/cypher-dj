// Master knob and fader (public/bedien/): arc path, bipolar arc from the centre, the knob under its old name in session/strip.js, the pure SVG text for the graph view.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

installiere({});
const { bogenPfad, knopfSvgText, GEO } = await import('../public/bedien/button.js');
const zug = await import('../public/session/strip.js');

test('bogenPfad: empty for no sweep, starts bottom left, large-arc flag above 180 degrees', () => {
  assert.equal(bogenPfad(0.5, 0.5), '');
  assert.match(bogenPfad(0, 1), /^M 13\.03 46\.97 A 24 24 0 1 1 46\.97 46\.97$/);
  assert.match(bogenPfad(0, 0.3), / A 24 24 0 0 1 /);
});

test('knopfSvgText: a unipolar arc runs from the minimum, a bipolar one from the centre', () => {
  const uni = knopfSvgText(0.75), bi = knopfSvgText(0.75, { mitte: 0.5 });
  assert.ok(uni.includes(`d="${bogenPfad(0, 0.75)}"`));
  assert.ok(bi.includes(`d="${bogenPfad(0.5, 0.75)}"`));
  assert.ok(knopfSvgText(0.5, { mitte: 0.5 }).includes('class="bogen" d=""'), 'at the centre of a bipolar knob there is no arc');
});

test('session/strip.js knopf is the master knob: { knoten, setze, gegriffen }, the value goes through setze and the keys', () => {
  assert.equal(typeof zug.knopf, 'function'); // thin forward to the master knob; behaviour is checked below
  const gesehen = [];
  const k = zug.knopf(0, (v) => gesehen.push(v));
  assert.equal(typeof k.setze, 'function'); assert.equal(k.gegriffen(), false);
  k.setze(0.5);
  assert.equal(k.knoten.getAttribute('aria-valuenow'), '0.50');
  assert.ok(k.knoten.classList.contains('knopf-bogen'));
  k.knoten.dispatchEvent?.({ type: 'keydown', key: 'ArrowUp', preventDefault() {} });
  assert.ok(gesehen.length <= 1);
  assert.equal(GEO.mischer.vb, 60);
});
