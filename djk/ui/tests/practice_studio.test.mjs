// The studio behind the practice run (areas/practice/studio.ts) on a made-up page server: which places are free and what a refused load says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { practiceStudio } from '../areas/practice/studio.ts';
import { ProjFehler } from '../areas/proj/session_helpers.ts';

const EMPTY = { typ: 'leer' };
function studio(over = {}) {
  const projekt = { plaetze: Array.from({ length: 9 }, () => EMPTY) };
  return practiceStudio({ sende: () => 1, warteQuittung: async () => null, log: () => {} }, {
    view: () => ({ regler: {}, levels: {}, loopCells: () => [] }),
    machines: () => ({ stand: () => ({ j: {} }), modul: async () => { throw new ProjFehler(400, 'argument_ungueltig', { text: 'unknown graph kick' }); } }),
    live: () => ({ rev: 1, projekt }), deckLoaded: () => false, channelOpen: () => false, ...over,
  });
}

test('a place whose deck holds a track is not free, running or not', () => {
  assert.deepEqual(studio().freePlaces(), [1, 2, 3, 4, 5, 6, 7, 8]);
  const s = studio({ deckLoaded: (n) => n === 1 });
  assert.deepEqual(s.freePlaces(), [2, 3, 4, 5, 6, 7, 8]);
  assert.equal(s.trackOn(1), true);
  assert.equal(s.trackOn(2), false);
});

test('a refused load says why, not the code', async () => {
  assert.deepEqual(await studio().load(1, 'schranz-147'), { ok: false, text: 'unknown graph kick' });
});
