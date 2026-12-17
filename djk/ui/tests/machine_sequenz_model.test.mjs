// Sequence window model (maschine/sequenz_model.js): cells of a track/unit from the live project, rows per machine type, the playhead, the window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sequenzAnsicht, kopfSchritt, fensterVon, zellKlasse, spurObjekt, notenName, rolle, SPUREN_KOLLAPS } from '../public/maschine/sequenz_model.js';
import { maschineAnsicht } from '../public/maschine/model.js';
import * as LL from '../public/maschine/lowline.js';

const note = (beat, ton, vel = 100, laenge = 0.25, extra = {}) => ({ beat, ton, vel, laenge, ...extra });
const lauf = (muster = 1, ab_beat = 0) => ({ muster, ab_beat, wartend: null, durchlauf: 0, aendert: false });
const gruppe = (id, nr, mzellen) => ({ id: `s${id}${nr}`, nr, ausgang: { art: 'gruppe', id }, mzellen });
function stand(typ, n, extra = {}) {
  return { gruppe_id: 'g', typ, raster: 'takt', lauf: lauf(), spuren: Array.from({ length: n }, (_, i) => ({ spur_id: `s${i}`, name: `T${i + 1}`,
    zellen: [{ id: 'z', laenge_beats: 4 }, ...Array(15).fill(null)] })), kanal: {}, ...extra };
}
const ansicht = (e) => maschineAnsicht(e, 1);

test('spurObjekt: the tracks routed to the group, sorted by number; the nth is the nth track of the machine', () => {
  const p = { spuren: [gruppe('g', 2, []), gruppe('x', 1, []), gruppe('g', 1, [])] };
  assert.equal(spurObjekt(p, 'g', 1).nr, 1);
  assert.equal(spurObjekt(p, 'g', 2).nr, 2);
  assert.equal(spurObjekt(p, 'g', 3), null);
  assert.equal(spurObjekt(p, null, 1), null);
});

test('TAKT: a row per track, trigs with velocity brightness, muted flag, the pattern that plays', () => {
  const e = stand('takt16', 2, { kanal: { 2: { mute: true } } });
  const p = { spuren: [gruppe('g', 1, [{ laenge_beats: 4, noten: [note(0, 36, 127), note(0.5, 38, 64)] }]), gruppe('g', 2, [])] };
  const v = sequenzAnsicht(ansicht(e), e, p, { bearbeit: 1 });
  assert.equal(v.art, 'raster');
  assert.equal(v.zeilen.length, 2);
  assert.equal(v.laenge, 16);
  const z = v.zeilen[0].zellen;
  assert.deepEqual([z[0].an, z[1].an, z[2].an], [true, false, true]);
  assert.equal(z[0].vel, 1);
  assert.ok(Math.abs(z[2].vel - 64 / 127) < 1e-9);
  assert.equal(v.zeilen[1].stumm, true);
  assert.equal(v.zeilen[0].spielt, true);
});

test('TAKT: a long pattern widens the window; empty tracks collapse above the limit until ALL', () => {
  const e = stand('takt16', 16);
  e.spuren.forEach((s, i) => { if (i > 1) s.zellen = []; });
  const p = { spuren: [gruppe('g', 1, [{ laenge_beats: 16, noten: [note(15.75, 40)] }])] };
  const v = sequenzAnsicht(ansicht(e), e, p, {});
  assert.ok(16 > SPUREN_KOLLAPS);
  assert.equal(v.zeilen.length, 2, 'only the tracks with a cell');
  assert.deepEqual(v.alle, { moeglich: true, an: false, versteckt: 14 });
  assert.equal(v.laenge, 64);
  assert.equal(v.zeilen[0].zellen[63].an, true);
  const alle = sequenzAnsicht(ansicht(e), e, p, { alle: true });
  assert.equal(alle.zeilen.length, 16);
  assert.equal(alle.alle.an, true);
  const wenige = stand('takt16', 4);
  assert.equal(sequenzAnsicht(ansicht(wenige), wenige, p, {}).zeilen.length, 4, 'few tracks: never collapsed');
});

test('a track shows the edit pattern while it plays nothing, its own pattern while it plays', () => {
  const e = stand('takt16', 1);
  e.spuren[0].lauf = lauf(null);
  const p = { spuren: [gruppe('g', 1, [{ laenge_beats: 4, noten: [note(0, 36)] }, { laenge_beats: 4, noten: [note(1, 36)] }])] };
  let v = sequenzAnsicht(ansicht(e), e, p, { bearbeit: 2 });
  assert.equal(v.zeilen[0].slot, 2);
  assert.equal(v.zeilen[0].zellen[4].an, true);
  e.spuren[0].lauf = lauf(1);
  v = sequenzAnsicht(ansicht(e), e, p, { bearbeit: 2 });
  assert.equal(v.zeilen[0].slot, 1);
  assert.equal(v.zeilen[0].zellen[0].an, true);
});

