// server_kopf.ts and server.ts take their players, strips and stream kinds from the pult module; the rewritten expressions are equal to the frozen ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BK_ZEILE, LAGE_KANALZUG, LAGE_FARBE, LAGE_SEND, OFFENE_DECKS, istOffenesDeck } from '../server_kopf.ts';
import { Oberflaeche } from '../server.ts';
import { pultPlayerNumbers } from '../../contract/pult.ts';
import { pathCorpus, assertSameMatches, frozen } from './support/regex_equivalence.mjs';

const CORPUS = pathCorpus(['bk/<n>', 'fader', 'trim', 'eq/tief', 'kill/hoch', 'filter', 'color/art', 'send/<n>', 'komp/an']);

test('the page server expressions match exactly what the frozen ones matched', () => {
  assertSameMatches(frozen('regex_t1.json', 'BK_ZEILE'), BK_ZEILE, CORPUS);
  assertSameMatches(frozen('regex_t1.json', 'LAGE_KANALZUG'), LAGE_KANALZUG, CORPUS);
  assertSameMatches(frozen('regex_t1.json', 'LAGE_FARBE'), LAGE_FARBE, CORPUS);
  assertSameMatches(frozen('regex_t1.json', 'LAGE_SEND'), LAGE_SEND, CORPUS);
});

test('OFFENE_DECKS are the players of the source', () => {
  assert.deepEqual([...OFFENE_DECKS], [...pultPlayerNumbers]);
  assert.deepEqual([...OFFENE_DECKS], [1, 2, 3, 4]);
});

test('istOffenesDeck is true exactly for the players', () => {
  const values = [0, 1, 2, 3, 4, 5, 1.5, '1', null, undefined, NaN, -1, 2.0];
  assert.deepEqual(values.filter((v) => istOffenesDeck(v)), [1, 2, 3, 4, 2.0]);
});

test('the fx assignment channels are the strips of the source', () => {
  assert.deepEqual([...Oberflaeche.FX_ZUWEISUNG_KANAL], ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1', 'master']);
  assert.deepEqual([...Oberflaeche.FX3_ZUWEISUNG_KANAL], ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1']);
});
