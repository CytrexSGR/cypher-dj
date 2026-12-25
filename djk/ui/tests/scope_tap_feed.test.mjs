// The page side of the live tap without a DOM: two slots for all visible pictures together, one request chain per point, the lease given back
// when the last picture of a point goes, never old data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTapFeed, tapText, decodeScope, sharedObserver } from '../public/scope/tap_feed.js';
import { pultContainerPfad } from '../public/pult.js';

function rig() {
  const r = { urls: [], timers: [], clock: 0, hidden: false, vis: new Map(), onVis: null, onGone: null, released: [] };
  r.answer = (tap) => ({ status: 200, j: { tap, state: 'live', w: r.clock + 1, silent: false, peak_db: -6, rms_db: -9 } });
  r.feed = createTapFeed({
    fetchJson: async (url) => { r.urls.push(url); const q = new URLSearchParams(url.split('?')[1]); return r.answer(q.get('tap'), q); },
    release: (url) => { r.released.push(url); },
    observe: (el, cb) => { r.vis.set(el, cb); return () => r.vis.delete(el); },
    hidden: () => r.hidden, onVisibility: (cb) => { r.onVis = cb; }, onLeave: (cb) => { r.onGone = cb; },
    setTimer: (fn, ms) => { const h = { fn, ms, at: r.clock + ms }; r.timers.push(h); return h; },
    clearTimer: (h) => { r.timers = r.timers.filter((x) => x !== h); },
    now: () => r.clock, holder: 'pg',
  });
  r.tick = async () => {
    const h = [...r.timers].sort((a, b) => a.at - b.at)[0];
    r.timers = r.timers.filter((x) => x !== h);
    r.clock = h.at;
    await h.fn();
  };
  r.run = async (n) => { for (let i = 0; i < n && r.timers.length; i++) await r.tick(); };
  r.view = (tap, opt = {}) => {
    const el = { isConnected: true }, drawn = [];
    const v = { el, drawn, tap };
    Object.assign(v, r.feed.add({ el, tap: () => v.tap, front: opt.front, draw: (s) => drawn.push(s) }));
    v.show = (on) => r.vis.get(el)?.(on);
    v.last = () => drawn.at(-1);
    return v;
  };
  return r;
}
const asked = (urls) => urls.map((u) => { const q = new URLSearchParams(u.split('?')[1]); return `${q.get('tap')}@${q.get('holder')}`; });

test('tap feed: nothing is asked without a visible picture; pictures of one point share one holder and one request', async () => {
  const r = rig();
  const a = r.view('deck/1'), b = r.view('deck/1');
  assert.equal(r.timers.length, 0);
  a.show(true); b.show(true);
  await r.run(1);
  assert.deepEqual(asked(r.urls), ['deck/1@pg-0']);
  assert.equal(a.last().state, 'live');
  assert.equal(b.last().state, 'live');
});

test('tap feed: at most 25 requests a second for a point, and since= carries the last write counter', async () => {
  const r = rig();
  const a = r.view('strom/5');
  a.show(true);
  await r.run(1);
  const start = r.clock, n = r.urls.length;
  while (r.clock - start < 1000) await r.tick();
  assert.ok(r.urls.length - n <= 26, `${r.urls.length - n} requests in a second`);
  assert.match(r.urls.at(-1), /&since=\d+/);
});

test('tap feed: an unchanged answer draws nothing', async () => {
  const r = rig();
  const a = r.view('strom/5');
  a.show(true);
  await r.run(1);
  const n = a.drawn.length;
  r.answer = (tap) => ({ status: 200, j: { tap, state: 'live', w: 1, unchanged: true } });
  await r.run(3);
  assert.equal(a.drawn.length, n);
});

test('tap feed: two points at most; a third picture waits and says who holds the slots, a touch takes one', async () => {
  const r = rig();
  const a = r.view('deck/1'), b = r.view('deck/2'), c = r.view('pad/1');
  a.show(true); b.show(true); c.show(true);
  await r.run(4);
  assert.equal(a.last().state, 'live');
  assert.equal(b.last().state, 'live');
  assert.deepEqual({ state: c.last().state, taps: c.last().taps }, { state: 'waiting', taps: pultContainerPfad.slice(0, 2) });
  assert.ok(!asked(r.urls).some((x) => x.startsWith('pad/1')));
  r.urls.length = 0;
  c.promote();
  await r.run(4);
  assert.equal(c.last().state, 'live');
  assert.equal(b.last().state, 'waiting');
  // the slot of deck/2 turned to pad/1 with the same holder: the server frees the old point at once, no release is needed
  assert.ok(asked(r.urls).includes('pad/1@pg-1'), asked(r.urls).join(' '));
  assert.deepEqual(r.released, []);
});

