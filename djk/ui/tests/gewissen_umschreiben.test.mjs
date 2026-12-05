// Wave 31 G3: churn. The third rewrite of one stream by the same writer within 8 bars gets one hint (how many writes in how many bars, and to try the next
// one with `pruefen: true` and write once). Silence and the human's writes do not count; the hint speaks once per window, not on every write after it.
// Pure book with a clock the test sets; the text of the hint is a pure function.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GewissenBuch, UMSCHREIB_TAKTE, UMSCHREIB_ANZAHL } from '../areas/live/gewissen.ts';
import { umschreibHinweis } from '../areas/live/strudel_hints.ts';

const bau = (takt = 100) => { const uhr = { takt }; const g = new GewissenBuch({ takt: () => uhr.takt }); return { uhr, g }; };
const schreib = (g, strom, text, inhalt, von = 'cypher', spielt = true) => g.muster(strom, { text, inhalt, spielt, von });

test('the limits are three writes within eight bars', () => {
  assert.equal(UMSCHREIB_TAKTE, 8);
  assert.equal(UMSCHREIB_ANZAHL, 3);
});

test('the third write of the same writer within 8 bars is the one hint with the count and the span; two writes say nothing', () => {
  const { uhr, g } = bau(100);
  schreib(g, 3, 'note("c4*4")', 'a');
  assert.equal(g.umschreibung(3, 'cypher'), null, 'one write');
  uhr.takt = 103;
  schreib(g, 3, 'note("e4*4")', 'b');
  assert.equal(g.umschreibung(3, 'cypher'), null, 'two writes');
  uhr.takt = 106;
  schreib(g, 3, 'note("g4*4")', 'c');
  assert.deepEqual(g.umschreibung(3, 'cypher'), { n: 3, takte: 6 });
});

test('after the hint the stream is quiet for the rest of the window; a fourth write does not repeat it, a new run after the window does', () => {
  const { uhr, g } = bau(100);
  for (const [t, x] of [[100, 'a'], [101, 'b'], [102, 'c']]) { uhr.takt = t; schreib(g, 3, `note("${x}4*4")`, x); }
  assert.deepEqual(g.umschreibung(3, 'cypher'), { n: 3, takte: 2 });
  uhr.takt = 103;
  schreib(g, 3, 'note("d4*4")', 'd');
  assert.equal(g.umschreibung(3, 'cypher'), null, 'the fourth write inside the window');
  uhr.takt = 108;
  schreib(g, 3, 'note("f4*4")', 'f');
  assert.equal(g.umschreibung(3, 'cypher'), null, 'still inside eight bars of the hint');
  uhr.takt = 140;
  for (const [t, x] of [[140, 'g'], [141, 'h'], [142, 'i']]) { uhr.takt = t; schreib(g, 3, `note("${x}3*4")`, x); }
  assert.deepEqual(g.umschreibung(3, 'cypher'), { n: 3, takte: 2 }, 'a new run of three after a quiet stretch speaks again');
});

test('writes spread over more than 8 bars do not add up', () => {
  const { uhr, g } = bau(100);
  schreib(g, 3, 'note("c4*4")', 'a');
  uhr.takt = 105; schreib(g, 3, 'note("e4*4")', 'b');
  uhr.takt = 110; schreib(g, 3, 'note("g4*4")', 'c');
  assert.equal(g.umschreibung(3, 'cypher'), null, 'the first write is 10 bars back');
  uhr.takt = 113; schreib(g, 3, 'note("a4*4")', 'd');
  assert.deepEqual(g.umschreibung(3, 'cypher'), { n: 3, takte: 8 }, '105, 110, 113: three within eight bars');
});

test('silence does not count, and the same music written again is no write', () => {
  const { uhr, g } = bau(100);
  schreib(g, 3, 'note("c4*4")', 'a');
  uhr.takt = 101; schreib(g, 3, 'silence', 'z', 'cypher', false);
  uhr.takt = 102; schreib(g, 3, 'silence', 'z', 'cypher', false);
  uhr.takt = 103; schreib(g, 3, 'note("c4*4")', 'a');
  assert.equal(g.umschreibung(3, 'cypher'), null, 'the first note write and its start again: two writes, silence between does not count');
  uhr.takt = 104; schreib(g, 3, 'note("c4*4")', 'a');
  schreib(g, 3, 'note("c4  *4")', 'a');
  assert.equal(g.umschreibung(3, 'cypher'), null, 'the identical music, twice more');
});

test('the human\'s writes do not count, and a hint is never asked for the human', () => {
  const { uhr, g } = bau(100);
  for (const [t, x] of [[100, 'a'], [101, 'b'], [102, 'c'], [103, 'd']]) { uhr.takt = t; schreib(g, 3, `note("${x}4*4")`, x, 'andreas'); }
  assert.equal(g.umschreibung(3, 'cypher'), null, 'four writes by the human are not the agent\'s churn');
  assert.equal(g.umschreibung(3, 'andreas'), null, 'and the human is not hinted');
  uhr.takt = 104; schreib(g, 3, 'note("e4*4")', 'e');
  uhr.takt = 105; schreib(g, 3, 'note("f4*4")', 'f');
  assert.equal(g.umschreibung(3, 'cypher'), null, 'two agent writes between human writes');
});

test('another stream has its own count', () => {
  const { uhr, g } = bau(100);
  schreib(g, 3, 'note("c4*4")', 'a'); schreib(g, 4, 's("bd*4")', 'k');
  uhr.takt = 101; schreib(g, 3, 'note("e4*4")', 'b'); schreib(g, 4, 's("sd*4")', 'l');
  uhr.takt = 102; schreib(g, 3, 'note("g4*4")', 'c');
  assert.equal(g.umschreibung(4, 'cypher'), null);
  assert.deepEqual(g.umschreibung(3, 'cypher'), { n: 3, takte: 2 });
});

test('a clock that went back (the studio restarted) forgets the writes; no clock counts nothing', () => {
  const { uhr, g } = bau(100);
  schreib(g, 3, 'note("c4*4")', 'a'); uhr.takt = 101; schreib(g, 3, 'note("e4*4")', 'b');
  uhr.takt = 3; schreib(g, 3, 'note("g4*4")', 'c');
  assert.equal(g.umschreibung(3, 'cypher'), null, 'two writes before the restart do not count with the one after it');
  const h = new GewissenBuch({ takt: () => null });
  for (const x of ['a', 'b', 'c', 'd']) schreib(h, 3, `note("${x}4*4")`, x);
  assert.equal(h.umschreibung(3, 'cypher'), null);
});

test('the text says the count, the span, the one call and to write once; one bar reads as a bar', () => {
  assert.equal(umschreibHinweis(3, { n: 3, takte: 6 }),
    'stream 3: 3 writes in 6 bars. Try the next one with pruefen: true (it evaluates and writes nothing) and write once, when it is the one you want.');
  assert.match(umschreibHinweis(5, { n: 4, takte: 1 }), /^stream 5: 4 writes in 1 bar\. /);
});
