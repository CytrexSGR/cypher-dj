// Tests of `cypher-dj incidents` (incidents_cli.ts): rows, hidden classes, summary line, filters, rotated files.
// The CLI runs as a child process on a fixture written into a temp folder.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { defaultIncidentFile } from '../src/incidents_cli.ts';

const CLI = path.join(import.meta.dirname, '..', 'src', 'incidents_cli.ts');
let tmp: string;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'incidents-cli-')); });
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

let seq = 0;
const newDir = (): string => { const d = path.join(tmp, `d${seq++}`); fs.mkdirSync(d); return d; };

function run(args: string[], env: NodeJS.ProcessEnv = {}): { out: string[]; err: string; rc: number | null } {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { out: r.stdout.split('\n').filter((l) => l !== ''), err: r.stderr, rc: r.status };
}

const NS = 1e9;
type Rec = Record<string, unknown>;
const T = (day: string, hhmmss: string): string => `${day}T${hhmmss}.000+01:00`;
const head = (boot: string, day: string, hhmmss: string, monoS: number): Rec =>
  ({ time: T(day, hhmmss), mono_ns: monoS * NS, boot_id: boot, instance: '' });
const gap = (boot: string, day: string, hhmmss: string, monoS: number, o: Rec): Rec => ({
  kind: 'gap', ...head(boot, day, hhmmss, monoS), generation: 1, sample: 1000, cycle: 3, counter_delta: 1, gaps: 1, driver_jumps: 0,
  unmatched: 0, events_lost: 0, gaps_total: 1, skipped_periods: 0, cb_max_us: 700, cb_p99_us: 300, wake_max_us: 400,
  load_avg: [1.5, 1.2, 1.0], top_studio_cpu: [{ pid: 7, comm: 'firefox', cpu_pct: 41.6 }, { pid: 8, comm: 'node', cpu_pct: 12 }],
  picture_age_s: 0, hand_log_tail: [], playing: false, context: 'normal', ...o,
});
const mark = (kind: string, boot: string, day: string, hhmmss: string, monoS: number): Rec =>
  ({ kind, ...head(boot, day, hhmmss, monoS), generation: 1 });
const tally = (boot: string, day: string, hhmmss: string, monoS: number, o: Rec): Rec =>
  ({ kind: 'tally', ...head(boot, day, hhmmss, monoS), run_s: 0, play_s: 0, gaps: 0, gaps_playing: 0, driver_jumps: 0, counter: 0, events_lost: 0, ...o });

const D1 = '2026-01-10';
const D2 = '2026-01-11';
// Boot A: start, baseline, a startup gap, a normal gap with a driver jump, a driver-jump-only gap, a gap with a lost event,
// a tally, a gap 3 s before the stop, a final tally, the stop. Boot B: a normal gap, a tally, a gap, then boot C starts
// without a stop of B. Boot C: only a tally.
const FIXTURE: Rec[] = [
  mark('recorder_start', 'A', D1, '10:00:00', 100),
  { kind: 'baseline', ...head('A', D1, '10:00:01', 101), generation: 1, gaps_total: 0 },
  gap('A', D1, '10:00:03', 103, { context: 'startup' }),
  gap('A', D1, '10:10:00', 700, { counter_delta: 2, gaps: 1, driver_jumps: 1, playing: true, cb_max_us: 2500, wake_max_us: 1800 }),
  gap('A', D1, '10:20:00', 1300, { counter_delta: 1, gaps: 0, driver_jumps: 1, top_studio_cpu: [] }),
  gap('A', D1, '10:30:00', 1900, { counter_delta: 1, gaps: 0, driver_jumps: 0, unmatched: 1, events_lost: 1 }),
  tally('A', D1, '10:40:00', 2500, { run_s: 2400, play_s: 900, gaps: 2, gaps_playing: 1, driver_jumps: 1, counter: 5, events_lost: 1 }),
  gap('A', D1, '11:29:57', 5997, { playing: true }),
  tally('A', D1, '11:30:00', 6000, { run_s: 5400, play_s: 1800, gaps: 3, gaps_playing: 2, driver_jumps: 1, counter: 6, events_lost: 1 }),
  mark('recorder_stop', 'A', D1, '11:30:00', 6000),
  mark('recorder_start', 'B', D2, '09:00:00', 50),
  { kind: 'baseline', ...head('B', D2, '09:00:01', 51), generation: 1, gaps_total: 0 },
  gap('B', D2, '09:30:00', 1850, { playing: true }),
  tally('B', D2, '10:00:00', 3650, { run_s: 3600, play_s: 1800, gaps: 1, gaps_playing: 1, counter: 1 }),
  gap('B', D2, '10:00:20', 3670, {}),
  mark('recorder_start', 'C', D2, '12:00:00', 40),
  tally('C', D2, '12:01:00', 100, { run_s: 60 }),
];
const lines = (rows: Rec[]): string => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
const write = (rows: Rec[]): string => { const f = path.join(newDir(), 'incidents.jsonl'); fs.writeFileSync(f, lines(rows)); return f; };

