// S-FEIN F3, LOWLINE model (lowline.js, pure part) at the step of the cell: 1/16 (no `schritt`) gives the result of main bit for bit; 1/32 (`schritt: 0.125`) has
// half-length steps, the gate a part of the step, the legato overlap a quarter step, and the accent, slide and the other lanes work as ever.
// The old code is the copy tests/helpers/lowline_alt.mjs (delete it after the merge).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as N from '../public/maschine/lowline.js';
import * as A from './helpers/lowline_alt.mjs';
import { verfeinere, vergroebere } from '../public/maschine/schritt_grid.js';

const zufall = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const punkte = (beats, werte) => beats.map((beat, i) => ({ beat, wert: werte?.[i] ?? 0, form: 'sprung' }));

function zufallsZelle(r, L) {
  const noten = [];
  let id = 0;
  for (let i = 0; i < L; i++) {
    if (r() < 0.5) continue;
    noten.push({ id: `n${id++}`, ton: 24 + Math.floor(r() * 60), vel: 100, beat: i / 4 + (r() < 0.08 ? 0.0625 : 0),
      laenge: [0.0625, 0.025, 0.125, 0.25, 0.3125, 0.1, 0.5][Math.floor(r() * 7)],
      ...(r() < 0.2 ? { chance: 50 } : {}), ...(r() < 0.1 ? { bed: '3/8' } : {}) });
    if (r() < 0.08) noten.push({ id: `n${id++}`, ton: 40, vel: 100, beat: i / 4, laenge: 0.125 });
  }
  const starts = [...new Set(noten.map((n) => n.beat))].sort((a, b) => a - b);
  const huell = N.LL_BAHNEN.map((b) => ({ ziel: `geraet.k${b.k}`, punkte: punkte(starts, starts.map(() => (r() < 0.3 ? 0.5 : (b.neutral - b.lo) / (b.hi - b.lo)))) }));
  return { id: 'c', name: 'P', farbe: 1, art: 'midi', laenge_beats: L / 4, noten, huellkurven: starts.length ? huell : undefined, swing: r() < 0.2 ? 60 : undefined };
}

test('without `schritt` the reader, the writer and the helpers give the result of main (300 random cells)', () => {
  const r = zufall(5);
  for (let k = 0; k < 300; k++) {
    const L = [4, 8, 16, 32][k % 4];
    const z = zufallsZelle(r, L);
    assert.equal(N.zellenLaenge(z), A.zellenLaenge(z));
    assert.deepEqual(N.schritteAusZelle(z, L), A.schritteAusZelle(z, L), `read ${k}`);
    assert.deepEqual(N.schritteAusZelle(z), A.schritteAusZelle(z), `read, own length ${k}`);
    const s = N.schritteAusZelle(z, L);
    const i = Math.floor(r() * L), j = Math.floor(r() * L);
    const a = N.setzeSchritt(N.setzeSchritt(s, i, { an: true, gate: 20 + Math.floor(r() * 80), acc: 1 }), j, { an: true, slide: 1, gate: 100 });
    const b = A.setzeSchritt(A.setzeSchritt(s, i, { an: true, gate: a[i].gate, acc: 1 }), j, { an: true, slide: 1, gate: 100 });
    assert.deepEqual(a, b);
    assert.deepEqual(N.zelleAusSchritten(a, z), A.zelleAusSchritten(b, z), `write ${k}`);
    assert.deepEqual(N.zelleAusSchritten(a, null, { name: 'P', farbe: 2 }), A.zelleAusSchritten(b, null, { name: 'P', farbe: 2 }), `write new ${k}`);
    assert.equal(N.verborgenes(z, s), A.verborgenes(z, s), `hidden ${k}`);
    const n2 = [4, 8, 16, 32][Math.floor(r() * 4)];
    assert.deepEqual(N.kuerze(z, n2), A.kuerze(z, n2), `shorten ${k}`);
    for (const richtung of [undefined, 'bwd', 'pp', 'pp2', 'rnd']) {
      const zz = { ...z, ...(richtung ? { richtung } : {}), ...(r() < 0.3 ? { tempo_faktor: 0.5 } : {}) };
      const lauf = { muster: 1, ab_beat: Math.floor(r() * 4) };
      const beat = r() * 40;
      assert.equal(N.laeuferSchritt(lauf, zz, beat), A.laeuferSchritt(lauf, zz, beat), `light ${richtung} ${k}`);
    }
  }
  for (let g = 0; g <= 130; g += 5) assert.equal(N.gateLaenge(g), A.gateLaenge(g), `gate ${g}`);
  for (const l of [undefined, 0, -1, 0.01, 0.0625, 0.1, 0.125, 0.25, 0.2501, 0.3125, 1]) assert.equal(N.gateAus(l), A.gateAus(l), `gate of ${l}`);
  assert.equal(N.LL_UEBERLAPP, A.LL_UEBERLAPP);
});

