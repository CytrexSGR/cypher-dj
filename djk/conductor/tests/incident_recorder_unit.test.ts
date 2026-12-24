// Unit tests of the incident recorder: pure decisions per second, fake clock, fake picture, hand tail and writer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  INCIDENT_FIELDS, IncidentRecorder, PlayingTracker, RECEIPT_WINDOW_MS,
  type LoadPicture, type RecordLine, type RecorderDeps,
} from '../src/incident_recorder.ts';

const PICTURE: LoadPicture = { load_avg: [1.5, 1.2, 1.0], top_studio_cpu: [{ pid: 42, comm: 'busy', cpu_pct: 88.5 }] };

interface Rig {
  rec: IncidentRecorder;
  lines: RecordLine[];
  clock: { ms: number };
  pictureCalls: () => number;
  step(): Promise<void>;
  kern(f?: Record<string, unknown>): void;
  gapEvent(zyklen: number): void;
  gaps(): any[];
  kinds(): string[];
}

function rig(o: { picture?: () => Promise<LoadPicture> } = {}): Rig {
  const clock = { ms: Date.parse('2026-12-20T10:00:00+01:00') };
  const lines: RecordLine[] = [];
  let calls = 0;
  const deps: RecorderDeps = {
    nowMs: () => clock.ms,
    monoNs: () => clock.ms * 1_000_000,
    bootId: 'boot-x',
    instance: '',
    picture: () => { calls++; return o.picture ? o.picture() : Promise.resolve(PICTURE); },
    handTail: async () => [{ tool: 'strudel' }],
    write: (l) => { lines.push(l); },
  };
  const rec = new IncidentRecorder(deps);
  let sample = 1000;
  return {
    rec, lines, clock,
    pictureCalls: () => calls,
    async step() { clock.ms += 1000; await rec.tick(); },
    kern(f = {}) {
      sample += 48000;
      rec.observe('/zustand/kern', {
        generation: 0, quantum: 256, sample, frame_luecken: 0, ausgelassene_perioden: 0, cb_max_us: 120, cb_p99_us: 90,
        aufwach_max_us: 300, stretcher_aktiv: 0, befehle_wartend: 0, ki_gestoppt: 0, ereignisse_verloren: 0, ...f,
      });
    },
    gapEvent(zyklen) { rec.observe('/e/luecke', { sample, frames: zyklen ? 256 : -1590915072, zyklen }); },
    gaps: () => lines.filter((l) => l.kind === 'gap'),
    kinds: () => lines.map((l) => l.kind),
  };
}

// start, one kern message, one tick: the baseline is written and the rig is ready for increases
async function started(r: Rig, f: Record<string, unknown> = {}): Promise<void> {
  r.rec.start();
  r.kern(f);
  await r.step();
}

test('first counter value is a baseline, not an incident', async () => {
  const r = rig();
  await started(r, { frame_luecken: 5 });
  assert.deepEqual(r.kinds(), ['recorder_start', 'baseline']);
  assert.equal((r.lines[1] as any).gaps_total, 5);
  assert.equal(r.gaps().length, 0);
});

test('an increase with matching events writes one gap line with every field', async () => {
  const r = rig();
  await started(r);
  r.gapEvent(1); r.gapEvent(1); r.gapEvent(0);
  r.kern({ frame_luecken: 3, quantum: 256, aufwach_max_us: 777, ausgelassene_perioden: 4, cb_max_us: 500, cb_p99_us: 400 });
  await r.step();
  const g = r.gaps();
  assert.equal(g.length, 1);
  const line = g[0];
  for (const k of INCIDENT_FIELDS) assert.ok(k in line && line[k] !== undefined, `field ${k}`);
  assert.equal(line.counter_delta, 3);
  assert.equal(line.gaps, 2);
  assert.equal(line.driver_jumps, 1);
  assert.equal(line.unmatched, 0);
  assert.equal(line.cycle, Math.floor(line.sample / 256));
  assert.equal(line.wake_max_us, 777);
  assert.equal(line.skipped_periods, 4);
  assert.equal(line.gaps_total, 3);
  assert.equal(line.cb_max_us, 500);
  assert.equal(line.boot_id, 'boot-x');
  assert.equal(line.instance, '');
  assert.equal(line.context, 'normal');
  assert.equal(line.picture_age_s, 0);
  assert.deepEqual(line.load_avg, [1.5, 1.2, 1.0]);
  assert.equal(line.top_studio_cpu[0].comm, 'busy');
  assert.deepEqual(line.hand_log_tail, [{ tool: 'strudel' }]);
  assert.equal(line.playing, false);
  assert.match(line.time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d$/);
  assert.equal(typeof line.mono_ns, 'number');
});

