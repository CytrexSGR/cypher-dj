// The XY pad gesture (areas/xy_pad/engine.ts): touching remembers where the effect stood and glides to the finger, letting go glides back (or switches an
// effect that was off off at once and lets its tail ring before the values go back), HOLD keeps. Fake target and clock, no server, no core.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PadGesture, GLIDE_BACK_MS } from '../areas/xy_pad/engine.ts';

function ziel({ on = false, werte = {}, tail = 1000, extra = {} } = {}) {
  const t = {
    id: 'fx1', an: on, werte: { beats: 0.5, param1: 0.4, wet: 0.5, ...werte }, writes: [],
    power: () => (t.an === null ? null : t.an),
    read: (k) => t.werte[k],
    write(v, an) { Object.assign(t.werte, v); if (an !== null) t.an = an; t.writes.push({ ...v, an }); },
    extra: () => extra,
    tailMs: () => tail,
  };
  return t;
}
const lauf = (g, uhr, ms, schritt = 20) => { for (let i = 0; i < ms; i += schritt) { uhr.t += schritt; g.tick(); } };
const neu = () => { const uhr = { t: 0 }; return { uhr, g: new PadGesture({ now: () => uhr.t }) }; };
const nah = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} is not near ${b}`);

test('a touch switches the effect on and glides to the point, not in one jump', () => {
  const { g, uhr } = neu(), t = ziel();
  g.touch(t, 'beats', 'param1', 1, 0.9);
  assert.equal(t.an, true, 'the effect is on');
  assert.ok(t.werte.beats < 0.99, 'no jump');
  lauf(g, uhr, 400);
  nah(t.werte.beats, 1); nah(t.werte.param1, 0.9);
});

test('letting go of an effect that was on glides back to where it stood and leaves it on', () => {
  const { g, uhr } = neu(), t = ziel({ on: true });
  g.touch(t, 'beats', 'param1', 1, 1);
  lauf(g, uhr, 400);
  g.release();
  lauf(g, uhr, GLIDE_BACK_MS / 2);
  assert.ok(t.werte.beats > 0.55 && t.werte.beats < 0.97, `half way back, got ${t.werte.beats}`);
  lauf(g, uhr, GLIDE_BACK_MS);
  nah(t.werte.beats, 0.5, 0.001); nah(t.werte.param1, 0.4, 0.001);
  assert.equal(t.an, true);
  assert.equal(g.active(), false);
});

test('letting go of an effect that was off switches it off at once, the tail rings with the values of the gesture, then they go back', () => {
  const { g, uhr } = neu(), t = ziel({ on: false, tail: 1000 });
  g.touch(t, 'beats', 'param1', 1, 1);
  lauf(g, uhr, 400);
  g.release();
  assert.equal(t.an, false, 'off at once');
  lauf(g, uhr, 900);
  nah(t.werte.beats, 1); nah(t.werte.param1, 1);
  lauf(g, uhr, 200);
  nah(t.werte.beats, 0.5, 0.001); nah(t.werte.param1, 0.4, 0.001);
  assert.equal(t.an, false);
  assert.equal(g.active(), false);
});

test('a second touch while the tail rings keeps the stand of before the first touch', () => {
  const { g, uhr } = neu(), t = ziel({ on: false, tail: 2000 });
  g.touch(t, 'beats', 'param1', 1, 1);
  lauf(g, uhr, 400); g.release(); lauf(g, uhr, 200);
  g.touch(t, 'beats', 'param1', 0, 0);
  assert.equal(t.an, true);
  lauf(g, uhr, 400); g.release(); lauf(g, uhr, 2200);
  nah(t.werte.beats, 0.5, 0.001); nah(t.werte.param1, 0.4, 0.001);
});

test('HOLD keeps the point after letting go; switching HOLD off then returns', () => {
  const { g, uhr } = neu(), t = ziel({ on: true });
  g.touch(t, 'beats', 'param1', 1, 1);
  lauf(g, uhr, 400);
  g.hold(true); g.release();
  lauf(g, uhr, 3000);
  nah(t.werte.beats, 1); assert.equal(g.active(), true); assert.equal(g.state().held, true);
  g.hold(false);
  lauf(g, uhr, GLIDE_BACK_MS + 100);
  nah(t.werte.beats, 0.5, 0.001); assert.equal(g.active(), false);
});

test('a touch with one axis only moves that axis (a single controller knob)', () => {
  const { g, uhr } = neu(), t = ziel({ on: true });
  g.touch(t, 'beats', 'param1', null, 0.9);
  lauf(g, uhr, 400);
  nah(t.werte.beats, 0.5, 0.001); nah(t.werte.param1, 0.9);
  g.touch(t, 'beats', 'param1', 1, null);
  lauf(g, uhr, 400);
  nah(t.werte.beats, 1); nah(t.werte.param1, 0.9);
});

test('a value the target raises for the gesture (WET on a dry unit) comes back afterwards', () => {
  const { g, uhr } = neu(), t = ziel({ on: false, werte: { wet: 0.1 }, extra: { wet: 0.5 }, tail: 100 });
  g.touch(t, 'beats', 'param1', 1, 1);
  nah(t.werte.wet, 0.5);
  lauf(g, uhr, 300); g.release(); lauf(g, uhr, 200);
  nah(t.werte.wet, 0.1, 0.001);
});

test('a touch on another target first puts the old one back at once', () => {
  const { g, uhr } = neu(), a = ziel({ on: false }), b = ziel({ on: true });
  b.id = 'fx2';
  g.touch(a, 'beats', 'param1', 1, 1);
  lauf(g, uhr, 400);
  g.touch(b, 'beats', 'param1', 0, 0);
  assert.equal(a.an, false); nah(a.werte.beats, 0.5, 0.001);
  assert.equal(g.state().target, 'fx2');
});

test('a target without a switch (a channel effect) is never switched', () => {
  const { g, uhr } = neu(), t = ziel({ on: null, tail: 0 });
  g.touch(t, 'beats', 'param1', 1, 1);
  lauf(g, uhr, 400); g.release(); lauf(g, uhr, GLIDE_BACK_MS + 50);
  assert.ok(t.writes.every((w) => w.an === null));
  nah(t.werte.beats, 0.5, 0.001);
});

// A unit read through the core's echo: what is written shows in read() and power() only `lag` ms later.
function echoed(uhr, lag, o) {
  const t = ziel(o), queue = [], real = t.write, read = t.read, power = t.power;
  const settle = () => { while (queue.length && queue[0].at <= uhr.t) { const q = queue.shift(); real(q.v, q.an); } };
  t.write = (v, an) => { queue.push({ at: uhr.t + lag, v: { ...v }, an }); };
  t.read = (k) => { settle(); return read(k); };
  t.power = () => { settle(); return power(); };
  return t;
}

test('a value the hand moved after the pad wrote it is not put back (HOLD, then turned by hand)', () => {
  const { g, uhr } = neu(), t = ziel({ on: false, tail: 100 });
  g.touch(t, 'beats', 'param1', 1, 1);
  lauf(g, uhr, 400); g.hold(true); g.release(); lauf(g, uhr, 1000);
  t.werte.beats = 0.25;   // somebody turns BEAT on the unit
  lauf(g, uhr, 500);
  g.hold(false);
  lauf(g, uhr, 500);
  nah(t.werte.beats, 0.25, 0.001); nah(t.werte.param1, 0.4, 0.001);
  assert.equal(t.an, false, 'the switch the pad turned on goes off');
});

test('switching the unit on while the tail rings keeps it on, and the rest of the stand comes back at once', () => {
  const { g, uhr } = neu(), t = ziel({ on: false, tail: 60_000 });
  g.touch(t, 'beats', 'param1', 1, 1);
  lauf(g, uhr, 400); g.release(); lauf(g, uhr, 600);
  t.an = true;
  lauf(g, uhr, 600);
  assert.equal(t.an, true, 'the hand switched it on');
  assert.equal(g.active(), false);
  nah(t.werte.beats, 0.5, 0.001); nah(t.werte.param1, 0.4, 0.001);
});

test('the late echo of the pad\'s own writes is not taken for a hand', () => {
  const { g, uhr } = neu(), t = echoed(uhr, 100, { on: false, tail: 500 });
  g.touch(t, 'beats', 'param1', 1, 1);
  lauf(g, uhr, 400); g.release(); lauf(g, uhr, 1000);
  assert.equal(t.power(), false);
  nah(t.read('beats'), 0.5, 0.001); nah(t.read('param1'), 0.4, 0.001);
  const b = neu(), u = echoed(b.uhr, 100, { on: true });
  b.g.touch(u, 'beats', 'param1', 1, 1);
  lauf(b.g, b.uhr, 40);   // another target is chosen in the middle of the glide
  b.g.stop(); b.uhr.t += 200;
  nah(u.read('beats'), 0.5, 0.001); nah(u.read('param1'), 0.4, 0.001);
  assert.equal(u.power(), true);
});

test('a resting finger that says its point again leaves a value turned by hand; a finger that moves takes it and lets go to the hand\'s value', () => {
  const { g, uhr } = neu(), t = ziel({ on: true });
  g.touch(t, 'beats', 'param1', 1, 1);
  lauf(g, uhr, 400);
  t.werte.param1 = 0.2;
  lauf(g, uhr, 100);
  g.touch(t, 'beats', 'param1', 1, 1);   // the heartbeat
  lauf(g, uhr, 400);
  nah(t.werte.param1, 0.2, 0.001);
  g.touch(t, 'beats', 'param1', 0.9, 0.8);   // the finger moves
  lauf(g, uhr, 400);
  nah(t.werte.param1, 0.8);
  g.release(); lauf(g, uhr, GLIDE_BACK_MS + 100);
  nah(t.werte.param1, 0.2, 0.001); nah(t.werte.beats, 0.5, 0.001);
});
