// The set watch, the pure count: things at once, hits and gaps, tricks that come back, breaks, rest, key, never alone, and how often a line is said.
// Bars are fed by hand at 150 BPM (1.6 s a bar); no clock, no studio.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SetWatch, LIMITS, streamVoices, namedVoice, SAY_EVERY_BARS, SAY_GAP_BARS } from '../areas/live/set_watch.ts';

const BAR_MS = 1600;
const four = [0, 4, 8, 12];
const kick = { id: 'stream 1/bd', name: 'bd on stream 1', role: 'kick', count: 1, kick: true, steps: four, tones: [] };
const hat = { id: 'stream 1/hh', name: 'hh on stream 1', role: 'drum', count: 1, steps: [2, 6, 10, 14], tones: [] };
const bass = { id: 'stream 2', name: 'bass (stream 2)', role: 'bass', count: 1, steps: four, tones: [33, 33, 40, 33] };
const lead = (n, tones = [57, 60, 64, 67]) => ({ id: `stream ${n}`, name: `hook (stream ${n})`, role: 'lead', count: 1, steps: four, tones, figure: `m${n}` });
const part = (n) => ({ id: `stream ${n}/cp${n}`, name: `cp${n}`, role: 'drum', count: 1, steps: [4, 12], tones: [] });

function book() {
  const w = new SetWatch();
  let bar = 0;
  const play = (voices, bars = 1, filters = {}) => {
    for (let i = 0; i < bars; i++) { bar++; w.add({ bar, ms: bar * BAR_MS, voices, filters }); }
    return w;
  };
  return { w, play, at: () => bar };
}

test('nothing sounding yet counts nothing and says nothing', () => {
  const { w, play } = book();
  play([], 20);
  assert.equal(w.line(), null);
  assert.deepEqual([w.report().bars, w.report().since_minutes], [0, 0]);
});

test('more than five things for four bars: said with the one to take out, never the kick or the bass', () => {
  const { w, play } = book();
  play([kick, bass, part(3), part(5)], 8);
  play([kick, bass, part(3), part(5), part(6), part(7)], LIMITS.things_bars - 1);
  assert.equal(w.line(), null);
  play([kick, bass, part(3), part(5), part(6), part(7)]);
  assert.equal(w.line(), 'set watch: 6 things sound at once for 4 bars (keep it at 5). Next: take cp3 out.');
});

test('a groove machine counts as many things as it runs tracks', () => {
  const { w, play } = book();
  play([{ id: 'machine 1', name: 'machine on place 1', role: 'drum', count: 9, kick: true, steps: null, tones: [] }], 4);
  assert.equal(w.report().now.things, 9);
  assert.equal(w.report().now.empty_steps, null);   // onsets of a machine are not known
  assert.match(w.line(), /^set watch: 9 things sound at once/);
});

test('hits per bar and empty steps are counted, a wall of hits is said', () => {
  const { w, play } = book();
  const wall = (n) => ({ ...part(n), steps: Array.from({ length: 16 }, (_, i) => i) });
  play([kick, wall(3), wall(5), wall(6), wall(7)], 4);
  assert.deepEqual([w.report().now.hits, w.report().now.empty_steps], [68, 0]);
  assert.match(w.line(), /^set watch: 68 hits per bar, 0 of 16 steps empty\. Next: take cp3 out\.$/);
});

test('the same kick roll a third time is said, twice is not', () => {
  const { w, play } = book();
  const roll = { ...kick, steps: [0, 1, 2, 3, 4, 6, 8, 10, 12, 14] };
  for (let i = 0; i < 2; i++) { play([kick], 4); play([roll]); }
  assert.equal(w.line(), null);
  play([kick], 4); play([roll]);
  assert.equal(w.line(), 'set watch: kick roll: 3 times this set (2 is enough). Next: leave it out from here.');
});

test('a one-shot that comes back is counted once per return, not once per bar', () => {
  const { w, play } = book();
  const word = { id: 'stream 3/go', name: 'go on stream 3', role: 'shout', count: 1, steps: [0], tones: [] };
  for (let i = 0; i < 3; i++) { play([kick, word], 2); play([kick], 6); }
  assert.deepEqual(w.report().repeats, [{ what: 'one-shot go on stream 3', times: 3 }]);
});

test('a filter rise on the drums counts per rise; a ride on one figure does not', () => {
  const { w, play } = book();
  for (let i = 0; i < 3; i++) {
    play([kick, hat], 1, { 'erz/1/filter': { value: 0, drums: true }, 'erz/5/filter': { value: 0, drums: false } });
    play([kick, hat], 4, { 'erz/1/filter': { value: 0.6, drums: true }, 'erz/5/filter': { value: -0.6, drums: false } });
  }
  assert.deepEqual(w.report().repeats, [{ what: 'filter rise on the drums', times: 3 }]);
});

test('a figure that returns after it was away counts; one that just keeps playing does not', () => {
  const { w, play } = book();
  const acid = { id: 'stream 5', name: 'acid (stream 5)', role: 'figure', count: 1, steps: four, tones: [33], figure: 'a1' };
  play([kick, acid], 40);
  assert.deepEqual(w.report().repeats, []);
  play([kick], 20); play([kick, acid], 4); play([kick], 20); play([kick, acid]);
  assert.deepEqual(w.report().repeats, [{ what: 'the same figure on acid (stream 5)', times: 3 }]);
});

