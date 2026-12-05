// Wave 28 S1: a write that replaces a part that is playing. The book of the counter per voice knows both the material that played and the material that
// comes; it says how many bars the old material played, unless the same writer wrote that stream within the last 4 bars (a correction).
// Pure book with a clock the test sets; the text of the hint is a pure function.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GewissenBuch, KORREKTUR_TAKTE } from '../areas/live/gewissen.ts';
import { ersetztHinweis } from '../areas/live/strudel_hints.ts';

const bau = (takt = 100) => { const uhr = { takt }; const g = new GewissenBuch({ takt: () => uhr.takt }); return { uhr, g }; };
const schreib = (g, strom, text, inhalt, von = 'cypher', spielt = true) => g.muster(strom, { text, inhalt, spielt, von });

test('other material over a playing stream answers the bars the old material played', () => {
  const { uhr, g } = bau(100);
  assert.equal(schreib(g, 3, 'note("c4*4")', 'a'), null, 'the first write replaces nothing');
  uhr.takt = 141;
  assert.deepEqual(schreib(g, 3, 'note("e4*4")', 'b'), { takte_alt: 41, quelle: 'muster' });
});

test('the identical pattern and the same music in other words replace nothing', () => {
  const { uhr, g } = bau(100);
  schreib(g, 7, 's("hh*16")', 'h1');
  uhr.takt = 150;
  assert.equal(schreib(g, 7, 's("hh*16")', 'h1'), null);
  assert.equal(schreib(g, 7, 's("hh hh hh hh hh hh hh hh hh hh hh hh hh hh hh hh")', 'h1'), null);
});

test('a write to a silent stream, and a write of silence, replace nothing', () => {
  const { uhr, g } = bau(100);
  schreib(g, 5, 'note("c3*4")', 'a');
  schreib(g, 5, 'silence', 'z', 'cypher', false);
  uhr.takt = 130;
  assert.equal(schreib(g, 5, 'note("g3*4")', 'b'), null, 'the stream was silent');
  uhr.takt = 200;
  assert.equal(schreib(g, 5, 'silence', 'z', 'cypher', false), null, 'taking a part out is no replacement');
});

test('a correction: the same writer wrote that stream within the last 4 bars, so there is no hint; another writer, or the fifth bar, still is one', () => {
  assert.equal(KORREKTUR_TAKTE, 4);
  const { uhr, g } = bau(100);
  schreib(g, 3, 'note("c4*4")', 'a');
  uhr.takt = 140;
  assert.deepEqual(schreib(g, 3, 'note("e4*4")', 'b'), { takte_alt: 40, quelle: 'muster' });
  uhr.takt = 143;
  assert.equal(schreib(g, 3, 'note("g4*4")', 'c'), null, 'three bars after the last write by the same writer');
  uhr.takt = 146;
  assert.equal(schreib(g, 3, 'note("a4*4")', 'd'), null, 'three bars after the last write: still a correction (the corrections chain)');
  uhr.takt = 151;
  assert.deepEqual(schreib(g, 3, 'note("b4*4")', 'e'), { takte_alt: 5, quelle: 'muster' }, 'five bars after the last write: a new decision, not a correction');
});

test('the edge: exactly 4 bars after the last write still counts as a correction, 5 does not', () => {
  const { uhr, g } = bau(100);
  schreib(g, 3, 'note("c4*4")', 'a');
  uhr.takt = 104;
  assert.equal(schreib(g, 3, 'note("e4*4")', 'b'), null);
  uhr.takt = 109;
  assert.notEqual(schreib(g, 3, 'note("g4*4")', 'c'), null);
});

test('the same music written again is no decision: a change a bar later is still a replacement', () => {
  const { uhr, g } = bau(100);
  schreib(g, 3, 'note("c4*4")', 'a');
  uhr.takt = 150;
  assert.equal(schreib(g, 3, 'note("c4*4")', 'a'), null);
  uhr.takt = 151;
  assert.deepEqual(schreib(g, 3, 'note("e4*4")', 'b'), { takte_alt: 51, quelle: 'muster' });
});

