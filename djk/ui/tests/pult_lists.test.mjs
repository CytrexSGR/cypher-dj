// The console lists of the test helper come from the generated pult module.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PLACES, PLACE_STRIPS, PLAYERS, PLAYER_PATHS, BUSSES, SENDS, ALIAS_STREAMS, ALIAS_PATHS, INPUT_PAIRS, MIDI_IN_PORTS, STRIP_PATHS, withSuffix,
} from './support/pult_lists.mjs';

test('the place and player lists hold today\'s members', () => {
  assert.deepEqual(PLACES, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(PLAYERS, [1, 2, 3, 4]);
  assert.deepEqual(PLACE_STRIPS, ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1']);
  assert.equal(PLAYER_PATHS[3], 'deck/4');
});

test('bus, send, alias stream and input lists hold today\'s members', () => {
  assert.deepEqual(BUSSES, ['bus/1', 'bus/2', 'bus/3', 'bus/4']);
  assert.deepEqual(SENDS, ['fx/1', 'fx/2', 'fx/3', 'fx/4']);
  assert.deepEqual(ALIAS_STREAMS, [1, 2, 3, 5, 6, 7, 9, 10]);
  assert.deepEqual(ALIAS_PATHS, ['erz/1', 'erz/2', 'erz/3', 'erz/5', 'erz/6', 'erz/7', 'erz/9', 'erz/10']);
  assert.deepEqual(INPUT_PAIRS, [1, 2, 3, 4]);
  assert.deepEqual(MIDI_IN_PORTS, [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('the strip list is the places, the busses, master and cue', () => {
  assert.equal(STRIP_PATHS.length, 15);
  assert.deepEqual(STRIP_PATHS, ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1', 'bus/1', 'bus/2', 'bus/3', 'bus/4', 'master', 'cue']);
});

test('withSuffix appends a suffix to every path', () => {
  assert.equal(withSuffix(BUSSES, 'fader')[0], 'bus/1/fader');
  assert.deepEqual(withSuffix(['deck/1', 'pad/2'], 'mute'), ['deck/1/mute', 'pad/2/mute']);
});
