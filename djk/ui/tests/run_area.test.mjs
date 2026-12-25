// The running of the run (areas/live/run.ts) against a stand-in for the page server: which part is handed to an automation track for which bar, what the keys
// do, and what stays after a restart. The clock is turned by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RunArea } from '../areas/live/run.ts';

const BAR = 4;
function studio(options = {}) {
  const folder = options.folder ?? fs.mkdtempSync(path.join(os.tmpdir(), 'run-'));
  const s = {
    folder, beat: options.beat ?? 0, stopped: false, open: true, held: new Set(), started: [], cancelled: [], events: [],
    machines: new Map([[1, { filled: new Map([[1, 4], [2, 4], [3, 8]]), playing: 1 }], [2, { filled: new Map([[1, 4]]), playing: null }]]),
    streams: {},
  };
  const host = {
    beat: () => s.beat, beatsPerBar: () => BAR,
    nextBar: () => (Math.floor((s.beat + 0.5) / BAR) + 1) * BAR, nextPhrase: () => (Math.floor((s.beat + 0.5) / 32) + 1) * 32,
    liveFolder: () => (s.open ? folder : null), machines: () => s.machines, patterns: () => [1, 2, 3], streamPatterns: () => s.streams, autoOff: (n) => s.held.has(n),
    check: async () => s.refusal ?? null,
    start: async (name, moves, bar, source) => { s.started.push({ name, moves, bar, source }); return { code: 200, j: {} }; },
    cancel: async (name) => { s.cancelled.push(name); },
    stateFile: () => path.join(folder, 'run_state.json'),
  };
  const ctx = { verteile: (e) => s.events.push(e), log: () => {}, kiGestoppt: () => s.stopped, quelle: () => 'andreas' };
  s.area = new RunArea(ctx, host);
  s.act = (d, source = 'andreas') => s.area.act(d, source);
  // turns the clock beat by beat and lets the area's own timer work
  s.to = async (beat) => { while (s.beat < beat) { s.beat += 1; await s.area['queue'](() => s.area['tick']()); } };
  s.running = () => s.area.view().running;
  s.close = () => { s.area['state'] = null; if (s.area['timer']) clearInterval(s.area['timer']); };
  return s;
}
const places = (start) => start.moves.map((m) => `${m.ziel}=${m.nach ?? m.muster}`);

test('his line: every part is handed over a bar before its first bar and starts on it', async (t) => {
  const s = studio(); t.after(s.close);
  assert.equal((await s.act({ aktion: 'set', line: '2x1 1x2 1x3' })).code, 200);
  const go = await s.act({ aktion: 'go' });
  assert.equal(go.j.ab_takt, 2);
  assert.deepEqual([s.started[0].bar, places(s.started[0])], [2, ['maschine/1/muster=1', 'maschine/2/muster=1']]);
  assert.equal(s.running().state, 'waiting');
  await s.to(4);
  assert.deepEqual([s.running().state, s.running().part, s.running().time, s.running().times, s.running().bars_left], ['playing', '1', 1, 2, 2]);
  assert.deepEqual(s.running().next, { index: 1, part: '2' });
  await s.to(6);
  assert.equal(s.started.length, 1);
  await s.to(8);
  assert.deepEqual([s.running().time, s.running().bars_left], [2, 1]);
  assert.deepEqual([s.started.length, places(s.started[1])], [2, ['maschine/1/muster=2']], 'the repeat starts nothing again: what follows the first handover is part 2');
  await s.to(12);
  assert.deepEqual([s.running().part, s.started[1].bar, places(s.started[1])], ['2', 4, ['maschine/1/muster=2']], 'only machine 1 has pattern 2');
  await s.to(16);
  assert.deepEqual([s.running().part, s.running().bars_left, s.running().next], ['3', 2, { end: 'hold' }]);
  await s.to(24);
  assert.equal(s.running(), null, 'held: the run is over after the last part');
  assert.equal(s.started.length, 3, 'and nothing stops the sound');
});

test('end: stop silences what the run started, loop begins again', async (t) => {
  const s = studio(); t.after(s.close);
  await s.act({ aktion: 'set', line: '1 2 stop' });
  await s.act({ aktion: 'go' });
  await s.to(16);
  assert.deepEqual(places(s.started.at(-1)), ['maschine/1/muster=0', 'maschine/2/muster=0']);
  assert.equal(s.running(), null);
  await s.act({ aktion: 'set', line: '1 2 loop' });
  const from = s.started.length;
  await s.act({ aktion: 'go' });
  await s.to(40);
  assert.deepEqual(s.started.slice(from, from + 3).map((x) => places(x)[0]), ['maschine/1/muster=1', 'maschine/1/muster=2', 'maschine/1/muster=1']);
  assert.notEqual(s.running(), null);
});

