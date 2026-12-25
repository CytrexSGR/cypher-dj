// What a player sees of a Build Up (public/build_run.js): the words and the fill of the Fire key, the chip number, the head line, and the store the
// event stream feeds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvent, buildOf, buildsFromStand, watchBuild, keyView, chipView, headLine, headNews, lengthText } from '../public/build_run.js';

const run = { state: 'waiting', start_beat: 8, drop_beat: 40, gap_beats: 0.25 };
const words = (beat, state = run) => { const v = keyView(state, beat); return [v.phase, v.main, v.sub]; };

test('the key: on the one with the beats left, then bars, in the last bar 4 3 2 1, DROP for one beat', () => {
  assert.deepEqual(words(5), ['waiting', 'ON THE ONE', '3 BEATS']);
  assert.deepEqual(words(7.5), ['waiting', 'ON THE ONE', '1 BEAT']);
  assert.deepEqual(words(8), ['building', 'DROP IN 8 BARS', '']);
  assert.deepEqual(words(12), ['building', 'DROP IN 7 BARS', '']);
  assert.deepEqual(words(35.9), ['building', 'DROP IN 2 BARS', '']);
  assert.deepEqual([36, 37, 38, 39, 39.99].map((b) => words(b)[1]), ['4', '3', '2', '1', '1']);
  assert.equal(words(36)[2], 'BEATS TO THE DROP');
  assert.equal(words(39)[2], 'BEAT TO THE DROP');
  assert.deepEqual(words(40), ['drop', 'DROP', '']);
  assert.deepEqual(words(41), ['idle', '', '']);
  assert.deepEqual(words(40.5, { drop_beat: 40 }), ['drop', 'DROP', ''], 'the server has ended the run already');
  assert.deepEqual(words(39, { drop_beat: 40 }), ['idle', '', '']);
  assert.deepEqual(words(10, null), ['idle', '', '']);
  assert.deepEqual(words(null), ['idle', '', ''], 'no clock, no countdown');
});

test('the fill runs from the start to the drop', () => {
  assert.equal(keyView(run, 6).fill, 0);
  assert.equal(keyView(run, 24).fill, 0.5);
  assert.equal(keyView(run, 40).fill, 1);
});

test('the chip says the bars still to come and fills', () => {
  assert.deepEqual(chipView(run, 5), { phase: 'waiting', bars: 8, fill: 0 });
  assert.deepEqual(chipView(run, 24), { phase: 'building', bars: 4, fill: 0.5 });
  assert.deepEqual(chipView(run, 39), { phase: 'building', bars: 1, fill: 31 / 32 });
  assert.equal(chipView(run, 40), null);
  assert.equal(chipView({ drop_beat: 40 }, 39), null);
  assert.equal(chipView(null, 5), null);
});

test('a drop the server saw before this page\'s clock: the last beat stays until DROP, and a clock that jumped back shows nothing', () => {
  buildEvent({ slot: 'deck/1', run, fired: true });
  buildEvent({ slot: 'deck/1', run: null, dropped_at: 40 });
  assert.deepEqual(words(39.95, buildOf('deck/1')), ['building', '1', 'BEAT TO THE DROP']);
  assert.deepEqual(words(40.02, buildOf('deck/1')), ['drop', 'DROP', '']);
  assert.deepEqual(words(41.1, buildOf('deck/1')), ['idle', '', '']);
  assert.deepEqual(words(2, buildOf('deck/1')), ['idle', '', ''], 'the transport started anew');
  assert.equal(chipView(buildOf('deck/1'), 2), null);
  buildsFromStand({});
});

test('the head line: written when Fire starts a run, taken back when that drop no longer holds, left alone otherwise', () => {
  const bar = (beat) => beat / 4 + 1;
  const said = 'Build Up on B: drop at bar 11';
  const fire = () => headNews({ slot: 'deck/2', run, fired: true }, '', bar);
  const ends = [{ run: null }, { run: { ...run, state: 'building', drop_beat: 13 } }, { run: null, dropped_at: 13 }];
  for (const end of ends) {
    assert.equal(fire(), said);
    assert.equal(headNews({ slot: 'deck/2', run: { ...run, state: 'building' } }, said, bar), null, 'it builds: nothing new');
    assert.equal(headNews({ slot: 'deck/2', ...end }, said, bar), '', JSON.stringify(end));
    buildsFromStand({});
  }
  assert.equal(fire(), said);
  assert.equal(headNews({ slot: 'deck/2', run: null }, 'Deck B: loaded', bar), null, 'another message stands there');
  assert.equal(fire(), said);
  assert.equal(headNews({ slot: 'deck/2', run: null, dropped_at: 40 }, said, bar), null, 'it dropped where it was announced');
  buildsFromStand({});
});

test('the head line names the channel the way the person does', () => {
  assert.equal(headLine('deck/2', 505), 'Build Up on B: drop at bar 505');
  assert.equal(headLine('deck/1.3', 9), 'Build Up on A: drop at bar 9');
  assert.equal(headLine('master.2', 9), 'Build Up on the master: drop at bar 9');
  assert.equal(headLine('loops/1', 9), 'Build Up on the loop player: drop at bar 9');
  assert.equal(lengthText('1'), '1 BAR');
  assert.equal(lengthText('8'), '8 BARS');
});

test('the store: a new run is reported once, a drop is remembered, a removal is not, the start frame replaces all', () => {
  const heard = [];
  const stop = watchBuild((slot) => heard.push(slot));
  assert.deepEqual(buildEvent({ slot: 'deck/1', run, fired: true }), { slot: 'deck/1', run });
  assert.equal(buildEvent({ slot: 'deck/1', run: { ...run, state: 'building' } }), null);
  assert.equal(buildEvent({ slot: 'deck/1', run: null, dropped_at: 40 }), null);
  assert.deepEqual(buildOf('deck/1'), { start_beat: 8, drop_beat: 40, dropped: true });
  buildEvent({ slot: 'deck/1', run: null });
  assert.equal(buildOf('deck/1'), null);
  buildsFromStand({ master: run });
  assert.deepEqual(buildOf('master'), run);
  buildsFromStand({});
  assert.equal(buildOf('master'), null);
  stop();
  buildEvent({ slot: 'deck/1', run });
  assert.deepEqual(heard, ['deck/1', 'deck/1', 'deck/1', 'deck/1', 'master', 'master']);
  buildsFromStand({});
});