test('counter step before its events: one line after the hold', async () => {
  const r = rig();
  await started(r);
  r.kern({ frame_luecken: 1 });
  await r.step();
  assert.equal(r.gaps().length, 0);
  r.gapEvent(1);
  await r.step();
  const g = r.gaps();
  assert.equal(g.length, 1);
  assert.equal(g[0].counter_delta, 1);
  assert.equal(g[0].gaps, 1);
  assert.equal(g[0].unmatched, 0);
});

test('events before their counter step: one line after the hold', async () => {
  const r = rig();
  await started(r);
  r.gapEvent(1);
  await r.step();
  assert.equal(r.gaps().length, 0);
  r.kern({ frame_luecken: 1 });
  await r.step();
  const g = r.gaps();
  assert.equal(g.length, 1);
  assert.equal(g[0].counter_delta, 1);
  assert.equal(g[0].gaps, 1);
  assert.equal(g[0].unmatched, 0);
});

test('lost event: line written after one hold with unmatched 1', async () => {
  const r = rig();
  await started(r);
  r.kern({ frame_luecken: 1, ereignisse_verloren: 1 });
  await r.step();
  assert.equal(r.gaps().length, 0);
  await r.step();
  const g = r.gaps();
  assert.equal(g.length, 1);
  assert.equal(g[0].unmatched, 1);
  assert.equal(g[0].events_lost, 1);
  assert.equal(g[0].counter_delta, 1);
  await r.step();
  assert.equal(r.gaps().length, 1);
});

test('no increase, no line', async () => {
  const r = rig();
  await started(r);
  for (let i = 0; i < 5; i++) { r.kern(); await r.step(); }
  assert.equal(r.gaps().length, 0);
  assert.equal(r.pictureCalls(), 0);
});

test('several increases within one second give one line with the sum', async () => {
  const r = rig();
  await started(r);
  r.kern({ frame_luecken: 1 }); r.gapEvent(1);
  r.kern({ frame_luecken: 2 }); r.gapEvent(1);
  r.kern({ frame_luecken: 4 }); r.gapEvent(0); r.gapEvent(1);
  await r.step();
  const g = r.gaps();
  assert.equal(g.length, 1);
  assert.equal(g[0].counter_delta, 4);
  assert.equal(g[0].gaps, 3);
  assert.equal(g[0].driver_jumps, 1);
});

test('generation change or counter drop sets a new baseline', async () => {
  const r = rig();
  await started(r, { frame_luecken: 10 });
  r.kern({ generation: 1, frame_luecken: 0 });
  r.gapEvent(1);                      // open event of the baseline tick is dropped with it
  await r.step();
  assert.deepEqual(r.kinds().slice(-1), ['baseline']);
  assert.equal((r.lines.at(-1) as any).generation, 1);
  r.kern({ generation: 1, frame_luecken: 4 });
  await r.step();
  r.kern({ generation: 1, frame_luecken: 1 });   // drop within the same generation
  await r.step();
  assert.deepEqual(r.kinds().slice(-1), ['baseline']);
  assert.equal(r.gaps().length, 1, 'only the increase 0 -> 4 of the new generation is a gap (held, then written)');
  assert.equal(r.gaps()[0].counter_delta, 4);
  assert.equal(r.gaps()[0].unmatched, 4);
  assert.equal(r.kinds().filter((k) => k === 'baseline').length, 3);
});

test('gaps within 5 s after a new generation carry context startup', async () => {
  const r = rig();
  await started(r);
  r.kern({ generation: 1, frame_luecken: 0 });
  await r.step();                                  // baseline of the new generation
  r.kern({ generation: 1, frame_luecken: 1 }); r.gapEvent(1);
  await r.step();
  assert.equal(r.gaps()[0].context, 'startup');
  for (let i = 0; i < 6; i++) { r.kern({ generation: 1, frame_luecken: 1 }); await r.step(); }
  r.kern({ generation: 1, frame_luecken: 2 }); r.gapEvent(1);
  await r.step();
  assert.equal(r.gaps()[1].context, 'normal');
});