test('RB-338: note names, accent, slide, tie and rests per unit', () => {
  const e = stand('rb338', 2);
  // c1 = 36: step 0 C accent; step 4 D# slides (long) into step 5 E; step 8 G with a tie over two more steps
  const cell = { laenge_beats: 4, noten: [note(0, 36, 127), note(1, 39, 100, 0.5), note(1.25, 40, 100, 0.25), note(2, 43, 100, 0.75)] };
  const p = { spuren: [gruppe('g', 1, [cell]), gruppe('g', 2, [])] };
  const v = sequenzAnsicht(ansicht(e), e, p, {});
  assert.equal(v.art, 'einheiten');
  assert.equal(v.zeilen.length, 2);
  const z = v.zeilen[0].zellen;
  assert.equal(z.length, 16);
  assert.deepEqual([z[0].text, z[0].akzent], ['C', true]);
  assert.equal(z[4].text, 'D#');
  assert.equal(z[4].slide, true);
  assert.equal(z[5].text, 'E');
  assert.equal(z[8].text, 'G');
  assert.equal(z[9].gate, 'halten');
  assert.equal(z[1].gate, 'pause');
  assert.equal(z[1].text, '');
  assert.ok(v.zeilen[1].zellen.every((c) => c.gate === 'pause'));
});

test('piano roll: the range fits the notes, accent and slide marked, a bar as long as the note', () => {
  const cell = { laenge_beats: 4, noten: [note(0, 36, 100, 0.5), note(1, 48, 100, 0.25), note(2, 40, 100, 1)] };
  const r = rolle(cell, { schritteAusZelle: LL.schritteAusZelle, zellenLaenge: LL.zellenLaenge, schrittBeats: () => 0.25 });
  assert.equal(r.laenge, 16);
  assert.deepEqual(r.noten.map((n) => [n.i, n.ton]), [[0, 36], [4, 48], [8, 40]]);
  assert.ok(r.lo <= 35 && r.hi >= 49);
  assert.ok(r.hi - r.lo < 20, 'tight range');
  assert.equal(r.noten[2].len, 4, 'a one beat note is four steps');
  const leer = rolle(null, { schritteAusZelle: LL.schritteAusZelle, zellenLaenge: LL.zellenLaenge, schrittBeats: () => 0.25 });
  assert.deepEqual(leer.noten, []);
  assert.ok(leer.hi - leer.lo >= 11);
});

test('LOWLINE and RAWLINE give one roll row; RAWLINE counts steps in its own step size', () => {
  const cell = { laenge_beats: 4, schritt: 0.5, noten: [note(0, 36, 100, 0.5), note(0.5, 40, 100, 0.5)] };
  const p = { spuren: [gruppe('g', 1, [cell])] };
  const e = stand('rawline', 1);
  const v = sequenzAnsicht(ansicht(e), e, p, {});
  assert.equal(v.art, 'rolle');
  assert.equal(v.zeilen.length, 1);
  assert.equal(v.laenge, 16);
  assert.equal(v.zeilen[0].rolle.laenge, 8);
  assert.deepEqual(v.zeilen[0].rolle.noten.map((n) => n.i), [0, 1]);
  const l = stand('lowline', 1);
  assert.equal(sequenzAnsicht(ansicht(l), l, p, {}).art, 'rolle');
  assert.equal(sequenzAnsicht(ansicht(stand('xyz', 1)), stand('xyz', 1), p, {}), null);
  assert.equal(sequenzAnsicht(ansicht(null), null, p, {}), null);
});

test('the playhead: step of the playing pattern from the beat, null while stopped', () => {
  const e = stand('takt16', 1);
  e.lauf = lauf(1, 8);
  const p = { spuren: [gruppe('g', 1, [{ laenge_beats: 4, noten: [note(0, 36)] }])] };
  const z = sequenzAnsicht(ansicht(e), e, p, {}).zeilen[0];
  assert.equal(kopfSchritt(z, 8), 0);
  assert.equal(kopfSchritt(z, 9.5), 6);
  assert.equal(kopfSchritt(z, 12.25), 1, 'the pattern wraps');
  assert.equal(kopfSchritt(z, 7), null, 'before its start');
  assert.equal(kopfSchritt(z, null), null);
  e.spuren[0].lauf = lauf(null);
  assert.equal(kopfSchritt(sequenzAnsicht(ansicht(e), e, p, {}).zeilen[0], 9), null);
});

