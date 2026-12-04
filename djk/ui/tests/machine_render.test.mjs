// Machine offline render task 6 (spec R1): startKette, the pure rule that turns the running pattern or chain into launch data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startKette, VORGABE_MUSTER } from '../project/machine_render.ts';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';

const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const gruppeVon = (p) => p.gruppen.find((g) => g.maschine);
const spuren = (p) => p.spuren.filter((s) => s.ausgang?.id === gruppeVon(p).id);
const Z = (beats = 4) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: beats, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] });
// a module with an RB-338 whose slots 1..3 hold a cell of 4 beats each (slot 3: `drei` beats when given)
function modul(drei = 4) {
  let p = neuesProjekt('m'); p.werkbank = { schema: 1 };
  p = lauf(p, { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  const sid = spuren(p)[0].id;
  for (const [slot, b] of [[1, 4], [2, 4], [3, drei]]) p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: sid, slot, zelle: Z(b) });
  return p;
}

test('no running state: pattern 1, a single run', () => {
  assert.deepEqual(startKette(modul()), { laeufe: [[VORGABE_MUSTER, 0]], periode: 0 });
  assert.deepEqual(startKette(modul(), null), { laeufe: [[1, 0]], periode: 0 });
});

test('a running pattern is launched as that pattern; an invalid number falls back to pattern 1', () => {
  assert.deepEqual(startKette(modul(), { muster: 2 }), { laeufe: [[2, 0]], periode: 0 });
  assert.deepEqual(startKette(modul(), { muster: 17 }), { laeufe: [[1, 0]], periode: 0 });
});

test('chain [1,1,2] at pos 0 with passes of 4 beats: runs [[1,0],[2,8]], period 12', () => {
  assert.deepEqual(startKette(modul(), { kette: [1, 1, 2], pos: 0 }), { laeufe: [[1, 0], [2, 8]], periode: 12 });
  assert.deepEqual(startKette(modul(), { kette: [1, 1, 2] }), { laeufe: [[1, 0], [2, 8]], periode: 12 });
});

test('a chain at pos 1 starts with that entry and wraps to the rest', () => {
  assert.deepEqual(startKette(modul(), { kette: [1, 2, 3], pos: 1 }), { laeufe: [[2, 0], [3, 4], [1, 8]], periode: 12 });
  assert.deepEqual(startKette(modul(), { kette: [1, 2, 3], pos: 2 }), { laeufe: [[3, 0], [1, 4], [2, 8]], periode: 12 });
});

test('offsets use the pass length of each pattern', () => {
  assert.deepEqual(startKette(modul(8), { kette: [1, 3, 2] }), { laeufe: [[1, 0], [3, 4], [2, 12]], periode: 16 });
});

test('a one-run chain is a plain loop of that pattern; bad chains fall back to pattern 1', () => {
  assert.deepEqual(startKette(modul(), { kette: [2, 2] }), { laeufe: [[2, 0]], periode: 0 });
  assert.deepEqual(startKette(modul(), { kette: [] }), { laeufe: [[1, 0]], periode: 0 });
  assert.deepEqual(startKette(modul(), { kette: [0, 40, 1.5] }), { laeufe: [[1, 0]], periode: 0 });
  assert.deepEqual(startKette(modul(), { kette: [1, 2], pos: 9 }), { laeufe: [[1, 0], [2, 4]], periode: 8 });
});

test('not a module with a machine: null', () => {
  assert.equal(startKette(neuesProjekt('x'), { kette: [1, 2] }), null);
  const m = neuesProjekt('m'); m.werkbank = { schema: 1 };
  assert.equal(startKette(m, { kette: [1, 2] }), null);
});
