// The oscilloscope picture without a browser: the words on it, what it keeps from picture to picture and that a quiet state drops everything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWave, readoutText, quietText, corrText, TRACES } from '../public/scope/wave.js';
import { placeWave } from '../public/scope/machine_wave.js';
import { instrumentTap } from '../public/instruments_view.js';
import { pultContainerPfad } from '../public/pult.js';
import { baueSaettFace, saettParameterTabelle } from '../public/face/sat.js';
import { spectrumBehind } from '../public/scope/behind_curve.js';
import { neuesDokument } from './support/face_dom.mjs';

const scope = (hz, more = {}) => ({ hz, note: hz ? 'A2' : null, cents: hz ? 3 : null, periods: hz ? 2 : null, span_ms: 18, l: Float32Array.of(0, 0.5, -0.5),
  r: Float32Array.of(0, 0.5, -0.5), ...more });
const live = (more = {}) => ({ state: 'live', tap: 'deck/1', silent: false, peak_db: -6.02, rms_db: -9, scope: scope(110),
  stereo: { correlation: 0.98, width_db: -14.2, vector: new Int8Array([0, 40, 5, -30]) }, spectrum: null, ...more });

test('wave: the readout names note, frequency and level; without a pitch it says so', () => {
  assert.equal(readoutText(live()), 'A2 +3 ct · 110.0 Hz · peak −6.0 dB');
  assert.equal(readoutText(live({ scope: scope(null), peak_db: -20 })), 'no pitch · peak −20.0 dB');
  assert.equal(readoutText(live({ silent: true, scope: null })), '');
});

test('wave: every quiet state has its words; waiting names who holds the two slots', () => {
  assert.equal(quietText({ state: 'gone' }), 'NOTHING HERE TO LISTEN TO');
  assert.equal(quietText({ state: 'still' }), 'CORE STOPPED');
  assert.equal(quietText({ state: 'unavailable' }), 'NO SAMPLES FROM THE CORE');
  assert.equal(quietText({ state: 'connecting' }), 'CONNECTING');
  assert.equal(quietText(live({ silent: true })), 'SILENT');
  assert.equal(quietText(live()), '');
  assert.equal(quietText({ state: 'waiting', taps: [pultContainerPfad[0], 'strom/2'] }), 'TWO PICTURES ARE LIVE: PLACE A, STREAM 2 · CLICK TO WATCH THIS ONE');
  assert.equal(quietText({ state: 'busy', taps: ['spur/1:post', 'pm:post'] }), 'BOTH SAMPLE TAPS LENT ELSEWHERE: TRACK 1, PRODUCTION MASTER');
});

function rig() {
  const doc = neuesDokument(), host = doc.createElement('div');
  const added = [], feed = { add: (v) => { added.push(v); return { remove: () => { v.removed = true; }, promote: () => { v.promoted = true; }, changed: () => { v.changes = (v.changes ?? 0) + 1; } }; } };
  const wave = createWave(host, { tap: 'deck/1', label: 'PLACE A', feed });
  const text = (cls) => wave.node.finde(cls)[0].textContent;
  return { doc, host, added, wave, text };
}

test('wave: it registers one consumer, asks for its point and keeps a short trail of traces', () => {
  const r = rig();
  assert.equal(r.added.length, 1);
  assert.equal(r.added[0].tap(), 'deck/1');
  assert.equal(r.text('wv-name'), 'PLACE A');
  for (let i = 0; i < TRACES + 3; i++) r.added[0].draw(live());
  assert.equal(r.wave.kept(), TRACES);
  assert.equal(r.text('wv-read'), 'A2 +3 ct · 110.0 Hz · peak −6.0 dB');
  assert.equal(r.text('wv-corr'), 'CORR +0.98 · WIDTH −14 dB');
  assert.equal(r.text('wv-note'), '');
});

