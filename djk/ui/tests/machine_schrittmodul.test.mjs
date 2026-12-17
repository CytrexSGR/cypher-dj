// S-FEIN F1: the pure step grid module (public/maschine/schritt_grid.js): the GRID choice, 1/16 <-> 1/32 conversion with the time fixed, the locks, the bar marks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GRID_WAHL, schrittBeats, schritteProTakt, zellSchritte, taktKlassen, verfeinere, vergroebere, gridSperre } from '../public/maschine/schritt_grid.js';
import { schrittBeats as schrittBeatsServer } from '../project/machine_direction.ts';

const prng = (seed) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const nah = (a, b, was = '') => assert.ok(Math.abs(a - b) < 1e-9, `${was} ${a} vs ${b}`);
const N = (beat, extra = {}) => ({ id: `n${beat}`, beat, laenge: 0.125, ton: 60, vel: 100, ...extra });
const Z = (noten, extra = {}) => ({ laenge_beats: 4, noten, ...extra });

// the old fixed-1/16 rules, copied from before the change
const ganzSchritteAlt = (z, max) => Math.min(max, Math.max(2, Math.round((z?.laenge_beats ?? 4) * 4)));
const klasseAlt = (i) => (i % 16 === 0 ? 'takt' : i % 4 === 0 ? 'viertel' : '');

// where a note sounds, in cell beats (the machine, written independently)
const klingt = (z, n, swing) => {
  const sb = schrittBeats(z), ssb = sb === 0.125 ? 0.25 : sb;
  const idx = Math.floor(n.beat / ssb + 1e-6);
  return Math.max(0, n.beat + (idx % 2 === 1 ? ssb * (2 * swing / 100 - 1) : 0) + (n.versatz ?? 0) / 100 * sb);
};

test('GRID_WAHL offers 1/16 and 1/32 only', () => {
  assert.deepEqual(GRID_WAHL, [['1/16', 0.25], ['1/32', 0.125]]);
});

test('schrittBeats equals the server rule for every stored step; a broken value falls back to 1/16', () => {
  assert.equal(schrittBeats({ schritt: 0 }), 0.25);
  assert.equal(schrittBeats({ schritt: -1 }), 0.25);
  for (const z of [{}, { schritt: 0.125 }, { schritt: 0.5 }, { schritt: 1 / 6 }, undefined]) assert.equal(schrittBeats(z), schrittBeatsServer(z ?? {}));
});

test('schritteProTakt: 16 at 1/16, 32 at 1/32, 8 at 1/8', () => {
  assert.equal(schritteProTakt(0.25), 16);
  assert.equal(schritteProTakt(0.125), 32);
  assert.equal(schritteProTakt(0.5), 8);
  assert.equal(schritteProTakt(undefined), 16);
});

test('zellSchritte is the old ganzSchritte for cells without schritt, and counts 1/32 steps', () => {
  const r = prng(7);
  for (let i = 0; i < 200; i++) {
    const z = r() < 0.1 ? undefined : { laenge_beats: Math.round(r() * 80) / 4 };
    for (const max of [16, 32, 64]) assert.equal(zellSchritte(z, max), ganzSchritteAlt(z, max));
  }
  assert.equal(zellSchritte({ laenge_beats: 4, schritt: 0.125 }, 64), 32);
  assert.equal(zellSchritte({ laenge_beats: 4, schritt: 0.125 }, 16), 16);
  assert.equal(zellSchritte({ laenge_beats: 0.1 }, 16), 2);
});

test('taktKlassen at 1/16 equals the old rule; at 1/32 the bar is 32 steps and the eighth gets a mark', () => {
  for (let i = 0; i < 200; i++) { assert.equal(taktKlassen(i), klasseAlt(i)); assert.equal(taktKlassen(i, 0.25), klasseAlt(i)); }
  assert.equal(taktKlassen(0, 0.125), 'takt');
  assert.equal(taktKlassen(8, 0.125), 'viertel');
  assert.equal(taktKlassen(4, 0.125), 'achtel');
  assert.equal(taktKlassen(16, 0.125), 'viertel');
  assert.equal(taktKlassen(32, 0.125), 'takt');
  assert.equal(taktKlassen(2, 0.125), '');
  assert.equal(taktKlassen(8, 0.5), 'takt');
});

