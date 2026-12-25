// The page server's reading of Build Up (areas/live/build_run.ts) against the table that also holds the block itself
// (instruments/modular_dsp/tests/daten/buildup-timing.json, tests/buildup_timing.rs): what the page announces is what sounds.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BuildRuns, barsLeft, BUILD_GRAPH } from '../areas/live/build_run.ts';

const TABLE = JSON.parse(fs.readFileSync(new URL('../../instruments/modular_dsp/tests/daten/buildup-timing.json', import.meta.url), 'utf8'));
const BARS = [1, 2, 4, 8, 16, 32];
const SLOT = 'deck/1';
const TOLERANCE_S = 0.002;

/** Plays one case into the tracker: clock reports every 20th of a beat, the events on their beats. */
function play(c) {
  const runs = new BuildRuns(), bps = c.bpm / 60 / 48000;
  let offset = 0, sample = 0;
  const seen = [];
  const beat = () => offset + sample * bps;
  const clock = () => seen.push(...runs.clock(beat(), sample, c.bpm));
  const rows = { [`${SLOT}/bk/1`]: c.loaded_on ? 1 : 0, [`${SLOT}/bk/2`]: BARS.indexOf(c.bars) / 5, [`${SLOT}/bk/7`]: (c.gap ?? 0) / 4 };
  clock();
  seen.push(...runs.sync({ [SLOT]: BUILD_GRAPH }, (p) => rows[p]));
  const until = (to) => {
    const step = Math.round(0.05 / bps);
    while (beat() + step * bps < to) { sample += step; clock(); }
    sample = Math.round((to - offset) / bps);
    clock();
  };
  for (const e of c.events) {
    until(e.at);
    if (e.jump_to !== undefined) { offset += e.jump_to - e.at; sample += 1; clock(); continue; }
    const [knob, value] = e.fire !== undefined ? [1, e.fire] : e.bars !== undefined ? [2, BARS.indexOf(e.bars) / 5] : [7, e.gap / 4];
    seen.push(...runs.control(`${SLOT}/bk/${knob}`, value, e.at));
  }
  until(beat() + 160);
  return { runs, seen };
}

test('start and drop are those of the table, case by case', () => {
  assert.ok(TABLE.cases.length >= 20);
  const wrong = [];
  for (const c of TABLE.cases) {
    const { seen } = play(c);
    const building = seen.find((x) => x.run?.state === 'building');
    const dropped = seen.filter((x) => x.dropped_at !== undefined);
    const press = c.events.find((e) => e.fire === 1)?.at ?? 0;
    const got = building && dropped.length ? { heard: Math.max(building.run.start_beat, press), drop: dropped.at(-1).dropped_at } : null;
    const tol = TOLERANCE_S * c.bpm / 60;
    const same = c.expect === null ? got === null && !building && !dropped.length
      : got !== null && dropped.length === (c.drops ?? 1) && Math.abs(got.heard - c.expect.heard) <= tol && Math.abs(got.drop - c.expect.drop) <= tol;
    if (!same) wrong.push(`${c.name}: table ${JSON.stringify(c.expect)}, page server ${JSON.stringify(got)}`);
    if (seen.at(-1)?.run) wrong.push(`${c.name}: a run is left over`);
  }
  assert.deepEqual(wrong, []);
});

const rows = (values) => (p) => values[p];
const started = (slot = SLOT, values = {}) => {
  const runs = new BuildRuns();
  runs.clock(1, 0, 120);
  runs.sync({ [slot]: BUILD_GRAPH }, rows({ [`${slot}/bk/1`]: 0, [`${slot}/bk/2`]: 0.4, ...values }));
  return runs;
};