const SUMMARY_ALL = 'play_h=1.00 gaps_playing=3 per_play_h=3.00 driver_jumps=1 check: counter=8 events=7 lost=1';
const rowsOf = (out: string[]): string[][] => out.filter((l) => /^\d{4}-\d\d-\d\dT/.test(l)).map((l) => l.trim().split(/\s+/));

test('default output: one row per shown gap, hidden classes counted in a footer, summary last', () => {
  const r = run(['--file', write(FIXTURE)]);
  assert.equal(r.rc, 0, r.err);
  const rows = rowsOf(r.out);
  assert.equal(rows.length, 3);
  // time gaps driver_jumps cb_max_us wake_max_us load1 top playing
  assert.deepEqual(rows[0], [T(D1, '10:10:00'), '1', '1', '2500', '1800', '1.50', 'firefox:42,node:12', 'yes']);
  assert.deepEqual(rows[1], [T(D1, '10:30:00'), '0', '0', '700', '400', '1.50', 'firefox:42,node:12', 'no']);   // lost event: still shown
  assert.deepEqual(rows[2], [T(D2, '09:30:00'), '1', '0', '700', '400', '1.50', 'firefox:42,node:12', 'yes']);
  assert.ok(r.out.includes('hidden: startup=1 shutdown=1 boot_end=1 driver_jump=1'), r.out.join('\n'));
  assert.equal(r.out[r.out.length - 1], SUMMARY_ALL);
});

test('--all shows hidden rows with a label column; the summary stays the same', () => {
  const r = run(['--all', '--file', write(FIXTURE)]);
  const rows = rowsOf(r.out);
  assert.equal(rows.length, 7);
  assert.deepEqual(rows.map((x) => x[x.length - 1]), ['startup', 'gap', 'driver_jump', 'gap', 'shutdown', 'gap', 'boot_end']);
  assert.equal(rows[2][6], '-');   // an empty busiest list prints a dash
  assert.ok(!r.out.some((l) => l.startsWith('hidden:')));
  assert.equal(r.out[r.out.length - 1], SUMMARY_ALL);
});

test('a gap within 5 s before core_gone is a shutdown row; 6 s before is not', () => {
  const f = write([
    mark('recorder_start', 'A', D1, '10:00:00', 100),
    gap('A', D1, '10:10:00', 700, {}),
    mark('core_gone', 'A', D1, '10:10:05', 705),
    gap('A', D1, '10:20:00', 1300, {}),
    mark('core_gone', 'A', D1, '10:20:06', 1306),
  ]);
  const r = run(['--all', '--file', f]);
  assert.deepEqual(rowsOf(r.out).map((x) => x[x.length - 1]), ['shutdown', 'gap']);
});

test('--since filters rows and tallies by time; a run keeps its base from before the window', () => {
  const r = run(['--since', D2, '--file', write(FIXTURE)]);
  assert.equal(rowsOf(r.out).length, 1);   // the 09:30 gap; the 10:00:20 one is a boot_end row, hidden
  assert.ok(r.out.includes('hidden: startup=0 shutdown=0 boot_end=1 driver_jump=0'), r.out.join('\n'));
  assert.equal(r.out[r.out.length - 1], 'play_h=0.50 gaps_playing=1 per_play_h=2.00 driver_jumps=0 check: counter=2 events=2 lost=0');
  // base of a run that started before the window: only the part after the base counts
  const f = write([
    mark('recorder_start', 'A', D1, '23:00:00', 100),
    tally('A', D1, '23:59:00', 3700, { run_s: 3600, play_s: 1800, gaps: 2, gaps_playing: 2, driver_jumps: 0, counter: 2 }),
    tally('A', D2, '00:59:00', 7300, { run_s: 7200, play_s: 5400, gaps: 3, gaps_playing: 3, driver_jumps: 1, counter: 4 }),
  ]);
  const r2 = run(['--since', D2, '--file', f]);
  assert.equal(r2.out[r2.out.length - 1], 'play_h=1.00 gaps_playing=1 per_play_h=1.00 driver_jumps=1 check: counter=0 events=0 lost=0');
});

