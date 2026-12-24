// The measured picture of an echo or tail (face/wet_picture.js) against a feed double: which points it asks for, nothing while there is a reason to
// show nothing, a quiet picture on silence and on every state that is not live, at most 30 pictures a second, the computed model only as dashes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWetPicture, fallText } from '../public/face/wet_picture.js';
import { stageWetPicture, channelWetPicture } from '../public/face/wet_stage.js';
import { returnBehind } from '../public/face/wet_open.js';
import { envelopeColumns } from '../project/tap_envelope.ts';
import { syncDelayEcho } from '../public/face/wet_model.js';
import { neuesDokument } from './support/face_dom.mjs';

function rig(t, opt = {}) {
  const doc = neuesDokument(), stand = { pictures: 0, texts: [], dashed: 0, pen: 0, strides: [] };
  const ctx = new Proxy({}, { get: (_o, k) => (k === 'clearRect' ? () => {} : k === 'fillRect' ? (x, y, w, h) => { if (x === 0 && y === 0) { stand.pictures++; stand.texts = []; stand.dashed = 0; stand.strides = []; } }
    : k === 'fillText' ? (s) => stand.texts.push(s) : k === 'strokeRect' ? () => { stand.dashed++; } : k === 'moveTo' ? (x) => { stand.pen = x; }
      : k === 'lineTo' ? (x) => { stand.strides.push(Math.abs(x - stand.pen)); stand.pen = x; } : () => {}), set: () => true });
  const create = doc.createElement;
  doc.createElement = (tag) => {
    const e = create(tag);
    if (tag === 'canvas') e.getContext = () => ctx;
    e.replaceChildren = (...k) => { e.kinder.length = 0; e.append(...k); };
    return e;
  };
  let clock = 0;
  const real = globalThis.performance.now;
  t.mock.method(globalThis.performance, 'now', () => clock);
  void real;
  const views = [];
  const feed = {
    add(view) {
      const v = { ...view, changed: 0, removed: false };
      views.push(v);
      return { remove: () => { v.removed = true; }, promote: () => { v.promoted = true; }, changed: () => { v.changed++; } };
    },
  };
  const host = doc.createElement('div');
  const pic = createWetPicture(host, { title: 'MEASURED', feed, ...opt });
  const [inView, outView] = views;
  const one = (cls) => host.finde(cls)[0];
  return { doc, host, pic, stand, views, inView, outView, one, at: (ms) => { clock = ms; }, read: () => one('wet-read').textContent };
}
const burst = (w, from, amp = 0.5) => Float32Array.from({ length: w }, (_, i) => (i >= from && i < from + 960 ? amp * Math.sin(i / 8) : 0));
const chunk = (tap, l, r, w, slot, cursor = 0, ring = [w, w]) => ({ tap, ...envelopeColumns(l, r, w, cursor), slot, ring });

test('it asks for the point in front of the effect and the one behind it, both on purpose, and gives them back', (t) => {
  const r = rig(t, { mode: 'echo', out: () => 'ins/bk/1:out', input: () => 'ins/bk/1:in' });
  assert.deepEqual(r.views.map((v) => [v.tap(), v.front]), [['ins/bk/1:in', true], ['ins/bk/1:out', true]]);
  r.pic.destroy();
  assert.deepEqual(r.views.map((v) => v.removed), [true, true]);
});

test('a reason to show nothing: no point is asked for and the picture says the reason; refresh after it went', (t) => {
  let off = 'HALL IS OFF';
  const r = rig(t, { mode: 'tail', out: () => 'ret/1:pre', quiet: () => off });
  assert.equal(r.outView.tap(), null);
  assert.equal(r.inView.tap(), null);
  r.outView.draw({ state: 'none' });
  assert.ok(r.stand.texts.includes('HALL IS OFF'));
  off = null;
  r.pic.refresh();
  assert.equal(r.outView.tap(), 'ret/1:pre');
  assert.equal(r.outView.changed, 1);
  assert.equal(r.inView.changed, 0, 'a picture without a second point never asks for one');
});

