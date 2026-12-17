// S-FEIN F3, RB-338 reader and writer (rb_schritte.js) at the step of the cell: 1/16 (no `schritt`) must give the result of main bit for bit, 1/32 (`schritt: 0.125`)
// the same notation in half the time. The old code is the copy tests/helpers/rb_schritte_alt.mjs (delete it after the merge).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as N from '../public/maschine/rb_schritte.js';
import * as A from './helpers/rb_schritte_alt.mjs';
import { verfeinere, vergroebere } from '../public/maschine/schritt_grid.js';

// a small deterministic generator
const zufall = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const ohneId = (noten) => noten.map(({ id, ...r }) => r);

function zufallsZelle(r, L) {
  const noten = [];
  let id = 0;
  for (let i = 0; i < L; i++) {
    if (r() < 0.45) continue;
    const roh = r();
    noten.push({ id: `n${id++}`, ton: 30 + Math.floor(r() * 50), vel: r() < 0.25 ? 127 : 90 + Math.floor(r() * 20), beat: i / 4 + (roh < 0.1 ? 0.0625 : 0),
      laenge: [0.125, 0.25, 0.3125, 0.375, 0.5625, 0.75, 1.0625, 0.0625][Math.floor(r() * 8)] });
    if (r() < 0.1) noten.push({ id: `n${id++}`, ton: 60, vel: 100, beat: i / 4, laenge: 0.125 });   // a chord on a step
  }
  if (r() < 0.2) noten.push({ id: `n${id++}`, ton: 40, vel: 100, beat: L / 4 + 0.25, laenge: 0.125 });   // beyond the end
  return { id: 'c', name: 'P', farbe: 1, art: 'midi', laenge_beats: L / 4, noten, regler: { cutoff: 0.3 } };
}
const zufallsSchritt = (r, s) => {
  const art = Math.floor(r() * 5);
  if (art === 0) return { gate: 'pause', taste: 0, oktave: 0, akzent: false, slide: false };
  if (art === 1) return { gate: 'halten', taste: 0, oktave: 0, akzent: false, slide: false };
  return { gate: 'note', taste: Math.floor(r() * 13), oktave: Math.floor(r() * 4) - 1, akzent: r() < 0.3, slide: r() < 0.3 };
};

test('without `schritt` the reader and the writer give the result of main (400 random cells, lengths 4 to 32, 1/16 and the old constants)', () => {
  const r = zufall(7);
  assert.equal(N.RB_GATE, A.RB_GATE); assert.equal(N.RB_UEBERLAPP, A.RB_UEBERLAPP);
  for (let k = 0; k < 400; k++) {
    const L = [4, 8, 16, 32][k % 4];
    const z = zufallsZelle(r, L);
    assert.deepEqual(N.schritteAusZelle(z, L), A.schritteAusZelle(z, L), `read ${k}`);
    assert.deepEqual(N.schritteAusZelle(z), A.schritteAusZelle(z), `read, own length ${k}`);
    const s = N.schritteAusZelle(z, L).map((x) => (r() < 0.3 ? zufallsSchritt(r, x) : x));
    assert.deepEqual(N.zelleAusSchritten(s, z), A.zelleAusSchritten(s, z), `write ${k}`);
    assert.deepEqual(N.zelleAusSchritten(s, null, { name: 'P', farbe: 2 }), A.zelleAusSchritten(s, null, { name: 'P', farbe: 2 }), `write new ${k}`);
    const i = Math.floor(r() * L);
    assert.deepEqual(N.setzeSchritt(s, i, { gate: 'note', taste: 3 }), A.setzeSchritt(s, i, { gate: 'note', taste: 3 }));
  }
  assert.deepEqual(N.schritteAusZelle(null, 16), A.schritteAusZelle(null, 16));
});

test('gate and overlap are parts of the step: half and a quarter', () => {
  assert.equal(N.gateBeats(0.25), N.RB_GATE); assert.equal(N.ueberlappBeats(0.25), N.RB_UEBERLAPP);
  assert.equal(N.gateBeats(0.125), 0.0625); assert.equal(N.ueberlappBeats(0.125), 0.03125);
});

const P = () => ({ gate: 'pause', taste: 0, oktave: 0, akzent: false, slide: false });
const NOTE = (taste, extra = {}) => ({ gate: 'note', taste, oktave: 0, akzent: false, slide: false, ...extra });
const H = () => ({ gate: 'halten', taste: 0, oktave: 0, akzent: false, slide: false });
const fein = (extra = {}) => ({ id: 'c', name: 'P', farbe: 1, art: 'midi', laenge_beats: 4, schritt: 0.125, noten: [], ...extra });

