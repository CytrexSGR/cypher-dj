// The sentence under a Strudel editor after a refused pattern (wave 19, S2): plain text work on the pattern and the checker's message.
// "Line n:" stays; an unclosed quotation mark, an unbalanced bracket and a mini-notation parse error each get one sentence; the rest is untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { musterSatz } from '../areas/live/pattern_satz.ts';

const MINI_ENDE = 'Line 1: [mini] parse error at line 1: Expected "!", "(", "*", ",", ".", "..", "/", ":", "<", "?", "[", "]", "{", "|", [@_], a letter, a number, "-", "#", ".", "^", "_", or whitespace but "\\"" found.';
const MINI_KLAMMER = 'Line 1: [mini] parse error at line 1: Expected "!", "(", "*", ",", ".", "..", "/", "<", "?", "[", "{", "|", [@_], a letter, a number, "-", "#", ".", "^", "_", or whitespace but "]" found.';

test('an unterminated quotation mark says that a quotation mark is not closed', () => {
  assert.equal(musterSatz('s("bd*4', 'Line 1: Unterminated string constant'), 'Line 1: a quotation mark is not closed');
  assert.equal(musterSatz("s('bd", 'Line 1: Unterminated string constant'), 'Line 1: a quotation mark is not closed');
  assert.equal(musterSatz('s("bd*4, hh*8))', 'Line 1: Unterminated string constant'), 'Line 1: a quotation mark is not closed');
});

test('brackets that do not balance say which bracket is not closed', () => {
  assert.equal(musterSatz('s("bd*4, hh*8"', 'Line 1: Unexpected token'), 'Line 1: the bracket "(" at column 2 is not closed');
  assert.equal(musterSatz('notanote(((', 'Line 1: Unexpected token'), 'Line 1: the bracket "(" at column 11 is not closed');
  assert.equal(musterSatz('note("c3 e3").foo(', 'Line 1: Unexpected token'), 'Line 1: the bracket "(" at column 18 is not closed');
  assert.equal(musterSatz('stack(\n  s("bd"),\n  s("hh")', 'Line 3: Unexpected token'), 'Line 3: the bracket "(" at line 1, column 6 is not closed');
  assert.equal(musterSatz('s("bd")]', 'Line 1: Unexpected token'), 'Line 1: the bracket "]" at column 8 closes nothing');
  assert.equal(musterSatz('s("bd"]', 'Line 1: Unexpected token'), 'Line 1: the bracket "]" at column 7 does not match the "(" at column 2');
});

test('brackets inside quotation marks and comments do not count', () => {
  assert.equal(musterSatz('s("bd [hh").foo(', 'Line 1: Unexpected token'), 'Line 1: the bracket "(" at column 16 is not closed');
  assert.equal(musterSatz('s("bd") // (\n.foo(', 'Line 2: Unexpected token'), 'Line 2: the bracket "(" at column 5 is not closed');
});

test('a mini-notation parse error is one sentence with what was found and where, without the list of expected tokens', () => {
  assert.equal(musterSatz('note("c3 [e3 g3")', MINI_ENDE), 'Line 1: mini-notation error: found the end of the string at column 16');
  assert.equal(musterSatz('s("bd hh] x")', MINI_KLAMMER), 'Line 1: mini-notation error: found "]" at column 9');
  const satz = musterSatz('s("bd*")', 'Line 1: [mini] parse error at line 1: Expected "<", "[", "{", a letter, a number, "-", "#", ".", "^", "_", or whitespace but "\\"" found.');
  assert.equal(satz, 'Line 1: mini-notation error: found the end of the string at column 7');
  assert.ok(!/Expected/.test(satz));
});

test('a mini-notation error without a locatable column still gives one sentence', () => {
  assert.equal(musterSatz('x', 'Line 1: [mini] parse error at line 1: Expected "a" but "%" found.'), 'Line 1: mini-notation error: found "%"');
});

test('everything else keeps today\'s text', () => {
  for (const [t, m] of [
    ['', 'Line 1: empty pattern'],
    ['s("bd")', 'Line 1: not a Strudel pattern (queryArc is missing)'],
    ['s("bd")', 'Line 1: time limit of 5 s exceeded'],
    ['foo(1)', 'Line 1: foo is not defined'],
    ['s("bd")', 'Line 1: check failed (Error: x)'],
    ['s("bd*4, hh*8"', 'Line 1: something else entirely'],
    ['s("bd")', 'Line 1: Unexpected token'],   // balanced: nothing to say about brackets
    ['s("bd")', 'AUTO is off'],
  ]) assert.equal(musterSatz(t, m), m);
});
