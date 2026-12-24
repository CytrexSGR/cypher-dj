// GET /scope/samples?tap=<id>: the lease of the two tap slots and the pictures of a tapped point. Real server on the stand-in; the scope ring of
// the core is written by the test (layout of core/include/cypherdj/scope_ring.h, INTERFACES 6.6).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel, warte } from './support/media_library.mjs';
import { TapDesk, TAP_LEASE_MS } from '../areas/live/tap.ts';

const CAP = 32768, SLOTS = 2, DATA = 64 + SLOTS * 64;
// The core side of the ring: select() publishes the point of a slot, feed() appends frames, both as ScopeTap does.
function scopeRing(file) {
  const buf = Buffer.alloc(DATA + SLOTS * 2 * CAP * 4);
  buf.write('CDJS', 0); buf.writeUInt32LE(1, 4); buf.writeUInt32LE(48000, 8); buf.writeUInt32LE(SLOTS, 12); buf.writeUInt32LE(CAP, 16);
  const w = [0, 0];
  const at = (slot) => 64 + slot * 64;
  const save = () => fs.writeFileSync(file, buf);
  save();
  return {
    select(slot, { kind, nr, point = 0, art = 0 }) {
      const h = at(slot);
      buf.writeBigUInt64LE(buf.readBigUInt64LE(h) + 2n, h);
      buf.writeBigUInt64LE(BigInt(w[slot]), h + 16);
      [kind, nr, point, art, 0].forEach((v, i) => buf.writeInt32LE(v, h + 24 + 4 * i));
      save();
    },
    feed(slot, frames, f, state = 1) {
      for (let i = 0; i < frames; i++) {
        const [l, r] = f((w[slot] + i) / 48000);
        buf.writeFloatLE(l, DATA + slot * 2 * CAP * 4 + ((w[slot] + i) % CAP) * 4);
        buf.writeFloatLE(r, DATA + (slot * 2 + 1) * CAP * 4 + ((w[slot] + i) % CAP) * 4);
      }
      w[slot] += frames;
      buf.writeInt32LE(state, at(slot) + 40);
      buf.writeBigUInt64LE(BigInt(w[slot]), at(slot) + 8);
      save();
    },
    w: (slot) => w[slot],
  };
}
const sine = (t) => { const v = 0.5 * Math.sin(2 * Math.PI * 220 * t); return [v, v]; };
const get = async (url, q) => { const r = await fetch(`${url}/scope/samples${q}`); return { code: r.status, j: await r.json() }; };
const commands = (log) => log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/scope/tap')
  .map((z) => [z.felder.slot, z.felder.kind, z.felder.nr, z.felder.point, z.felder.art, z.felder.quelle]);

async function setup(t) {
  const s = await stapel(t);
  s.o.opt.scopeRing = path.join(path.dirname(s.optionen.huellen), 'scope');
  return { ...s, ring: scopeRing(s.o.opt.scopeRing) };
}

test('wrong requests are refused; without a scope ring the answer says so and nothing is sent', async (t) => {
  const { url, o, log } = await setup(t);
  for (const [q, fehler] of [['', 'tap'], ['?tap=spur/999', 'tap'], ['?tap=deck/1&since=x', 'since'], ['?tap=deck/1&holder=a%20b', 'holder'],
    ['?tap=deck/1&periods=0', 'periods'], ['?tap=deck/1&periods=17', 'periods']]) {
    assert.deepEqual(await get(url, q), { code: 400, j: { fehler } }, q);
  }
  o.opt.scopeRing += '-none';
  assert.deepEqual(await get(url, '?tap=deck/1'), { code: 200, j: { tap: 'deck/1', slot: 0, state: 'unavailable', reason: 'no_ring' } });
  assert.deepEqual(commands(log), []);
});

