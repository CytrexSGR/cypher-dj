// F3 T2: hand_places.ts is the hand's one door to the generated console lists. Every value is pinned as a literal, checked by hand against
// contract/pult.json: eight places A to H (deck A B, pad C D, module E to H) and the fixed loop player place L.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../hand_places.ts';
import { pultDeckPlaces, pultPadPlaces } from '../../contract/pult.ts';

test('counts and strips', () => {
  assert.deepEqual([P.PLACES, P.BUSSES, P.SENDS, P.STREAMS], [9, 4, 4, 16]);
  assert.deepEqual([P.ARR_TRACKS, P.GROUPS, P.ARR_RETURNS, P.MACHINE_PLACES], [128, 16, 8, 8]);
  assert.deepEqual([...P.PLACE_STRIPS], ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1']);
  assert.deepEqual([...P.PLACE_LETTERS], ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'L']);
  assert.deepEqual([...P.PLACE_NUMBERS], [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual([...P.PLAYER_NUMBERS], [1, 2, 3, 4]);
  assert.deepEqual([...P.DECK_PLACE_PLAYERS], [1, 2]);
  assert.deepEqual([...P.PAD_NUMBERS], [1, 2]);
  assert.deepEqual([...P.BUS_PATHS], ['bus/1', 'bus/2', 'bus/3', 'bus/4']);
  assert.deepEqual([...P.BUS_NUMBERS], [1, 2, 3, 4]);
  assert.deepEqual([...P.SEND_PATHS], ['fx/1', 'fx/2', 'fx/3', 'fx/4']);
  assert.deepEqual([...P.SEND_NUMBERS], [1, 2, 3, 4]);
});

test('streams and inputs', () => {
  assert.deepEqual([...P.STREAM_NUMBERS], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  assert.deepEqual([...P.GRAPH_STREAMS], [2, 3, 5, 6, 7, 9, 10]);
  assert.deepEqual([...P.BK_STREAMS], [5, 6, 7, 9, 10]);
  assert.deepEqual(P.streamsOfKind('instrument'), [2, 3]);
  assert.deepEqual(P.streamsOfKind('kit'), [1]);
  assert.deepEqual([...P.STUDIO_STREAMS], [1, 2, 3]);
  assert.deepEqual([...P.STUDIO_INSTRUMENT_STREAMS], [2, 3]);
  assert.deepEqual([...P.INPUT_PAIR_NUMBERS], [1, 2, 3, 4]);
  assert.equal(P.INTERNAL_INPUTS.join('|'), 'erz/1|erz/2|erz/3|erz/5|erz/6|erz/7|pad/1|pad/2|deck/1|deck/2|place/5|place/6|place/7|place/8|loops/1');
});

test('kinds and re-exports', () => {
  assert.deepEqual(P.stripsOfKind('pad'), ['pad/1', 'pad/2']);
  assert.deepEqual(P.lettersOfKind('pad'), ['C', 'D']);
  assert.deepEqual(P.stripsOfKind('deck'), ['deck/1', 'deck/2']);
  assert.deepEqual(P.lettersOfKind('deck'), ['A', 'B']);
  assert.equal(P.isPlace(4), true);
  assert.equal(P.isPlace(9), true);
  assert.equal(P.isPlace(10), false);
  assert.deepEqual(P.lettersOfKind('module'), ['E', 'F', 'G', 'H']);
  assert.deepEqual(P.lettersOfKind('loops'), ['L']);
  assert.deepEqual([...P.PLAYER_PLACE_NUMBERS], [...pultDeckPlaces, ...pultPadPlaces]);
  assert.equal(P.isPlace(2.5), false);
  assert.equal(P.isPlace(0), false);
  assert.equal(P.isPlayer(3), true);
  assert.equal(P.isPlayer('3'), false);
  assert.equal(typeof P.stripOfPlace, 'function');
  assert.equal(typeof P.kindOfPlace, 'function');
  assert.equal(typeof P.placeOfPad, 'function');
  assert.equal(typeof P.padIndex, 'function');
  assert.equal(typeof P.playerOfPlace, 'function');
  assert.equal(P.numberPattern(1, 8), '[1-8]');
  assert.equal(P.listPattern(P.SEND_NUMBERS), '[1-4]');
});

test('text pieces', () => {
  const strips = 'deck/1, deck/2, pad/1, pad/2, place/5, place/6, place/7, place/8, loops/1';
  assert.equal(P.STRIPS_LIST, strips);
  assert.equal(P.STRIPS_ALT, 'deck/1|2, pad/1|2, place/5|6|7|8, loops/1');
  assert.equal(P.LETTERS_TO, 'A to L');
  assert.equal(P.LETTERS_DOTS, 'A..L');
  assert.equal(P.LETTER_STRIP_MAP, 'A deck/1, B deck/2, C pad/1, D pad/2, E place/5, F place/6, G place/7, H place/8, L loops/1');
  assert.equal(P.FREE_LETTERS_TO, 'A to H');
  assert.equal(P.FREE_STRIPS_LIST, 'deck/1, deck/2, pad/1, pad/2, place/5, place/6, place/7, place/8');
  assert.equal(P.PLAYER_LETTERS_OR, 'A, B, C or D');
  assert.equal(P.BUS_SPAN, 'bus/1..4');
  assert.equal(P.SEND_SPAN, 'fx/1..4');
  assert.equal(P.MIX_INDEX_TEXT, '0 off, 1..9 = the containers A..L = ' + strips + ', 10..13 = bus/1..4, 14 = master sum');
  assert.equal(P.MIX_INDEX_MAX, 14);
});

test('placeSlot offers the places with a player, as a fresh object', () => {
  assert.deepEqual(P.placeSlot(), {
    enum: ['A', 'B', 'C', 'D', 1, 2, 3, 4],
    description: 'place A, B, C or D, or 1, 2, 3 or 4 (A deck/1, B deck/2, C pad/1, D pad/2)',
  });
  assert.notEqual(P.placeSlot(), P.placeSlot());
  assert.notEqual(P.placeSlot().enum, P.placeSlot().enum);
});

test('text helpers', () => {
  assert.equal(P.span(['A'], ' to '), 'A');
  assert.equal(P.span(['A', 'B', 'D'], ' to '), 'A to D');
  assert.equal(P.orList(['x'], ' and '), 'x');
  assert.equal(P.orList(['a', 'b'], ' and '), 'a and b');
  assert.equal(P.orList(['a', 'b', 'c'], ' or '), 'a, b or c');
  assert.equal(P.pathGroups(['pad/1', 'pad/2', 'deck/1', 'deck/2'], ', ', 'span'), 'pad/1..2, deck/1..2');
  assert.equal(P.pathGroups(['pad/1'], ', ', 'alternatives'), 'pad/1');
  assert.equal(P.pathGroups(['bus/1', 'bus/3'], ', ', 'span'), 'bus/1|3');
});