test('verfeinere: beats stay, the step becomes 0.125, versatz doubles', () => {
  const z = Z([N(0), N(0.25, { versatz: 30 }), N(1.5, { versatz: -45 })]);
  const r = verfeinere(z);
  assert.ok(r.zelle, JSON.stringify(r));
  assert.equal(r.zelle.schritt, 0.125);
  assert.equal(r.zelle.laenge_beats, 4);
  assert.deepEqual(r.zelle.noten.map((n) => [n.beat, n.versatz]), [[0, undefined], [0.25, 60], [1.5, -90]]);
  assert.equal(z.schritt, undefined, 'the input is not changed');
});

test('verfeinere moves a note by one 1/32 step when versatz would pass 95', () => {
  const r = verfeinere(Z([N(0.25, { versatz: 70 })]));
  assert.ok(r.zelle);
  const n = r.zelle.noten[0];
  assert.ok(Math.abs(n.versatz ?? 0) <= 95);
  nah(klingt(r.zelle, n, 50), 0.25 + 0.7 * 0.25);
});

test('the time stays fixed with swing for random cells, both ways', () => {
  const r = prng(42);
  let paare = 0;
  for (let i = 0; i < 300; i++) {
    const swing = [50, 55, 62, 66, 75, 80][Math.floor(r() * 6)];
    const noten = Array.from({ length: 1 + Math.floor(r() * 6) }, () => N(Math.floor(r() * 16) * 0.25, r() < 0.6 ? { versatz: [-45, -20, 10, 30, 48, 60, 90][Math.floor(r() * 7)] } : {}));
    const z = Z(noten);
    const f = verfeinere(z, swing);
    if (f.grund) continue;
    paare++;
    const zeit = (zz) => zz.noten.map((n) => klingt(zz, n, swing)).sort((a, b) => a - b);
    zeit(z).forEach((t, k) => nah(t, zeit(f.zelle)[k], `fein swing ${swing}`));
    const g = vergroebere(f.zelle, swing);
    if (g.zelle) zeit(z).forEach((t, k) => nah(t, zeit(g.zelle)[k], `back swing ${swing}`));
  }
  assert.ok(paare > 100);
});

test('round trip without a rest: fine and back gives the same cell', () => {
  const z = Z([N(0), N(0.5), N(1.25, { versatz: 20 }), N(3.75)]);
  const g = vergroebere(verfeinere(z).zelle);
  assert.deepEqual(g.zelle, z);
});

test('vergroebere: a real 1/32 note blocks, an odd 1/32 note with versatz goes back onto its 1/16 step', () => {
  assert.equal(vergroebere(Z([N(0.125)], { schritt: 0.125 })).grund, 'feine_noten');
  const r = vergroebere(Z([N(0.125, { versatz: 48 })], { schritt: 0.125 }));
  assert.ok(r.zelle, JSON.stringify(r));
  assert.equal(r.zelle.schritt, undefined);
});

test('locks: wrong step, direction, euclid, loop roll, length, lock points', () => {
  assert.equal(verfeinere(Z([N(0)], { schritt: 0.5 })).grund, 'schritt');
  assert.equal(verfeinere(Z([N(0)], { richtung: 'bwd' })).grund, 'richtung');
  assert.equal(verfeinere(Z([N(0)], { zeilen: { 60: { euklid: { n: 3, k: 8 } } } })).grund, 'euklid');
  assert.equal(verfeinere(Z([N(0, { schleife: 2 })])).grund, 'schleife');
  assert.equal(verfeinere(Z([N(0)], { laenge_beats: 5 })).grund, 'zu_lang');
  assert.equal(vergroebere(Z([N(0)], { schritt: 0.125, laenge_beats: 0.75 })).grund, 'zu_kurz');
  assert.equal(vergroebere(Z([N(0)], { schritt: 0.125, huellkurven: [{ punkte: [{ beat: 0.125, wert: 1 }] }] })).grund, 'feine_noten');
  assert.equal(verfeinere(undefined).grund, 'zelle');
  assert.equal(vergroebere(Z([N(0)])).grund, 'schritt');
});