test('tap feed: a picture that is opened on purpose (front) comes before the ones in the background', async () => {
  const r = rig();
  const a = r.view('deck/1'), b = r.view('deck/2');
  a.show(true); b.show(true);
  const pre = r.view('ins/eq/1:in', { front: true }), post = r.view('ins/eq/1:out', { front: true });
  pre.show(true); post.show(true);
  await r.run(4);
  assert.equal(pre.last().state, 'live');
  assert.equal(post.last().state, 'live');
  assert.equal(a.last().state, 'waiting');
  pre.remove(); post.remove();
  await r.run(4);
  assert.equal(a.last().state, 'live');
  assert.equal(b.last().state, 'live');
});

test('tap feed: with one tap free at the server the point that ranks higher gets it, also when the other one asked first', async () => {
  const r = rig();
  const leases = new Map();
  let seen = 0;
  r.answer = (tap, q) => {
    for (; seen < r.released.length; seen++) leases.delete(new URLSearchParams(r.released[seen].split('?')[1]).get('holder'));
    const holder = q.get('holder');
    if (!leases.has(holder) && leases.size >= 1) return { status: 409, j: { fehler: 'no_free_slot', tap, taps: [{ tap: 'master', viewers: 1 }, { tap: [...leases.values()][0], viewers: 1 }] } };
    leases.set(holder, tap);
    return { status: 200, j: { tap, state: 'live', w: r.clock + 1, silent: false } };
  };
  const low = r.view('deck/1', { front: true }), high = r.view('deck/2', { front: true });
  low.show(true); high.show(true);
  await r.run(8);
  assert.deepEqual([...leases.values()], ['deck/2']);
  assert.equal(high.last().state, 'live');
  assert.equal(low.last().state, 'busy', 'never the old data of a point that was given back');
  await r.run(60);
  assert.equal(r.released.length, 1, 'the two do not take the tap from each other again');
  assert.equal(high.last().state, 'live');
});

test('tap feed: closing the last picture of a point gives the lease back; hiding the tab gives back both', async () => {
  const r = rig();
  const a = r.view('deck/1'), b = r.view('deck/2');
  a.show(true); b.show(true);
  await r.run(2);
  b.remove();
  assert.deepEqual(r.released, ['/scope/samples?release=1&holder=pg-1']);
  r.hidden = true; r.onVis();
  assert.deepEqual(r.released.slice(1), ['/scope/samples?release=1&holder=pg-0']);
  assert.equal(r.timers.length, 0);
  r.hidden = false; r.onVis();
  r.urls.length = 0;
  await r.run(1);
  assert.doesNotMatch(r.urls[0], /since/);
});

test('tap feed: a picture that turns to another point draws blank first, never the old data', async () => {
  const r = rig();
  const a = r.view('strom/2');
  a.show(true);
  await r.run(2);
  a.tap = 'strom/5';
  a.changed();
  assert.equal(a.last().state, 'connecting');
  r.urls.length = 0;
  await r.run(1);
  assert.deepEqual(asked(r.urls), ['strom/5@pg-0']);
  assert.doesNotMatch(r.urls[0], /since/);
  a.tap = null;
  a.changed();
  assert.equal(a.last().state, 'none');
  assert.equal(r.released.length, 1);
});

test('tap feed: gone, still, no core and both slots lent to others leave a quiet picture with the reason', async () => {
  const r = rig();
  const a = r.view('deck/1');
  a.show(true);
  await r.run(1);
  for (const state of ['gone', 'still', 'unavailable', 'starting']) {
    r.answer = (tap) => ({ status: 200, j: { tap, state, w: 1 } });
    await r.run(1);
    assert.equal(a.last().state, state === 'starting' ? 'connecting' : state);
    assert.equal(a.last().scope, undefined);
  }
  r.answer = (tap) => ({ status: 409, j: { fehler: 'no_free_slot', tap, taps: [{ tap: 'spur/1:post', viewers: 1 }, { tap: 'pm:post', viewers: 2 }] } });
  await r.run(1);
  assert.deepEqual({ state: a.last().state, taps: a.last().taps }, { state: 'busy', taps: ['spur/1:post', 'pm:post'] });
  r.answer = () => { throw new Error('offline'); };
  await r.run(1);
  assert.equal(a.last().state, 'unavailable');
});

