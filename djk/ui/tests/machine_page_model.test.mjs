// Machine frame model (pure): what the frame draws from the stand of GET /maschine/stand, run state events, running light.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RASTER_M, TYP_WORT, maschineAnsicht, laufEreignis, werteEreignis, bearbeitMuster, bearbeitZiel, aufnahmeEreignis, einspielEreignis, ketteEreignis, laufSchritt,
} from '../public/maschine/model.js';
import { RASTER, farbeVon } from '../public/loopdeck/model.js';
import { notenDiff } from '../public/maschine/notes_diff.js';

const zelle = (n, extra = {}) => ({ id: `z${n}`, name: `cell ${n}`, farbe: n, laenge_beats: 4, ...extra });
const reihe = (belegt) => Array.from({ length: 16 }, (_, i) => (belegt[i + 1] ? zelle(belegt[i + 1]) : null));
const lauf0 = () => ({ muster: null, ab_beat: 0, wartend: null, durchlauf: null, aendert: false });
const eintrag = (typ, spuren, lauf = lauf0(), extra = {}) => ({ gruppe_id: 'g1', typ, raster: 'takt', swing: 0, perform: false, laenge_steps: 16, spuren, lauf,
  fill: false, ...extra });

test('constants: grid list extends the loop deck list, type words', () => {
  assert.deepEqual(RASTER_M, [...RASTER, ['ende', 'END']]);
  assert.deepEqual(RASTER_M.map(([w]) => w), ['1/4', '1/2', '1', 'takt', '4takte', 'ende']);
  assert.deepEqual(TYP_WORT, { rb338: 'RB-338', takt16: 'TAKT-16', lowline: 'LOWLINE', rawline: 'RAWLINE', frei: 'FREE BOX' });
});

test('rb338: cells in slots 1 and 3, playing 1, pending 3', () => {
  const e = eintrag('rb338', [{ spur_id: 's1', name: 'RB', zellen: reihe({ 1: 5, 3: 7 }) }],
    { muster: 1, ab_beat: 8, wartend: { muster: 3, ab_beat: 16 }, durchlauf: 0 }, { raster: '1', perform: true, fill: true });
  const a = maschineAnsicht(e, 2);
  assert.equal(a.platz, 2); assert.equal(a.da, true); assert.equal(a.typ, 'rb338'); assert.equal(a.wort, 'RB-338');
  assert.equal(a.raster, '1'); assert.equal(a.perform, true); assert.equal(a.fill, true);
  assert.deepEqual(a.spuren.map(({ nr, spur_id, name }) => ({ nr, spur_id, name })), [{ nr: 1, spur_id: 's1', name: 'RB' }]);
  assert.deepEqual(a.spuren[0].muster, a.muster, 'a one-track machine: the track row is the machine row (no per-track lauf: the machine lauf)');
  assert.equal(a.muster.length, 16);
  assert.deepEqual(a.muster.slice(0, 3).map((m) => [m.nr, m.zustand]), [[1, 'spielt'], [2, 'leer'], [3, 'wartend']]);
  assert.equal(a.muster[0].farbe, farbeVon(5));
  assert.equal(a.muster[1].farbe, null);
  assert.equal(a.muster[2].farbe, farbeVon(7));
  assert.equal(a.spielt, 1); assert.equal(a.wartet, 3); assert.equal(a.stoppWartet, false);
});

test('pending wins over playing; a filled idle pattern is voll', () => {
  const e = eintrag('rb338', [{ spur_id: 's1', name: 'RB', zellen: reihe({ 1: 1, 2: 2 }) }],
    { muster: 1, ab_beat: 0, wartend: { muster: 1, ab_beat: 4 }, durchlauf: 0 });
  const a = maschineAnsicht(e, 1);
  assert.equal(a.muster[0].zustand, 'wartend');
  assert.equal(a.muster[1].zustand, 'voll');
});