test('a leitstand start into a running generation is not a startup', async () => {
  const r = rig();
  await started(r, { generation: 7, frame_luecken: 2 });
  r.kern({ generation: 7, frame_luecken: 3 }); r.gapEvent(1);
  await r.step();
  assert.equal(r.gaps()[0].context, 'normal');
});

test('driver jump only: counted in driver_jumps and not in gaps_playing', async () => {
  const r = rig();
  await started(r);
  r.rec.observe('/zustand/arr', { status: 2 });
  r.kern({ frame_luecken: 1 }); r.gapEvent(0);
  await r.step();
  assert.equal(r.gaps()[0].gaps, 0);
  assert.equal(r.gaps()[0].driver_jumps, 1);
  assert.equal(r.gaps()[0].playing, true);
  for (let i = 0; i < 60; i++) await r.step();
  const tallies = r.lines.filter((l) => l.kind === 'tally') as any[];
  assert.ok(tallies.length >= 1);
  assert.equal(tallies[0].driver_jumps, 1);
  assert.equal(tallies[0].gaps_playing, 0);
  assert.equal(tallies[0].gaps, 0);
  assert.equal(tallies[0].counter, 1);
});

test('PlayingTracker: deck status, arrangement status and receipt window', () => {
  const t = new PlayingTracker();
  assert.equal(t.playing(0), false);
  for (const s of [2, 3, 4, 5]) {
    t.observe('/zustand/deck', { deck: 1, status: s }, 0);
    assert.equal(t.playing(0), true, `status ${s}`);
  }
  t.observe('/zustand/deck', { deck: 1, status: 1 }, 0);
  assert.equal(t.playing(0), false);
  t.observe('/zustand/deck', { deck: 1, status: 2 }, 0);
  t.observe('/zustand/deck', { deck: 2, status: 3 }, 0);
  t.observe('/zustand/deck', { deck: 1, status: 0 }, 0);
  assert.equal(t.playing(0), true, 'deck 2 still plays');
  t.observe('/zustand/deck', { deck: 2, status: 0 }, 0);
  assert.equal(t.playing(0), false);

  t.observe('/zustand/arr', { status: 2 }, 0);
  assert.equal(t.playing(0), true);
  t.observe('/zustand/arr', { status: 0 }, 0);
  assert.equal(t.playing(0), false);

  t.observe('/erz/quittung', { eingefuegt: 0 }, 1000);
  assert.equal(t.playing(1000), false);
  t.observe('/erz/quittung', { eingefuegt: 3 }, 1000);
  assert.equal(t.playing(1000 + RECEIPT_WINDOW_MS), true);
  assert.equal(t.playing(1000 + RECEIPT_WINDOW_MS + 1), false);
  assert.equal(RECEIPT_WINDOW_MS, 2000);
});

test('tally every 60 ticks with run_s, play_s, gaps, gaps_playing, driver_jumps, counter, events_lost; stop writes the last tally then recorder_stop', async () => {
  const r = rig();
  await started(r);                                // tick 1
  r.rec.observe('/zustand/arr', { status: 2 });
  r.kern({ frame_luecken: 2, ereignisse_verloren: 1 }); r.gapEvent(1);   // tick 2: counter 2, one gap, one lost
  await r.step();
  await r.step();                                  // tick 3: hold ends, line written (playing)
  for (let i = 3; i < 60; i++) { r.kern({ frame_luecken: 2, ereignisse_verloren: 1 }); await r.step(); }
  const tallies = () => r.lines.filter((l) => l.kind === 'tally') as any[];
  assert.equal(tallies().length, 1);
  assert.deepEqual(
    { run_s: tallies()[0].run_s, gaps: tallies()[0].gaps, gaps_playing: tallies()[0].gaps_playing, driver_jumps: tallies()[0].driver_jumps,
      counter: tallies()[0].counter, events_lost: tallies()[0].events_lost },
    { run_s: 60, gaps: 1, gaps_playing: 1, driver_jumps: 0, counter: 2, events_lost: 1 });
  assert.ok(tallies()[0].play_s >= 57 && tallies()[0].play_s <= 60, `play_s ${tallies()[0].play_s}`);
  for (let i = 0; i < 59; i++) { r.kern({ frame_luecken: 2, ereignisse_verloren: 1 }); await r.step(); }
  assert.equal(tallies().length, 1);
  await r.step();
  assert.equal(tallies().length, 2);
  assert.equal(tallies()[1].run_s, 120);
  r.rec.stop('test');
  assert.deepEqual(r.kinds().slice(-2), ['tally', 'recorder_stop']);
  assert.equal((r.lines.at(-1) as any).kind, 'recorder_stop');
});