test('a claim selects the point in the core, the picture comes when the ring holds it, since saves the repeat', async (t) => {
  const { url, log, ring } = await setup(t);
  const first = await get(url, '?tap=spur/3&holder=p1');
  assert.deepEqual(first, { code: 200, j: { tap: 'spur/3:post', slot: 0, state: 'starting' } });
  assert.deepEqual(commands(log), [[0, 3, 3, 1, 0, 'leitstand']]);
  ring.select(0, { kind: 3, nr: 3, point: 1 });
  ring.feed(0, 1024, sine);
  assert.equal((await get(url, '?tap=spur/3&holder=p1')).j.state, 'starting', 'too few frames for a picture');
  ring.feed(0, 20000, sine);
  const a = await get(url, '?tap=spur/3&holder=p1');
  assert.equal(a.j.state, 'live');
  assert.equal(a.j.w, ring.w(0));
  assert.equal(a.j.rate, 48000);
  assert.ok(Math.abs(a.j.scope.hz - 220) < 0.5 && a.j.scope.note === 'A2');
  assert.ok(Math.abs(a.j.peak_db + 6.02) < 0.2);
  assert.ok(a.j.stereo.correlation > 0.999 && a.j.spectrum.db.length === 120 && a.j.spectrum.hz.length === 120);
  const b = await get(url, `?tap=spur/3&holder=p1&since=${a.j.w}`);
  assert.deepEqual(b.j, { tap: 'spur/3:post', slot: 0, state: 'live', w: a.j.w, unchanged: true });
  assert.equal(commands(log).length, 1, 'one command for one selection');
});

test('two points at once, a third is refused and told who holds them; the same point is shared; a lease runs out', async (t) => {
  const { url, log, ring } = await setup(t);
  await get(url, '?tap=deck/1&holder=a');
  await get(url, '?tap=strom/2&holder=b');
  ring.select(0, { kind: 1, nr: 1 }); ring.select(1, { kind: 2, nr: 2 });
  ring.feed(0, 4096, sine); ring.feed(1, 4096, sine);
  assert.equal((await get(url, '?tap=deck/1&holder=c')).j.slot, 0, 'a second viewer of the same point');
  const busy = await get(url, '?tap=grp/1&holder=d');
  assert.equal(busy.code, 409);
  assert.deepEqual(busy.j, { fehler: 'no_free_slot', tap: 'grp/1:post', taps: [{ tap: 'deck/1', viewers: 2 }, { tap: 'strom/2', viewers: 1 }] });
  // the viewer of strom/2 turns to another point: its old slot is free for it at once
  const moved = await get(url, '?tap=grp/1&holder=b');
  assert.deepEqual([moved.j.slot, moved.j.state], [1, 'starting']);
  assert.deepEqual(commands(log).slice(-1), [[1, 4, 1, 1, 0, 'leitstand']]);
  // nobody asks any more: both slots are switched off in the core
  const sent = commands(log).length;
  await warte(TAP_LEASE_MS + 900);
  assert.deepEqual(commands(log).slice(sent).sort(), [[0, 0, 0, 0, 0, 'leitstand'], [1, 0, 0, 0, 0, 'leitstand']]);
});

test('release gives a viewer\'s points back at once; the slot stays while another viewer holds it', async (t) => {
  const { url, log } = await setup(t);
  await get(url, '?tap=deck/1&holder=a');
  await get(url, '?tap=deck/1&holder=b');
  await get(url, '?tap=deck/2&holder=c');
  const sent = commands(log).length;
  assert.deepEqual(await get(url, '?release=1&holder=a'), { code: 200, j: { released: true } });
  assert.deepEqual(commands(log).slice(sent), [], 'viewer b still holds deck/1');
  await get(url, '?release=1&holder=b');
  assert.deepEqual(commands(log).slice(sent), [[0, 0, 0, 0, 0, 'leitstand']]);
  assert.equal((await get(url, '?tap=pad/1&holder=d')).j.slot, 0, 'the freed slot is lent again');
  for (const q of ['?release=1', '?release=1&holder=', '?release=1&holder=a%20b']) assert.deepEqual(await get(url, q), { code: 400, j: { fehler: 'holder' } }, q);
});

test('a point that is gone says so and keeps no old picture; a restarted core gets the selection again; a stopped one goes still', async (t) => {
  const { url, log, ring } = await setup(t);
  await get(url, '?tap=ins/eq/1:out');
  assert.deepEqual(commands(log), [[0, 7, 1, 1, 2, 'leitstand']]);
  ring.select(0, { kind: 7, nr: 1, point: 1, art: 2 });
  ring.feed(0, 8192, sine);
  assert.equal((await get(url, '?tap=ins/eq/1:out')).j.state, 'live');
  await warte(700);
  const still = await get(url, '?tap=ins/eq/1:out');
  assert.deepEqual(still.j, { tap: 'ins/eq/1:out', slot: 0, state: 'still', w: ring.w(0) });
  ring.feed(0, 512, () => [0, 0], 2);
  assert.deepEqual((await get(url, '?tap=ins/eq/1:out')).j, { tap: 'ins/eq/1:out', slot: 0, state: 'gone', w: ring.w(0) });
  ring.select(0, { kind: 0, nr: 0 });   // a new core: its slots are off
  await warte(400);
  assert.equal((await get(url, '?tap=ins/eq/1:out')).j.state, 'starting');
  assert.deepEqual(commands(log).slice(-1), [[0, 7, 1, 1, 2, 'leitstand']]);
});

