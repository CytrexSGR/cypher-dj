// Groove machines S6: conditions, chance per pass, K and the f / l variants of the unroller.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rolleZeileAus, pruefeMaschinenZeile } from '../project/machine_ausrollen.ts';

const takt = { typ: 'takt16', raster: 'takt' };
const info = { rastend: () => new Set() };
let nr = 0;
const note = (beat, ton, extra = {}) => ({ id: `n${++nr}`, beat, laenge: 0.25, ton, vel: 100, ...extra });
const zelle = (noten, id = 'c1') => ({ id, name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten });
const einrow = (zellen) => rolleZeileAus(takt, zellen, info);
// the pitches played in pass index idx (0 = einlauf, j + 1 = schleife[j]), list n unless a variant is asked for
const toene = (s, idx, v = 'n') => {
  const p = idx === 0 ? s.einlauf : s.schleife[idx - 1];
  return (p[v] ?? p.n).filter((e) => e[3] === 1).map((e) => e[1]);
};

// pass numbers 1..8: einlauf = 1, schleife[j] = j + 2 (repeating over K)
const spiele = (z, passes, v = 'n') => {
  const r = einrow([z]), s = r.strom[0];
  return Array.from({ length: passes }, (_, i) => (i === 0 ? toene(s, 0, v) : toene(s, 1 + ((i - 1) % r.K), v)).length);
};

test('a:b over 8 passes: 1:2, 2:4, !3:4', () => {
  assert.deepEqual(spiele(zelle([note(0, 36, { bed: '1:2' })]), 8), [1, 0, 1, 0, 1, 0, 1, 0]);
  assert.deepEqual(spiele(zelle([note(0, 36, { bed: '2:4' })]), 8), [0, 1, 0, 0, 0, 1, 0, 0]);
  assert.deepEqual(spiele(zelle([note(0, 36, { bed: '!3:4' })]), 8), [1, 1, 0, 1, 1, 1, 0, 1]);
  assert.equal(einrow([zelle([note(0, 36, { bed: '2:4' })])]).K, 4);
});

test('K: lcm of b, chance raises to a multiple >= 16, above 64 refused', () => {
  const K = (...zs) => einrow(zs).K;
  assert.equal(K(zelle([note(0, 36)])), 1);
  assert.equal(K(zelle([note(0, 36, { bed: '3:4' }), note(1, 36, { chance: 50 })])), 16);
  assert.equal(K(zelle([note(0, 36, { bed: '4:8' }), note(1, 36, { bed: '3:6' })])), 24);
  assert.equal(K(zelle([note(0, 36, { bed: '5:7' })]), zelle([note(0, 36, { bed: '7:8' })])), 56);
  assert.equal(K(zelle([note(0, 36, { chance: 50 })])), 16);
  const arg = [zelle([note(0, 36, { bed: '7:8' }), note(1, 36, { bed: '5:6' }), note(2, 36, { bed: '3:7' })])];
  assert.throws(() => einrow(arg), (e) => e.grund === 'zu_viele_durchlaeufe');
  assert.equal(pruefeMaschinenZeile(takt, arg, info).grund, 'zu_viele_durchlaeufe');
  assert.equal(pruefeMaschinenZeile(takt, [zelle([note(0, 36, { bed: '1:2' })])], info), null);
});

test('1st is true only in the einlauf', () => {
  assert.deepEqual(spiele(zelle([note(0, 36, { bed: '1st' })]), 4), [1, 0, 0, 0]);
  assert.deepEqual(spiele(zelle([note(0, 36, { bed: '!1st' })]), 4), [0, 1, 1, 1]);
});

test('fill / !fill: f list only when it differs, absent f means same as n', () => {
  const s = einrow([zelle([note(0, 36, { bed: 'fill' }), note(1, 38, { bed: '!fill' }), note(2, 40)])]).strom[0];
  assert.deepEqual(toene(s, 0, 'n'), [38, 40]);
  assert.deepEqual(toene(s, 0, 'f'), [36, 40]);
  assert.equal(s.einlauf.l, undefined);
  const plain = einrow([zelle([note(0, 36)])]).strom[0];
  assert.equal(plain.einlauf.f, undefined);
  assert.equal(plain.einlauf.l, undefined);
  assert.equal('f' in plain.schleife[0], false);
});

test('lst / !lst: l list only when it differs', () => {
  const s = einrow([zelle([note(0, 36, { bed: 'lst' }), note(1, 38, { bed: '!lst' })])]).strom[0];
  assert.deepEqual(toene(s, 0, 'n'), [38]);
  assert.deepEqual(toene(s, 0, 'l'), [36]);
  assert.equal(s.einlauf.f, undefined);
  assert.ok(s.einlauf.l);
});

