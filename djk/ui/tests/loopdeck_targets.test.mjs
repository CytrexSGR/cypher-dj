// The one load target of the loop rows (shared by LIBRARY > LOOPS and LIBRARY > BROWSE): which cell it is, what the target line says, what LOAD does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeZiel, ladeMeldung, zielLang, leerLauf } from '../public/loopdeck/model.js';

const zelle = (n, extra = {}) => ({ id: `z${n}`, name: `cell ${n}`, farbe: 1, art: 'loop', sha256: `sha${n}`, beats: 8, frames: 1000, ...extra });
const spur = (nr, zellen = [], lauf = {}) => ({ track: nr, name: `L${nr}`, zellen, lauf: { ...leerLauf(), ...lauf } });
const player = (spuren) => ({ raster: 'takt', tracks: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => spuren.find((s) => s.track === n) ?? spur(n)) });   // tracks are placed by their number
const voll = () => Array.from({ length: 8 }, (_, i) => zelle(i + 1));

test('words: loop player, track, row', () => {
  assert.equal(zielLang({ track: 5, zelle: 2 }), 'loop player, track 5, row 2');
});

test('no cell chosen: the first empty cell of the player, by track then row', () => {
  const z = ladeZiel(player([spur(1, [zelle(1), zelle(2)]), spur(2, [zelle(1)])]), null);
  assert.deepEqual([z.art, z.track, z.zelle, z.aus], ['laden', 1, 3, false]);
  assert.equal(z.text, 'Target: loop player, track 1, row 3: empty');
});

test('the first empty cell skips a full track, up to track 8', () => {
  assert.deepEqual([ladeZiel(player([spur(1, voll())]), null).track], [2]);
  const z = ladeZiel(player([1, 2, 3, 4, 5, 6, 7].map((n) => spur(n, voll()))), null);
  assert.deepEqual([z.track, z.zelle], [8, 1]);
});

test('without a player (no live project) the target is track 1, row 1', () => {
  const z = ladeZiel(null, null);
  assert.deepEqual([z.art, z.track, z.zelle], ['laden', 1, 1]);
});

test('a chosen empty cell is the target, on any of the eight tracks', () => {
  const z = ladeZiel(player([]), { track: 7, zelle: 5 });
  assert.deepEqual([z.art, z.track, z.zelle], ['laden', 7, 5]);
});

test('a choice outside the player is ignored', () => {
  for (const w of [{ track: 9, zelle: 1 }, { track: 1, zelle: 9 }, { track: 0, zelle: 1 }]) assert.deepEqual([ladeZiel(player([]), w).track, ladeZiel(player([]), w).zelle], [1, 1]);
});

test('a chosen occupied cell: LOAD replaces it and the line names what goes', () => {
  const z = ladeZiel(player([spur(2, [zelle(1), zelle(2), zelle(3)])]), { track: 2, zelle: 3 });
  assert.deepEqual([z.art, z.track, z.zelle, z.aus], ['ersetzen', 2, 3, false]);
  assert.equal(z.text, 'Target: loop player, track 2, row 3: holds "cell 3", LOAD replaces it');
});

test('the chosen cell plays: LOAD swaps in without a gap', () => {
  const z = ladeZiel(player([spur(1, [zelle(1), zelle(2)], { zelle: 2 })]), { track: 1, zelle: 2 });
  assert.equal(z.art, 'tausch');
  assert.equal(z.text, 'Target: loop player, track 1, row 2: playing, LOAD swaps in without a gap');
});

test('swap only when the cell really plays: another cell of the playing track, an orphaned run, a stop that waits and a silent track all replace', () => {
  const sonst = player([spur(1, [zelle(1), zelle(2)], { zelle: 2 })]);
  assert.equal(ladeZiel(sonst, { track: 1, zelle: 1 }).art, 'ersetzen', 'cell 1 does not play, cell 2 does');
  const orphan = player([spur(1, [zelle(1)], { zelle: 1, verwaist: true })]);
  assert.equal(ladeZiel(orphan, { track: 1, zelle: 1 }).art, 'ersetzen');
  const stopp = player([spur(1, [zelle(1)], { zelle: 1, wartend: { zelle: null, ab_beat: 8 } })]);
  assert.equal(ladeZiel(stopp, { track: 1, zelle: 1 }).art, 'ersetzen');
  const still = player([spur(1, [zelle(1)])]);
  assert.equal(ladeZiel(still, { track: 1, zelle: 1 }).art, 'ersetzen');
});

test('player full and nothing chosen: says so, LOAD is off', () => {
  const z = ladeZiel(player([1, 2, 3, 4, 5, 6, 7, 8].map((n) => spur(n, voll()))), null);
  assert.deepEqual([z.art, z.aus, z.text], ['voll', true, 'The loop player is full: click a cell to replace it']);
});

test('the confirmation says what happened', () => {
  const z = { track: 2, zelle: 3 };
  assert.equal(ladeMeldung('laden', z), 'Loaded into loop player, track 2, row 3');
  assert.equal(ladeMeldung('ersetzen', z), 'Replaced loop player, track 2, row 3');
  assert.equal(ladeMeldung('tausch', z), 'Swapped into loop player, track 2, row 3');
});
