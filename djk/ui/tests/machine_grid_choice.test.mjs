// S-FEIN F3, grid_choice.js: the pure parts of the GRID choice (options with locks, the cell a choice writes) on RB-338 and LOWLINE cells.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gridOptionen, gridWechsel, GRID_TITEL } from '../public/maschine/grid_choice.js';
import { schritteAusZelle as rbLies } from '../public/maschine/rb_schritte.js';
import { schritteAusZelle as llLies } from '../public/maschine/lowline.js';

const noten = (beats, laenge = 0.0625) => beats.map((beat, i) => ({ id: `n${i}`, ton: 36 + i, vel: 100, beat, laenge }));
const z16 = (extra = {}) => ({ id: 'c', name: 'P', farbe: 0, art: 'midi', laenge_beats: 4, noten: noten([0, 0.5, 1.5]), ...extra });

test('options of a 1/16 cell: both free; of a 32-step cell: 1/32 locked with a reason', () => {
  assert.deepEqual(gridOptionen(z16()).map((o) => [o.wert, o.text, o.gesperrt]), [[0.25, '1/16', false], [0.125, '1/32', false]]);
  assert.deepEqual(gridOptionen(null).map((o) => o.gesperrt), [false, false], 'a missing cell is a 1/16 cell');
  const lang = gridOptionen(z16({ laenge_beats: 8 }));
  assert.equal(lang[0].gesperrt, false, 'the current one is never locked');
  assert.equal(lang[1].gesperrt, true); assert.match(lang[1].titel, /\S{5}/);
  assert.ok(GRID_TITEL.length > 10);
});

test('options of a 1/32 cell: the way back is locked while a note stands on an odd 1/32 step', () => {
  const frei = gridOptionen(z16({ schritt: 0.125, noten: noten([0, 0.25, 0.5]) }));
  assert.deepEqual(frei.map((o) => o.gesperrt), [false, false]);
  const gesperrt = gridOptionen(z16({ schritt: 0.125, noten: noten([0, 0.125]) }));
  assert.equal(gesperrt[0].gesperrt, true); assert.match(gesperrt[0].titel, /\S{5}/);
  assert.equal(gesperrt[1].gesperrt, false);
});

test('a foreign step is one more locked option, sorted by size', () => {
  const o = gridOptionen(z16({ schritt: 0.5 }));
  assert.deepEqual(o.map((x) => x.text), ['1/8', '1/16', '1/32']);
  assert.equal(o[0].gesperrt, true, 'the foreign one is shown, not chosen');
  assert.ok(o[1].gesperrt && o[2].gesperrt, 'from 1/8 neither of the two is a conversion');
  assert.equal(o[0].fremd, true);
  assert.equal(o[0].wert, 0.5);
});

test('gridWechsel: same step is nothing, a missing cell becomes an empty 4-beat cell, a refusal carries the reason', () => {
  assert.deepEqual(gridWechsel(z16(), 0.25), { gleich: true });
  assert.deepEqual(gridWechsel(null, 0.25), { gleich: true });
  const neu = gridWechsel(null, 0.125, 50, { name: 'P3', farbe: 2 });
  assert.deepEqual(neu.zelle, { name: 'P3', farbe: 2, art: 'midi', laenge_beats: 4, noten: [], schritt: 0.125 });
  const r = gridWechsel(z16({ laenge_beats: 8 }), 0.125);
  assert.equal(r.zelle, undefined); assert.equal(typeof r.grund, 'string');
  assert.equal(gridWechsel(z16(), 0.5).grund, 'schritt', 'no other step is chosen');
});

test('the time stays: refine then coarsen reads the same steps on RB-338 and on LOWLINE', () => {
  const z = z16({ noten: noten([0, 0.25, 0.5, 1.75], 0.125) });
  const fein = gridWechsel(z, 0.125).zelle;
  assert.equal(fein.schritt, 0.125); assert.equal(fein.laenge_beats, 4);
  assert.equal(rbLies(fein, 32).filter((s) => s.gate !== 'pause').length, 4);
  assert.equal(llLies(fein, 32).filter((s) => s.an).length, 4);
  const zurueck = gridWechsel(fein, 0.25).zelle;
  assert.equal('schritt' in zurueck, false);
  assert.deepEqual(zurueck.noten.map((n) => n.beat), z.noten.map((n) => n.beat));
  assert.deepEqual(rbLies(zurueck, 16).map((s) => s.gate), rbLies(z, 16).map((s) => s.gate));
  assert.deepEqual(llLies(zurueck, 16).map((s) => s.an), llLies(z, 16).map((s) => s.an));
});
