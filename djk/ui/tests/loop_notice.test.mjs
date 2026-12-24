// The message of a finished recording (public/loop_notice.js): recordings under a helper name (resample to a pad, the channel record keys)
// say nothing of their own; the channel record names its take by its title (record_control.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loopNotice } from '../public/loop_notice.js';

test('helper names give no message, success or failure of the event aside', () => {
  for (const name of ['rk-0a1b2c3d', 'ke-044837-4', 'km-000001-12']) assert.equal(loopNotice({ name, status: 0, beats: 4 }, 4), null, name);
});

test('a loop the person named still reports, and a failure is always told', () => {
  assert.deepEqual(loopNotice({ name: 'c-120000-4b', status: 0, beats: 4 }, 4), { text: 'Loop “c-120000-4b” recorded (1 bar)', error: false });
  assert.deepEqual(loopNotice({ name: 'c-120000-4b', status: 1, beats: 4 }, 4), { text: 'Recording “c-120000-4b” failed', error: true });
  assert.equal(loopNotice({ name: 'rk-0a1b2c3d', status: 1, beats: 4 }, 4), null, 'the resample key reports its own failure');
});
