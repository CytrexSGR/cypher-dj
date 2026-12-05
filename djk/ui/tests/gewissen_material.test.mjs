// Wave 26 lane GEWISSEN W1: material age per stream. The book notes the absolute bar at which the MATERIAL of a stream last changed: a pattern
// whose evaluated content differs, another instrument graph, another sound patch. A rewrite of the same music, a fader ride, a send, an EQ move
// and a scene save are no change. Pure book with a clock the test sets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GewissenBuch, NIE_AUS_TAKTE } from '../areas/live/gewissen.ts';

const bau = (takt = 100) => { const uhr = { takt }; const g = new GewissenBuch({ takt: () => uhr.takt }); return { uhr, g }; };
const eins = (g, strom) => g.material().find((x) => x.strom === strom);
const schreib = (g, strom, text, inhalt, spielt = true) => g.muster(strom, { text, inhalt, spielt });

test('a write that plays something starts the age of its stream at that bar', () => {
  const { uhr, g } = bau(100);
  schreib(g, 5, 'note("c3*4")', 'aaaa');
  uhr.takt = 130;
  assert.deepEqual(eins(g, 5), { strom: 5, spielt: true, seit_takt: 100, nie_aus: true, quelle: 'muster' });
});

test('the identical pattern written again is no change, in other words with the same events neither', () => {
  const { uhr, g } = bau(100);
  schreib(g, 7, 's("hh*16")', 'h1');
  uhr.takt = 150;
  schreib(g, 7, 's("hh*16")', 'h1');
  assert.equal(eins(g, 7).seit_takt, 100, 'same text');
  uhr.takt = 160;
  schreib(g, 7, 's("hh hh hh hh hh hh hh hh hh hh hh hh hh hh hh hh")', 'h1');
  assert.equal(eins(g, 7).seit_takt, 100, 'other spelling, same events');
  uhr.takt = 170;
  schreib(g, 7, 's("hh*16").gain(0.5)', 'h2');
  assert.equal(eins(g, 7).seit_takt, 170, 'other events');
});

test('without an evaluation the normalised text decides: spaces and the final newline do not count', () => {
  const { uhr, g } = bau(10);
  g.muster(2, { text: 'note("c2 e2")\n', inhalt: null, spielt: true });
  uhr.takt = 40;
  g.muster(2, { text: '  note("c2   e2")', inhalt: null, spielt: true });
  assert.equal(eins(g, 2).seit_takt, 10);
  g.muster(2, { text: 'note("c2 g2")', inhalt: null, spielt: true });
  assert.equal(eins(g, 2).seit_takt, 40);
});

test('a text first seen as text and then written with an evaluation is not a change when it says the same', () => {
  const { uhr, g } = bau(10);
  g.beobachte([{ strom: 7, text: 's("hh*16")' }]);
  uhr.takt = 50;
  schreib(g, 7, 's("hh*16")', 'h1');
  assert.equal(eins(g, 7).seit_takt, 10);
});

test('another instrument graph or another sound patch on a playing stream is a change; on a stream that is silent it is none', () => {
  const { uhr, g } = bau(100);
  schreib(g, 5, 'note("c3*4")', 'a');
  schreib(g, 6, 'note("c3*4")', 'a');
  schreib(g, 9, 'silence', 'z', false);
  uhr.takt = 140;
  g.material(5, 'graph');
  g.material(6, 'klang');
  g.material(9, 'graph');
  assert.deepEqual([eins(g, 5).seit_takt, eins(g, 5).quelle, eins(g, 6).seit_takt, eins(g, 6).quelle], [140, 'graph', 140, 'klang']);
  assert.equal(eins(g, 9).spielt, false);
  assert.equal(eins(g, 9).seit_takt, null, 'a silent stream has no age');
});

test('a stream that falls silent leaves the count; when it comes back its age starts at 0', () => {
  const { uhr, g } = bau(100);
  schreib(g, 5, 'note("c3*4")', 'a');
  schreib(g, 6, 'note("g3*4")', 'b');
  uhr.takt = 120;
  schreib(g, 5, 'silence', 'z', false);
  assert.equal(eins(g, 5).spielt, false);
  assert.equal(g.material().filter((x) => x.spielt).length, 1);
  uhr.takt = 200;
  schreib(g, 5, 'note("c3*4")', 'a');   // the very same material as before the pause
  assert.equal(eins(g, 5).seit_takt, 200);
  assert.equal(eins(g, 6).seit_takt, 100);
});