test('named parts: machines, streams and knob moves; what is held or empty is left out and named', async (t) => {
  const s = studio(); t.after(s.close);
  s.held.add(2);
  const r = await s.act({ aktion: 'set', line: 'A 2x, break 1x', parts: {
    A: { bars: 2, machines: { 1: 2, 2: 5 }, streams: { 2: 's("hh*8")' }, moves: [{ ziel: 'master/filter', nach: 0.5, ab: 3, takte: 2 }, { ziel: 'master/filter', nach: 0, ab: 9 }] },
    break: { bars: 1, machines: { 1: 0 } },
  } }, 'cypher');
  assert.equal(r.code, 200);
  await s.act({ aktion: 'go' }, 'cypher');
  assert.deepEqual(s.started[0].moves.map((m) => [m.ziel, m.ab_takt]), [['maschine/1/muster', 1], ['master/filter', 3]]);
  await s.to(4);
  assert.deepEqual(s.running().left_out, ['place 2: pattern 5 is empty', 'stream 2 is held by hand']);
  assert.equal(s.running().bars, 4);
});

test('next, again and out: always on a bar line', async (t) => {
  const s = studio(); t.after(s.close);
  await s.act({ aktion: 'set', line: '1 4x, 2 2x, 3' });
  await s.act({ aktion: 'go' });
  await s.to(5);
  const next = await s.act({ aktion: 'next' });
  assert.equal(next.j.ab_takt, 3);
  await s.to(8);
  assert.equal(s.running().part, '2');
  await s.act({ aktion: 'again' });
  assert.deepEqual([s.running().times, s.running().bars_left], [3, 3]);
  await s.to(9);
  await s.act({ aktion: 'jump', index: 0 });
  await s.to(12);
  assert.equal(s.running().part, '1');
  s.cancelled.length = 0;
  await s.act({ aktion: 'out' });
  assert.equal(s.running(), null);
  assert.equal(s.cancelled.length, 1, 'the track of the part is taken back, no machine is stopped');
  assert.equal(s.started.filter((x) => x.moves.some((m) => m.nach === 0)).length, 0);
});

test('the next part already handed over is taken back when he repeats the present one', async (t) => {
  const s = studio(); t.after(s.close);
  await s.act({ aktion: 'set', line: '1 2' });
  await s.act({ aktion: 'go' });
  await s.to(7);
  assert.equal(s.started.length, 2);
  await s.act({ aktion: 'again' });
  assert.deepEqual(s.cancelled, [s.started[1].name]);
  await s.to(9);
  assert.equal(s.running().part, '1');
  await s.to(12);
  assert.equal(s.started[2].name, s.started[1].name, 'the freed name is used again, so the track of the playing part is left alone');
  assert.equal(s.cancelled.length, 1);
});

test('the agent in the human run: held streams are left alone, Stop Cypher ends it; his next key takes it back', async (t) => {
  const s = studio(); t.after(s.close);
  s.held.add(2);
  await s.act({ aktion: 'set', line: 'A, B 4x, A', parts: {
    A: { bars: 2, machines: { 1: 1 }, streams: { 2: 's("hh*8")' } }, B: { bars: 2, machines: { 1: 2 }, streams: { 2: 's("cp")' } } } });
  await s.act({ aktion: 'go' });
  await s.to(4);
  assert.equal(s.started[0].source, 'andreas');
  await s.act({ aktion: 'next' }, 'cypher');
  assert.equal(s.started.at(-1).source, 'cypher');
  assert.deepEqual(places(s.started.at(-1)), ['maschine/1/muster=2'], 'the stream he holds is left out');
  await s.to(8);
  await s.act({ aktion: 'next' });
  assert.equal(s.started.at(-1).source, 'andreas');
  assert.deepEqual(places(s.started.at(-1)), ['maschine/1/muster=1', 'strom:2=s("hh*8")']);
  await s.area.end('agent');
  assert.notEqual(s.running(), null, 'after his key the run is his again');
  await s.act({ aktion: 'set', line: 'A, B 4x, A, B' }, 'cypher');
  await s.area.end('agent');
  assert.equal(s.running(), null);
});

test('a clock that begins again within the first bars ends the run too', async (t) => {
  const s = studio(); t.after(s.close);
  await s.act({ aktion: 'set', line: '1 4x' });
  await s.act({ aktion: 'go' });
  await s.to(10);
  s.beat = -1;
  await s.to(0);
  assert.equal(s.running(), null);
  assert.equal(s.area.view().error, 'the clock began again');
});