test('silence is an empty picture that says so; a state that is not live drops what was shown', (t) => {
  const r = rig(t, { mode: 'tail', out: () => 'ret/1:pre' });
  r.outView.draw({ state: 'live', tap: 'ret/1:pre' });
  const zero = new Float32Array(9600);
  r.at(100);
  r.outView.envelope(chunk('ret/1:pre', zero, zero, 9600, 0));
  assert.ok(r.stand.texts.includes('SILENT'));
  const x = burst(9600, 2000);
  r.at(200);
  r.outView.envelope(chunk('ret/1:pre', x, x, 19200, 0, 9600));
  assert.ok(!r.stand.texts.includes('SILENT'));
  r.at(300);
  r.outView.draw({ state: 'still', tap: 'ret/1:pre' });
  assert.ok(r.stand.texts.includes('CORE STOPPED'));
  r.at(400);
  r.outView.draw({ state: 'live', tap: 'ret/1:pre' });
  assert.ok(r.stand.texts.includes('SILENT'), 'the old hit is not shown again');
  r.outView.draw({ state: 'waiting', tap: 'ret/1:pre', taps: ['deck/1', 'master'] });
  assert.ok(r.stand.texts.some((s) => s.startsWith('TWO PICTURES ARE LIVE')));
});

test('a hole in what arrived stays a hole: no line is drawn across it', (t) => {
  for (const mode of ['tail', 'echo']) {
    const r = rig(t, { mode, out: () => 'ins/bk/1:out', input: () => 'ins/bk/1:in' });
    r.inView.draw({ state: 'live', tap: 'ins/bk/1:in' });
    r.outView.draw({ state: 'live', tap: 'ins/bk/1:out' });
    const tone = (n) => Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(i / 8));   // loud on both sides of the hole
    const early = tone(9600), late = tone(96000);
    r.at(100);
    r.inView.envelope(chunk('ins/bk/1:in', early, early, 9600, 0));
    r.outView.envelope(chunk('ins/bk/1:out', early, early, 9600, 1));
    r.at(200);
    r.inView.envelope(chunk('ins/bk/1:in', late, late, 96000, 0, 57600));
    r.at(300);
    r.outView.envelope(chunk('ins/bk/1:out', late, late, 96000, 1, 57600));
    const across = r.stand.strides.filter((d) => d > 5 && d < 600);   // one column is about a pixel, a grid line the whole width (640)
    assert.ok(r.stand.strides.length > 40, `${mode}: ${r.stand.strides.length} strides`);
    assert.deepEqual(across, [], mode);
  }
});

test('where nothing is above the floor no line is drawn: silence does not lie as a stripe along the picture', (t) => {
  for (const mode of ['tail', 'echo']) {
    const r = rig(t, { mode, out: () => 'ins/bk/1:out', input: () => 'ins/bk/1:in' });
    r.inView.draw({ state: 'live', tap: 'ins/bk/1:in' });
    r.outView.draw({ state: 'live', tap: 'ins/bk/1:out' });
    const x = burst(96000, 60000);   // one hit of 20 ms in two seconds
    r.at(100);
    r.inView.envelope(chunk('ins/bk/1:in', x, x, 96000, 0));
    r.at(200);
    r.outView.envelope(chunk('ins/bk/1:out', x, x, 96000, 1));
    const steps = r.stand.strides.filter((d) => d <= 5 && d > 0).length;   // from one column to the next
    assert.ok(steps > 0 && steps < 60, `${mode}: ${steps} steps`);
  }
});

test('at most 30 pictures a second, however often the chunks come', (t) => {
  const r = rig(t, { mode: 'tail', out: () => 'ret/1:pre' });
  r.outView.draw({ state: 'live', tap: 'ret/1:pre' });
  const x = burst(960, 0), before = r.stand.pictures;
  for (let ms = 5; ms <= 1000; ms += 5) { r.at(ms); r.outView.envelope(chunk('ret/1:pre', x, x, 960 * (ms / 5 + 1), 0, 960 * ms / 5)); }
  assert.ok(r.stand.pictures - before <= 32, `${r.stand.pictures - before}`);
  assert.ok(r.stand.pictures - before >= 20);
});

test('echo: the computed repeats stand behind the measured input hits, the measured ones are named by beats and level', (t) => {
  const beat = 24000, r = rig(t, { mode: 'echo', out: () => 'ins/bk/1:out', input: () => 'ins/bk/1:in', model: () => ({ echo: syncDelayEcho({ k1: 0.3889, k2: 0.5 }) }),
    clock: { bpm: () => 120, beat: () => 8, perBar: () => 4 } });
  r.inView.draw({ state: 'live', tap: 'ins/bk/1:in' });
  r.outView.draw({ state: 'live', tap: 'ins/bk/1:out' });
  const n = 2 * beat, hit = burst(n, 2400), zero = new Float32Array(n);
  const echoL = burst(n, 2400 + 0.75 * beat), echoR = burst(n, 2400 + 1.5 * beat, 0.175);
  r.at(100);
  r.inView.envelope(chunk('ins/bk/1:in', hit, hit, n, 0));
  r.at(200);
  r.outView.envelope(chunk('ins/bk/1:out', echoL, echoR, n, 1));
  assert.ok(r.stand.dashed >= 2, `${r.stand.dashed} computed repeats`);
  assert.ok(r.stand.texts.includes('+0.75 · −6'), r.stand.texts.join('|'));
  assert.ok(r.stand.texts.includes('+1.5 · −15'), r.stand.texts.join('|'));
  const keys = r.one('wet-keys').kinder.map((k) => k.textContent);
  assert.deepEqual(keys, ['in', 'out left', 'out right', 'computed']);
});

