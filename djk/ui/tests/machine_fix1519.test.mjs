// RAWLINE fix round 1 (tasks 15-19): the step index on a 1/16t grid, the roll chain, the loop roll in a trigger lane of the text, the accent on export.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt } from '../project/model.ts';
import { RAWLINE_GRAPH } from '../project/model_types.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { rolleZeileAusTreffer } from '../project/machine_ausrollen.ts';
import { schrittIndex } from '../project/machine_direction.ts';
import { leseMaschinenText, schreibeMusterText, maschinenTextBefehle } from '../project/machine_text.ts';
import { zelleZuMidiNoten } from '../project/machine_midi_zelle.ts';
import { BASS_PROFILE } from '../project/machine_bass_punkte.ts';

const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => { const p = neuesProjekt('live'); p.live = true; p.plaetze = [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' },
  { typ: 'leer' }]; return p; };
const rawline = { typ: 'rawline', raster: 'takt' };
const info = (graph = RAWLINE_GRAPH) => ({ rastend: () => new Set([24, 25]), graphen: [graph] });
const zelle = (noten, extra = {}) => ({ id: 'c1', name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten, ...extra });
const note = (beat, laenge, ton, extra = {}) => ({ id: `n${beat}${ton}`, beat, laenge, ton, vel: 100, ...extra });
const rolle = (m, z) => rolleZeileAusTreffer(m, [z], info()).spuren[0].einlauf.n.map((h) => [+h.beat.toFixed(4), h.ton]);
const rund = (x) => Math.round(x * 1e9) / 1e9;
const sb = 1 / 6;

test('schrittIndex: every step of a 1/16t cell is found, also from a beat rounded to 1e-9', () => {
  for (let i = 0; i < 24; i++) {
    assert.equal(schrittIndex(rund(i * sb), sb), i, `rounded ${i}`);
    assert.equal(schrittIndex(i * sb, sb), i, `exact ${i}`);
    assert.equal(schrittIndex(i * sb + sb * 0.9, sb), i, `late in ${i}`);
  }
  assert.equal(schrittIndex(0.75, 0.25), 3);
});

test('1/16t, bwd: notes written at rounded beats sound at the mirrored step', () => {
  const n = 12;
  const noten = Array.from({ length: n }, (_, i) => note(rund(i * sb), 0.1, 40 + i));
  const z = zelle(noten, { laenge_beats: 2, schritt: sb, richtung: 'bwd' });
  const got = rolle(rawline, z).map(([b, t]) => [Math.round(b / sb), t]).sort((a, b) => a[1] - b[1]);
  assert.deepEqual(got, noten.map((_, i) => [n - 1 - i, 40 + i]));
});

test('1/16t, fwd with swing: odd steps are shifted, also the rounded ones', () => {
  const noten = Array.from({ length: 12 }, (_, i) => note(rund(i * sb), 0.1, 40 + i));
  const m = { ...rawline, swing: 66 };
  const got = rolle(m, zelle(noten, { laenge_beats: 2, schritt: sb }));
  got.forEach(([b, t], i) => { assert.equal(b !== +(i * sb).toFixed(4), i % 2 === 1, `step ${i}`); });
});

test('random and mutate write steps that the roll-out reads back at the same step (1/16t, bwd, seed 5)', () => {
  let p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rawline' });
  const s1 = () => p.spuren.find((s) => s.mzellen);
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: s1().id, slot: 1, zelle: { name: 'A', farbe: 3, art: 'midi', laenge_beats: 2, noten: [], schritt: sb,
    richtung: 'bwd' } });
  p = lauf(p, { befehl: 'maschine_zufall', spur_id: s1().id, slot: 1, seed: 5, modus: 'alles' });
  const check = () => {
    const z = s1().mzellen[0];
    const g = p.gruppen.find((x) => x.maschine);
    const t = rolleZeileAusTreffer(g.maschine, [z], { rastend: () => new Set([24, 25, 26]), graphen: [s1().geraet.graph] }).spuren[0].einlauf.n;
    const soll = z.noten.map((no) => [rund((11 - Math.round(no.beat / sb)) * sb), no.ton]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const ist = t.map((h) => [rund(h.beat), h.ton]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    assert.deepEqual(ist, soll);
  };
  check();
  p = lauf(p, { befehl: 'maschine_mutiere', spur_id: s1().id, slot: 1, seed: 7, staerke: 0.6 });
  check();
});

