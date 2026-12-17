import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classify, diffPlan, textOf, addCount, stateAt, durationMs, cursorLine, changedLines,
  scrollFor, FADE_MS, CPS,
} from '../public/sende/szenen/code_diff.js';

const A = 'note("<[a3,c4] [f3,a3]>/2")\n  .velocity("<0.5 0.7>")\n  .room(0.4)';
const B = A + '\n  .delay("<0 0.25>").delaytime(0.375)';

test('classify: functions, methods, numbers, mini-notation', () => {
  const s = 'note("a3 ~*2").room(0.4)';
  const k = classify(s);
  assert.equal(k.length, s.length);
  assert.equal(k.slice(0, 4), 'ffff');
  assert.equal(k[5], 's');                 // opening quote
  assert.equal(k.slice(6, 8), 'ww');       // note name a3
  assert.equal(k[9], 'm');                 // ~
  assert.equal(k[10], 'm');                // *
  assert.equal(k[11], 'v');                // 2 inside string
  assert.equal(k.slice(15, 19), 'MMMM');   // .room -> method name
  assert.equal(k.slice(20, 23), 'nnn');    // 0.4
});

test('diff: pure append keeps old text and types the new lines', () => {
  const ops = diffPlan(A, B);
  assert.equal(textOf(ops), B);
  assert.equal(textOf(ops, ['keep', 'del']), A);
  assert.ok(!ops.some((p) => p.op === 'del'));
  assert.equal(ops[0].op, 'keep');
  const adds = ops.filter((p) => p.op === 'add');
  assert.equal(adds.length, 1);
  assert.match(adds[0].text, /delay/);
});

test('diff: kinds string has the same length as the text of every op', () => {
  for (const p of diffPlan(A, B.replace('0.5', '0.9'))) assert.equal(p.kinds.length, p.text.length);
});

test('diff: changed value inside a line is a token replace', () => {
  const ops = diffPlan(A, A.replace('0.4', '0.8'));
  assert.equal(textOf(ops), A.replace('0.4', '0.8'));
  assert.equal(textOf(ops, ['keep', 'del']), A);
  assert.deepEqual(ops.filter((p) => p.op === 'del').map((p) => p.text), ['0', '4']
    .length === 2 ? ['4'] : []);
  assert.deepEqual(ops.filter((p) => p.op === 'add').map((p) => p.text), ['8']);
});

test('diff: removed line fades, rest stays', () => {
  const ops = diffPlan(A, 'note("<[a3,c4] [f3,a3]>/2")\n  .room(0.4)');
  assert.equal(textOf(ops), 'note("<[a3,c4] [f3,a3]>/2")\n  .room(0.4)');
  const dels = ops.filter((p) => p.op === 'del');
  assert.equal(dels.length, 1);
  assert.match(dels[0].text, /velocity/);
});

test('diff: empty old text types everything', () => {
  const ops = diffPlan('', B);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].op, 'add');
  assert.equal(addCount(ops), B.length);
  assert.equal(diffPlan(A, A).every((p) => p.op === 'keep'), true);
  assert.equal(textOf(diffPlan(A, '')), '');
});

test('typing plan: 40 chars/s, order is document order, cursor follows', () => {
  const ops = diffPlan(A, B);
  const n = addCount(ops);
  const s0 = stateAt(ops, 0);
  assert.equal(s0.parts[0].shown, ops[0].text.length);
  assert.equal(s0.parts[1].shown, 0);
  const s1 = stateAt(ops, 500);             // 0.5 s -> 20 chars
  assert.equal(s1.parts[1].shown, Math.min(n, CPS / 2));
  assert.equal(s1.cursor.op, 1);
  assert.equal(s1.done, false);
  const end = stateAt(ops, durationMs(ops) + 1);
  assert.equal(end.parts[1].shown, n);
  assert.equal(end.done, true);
});

test('typing plan: deleted text fades over 400 ms, typing waits for it', () => {
  const ops = diffPlan(A, A.replace('0.4', '0.8'));
  const s = stateAt(ops, 0);
  assert.equal(s.parts.find((_, i) => ops[i].op === 'del').alpha, 1);
  const half = stateAt(ops, FADE_MS / 2);
  assert.ok(Math.abs(half.parts.find((_, i) => ops[i].op === 'del').alpha - 0.5) < 1e-9);
  const gone = stateAt(ops, FADE_MS);
  assert.equal(gone.parts.find((_, i) => ops[i].op === 'del').alpha, 0);
  assert.equal(stateAt(ops, 100).parts.find((_, i) => ops[i].op === 'add').shown, 0);
});

test('cursor line and changed lines for long code', () => {
  const ops = diffPlan(A, B);
  assert.deepEqual(changedLines(ops), { first: 3, last: 3 });
  const end = stateAt(ops, 99999);
  assert.equal(cursorLine(ops, end.cursor, true), 3);
});

test('scroll keeps the cursor in view with hysteresis', () => {
  assert.equal(scrollFor(2, 10, 12, 0), 0);
  assert.equal(scrollFor(11, 10, 12, 0), 2);
  assert.equal(scrollFor(5, 10, 30, 4), 4);
  assert.equal(scrollFor(1, 10, 30, 4), 0);
  assert.equal(scrollFor(29, 10, 30, 0), 20);
});
