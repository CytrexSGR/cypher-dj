// The words of the run in the head (public/run.js) and the line its chips write, read back by the server's reading.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineOf, runStatus, runTrouble } from '../public/run.js';
import { parseLine } from '../areas/live/run_model.ts';

test('what plays, how many bars are left, what comes next', () => {
  assert.equal(runStatus({ running: null }), '');
  assert.equal(runStatus({ running: { state: 'playing', part: 'A', time: 2, times: 3, bars_left: 5, next: { index: 1, part: 'break' } } }), 'A 2/3 · 5 bars · next break');
  assert.equal(runStatus({ running: { state: 'playing', part: 'B', time: 1, times: 1, bars_left: 1, next: { end: 'stop' } } }), 'B 1/1 · 1 bar · then stop');
  assert.equal(runStatus({ running: { state: 'waiting', part: 'A', bars_left: 3 } }), 'A starts in 3 bars');
});

test('a part that did not start and a run that ended by itself are said', () => {
  const running = { state: 'playing', part: 'A', time: 1, times: 1, bars_left: 2, next: { end: 'hold' }, left_out: ['place 2: no machine', 'stream 3 is held by hand'] };
  assert.equal(runStatus({ running }), 'A 1/1 · 2 bars · then the last part stays · left out');
  assert.equal(runTrouble({ running }), 'run, part A: left out: place 2: no machine; stream 3 is held by hand');
  assert.equal(runTrouble({ running: null, error: 'another project was opened' }), 'the run ended: another project was opened');
  assert.equal(runTrouble({ running: null }), '');
});

test('the line the chips write is the line the server reads', () => {
  const entries = [{ part: 'A', times: 2 }, { part: '1', times: 4 }, { part: 'break', times: 1, bars: 4 }];
  assert.deepEqual(parseLine(lineOf(entries)).entries, entries);
});
