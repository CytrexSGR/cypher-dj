// Return fader lane on the page, T1 (pure): the "+ Lane" targets of a return start with the fader (Volume); the master and a group never get it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freieZieleReturn, freieZieleStrang, freieZieleGruppe, zielLabel } from '../public/production/lanes.js';

const EQ = [{ id: 'i1', art: 'eq' }];
const faderLane = { id: 'a1', ziel: 'fader', punkte: [{ beat: 0, wert: 0 }] };

test('freieZieleReturn: the fader comes first, then the chain targets of the return', () => {
  const r = { id: 'r1', inserts: EQ, automation: [] };
  const z = freieZieleReturn(r);
  assert.equal(z[0], 'fader');
  assert.ok(z.length > 1);
  assert.equal(z[1], 'pan', 'pan follows the fader');
  assert.deepEqual(freieZieleGruppe(r), ['fader', ...freieZieleStrang(r)], 'a group has the fader and the chain targets, no pan');
  assert.deepEqual(z.slice(2), freieZieleStrang(r));
  assert.equal(zielLabel('fader'), 'Volume');
});

test('freieZieleReturn: with a fader lane the fader is no longer offered (no target twice)', () => {
  const r = { id: 'r1', inserts: EQ, automation: [faderLane] };
  assert.deepEqual(freieZieleReturn(r), ['pan', ...freieZieleStrang(r)]);
  assert.ok(!freieZieleReturn(r).includes('fader'));
  const beide = { id: 'r1', inserts: EQ, automation: [faderLane, { id: 'a2', ziel: 'pan', punkte: [{ beat: 0, wert: 0 }] }] };
  assert.deepEqual(freieZieleReturn(beide), freieZieleStrang(beide), 'fader and pan lane: only the chain targets are left');
});

test('freieZieleReturn: a return without insert and rack still offers Volume; no return gives nothing', () => {
  assert.deepEqual(freieZieleReturn({ id: 'r2', inserts: [], automation: [] }), ['fader', 'pan']);
  assert.deepEqual(freieZieleReturn({ id: 'r2' }), ['fader', 'pan']);
  assert.deepEqual(freieZieleReturn(null), []);
  assert.deepEqual(freieZieleReturn(undefined), []);
});

test('master_ohne_volume: the model refuses a fader lane there, so the menu never offers it (a group takes it now)', () => {
  const m = { fader_db: 0, inserts: EQ, automation: [] }, g = { id: 'g1', nr: 1, name: 'G1', inserts: EQ, automation: [] };
  for (const strang of [m, { ...m, inserts: [] }]) assert.ok(!freieZieleStrang(strang).includes('fader'));
  for (const strang of [m, { ...m, inserts: [] }]) assert.ok(!freieZieleGruppe(strang).includes('fader'), 'the master has no id and shares the group entry point');
  for (const strang of [g, { ...g, inserts: [] }]) assert.ok(freieZieleGruppe(strang).includes('fader'));
  assert.ok(freieZieleStrang(m).length > 0, 'the chain targets of the master are untouched');
});
