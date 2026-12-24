// The page side of the live scopes without a DOM: one shared poll for every visible picture, quiet when none is visible, never old data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createScopeFeed } from '../public/scope/feed.js';
import { bars, channelText } from '../public/scope/view.js';
import { instrumentReiterHtml } from '../public/instruments_view.js';
import { pultContainerPfad, pultInstrumentStreams } from '../public/pult.js';

const STRIDE = 7, STEP = 5;
const A = pultContainerPfad[0], B = `erz/${pultInstrumentStreams[0]}`;
const points = (n, peak) => Buffer.from(Array.from({ length: n * STRIDE }, (_, i) => (i % STRIDE === 0 ? peak : 10))).toString('base64');

function rig() {
  const r = { urls: [], timers: [], clock: 0, hidden: false, vis: new Map(), onVis: null, answer: null };
  r.feed = createScopeFeed({
    fetchJson: async (url) => { r.urls.push(url); return r.answer(url); },
    observe: (el, cb) => { r.vis.set(el, cb); return () => r.vis.delete(el); },
    hidden: () => r.hidden, onVisibility: (cb) => { r.onVis = cb; },
    setTimer: (fn, ms) => { const h = { fn, ms }; r.timers.push(h); return h; },
    clearTimer: (h) => { r.timers = r.timers.filter((x) => x !== h); },
    now: () => r.clock,
  });
  r.tick = async () => { const h = r.timers.shift(); r.clock += h.ms; await h.fn(); };
  r.view = (channel) => {
    const el = { isConnected: true }, drawn = [];
    const remove = r.feed.add({ el, channel: () => channel, draw: (s) => drawn.push({ state: s.state, head: s.head, peak: s.head ? s.buf[((s.head - 1) % s.cap) * s.stride] : 0 }) });
    return { el, drawn, remove, show: (on) => r.vis.get(el)(on) };
  };
  return r;
}
const live = (w, n, channels, more = {}) => ({ empty: false, w, step_ms: STEP, stride: STRIDE, n, gap: 0, restart: false, missing: {},
  channels: Object.fromEntries(channels.map((c) => [c, points(n, 200)])), ...more });

test('scope feed: no poll without a visible picture, one poll for all visible ones, each channel once', async () => {
  const r = rig();
  const a = r.view(A), a2 = r.view(A), b = r.view(B);
  assert.equal(r.timers.length, 0);
  a.show(true); a2.show(true); b.show(true);
  assert.equal(r.timers.length, 1);
  r.answer = () => live(100, 20, [A, B]);
  await r.tick();
  assert.equal(r.urls.length, 1);
  assert.equal(r.urls[0], `/scope/live?channels=${[A, B].sort().map(encodeURIComponent).join(',')}`);
  assert.deepEqual(a.drawn.at(-1), { state: 'live', head: 20, peak: 200 });
  assert.deepEqual(b.drawn.at(-1), { state: 'live', head: 20, peak: 200 });
  await r.tick();
  assert.match(r.urls[1], /&since=100$/);
});

test('scope feed: it stops when the last picture is hidden or the tab is, and starts again without old data', async () => {
  const r = rig();
  const a = r.view(A);
  a.show(true);
  r.answer = () => live(100, 20, [A]);
  await r.tick();
  a.show(false);
  assert.equal(r.timers.length, 0);
  a.show(true);
  await r.tick();
  assert.doesNotMatch(r.urls.at(-1), /since/);
  r.hidden = true; r.onVis();
  assert.equal(r.timers.length, 0);
  r.hidden = false; r.onVis();
  assert.equal(r.timers.length, 1);
  a.remove();
  assert.equal(r.timers.length, 0);
});

test('scope feed: a ring that stands still, no ring and a failed request leave a quiet picture', async () => {
  const r = rig();
  const a = r.view(A);
  a.show(true);
  r.answer = () => live(100, 20, [A]);
  await r.tick();
  r.answer = () => live(100, 0, [A]);
  for (let i = 0; i < 30; i++) await r.tick();
  assert.deepEqual(a.drawn.at(-1), { state: 'still', head: 0, peak: 0 });
  r.answer = () => ({ empty: true, reason: 'no_ring' });
  await r.tick();
  assert.deepEqual(a.drawn.at(-1), { state: 'off', head: 0, peak: 0 });
  r.answer = () => { throw new Error('gone'); };
  await r.tick();
  assert.equal(a.drawn.at(-1).state, 'off');
  assert.equal(r.timers.length, 1, 'it keeps looking while a picture is visible');
  r.answer = () => live(40, 4, [], { missing: { [A]: 'kein_ring_kanal' } });
  await r.tick();
  assert.equal(a.drawn.at(-1).state, 'missing');
});

test('scope picture: every bar keeps the highest peak of its span, the colour groups follow the six bands', () => {
  const cap = 800, buf = new Uint8Array(cap * STRIDE);
  buf.set([220, 200, 0, 0, 0, 0, 0], 798 * STRIDE);
  buf.set([90, 0, 0, 0, 0, 0, 80], 799 * STRIDE);
  const out = bars({ buf, cap, stride: STRIDE, head: 800 }, 100);
  assert.equal(out.length, 100);
  assert.deepEqual(out.at(-1), { peak: 220, low: 200, mid: 0, high: 80 });
  assert.deepEqual(out[0], { peak: 0, low: 0, mid: 0, high: 0 });
});

test('scope picture: the text says it is a sum, and a path without a ring channel gets no picture', () => {
  assert.match(channelText(A), /^PLACE A .*SUM/);
  assert.match(channelText(B), new RegExp(`^STREAM ${pultInstrumentStreams[0]} .*SUM`));
  assert.equal(channelText('track/3'), null);
});

test('device page: the scope slot is there only while the page is open', () => {
  assert.match(instrumentReiterHtml([B], B, {}, {}, true), /data-scope="erz\//);
  assert.doesNotMatch(instrumentReiterHtml([B], B, {}, {}, false), /data-scope/);
});
