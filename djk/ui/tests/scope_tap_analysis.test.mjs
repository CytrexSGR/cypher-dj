// The numbers of the live tap (project/tap_analysis.ts): the triggered window stands still whatever moment it is read at, the pitch is found without
// octave jumps, noise and silence are said as such, stereo and spectrum read what was put in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseTap, fineOf, newTapMemory, periodOf, TAP_FRAMES, SCOPE_POINTS } from '../project/tap_analysis.ts';
import { parseTap } from '../project/tap_points.ts';

const RATE = 48000;
const TAU = 2 * Math.PI;
const signal = (f, offset = 0, n = TAP_FRAMES) => Float32Array.from({ length: n }, (_, i) => f((i + offset) / RATE));
const sine = (hz, amp = 0.5, phase = 0) => (t) => amp * Math.sin(TAU * hz * t + phase);
const saw = (hz, amp = 0.5) => (t) => amp * (2 * ((t * hz) % 1) - 1);
const wave = (s, side = 'l') => {
  const b = Buffer.from(s[side], 'base64');
  return Array.from({ length: b.length / 2 }, (_, i) => b.readInt16LE(2 * i) / 32767 * s.scale);
};
const apart = (a, b) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / a.length);
// the same signal read at unrelated moments, as a page polling a running ring does
const OFFSETS = [0, 1931, 4807, 9613, 17011, 26003, 40009];
const pictures = (f) => {
  const memory = newTapMemory();
  return OFFSETS.map((o) => { const x = signal(f, o); return analyseTap(x, x, memory); });
};

test('a sine is found on its pitch and the window stands still at every read', () => {
  const p = pictures(sine(220));
  for (const x of p) {
    assert.ok(Math.abs(x.scope.hz - 220) < 0.3, `hz ${x.scope.hz}`);
    assert.equal(x.scope.note, 'A2');
    assert.equal(x.scope.points, SCOPE_POINTS);
    assert.equal(wave(x.scope).length, SCOPE_POINTS);
    assert.ok(x.scope.periods >= 2 && x.scope.span_ms >= 9);
  }
  const first = wave(p[0].scope);
  assert.ok(Math.abs(first[0]) < 0.05 && first[20] > first[0], `starts on the upward crossing: ${first[0]}`);
  for (const x of p.slice(1)) assert.ok(apart(first, wave(x.scope)) < 0.01, `moved by ${apart(first, wave(x.scope))}`);
  assert.ok(Math.abs(p[0].peak_db + 6.02) < 0.1 && Math.abs(p[0].rms_db + 9.03) < 0.1);
});

test('a low saw and a pair of harmonics without a fundamental stand still too, on the right octave', () => {
  for (const [name, f, hz] of [['saw 55', saw(55), 55], ['harmonics of 100', (t) => sine(200, 0.3)(t) + sine(300, 0.25, 1)(t), 100],
    ['strong second harmonic', (t) => sine(130, 0.2)(t) + sine(260, 0.4, 2)(t), 130]]) {
    const p = pictures(f);
    const first = wave(p[0].scope);
    for (const x of p) assert.ok(Math.abs(x.scope.hz - hz) < hz * 0.005, `${name}: hz ${x.scope.hz}`);
    for (const x of p.slice(1)) assert.ok(apart(first, wave(x.scope)) < 0.04, `${name}: moved by ${apart(first, wave(x.scope))}`);
  }
});

test('noise has no pitch and silence no window', () => {
  let s = 1;
  const noise = () => { s = (s * 48271) % 2147483647; return s / 2147483647 - 0.5; };
  const l = signal(noise), r = signal(noise);
  const x = analyseTap(l, r, newTapMemory());
  assert.equal(x.scope.hz, null);
  assert.equal(x.scope.note, null);
  assert.equal(x.scope.periods, null);
  assert.equal(x.scope.span_ms, 20);
  assert.ok(Math.abs(x.stereo.correlation) < 0.1);
  const quiet = analyseTap(new Float32Array(TAP_FRAMES), new Float32Array(TAP_FRAMES), newTapMemory());
  assert.equal(quiet.silent, true);
  assert.equal(quiet.scope, null);
  assert.equal(quiet.stereo.vector, '');
  assert.ok(quiet.spectrum.db.every((v) => v <= -90));
});

test('stereo picture and spectrum read what went in', () => {
  const l = signal(sine(1000, 0.5));
  const same = analyseTap(l, l, newTapMemory());
  assert.ok(same.stereo.correlation > 0.999);
  const anti = analyseTap(l, l.map((v) => -v), newTapMemory());
  assert.ok(anti.stereo.correlation < -0.999);
  assert.ok(Math.abs(anti.scope.hz - 1000) < 2, 'the two sides cancel: the left one still triggers');
  const loudest = same.spectrum.db.indexOf(Math.max(...same.spectrum.db));
  assert.ok(Math.abs(same.spectrum.hz[loudest] - 1000) < 40, `${same.spectrum.hz[loudest]} Hz`);
  assert.ok(Math.abs(same.spectrum.db[loudest] + 6) < 1.5, `${same.spectrum.db[loudest]} dB`);
  assert.equal(Buffer.from(same.stereo.vector, 'base64').length, 2048);
});

