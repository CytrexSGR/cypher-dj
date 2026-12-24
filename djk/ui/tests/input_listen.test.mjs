// The level of the inputs that carry no device yet (areas/devices/listen.ts): one recording stream per source node while a setup dialog asks for it, none
// otherwise. It never goes through the core, so nothing of it is ever heard. Here with a stand-in for the pw-record process.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Listener, recordArgs } from '../areas/devices/listen.ts';

function stand({ idleMs = 3000 } = {}) {
  let now = 0;
  const started = [];
  const spawn = (args) => {
    const c = new EventEmitter();
    c.stdout = new EventEmitter();
    c.args = args;
    c.killed = false;
    c.kill = () => { c.killed = true; };
    started.push(c);
    return c;
  };
  const l = new Listener({ spawn, clock: () => now, idleMs });
  return { l, started, at: (ms) => { now = ms; }, now: () => now };
}
const frames = (channels, values) => { const b = Buffer.alloc(4 * channels * values.length); values.forEach((row, i) => row.forEach((v, c) => b.writeFloatLE(v, 4 * (i * channels + c)))); return b; };
const SRC = { node: 'card', channels: 2 };

test('the arguments name the node, take every channel raw and never fall back to another source', () => {
  const a = recordArgs({ node: 'alsa_input.usb-S8', channels: 3, positions: ['AUX0', 'AUX1', 'AUX2'] });
  assert.deepEqual(a.slice(0, 2), ['--target', 'alsa_input.usb-S8']);
  assert.ok(a.includes('--raw') && a.at(-1) === '-');
  assert.equal(a[a.indexOf('--channels') + 1], '3');
  assert.equal(a[a.indexOf('--channel-map') + 1], 'AUX0,AUX1,AUX2');
  assert.match(a[a.indexOf('-P') + 1], /node\.dont-fallback = true/);
  assert.equal(recordArgs(SRC).includes('--channel-map'), false);
});

test('levels per channel in dBFS, across a split frame; a number that is none is skipped', () => {
  const s = stand();
  assert.deepEqual(s.l.levels([SRC]).get('card'), [{ now_db: -200, max_db: -200 }, { now_db: -200, max_db: -200 }]);
  assert.equal(s.started.length, 1);
  const b = frames(2, [[0.5, 0], [NaN, -1], [0.25, 0.001]]);
  s.started[0].stdout.emit('data', b.subarray(0, 13));
  s.started[0].stdout.emit('data', b.subarray(13));
  const [l, r] = s.l.levels([SRC]).get('card');
  assert.ok(Math.abs(l.now_db + 6.02) < 0.05 && Math.abs(r.now_db) < 0.05, JSON.stringify([l, r]));
  assert.equal(s.started.length, 1, 'the same source: the same process');
  s.l.stop();
});

test('now is the last third of a second, max the last four seconds', () => {
  const s = stand();
  s.l.levels([SRC]);
  s.started[0].stdout.emit('data', frames(2, [[1, 1]]));
  s.at(1000);
  s.started[0].stdout.emit('data', frames(2, [[0.1, 0.1]]));
  const a = s.l.levels([SRC]).get('card')[0];
  assert.deepEqual([Math.round(a.now_db), Math.round(a.max_db)], [-20, 0]);
  s.at(4500);
  const b = s.l.levels([SRC]).get('card')[0];
  assert.deepEqual([b.now_db, Math.round(b.max_db)], [-200, -20]);
  s.l.stop();
});

test('a source that is no longer asked for is stopped; nobody asking stops all; a process that ended is started again, not at once', async () => {
  const s = stand({ idleMs: 30 });
  s.l.levels([SRC, { node: 'other', channels: 1 }]);
  assert.deepEqual(s.l.running(), ['card', 'other']);
  s.l.levels([SRC]);
  assert.deepEqual([s.started[1].killed, s.l.running()], [true, ['card']]);
  s.started[0].emit('exit', 1);
  s.l.levels([SRC]);
  assert.equal(s.started.length, 2, 'not again in the same second');
  s.at(3000);
  s.l.levels([SRC]);
  assert.equal(s.started.length, 3);
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual([s.started[2].killed, s.l.running()], [true, []], 'idle: nothing runs');
});

test('a program that cannot start leaves silent levels and a log line', () => {
  const lines = [];
  const l = new Listener({ spawn: () => { throw new Error('ENOENT'); }, log: (x) => lines.push(x) });
  assert.equal(l.levels([SRC]).get('card')[0].max_db, -200);
  assert.equal(lines[0].typ, 'geraete_lauschen_fehler');
  l.stop();
});