test('a slot the ring still runs for nobody (a server restart) is switched off', async (t) => {
  const { url, log, ring } = await setup(t);
  ring.select(1, { kind: 6, nr: 1, point: 1 });
  await get(url, '?tap=deck/2');
  assert.deepEqual(commands(log).sort(), [[0, 1, 2, 0, 0, 'leitstand'], [1, 0, 0, 0, 0, 'leitstand']]);
});

test('master and cue come from the audio ring and take no slot', async (t) => {
  const { url, o, log, optionen } = await setup(t);
  const bus = path.join(path.dirname(optionen.huellen), 'bus');
  o.opt.busRing = bus;
  const head = Buffer.alloc(64 + 65536 * 16);
  head.write('CDJB', 0); head.writeUInt32LE(1, 4); head.writeUInt32LE(48000, 8); head.writeUInt32LE(4, 12); head.writeUInt32LE(65536, 16);
  head.writeBigUInt64LE(20000n, 32);
  for (let i = 0; i < 20000; i++) {
    const [v] = sine(i / 48000);
    head.writeFloatLE(v, 64 + i * 16); head.writeFloatLE(v, 64 + i * 16 + 4); head.writeFloatLE(v / 2, 64 + i * 16 + 8); head.writeFloatLE(v / 2, 64 + i * 16 + 12);
  }
  fs.writeFileSync(bus, head);
  assert.deepEqual([(await get(url, '?tap=master')).j.state, (await get(url, '?tap=cue')).j.state], ['starting', 'starting'], 'the ring has not moved yet');
  head.writeBigUInt64LE(20512n, 32);   // the core writes on (the new frames are zeros, the window reaches back over the sine)
  fs.writeFileSync(bus, head);
  const m = await get(url, '?tap=master'), c = await get(url, '?tap=cue');
  assert.deepEqual([m.j.tap, m.j.state, m.j.w, c.j.state], ['master', 'live', 20512, 'live']);
  assert.ok(Math.abs(m.j.peak_db + 6.02) < 0.2 && Math.abs(c.j.peak_db + 12.04) < 0.2, `${m.j.peak_db} ${c.j.peak_db}`);
  assert.equal(m.j.slot, undefined);
  assert.deepEqual(commands(log), []);
});

// The desk alone with its own clock: what it says when the core is off and its ring files stay behind.
function desk(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-tap-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sent = [];
  let now = 0;
  const d = new TapDesk({ ring: () => path.join(dir, 'scope'), bus: () => path.join(dir, 'bus'), send: (c) => sent.push(c), now: () => now });
  t.after(() => d.close());
  return { sent, dir, ring: scopeRing(path.join(dir, 'scope')), ask: (q) => d.answer(new URLSearchParams(q)).j, at: (ms) => { now = ms; } };
}
const NO_ANSWER = { state: 'unavailable', reason: 'no_answer' };

const levels = (env) => Buffer.from(env.data, 'base64');

test('env=: every answer of a live point carries the level over time behind the cursor, also an unchanged one', (t) => {
  const x = desk(t);
  x.ring.select(0, { kind: 1, nr: 1 });
  x.ring.select(1, { kind: 2, nr: 2 });
  x.ring.feed(1, 1000, sine);
  x.ring.feed(0, 8192, sine);
  x.at(0); x.ask('tap=deck/1&holder=a&env=0');
  x.ring.feed(0, 1024, sine);
  x.at(100);
  const a = x.ask('tap=deck/1&holder=a&env=0');
  assert.equal(a.state, 'live');
  assert.equal(a.env.hop, 480);
  assert.equal(a.env.w, Math.floor(x.ring.w(0) / 480) * 480);
  assert.equal(levels(a.env).length, a.env.n * 5);
  assert.ok(a.env.n >= 18, `${a.env.n}`);
  assert.ok(Math.abs(levels(a.env)[levels(a.env).length - 5] / 2 - 120 + 6) < 0.6, 'the left peak of the 220 Hz tone');
  assert.deepEqual(a.ring, [x.ring.w(0), x.ring.w(1)], 'both write counters of the same moment, to set two points on one clock');
  x.ring.feed(0, 600, sine);
  x.at(110);
  const b = x.ask(`tap=deck/1&holder=a&since=${a.w}&env=${a.env.w}`);
  assert.equal(b.unchanged, true, 'no new window so soon');
  assert.equal(b.env.n, Math.floor(x.ring.w(0) / 480) - a.env.w / 480);
  assert.equal(x.ask(`tap=deck/1&holder=a&since=${b.w}`).env, undefined, 'only who asks gets it');
  assert.deepEqual(x.ask('tap=deck/1&env=x'), { fehler: 'env' });
});