test('the previous period wins only while it is clearly better than the shorter one', () => {
  const x = signal(sine(440), 0, 8192);
  assert.ok(Math.abs(periodOf(x, null).period - RATE / 440) < 0.2);
  assert.ok(Math.abs(periodOf(x, 2 * RATE / 440).period - RATE / 440) < 0.2, 'twice the period is only as periodic: the note above is not held down');
  const y = signal((t) => sine(220, 0.08)(t) + sine(440, 0.5)(t), 0, 8192);   // half the period is nearly periodic too
  assert.ok(Math.abs(periodOf(y, null).period - RATE / 440) < 0.5);
  assert.ok(Math.abs(periodOf(y, RATE / 220).period - RATE / 220) < 0.5, 'the fundamental heard before stays');
});

test('a jump up by one or two octaves is followed at once', () => {
  for (const [from, to] of [[55, 110], [55, 220], [110, 220]]) {
    for (const wave of [sine, saw]) {
      const memory = newTapMemory();
      const low = signal(wave(from)), high = signal(wave(to));
      analyseTap(low, low, memory);
      const x = analyseTap(high, high, memory);
      assert.ok(Math.abs(x.scope.hz - to) < to * 0.005, `${wave.name || 'sine'} ${from} -> ${to}: ${x.scope.hz}`);
    }
  }
});

test('a tone above 2000 Hz is never read an octave or more too low: no pitch is named', () => {
  const square = (hz) => (t) => (Math.sin(TAU * hz * t) >= 0 ? 0.4 : -0.4);
  const wrong = [];
  for (const wave of [sine, square, saw]) {
    for (let hz = 2050; hz <= 20000; hz += 130) {
      const got = periodOf(signal(wave(hz), 0, 8192), null);
      if (got !== null) wrong.push(`${hz} -> ${Math.round(RATE / got.period)}`);
    }
  }
  for (const hz of [2100, 3000, 4000, 5000, 15000]) {
    const l = signal(sine(hz)), x = analyseTap(l, l, newTapMemory());
    assert.equal(x.scope.hz, null, `${hz} Hz`);
    assert.equal(x.scope.note, null);
  }
  assert.deepEqual(wrong.slice(0, 8), []);
  for (const hz of [25, 1000, 1500, 1900, 1990]) {
    const got = periodOf(signal(sine(hz), 0, 8192), null);
    assert.ok(got && Math.abs(RATE / got.period - hz) < hz * 0.01, `${hz} Hz: ${got && RATE / got.period}`);
  }
});

// ---------- struck sounds ----------
const BEAT = 22500;   // 128 BPM in frames
// a kick as a drum machine makes it: a pitch falling into 50 Hz, about 70 dB down after half a second, silent after that
const kickAt = (i) => {
  const t = i / RATE;
  return t > 0.56 ? 0 : 0.8 * Math.exp(-t / 0.07) * Math.sin(TAU * (50 * t + 100 * 0.02 * (1 - Math.exp(-t / 0.02))));
};
const stream = (frames, f) => Float32Array.from({ length: frames }, (_, i) => f(i));
// the pictures a page sees of a running sound: the newest TAP_FRAMES every 40 ms, `at` = the write counter of the ring
function polled(x, from, to, memory = newTapMemory()) {
  const out = [];
  for (let at = from; at <= to; at += 1920) {
    const w = x.subarray(at - TAP_FRAMES, at);
    out.push(analyseTap(w, w, memory, null, null, at));
  }
  return out;
}
const loudestOf = (p) => Math.max(...wave(p.scope).map(Math.abs));

for (const [name, beat, hat] of [['128 BPM', BEAT, 0], ['90 BPM', 32000, 0], ['128 BPM with offbeat hats', BEAT, 0.16]]) {
  test(`a kick at ${name}: the window holds the hit over the whole beat, its peak is the stated one, no note`, () => {
    let s = 1;
    const noise = () => { s = (s * 48271) % 2147483647; return s / 2147483647 * 2 - 1; };
    const x = stream(8 * beat, (i) => {
      const h = (i + beat / 2) % beat;
      return kickAt(i % beat) + (hat && h < 3000 ? hat * Math.exp(-h / 700) * noise() : 0);
    });
    // from the first moment a whole hit is in view: before that there is only the tail of the one before
    const p = polled(x, 2 * beat + 9600, 7 * beat);
    const first = wave(p[0].scope);
    for (const [k, q] of p.entries()) {
      assert.equal(q.scope.hz, null, `picture ${k}: ${q.scope.note}`);
      assert.ok(loudestOf(q) > 0.6, `picture ${k}: a flat line (${loudestOf(q).toFixed(3)})`);
      assert.ok(Math.abs(20 * Math.log10(loudestOf(q)) - q.peak_db) < 0.6, `picture ${k}: peak ${q.peak_db} dB over a window of ${loudestOf(q).toFixed(3)}`);
      assert.ok(apart(first, wave(q.scope)) < 0.02, `picture ${k}: moved by ${apart(first, wave(q.scope))}`);
    }
  });
}