test('--since today keeps nothing of an old fixture; per_play_h is a dash when nothing played', () => {
  const r = run(['--since', 'today', '--file', write(FIXTURE)]);
  assert.equal(rowsOf(r.out).length, 0);
  assert.equal(r.out[r.out.length - 1], 'play_h=0.00 gaps_playing=0 per_play_h=- driver_jumps=0 check: counter=0 events=0 lost=0');
});

test('--json prints one object per shown row plus one summary object', () => {
  const r = run(['--json', '--file', write(FIXTURE)]);
  const objs = r.out.map((l) => JSON.parse(l) as Rec);
  assert.equal(objs.length, 4);
  assert.ok(objs.slice(0, 3).every((o) => o.kind === 'gap' && o.label === 'gap'));
  const s = objs[3];
  assert.equal(s.kind, 'summary');
  assert.deepEqual({ play_h: s.play_h, gaps_playing: s.gaps_playing, per_play_h: s.per_play_h, driver_jumps: s.driver_jumps,
    counter: s.counter, events: s.events, lost: s.lost }, { play_h: 1, gaps_playing: 3, per_play_h: 3, driver_jumps: 1, counter: 8, events: 7, lost: 1 });
  assert.deepEqual(s.hidden, { startup: 1, shutdown: 1, boot_end: 1, driver_jump: 1 });
  const all = run(['--json', '--all', '--file', write(FIXTURE)]).out.map((l) => JSON.parse(l) as Rec);
  assert.equal(all.length, 8);
  assert.deepEqual(all.slice(0, 7).map((o) => o.label), ['startup', 'gap', 'driver_jump', 'gap', 'shutdown', 'gap', 'boot_end']);
});

test('reads .3 .. .1 and then the base file; a torn line is skipped', () => {
  const dir = newDir();
  const f = path.join(dir, 'incidents.jsonl');
  const parts = [FIXTURE.slice(0, 4), FIXTURE.slice(4, 8), FIXTURE.slice(8, 12), FIXTURE.slice(12)];   // .3 .2 .1 base
  fs.writeFileSync(`${f}.3`, lines(parts[0]));
  fs.writeFileSync(`${f}.2`, lines(parts[1]) + '{"kind":"gap","time":"2026-12');   // torn at the end of a rotated file
  fs.writeFileSync(`${f}.1`, lines(parts[2]));
  fs.writeFileSync(f, 'not json at all\n' + lines(parts[3]));
  const r = run(['--file', f]);
  assert.equal(r.rc, 0, r.err);
  assert.equal(rowsOf(r.out).length, 3);
  assert.equal(r.out[r.out.length - 1], SUMMARY_ALL);
});

test('a missing file prints one line and exits 0; --instance names the /dev/shm place', () => {
  const f = path.join(newDir(), 'nope.jsonl');
  const r = run(['--file', f]);
  assert.equal(r.rc, 0);
  assert.deepEqual(r.out, [`no incident file at ${f}`]);
  assert.equal(defaultIncidentFile('h'), '/dev/shm/cypherdj-h/incidents.jsonl');
  assert.equal(defaultIncidentFile(''), path.join(os.homedir(), '.local', 'state', 'cypherdj', 'incidents.jsonl'));
  if (!fs.existsSync('/dev/shm/cypherdj-h/incidents.jsonl')) {
    assert.deepEqual(run(['--instance', 'h']).out, ['no incident file at /dev/shm/cypherdj-h/incidents.jsonl']);
  }
});

test('unknown option, bad instance and bad --since exit 2 with one usage line on stderr', () => {
  for (const args of [['--frob'], ['--instance', 'z'], ['--since', 'yesterday']]) {
    const r = run(args);
    assert.equal(r.rc, 2, args.join(' '));
    assert.equal(r.out.length, 0);
    assert.match(r.err, /^incidents: /);
  }
});
