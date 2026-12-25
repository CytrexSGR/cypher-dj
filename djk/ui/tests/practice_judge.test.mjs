// Practice room, the measuring (areas/practice/judge.ts): made-up rides of the low end around the one, and the levels that move by themselves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { judge, expectedLow, nextLevel } from '../areas/practice/judge.ts';

const ONE = 128, BPM = 147;
const round = (kind, extra = {}) => ({ kind, one: ONE, old: 'a', tol: 0.25, latency: 0, bpm: BPM, ...extra });
const at = (beat, who, open) => ({ beat, who, open });
const one = (changes, extra) => judge(round('one', extra), expectedLow('one', 'a'), changes);
const swap = (changes, extra) => judge(round('swap', extra), expectedLow('swap', extra?.old ?? 'a'), changes);

test('the state a round starts from', () => {
  assert.deepEqual(expectedLow('one', 'a'), { a: false, b: false });
  assert.deepEqual(expectedLow('swap', 'a'), { a: true, b: false });
  assert.deepEqual(expectedLow('swap', 'b'), { a: false, b: true });
});

test('bass on the one: inside the window of the level it sits, outside it says how far and which way', () => {
  assert.deepEqual(one([at(ONE + 0.2, 'a', true)]), { clean: true, sentence: 'Sits.' });
  assert.equal(one([at(ONE + 0.2, 'a', true)], { tol: 0.125 }).clean, false);
  assert.equal(one([at(ONE - 0.5, 'a', true)]).sentence, 'Half a beat early.');
  assert.equal(one([at(ONE + 1, 'a', true)]).sentence, 'A beat late.');
  assert.equal(one([at(ONE - 0.3, 'a', true)]).sentence, 'A touch early (122 ms).');
});

test('the latency of the way to the ear is taken off', () => {
  assert.equal(one([at(ONE + 0.3, 'a', true)], { latency: 0.3 }).clean, true);
  assert.equal(one([at(ONE, 'a', true)], { latency: 0.3 }).sentence, 'A touch early (122 ms).');
});

test('a key more than two beats off the one is no try', () => {
  const early = one([at(ONE - 3, 'a', true)]);
  assert.equal(early.clean, null);
  assert.equal(early.sentence, 'Too early. Take the bass out again and wait for your one.');
  assert.deepEqual(one([at(ONE + 3, 'a', true)]), { clean: null, sentence: '' });
});

test('an untouched window says nothing and counts nothing; the last opening counts', () => {
  assert.deepEqual(one([]), { clean: null, sentence: '' });
  assert.deepEqual(one([at(ONE - 0.1, 'a', true), at(ONE - 0.05, 'a', false)]), { clean: null, sentence: '' });
  assert.equal(one([at(ONE - 1.5, 'a', true), at(ONE - 1.2, 'a', false), at(ONE, 'a', true)]).clean, true);
});

test('bass swap: clean, two basses, no bass, and each missing hand', () => {
  assert.deepEqual(swap([at(ONE, 'a', false), at(ONE + 0.05, 'b', true)]), { clean: true, sentence: 'Sits.' });
  assert.equal(swap([at(ONE + 0.5, 'a', false), at(ONE - 0.5, 'b', true)]).sentence, 'Two basses for a beat.');
  assert.equal(swap([at(ONE - 0.5, 'a', false), at(ONE + 0.5, 'b', true)]).sentence, 'A beat without any bass.');
  assert.equal(swap([at(ONE + 1, 'a', false), at(ONE + 1, 'b', true)]).sentence, 'A beat late.');
  assert.equal(swap([at(ONE, 'b', true)]).sentence, 'Two basses: the old one stayed in.');
  assert.equal(swap([at(ONE, 'a', false)]).sentence, 'No bass: the new one never came.');
  assert.deepEqual(swap([]), { clean: null, sentence: '' });
});

test('bass swap: one hand early is measured as the hole it left, both early is no try; the way back counts too', () => {
  assert.equal(swap([at(ONE - 4, 'a', false), at(ONE, 'b', true)]).sentence, '4 beats without any bass.');
  const both = swap([at(ONE - 4, 'a', false), at(ONE - 4, 'b', true)]);
  assert.deepEqual(both, { clean: null, sentence: 'Too early. Swap back and wait for your one.' });
  assert.equal(swap([at(ONE, 'b', false), at(ONE, 'a', true)], { old: 'b' }).clean, true);
});

test('three clean tries take a help away, three misses give it back, no try changes nothing', () => {
  let s = { level: 1, ok: 0, bad: 0 };
  for (const c of [true, true, null, true]) s = nextLevel(s, c);
  assert.deepEqual(s, { level: 2, ok: 0, bad: 0 });
  for (const c of [false, false, null, false]) s = nextLevel(s, c);
  assert.deepEqual(s, { level: 1, ok: 0, bad: 0 });
  s = nextLevel(nextLevel(nextLevel(s, false), false), false);
  assert.equal(s.level, 1);
  s = { level: 3, ok: 2, bad: 0 };
  assert.equal(nextLevel(s, true).level, 3);
  assert.equal(nextLevel({ level: 1, ok: 2, bad: 0 }, false).ok, 0, 'a miss breaks the row');
});