const fein = (extra = {}) => ({ id: 'c', name: 'P', farbe: 1, art: 'midi', laenge_beats: 4, schritt: 0.125, noten: [], ...extra });

test('1/32: gate is a part of the step (50 percent = 0.0625 beat), legato reaches a quarter step over the next start', () => {
  assert.equal(N.gateLaenge(50, 0.125), 0.0625);
  assert.equal(N.gateLaenge(100, 0.125), 0.125 + 0.03125);
  assert.equal(N.gateLaenge(10, 0.125), 0.0125);
  assert.equal(N.gateAus(0.0625, 0.125), 50);
  assert.equal(N.gateAus(0.15625, 0.125), 100, 'longer than a step is legato');
  assert.equal(N.gateAus(0.125, 0.125), 100);
  assert.equal(N.gateAus(0.0625), 25, 'at 1/16 the same length is 25 percent: the old default stays');
});

test('1/32: 32 steps in 4 beats; a note at beat 0.375 is step 3; written steps sit on i x 0.125 with all six lanes', () => {
  const z = fein();
  assert.equal(N.zellenLaenge(z), 32);
  assert.equal(N.zellenLaenge({ ...z, laenge_beats: 2 }), 16);
  let s = N.schritteAusZelle(z, 32);
  s = N.setzeSchritt(s, 3, { an: true, ton: 40, gate: 50 });
  s = N.setzeSchritt(s, 4, { an: true, ton: 43, gate: 100, acc: 1, slide: 1 });
  s = N.setzeSchritt(s, 9, { an: true, ton: 36, penv: 3, mod: -20, tune: 12, chance: 75 });
  const w = N.zelleAusSchritten(s, z);
  assert.equal(w.schritt, 0.125); assert.equal(w.laenge_beats, 4);
  assert.deepEqual(w.noten.map((n) => [n.beat, n.laenge]), [[0.375, 0.0625], [0.5, 0.15625], [1.125, 0.0625]]);
  assert.equal(w.noten[2].chance, 75);
  assert.equal(w.huellkurven.length, 6);
  for (const h of w.huellkurven) assert.deepEqual(h.punkte.map((q) => q.beat), [0.375, 0.5, 1.125], 'a point on every note start');
  assert.deepEqual(N.schritteAusZelle(w, 32), s, 'read back');
  const lane = (alias) => w.huellkurven.find((h) => h.ziel === `geraet.k${N.LL_BAHNEN.find((b) => b.alias === alias).k}`);
  assert.equal(lane('acc').punkte[1].wert, 1, 'accent at step 4 (beat 0.5)'); assert.equal(lane('slide').punkte[1].wert, 1);
  assert.equal(lane('acc').punkte[0].wert, 0);
});

test('1/32: the note lengths of a step edit and a new cell at `vorgabe.schritt`', () => {
  const s = N.setzeSchritt(Array.from({ length: 32 }, N.schrittLeer), 31, { an: true });
  const w = N.zelleAusSchritten(s, null, { name: 'P1', farbe: 0, schritt: 0.125 });
  assert.equal(w.schritt, 0.125); assert.equal(w.laenge_beats, 4); assert.equal(w.noten[0].beat, 3.875);
  assert.equal('schritt' in N.zelleAusSchritten(N.schritteAusZelle(null, 16), null, { name: 'P1', farbe: 0 }), false);
});