test('a press is told once as fired, with start, drop and gap; the clock turns waiting into building and then drops it', () => {
  const runs = started(SLOT, { [`${SLOT}/bk/7`]: 0.25 });
  assert.deepEqual(runs.control(`${SLOT}/bk/1`, 1, 5), [{ slot: SLOT, fired: true, run: { state: 'waiting', start_beat: 8, drop_beat: 24, gap_beats: 0.25 } }]);
  assert.deepEqual(runs.control(`${SLOT}/bk/1`, 1, 5), [], 'the same value reported again is no second press');
  assert.deepEqual(runs.control(`${SLOT}/bk/1`, 0, 5.5), []);
  assert.deepEqual(runs.clock(5.5, 108000, 120), []);
  const [on] = runs.clock(8, 168000, 120);
  assert.equal(on.run.state, 'building');
  assert.equal(on.fired, undefined);
  assert.deepEqual(runs.clock(8.5, 180000, 120), [], 'nothing new, nothing told');
  assert.deepEqual(runs.clock(24, 552000, 120), [{ slot: SLOT, run: null, dropped_at: 24 }]);
  assert.deepEqual(runs.runs(), {});
});

test('a press in the last beat is told as `next`; on the drop the next build is there at once, told as fired', () => {
  const runs = started(SLOT, { [`${SLOT}/bk/2`]: 0 });   // one bar: 8 to 12
  runs.control(`${SLOT}/bk/1`, 1, 7);
  runs.control(`${SLOT}/bk/1`, 0, 7.2);
  runs.clock(8, 168000, 120);
  assert.deepEqual(runs.control(`${SLOT}/bk/1`, 1, 11.4), [{ slot: SLOT, run: { state: 'building', start_beat: 8, drop_beat: 12, gap_beats: 0.5, next: true } }]);
  assert.deepEqual(runs.control(`${SLOT}/bk/1`, 0, 11.5), []);
  assert.deepEqual(runs.clock(12, 264000, 120), [{ slot: SLOT, dropped_at: 12, fired: true, run: { state: 'building', start_beat: 12, drop_beat: 16, gap_beats: 0.5 } }]);
});

test('the run ends when the graph is replaced or taken out, without a drop', () => {
  for (const end of [(r) => r.sync({}, rows({})), (r) => r.sync({ [SLOT]: 'fx-mangler' }, rows({})), (r) => r.loaded(SLOT, BUILD_GRAPH, rows({})), (r) => r.loaded(SLOT, '', rows({}))]) {
    const runs = started();
    runs.control(`${SLOT}/bk/1`, 1, 5);
    assert.deepEqual(end(runs), [{ slot: SLOT, run: null }]);
    assert.deepEqual(runs.runs(), {});
  }
});

test('rows that come with the load of a graph are no press', () => {
  const runs = started();
  assert.deepEqual(runs.control(`${SLOT}/bk/1`, 1, 1.02), [], 'on within the load: a saved setup');
  assert.deepEqual(runs.control(`${SLOT}/bk/1`, 0, 3), []);
  assert.equal(runs.control(`${SLOT}/bk/1`, 1, 3.5).length, 1);
});

test('only Fire, Bars and Gap of chain slots are followed; every slot on its own', () => {
  const runs = new BuildRuns();
  runs.clock(1, 0, 120);
  runs.sync({ 'deck/2.3': BUILD_GRAPH, master: BUILD_GRAPH, 'erz/2': BUILD_GRAPH, 'fx/3': BUILD_GRAPH }, rows({}));
  for (const path of ['erz/2/bk/1', 'fx/3/bk/1', 'deck/1/bk/1', 'deck/2.3/bk/3', 'deck/2.3/on']) assert.deepEqual(runs.control(path, 1, 5), [], path);
  runs.control('deck/2.3/bk/1', 0, 4);
  runs.control('master/bk/1', 0, 4);
  assert.equal(runs.control('deck/2.3/bk/1', 1, 5)[0].run.drop_beat, 40, 'a Bars row never reported stands at the middle: 8 bars');
  assert.equal(runs.control('master/bk/1', 1, 9)[0].run.drop_beat, 44);
  assert.deepEqual(Object.keys(runs.runs()).sort(), ['deck/2.3', 'master']);
});