test('pending stop', () => {
  const e = eintrag('rb338', [{ spur_id: 's1', name: 'RB', zellen: reihe({ 1: 1 }) }],
    { muster: 1, ab_beat: 0, wartend: { muster: null, ab_beat: 8 }, durchlauf: 0 });
  const a = maschineAnsicht(e, 1);
  assert.equal(a.stoppWartet, true); assert.equal(a.wartet, null); assert.equal(a.spielt, 1);
  assert.equal(a.muster[0].zustand, 'spielt');
});

test('takt16: only track 9 has slot 5 -> pattern 5 voll', () => {
  const spuren = Array.from({ length: 16 }, (_, i) => ({ spur_id: `s${i + 1}`, name: `T${i + 1}`, zellen: reihe(i === 8 ? { 5: 3 } : {}) }));
  const a = maschineAnsicht(eintrag('takt16', spuren), 3);
  assert.equal(a.wort, 'TAKT-16'); assert.equal(a.spuren.length, 16); assert.equal(a.spuren[8].nr, 9);
  assert.deepEqual(a.muster.map((m) => m.zustand), a.muster.map((m) => (m.nr === 5 ? 'voll' : 'leer')));
  assert.equal(a.muster[4].farbe, farbeVon(3));
  assert.equal(a.spielt, null); assert.equal(a.wartet, null);
});

test('no machine: da false, 16 empty patterns, no tracks', () => {
  for (const e of [null, undefined]) {
    const a = maschineAnsicht(e, 4);
    assert.equal(a.platz, 4); assert.equal(a.da, false); assert.equal(a.spuren.length, 0);
    assert.equal(a.muster.length, 16);
    assert.ok(a.muster.every((m, i) => m.zustand === 'leer' && m.nr === i + 1 && m.farbe === null));
    assert.equal(a.spielt, null); assert.equal(a.wartet, null); assert.equal(a.stoppWartet, false); assert.equal(a.perform, false);
  }
});

test('laufEreignis: change, no change, null, missing place', () => {
  const stand = { 1: eintrag('rb338', []), 2: null };
  const l = { muster: 2, ab_beat: 4, wartend: null, durchlauf: 0 };
  assert.equal(laufEreignis(stand, { platz: 1, lauf: l }), true);
  assert.deepEqual(stand[1].lauf, l);
  assert.equal(laufEreignis(stand, { platz: 1, lauf: { ...l } }), false);
  assert.equal(laufEreignis(stand, { platz: 1, lauf: null }), true);
  assert.deepEqual(stand[1].lauf, lauf0());
  assert.equal(laufEreignis(stand, { platz: 1, lauf: null }), false);
  assert.equal(laufEreignis(stand, { platz: 2, lauf: l }), false);
  assert.equal(laufEreignis(stand, { platz: 3, lauf: l }), false);
});

test('bearbeitMuster: chosen, playing, 1', () => {
  assert.equal(bearbeitMuster({ spielt: 4 }, 7), 7);
  assert.equal(bearbeitMuster({ spielt: 4 }, null), 4);
  assert.equal(bearbeitMuster({ spielt: null }, 0), 1);
  assert.equal(bearbeitMuster({ spielt: null }, 17), 1);
});

test('laufSchritt: cell of 4 beats, tempo factor, anchor', () => {
  const lauf = { muster: 1, ab_beat: 8, wartend: null, durchlauf: 0 };
  const z = { laenge_beats: 4 };
  assert.equal(laufSchritt(lauf, z, 9.0), 4);
  assert.equal(laufSchritt(lauf, z, 12.1), 0);
  assert.equal(laufSchritt(lauf, z, 8), 0);
  assert.equal(laufSchritt(lauf, z, 11.99), 15);
  assert.equal(laufSchritt(lauf, { laenge_beats: 4, tempo_faktor: 2 }, 9.0), 8);   // P = 2 beats, L = 16: 1 beat = half
  assert.equal(laufSchritt(lauf, { laenge_beats: 4, tempo_faktor: 2 }, 10.0), 0);
  assert.equal(laufSchritt(lauf, z, 7.9), null);
  assert.equal(laufSchritt(lauf, z, null), null);
  assert.equal(laufSchritt(lauf, null, 9), null);
  assert.equal(laufSchritt({ muster: null, ab_beat: 0, wartend: null, durchlauf: null }, z, 9), null);
  assert.equal(laufSchritt(null, z, 9), null);
});

