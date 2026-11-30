// The mock core keeps the restart state like the real one: the live stream compressor rows strom/<n>/komp/* are never stored and never restored
// (core_state.cpp strom_komp_zeile), every other changed row is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sichere, stelleWieder } from '../../contract/mock_core/state.mjs';
import { REGLER } from '../../contract/mock_core/contract.mjs';

const kern = (r) => ({ teile: [], r, generation: 1, anker: { sample: 0, mono_ns: '0' }, jetzt: 0, seq: 0, uhr: { sicher: () => ({}) }, befehle: new Map(),
  abos: new Map(), decks: {}, ki: null, leds: null, latenz: null, erz: null });

test('strom/<n>/komp/* rows are not in the saved state, a changed container row is', () => {
  const x = (pfad, wert) => [pfad, { wert, halter: 'frei', spur: 0, letzteHand: 0 }];
  assert.ok(REGLER.has('strom/3/komp/an') && REGLER.has('strom/16/komp/sc'));
  const K = kern(new Map([x('strom/3/komp/an', 1), x('strom/3/komp/ratio', 8), x('strom/2/bk/1', 0.9)]));
  const z = JSON.parse(sichere(K));
  assert.deepEqual(z.r.map(([p]) => p), ['strom/2/bk/1']);
});

test('a saved komp row from an older file is not restored', () => {
  const K = kern(new Map([['strom/3/komp/an', { wert: 0, halter: 'frei', spur: 0, letzteHand: 0 }]]));
  const text = JSON.stringify({ version: 1, generation: 1, anker: { sample: 0, mono_ns: '0' }, jetzt: 0, seq: 0, karte: { segmente: [] }, befehle: [], teile: [],
    abos: [], r: [['strom/3/komp/an', { wert: 1, halter: 'frei', spur: 0, letzteHand: 0 }]], decks: {}, hand: [], hs: [] });
  try { stelleWieder({ ...K, uhr: null, aus: () => {} }, text, { jetztNs: 0n }); } catch { /* the clock rebuild of this fake is not the point */ }
  assert.equal(K.r.get('strom/3/komp/an').wert, 0);
});