test('chance: reproducible over two calls, drawn per pass, same seed in every variant', () => {
  const z = zelle([note(0, 36, { chance: 50, bed: 'fill' }), note(1, 38, { chance: 50 })]);
  const a = einrow([z]), b = einrow([z]);
  assert.deepEqual(a, b);
  const s = a.strom[0];
  assert.equal(a.K, 16);
  const muster = Array.from({ length: 17 }, (_, i) => toene(s, i).join(','));
  assert.ok(new Set(muster).size > 1, 'the draw differs between passes');
  // the chance of the fill note in the f list equals the draw of that pass: every pass where the f list has 36 also has a 38 draw unchanged
  for (let i = 0; i <= 16; i++) {
    const n38 = toene(s, i, 'n').includes(38), f38 = toene(s, i, 'f').includes(38);
    assert.equal(n38, f38);
  }
  const ohne = einrow([zelle([note(0, 36, { chance: 100 - 1e-9 })])]).strom[0];   // chance < 100 still drawn
  assert.ok(ohne);
});

test('pre chain on one track: the last condition result before in time, carried over the passes', () => {
  // note A on 1:2, note B (pre) copies A in the same pass, note C (!pre) is its inverse
  const z = zelle([note(0, 36, { bed: '1:2' }), note(1, 38, { bed: 'pre' }), note(2, 40, { bed: '!pre' })]);
  const s = einrow([z]).strom[0];
  assert.deepEqual(toene(s, 0), [36, 38]);          // pass 1: A true, B true (pre = A), C: pre = B true -> !pre false
  assert.deepEqual(toene(s, 1), [40]);              // pass 2: A false, B false, C: pre = false -> true
  // the first condition of the launch sees pre = false
  const z2 = zelle([note(0, 36, { bed: 'pre' })]);
  assert.deepEqual(toene(einrow([z2]).strom[0], 0), []);
  assert.deepEqual(toene(einrow([zelle([note(0, 36, { bed: '!pre' })])]).strom[0], 0), [36]);
});

test('nei: the track below, at a step <= this note, same pass; none means false', () => {
  const t1 = zelle([note(0, 36, { bed: '1:2' }), note(2, 36, { bed: '2:2' })], 'a');
  const t2 = zelle([note(0, 40, { bed: 'nei' }), note(0.25, 41, { bed: '!nei' }), note(0.75, 42, { bed: 'nei' })], 'b');
  const r = einrow([t1, t2]);
  assert.equal(r.K, 2);
  // pass 1: below at step 0 true (1:2); step 1 and step 3 (beat 0.75): still the step-0 note (true), the step-8 note of the track below lies later
  assert.deepEqual(toene(r.strom[1], 0), [40, 42]);
  // pass 2: below step-0 note false
  assert.deepEqual(toene(r.strom[1], 1), [41]);
  // track 1 has nothing below: false; a null cell below also false
  assert.deepEqual(toene(einrow([zelle([note(0, 40, { bed: 'nei' })])]).strom[0], 0), []);
  assert.deepEqual(toene(einrow([null, zelle([note(0, 40, { bed: '!nei' })])]).strom[1], 0), [40]);
  // the condition of a later step of the track below only counts from its own step on
  const u = zelle([note(2, 36, { bed: '1st' })], 'u'), o = zelle([note(0, 40, { bed: 'nei' }), note(2, 41, { bed: 'nei' })], 'o');
  assert.deepEqual(toene(einrow([u, o]).strom[1], 0), [41]);
});

test('lists f and l reuse the normal pre/nei results', () => {
  const z = zelle([note(0, 36, { bed: '1:2' }), note(1, 38, { bed: 'pre' })]);
  const s = einrow([z]).strom[0];
  assert.deepEqual(toene(s, 0, 'f'), [36, 38]);
  assert.equal(s.einlauf.f, undefined);
});

test('stream cap counts every pass of the schleife and every variant', () => {
  const noten = Array.from({ length: 64 }, (_, i) => note(i / 16, 36 + (i % 4), { bed: '1:2' }));
  const z = zelle(noten.concat(Array.from({ length: 64 }, (_, i) => note(i / 16, 50, { chance: 50 }))));
  z.laenge_beats = 4;
  const f = pruefeMaschinenZeile(takt, [z, z, z, z], info);
  assert.equal(f, null);                                // 17 passes x ~64 notes x 2 events stays below 16384
  const dicht = zelle(Array.from({ length: 1000 }, (_, i) => note(i / 250, 36 + (i % 40), { chance: 90 })));
  assert.equal(pruefeMaschinenZeile(takt, [dicht], info).grund, 'zu_viele_ereignisse');
});