test('laufEreignis updates per-track lauf', () => {
  const l1 = { muster: 2, ab_beat: 8, wartend: null, durchlauf: 0 };
  const stand = { 1: { lauf: lauf0(), spuren: [{ spur_id: 'a', lauf: lauf0() }, { spur_id: 'b', lauf: lauf0() }] } };
  assert.equal(laufEreignis(stand, { platz: 1, lauf: lauf0(), spuren: [lauf0(), l1] }), true);
  assert.deepEqual(stand[1].spuren[1].lauf, l1);
  assert.deepEqual(stand[1].spuren[0].lauf, lauf0());
  assert.equal(laufEreignis(stand, { platz: 1, lauf: lauf0(), spuren: [lauf0(), { ...l1 }] }), false);
  // ansicht: 16 states per track, the same words as the machine row
  const zl = (n) => ({ id: `z${n}`, name: 'c', farbe: n, laenge_beats: 4 });
  const reihe2 = Array.from({ length: 16 }, (_, i) => (i === 1 || i === 4 ? zl(i) : null));
  stand[1].spuren[1].zellen = reihe2; stand[1].spuren[0].zellen = Array(16).fill(null);
  const a = maschineAnsicht({ ...stand[1], typ: 'rb338' }, 1);
  assert.deepEqual([a.spuren[1].muster[1].zustand, a.spuren[1].muster[4].zustand, a.spuren[1].muster[0].zustand], ['spielt', 'voll', 'leer']);
  assert.equal(a.spuren[1].spielt, 2);
  assert.equal(a.spuren[0].spielt, null);
  assert.equal(a.spuren[0].muster[1].zustand, 'leer', 'unit 1 has no cell there');
  assert.equal(laufEreignis(stand, { platz: 1, lauf: null }), true);
  assert.equal(stand[1].spuren[1].lauf.muster, null, 'a cleared mirror clears every track');
});

test('werteEreignis merges the values of one track and says whether something changed', () => {
  const stand = { 2: eintrag('rb338', [{ werte: { cutoff: 0.4 } }, { werte: { cutoff: 0.5 } }]) };
  assert.equal(werteEreignis(stand, { platz: 2, spur: 2, werte: { cutoff: 0.9, decay: 0.2 } }), true);
  assert.deepEqual(stand[2].spuren.map((s) => s.werte), [{ cutoff: 0.4 }, { cutoff: 0.9, decay: 0.2 }]);
  assert.equal(werteEreignis(stand, { platz: 2, spur: 2, werte: { cutoff: 0.9 } }), false, 'the same value changes nothing');
  assert.equal(werteEreignis(stand, { platz: 2, spur: 3, werte: { cutoff: 1 } }), false, 'unknown track');
  assert.equal(werteEreignis(stand, { platz: 4, spur: 1, werte: { cutoff: 1 } }), false, 'unknown place');
  assert.equal(werteEreignis(stand, { platz: 2, spur: 1, werte: { cutoff: 'x' } }), false, 'not a number');
});