test('a struck sound first seen in its tail shows the loudest of what there is, without a note', () => {
  const x = stream(BEAT, (i) => kickAt(i));
  const w = x.subarray(BEAT - TAP_FRAMES);
  const q = analyseTap(w, w, newTapMemory(), null, null, BEAT);
  assert.equal(q.scope.hz, null);
  assert.ok(Math.abs(20 * Math.log10(loudestOf(q)) - q.peak_db) < 0.6, `peak ${q.peak_db} dB over a window of ${loudestOf(q)}`);
});

test('a gated and a plucked bass keep their note; a gated one never draws a flat line in its gaps', () => {
  const step = 13000;   // 150 ms on, 120 ms off
  const gated = stream(12 * step, (i) => (i % step < 7200 ? saw(110)(i / RATE) : 0));
  for (const [k, q] of polled(gated, 2 * step, 11 * step).entries()) {
    assert.equal(q.scope.note, 'A1', `picture ${k}: ${q.scope.hz}`);
    assert.ok(loudestOf(q) > 0.4, `picture ${k}: flat (${loudestOf(q)})`);
  }
  const plucked = stream(12 * step, (i) => Math.exp(-(i % step) / (0.3 * RATE)) * saw(110)(i / RATE));
  for (const [k, q] of polled(plucked, 2 * step, 11 * step).entries()) assert.equal(q.scope.note, 'A1', `picture ${k}: ${q.scope.hz}`);
});

test('a held hit gives way to a steady sound that follows and is dropped on silence', () => {
  const stop = 4 * BEAT;
  const x = stream(stop + 3 * RATE, (i) => (i < stop ? kickAt(i % BEAT) : sine(220, 0.2)(i / RATE)));
  const memory = newTapMemory();
  polled(x, 2 * BEAT, stop, memory);
  const after = polled(x, stop + 1920, stop + 2 * RATE, memory).at(-1);
  assert.equal(after.scope.note, 'A2');
  assert.ok(Math.abs(loudestOf(after) - 0.2) < 0.01);
  const none = new Float32Array(TAP_FRAMES);
  assert.equal(analyseTap(none, none, memory, null, null, stop + 3 * RATE).scope, null);
});

test('tap ids: one spelling per point, the numbers of the core', () => {
  assert.deepEqual(parseTap('master'), { id: 'master', output: 'master' });
  assert.deepEqual(parseTap('deck/1'), { id: 'deck/1', kind: 1, nr: 1, point: 0, art: 0 });
  assert.deepEqual(parseTap('place/1'), parseTap('deck/1'));
  assert.deepEqual(parseTap('loops/1'), { id: 'loops/1', kind: 1, nr: 9, point: 0, art: 0 });
  assert.deepEqual(parseTap('strom/2'), { id: 'strom/2', kind: 2, nr: 2, point: 0, art: 0 });
  assert.deepEqual(parseTap('spur/3'), { id: 'spur/3:post', kind: 3, nr: 3, point: 1, art: 0 });
  assert.deepEqual(parseTap('spur/128:pre'), { id: 'spur/128:pre', kind: 3, nr: 128, point: 0, art: 0 });
  assert.deepEqual(parseTap('grp/16:post'), { id: 'grp/16:post', kind: 4, nr: 16, point: 1, art: 0 });
  assert.deepEqual(parseTap('ret/8:pre'), { id: 'ret/8:pre', kind: 5, nr: 8, point: 0, art: 0 });
  assert.deepEqual(parseTap('pm'), { id: 'pm:post', kind: 6, nr: 1, point: 1, art: 0 });
  assert.deepEqual(parseTap('ins/eq/3'), { id: 'ins/eq/3:out', kind: 7, nr: 3, point: 1, art: 2 });
  assert.deepEqual(parseTap('ins/komp/160:in'), { id: 'ins/komp/160:in', kind: 7, nr: 160, point: 0, art: 1 });
  for (const bad of ['', 'spur', 'spur/0', 'spur/129', 'grp/17', 'ret/9', 'strom/17', 'place/10', 'deck/1:pre', 'ins/rack/1', 'ins/komp/161',
    'ins/lim/9', 'spur/1:in', 'ins/eq/1:pre', 'spur/1:pre:pre', 'toString/1', 'ins/toString/1', 'spur/01', 'pm/1']) assert.equal(parseTap(bad), null, bad);
});

test('cost of one picture: with a new spectrum, and with the one before', () => {
  const l = signal(saw(55)), memory = newTapMemory();
  analyseTap(l, l, memory);
  const cost = (fine) => {
    const t0 = performance.now();
    for (let i = 0; i < 40; i++) analyseTap(l, l, memory, null, fine);
    return (performance.now() - t0) / 40;
  };
  const full = cost(null), window = cost(fineOf(l, l));
  console.log(`analyseTap: ${full.toFixed(2)} ms with the spectrum, ${window.toFixed(2)} ms without`);
  assert.ok(full < 100 && window < full);
});
