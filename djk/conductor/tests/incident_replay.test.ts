// Tests of the replay of the playing rule over a set journal (incident_replay.ts). The journal is a fixture written by the
// test, with lines shaped like the real ones; the time base is mono_ns, never the sample counter.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { replayFile } from '../src/incident_replay.ts';

const CLI = path.join(import.meta.dirname, '..', 'src', 'incident_replay.ts');
const BASE_NS = 4_078_000_000_000;   // an arbitrary monotonic origin
let tmp: string;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'incident-replay-')); });
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

let seq = 0;
function journal(lines: string[]): string {
  const f = path.join(tmp, `journal${seq++}.jsonl`);
  fs.writeFileSync(f, lines.map((l) => `${l}\n`).join(''));
  return f;
}

// one journal line; `sample` is deliberately nonsense, so a replay that used it as the clock would fail
function line(typ: string, atS: number, daten: Record<string, unknown>, baseNs = BASE_NS): string {
  return JSON.stringify({ sample: 999_999_999 - Math.round(atS * 1000), beat: 1.5, takt: 1, mono_ns: baseNs + Math.round(atS * 1e9), von: 'kern', typ, daten });
}
const arr = (atS: number, status: number, baseNs = BASE_NS): string =>
  line('/zustand/arr', atS, { nr: -1, status, loop_an: 0, projekt_beat: 0, ursprung_sample: -1, start_beat: 0, metronom_an: 0, limiter_db: 0 }, baseNs);
const receipt = (atS: number, eingefuegt: number): string =>
  line('/erz/quittung', atS, { strom: 1, sendung: 111, verworfen: 17, verworfen_anderes_muster: 0, eingefuegt, zu_spaet: 0, ungehoert: 0 });
const gapAt = (atS: number, zyklen: number, baseNs = BASE_NS): string => line('/e/luecke', atS, { sample: 2505460480, frames: 256, zyklen }, baseNs);

test('receipt burst gives one play interval that ends RECEIPT_WINDOW_MS after the last receipt', async () => {
  const r = await replayFile(journal([arr(0, 0), receipt(3, 21), receipt(3.2, 5), receipt(4, 7), receipt(5, 2), arr(20, 0)]));
  assert.deepEqual(r.intervals, [{ start_s: 3, end_s: 7, length_s: 4, source: 'quittung' }]);   // last receipt 5 s + 2 s window
  assert.equal(r.play_s, 4);
});

test('receipts without inserted events do not play', async () => {
  const r = await replayFile(journal([arr(0, 0), receipt(2, 0), receipt(3, 0), arr(10, 0)]));
  assert.deepEqual(r.intervals, []);
  assert.equal(r.play_s, 0);
});

test('arr status 2 then 0 gives one interval', async () => {
  const r = await replayFile(journal([arr(0, 0), arr(2, 2), arr(6, 0), arr(30, 0)]));
  assert.deepEqual(r.intervals, [{ start_s: 2, end_s: 6, length_s: 4, source: 'arr' }]);
  assert.equal(r.play_s, 4);
});

test('two bursts 10 s apart give two intervals', async () => {
  const r = await replayFile(journal([receipt(0, 4), receipt(10, 4)]));
  assert.deepEqual(r.intervals, [
    { start_s: 0, end_s: 2, length_s: 2, source: 'quittung' },
    { start_s: 10, end_s: 12, length_s: 2, source: 'quittung' },   // the last interval is closed after the journal ends
  ]);
  assert.equal(r.play_s, 4);
});

test('e/luecke lines are split into gaps and driver jumps, and into playing and not playing', async () => {
  const r = await replayFile(journal([arr(0, 2), gapAt(1, 1), gapAt(2, 0), arr(3, 0), gapAt(10, 4), gapAt(11, 0), gapAt(12, 2)]));
  assert.equal(r.gaps, 3);
  assert.equal(r.gaps_playing, 1);
  assert.equal(r.driver_jumps, 2);
  assert.equal(r.play_s, 3);
  assert.equal(r.lines, 7);
});

test('a torn line and a line of another typ are skipped; time base is mono_ns', async () => {
  const f = journal([
    '{"sample":1,"beat":2,"takt":1,"mono_ns":40780',                       // torn
    'not json at all',
    line('/zustand/kern', 0, { frame_luecken: 3 }),                        // another typ
    '{"typ":"/zustand/arr","daten":{"status":2}}',                         // right typ, no mono_ns: unusable
    arr(5, 2), arr(8, 0), arr(9, 0),
  ]);
  const r = await replayFile(f);
  assert.deepEqual(r.intervals, [{ start_s: 0, end_s: 3, length_s: 3, source: 'arr' }]);   // relative to the first usable line
  assert.equal(r.lines, 3);
  assert.equal(r.first_mono_ns, BASE_NS + 5e9);
});

test('a clock that restarts in the middle (new boot) closes the interval and carries on', async () => {
  const f = journal([arr(0, 2, BASE_NS), arr(4, 0, BASE_NS), arr(0, 2, 1_000_000_000), arr(3, 0, 1_000_000_000), arr(9, 0, 1_000_000_000)]);
  const r = await replayFile(f);
  assert.equal(r.intervals.length, 2);
  assert.equal(r.intervals[0].start_s, 0);
  assert.equal(r.intervals[0].end_s, 4);
  assert.equal(r.intervals[1].length_s, 3);
  assert.ok(r.intervals[1].start_s >= r.intervals[0].end_s);
  assert.equal(r.play_s, 7);
});

test('an empty journal gives an empty result', async () => {
  const r = await replayFile(journal([]));
  assert.deepEqual(r.intervals, []);
  assert.equal(r.lines, 0);
  assert.equal(r.first_mono_ns, null);
});

test('text output: one row per interval, then the summary line', () => {
  // receipt window 3..5 and arrangement 6..9 are two intervals; of the three gaps one falls in a play interval
  const f = journal([arr(0, 0), receipt(3, 9), gapAt(3.5, 2), gapAt(4, 0), arr(6, 2), arr(9, 0), gapAt(15, 1), arr(30, 0)]);
  const r = spawnSync(process.execPath, [CLI, f], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.split('\n').filter((l) => l !== ''), [
    '3 5 2 quittung',
    '6 9 3 arr',
    'play_s=5 gaps=2 gaps_playing=1 driver_jumps=1 lines=8',
  ]);
});

test('--json prints the same as objects', () => {
  const f = journal([arr(0, 2), gapAt(1, 3), arr(2, 0), gapAt(20, 0)]);
  const r = spawnSync(process.execPath, [CLI, '--json', f], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const objs = r.stdout.split('\n').filter((l) => l !== '').map((l) => JSON.parse(l));
  assert.deepEqual(objs[0], { kind: 'interval', start_s: 0, end_s: 2, length_s: 2, source: 'arr' });
  assert.deepEqual(objs[1], { kind: 'summary', play_s: 2, gaps: 1, gaps_playing: 1, driver_jumps: 1, lines: 4, first_mono_ns: BASE_NS });
  assert.equal(objs.length, 2);
});

test('usage and a missing journal are errors', () => {
  const none = spawnSync(process.execPath, [CLI], { encoding: 'utf8' });
  assert.equal(none.status, 2);
  const missing = spawnSync(process.execPath, [CLI, path.join(tmp, 'nope.jsonl')], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no journal at /);
});