test('laufEreignis carries aendert', () => {
  const stand = { 1: { lauf: lauf0(), spuren: [{ spur_id: 'a', lauf: lauf0() }, { spur_id: 'b', lauf: lauf0() }] } };
  const l = { muster: 2, ab_beat: 8, wartend: null, durchlauf: 0, aendert: true };
  assert.equal(laufEreignis(stand, { platz: 1, lauf: l, spuren: [l, lauf0()] }), true);
  assert.equal(stand[1].lauf.aendert, true);
  assert.deepEqual(stand[1].spuren.map((s) => s.lauf.aendert), [true, false]);
  assert.deepEqual(maschineAnsicht({ ...stand[1], typ: 'rb338' }, 1).spuren.map((s) => s.aendert), [true, false]);
  assert.equal(laufEreignis(stand, { platz: 1, lauf: { ...l, aendert: false }, spuren: [{ ...l, aendert: false }, lauf0()] }),
    true, 'the flip alone is a change');
  assert.deepEqual(stand[1].spuren.map((s) => s.lauf.aendert), [false, false]);
});

test('bearbeitZiel: pin, waiting, playing, edit pattern', () => {
  const l = { muster: 5, wartend: { muster: 6, ab_beat: 12 } };
  assert.equal(bearbeitZiel(l, 7, 2), 7);
  assert.equal(bearbeitZiel(l, null, 2), 6);
  assert.equal(bearbeitZiel({ muster: 5, wartend: { muster: null, ab_beat: 12 } }, null, 2), 5, 'a pending stop is no target');
  assert.equal(bearbeitZiel({ muster: 5, wartend: null }, null, 2), 5);
  assert.equal(bearbeitZiel({ muster: null, wartend: null }, null, 2), 2);
  assert.equal(bearbeitZiel(undefined, null, 3), 3);
});

test('notenDiff: equal content stays, the rest goes by id, equal notes count once each', () => {
  const n = (id, beat, ton = 36) => ({ id, beat, laenge: 0.125, ton, vel: 100 });
  assert.deepEqual(notenDiff([n('a', 0), n('b', 1)], [n('x', 0), n('y', 2)]), { weg: ['b'], dazu: [{ beat: 2, laenge: 0.125, ton: 36, vel: 100 }] });
  assert.deepEqual(notenDiff([n('a', 0)], [n('a', 0)]), { weg: [], dazu: [] });
  assert.deepEqual(notenDiff([n('a', 0)], [n('p', 0), n('q', 0)]), { weg: [], dazu: [{ beat: 0, laenge: 0.125, ton: 36, vel: 100 }] },
    'two equal need two matches');
  assert.deepEqual(notenDiff([n('a', 0), n('b', 0)], [n('p', 0)]), { weg: ['b'], dazu: [] });
  assert.deepEqual(notenDiff([n('a', 0, 36)], [{ ...n('a', 0, 36), vel: 127 }]), { weg: ['a'], dazu: [{ beat: 0, laenge: 0.125, ton: 36, vel: 127 }] });
  assert.deepEqual(notenDiff([], []), { weg: [], dazu: [] });
});

test('aufnahme event updates the unit', () => {
  const stand = { 1: { typ: 'rb338', lauf: lauf0(), spuren: [{ spur_id: 'a', lauf: lauf0(), aufnahme: null }, { spur_id: 'b', lauf: lauf0() }] } };
  const take = { modus: 'overdub', offen: 2, schritte: 1 };
  assert.equal(aufnahmeEreignis(stand, { platz: 1, spur: 1, aufnahme: take }), true);
  assert.deepEqual(stand[1].spuren[0].aufnahme, take);
  assert.deepEqual(maschineAnsicht(stand[1], 1).spuren.map((s) => s.aufnahme), [take, null], 'the view carries it, a unit without a take has null');
  assert.equal(aufnahmeEreignis(stand, { platz: 1, spur: 1, aufnahme: { ...take } }), false, 'no change');
  assert.equal(aufnahmeEreignis(stand, { platz: 1, spur: 1, aufnahme: { ...take, offen: 0 } }), true);
  assert.equal(aufnahmeEreignis(stand, { platz: 1, spur: 1, aufnahme: null }), true);
  assert.equal(stand[1].spuren[0].aufnahme, null);
  assert.equal(aufnahmeEreignis(stand, { platz: 1, spur: 1, aufnahme: null }), false);
  assert.equal(aufnahmeEreignis(stand, { platz: 1, spur: 3, aufnahme: take }), false, 'unknown unit');
  assert.equal(aufnahmeEreignis(stand, { platz: 2, spur: 1, aufnahme: take }), false, 'unknown place');
  assert.equal(aufnahmeEreignis(stand, { platz: 1, spur: 1 }), false, 'no field');
});