test('the line is changed while it runs: the playing part stays, what follows is the new line', async (t) => {
  const s = studio(); t.after(s.close);
  await s.act({ aktion: 'set', line: '1 2x, 2' });
  await s.act({ aktion: 'go' });
  await s.act({ aktion: 'set', line: '1 2x, 3' });
  await s.to(4);
  assert.deepEqual([s.running().part, s.running().next], ['1', { index: 1, part: '3' }], 'the first part kept its bar');
  await s.act({ aktion: 'set', line: '2, 1 2x, 3' });
  assert.deepEqual([s.running().index, s.running().next], [1, { index: 2, part: '3' }]);
  await s.to(12);
  assert.equal(s.running().part, '3');
});

test('Cypher: not while stopped, not out of the human run; Stop Cypher ends only its own; a scene ends any', async (t) => {
  const s = studio(); t.after(s.close);
  await s.act({ aktion: 'set', line: '1 4x' });
  await s.act({ aktion: 'go' });
  await s.to(4);
  assert.equal((await s.act({ aktion: 'out' }, 'cypher')).j.fehler, 'nur_andreas');
  await s.area.end('agent');
  assert.notEqual(s.running(), null);
  await s.area.end('scene');
  assert.equal(s.running(), null);
  await s.act({ aktion: 'go' }, 'cypher');
  await s.area.end('agent');
  assert.equal(s.running(), null);
  s.stopped = true;
  assert.equal((await s.act({ aktion: 'go' }, 'cypher')).j.fehler, 'ki_gestoppt');
});

test('keep what plays now as a part; the plan is saved in the live project and read again', async (t) => {
  const s = studio(); t.after(s.close);
  s.streams = { 2: 's("bd*4")' };
  const r = await s.act({ aktion: 'keep', append: true });
  assert.equal(r.j.part, 'A');
  assert.equal(r.j.run.line, 'A 1x');
  const saved = JSON.parse(fs.readFileSync(path.join(s.folder, 'run.json'), 'utf8'));
  assert.deepEqual(saved.parts.A, { bars: 8, machines: { 1: 1, 2: 0 }, streams: { 2: 's("bd*4")' } });
  const again = studio({ folder: s.folder }); t.after(again.close);
  assert.equal(again.area.view().line, 'A 1x');
});

test('what cannot run is said when it is written or started, not on the bar', async (t) => {
  const s = studio(); t.after(s.close);
  assert.equal((await s.act({ aktion: 'go' })).j.fehler, 'run_empty');
  assert.equal((await s.act({ aktion: 'set', line: '1 7' })).j.hint, 'no groove machine has pattern 7');
  assert.equal((await s.act({ aktion: 'go' })).j.fehler, 'run_part_missing');
  s.refusal = { fehler: 'muster_fehler', text: 'broken' };
  assert.equal((await s.act({ aktion: 'set', parts: { A: { streams: { 2: 's(' } } } })).j.fehler, 'muster_fehler');
});

test('a restart of the page server: the run goes on where the clock stands', async (t) => {
  const s = studio(); t.after(s.close);
  await s.act({ aktion: 'set', line: '1 2x, 2' });
  await s.act({ aktion: 'go' });
  await s.to(5);
  s.close();
  const after = studio({ folder: s.folder, beat: 9 }); t.after(after.close);
  after.open = false;
  after.area.restore();
  await after.to(10);
  after.open = true;
  await after.to(11);
  assert.equal(after.running().part, '1');
  await after.to(12);
  assert.equal(after.running().part, '2');
  after.close();
  const fresh = studio({ folder: s.folder, beat: 0 }); t.after(fresh.close);
  fresh.beat = -100;
  fresh.area.restore();
  await fresh.to(-99);
  assert.equal(fresh.running(), null, 'the clock began again: no run');
});

test('a clock that begins again takes back the track that waits and the track that plays', async (t) => {
  const s = studio(); t.after(s.close);
  await s.act({ aktion: 'set', line: '1 2' });
  await s.act({ aktion: 'go' });
  await s.to(7);
  assert.equal(s.started.length, 2, 'part 2 is handed over and waits');
  s.beat = -1;
  await s.to(0);
  assert.equal(s.running(), null);
  assert.deepEqual([...s.cancelled].sort(), s.started.map((x) => x.name).sort());
});

test('a restart of server and core while the first part waits: its track is taken back', async (t) => {
  const s = studio({ beat: 1000 }); t.after(s.close);
  await s.act({ aktion: 'set', line: '1' });
  await s.act({ aktion: 'go' });
  s.close();
  const after = studio({ folder: s.folder, beat: 0 }); t.after(after.close);
  after.area.restore();
  await after.to(1);
  assert.equal(after.running(), null);
  assert.deepEqual(after.cancelled, [s.started[0].name]);
});