test('breaks are counted with their form; more than three in 128 bars is said', () => {
  const { w, play } = book();
  play([kick, hat, bass], 8);
  for (let i = 0; i < 4; i++) { play([hat]); play([kick, hat, bass], 8); }
  const b = w.report().breaks;
  assert.deepEqual([b.count, b.stop_bars, b.forms], [4, 4, [{ form: '1 bar without kick, with drum', times: 4 }]]);
  assert.match(w.line(), /break of one form \(1 bar without kick, with drum\): 4 times/);
  assert.ok(w.over().some((o) => o.rule === 'breaks' && o.text === '4 breaks in the last 128 bars'));
});

test('a deck or a loop may carry the kick: no break is assumed', () => {
  const { w, play } = book();
  play([kick, hat], 4);
  play([namedVoice('loop 1', 'warm pads and stuff')], 8);
  play([kick, hat], 4);
  assert.equal(w.report().breaks.count, 0);
});

test('twelve minutes without a rest are said; a thin passage of eight bars is a rest', () => {
  const { w, play } = book();
  const minutes = (m) => Math.ceil((m * 60_000) / BAR_MS);
  play([kick, hat, bass], minutes(12) + 1);
  assert.ok(w.over().some((o) => o.rule === 'no_rest' && o.text === '12 minutes without a rest'));
  play([kick, bass], 8);
  assert.ok(!w.over().some((o) => o.rule === 'no_rest'));
  assert.equal(w.report().rest_minutes, 0);
});

test('the same key for twenty minutes is said; a new key starts the count again', () => {
  const { w, play } = book();
  const bars = Math.ceil((20 * 60_000) / BAR_MS) + 1;
  play([kick, bass, lead(5)], bars);
  assert.ok(w.over().some((o) => o.rule === 'same_key'));
  play([kick, { ...bass, tones: [34, 34, 41, 34] }, lead(5, [58, 61, 65, 68])], 32);
  assert.ok(!w.over().some((o) => o.rule === 'same_key'));
  assert.ok(w.report().key.minutes <= 1);
});

test('two leading parts and a melody that stays are said', () => {
  const { w, play } = book();
  play([kick, lead(5), lead(6)], 4);
  assert.ok(w.over().some((o) => o.rule === 'two_leads'));
  play([kick, lead(5)], LIMITS.lead_bars + 1);
  assert.ok(w.over().some((o) => o.rule === 'long_lead' && o.next === 'take hook (stream 5) out'));
});

test('an element that has never stood alone is named until it did', () => {
  const { w, play } = book();
  play([kick, hat, bass], LIMITS.alone_bars);
  assert.deepEqual(w.report().never_alone.map((n) => n.element), ['hh on stream 1', 'bass (stream 2)']);
  play([kick, bass], 4);
  assert.deepEqual(w.report().never_alone.map((n) => n.element), ['hh on stream 1']);
});

test('the line in an answer comes once, then keeps quiet; the read does not mark it', () => {
  const { w, play } = book();
  const many = [kick, bass, part(3), part(5), part(6), part(7)];
  play(many, 4);
  assert.ok(w.line()); assert.ok(w.line());
  assert.ok(w.nudge());
  assert.equal(w.nudge(), null);
  play(many, SAY_GAP_BARS);
  assert.equal(w.nudge(), null);   // the same rule waits its full time
  play(many, SAY_EVERY_BARS - SAY_GAP_BARS);
  assert.match(w.nudge(), /things sound at once/);
});

test('after ten minutes of silence a new set starts', () => {
  const { w, play, at } = book();
  for (let i = 0; i < 3; i++) { play([kick], 4); play([{ ...kick, steps: Array.from({ length: 16 }, (_, k) => k) }]); }
  assert.equal(w.report().repeats.length, 1);
  w.add({ bar: at() + 500, ms: (at() + 500) * BAR_MS, voices: [kick], filters: {} });
  assert.deepEqual([w.report().repeats, w.report().bars], [[], 1]);
});

test('the voices of a kit stream are its sounds, an instrument stream is one; acid stays a figure', () => {
  const hit = (pos, s = null, ton = null) => ({ pos, s, ton });
  const kit = streamVoices({ strom: 1, kit: true, label: null, graph: null, role: 'geruest' }, [[hit(0, 'bd'), hit(0.5, 'hh'), hit(1, 'go')]], 0);
  assert.deepEqual(kit.map((v) => [v.name, v.role]), [['bd on stream 1', 'kick'], ['hh on stream 1', 'drum'], ['go on stream 1', 'shout']]);
  const notes = [[hit(0, null, 57), hit(1, null, 60), hit(2, null, 64), hit(3, null, 67)]];
  const [hook] = streamVoices({ strom: 5, kit: false, label: 'hook', graph: null, role: 'figur' }, notes, 7);
  assert.deepEqual([hook.role, hook.steps, hook.tones.length], ['lead', [0, 4, 8, 12], 4]);
  const [acid] = streamVoices({ strom: 6, kit: false, label: 'acid lead', graph: null, role: 'lead' }, notes, 0);
  assert.equal(acid.role, 'figure');
  assert.deepEqual(streamVoices({ strom: 6, kit: false, label: null, graph: null, role: 'figur' }, [[]], 0), []);
});
