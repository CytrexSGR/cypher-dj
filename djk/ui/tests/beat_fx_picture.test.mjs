// Beat FX picture: the computed repeats, the gate and the sweep formulas are pinned to the REAL BeatFx unit of the core
// (tests/support/beat_fx_reference.cpp) and to the lines of beatfx.cpp; the builder reads the unit at every frame and says what is computed and measured.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { repeatsOf, gateGain, curveOf, vinylSpeed, reverbDb, spanBeats, beatFxModel, envelopeColumns, SPIRAL_ALLPASS_SAMPLES, FX_ARTEN } from '../public/beat_fx_model.js';
import { baueBeatFxBild } from '../public/beat_fx_picture.js';
import { neuesDokument } from './support/face_dom.mjs';

const REF = JSON.parse(fs.readFileSync(new URL('support/beat_fx_reference.json', import.meta.url), 'utf8'));
const DSP = fs.readFileSync(new URL('../../core/src/beatfx.cpp', import.meta.url), 'utf8');
const nah = (a, b, what) => assert.ok(Math.abs(a - b) < 2e-3, `${what}: ${a} != ${b}`);

test('repeats equal what the core unit puts out, per side', () => {
  for (const c of REF.echoes) {
    const hits = repeatsOf({ art: c.art, beats: c.beats, wet: c.wet, param1: c.param1 }, 4.5 * c.beats);
    for (const [side, measured] of [['L', c.l], ['R', c.r]]) {
      for (let n = 0; n < 5; n++) {
        const hit = hits.find((h) => Math.round(h.beat / c.beats) === n && (h.side === null || h.side === side));
        nah(hit?.level ?? 0, measured[n], `art ${c.art} beats ${c.beats} wet ${c.wet} param ${c.param1} ${side} repeat ${n}`);
      }
    }
  }
});

test('the gate gain equals the core unit', () => {
  for (const c of REF.gate) for (const s of c.samples) nah(gateGain({ beats: c.beats, wet: c.wet, param1: c.param1 }, s.p * c.beats), s.gain, `gate ${c.beats} ${c.param1} at ${s.p}`);
});

test('the sweep, spiral and reverb formulas are the lines of beatfx.cpp', () => {
  for (const line of ['200.0 * std::exp2(5.0 * (0.5 - 0.5 * std::cos(2.0 * M_PI * p)))', '48.0 + 192.0 * dreieck(p)', '300.0 * std::exp2(4.0 * dreieck(p))',
    '1000.0 * std::exp2(4.3 * param_)', '0.9f * param_', '0.95f * param_', 'const double decay = beats_ * spb / SR;', '1.0 - static_cast<double>(roll_n_) / T',
    '0.1f + 0.8f * param_', 'std::min(1.0, 8.0 * v)']) assert.ok(DSP.includes(line), `beatfx.cpp: ${line}`);
  const header = fs.readFileSync(new URL('../../core/include/cypherdj/beatfx.h', import.meta.url), 'utf8');
  assert.ok(header.includes(`SPIRAL_AP = ${SPIRAL_ALLPASS_SAMPLES};`));
  nah(curveOf(4, 2, 0).value, 200, 'filter at the start');
  nah(curveOf(4, 2, 1).value, 6400, 'filter at the middle');
  nah(curveOf(2, 1, 0).value, 1, 'flanger ms');
  nah(curveOf(2, 1, 0.5).value, 5, 'flanger ms');
  nah(curveOf(3, 1, 0.5).value, 4800, 'phaser Hz');
  assert.equal(vinylSpeed(2, 1), 0.5);
  assert.equal(vinylSpeed(2, 3), 0);
  nah(reverbDb({ beats: 4, wet: 1 }, 4), -60, 'reverb T60');
});