test('env= on the master reads the audio ring', (t) => {
  const x = desk(t);
  const head = Buffer.alloc(64 + 65536 * 16);
  head.write('CDJB', 0); head.writeUInt32LE(1, 4); head.writeUInt32LE(48000, 8); head.writeUInt32LE(4, 12); head.writeUInt32LE(65536, 16);
  const write = (w) => {
    head.writeBigUInt64LE(BigInt(w), 32);
    for (let i = 0; i < w; i++) head.writeFloatLE(sine(i / 48000)[0], 64 + i * 16);
    fs.writeFileSync(path.join(x.dir, 'bus'), head);
  };
  write(20000); x.ask('tap=master&env=0');
  write(20960); x.at(100);
  const a = x.ask('tap=master&env=19200');
  assert.deepEqual([a.state, a.env.w, a.env.n, a.ring], ['live', 20640, 3, undefined]);
});

test('a ring a stopped core left behind is never shown as live: starting, after a second unavailable, live once the core writes', (t) => {
  const x = desk(t);
  x.ring.select(0, { kind: 1, nr: 1 });
  x.ring.feed(0, 8192, sine);   // what the core wrote before it stopped
  for (const ms of [0, 100, 600, 900]) { x.at(ms); assert.deepEqual(x.ask('tap=deck/1&holder=a'), { tap: 'deck/1', slot: 0, state: 'starting' }, `${ms} ms`); }
  x.at(1100);
  assert.deepEqual(x.ask('tap=deck/1&holder=a'), { tap: 'deck/1', slot: 0, ...NO_ANSWER });
  x.ring.feed(0, 512, sine);
  x.at(1700);
  assert.equal(x.ask('tap=deck/1&holder=a').state, 'live');
});

test('a core that does not take a selection is unavailable after a second, the selection is still sent; its answer brings the picture', (t) => {
  const x = desk(t);
  x.at(0);
  assert.equal(x.ask('tap=spur/2&holder=a').state, 'starting');
  x.at(1100);
  assert.deepEqual(x.ask('tap=spur/2&holder=a'), { tap: 'spur/2:post', slot: 0, ...NO_ANSWER });
  assert.ok(x.sent.length >= 2, `${x.sent.length} commands`);
  x.ring.select(0, { kind: 3, nr: 2, point: 1 });
  x.ring.feed(0, 8192, sine);
  x.at(1700);
  assert.equal(x.ask('tap=spur/2&holder=a').state, 'live');
});

test('master from a ring a stopped core left behind is not shown either, also long after it was last read', (t) => {
  const x = desk(t);
  const head = Buffer.alloc(64 + 65536 * 16);
  head.write('CDJB', 0); head.writeUInt32LE(1, 4); head.writeUInt32LE(48000, 8); head.writeUInt32LE(4, 12); head.writeUInt32LE(65536, 16);
  const write = (w) => {
    head.writeBigUInt64LE(BigInt(w), 32);
    for (let i = 0; i < w; i++) head.writeFloatLE(sine(i / 48000)[0], 64 + i * 16);
    fs.writeFileSync(path.join(x.dir, 'bus'), head);
  };
  write(20000);
  assert.equal(x.ask('tap=master').state, 'starting');
  x.at(1100);
  assert.deepEqual(x.ask('tap=master'), { tap: 'master', ...NO_ANSWER });
  write(20512);
  x.at(1200);
  assert.equal(x.ask('tap=master').state, 'live');
  write(30000);   // written on, then the core stopped; nobody looked for a minute
  x.at(61000);
  assert.equal(x.ask('tap=master').state, 'starting');
});