test('wave: a quiet state drops the trail at once, never old data', () => {
  const r = rig();
  r.added[0].draw(live());
  r.added[0].draw({ state: 'gone', tap: 'deck/1' });
  assert.equal(r.wave.kept(), 0);
  assert.equal(r.text('wv-read'), '');
  assert.equal(r.text('wv-corr'), '');
  assert.equal(r.text('wv-note'), 'NOTHING HERE TO LISTEN TO');
  r.added[0].draw(live({ silent: true, scope: null }));
  assert.equal(r.wave.kept(), 0);
  assert.equal(r.text('wv-note'), 'SILENT');
});

test('wave: the machine picture asks only while the machine is there and WAVE is on; the choice is remembered per place', () => {
  const doc = neuesDokument(), added = [], store = new Map();
  const feed = { add: (v) => { added.push(v); return { remove() {}, promote: () => { v.promoted = true; }, changed() {} }; } };
  const st = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const w = placeWave(3, 'pad/1', { compact: true, store: st, feed, doc });
  assert.equal(added[0].tap(), null, 'no machine yet');
  assert.equal(added[0].front, false);
  w.set(true);
  assert.equal(added[0].tap(), null, 'off until asked for: the DJ view keeps its room');
  w.key.feuere('click');
  assert.equal(added[0].tap(), 'pad/1');
  assert.equal(w.box.hidden, false);
  assert.equal(added[0].promoted, true);
  assert.equal(store.get('djk-wave-3'), '1');
  const again = placeWave(3, 'pad/1', { compact: true, store: st, feed, doc });
  again.set(true);
  assert.equal(added[1].tap(), 'pad/1', 'remembered on');
  again.key.feuere('click');
  assert.equal(added[1].tap(), null);
  assert.equal(again.box.hidden, true);
  // the pop-up has no key, is always on and comes first
  const large = placeWave(3, 'pad/1', { compact: false, store: st, feed, doc });
  large.set(true);
  assert.equal(large.key, null);
  assert.deepEqual([added[2].tap(), added[2].front], ['pad/1', true]);
});

test('wave: the instrument of a stream is heard raw, one on a place behind its strip', () => {
  assert.deepEqual(instrumentTap('erz/5'), { tap: 'strom/5', label: 'STREAM 5 · THE INSTRUMENT, BEFORE THE CHANNEL STRIP' });
  assert.equal(instrumentTap('deck/1').tap, 'deck/1');
  assert.equal(instrumentTap('master'), null);
});

test('wave: the stereo line, long and short', () => {
  assert.equal(corrText({ correlation: -0.2, width_db: -200 }), 'CORR −0.20 · WIDTH −∞ dB');
  assert.equal(corrText({ correlation: 1, width_db: -14.2 }, true), '+1.00 · −14 dB');
});

test('saturator: it listens in front of and behind the stage and runs the measured input along its curve', () => {
  const doc = neuesDokument(), host = doc.createElement('div'), added = [], removed = [];
  const feed = { add: (v) => { added.push(v); return { remove: () => removed.push(v.tap()), promote() {}, changed() {} }; } };
  const values = { drive: 12, out: 0, mix: 1, kurve: 2, decke: -6, knie: 0 };
  const face = baueSaettFace(host, { get: (n) => values[n], set: () => Promise.resolve(true), parameter: saettParameterTabelle(), taps: { slot: 4 }, feed });
  assert.deepEqual(added.map((v) => [v.tap(), v.front]), [['ins/saett/4:in', true], ['ins/saett/4:out', true]]);
  const d = (cls) => host.finde(cls)[0].getAttribute('d') || '';
  assert.equal(d('fa-signal'), '');
  const l = Float32Array.from({ length: 512 }, (_, i) => 0.9 * Math.sin(i / 20));
  added[0].draw({ state: 'live', silent: false, peak_db: -1, scope: { hz: null, l, r: l, periods: null, span_ms: 20 }, stereo: null });
  face.live(1000);
  assert.ok(d('fa-signal').split('M').length > 100, 'a dot per sampled input value');
  assert.doesNotMatch(d('fa-signal') + d('fa-signal-now'), /NaN/);
  // the dots lie on the drawn curve: every y is the curve at its x, so a clipped input stops at the ceiling
  const at = d('fa-signal-now');
  face.live(1100);
  assert.notEqual(d('fa-signal-now'), at, 'the point wanders');
  added[0].draw({ state: 'gone' });
  face.live(1200);
  assert.equal(d('fa-signal') + d('fa-signal-now'), '', 'never old data');
  face.zerstoere();
  assert.deepEqual(removed, ['ins/saett/4:in', 'ins/saett/4:out']);
});