test('echo without a point in front: the peaks carry their unit and nothing is called a repeat', (t) => {
  const r = rig(t, { mode: 'echo', out: () => 'pad/1', clock: { bpm: () => 120, beat: () => 8, perBar: () => 4 } });
  r.outView.draw({ state: 'live', tap: 'pad/1' });
  const x = burst(48000, 24000);
  r.at(100);
  r.outView.envelope(chunk('pad/1', x, x, 48000, 0));
  assert.ok(r.stand.texts.includes('−6 dB'), r.stand.texts.join('|'));
  assert.equal(r.read(), 'last 8 beats · peaks in dB');
});

test('a modular stage: only echo and reverb graphs get a picture, the DJ channels only where there is a tap', (t) => {
  const r = rig(t, { mode: 'tail', out: () => null });
  const host = r.doc.createElement('div');
  const taps = [];
  const feed = { add: (v) => { taps.push(v); return { remove() {}, promote() {}, changed() {} }; } };
  let stage = { graph: 'fx-delay-sync', slot: 4, an: true, werte: { k1: 0.5, k2: 0.5 } };
  assert.ok(stageWetPicture(host, { insert: () => stage, feed }));
  assert.deepEqual(taps.map((v) => v.tap()), ['ins/bk/4:in', 'ins/bk/4:out']);
  stage = { ...stage, an: false };
  assert.deepEqual(taps.map((v) => v.tap()), [null, null], 'a stage that is off claims no tap');
  assert.equal(stageWetPicture(host, { insert: () => ({ graph: 'fx-eq4', slot: 1 }), feed }), null);
  taps.length = 0;
  assert.ok(channelWetPicture(host, { kanal: 'deck/1', graph: 'fx-hall-weit', feed }));
  assert.deepEqual(taps.map((v) => v.tap()), [null, 'deck/1'], 'a channel has one point, behind the whole strip');
  assert.ok(channelWetPicture(host, { kanal: 'master', graph: 'fx-echo', feed }));
  for (const [kanal, graph] of [['fx/3', 'fx-echo'], ['fx/4', 'fx-hall-weit'], ['deck/1', 'fx-eq4'], ['deck/1', '']]) {
    assert.equal(channelWetPicture(host, { kanal, graph, feed }), null, `${kanal} ${graph}`);
  }
});

test('the return behind a send: of the strudel module, the loop player and a machine', () => {
  const delay = { inserts: [{ id: 'i1', art: 'bk', graph: 'fx-delay-sync' }] };
  const p = { live: true, plaetze: [{}, { gruppe: 'g2' }], returns: [
    { id: 'r1', strudel: { art: 'hall' } }, { id: 'r2', strudel: { art: 'delay' }, ...delay }, { id: 'r3', loopdeck: { art: 'delay' }, ...delay },
    { id: 'r4', gruppe: 'g2', name: 'DELAY B', ...delay }] };
  const found = (art, owner, place) => returnBehind(p, { art, owner, place })?.id ?? null;
  assert.deepEqual([found('hall', 'strudel'), found('delay', 'strudel'), found('delay', 'loopdeck'), found('hall', 'loopdeck')], ['r1', 'r2', 'r3', null]);
  assert.equal(found('delay', 'machine', 2), 'r4', 'the delay return the group of the place owns');
  assert.equal(returnBehind(null, { art: 'hall', owner: 'strudel' }), null);
});

test('the fall in words', () => {
  assert.equal(fallText(null), '');
  assert.equal(fallText({ drop: { lo: null, mid: null, hi: null } }), 'ringing: not yet 20 dB under its peak');
  assert.equal(fallText({ drop: { lo: 1.2, mid: 0.8, hi: null } }), '20 dB down after LOW 1.20 s · MID 0.80 s · HIGH –');
});
