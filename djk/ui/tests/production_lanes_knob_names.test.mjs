// The automation menu names the knobs of a device as the device does, and offers only the knobs it has (acceptance finding PROD-3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freieZiele, freieZieleStrang, setzeKettenZiele, zielLabel } from '../public/production/lanes.js';
import { merkeGraphKnoepfe } from '../public/production/inserts.js';

const fx = { id: 'i1', art: 'bk', slot: 1, an: true, werte: {}, graph: 'pl-mangler' };
const spur = { id: 's1', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'pl-stab', parameter: {} }, inserts: [fx] };
const knobs = (ziele) => ziele.filter((z) => z.startsWith('geraet.'));
const effects = (ziele) => ziele.filter((z) => z.startsWith('insert.'));

test('while the knob names are not loaded every knob is offered; once loaded only those of the graph, by name', () => {
  setzeKettenZiele({ spuren: [spur] });
  assert.equal(knobs(freieZiele(spur)).length, 64);
  assert.equal(zielLabel('insert.i1.k7', spur), 'Fx 1 · Knob 7');
  merkeGraphKnoepfe('pl-stab', { 1: 'Chord', 2: 'Cutoff', 4: 'Decay' });
  merkeGraphKnoepfe('pl-mangler', { 1: 'Action', 7: 'Mix' });
  assert.deepEqual(knobs(freieZiele(spur)), ['geraet.k1', 'geraet.k2', 'geraet.k4']);
  assert.deepEqual(effects(freieZiele(spur)), ['insert.i1.k1', 'insert.i1.k7']);
  assert.deepEqual(freieZiele(spur).filter((z) => /geraet|insert/.test(z)).map((z) => zielLabel(z, spur)),
    ['Chord', 'Cutoff', 'Decay', 'Action · Fx 1', 'Mix · Fx 1']);
  assert.equal(zielLabel('insert.i1.k7', spur), 'Mix · Fx 1', 'the table built before the names arrived reads them too');
});

test('a graph without knob names keeps its first eight; a lane on a knob that is not offered keeps its label', () => {
  merkeGraphKnoepfe('pl-bare', {});
  const ret = { inserts: [{ ...fx, graph: 'pl-bare' }] };
  assert.deepEqual(freieZieleStrang(ret), [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `insert.i1.k${n}`));
  assert.equal(zielLabel('geraet.k22', spur), 'Knob 22');
});