test('every effect type of the unit has a picture, and it follows beats and feedback', () => {
  const state = (art, more = {}) => ({ art, beats: 1, wet: 0.5, param1: 0.5, an: true, ...more });
  for (const t of FX_ARTEN) {
    const m = beatFxModel(state(t.art), { perBar: 4, bpm: 128 });
    assert.ok(['repeats', 'gate', 'curve', 'decay', 'roll', 'vinyl'].includes(m.kind), `${t.name}: ${m.kind}`);
    assert.ok(m.text.length > 0, t.name);
  }
  const one = beatFxModel(state(1), { perBar: 4, bpm: 128 }), half = beatFxModel(state(1, { beats: 0.5 }), { perBar: 4, bpm: 128 });
  assert.equal(one.hits[1].beat, 1);
  assert.equal(half.hits[1].beat, 0.5);
  assert.ok(beatFxModel(state(1, { param1: 1 }), { perBar: 4 }).hits.length > beatFxModel(state(1, { param1: 0.1 }), { perBar: 4 }).hits.length);
  assert.equal(spanBeats(1, 4), 8);
  assert.equal(spanBeats(4, 4), 16);
  assert.equal(spanBeats(16, 4), 32);
  assert.equal(spanBeats(1, 3), 6);
  assert.equal(spanBeats(4, 4, 1), 8);   // one reverb or LFO length needs no doubled room
  assert.match(beatFxModel(state(1, { an: false }), { perBar: 4 }).text, /OFF/);
});

test('the measured envelope is laid on the beat grid: a point lands where its beat is, older than one window is dropped', () => {
  const stride = 7, cap = 800, buf = new Uint8Array(cap * stride);
  buf[((1000 - 1) % cap) * stride] = 200;                 // the newest point
  buf[((1000 - 201) % cap) * stride] = 100;               // one second older
  const cols = envelopeColumns({ buf, cap, stride, head: 1000, step: 5 }, { beatAtHead: 10, bpm: 120, span: 8, count: 80 });
  assert.equal(cols.filter((v) => v > 0).length, 2);
  assert.equal(cols[Math.floor(((10 - 1e-9) % 8) / 8 * 80)], 200);
  assert.equal(cols[Math.floor(((8 - 1e-9) % 8) / 8 * 80)], 100);   // beat 8 = the end of the sweep before
});

test('the legend computed / measured stands right above the picture it explains, not above the measured picture of the sample tap', () => {
  const doc = neuesDokument(), host = doc.createElement('div');
  baueBeatFxBild(host, { unit: () => ({ art: 1, beats: 1, wet: 0.5, param1: 0.5, an: true, channels: [], insert: false }), beat: () => 0, bpm: () => 128, perBar: () => 4,
    hidden: () => false }, { feed: null, tapFeed: null });
  const parts = host.finde('bfx')[0].kinder, canvas = parts.findIndex((e) => e.klassen.has('bfx-canvas')), wet = parts.findIndex((e) => e.klassen.has('bfx-wet'));
  const legend = parts.findIndex((e) => e.finde('bfx-key-computed').length > 0);
  assert.equal(legend, canvas - 1);
  assert.ok(wet >= 0 && wet < legend, `measured picture at ${wet}, legend at ${legend}`);
});

test('the builder reads the unit at every frame, names computed and measured, and drops the measured sound without a channel', () => {
  const doc = neuesDokument(), host = doc.createElement('div');
  const unit = { art: 1, beats: 1, wet: 0.5, param1: 0.5, an: true, channels: [], insert: false };
  const views = [];
  const feed = { add: (v) => { views.push(v); return () => views.splice(views.indexOf(v), 1); } };
  const bild = baueBeatFxBild(host, { unit: () => unit, beat: () => 0, bpm: () => 128, perBar: () => 4, hidden: () => false }, { feed });
  const text = () => host.alles().map((e) => e.textContent).join(' | ');
  bild.live(1000);
  assert.match(text(), /computed/);
  assert.match(text(), /no channel/i);
  assert.equal(views.length, 0);
  unit.channels = ['pad/1'];
  bild.live(1100);
  assert.equal(views.length, 1);
  assert.equal(views[0].channel(), 'pad/1');
  assert.match(text(), /measured: .*before the effect/i);
  unit.insert = true;
  unit.art = 8;
  bild.live(1200);
  assert.match(text(), /with the effect/i);
  assert.match(text(), /TRANS/);
  unit.channels = [];
  bild.live(1300);
  assert.equal(views.length, 0);
  unit.channels = ['pad/1'];
  bild.live(1400);
  bild.zerstoere();
  assert.equal(views.length, 0);
  assert.equal(host.kinder.length, 0);
});
