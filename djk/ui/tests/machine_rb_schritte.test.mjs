import test from 'node:test';
import assert from 'node:assert/strict';
import { schritteAusZelle, zelleAusSchritten, setzeSchritt, RB_BASIS } from '../public/maschine/rb_schritte.js';

const P = () => ({ gate: 'pause', taste: 0, oktave: 0, akzent: false, slide: false });
const N = (taste, extra = {}) => ({ gate: 'note', taste, oktave: 0, akzent: false, slide: false, ...extra });
const H = () => ({ gate: 'halten', taste: 0, oktave: 0, akzent: false, slide: false });
const ohneId = (noten) => noten.map(({ id, ...r }) => r);

function linie() {
  const s = Array.from({ length: 16 }, P);
  s[0] = N(0, { akzent: true });
  s[2] = N(3, { slide: true });
  s[3] = N(5);
  s[4] = N(7); s[5] = H(); s[6] = H();          // tie of two steps
  s[8] = N(2, { oktave: 1, slide: true }); s[9] = H();   // slide out of a tie
  s[10] = N(4); s[11] = H();
  s[12] = N(0, { oktave: -1 });
  s[15] = N(11, { oktave: 2, slide: true });    // slide over the seam
  return s;
}
const vorgabe = { name: 'P1', farbe: '#fff' };

test('round trip of a 16-step line: read -> write -> read equal', () => {
  const s = linie();
  const z = zelleAusSchritten(s, null, vorgabe);
  assert.equal(z.laenge_beats, 4);
  assert.equal(z.art, 'midi');
  assert.deepEqual(schritteAusZelle(z, 16), s);
});

test('write -> read -> write is stable on notes (minus ids)', () => {
  const z1 = zelleAusSchritten(linie(), null, vorgabe);
  const z2 = zelleAusSchritten(schritteAusZelle(z1, 16), z1);
  assert.deepEqual(ohneId(z2.noten), ohneId(z1.noten));
});

test('written pitches, velocities and lengths', () => {
  const z = zelleAusSchritten(linie(), null, vorgabe);
  const by = (b) => z.noten.find((n) => n.beat === b);
  assert.equal(by(0).ton, RB_BASIS + 0);
  assert.equal(by(0).vel, 127);
  assert.equal(by(0).laenge, 0.125);
  assert.equal(by(0.5).laenge, 0.3125);          // slide
  assert.equal(by(1).laenge, 0.125 + 0.5);       // tie of two
  assert.equal(by(2).laenge, 0.25 * 2 + 0.0625); // slide out of a tie
  assert.equal(by(3.75).laenge, 0.3125);
  assert.equal(by(3).ton, RB_BASIS - 12);
});

test('slide on the last step over the seam reads back as slide', () => {
  const s = Array.from({ length: 16 }, P);
  s[15] = N(1, { slide: true });
  const z = zelleAusSchritten(s, null, vorgabe);
  assert.ok(z.noten[0].beat + z.noten[0].laenge > 4);
  assert.equal(schritteAusZelle(z, 16)[15].slide, true);
});

test('an old note keeps chance and bed after a pitch change', () => {
  const alt = { name: 'P1', farbe: '#fff', art: 'midi', laenge_beats: 4,
    noten: [{ id: 7, ton: 36, vel: 80, beat: 0, laenge: 0.125, chance: 0.5, bed: { x: 1 }, versatz: 0.01 }] };
  const s = setzeSchritt(schritteAusZelle(alt, 16), 0, { taste: 5 });
  const z = zelleAusSchritten(s, alt);
  assert.equal(z.noten.length, 1);
  assert.deepEqual(z.noten[0], { id: 7, ton: 41, vel: 80, beat: 0, laenge: 0.125, chance: 0.5, bed: { x: 1 }, versatz: 0.01 });
});

test('a chord keeps its upper note, display shows the lowest', () => {
  const alt = { name: 'P1', farbe: '#fff', art: 'midi', laenge_beats: 4,
    noten: [{ id: 1, ton: 43, vel: 100, beat: 0, laenge: 0.125 }, { id: 2, ton: 36, vel: 100, beat: 0, laenge: 0.125 }] };
  const s = schritteAusZelle(alt, 16);
  assert.equal(s[0].taste, 0);
  const z = zelleAusSchritten(setzeSchritt(s, 0, { akzent: true }), alt);
  assert.equal(z.noten.length, 2);
  assert.ok(z.noten.some((n) => n.id === 1 && n.ton === 43 && n.vel === 100));
  assert.ok(z.noten.some((n) => n.id === 2 && n.ton === 36 && n.vel === 127));
});