test('gridSperre: null when possible, an English title when not', () => {
  assert.equal(gridSperre(Z([N(0)]), 0.25), null);
  assert.equal(gridSperre(Z([N(0)]), 0.125), null);
  assert.equal(gridSperre(undefined, 0.125), null);
  assert.equal(gridSperre(Z([N(0)], { laenge_beats: 5 }), 0.125), 'Too long for 1/32: shorten to 16 steps first');
  assert.equal(gridSperre(Z([N(0.125)], { schritt: 0.125 }), 0.25), '1/32 notes present');
  assert.equal(gridSperre(Z([N(0)], { schritt: 0.125, laenge_beats: 0.75 }), 0.25), 'Too short for 1/16');
  assert.equal(gridSperre(Z([N(0)]), 0.5), 'Only 1/16 and 1/32');
});

// ---------- review fixes: collisions, round trip, repeats, beat-bound notes, cell swing ----------

const schluessel = (z) => z.noten.map((n) => `${n.ton}|${Math.floor(n.beat / schrittBeats(z) + 1e-6)}`);
const ohneDoppel = (z) => new Set(schluessel(z)).size === z.noten.length;

test('verfeinere / vergroebere never make two notes of one pitch share a step (random cells with offsets up to 95)', () => {
  const r = prng(99);
  let umgestellt = 0, abgelehnt = 0;
  for (let i = 0; i < 1500; i++) {
    const swing = [50, 58, 66, 75][Math.floor(r() * 4)];
    const noten = Array.from({ length: 1 + Math.floor(r() * 8) }, () => N(Math.floor(r() * 16) * 0.25, { ton: 60 + Math.floor(r() * 2), ...(r() < 0.8 ? { versatz: Math.round((r() * 190 - 95)) || 1 } : {}) }));
    const z = Z(noten);
    if (!ohneDoppel(z)) continue;   // a cell that shares a step already is not ours to judge
    const f = verfeinere(z, swing);
    if (f.grund) { abgelehnt++; continue; }
    umgestellt++;
    assert.ok(ohneDoppel(f.zelle), `fein ${JSON.stringify(f.zelle.noten)}`);
    const g = vergroebere(f.zelle, swing);
    if (g.zelle) assert.ok(ohneDoppel(g.zelle), `grob ${JSON.stringify(g.zelle.noten)}`);
  }
  assert.ok(umgestellt > 300 && abgelehnt > 0, `${umgestellt} converted, ${abgelehnt} refused`);
});

test('a conversion that would stack two notes of one pitch on a step is refused with kollision; a pair that already shared a step may convert', () => {
  // beat 0.25 with +90 sounds at 0.4725 -> 1/32 step 3 (0.375) with +78 is nearest to... and the note on 0.5 with -60 sounds at 0.35: both want the step around 0.375
  const eng = Z([N(0.25, { versatz: 95 }), N(0.5, { versatz: -95 })]);
  const f = verfeinere(eng);
  if (f.zelle) assert.ok(ohneDoppel(f.zelle));
  else assert.equal(f.grund, 'kollision');
  // coarse: a displaced 1/32 pair on one 1/16 step
  const z32 = Z([N(0.125, { versatz: 40 }), N(0.25, { versatz: -40 })], { schritt: 0.125 });
  const g = vergroebere(z32);
  if (g.zelle) assert.ok(ohneDoppel(g.zelle)); else assert.equal(g.grund, 'kollision');
  // two notes of one pitch that share a step before and after
  const schon = Z([N(0.25), N(0.25, { id: 'x', versatz: 10 })]);
  const f2 = verfeinere(schon);
  assert.ok(f2.zelle, JSON.stringify(f2));
});

test('round trip: fine and back gives the same cell for every note within +-47 percent, and the same TIME everywhere', () => {
  const r = prng(5);
  let gleichZelle = 0;
  for (let i = 0; i < 600; i++) {
    const swing = [50, 62, 66, 75][Math.floor(r() * 4)];
    const noten = Array.from({ length: 1 + Math.floor(r() * 6) }, (_, k) => N(k * 0.5 + Math.floor(r() * 2) * 0.25, { versatz: Math.round(r() * 94 - 47) || undefined }));
    const z = Z(noten.map((n) => (n.versatz === undefined ? (({ versatz, ...rest }) => rest)(n) : n)));
    const f = verfeinere(z, swing);
    assert.ok(f.zelle, JSON.stringify(f));
    const g = vergroebere(f.zelle, swing);
    assert.ok(g.zelle, JSON.stringify(g));
    assert.deepEqual(g.zelle, z, `swing ${swing}`);
    gleichZelle++;
  }
  assert.equal(gleichZelle, 600);
});

