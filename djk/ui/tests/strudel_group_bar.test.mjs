// Plan strudel-common-bar task 3: the pure rules of POST /strudel/gruppe (beat now, bound, landing beat, outcome per stream).
import test from 'node:test';
import assert from 'node:assert/strict';
import { beatJetzt, grenzeBeats, landeBeat, auswerten, PROZESSE, WATCH_MS, SCHREIB_MS, PRO_STROM_MS, RAND_MS } from '../areas/live/strudel_group_bar.ts';

test('beatJetzt extrapolates the last /uhr with the monotonic clock; null without a clock', () => {
  const uhr = { sample: 0, mono_ns: 1_000_000_000, beat: 10, bpm: 120, bpm_pro_s: 2 };
  assert.equal(beatJetzt(uhr, 1_500_000_000), 11);
  assert.equal(beatJetzt(uhr, 1_000_000_000), 10);
  assert.equal(beatJetzt(null, 1_500_000_000), null);
});

test('grenzeBeats: constants and the processes of the streams', () => {
  assert.deepEqual(PROZESSE, [[1], [2], [3], [5, 6, 7, 9, 10]]);
  assert.deepEqual([WATCH_MS, SCHREIB_MS, PRO_STROM_MS, RAND_MS], [100, 50, 30, 150]);
});

test('grenzeBeats: three streams of 20 ms in three processes vs. in the BK process (the BK sum is larger)', () => {
  const drei = grenzeBeats({ 1: 20, 2: 20, 3: 20 }, 120);
  const bk = grenzeBeats({ 5: 20, 6: 20, 7: 20 }, 120);
  // 0.25 + (100 + 50 + (2*20+30) + 150) ms * 120 / 60000
  assert.ok(Math.abs(drei - (0.25 + (100 + 50 + 70 + 150) * 120 / 60000)) < 1e-9, String(drei));
  assert.ok(Math.abs(bk - (0.25 + (100 + 50 + 210 + 150) * 120 / 60000)) < 1e-9, String(bk));
  assert.ok(bk > drei);
  assert.ok(Math.abs(grenzeBeats({ 1: 20, 5: 100 }, 60) - (0.25 + (100 + 50 + 230 + 150) / 1000)) < 1e-9, 'the slowest process counts');
});

test('landeBeat: the next bar line past beat + bound, 4/4 and 3/4', () => {
  assert.equal(landeBeat(15.2, 1.04, 4), 20);
  assert.equal(landeBeat(14.0, 1.04, 4), 16);
  assert.equal(landeBeat(14.0, 1.04, 3), 18);
  assert.equal(landeBeat(10.1, 1.04, 3), 12);
  assert.equal(landeBeat(14.96, 1.04, 4), 16, 'exactly on a bar line: that line');
});

test('auswerten: landed, missed, foreign group, unchanged status', () => {
  const vorher = { 1: { nr: 3, ab_beat: 8 }, 2: { nr: 1, ab_beat: 0 }, 3: { nr: 2, ab_beat: 4 }, 5: null, 6: { nr: 1, gruppe: 'alt' } };
  const staende = {
    1: { nr: 4, ab_beat: 16, fehler: null, gruppe: 'g1' },
    2: { nr: 1, ab_beat: 0, verpasst: { gruppe: 'g1', ziel_beat: 16, beat: 15.9 } },
    3: { nr: 5, ab_beat: 16, gruppe: 'fremd' },
    5: null,
    6: { nr: 1, gruppe: 'alt' },
  };
  assert.deepEqual(auswerten('g1', vorher, staende), { 1: 'gelandet', 2: 'verpasst', 3: 'offen', 5: 'offen', 6: 'offen' });
  assert.deepEqual(auswerten('g1', {}, { 7: { nr: 1, verpasst: { gruppe: 'fremd', ziel_beat: 1, beat: 0 } } }), { 7: 'offen' });
});
