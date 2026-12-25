// The finger on the XY pad's field (public/xy_pad_finger.js): which pointer holds it, what goes to the server and in what order. Fake server and
// timers, no DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { padFinger, BEAT_MS } from '../public/xy_pad_finger.js';

function setup() {
  const sent = [], open = [], timers = [];
  const add = (fn, ms, again) => { const t = { fn, ms, again, at: clock.t + ms, gone: false }; timers.push(t); return t; };
  const clock = { t: 0 };
  const finger = padFinger({
    send: (body) => new Promise((done) => { sent.push(body); open.push(done); }),
    after: (fn, ms) => add(fn, ms, false), cancel: (t) => { if (t) t.gone = true; },
    every: (fn, ms) => add(fn, ms, true), stop: (t) => { if (t) t.gone = true; },
  });
  const settle = () => new Promise((r) => setImmediate(r));
  const answer = async () => { open.shift()?.(); await settle(); };
  async function run(ms, { answering = true } = {}) {
    for (let i = 0; i < ms; i += 10) {
      clock.t += 10;
      for (const t of timers) if (!t.gone && clock.t >= t.at) { if (t.again) t.at += t.ms; else t.gone = true; t.fn(); }
      await settle();
      while (answering && open.length) await answer();
    }
  }
  return { finger, sent, answer, run };
}
const P = (x, y = 0.5) => ({ x, y });

test('a second finger is ignored: it neither moves the point nor ends the grip', async () => {
  const s = setup();
  assert.equal(s.finger.down(3, P(0.1)), true);
  assert.equal(s.finger.down(4, P(0.9)), false);
  assert.equal(s.finger.move(4, P(0.8)), false);
  assert.equal(s.finger.up(4), false);
  assert.deepEqual(s.finger.point(), P(0.1));
  assert.equal(s.finger.move(3, P(0.2)), true);
  await s.run(200);
  assert.deepEqual(s.sent, [{ touch: P(0.1) }, { touch: P(0.2) }], 'no release while the first finger lies');
});

test('a resting finger says its point again, so the server knows it is still there; after the lift it says nothing', async () => {
  const s = setup();
  s.finger.down(1, P(0.3));
  await s.run(3 * BEAT_MS + 100);
  assert.equal(s.sent.length, 4);
  assert.ok(s.sent.every((b) => b.touch.x === 0.3));
  s.finger.up(1);
  await s.run(2000);
  assert.deepEqual(s.sent.slice(4), [{ release: true }]);
});

test('a quick tap again: the release of the tap before never arrives after the new touch', async () => {
  const s = setup();
  s.finger.down(1, P(0.1));
  s.finger.up(1);                      // the first touch is still on its way
  s.finger.down(2, P(0.7));
  await s.run(200);
  assert.deepEqual(s.sent, [{ touch: P(0.1) }, { touch: P(0.7) }], 'no release while a finger lies again');
  const t = setup();
  t.finger.down(1, P(0.1));
  await t.run(50);
  t.finger.up(1);                      // the release is on its way, not answered yet
  t.finger.down(2, P(0.7));
  await t.run(100, { answering: false });
  assert.deepEqual(t.sent, [{ touch: P(0.1) }, { release: true }], 'the new touch waits for the answer');
  await t.run(100);
  assert.deepEqual(t.sent.at(-1), { touch: P(0.7) });
});

test('the last point of a swipe goes out before the release', async () => {
  const s = setup();
  s.finger.down(1, P(0.1));
  s.finger.move(1, P(0.9));
  s.finger.up(1);
  await s.run(200);
  assert.deepEqual(s.sent, [{ touch: P(0.1) }, { touch: P(0.9) }, { release: true }]);
});