test('nie_aus: true until the stream was silent for NIE_AUS_TAKTE bars since the piece began', () => {
  assert.equal(NIE_AUS_TAKTE, 8);
  const { uhr, g } = bau(100);
  schreib(g, 5, 'note("c3*4")', 'a');          // the piece begins here
  schreib(g, 6, 'note("g3*4")', 'b');
  schreib(g, 7, 'silence', 'z', false);        // never played in this piece
  uhr.takt = 110;
  schreib(g, 6, 'silence', 'z', false);
  uhr.takt = 116;
  schreib(g, 6, 'note("g3*4")', 'b');          // away for 6 bars: not enough
  assert.equal(eins(g, 6).nie_aus, true);
  uhr.takt = 120;
  schreib(g, 6, 'silence', 'z', false);
  uhr.takt = 128;
  schreib(g, 6, 'note("g3*4")', 'b');          // away for exactly 8 bars
  assert.equal(eins(g, 6).nie_aus, false);
  assert.equal(eins(g, 5).nie_aus, true, 'never off');
  uhr.takt = 140;
  schreib(g, 7, 'note("a3*4")', 'c');          // silent since the piece began, longer than 8 bars
  assert.equal(eins(g, 7).nie_aus, false);
});

test('the piece begins when the first stream plays after all were silent: every stream is nie_aus again', () => {
  const { uhr, g } = bau(100);
  schreib(g, 5, 'note("c3*4")', 'a');
  uhr.takt = 105;
  schreib(g, 6, 'note("g3*4")', 'b');
  uhr.takt = 120;
  schreib(g, 6, 'silence', 'z', false);
  uhr.takt = 140;
  schreib(g, 6, 'note("g3*4")', 'b');
  assert.equal(eins(g, 6).nie_aus, false);
  // everything goes silent (stille), later one stream plays: a new piece
  schreib(g, 5, 'silence', 'z', false);
  schreib(g, 6, 'silence', 'z', false);
  uhr.takt = 300;
  schreib(g, 6, 'note("g3*4")', 'b');
  assert.equal(eins(g, 6).nie_aus, true);
  uhr.takt = 320;
  schreib(g, 5, 'note("c3*4")', 'a');
  assert.equal(eins(g, 5).nie_aus, false, 'silent for 20 bars since the new piece began');
});

test('streams found playing at the first sight count from that bar, quelle seit_start; a pattern changed behind the back is seen as a change', () => {
  const { uhr, g } = bau(500);
  g.beobachte([{ strom: 1, text: 's("bd*4")' }, { strom: 5, text: 'silence' }, { strom: 6, text: '' }, { strom: 7, text: 's("hh*16")' }]);
  assert.deepEqual(g.material().map((x) => [x.strom, x.spielt, x.seit_takt, x.quelle]), [[1, true, 500, 'seit_start'], [5, false, null, 'seit_start'], [6, false, null, 'seit_start'], [7, true, 500, 'seit_start']]);
  uhr.takt = 530;
  g.beobachte([{ strom: 1, text: 's("bd*4")' }, { strom: 7, text: 's("hh*8")' }]);
  assert.equal(eins(g, 1).seit_takt, 500);
  assert.equal(eins(g, 7).seit_takt, 530);
  assert.equal(eins(g, 7).quelle, 'muster');
});

test('no clock: nothing is invented, the age is known from the first sight with a clock', () => {
  const uhr = { takt: null };
  const g = new GewissenBuch({ takt: () => uhr.takt });
  schreib(g, 5, 'note("c3*4")', 'a');
  assert.deepEqual(eins(g, 5).seit_takt, null);
  uhr.takt = 77;
  assert.equal(g.material().find((x) => x.strom === 5).seit_takt, 77);
});

test('the clock going back (a restart of the studio) restarts the count at the new bar', () => {
  const { uhr, g } = bau(900);
  schreib(g, 5, 'note("c3*4")', 'a');
  uhr.takt = 950;
  g.material();
  uhr.takt = 3;
  assert.equal(eins(g, 5).seit_takt, 3);
});