test('a new 1/32 cell: 32 steps are 4 beats, `schritt` is written, a 1/16 cell never carries the field', () => {
  const s = Array.from({ length: 32 }, P); s[3] = NOTE(4);
  const z = N.zelleAusSchritten(s, null, { name: 'P1', farbe: 0, schritt: 0.125 });
  assert.equal(z.schritt, 0.125); assert.equal(z.laenge_beats, 4);
  assert.deepEqual(ohneId(z.noten), [{ ton: 40, vel: 100, beat: 0.375, laenge: 0.0625 }], 'step 3 of 1/32 is beat 0.375, the gate is half a step');
  const g = N.zelleAusSchritten(Array.from({ length: 16 }, P), null, { name: 'P1', farbe: 0 });
  assert.equal('schritt' in g, false);
});

test('1/32: note, accent, slide and tie in steps of 0.125 beat; the reader gives back what the writer wrote', () => {
  const s = Array.from({ length: 32 }, P);
  s[0] = NOTE(0, { akzent: true });
  s[2] = NOTE(3, { slide: true });      // slides into step 3
  s[3] = NOTE(5);
  s[8] = NOTE(7); s[9] = H(); s[10] = H(); s[11] = H();   // a tie over three more steps
  s[31] = NOTE(11, { oktave: 2, slide: true });           // slide over the seam
  const z = N.zelleAusSchritten(s, fein());
  const bei = (b) => z.noten.find((n) => Math.abs(n.beat - b) < 1e-9);
  assert.equal(bei(0).vel, 127, 'accent stays vel 127'); assert.equal(bei(0).laenge, 0.0625);
  assert.equal(bei(0.25).laenge, 0.125 + 0.03125, 'slide: one step and a quarter step over the next start');
  assert.equal(bei(0.375).laenge, 0.0625);
  assert.equal(bei(1).laenge, 0.0625 + 3 * 0.125, 'tie: the gate and three steps');
  assert.deepEqual(N.schritteAusZelle(z, 32), s);
  assert.equal(z.laenge_beats, 4, 'a step edit never changes the cell length');
});

test('1/32 slide is the overlap with the next note, whatever its length in steps', () => {
  const z = fein({ noten: [{ id: 'a', ton: 40, vel: 100, beat: 0.5, laenge: 0.15625 }, { id: 'b', ton: 43, vel: 100, beat: 0.625, laenge: 0.0625 },
    { id: 'c', ton: 45, vel: 100, beat: 1, laenge: 0.0625 }] });
  const s = N.schritteAusZelle(z, 32);
  assert.equal(s[4].slide, true); assert.equal(s[5].slide, false); assert.equal(s[8].slide, false);
  assert.equal(s[5].gate, 'note'); assert.equal(s[6].gate, 'pause', 'no tie after a slide of a single step');
});

test('1/16 and 1/32 of the same time read alike: verfeinere keeps notes, ties and slides in place (twice the steps)', () => {
  const r = zufall(11);
  let gepruft = 0;
  for (let k = 0; k < 120; k++) {
    const L = [4, 8, 16][k % 3];
    const roh = zufallsZelle(r, L);
    roh.noten = roh.noten.filter((n) => Math.abs(n.beat * 4 - Math.round(n.beat * 4)) < 1e-9 && n.beat < L / 4);
    const gross = N.schritteAusZelle(roh, L);
    const v = verfeinere(roh);
    if (!v.zelle) continue;
    gepruft++;
    const klein = N.schritteAusZelle(v.zelle, 2 * L);
    gross.forEach((g, i) => {
      assert.equal(klein[2 * i].gate === 'note', g.gate === 'note', `note k${k} i${i}`);
      assert.equal(klein[2 * i].slide, g.slide, `slide k${k} i${i}`);
      assert.equal(klein[2 * i].akzent, g.akzent, `accent k${k} i${i}`);
      if (g.gate !== 'note') assert.notEqual(klein[2 * i].gate, 'note');
      if (klein[2 * i + 1].gate === 'note') assert.fail('a step in between must stay empty');
    });
    // and back: nothing sits on an odd 1/32 step, so the 1/16 cell is the one we started from
    if (L >= 8) {
      const z = vergroebere(v.zelle);
      assert.ok(z.zelle, `back k${k}`);
      assert.deepEqual(ohneId(z.zelle.noten), ohneId(roh.noten));
    }
  }
  assert.ok(gepruft > 60, `only ${gepruft} cells could be refined`);
});

test('the reader places a note by its step of the cell: 0.375 is step 1 of a 1/16 cell and step 3 of a 1/32 cell', () => {
  const n = { id: 'a', ton: 40, vel: 100, beat: 0.375, laenge: 0.0625 };
  const grob = N.schritteAusZelle({ id: 'c', laenge_beats: 4, noten: [n] }, 16);
  assert.equal(grob[1].gate, 'note');
  const f = N.schritteAusZelle(fein({ noten: [n] }), 32);
  assert.equal(f[3].gate, 'note'); assert.equal(f.filter((x) => x.gate === 'note').length, 1);
});

test('the length of a cell without L is counted in its own step', () => {
  assert.equal(N.schritteAusZelle(fein({ laenge_beats: 2 })).length, 16);
  assert.equal(N.schritteAusZelle({ id: 'c', laenge_beats: 2, noten: [] }).length, 8);
});