test('the window follows the playhead page by page and shows everything for all', () => {
  assert.deepEqual(fensterVon(1, 64, 37), { ab: 32, n: 16 });
  assert.deepEqual(fensterVon('all', 64, 37), { ab: 0, n: 64 });
  assert.deepEqual(fensterVon(2, 64, null), { ab: 0, n: 32 });
});

test('zellKlasse: bar and beat marks, states, beyond the pattern', () => {
  assert.equal(zellKlasse(0, { an: true }, 16), 'takt an');
  assert.equal(zellKlasse(4, { an: false }, 16), 'viertel');
  assert.equal(zellKlasse(5, { gate: 'halten' }, 16), 'halten');
  assert.equal(zellKlasse(8, { gate: 'note', akzent: true, slide: true }, 16), 'viertel an akzent slide');
  assert.equal(zellKlasse(16, { an: true }, 16), 'aus');
  assert.equal(zellKlasse(32, { an: false }, 64), 'takt');
  assert.equal(notenName(63), 'D#');
});

test('S-FEIN: a 1/32 cell counts 32 steps per bar; zellKlasse without sb is unchanged and with sb marks the eighth', () => {
  const e = stand('takt16', 1);
  const cell = { laenge_beats: 4, schritt: 0.125, noten: [note(0.125, 36)] };
  const p = { spuren: [gruppe('g', 1, [cell])] };
  const v = sequenzAnsicht(ansicht(e), e, p, {});
  assert.equal(v.sb, 0.125);
  assert.equal(v.laenge, 32);
  assert.equal(v.zeilen[0].zellen.length, 32);
  // which step a note lights on a 1/32 cell is the reader's part (F2: trigsAusZelle still reads a fixed 0.25), not checked here
  assert.equal(v.zeilen[0].spanne, 1);
  for (let i = 0; i < 40; i++) for (const c of [{ an: true }, { an: false }, { gate: 'halten' }]) assert.equal(zellKlasse(i, c, 40), zellKlasse(i, c, 40, 0.25));
  assert.equal(zellKlasse(4, { an: false }, 32, 0.125), 'achtel');
  assert.equal(zellKlasse(8, { an: true }, 32, 0.125), 'viertel an');
  assert.equal(zellKlasse(32, { an: true }, 32, 0.125), 'aus');
});

test('S-FEIN: mixed rows (1/16 and 1/32) are counted in the finest step; the coarse row spans two columns', () => {
  const e = stand('takt16', 2);
  const fein = { laenge_beats: 4, schritt: 0.125, noten: [note(0.125, 36)] };
  const grob = { laenge_beats: 4, noten: [note(0.5, 38)] };
  const p = { spuren: [gruppe('g', 1, [grob]), gruppe('g', 2, [fein])] };
  const v = sequenzAnsicht(ansicht(e), e, p, {});
  assert.equal(v.sb, 0.125);
  assert.equal(v.laenge, 32);
  assert.deepEqual(v.zeilen.map((z) => z.spanne), [2, 1]);
  assert.deepEqual(v.zeilen.map((z) => z.sb), [0.25, 0.125]);
  assert.equal(v.zeilen[0].zellen.length, 16, 'the coarse row keeps its 16 cells');
  assert.equal(v.zeilen[0].zellen[2].an, true);
  // the playhead of a coarse row is counted in its own steps
  e.lauf = lauf(1, 8);
  const v2 = sequenzAnsicht(ansicht(e), e, p, {});
  assert.equal(kopfSchritt(v2.zeilen[0], 9.5), 12, 'coarse row: step 6 times span 2 in view steps');
  assert.equal(kopfSchritt(v2.zeilen[1], 9.5), 12);
  assert.equal(kopfSchritt(v2.zeilen[1], 8.125 + 0.0), 1);
});

test('S-FEIN: cells without schritt give the same view as before (sb 0.25, span 1, 16 steps)', () => {
  const e = stand('takt16', 2);
  const p = { spuren: [gruppe('g', 1, [{ laenge_beats: 4, noten: [note(0, 36)] }]), gruppe('g', 2, [{ laenge_beats: 4, schritt: 0.25, noten: [] }])] };
  const v = sequenzAnsicht(ansicht(e), e, p, {});
  assert.equal(v.sb, 0.25);
  assert.equal(v.laenge, 16);
  assert.deepEqual(v.zeilen.map((z) => z.spanne ?? 1), [1, 1]);
});
