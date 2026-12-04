// Machine S6.3a: windows and notes of the arrangement (pure functions).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ketteZuAbschnitten, fensterNoten } from '../project/machine_arrangement.ts';
import { rolleZeileAusTreffer } from '../project/machine_ausrollen.ts';

const takt = { typ: 'takt16', raster: 'takt' };
const rb = { typ: 'rb338', raster: 'takt' };
const info = (rast = []) => ({ rastend: () => new Set(rast) });
let nr = 0;
const note = (beat, laenge, ton, vel = 100, extra = {}) => ({ id: `n${++nr}`, beat, laenge, ton, vel, ...extra });
const zelle = (noten, extra = {}) => ({ id: `c${++nr}`, name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten, ...extra });
const spur = (id, belegung) => {
  const mzellen = Array(16).fill(null);
  for (const [slot, z] of Object.entries(belegung)) mzellen[slot - 1] = z;
  return { id, name: id, mzellen };
};
const sechzehntel = (ton = 36) => Array.from({ length: 16 }, (_, i) => note(i * 0.25, 0.25, ton));
const fenster = (m, spuren, kette, i = info()) => fensterNoten(m, spuren, ketteZuAbschnitten(m, spuren, kette), i);
const ton = (n) => n.map((x) => [x.beat, x.ton]);

test('chain [1] of a 16-step RB line: one window, 4 beats, 16 notes, loop_beats 4', () => {
  const r = fenster(rb, [spur('s1', { 1: zelle(sechzehntel()) })], [1]);
  assert.equal(r[0].fenster.length, 1);
  const f = r[0].fenster[0];
  assert.equal(f.laenge, 4);
  assert.equal(f.noten.length, 16);
  assert.equal(f.loop_beats, 4);
  assert.deepEqual(f.noten[1], { beat: 0.25, laenge: 0.25, ton: 36, vel: 100 });
});

test('chain [1, 1, 2] window starts 0, 4, 8 and patterns', () => {
  const sp = [spur('s1', { 1: zelle(sechzehntel()), 2: zelle([note(0, 1, 40)]) })];
  const f = fenster(takt, sp, [1, 1, 2])[0].fenster;
  assert.deepEqual(f.map((x) => x.start), [0, 4, 8]);
  assert.deepEqual(f.map((x) => x.muster), [1, 1, 2]);
});

test('argument_ungueltig for 0, 65 entries and numbers outside 1..16', () => {
  const sp = [spur('s1', {})];
  for (const k of [[], Array(65).fill(1), [0], [17], [1.5]]) {
    assert.throws(() => ketteZuAbschnitten(takt, sp, k), (e) => e.grund === 'argument_ungueltig');
  }
  assert.equal(ketteZuAbschnitten(takt, sp, Array(64).fill(1)).length, 64);
});

test('polymeter: 3-step track has 5 full passes and one cut pass, explicit notes', () => {
  const m = { ...takt, laenge_steps: 16 };
  const sp = [
    spur('s1', { 1: zelle([note(0, 0.25, 36), note(0.25, 0.25, 38), note(0.5, 0.25, 40)], { laenge_beats: 0.75 }) }),
    spur('s2', { 1: zelle([note(0, 0.25, 50)], { laenge_beats: 1 }) }),
  ];
  const [a, b] = fenster(m, sp, [1]);
  const fa = a.fenster[0];
  assert.equal(fa.loop_beats, undefined);
  // 5 full passes = 15 notes, the 6th pass starts at 3.75 and is cut at 4
  assert.equal(fa.noten.length, 16);
  assert.deepEqual(fa.noten.slice(-1).map((n) => [n.beat, n.ton, n.laenge]), [[3.75, 36, 0.25]]);
  assert.equal(b.fenster[0].loop_beats, 4 / 4);
  assert.equal(b.fenster[0].noten.length, 1);
});

test('1:2 cell over a 4-pass window alternates', () => {
  const z = zelle([note(0, 0.5, 36, 100, { bed: '1:2' }), note(0.5, 0.25, 38)], { laenge_beats: 1 });
  const sp = [spur('s1', { 1: z }), spur('s2', { 1: zelle([note(0, 1, 50)], { laenge_beats: 4 }) })];
  const f = fenster(takt, sp, [1])[0].fenster[0];
  assert.deepEqual(ton(f.noten), [[0, 36], [0.5, 38], [1.5, 38], [2, 36], [2.5, 38], [3.5, 38]]);
  assert.equal(f.loop_beats, undefined);
});

test('lst note appears only in the last pass of each window', () => {
  const z = zelle([note(0, 0.25, 36, 100, { bed: 'lst' }), note(1, 0.25, 38)], { laenge_beats: 2 });
  const sp = [spur('s1', { 1: z }), spur('s2', { 1: zelle([note(0, 1, 50)], { laenge_beats: 4 }) })];
  const f = fenster(takt, sp, [1, 1])[0].fenster;
  for (const w of f) assert.deepEqual(w.noten.filter((n) => n.ton === 36).map((n) => n.beat), [2]);
});

test('fill ranges switch passes to f at their start', () => {
  const z = zelle([note(0, 0.25, 36, 100, { bed: '!fill' }), note(0, 0.25, 40, 100, { bed: 'fill' })], { laenge_beats: 1 });
  const m = takt, sp = [spur('s1', { 1: z })];
  const ab = [{ muster: 1, beats: 4, fill: [[1.5, 3.2]] }];
  const f = fensterNoten(m, sp, ab, info())[0].fenster[0];
  // passes start at 0,1,2,3; fill at pass start 2 and 3? 3 < 3.2 yes; pass 4 is the last (l, fill off)
  const um = (t) => f.noten.filter((n) => n.ton === t).map((n) => n.beat);
  assert.deepEqual(um(40), [2]);
  assert.deepEqual(um(36), [0, 1, 3]);
});

