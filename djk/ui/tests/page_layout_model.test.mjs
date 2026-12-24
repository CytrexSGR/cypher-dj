// The page model (page_layout.js): fields with their grid cells, banks, the shown bank, the field of each place, the chips of the hidden banks,
// the player band, the colour of each place and the side columns. Pure functions over the pult table: today's table and the phase 3 target table.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as heute from '../public/pult.js';
import { seitenModell, feldVonPlatz, platzeImFeld, banksTasten, chipsVersteckt, seitenSpalten, bandPlaetze, platzFarbe, platzKoerperFarbe, gewaehlteBank } from '../public/page_layout.js';
import { zielPult } from '../check/target_pult.mjs';

test("today's table gives two banks, a band of the loop player place and the side columns of the first bank", () => {
  const m = seitenModell(heute);
  assert.deepEqual(m.banks, [[1, 2, 3, 4], [5, 6, 7, 8]]);
  assert.deepEqual(chipsVersteckt(m, 0).map((c) => c.id), ['E', 'F', 'G', 'H']);
  assert.deepEqual(bandPlaetze(m), [9]);
  assert.deepEqual(seitenSpalten(m, 0), { l: [1, 3], r: [2, 4] });
  assert.deepEqual(seitenSpalten(m, 1), { l: [5, 7], r: [6, 8] });
  assert.equal(banksTasten(m, 0).length, 2);
});

test('a field knows its side, row and the grid cells of its head, body and strip', () => {
  const m = seitenModell(heute);
  assert.deepEqual(m.fields.map((f) => [f.side, f.row]), [['l', 1], ['r', 1], ['l', 2], ['r', 2]]);
  const [f1, f2, f3] = m.fields;
  assert.deepEqual(f1.head, { column: 1, row: 2 });
  assert.deepEqual(f1.body, { column: 1, row: 3 });
  assert.deepEqual(f1.strip, { column: 2, row: 2, span: 2 });
  assert.deepEqual(f2.strip, { column: 4, row: 2, span: 2 });
  assert.deepEqual(f2.head, { column: 5, row: 2 });
  assert.deepEqual(f3.head, { column: 1, row: 4 });
  assert.deepEqual(f3.strip, { column: 2, row: 4, span: 2 });
});

test('the colour of a place and of its body come from the table', () => {
  const m = seitenModell(heute);
  assert.deepEqual([1, 2, 3, 4].map((n) => platzFarbe(m, n)), ['var(--a)', 'var(--b)', 'var(--l1)', 'var(--l2)']);
  assert.deepEqual([1, 2, 3, 4].map((n) => platzKoerperFarbe(m, n)), ['var(--a)', 'var(--b)', 'var(--d3)', 'var(--d3)']);
  assert.equal(platzFarbe(m, 9), 'var(--pl)');
  assert.equal(platzFarbe(m, 10), null);
});

test('the shown bank comes from the stored key and falls back to the first bank', () => {
  const m = seitenModell(heute);
  assert.equal(gewaehlteBank(m, null), 0);
  assert.equal(gewaehlteBank(m, '0'), 0);
  assert.equal(gewaehlteBank(m, '7'), 0);
  assert.equal(gewaehlteBank(m, 'x'), 0);
});

test('the target table gives two banks, a band and the colours by place', async () => {
  const t = await zielPult();
  const m = seitenModell(t);
  assert.deepEqual(m.banks, [[1, 2, 3, 4], [5, 6, 7, 8]]);
  assert.deepEqual(bandPlaetze(m), [9]);
  assert.deepEqual([5, 6, 7, 8, 9].map((n) => platzFarbe(m, n)), ['var(--p5)', 'var(--p6)', 'var(--p7)', 'var(--p8)', 'var(--pl)']);
  assert.equal(platzKoerperFarbe(m, 5), 'var(--p5)');
  assert.equal(platzKoerperFarbe(m, 3), 'var(--d3)');
});

test('with bank 2 shown, E sits in field 1 and the chips are A to D', async () => {
  const m = seitenModell(await zielPult());
  assert.equal(feldVonPlatz(m, 1, 5).nr, 1);
  assert.equal(feldVonPlatz(m, 1, 8).nr, 4);
  assert.equal(feldVonPlatz(m, 1, 1), null);
  assert.equal(feldVonPlatz(m, 0, 1).nr, 1);
  assert.deepEqual(platzeImFeld(m, 1), [5, 6, 7, 8]);
  assert.deepEqual(seitenSpalten(m, 1), { l: [5, 7], r: [6, 8] });
  assert.deepEqual(chipsVersteckt(m, 1).map((c) => [c.platz, c.id, c.farbe]), [[1, 'A', 'var(--a)'], [2, 'B', 'var(--b)'], [3, 'C', 'var(--l1)'], [4, 'D', 'var(--l2)']]);
  assert.deepEqual(chipsVersteckt(m, 0).map((c) => c.id), ['E', 'F', 'G', 'H']);
});

test('the bank keys name the first and the last place of each bank and tell which one is shown', async () => {
  const m = seitenModell(await zielPult());
  assert.deepEqual(banksTasten(m, 1).map((k) => [k.bank, k.text, k.an]), [[0, 'A - D', false], [1, 'E - H', true]]);
  assert.equal(gewaehlteBank(m, '1'), 1);
  assert.equal(gewaehlteBank(m, '2'), 0);
});
