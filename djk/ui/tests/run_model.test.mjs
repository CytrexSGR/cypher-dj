// The line of the run and the shape of a part (areas/live/run_model.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPart, formatLine, movesOf, parseLine } from '../areas/live/run_model.ts';

const pairs = (r) => r.entries.map((e) => [e.part, e.times]);

test('the two ways he says it: count before the part, and part before the count', () => {
  assert.deepEqual(pairs(parseLine('2x1 1x2 1x3 1x1')), [['1', 2], ['2', 1], ['3', 1], ['1', 1]]);
  assert.deepEqual(pairs(parseLine('2x1 1x2 1x3 1x1 and so on'.replace(' and so on', ''))), [['1', 2], ['2', 1], ['3', 1], ['1', 1]]);
  assert.deepEqual(pairs(parseLine('A 2x, break 1x, B 3x')), [['A', 2], ['break', 1], ['B', 3]]);
  assert.deepEqual(pairs(parseLine('2x A, B x4, C')), [['A', 2], ['B', 4], ['C', 1]]);
  assert.deepEqual(pairs(parseLine('A B C')), [['A', 1], ['B', 1], ['C', 1]]);
});

test('bars of one time and the end word', () => {
  assert.deepEqual(parseLine('A:16 2x break:4 stop'), { entries: [{ part: 'A', times: 2, bars: 16 }, { part: 'break', times: 1, bars: 4 }], end: 'stop' });
  assert.equal(parseLine('A loop').end, 'first');
  assert.equal(parseLine('A').end, undefined);
  assert.deepEqual(parseLine(''), { entries: [] });
});

test('a line that does not say one thing is refused', () => {
  for (const bad of ['A 0x', 'A 33x', '2x', 'A 2x 3x', '17', 'A:65', 'stop A', 'A?', '2xA 3x, 4x', 'x3']) {
    assert.ok('error' in parseLine(bad), bad);
  }
});

test('the line written back reads the same', () => {
  for (const line of ['2x1 1x2 1x3 1x1', 'A 2x, break 1x, B:16 3x, loop', '']) {
    const r = parseLine(line), plan = { entries: r.entries, end: r.end ?? 'hold' };
    assert.deepEqual(parseLine(formatLine(plan)).entries, r.entries, formatLine(plan));
    assert.equal(parseLine(formatLine(plan)).end ?? 'hold', plan.end);
  }
  assert.equal(formatLine({ entries: parseLine('2x1 1x2').entries, end: 'hold' }), '2x1 1x2');
});

test('a part becomes moves on its first bar; knob moves keep their bar', () => {
  const part = { machines: { 1: 2, 3: 0 }, streams: { 2: 'silence' }, moves: [{ ziel: 'master/filter', nach: 0.2, ab: 5, takte: 4 }] };
  assert.ok('part' in checkPart('break', part));
  assert.deepEqual(movesOf(part), [
    { ziel: 'maschine/1/muster', ab_takt: 1, nach: 2 }, { ziel: 'maschine/3/muster', ab_takt: 1, nach: 0 },
    { ziel: 'strom:2', ab_takt: 1, muster: 'silence' }, { ziel: 'master/filter', nach: 0.2, takte: 4, ab_takt: 5 },
  ]);
});

test('a part that names no place, stream or knob as such is refused', () => {
  for (const [name, part] of [['stop', {}], ['x2', {}], ['A', { machines: { 99: 1 } }], ['A', { machines: { 1: 17 } }], ['A', { streams: { 4: 'x' } }],
    ['A', { bars: 0 }], ['A', { moves: [{ ziel: 'strom:1', nach: 1 }] }], ['A', { moves: [{ ziel: 'maschine/1/muster', nach: 1 }] }], ['A', { kette: [1] }]]) {
    assert.ok('error' in checkPart(name, part), `${name} ${JSON.stringify(part)}`);
  }
});
