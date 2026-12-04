// Machine S6.1: the hit lists of the unroller (rolleZeileAusTreffer) and masterBeats.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rolleZeileAus, rolleZeileAusTreffer, masterBeats } from '../project/machine_ausrollen.ts';

const takt = { typ: 'takt16', raster: 'takt' };
const rb = { typ: 'rb338', raster: 'takt' };
const info = (rast = []) => ({ rastend: () => new Set(rast) });
let nr = 0;
const note = (beat, laenge, ton, vel = 100, extra = {}) => ({ id: `n${++nr}`, beat, laenge, ton, vel, ...extra });
const zelle = (noten, extra = {}) => ({ id: 'c1', name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten, ...extra });
const treffer = (m, z, i = info()) => rolleZeileAusTreffer(m, [z], i).spuren[0];

test('RB-338 slide keeps the overlap into the next note', () => {
  const t = treffer(rb, zelle([note(0, 1, 36), note(0.5, 0.5, 40)])).einlauf.n;
  assert.deepEqual(t.map((h) => [h.beat, h.laenge, h.ton]), [[0, 1, 36], [0.5, 0.5, 40]]);
  assert.ok(t[0].laenge > t[1].beat - t[0].beat);
});

test('TAKT overlap is cut at the next start', () => {
  const t = treffer(takt, zelle([note(0, 1, 36), note(0.5, 0.5, 40)])).einlauf.n;
  assert.deepEqual(t.map((h) => [h.beat, h.laenge]), [[0, 0.5], [0.5, 0.5]]);
});

test('retrig rate 9 gives 4 hits with the velocities of the event path', () => {
  const z = zelle([note(0, 1, 40, 100, { retrig: { rate: 9, vfad: -64 } })]);
  const t = treffer(takt, z).einlauf.n;
  assert.equal(t.length, 4);
  const ev = rolleZeileAus(takt, [z], info()).strom[0].einlauf.n.filter((e) => e[3] === 1);
  assert.deepEqual(t.map((h) => h.vel), ev.map((e) => e[2]));
  assert.deepEqual(t.map((h) => h.beat), ev.map((e) => e[0]));
  assert.ok(t[3].vel < t[0].vel);
});

test('1:2 cell differs between einlauf and schleife[0]; f and l only when different', () => {
  const z = zelle([note(0, 0.5, 36, 100, { bed: '1:2' }), note(1, 0.5, 38)]);
  const r = rolleZeileAusTreffer(takt, [z], info());
  assert.equal(r.K, 2);
  const s = r.spuren[0];
  assert.deepEqual(s.einlauf.n.map((h) => h.ton), [36, 38]);
  assert.deepEqual(s.schleife[0].n.map((h) => h.ton), [38]);
  assert.equal(s.einlauf.f, undefined);
  assert.equal(s.einlauf.l, undefined);
  const zl = zelle([note(0, 0.5, 36, 100, { bed: 'lst' }), note(1, 0.5, 38)]);
  const sl = treffer(takt, zl);
  assert.deepEqual(sl.einlauf.n.map((h) => h.ton), [38]);
  assert.deepEqual(sl.einlauf.l.map((h) => h.ton), [36, 38]);
  assert.equal(sl.einlauf.f, undefined);
});

test('lock lanes appear as sperr pairs', () => {
  const z = zelle([note(0, 0.5, 36), note(2, 0.5, 36)], { huellkurven: [{ ziel: 'geraet.k42', punkte: [{ beat: 0, wert: 0 }, { beat: 4, wert: 1 }] }] });
  const t = treffer(takt, z, info([41])).einlauf.n;
  assert.deepEqual(t[0].sperr, [[41, 0]]);
  assert.deepEqual(t[1].sperr, [[41, 0.5]]);
});

test('tempo_faktor divides positions; kit as stored, omitted under perform', () => {
  const z = zelle([note(1, 0.5, 40)], { tempo_faktor: 2, regler: { cutoff: 0.4 } });
  const s = treffer(rb, z);
  assert.equal(s.pass_beats, 2);
  assert.deepEqual(s.einlauf.n, [{ beat: 0.5, laenge: 0.25, ton: 40, vel: 100 }]);
  assert.deepEqual(s.regler, { cutoff: 0.4 });
  assert.equal(treffer({ ...rb, perform: true }, z).regler, undefined);
});

test('masterBeats', () => {
  const a = zelle([], { laenge_beats: 4 }), b = zelle([], { laenge_beats: 4, tempo_faktor: 2 }), c = zelle([], { laenge_beats: 3 });
  assert.equal(masterBeats(takt, [a, null]), 4);
  assert.equal(masterBeats(takt, [b, c]), 3);
  assert.equal(masterBeats(takt, [b]), 2);
  assert.equal(masterBeats(takt, [zelle([], { laenge_beats: 8, tempo_faktor: 0.5 })]), 16);
  assert.equal(masterBeats({ ...takt, laenge_steps: 12 }, [a]), 3);
  assert.equal(masterBeats({ ...takt, laenge_steps: 12 }, [null]), 3);
  assert.equal(masterBeats(takt, [null, null]), 4);
});
