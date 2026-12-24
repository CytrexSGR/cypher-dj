// The spectrum behind an EQ stage's curve: the samples in front of the stage and behind it, measured through the two tap slots, both given back
// when the face closes. The EQ face draws the input as a line and the output as the filled area behind its curve.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openStageSpectrum } from '../public/face/stage_spectrum.js';
import { baueEqFace } from '../public/face/eq.js';
import { neuesDokument } from './support/face_dom.mjs';
import { pultContainerPfad } from '../public/pult.js';

const hz = Array.from({ length: 120 }, (_, i) => 20.6 * 2 ** (i / 12));
const live = (db) => ({ state: 'live', silent: false, spectrum: { hz, db: hz.map(() => db) } });
function rig() {
  const views = [], removed = [];
  const feed = { add: (v) => { views.push(v); return { remove: () => removed.push(v.tap()), promote() {}, changed() {} }; } };
  return { views, removed, feed };
}

test('it listens in front of the stage and behind it, ahead of the pictures in the background, and gives both back', () => {
  const r = rig();
  const s = openStageSpectrum(3, { el: {}, feed: r.feed });
  assert.deepEqual(r.views.map((v) => [v.tap(), v.front]), [['ins/eq/3:in', true], ['ins/eq/3:out', true]]);
  s.close();
  assert.deepEqual(r.removed, ['ins/eq/3:in', 'ins/eq/3:out']);
});

test('the bands come as points over frequency, move softly and fall; a quiet point says why and draws nothing', () => {
  const r = rig();
  const s = openStageSpectrum(1, { el: {}, feed: r.feed });
  const [pre, post] = r.views;
  assert.deepEqual([s.step(1000).pre, s.step(1040).post], [null, null]);
  pre.draw(live(-20)); post.draw(live(-40));
  const a = s.step(1100);
  assert.equal(a.pre.length, 120);
  assert.equal(a.post.length, 120);
  assert.ok(a.pre[0][0] > 20 && a.pre.at(-1)[0] > 15000);
  assert.match(a.note, /input .* output/i);
  for (let t = 1140; t < 1600; t += 40) s.step(t);
  const settled = s.step(1640);
  assert.ok(Math.abs(settled.pre[0][1] + 20) < 0.5 && Math.abs(settled.post[0][1] + 40) < 0.5);
  const held = pultContainerPfad.slice(0, 2);
  pre.draw({ state: 'waiting', taps: held }); post.draw({ state: 'waiting', taps: held });
  const w = s.step(1700);
  assert.deepEqual([w.pre, w.post], [null, null]);
  assert.match(w.note, /PLACE A/);
  pre.draw({ state: 'live', silent: true, spectrum: null }); post.draw({ state: 'live', silent: true, spectrum: null });
  assert.equal(s.step(1800).note, 'SILENT');
});

test('the EQ face draws both behind its curve and closes them with itself', () => {
  const doc = neuesDokument(), host = doc.createElement('div');
  let next = { pre: null, post: null, note: 'CONNECTING', changed: true }, closed = 0;
  const spectrum = { step: () => next, close: () => closed++ };
  const face = baueEqFace(host, { get: () => undefined, set() {}, griff() {}, spectrum });
  const path = (cls) => host.finde(cls)[0].getAttribute('d') || '';
  face.live(1000);
  assert.equal(path('fa-eq-spectrum') + path('fa-eq-spectrum-pre'), '');
  const pts = hz.map((f) => [f, -30]);
  next = { pre: pts, post: pts, note: 'Measured', changed: true };
  face.live(1100);
  assert.ok(path('fa-eq-spectrum').length > 500 && path('fa-eq-spectrum-pre').length > 500);
  assert.doesNotMatch(path('fa-eq-spectrum') + path('fa-eq-spectrum-pre'), /NaN/);
  assert.ok(host.alles().some((e) => e.textContent === 'Measured'));
  face.zerstoere();
  assert.equal(closed, 1);
});