test('1/32: the running light counts 32 steps in 4 beats, in every direction and with tempo_faktor', () => {
  const z = fein({ noten: [] });
  const lauf = { muster: 1, ab_beat: 0 };
  assert.equal(N.laeuferSchritt(lauf, z, 0.375), 3);
  assert.equal(N.laeuferSchritt(lauf, z, 3.99), 31);
  assert.equal(N.laeuferSchritt(lauf, z, 4.0625), 0, 'the pass is 4 beats');
  assert.equal(N.laeuferSchritt(lauf, { ...z, tempo_faktor: 2 }, 1), 16, 'twice as fast: 2 beats a pass');
  assert.equal(N.laeuferSchritt(lauf, { ...z, richtung: 'bwd' }, 0.0625), 31);
  assert.equal(N.laeuferSchritt(lauf, { ...z, richtung: 'pp' }, 4 - 0.0625), 31, 'ping-pong of 62 steps: the turn is at step 31');
  assert.equal(N.laeuferSchritt(lauf, { ...z, richtung: 'pp' }, 4), 30, 'then back: 30');
});

test('1/32: a note off the 1/32 grid is hidden, one on it is not; kuerze counts in 1/32 steps and keeps the field', () => {
  assert.equal(N.verborgenes(fein({ noten: [{ id: 'a', ton: 40, vel: 100, beat: 0.125, laenge: 0.0625 }] }), N.schritteAusZelle(fein(), 32)), false);
  assert.equal(N.verborgenes(fein({ noten: [{ id: 'a', ton: 40, vel: 100, beat: 0.0625, laenge: 0.0625 }] }), N.schritteAusZelle(fein(), 32)), true);
  const k = N.kuerze(fein({ noten: [{ id: 'a', ton: 40, vel: 100, beat: 1.875, laenge: 0.0625 }, { id: 'b', ton: 40, vel: 100, beat: 2, laenge: 0.0625 }],
    huellkurven: [{ ziel: 'geraet.k25', punkte: punkte([1.875, 2]) }] }), 16);
  assert.equal(k.laenge_beats, 2); assert.equal(k.schritt, 0.125);
  assert.deepEqual(k.noten.map((n) => n.beat), [1.875]); assert.deepEqual(k.huellkurven[0].punkte.map((q) => q.beat), [1.875]);
});

test('GRID conversion of a LOWLINE cell keeps the time and the notation: read at 1/16, refine, read at 1/32, and back', () => {
  const r = zufall(21);
  let geprueft = 0, zurueck = 0;
  const grund = {};
  for (let k = 0; k < 100; k++) {
    const L = [4, 8, 16][k % 3];
    const roh = zufallsZelle(r, L);
    roh.noten = roh.noten.filter((n) => Math.abs(n.beat * 4 - Math.round(n.beat * 4)) < 1e-9 && n.beat < L / 4 && n.laenge <= 0.25);
    const gross = N.schritteAusZelle(roh, L);
    const v = verfeinere(roh);
    if (!v.zelle) continue;
    geprueft++;
    const klein = N.schritteAusZelle(v.zelle, 2 * L);
    gross.forEach((g, i) => {
      assert.equal(klein[2 * i].an, g.an, `note ${k} ${i}`);
      assert.equal(klein[2 * i + 1].an, false);
      if (g.an) for (const f of ['ton', 'acc', 'slide', 'penv', 'penvd', 'mod', 'tune', 'chance', 'bed']) assert.equal(klein[2 * i][f], g[f], `${f} ${k} ${i}`);
    });
    if (L >= 8) {
      const b = vergroebere(v.zelle);
      if (!b.zelle) { grund[b.grund] = (grund[b.grund] ?? 0) + 1; continue; }
      zurueck++;
      assert.deepEqual(N.schritteAusZelle(b.zelle, L).map((x) => x.an), gross.map((x) => x.an), `back ${k}`);
      assert.equal(b.zelle.schritt, undefined);
    }
  }
  assert.ok(geprueft > 50, `only ${geprueft}`);
  assert.ok(zurueck > 20, `only ${zurueck} back, refused: ${JSON.stringify(grund)}`);
});