test('chance per pass equals the stream (hit list compared with rolleZeileAusTreffer)', () => {
  const z = zelle(Array.from({ length: 8 }, (_, i) => note(i * 0.5, 0.25, 36 + i, 100, { chance: 0.5 })), { laenge_beats: 4 });
  const m = takt, sp = [spur('s1', { 1: z })], i = info();
  const f = fenster(m, sp, [1, 1], i)[0].fenster;
  const s = rolleZeileAusTreffer(m, [z], { ...i, slot: 1, spurNamen: ['s1'] }).spuren[0];
  const erwartet = (p) => p.n.map((h) => [h.beat, h.ton]);
  assert.deepEqual(f[0].noten.map((n) => [n.beat, n.ton]), erwartet(s.einlauf.l ?? s.einlauf));
  assert.ok(f[0].noten.length < 8);
});

test('chance varies by pass: compared with the stream for a 2-pass window', () => {
  const z = zelle(Array.from({ length: 8 }, (_, i) => note(i * 0.25, 0.25, 36 + i, 100, { chance: 0.5 })), { laenge_beats: 2 });
  const m = takt, i = info();
  const f = fenster(m, [spur('s1', { 1: z })], [1], i)[0].fenster[0];
  const s = rolleZeileAusTreffer(m, [z], { ...i, slot: 1, spurNamen: ['s1'] }).spuren[0];
  const p2 = (s.schleife[0] ?? s.einlauf);
  const erw = [...s.einlauf.n.map((h) => [h.beat, h.ton]), ...(p2.l ?? p2.n).map((h) => [h.beat + 2, h.ton])];
  assert.deepEqual(f.noten.map((n) => [n.beat, n.ton]), erw);
});

test('empty row: silent window of 4 beats; laenge_steps rows take laenge_steps * 0.25', () => {
  const sp = [spur('s1', { 2: zelle([note(0, 1, 36)]) })];
  const f = fenster(takt, sp, [1, 2])[0].fenster;
  assert.deepEqual(f.map((w) => [w.start, w.laenge, w.noten.length]), [[0, 4, 0], [4, 4, 1]]);
  const g = fenster({ ...takt, laenge_steps: 12 }, sp, [1, 1])[0].fenster;
  assert.deepEqual(g.map((w) => [w.start, w.laenge]), [[0, 3], [3, 3]]);
});

test('tempo_faktor 2 doubles the pass count', () => {
  const z = zelle([note(0, 0.25, 36), note(1, 0.25, 38)], { laenge_beats: 4, tempo_faktor: 2 });
  const sp = [spur('s1', { 1: z }), spur('s2', { 1: zelle([note(0, 0.25, 40)], { laenge_beats: 4 }) })];
  const [a, b] = fenster(takt, sp, [1]);
  // master = 4 (s2), s1 passes of 2 beats: equal passes -> compressed, loop_beats 2
  assert.equal(a.fenster[0].loop_beats, 2);
  assert.equal(a.fenster[0].noten.length, 2);
  assert.equal(b.fenster[0].loop_beats, 4);
  const m = { ...takt, laenge_steps: 16 };
  const x = fenster(m, [spur('s1', { 1: zelle([note(0, 0.25, 36)], { laenge_beats: 4, tempo_faktor: 2}) })], [1])[0].fenster[0];
  assert.equal(x.loop_beats, 2);
});

test('RB-338 slide overlap preserved, TAKT cut at the next start', () => {
  const z = zelle([note(0, 1, 36), note(0.5, 0.5, 40)], { laenge_beats: 4 });
  const r = fenster(rb, [spur('s1', { 1: z })], [1])[0].fenster[0];
  assert.deepEqual(r.noten.slice(0, 2).map((n) => [n.beat, n.laenge, n.ton]), [[0, 1, 36], [0.5, 0.5, 40]]);
  const t = fenster(takt, [spur('s1', { 1: z })], [1])[0].fenster[0];
  assert.deepEqual(t.noten.slice(0, 2).map((n) => [n.beat, n.laenge]), [[0, 0.5], [0.5, 0.5]]);
});

test('hits are cut at the window end and locks are kept per hit', () => {
  const z = zelle([note(0, 8, 36), note(2, 0.5, 36)], { laenge_beats: 4, huellkurven: [{ ziel: 'geraet.k42', punkte: [{ beat: 0, wert: 0 }, { beat: 4, wert: 1 }] }] });
  const f = fenster(takt, [spur('s1', { 1: z })], [1], info([41]))[0].fenster[0];
  assert.ok(f.noten.every((n) => n.beat + n.laenge <= 4 + 1e-9));
  assert.deepEqual(f.sperr.get(41), [[0, 0], [2, 0.5]]);
});

test('RB-338 same-pitch overlap is trimmed to the next start (retrigger); an overlap into another pitch stays (slide)', () => {
  const same = fenster(rb, [spur('s1', { 1: zelle([note(0, 0.3, 36), note(0.25, 0.5, 36)]) })], [1])[0].fenster[0].noten;
  assert.deepEqual(same.map((x) => [x.beat, x.laenge, x.ton]), [[0, 0.25, 36], [0.25, 0.5, 36]]);
  const other = fenster(rb, [spur('s1', { 1: zelle([note(0, 0.3, 36), note(0.25, 0.5, 40)]) })], [1])[0].fenster[0].noten;
  assert.deepEqual(other.map((x) => [x.beat, x.laenge, x.ton]), [[0, 0.3, 36], [0.25, 0.5, 40]]);
});