test('storm: picture fetched at most every 5 s', async () => {
  const r = rig();
  await started(r);
  for (let i = 1; i <= 10; i++) { r.kern({ frame_luecken: i }); r.gapEvent(1); await r.step(); }
  assert.equal(r.gaps().length, 10);
  assert.equal(r.pictureCalls(), 2);
  assert.deepEqual(r.gaps().map((g) => g.picture_age_s), [0, 1, 2, 3, 4, 0, 1, 2, 3, 4]);
});

test('no /zustand/kern for 2 s: tick writes nothing but run_s still counts', async () => {
  const r = rig();
  await started(r);
  r.gapEvent(1);
  r.clock.ms += 3000;                              // the last kern message is now 3 s old
  const before = r.lines.length;
  for (let i = 0; i < 59; i++) await r.step();
  assert.equal(r.gaps().length, 0);
  const tallies = r.lines.filter((l) => l.kind === 'tally') as any[];
  assert.equal(r.lines.length, before + 1);
  assert.equal(tallies.length, 1);
  assert.equal(tallies[0].run_s, 60);
});

test('picture() rejects: line still written with empty top_studio_cpu and picture_error', async () => {
  const r = rig({ picture: () => Promise.reject(new Error('proc gone')) });
  await started(r);
  r.kern({ frame_luecken: 1 }); r.gapEvent(1);
  await r.step();
  const g = r.gaps();
  assert.equal(g.length, 1);
  assert.deepEqual(g[0].top_studio_cpu, []);
  assert.match(g[0].picture_error, /proc gone/);
});

test('a tick still awaiting picture(): the next tick adds to the pending line, no second picture call', async () => {
  let release!: (p: LoadPicture) => void;
  const r = rig({ picture: () => new Promise<LoadPicture>((res) => { release = res; }) });
  await started(r);
  r.kern({ frame_luecken: 1 }); r.gapEvent(1);
  r.clock.ms += 1000;
  const p1 = r.rec.tick();
  r.kern({ frame_luecken: 3 }); r.gapEvent(1); r.gapEvent(1);
  r.clock.ms += 1000;
  const p2 = r.rec.tick();
  assert.equal(r.pictureCalls(), 1);
  release(PICTURE);
  await Promise.all([p1, p2]);
  const g = r.gaps();
  assert.equal(g.length, 1);
  assert.equal(g[0].counter_delta, 3);
  assert.equal(g[0].gaps, 3);
  assert.equal(r.pictureCalls(), 1);
});

test('core_gone and core_back are written once per change', async () => {
  const r = rig();
  await started(r);
  r.rec.coreState('gone');
  r.rec.coreState('gone');
  r.rec.coreState('back');
  assert.deepEqual(r.kinds().slice(-2), ['core_gone', 'core_back']);
});

test('a throwing writer never throws out of tick or stop', async () => {
  const lines: RecordLine[] = [];
  const clock = { ms: 0 };
  const rec = new IncidentRecorder({
    nowMs: () => clock.ms, monoNs: () => 0, bootId: 'b', instance: '',
    picture: async () => PICTURE, handTail: async () => [],
    write: (l) => { lines.push(l); throw new Error('disk full'); },
  });
  rec.start();
  rec.observe('/zustand/kern', { generation: 0, quantum: 256, sample: 1, frame_luecken: 0 });
  clock.ms += 1000; await rec.tick();
  rec.observe('/zustand/kern', { generation: 0, quantum: 256, sample: 2, frame_luecken: 1 });
  rec.observe('/e/luecke', { sample: 2, frames: 256, zyklen: 1 });
  clock.ms += 1000; await rec.tick();
  rec.stop('x');
  assert.ok(lines.length >= 3);
});