test('a note written by text with laenge 0.5 reads as one tie', () => {
  const z = { name: 'P1', farbe: '#fff', art: 'midi', laenge_beats: 4, noten: [{ ton: 40, vel: 100, beat: 0, laenge: 0.5 }] };
  const s = schritteAusZelle(z, 16);
  assert.equal(s[0].gate, 'note');
  assert.equal(s[1].gate, 'halten');
  assert.equal(s[2].gate, 'pause');
  assert.equal(s[0].slide, false);
});

test('halten after pause writes as pause', () => {
  const s = Array.from({ length: 16 }, P);
  s[3] = H();
  s[5] = N(0); s[6] = H();
  const z = zelleAusSchritten(s, null, vorgabe);
  assert.equal(z.noten.length, 1);
  assert.equal(z.noten[0].beat, 1.25);
  const back = schritteAusZelle(z, 16);
  assert.equal(back[3].gate, 'pause');
  assert.equal(back[6].gate, 'halten');
});

test('L = 8, null cell, out-of-range pitch, unplaceable notes', () => {
  assert.equal(schritteAusZelle(null, 16).length, 16);
  assert.ok(schritteAusZelle(null, 16).every((x) => x.gate === 'pause'));
  const s = Array.from({ length: 8 }, P);
  s[7] = N(2, { slide: true });
  const alt = { name: 'P1', farbe: '#f', art: 'midi', laenge_beats: 2, noten: [{ id: 9, ton: 50, vel: 100, beat: 3, laenge: 0.1 }] };
  const z = zelleAusSchritten(s, alt);
  assert.equal(z.laenge_beats, 2);
  assert.ok(z.noten.some((n) => n.id === 9));            // beat >= cell end kept
  assert.equal(schritteAusZelle(z, 8)[7].slide, true);   // over the seam of an 8-step cell
  const hoch = schritteAusZelle({ laenge_beats: 4, noten: [{ ton: 120, vel: 100, beat: 0, laenge: 0.1 }] }, 16);
  assert.equal(hoch[0].oktave, 2);
  assert.equal(hoch[0].ausserhalb, true);
});

test('setzeSchritt takes key and octave of the nearest earlier note step', () => {
  const s = Array.from({ length: 16 }, P);
  s[2] = N(7, { oktave: 1 });
  const t = setzeSchritt(s, 5, { gate: 'note' });
  assert.equal(t[5].taste, 7);
  assert.equal(t[5].oktave, 1);
  assert.equal(s[5].gate, 'pause');                       // input untouched
  assert.equal(setzeSchritt(s, 0, { gate: 'note' })[0].taste, 0);
});

test('a step edit rewrites only the changed step: off-grid notes and notes behind stay identical, the cell is never shortened', () => {
  const offGrid = { id: 'og', ton: 41, vel: 90, beat: 0.1, laenge: 0.1 };      // step 0 (floor), not on the grid
  const hinten = { id: 'h', ton: 48, vel: 80, beat: 6.5, laenge: 0.3 };        // behind the 4-beat window
  const a = { id: 'a', ton: 36, vel: 100, beat: 1, laenge: 0.125 };
  const b = { id: 'b', ton: 38, vel: 77, beat: 2, laenge: 0.125 };
  const alt = { name: 'P1', farbe: 1, art: 'midi', laenge_beats: 8, noten: [offGrid, a, b, hinten] };
  const s = schritteAusZelle(alt, 16);
  const z = zelleAusSchritten(setzeSchritt(s, 4, { akzent: true }), alt);   // step 4 = note a
  assert.equal(z.laenge_beats, 8, 'not capped to 4 beats');
  assert.ok(z.noten.includes(offGrid) && z.noten.includes(b) && z.noten.includes(hinten), 'untouched notes are the same objects');
  assert.equal(z.noten.find((n) => n.id === 'a').vel, 127);
  assert.equal(z.noten.length, 4);
});
