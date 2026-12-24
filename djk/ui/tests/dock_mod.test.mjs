// Modulation on the front knobs of the dock cards: the knob draws an arc from its set value to the modulated one, the set value and its readout stay.
// One frame loop for all knobs of a dock: it runs only while a knob is targeted, at most 30 pictures a second, only for knobs that are shown.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

installiere();
const { neuerDrehknopf, neueRingSchleife } = await import('../public/dock/drehknopf.js');

const knopf = () => { const k = neuerDrehknopf({ w: 'karte-knopf', name: 'Cut', titel: 'Cut', lies: () => 0.5, setze() {}, text: (v) => v.toFixed(2) }); k.frisch(); return k; };
const ring = (k) => k.querySelector('.w-mod')?.getAttribute('d') ?? '';

test('modRing draws an arc over the set value and leaves readout and value alone', () => {
  const k = knopf();
  assert.equal(k.querySelector('.w-mod'), null, 'no path before something is modulated');
  k.modRing(0.8);
  assert.ok(ring(k).startsWith('M '));
  assert.equal(k.querySelector('.w-dreh-wert').textContent, '0.50');
  assert.equal(k.getAttribute('aria-valuenow'), '0.50');
  k.modRing(null); assert.equal(ring(k), '');
  k.modRing(0.2); assert.ok(ring(k));
  k.modRing(undefined); assert.equal(ring(k), '');
});

function schleife() {
  const s = { jetzt: 0, frames: [], sichtbar: true };
  s.ringe = neueRingSchleife({ rahmen: (f) => { s.frames.push(f); return s.frames.length; }, abbrechen() {}, sichtbar: () => s.sichtbar, jetzt: () => s.jetzt });
  s.bild = (ms = 40) => { s.jetzt += ms; const f = s.frames.splice(0); for (const x of f) x(); };
  return s;
}

test('the loop runs only while a knob is targeted', () => {
  const s = schleife(), k = knopf();
  let w;
  s.ringe.nimm(k, () => w);
  s.ringe.an();
  assert.equal(s.frames.length, 0);
  w = 0.9; s.ringe.an();
  assert.equal(s.frames.length, 1);
  s.bild(); assert.ok(ring(k)); assert.equal(s.frames.length, 1);
  w = undefined; s.bild();
  assert.equal(ring(k), ''); assert.equal(s.frames.length, 0);
});

test('a knob that is not shown is not drawn, and leere() forgets every knob', () => {
  const s = schleife(), k = knopf();
  s.ringe.nimm(k, () => 0.9);
  k.offsetParent = null;
  s.ringe.an(); s.bild();
  assert.equal(ring(k), '');
  k.offsetParent = {};
  s.bild(); assert.ok(ring(k));
  s.ringe.leere(); s.bild();
  assert.equal(s.frames.length, 0);
});
