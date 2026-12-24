// The page tables of places, letters and recording inputs come from pult.js (strand one-source-page, task T4).
// The values below are today's values: the test is green before and after the rewrite.
import test from 'node:test';
import assert from 'node:assert/strict';

test('BUCHSTABE: every place shows its letter', async () => {
  const { BUCHSTABE } = await import('../public/page_state.js');
  assert.deepEqual(BUCHSTABE, { 1: 'A', 2: 'B', 3: 'C', 4: 'D',5: 'E', 6: 'F', 7: 'G', 8: 'H', 9: 'L' });
});

test('LADE_DECKS and klasseLaden', async () => {
  const { LADE_DECKS, klasseLaden } = await import('../public/page_state.js');
  assert.deepEqual(LADE_DECKS, [1, 2, 3, 4]);
  assert.deepEqual([1, 2, 3, 4, 5].map(klasseLaden), ['a', 'b', 'c', 'd', undefined]);
});

test('recEingaenge lists the internal inputs in the order of the source, with their texts', async () => {
  const { recEingaenge } = await import('../public/kanaele.js');
  assert.deepEqual(recEingaenge(), [
    { wert: 'erz/1', text: 'erz/1' }, { wert: 'erz/2', text: 'erz/2' }, { wert: 'erz/3', text: 'erz/3' },
    { wert: 'erz/5', text: 'erz/5 (bk)' }, { wert: 'erz/6', text: 'erz/6 (bk)' }, { wert: 'erz/7', text: 'erz/7 (bk)' },
    { wert: 'pad/1', text: 'pad/1 (L1)' }, { wert: 'pad/2', text: 'pad/2 (L2)' },
    { wert: 'deck/1', text: 'deck/1 (A)' }, { wert: 'deck/2', text: 'deck/2 (B)' },
    ...[5, 6, 7, 8].map((n) => ({ wert: `place/${n}`, text: `place/${n} (${'ABCDEFGH'[n - 1]})` })), { wert: 'loops/1', text: 'loops/1 (L)' },
  ]);
});

test('CONTAINER ids are the place letters', async () => {
  const { CONTAINER } = await import('../public/kanaele.js');
  assert.deepEqual(CONTAINER.map((c) => c.id), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'L']);
});

test('the live view of SICHTEN shows the pad places and not the deck places', async () => {
  const { SICHTEN } = await import('../public/register_view.js');
  const live = SICHTEN.find((x) => x.id === 'live').module;
  assert.ok(live.includes('pad/1') && live.includes('pad/2'));
  assert.ok(!live.includes('deck/1'));
});

test('LADE_PLAETZE texts', async () => {
  const { LADE_PLAETZE } = await import('../public/browser/sektion_boxes.js');
  assert.deepEqual(LADE_PLAETZE.map((x) => x.text), ['LOAD A', 'LOAD B', 'LOAD C', 'LOAD D', 'LOAD E', 'LOAD F', 'LOAD G', 'LOAD H']);
  assert.deepEqual(LADE_PLAETZE.map((x) => x.platz), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('the place tables are tied to the source', async () => {
  const pult = await import('../public/pult.js');
  const { plaetzeAusLage } = await import('../public/slots.js');
  const alle = Array.from({ length: 9 }, () => ({}));
  assert.equal(plaetzeAusLage({ plaetze: alle }), alle);
  assert.equal(plaetzeAusLage({ plaetze: alle.slice(1) }), null);
  assert.equal(pult.pultPlaces, 9);
});