test('a note with a large offset goes to the step it sounds nearest to, fine and coarse', () => {
  // 1.5 with -84 sounds at 1.29: the nearest 1/32 step is 1.25 (+32), the nearest 1/16 step 1.25 (+16)
  const f = verfeinere(Z([N(1.5, { versatz: -84 })]));
  assert.deepEqual(f.zelle.noten.map((n) => [n.beat, n.versatz]), [[1.25, 32]]);
  const g = vergroebere(f.zelle);
  assert.deepEqual(g.zelle.noten.map((n) => [n.beat, n.versatz]), [[1.25, 16]]);
  nah(klingt(f.zelle, f.zelle.noten[0], 50), 1.29);
  nah(klingt(g.zelle, g.zelle.noten[0], 50), 1.29);
});

test('a repeat note that starts before 0 keeps its repeat times or the cell refuses', () => {
  // beat 0 with -66 and wdh 2: the unclamped start -0.165 gives hits at 0 (clamped) and 0.085; fine would need -132 percent
  const z = Z([N(0, { versatz: -66, wdh: 2, laenge: 0.5 })]);
  const f = verfeinere(z);
  assert.equal(f.grund, 'versatz');
  const z2 = Z([N(0, { versatz: -66, retrig: { rate: 4, vfad: 64 }, laenge: 0.5 })]);
  assert.equal(verfeinere(z2).grund, 'versatz');
  // without repeats the clamp to 0 is fine and the time is the same
  const ok = verfeinere(Z([N(0, { versatz: -66 })]));
  assert.ok(ok.zelle);
  assert.equal(ok.zelle.noten[0].beat, 0);
  // a repeat note that stays inside converts
  const drin = verfeinere(Z([N(0.25, { versatz: -20, wdh: 2, laenge: 0.5 })]));
  assert.ok(drin.zelle);
  assert.equal(drin.zelle.noten[0].wdh, 2);
});

test('a note with chance, a condition or a cell with lock lanes does not change its beat: beat_gebunden', () => {
  const gross = { versatz: 80 };   // 160 percent at 1/32: the note must move
  assert.equal(verfeinere(Z([N(0.25, { ...gross, chance: 50 })])).grund, 'beat_gebunden');
  assert.equal(verfeinere(Z([N(0.25, { ...gross, bed: { a: 1, b: 2 } })])).grund, 'beat_gebunden');
  const sperr = { huellkurven: [{ ziel: 'geraet.k1', punkte: [{ beat: 0, wert: 0 }, { beat: 2, wert: 1 }] }] };
  assert.equal(verfeinere(Z([N(0.25, gross)], sperr)).grund, 'beat_gebunden');
  // the same notes that stay on their beat convert, with all their fields
  const bleibt = verfeinere(Z([N(0.25, { versatz: 20, chance: 50 }), N(0.5, { bed: { a: 1, b: 2 } })], sperr));
  assert.ok(bleibt.zelle, JSON.stringify(bleibt));
  assert.deepEqual(bleibt.zelle.noten.map((n) => [n.beat, n.chance, n.bed !== undefined]), [[0.25, 50, false], [0.5, undefined, true]]);
  // coarse: a note at an odd 1/32 step with versatz must move; chance pins it
  assert.equal(vergroebere(Z([N(0.125, { versatz: 40, chance: 50 })], { schritt: 0.125 })).grund, 'beat_gebunden');
  assert.equal(gridSperre(Z([N(0.25, { ...gross, chance: 50 })]), 0.125), 'A note with chance, condition or lock lane would move');
});

test("the cell's own swing wins over the machine swing handed in, as in the unroller", () => {
  const z = Z([N(0.25, { versatz: 70 })], { swing: 66 });
  const mit = verfeinere(z, 50), ohne = verfeinere({ ...z, swing: undefined }, 66);
  assert.deepEqual(mit.zelle.noten.map((n) => [n.beat, n.versatz]), ohne.zelle.noten.map((n) => [n.beat, n.versatz]));
  nah(klingt(mit.zelle, mit.zelle.noten[0], 66), klingt(z, z.noten[0], 66));
});
