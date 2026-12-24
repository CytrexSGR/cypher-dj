// The address of a loop player request (L-P3): `track` 1..8, a half `haelfte` 1|2, or nothing for the whole player.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAYER_TRACKS, HALF_TRACKS, HALVES, halfTracks, halfOfTrack, scopeOf, oneTrackOf, halfOf } from '../areas/live/loop_address.ts';
import { pultFencedLoopTracks } from '../../contract/pult.ts';

const all = Array.from({ length: pultFencedLoopTracks }, (_, i) => i + 1);
const refusal = (f, text) => assert.throws(f, (e) => {
  assert.equal(e.code, 400); assert.equal(e.grund, 'argument_ungueltig'); assert.match(e.text, text);
  return true;
});

test('the player has two halves of four tracks', () => {
  assert.equal(PLAYER_TRACKS, pultFencedLoopTracks);
  assert.deepEqual([HALF_TRACKS, HALVES], [4, 2]);
  assert.deepEqual([halfTracks(1), halfTracks(2)], [all.slice(0, HALF_TRACKS), all.slice(HALF_TRACKS)]);
  assert.deepEqual(all.map(halfOfTrack), [1, 1, 1, 1, 2, 2, 2, 2]);
});

test('an address is the track; haelfte is its half; nothing is the whole player', () => {
  for (const track of all) {
    assert.equal(oneTrackOf({ track }), track);
    assert.deepEqual(scopeOf({ track }), [track]);
  }
  assert.deepEqual(scopeOf({ haelfte: 1 }), all.slice(0, HALF_TRACKS));
  assert.deepEqual(scopeOf({ haelfte: 2 }), all.slice(HALF_TRACKS));
  assert.deepEqual(scopeOf({}), all);
});

test('a riser block is named by any of its tracks or by haelfte', () => {
  for (const track of all) assert.equal(halfOf({ track }), track <= 4 ? 1 : 2);
  assert.equal(halfOf({ haelfte: 1 }), 1);
  assert.equal(halfOf({ haelfte: 2 }), 2);
  refusal(() => halfOf({}), /track: integer 1\.\.8/);
  refusal(() => halfOf({ track: 1, haelfte: 1 }), /haelfte cannot be combined with track/);
  refusal(() => halfOf({ haelfte: 3 }), /haelfte: integer 1\.\.2/);
});

test('out of range and incomplete addresses are refused', () => {
  for (const track of [0, 9, 1.5, '1', null]) {
    refusal(() => oneTrackOf({ track }), /track: integer 1\.\.8/);
    refusal(() => scopeOf({ track }), /track: integer 1\.\.8/);
  }
  for (const haelfte of [0, 3, '1', null]) refusal(() => scopeOf({ haelfte }), /haelfte: integer 1\.\.2/);
  refusal(() => scopeOf({ track: 2, haelfte: 1 }), /haelfte cannot be combined with track/);
  refusal(() => oneTrackOf({}), /track: integer 1\.\.8/);
});