test('aufnahme event keeps the whole take (ghosts, count-in, pass)', () => {
  const stand = { 1: { typ: 'lowline', lauf: lauf0(), spuren: [{ spur_id: 'a', lauf: lauf0() }] } };
  const take = { modus: 'overdub', offen: 1, schritte: 0, pass: 2, einzaehl: 3, geister: [{ schritt: 4, ton: 40 }], quant: { raster: '1/16' }, start: 'vorz', klick: true };
  assert.equal(aufnahmeEreignis(stand, { platz: 1, spur: 1, aufnahme: take }), true);
  assert.deepEqual(stand[1].spuren[0].aufnahme, take);
  assert.equal(aufnahmeEreignis(stand, { platz: 1, spur: 1, aufnahme: { ...take, einzaehl: 2 } }), true, 'the count-in moved');
  assert.equal(stand[1].spuren[0].aufnahme.einzaehl, 2);
});

test('aufnahme event carries letzter_take: it outlives the take (the end of a take only clears aufnahme)', () => {
  const stand = { 1: { typ: 'lowline', lauf: lauf0(), spuren: [{ spur_id: 'a', lauf: lauf0() }] } };
  const take = { modus: 'overdub', offen: 0, schritte: 1 };
  assert.equal(aufnahmeEreignis(stand, { platz: 1, spur: 1, aufnahme: take, letzter_take: true }), true);
  assert.equal(stand[1].spuren[0].letzter_take, true);
  assert.equal(aufnahmeEreignis(stand, { platz: 1, spur: 1, aufnahme: take, letzter_take: true }), false, 'no change');
  assert.equal(aufnahmeEreignis(stand, { platz: 1, spur: 1, aufnahme: null, letzter_take: true }), true, 'take ended, the newest take stays');
  assert.equal(stand[1].spuren[0].aufnahme, null); assert.equal(stand[1].spuren[0].letzter_take, true);
  assert.equal(aufnahmeEreignis(stand, { platz: 1, spur: 1, aufnahme: null, letzter_take: false }), true, 'dropped (a hand edit)');
  assert.equal(stand[1].spuren[0].letzter_take, false);
  assert.equal(aufnahmeEreignis(stand, { platz: 1, spur: 1, aufnahme: null }), false, 'an event without the field leaves it');
});

test('einspiel event sets the setting of one unit; the click goes to every unit of every place', () => {
  const stand = { 1: { typ: 'takt16', lauf: lauf0(), spuren: [{ spur_id: 'a', lauf: lauf0() }, { spur_id: 'b', lauf: lauf0(), einspiel: { quant: { raster: 'off' }, start: 'sofort', klick: false } }] },
    2: { typ: 'lowline', lauf: lauf0(), spuren: [{ spur_id: 'c', lauf: lauf0(), einspiel: { quant: { raster: '1/8' }, start: 'loop', klick: false } }] } };
  const n = { quant: { raster: '1/16', staerke: 80, swing: 'M', vel: 'hart' }, start: 'vorz', klick: true };
  assert.equal(einspielEreignis(stand, { platz: 1, spur: 1, einspiel: n }), true);
  assert.deepEqual(stand[1].spuren[0].einspiel, n);
  assert.equal(stand[1].spuren[1].einspiel.klick, true, 'the click is one switch of the studio');
  assert.equal(stand[1].spuren[1].einspiel.quant.raster, 'off', 'the rest of the other unit stays');
  assert.equal(stand[2].spuren[0].einspiel.klick, true);
  assert.equal(stand[2].spuren[0].einspiel.start, 'loop');
  assert.equal(einspielEreignis(stand, { platz: 1, spur: 1, einspiel: { ...n, quant: { ...n.quant } } }), false, 'no change');
  assert.equal(einspielEreignis(stand, { platz: 1, spur: 5, einspiel: n }), false, 'unknown unit');
  assert.equal(einspielEreignis(stand, { platz: 9, spur: 1, einspiel: n }), false, 'unknown place');
  assert.equal(einspielEreignis(stand, { platz: 1, spur: 1 }), false, 'no field');
});