test('tap feed: a picture that left the page is forgotten and its lease given back', async () => {
  const r = rig();
  const a = r.view('deck/1');
  a.show(true);
  await r.run(1);
  a.el.isConnected = false;
  a.show(false);
  assert.equal(r.timers.length, 0);
  assert.equal(r.released.length, 1);
});

test('tap feed: a picture of the level over time gets every chunk, the cursor follows, and only its point is asked for it', async () => {
  const r = rig();
  let w = 960;
  r.answer = (tap, q) => ({ status: 200, j: { tap, state: 'live', w, unchanged: true, slot: 1, ring: [5, w],
    ...(q.has('env') ? { env: { w: (w += 480), hop: 480, n: 1, data: 'AAAAAAA=' } } : {}) } });
  const plain = r.view('deck/1');
  plain.show(true);
  await r.run(2);
  assert.ok(r.urls.every((u) => !u.includes('env=')), 'no picture of the level over time: no env');
  const chunks = [], el = { isConnected: true };
  r.feed.add({ el, tap: () => 'deck/1', draw: () => {}, envelope: (c) => chunks.push(c) });
  r.vis.get(el)(true);
  await r.run(3);
  const asked2 = r.urls.filter((u) => u.includes('env=')).map((u) => Number(new URLSearchParams(u.split('?')[1]).get('env')));
  assert.equal(asked2[0], 0, 'the first request takes what the ring still holds');
  assert.deepEqual(asked2.slice(1), chunks.slice(0, asked2.length - 1).map((c) => c.w), 'then from the end of the last chunk');
  assert.deepEqual([chunks[0].slot, chunks[0].ring, chunks[0].hop, chunks[0].tap], [1, [5, 960], 480, 'deck/1']);
  // hidden and back: the history is gone, the cursor starts again
  r.hidden = true; r.onVis(); r.hidden = false; r.onVis();
  const before = r.urls.length;
  await r.run(1);
  assert.match(r.urls[before], /env=0$/);
});

test('tap feed: the scope window is decoded to samples in full scale units', () => {
  const b64 = (a) => Buffer.from(a.buffer).toString('base64');
  const s = decodeScope({ hz: 220, note: 'A2', cents: 1, periods: 2, span_ms: 9.09, points: 3, scale: 0.5,
    l: b64(Int16Array.from([32767, 0, -32767])), r: b64(Int16Array.from([0, 16384, 0])) });
  assert.ok(Math.abs(s.l[0] - 0.5) < 1e-6 && Math.abs(s.l[2] + 0.5) < 1e-6 && Math.abs(s.r[1] - 0.25) < 1e-4);
  assert.equal(s.hz, 220);
  assert.equal(decodeScope(null), null);
});

test('tap feed: two pictures on one element both learn that it is visible, the late one at once', async () => {
  let report = null;
  const watched = new Set();
  class IO { constructor(cb) { report = cb; } observe(el) { watched.add(el); } unobserve(el) { watched.delete(el); } }
  const observe = sharedObserver(IO), el = {}, seen = [];
  const a = observe(el, (on) => seen.push(['a', on])), b = observe(el, (on) => seen.push(['b', on]));
  report([{ target: el, isIntersecting: true }]);
  assert.deepEqual(seen, [['a', true], ['b', true]]);
  const c = observe(el, (on) => seen.push(['c', on]));
  await Promise.resolve();
  assert.deepEqual(seen.at(-1), ['c', true], 'the browser reports only changes: the late one is told what is known');
  a(); b();
  assert.ok(watched.has(el));
  c();
  assert.ok(!watched.has(el));
});

test('tap feed: the names of the points in words', () => {
  assert.equal(tapText('deck/1'), 'PLACE A');
  assert.equal(tapText('strom/5'), 'STREAM 5');
  assert.equal(tapText('spur/3:pre'), 'TRACK 3 IN');
  assert.equal(tapText('spur/3:post'), 'TRACK 3');
  assert.equal(tapText('ins/eq/2:in'), 'BEFORE EQ');
  assert.equal(tapText('ins/eq/2:out'), 'AFTER EQ');
  assert.equal(tapText('master'), 'MASTER');
  assert.equal(tapText('pm:post'), 'PRODUCTION MASTER');
});