test('the writer matters: a write by the human 2 bars ago does not make the agent\'s write a correction', () => {
  const { uhr, g } = bau(100);
  schreib(g, 3, 'note("c4*4")', 'a', 'andreas');
  uhr.takt = 102;
  assert.deepEqual(schreib(g, 3, 'note("e4*4")', 'b', 'cypher'), { takte_alt: 2, quelle: 'muster' });
});

test('a write without a known writer (the group write) is never a correction', () => {
  const { uhr, g } = bau(100);
  g.muster(3, { text: 'note("c4*4")', inhalt: 'a', spielt: true });
  uhr.takt = 101;
  assert.notEqual(g.muster(3, { text: 'note("e4*4")', inhalt: 'b', spielt: true }), null);
});

test('a stream first seen playing counts from that bar, quelle seit_start', () => {
  const { uhr, g } = bau(500);
  g.beobachte([{ strom: 3, text: 'note("c4*4")' }]);
  uhr.takt = 520;
  assert.deepEqual(schreib(g, 3, 'note("e4*4")', 'b'), { takte_alt: 20, quelle: 'seit_start' });
});

test('no clock: nothing is invented', () => {
  const uhr = { takt: null };
  const g = new GewissenBuch({ takt: () => uhr.takt });
  schreib(g, 3, 'note("c4*4")', 'a');
  assert.equal(schreib(g, 3, 'note("e4*4")', 'b'), null);
});

test('ersetztWaere answers the same without changing the book', () => {
  const { uhr, g } = bau(100);
  schreib(g, 3, 'note("c4*4")', 'a');
  uhr.takt = 130;
  assert.deepEqual(g.ersetztWaere(3, { text: 'note("e4*4")', inhalt: 'b', spielt: true }), { takte_alt: 30, quelle: 'muster' });
  assert.equal(g.ersetztWaere(3, { text: 'note("c4*4")', inhalt: 'a', spielt: true }), null, 'same material');
  assert.equal(g.ersetztWaere(3, { text: 'silence', inhalt: 'z', spielt: false }), null);
  assert.equal(g.ersetztWaere(9, { text: 'note("e4*4")', inhalt: 'b', spielt: true }), null, 'a stream the book has not seen');
  assert.equal(g.material().find((x) => x.strom === 3).seit_takt, 100, 'nothing moved');
  // the dry run is no write: a correction rule does not apply to it
  schreib(g, 3, 'note("e4*4")', 'b');
  assert.deepEqual(g.ersetztWaere(3, { text: 'note("g4*4")', inhalt: 'c', spielt: true }), { takte_alt: 0, quelle: 'muster' });
});

test('the hint names the stream, the bars, the replacement at the next bar and the two ways out', () => {
  const h = ersetztHinweis(3, { takte_alt: 41, quelle: 'muster' });
  assert.equal(h, 'stream 3 played this material for 41 bars: the write replaces it at the next bar. To add a voice keep the old line and stack the new one; '
    + 'replace a running part only when the human asked for it or after preparing it for 8 to 16 bars.');
});

test('a count that is only a lower bound (first sight) says so; a stream met in this very bar says it played something else', () => {
  assert.match(ersetztHinweis(3, { takte_alt: 20, quelle: 'seit_start' }), /^stream 3 played this material for at least 20 bars: the write replaces it at the next bar\./);
  assert.match(ersetztHinweis(3, { takte_alt: 0, quelle: 'seit_start' }), /^stream 3 was playing another pattern: the write replaces it at the next bar\./);
  assert.match(ersetztHinweis(3, { takte_alt: 1, quelle: 'muster' }), /^stream 3 played this material for 1 bar: /);
});

test('a clock that went back (core restart) forgets who wrote last: the next change by the same writer is no correction', () => {
  const { uhr, g } = bau(400);
  schreib(g, 3, 'note("c4*4")', 'a');
  uhr.takt = 5;   // the core restarted under a running page server
  assert.equal(g.ersetztWaere(3, { text: 'note("e4*4")', inhalt: 'b', spielt: true })?.quelle, 'muster');
  uhr.takt = 12;
  assert.deepEqual(schreib(g, 3, 'note("e4*4")', 'b'), { takte_alt: 7, quelle: 'muster' }, 'bar 12 - bar 400 is negative, which must not read as within 4 bars');
});