test('saturator: the pictures before and after are drawn to one full height, so a level change is seen', () => {
  const doc = neuesDokument(), host = doc.createElement('div'), added = [];
  const feed = { add: (v) => { added.push(v); return { remove() {}, promote() {}, changed() {} }; } };
  const values = { drive: 0, out: 0, mix: 1, kurve: 0, decke: 0, knie: 0 };
  const face = baueSaettFace(host, { get: (n) => values[n], set: () => Promise.resolve(true), parameter: saettParameterTabelle(), taps: { slot: 1 }, feed });
  const height = () => host.finde('wv-scale').map((e) => e.textContent.split(' · ')[0]);
  const at = (a) => ({ state: 'live', silent: false, peak_db: 20 * Math.log10(a), scope: { hz: null, l: Float32Array.of(0, a, -a), r: Float32Array.of(0, a, -a),
    periods: null, span_ms: 20 }, stereo: null });
  added[0].draw(at(0.3));
  added[1].draw(at(0.9));
  assert.deepEqual(height(), ['full −0.9 dB', 'full −0.9 dB'], 'the quieter one follows without a new picture of its own');
  added[1].draw({ state: 'gone' });
  added[0].draw(at(0.3));
  assert.match(height()[0], /^full −[1-9]\d*\.\d dB$/, 'a picture that went quiet no longer holds the height up');
  assert.equal(height()[1], '');
  face.zerstoere();
});

test('filter curve: the measured spectrum of the instrument lies behind it, only while it delivers', () => {
  const doc = neuesDokument(), svg = doc.createElement('svg'), added = [], removed = [];
  const feed = { add: (v) => { added.push(v); return { remove: () => removed.push(1), promote() {}, changed() {} }; } };
  const title = doc.createElement('span');
  title.textContent = 'Filter response (model)';
  const stop = spectrumBehind(svg, { tap: 'strom/5', feed, doc, width: 200, height: 90, pad: 4, title });
  assert.deepEqual([added[0].tap(), added[0].front], ['strom/5', true]);
  const path = svg.kinder.find((e) => e.klassen.has('fp-kurve-spektrum'));
  assert.equal(svg.kinder[0], path, 'behind everything else');
  const hz = [20, 200, 2000, 16000];
  added[0].draw({ state: 'live', silent: false, spectrum: { hz, db: [-10, -30, -50, -90] } });
  const d = path.getAttribute('d');
  assert.match(d, /^M4\.0 86\.0L4\.0 /);
  assert.doesNotMatch(d, /NaN/);
  assert.match(title.textContent, /measured output/);
  added[0].draw({ state: 'still' });
  assert.equal(path.getAttribute('d'), '');
  assert.equal(title.textContent, 'Filter response (model)');
  stop();
  assert.equal(removed.length, 1);
});

test('wave: a click takes a slot, a new point starts empty, destroy gives the consumer back', () => {
  const r = rig();
  r.added[0].draw(live());
  r.wave.node.feuere('click');
  assert.equal(r.added[0].promoted, true);
  r.wave.set('strom/5', 'STREAM 5');
  assert.equal(r.added[0].tap(), 'strom/5');
  assert.equal(r.added[0].changes, 1);
  assert.equal(r.wave.kept(), 0);
  assert.equal(r.text('wv-name'), 'STREAM 5');
  r.wave.set(null);
  assert.equal(r.added[0].tap(), null);
  assert.equal(r.wave.node.hidden, true);
  r.wave.destroy();
  assert.equal(r.added[0].removed, true);
});