test('the gap follows its knob until the last bar, then it is fixed', () => {
  const runs = started(SLOT, { [`${SLOT}/bk/2`]: 0.2 });   // two bars: 8 to 16
  runs.control(`${SLOT}/bk/1`, 1, 7);
  assert.equal(runs.control(`${SLOT}/bk/7`, 1, 9)[0].run.gap_beats, 4, 'a bar, half of this build');
  assert.deepEqual(runs.control(`${SLOT}/bk/7`, 0, 12.5), []);
});

// A slot that is switched off closes the output of a Build Up with its input, and the core does not compute the block until it is switched on
// again, reset (core/src/chain.cpp): the run is over, and no knob reaches the block meanwhile.
test('switching the slot off ends the run and the build armed behind it; nothing comes back, and a Fire on the off slot starts nothing', () => {
  const runs = started(SLOT, { [`${SLOT}/bk/2`]: 0 });   // one bar: 8 to 12
  runs.control(`${SLOT}/bk/1`, 1, 7);
  runs.control(`${SLOT}/bk/1`, 0, 7.2);
  runs.control(`${SLOT}/bk/1`, 1, 11.4);
  runs.control(`${SLOT}/bk/1`, 0, 11.5);
  assert.deepEqual(runs.control(`${SLOT}/on`, 0, 11.6), [{ slot: SLOT, run: null }]);
  assert.deepEqual(runs.clock(13, 288000, 120), [], 'the armed one does not begin, and nothing dropped');
  assert.deepEqual(runs.control(`${SLOT}/bk/1`, 1, 14), []);
  assert.deepEqual(runs.control(`${SLOT}/bk/1`, 0, 14.5), []);
  assert.deepEqual(runs.control(`${SLOT}/on`, 1, 15), []);
  assert.deepEqual(runs.runs(), {});
  assert.equal(runs.control(`${SLOT}/bk/1`, 1, 16)[0].run.start_beat, 16);
});

test('a run that dropped before the slot went off is told as dropped', () => {
  const runs = started(SLOT, { [`${SLOT}/bk/2`]: 0 });
  runs.control(`${SLOT}/bk/1`, 1, 7);
  assert.deepEqual(runs.control(`${SLOT}/on`, 0, 12.5), [{ slot: SLOT, run: null, dropped_at: 12 }]);
});

test('a Build Up in a slot that is off takes no Fire; a switch held while the slot is switched on is no press', () => {
  const runs = started(SLOT, { [`${SLOT}/on`]: 0 });
  assert.deepEqual(runs.control(`${SLOT}/bk/1`, 1, 5), []);
  assert.deepEqual(runs.control(`${SLOT}/on`, 1, 9), [], 'the block is reset: it wants the switch let go first');
  assert.deepEqual(runs.control(`${SLOT}/bk/1`, 0, 10), []);
  assert.equal(runs.control(`${SLOT}/bk/1`, 1, 11).length, 1);
});

test('the overload protection ends the run; the core resets the block, so a switch held through it is no press', () => {
  const runs = started();
  runs.control(`${SLOT}/bk/1`, 1, 5);
  runs.control(`${SLOT}/bk/1`, 0, 5.5);
  assert.deepEqual(runs.cut(SLOT), [{ slot: SLOT, run: null }]);
  assert.deepEqual(runs.control(`${SLOT}/bk/1`, 1, 10), []);
  assert.deepEqual(runs.control(`${SLOT}/on`, 1, 11), []);
  assert.deepEqual(runs.runs(), {});
  runs.control(`${SLOT}/bk/1`, 0, 12);
  assert.equal(runs.control(`${SLOT}/bk/1`, 1, 13).length, 1);
  assert.deepEqual(runs.cut('deck/2'), [], 'a slot without a Build Up');
});

test('bars left are the bars of the device up to the drop', () => {
  const run = { state: 'waiting', start_beat: 8, drop_beat: 40, gap_beats: 0 };
  assert.equal(barsLeft(run, 5), 8);
  assert.equal(barsLeft(run, 12), 7);
  assert.equal(barsLeft(run, 12.5), 7);
  assert.equal(barsLeft(run, 39.5), 1);
});