test('a roll source that is itself covered stays silent and covers nothing (chain)', () => {
  const z = zelle([note(0, .25, 40, { schleife: 2 }), note(.25, .25, 41, { schleife: 4 }), note(.5, .25, 42), note(.75, .25, 43), note(1, .25, 44)]);
  const got = rolle(rawline, z);
  assert.deepEqual(got.map((x) => x[1]).sort(), [40, 40, 42, 43, 44].sort());
  assert.ok(!got.some((x) => x[1] === 41));
});

test('text: a loop roll in a trigger lane is written and read back; the cell round-trips', () => {
  let p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'takt16' });
  const sp = p.spuren.find((s) => s.mzellen);
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: sp.id, slot: 1, zelle: { name: 'A', farbe: 1, art: 'midi', laenge_beats: 1, noten: [{ beat: 0,
    laenge: .125, ton: 36, vel: 100, schleife: 4 }, { beat: .5, laenge: .125, ton: 36, vel: 100 }] } });
  const text = schreibeMusterText(p, 1, 1);
  assert.match(text, /L4/);
  assert.ok(!/not written/.test(text), text);
  const back = leseMaschinenText(text, 'takt16', 16, undefined, undefined);
  assert.deepEqual(back[0].spuren[0].zelle.noten.map((n) => [n.beat, n.schleife]), [[0, 4], [0.5, undefined]]);
  const hand = leseMaschinenText('muster 1  1bar\nspur 1\nnoten t36 36  1/16  xL8.X.o...x...x...\n', 'takt16', 16, undefined, undefined);
  assert.deepEqual(hand[0].spuren[0].zelle.noten.slice(0, 4).map((n) => [n.beat, n.vel, n.schleife]), [[0, 100, 8], [.5, 127, undefined], [1, 60, undefined],
    [2, 100, undefined]]);
});

test('export: an accent is a lane point of at least 0.5 OR a velocity of at least 120 (profiles with akzentVelocity)', () => {
  const RAW = BASS_PROFILE['rawline-stimme'];
  const z = zelle([note(0, .1, 36, { vel: 127 }), note(.25, .1, 38, { vel: 100 })]);
  assert.deepEqual(zelleZuMidiNoten(z, RAW).map((n) => n.vel), [127, 100]);
});

test('euclid pulses: the limit is the number of steps of the cell at its own step rate (1/16t: 24, 1/8: 8)', () => {
  const p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'lowline' });
  const sp = p.spuren.find((s) => s.mzellen);
  const setze = (schritt, p1) => lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: sp.id, slot: 1, zelle: { name: 'A', farbe: 3, art: 'midi',
    laenge_beats: 4, schritt,
    noten: [{ beat: 0, laenge: .2, ton: 36, vel: 100 }], zeilen: { 36: { euklid: { p1, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' } } } } });
  setze(sb, 24); setze(.125, 32); setze(.5, 8);
  assert.throws(() => setze(sb, 25), /24/);
  assert.throws(() => setze(.5, 9), /8/);
});

test('pp with a roll on a middle note: no two hits at the same beat and tone', () => {
  const z = zelle([note(.25, .2, 40, { schleife: 4 })], { laenge_beats: .75, richtung: 'pp' });
  const got = rolle(rawline, z).map((x) => x.join('@'));
  assert.equal(new Set(got).size, got.length, got.join(' '));
});