test('kette event updates machine and units', () => {
  const stand = { 1: { typ: 'rb338', lauf: lauf0(), kette: null, spuren: [{ spur_id: 'a', lauf: lauf0(), kette: null }, { spur_id: 'b', lauf: lauf0() }] } };
  const k = { maschine: { muster: [1, 1, 2], pos: 0 }, spuren: [null, { muster: [3], pos: 0 }] };
  assert.equal(ketteEreignis(stand, { platz: 1, kette: k }), true);
  assert.deepEqual(stand[1].kette, k.maschine);
  const a = maschineAnsicht(stand[1], 1);
  assert.deepEqual([a.kette, a.spuren[0].kette, a.spuren[1].kette], [k.maschine, null, k.spuren[1]]);
  assert.equal(ketteEreignis(stand, { platz: 1, kette: JSON.parse(JSON.stringify(k)) }), false, 'no change');
  assert.equal(ketteEreignis(stand, { platz: 1, kette: { maschine: { muster: [1, 1, 2], pos: 2 }, spuren: k.spuren } }), true, 'pos moved');
  assert.equal(ketteEreignis(stand, { platz: 1, kette: { maschine: null, spuren: [null, null] }, fehler: 'kette_abgelehnt' }), true);
  assert.deepEqual([stand[1].kette, stand[1].spuren[1].kette], [null, null]);
  assert.equal(ketteEreignis(stand, { platz: 2, kette: k }), false, 'unknown place');
  assert.equal(ketteEreignis(stand, { platz: 1 }), false, 'no field');
  assert.equal(maschineAnsicht(null, 1).kette, null);
});

test('S-FEIN: laufSchritt counts in the step of the cell; without schritt it equals the old rule', () => {
  const alt = (lauf, zelle, beat) => {   // copy of the code before the change
    if (!lauf || lauf.muster == null || !zelle || beat == null || !Number.isFinite(beat)) return null;
    if (beat < lauf.ab_beat) return null;
    const P = zelle.laenge_beats / (zelle.tempo_faktor ?? 1), L = zelle.laenge_beats * 4;
    if (!(P > 0)) return null;
    return Math.floor((((beat - lauf.ab_beat) % P + P) % P) / P * L);
  };
  const lauf = { muster: 1, ab_beat: 8, wartend: null, durchlauf: 0 };
  let n = 0;
  for (const z of [{ laenge_beats: 4 }, { laenge_beats: 2 }, { laenge_beats: 4, tempo_faktor: 2 }, { laenge_beats: 8, tempo_faktor: 0.5 }, { laenge_beats: 0 }, null])
    for (const beat of [7, 8, 8.1, 9, 9.99, 11.99, 12.1, 15.3, 20, null, NaN]) { assert.equal(laufSchritt(lauf, z, beat), alt(lauf, z, beat)); n++; }
  assert.ok(n > 60);
  const z32 = { laenge_beats: 4, schritt: 0.125 };
  assert.equal(laufSchritt(lauf, z32, 9.0), 8);
  assert.equal(laufSchritt(lauf, z32, 11.99), 31);
  assert.equal(laufSchritt(lauf, z32, 12.1), 0);
  assert.equal(laufSchritt(lauf, { ...z32, tempo_faktor: 2 }, 9.0), 16);
  assert.equal(laufSchritt(lauf, { laenge_beats: 4, schritt: 0.5 }, 9.0), 2);
});
