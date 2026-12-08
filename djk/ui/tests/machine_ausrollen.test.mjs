// Groove machines S3: unroller timing part (spec 3.5, plan S3). Pure functions, exact event lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rolleZeileAus, pruefeMaschinenZeile } from '../project/machine_ausrollen.ts';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { bjorklund, euklidMuster } from '../public/maschine/bar_euklid.js';

const takt = { typ: 'takt16', raster: 'takt' };
const rb = { typ: 'rb338', raster: 'takt' };
const info = (rast = []) => ({ rastend: () => new Set(rast) });
let nr = 0;
const note = (beat, laenge, ton, vel = 100, extra = {}) => ({ id: `n${++nr}`, beat, laenge, ton, vel, ...extra });
const zelle = (noten, extra = {}) => ({ id: 'c1', name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten, ...extra });
const liste = (m, z, i = info()) => rolleZeileAus(m, [z], i).strom[0].einlauf.n;
const pulse = (g) => g.map((x) => (x ? 'x' : '.')).join('');

test('16 straight 16ths: on/off pairs, ordering off before on at one beat', () => {
  const z = zelle(Array.from({ length: 16 }, (_, i) => note(i / 4, 0.25, 36)));
  const r = rolleZeileAus(takt, [z, null], info());
  assert.equal(r.K, 1);
  assert.equal(r.strom[1], null);
  const s = r.strom[0];
  assert.equal(s.pass_beats, 4);
  assert.deepEqual(s.einlauf, { n: s.schleife[0].n });
  assert.equal(s.einlauf.n.length, 32);
  assert.deepEqual(s.einlauf.n.slice(0, 5), [[0, 36, 100, 1], [0.25, 36, 0, 0], [0.25, 36, 100, 1], [0.5, 36, 0, 0], [0.5, 36, 100, 1]]);
  assert.deepEqual(s.einlauf.n.at(-1), [4, 36, 0, 0]);   // an off at exactly P is allowed
});

test('swing 66.67 delays odd steps by a triplet shuffle', () => {
  const z = zelle([note(0, 0.25, 36), note(0.25, 0.25, 36)]);
  const ev = liste({ ...takt, swing: 66.67 }, z);
  const aus = 0.25 + 0.25 * (2 * 66.67 / 100 - 1);
  assert.equal(ev[2][0], Math.round(aus * 1e9) / 1e9);
  assert.equal(ev[1][0], 0.25);                                  // off of step 0 at its end
  assert.equal(ev[2][3], 1);
  assert.equal(liste(takt, z)[2][0], 0.25);                      // swing absent = 50 = no shift
});

test('cell swing overrides the machine swing', () => {
  const noten = [note(0, 0.25, 36), note(0.25, 0.25, 36)];
  const ev = liste({ ...takt, swing: 50 }, zelle(noten, { swing: 66 }));
  const aus = 0.25 + 0.25 * (2 * 66 / 100 - 1);
  assert.equal(ev[2][0], Math.round(aus * 1e9) / 1e9);
  assert.equal(liste({ ...takt, swing: 50 }, zelle(noten))[2][0], 0.25, 'a cell without swing keeps the straight grid');
  assert.equal(liste({ ...takt, swing: 60 }, zelle(noten, { swing: 66 }))[2][0], Math.round(aus * 1e9) / 1e9, 'the cell wins over the machine');
});

test('swing 50 or 81 is refused, 51 and 80 are kept', () => {
  const p0 = neuesProjekt('x'); p0.live = true; p0.plaetze = [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }];
  const p1 = fuehreListeAus(p0, [{ befehl: 'maschine_neu', platz: 1, typ: 'rb338' }]).projekt;
  const sp = p1.spuren.find((s) => s.mzellen);
  const setze = (swing) => fuehreListeAus(p1, [{ befehl: 'maschine_zelle_setzen', spur_id: sp.id, slot: 1,
    zelle: { name: 'A', farbe: 1, art: 'midi', laenge_beats: 4, noten: [], swing } }]);
  for (const w of [50, 81, 66.5]) assert.throws(() => setze(w), (e) => e.grund === 'argument_ungueltig', `swing ${w}`);
  for (const w of [51, 80]) assert.equal(setze(w).projekt.spuren.find((s) => s.id === sp.id).mzellen[0].swing, w);
});

test('tempo_faktor 2 and 1/2 scale positions and pass length', () => {
  const z2 = zelle([note(1, 0.5, 40)], { tempo_faktor: 2 });
  const s2 = rolleZeileAus(takt, [z2], info()).strom[0];
  assert.equal(s2.pass_beats, 2);
  assert.deepEqual(s2.einlauf.n, [[0.5, 40, 100, 1], [0.75, 40, 0, 0]]);
  const zh = zelle([note(1, 0.5, 40)], { tempo_faktor: 0.5 });
  const sh = rolleZeileAus(takt, [zh], info()).strom[0];
  assert.equal(sh.pass_beats, 8);
  assert.deepEqual(sh.einlauf.n, [[2, 40, 100, 1], [3, 40, 0, 0]]);
});

test('versatz moves by percent of a sixteenth and never before the pass start', () => {
  const ev = liste(takt, zelle([note(1, 0.25, 40, 100, { versatz: 50 }), note(0, 0.25, 41, 100, { versatz: -50 })]));
  assert.deepEqual(ev.filter((e) => e[3] === 1), [[0, 41, 100, 1], [1.125, 40, 100, 1]]);
});

test('wdh 3 splits the note into three hits over its length', () => {
  const ev = liste(takt, zelle([note(0, 0.75, 40, 90, { wdh: 3 })]));
  assert.deepEqual(ev, [[0, 40, 90, 1], [0.25, 40, 0, 0], [0.25, 40, 90, 1], [0.5, 40, 0, 0], [0.5, 40, 90, 1], [0.75, 40, 0, 0]]);
});

test('retrig rate 9 (1/16) over one beat with vfad -64 and +32', () => {
  const neg = liste(takt, zelle([note(0, 1, 40, 100, { retrig: { rate: 9, vfad: -64 } })])).filter((e) => e[3] === 1);
  assert.deepEqual(neg.map((e) => e[0]), [0, 0.25, 0.5, 0.75]);
  assert.deepEqual(neg.map((e) => e[2]), [100, 67, 33, 1]);       // 1 -> 0, clamped to 1
  const pos = liste(takt, zelle([note(0, 1, 40, 100, { retrig: { rate: 9, vfad: 32 } })])).filter((e) => e[3] === 1);
  assert.deepEqual(pos.map((e) => e[2]), [50, 67, 83, 100]);      // 0.5 -> 1
});

test('retrig rate 16 (1/80): 20 hits per beat, interval 0.05', () => {
  const ev = liste(takt, zelle([note(0, 1, 40, 100, { retrig: { rate: 16, vfad: -64 } })]));
  const an = ev.filter((e) => e[3] === 1), aus = ev.filter((e) => e[3] === 0);
  assert.equal(an.length, 20);
  assert.equal(an[1][0], 0.05);
  assert.equal(an[19][2], 1);
  assert.equal(aus.at(-1)[0], 1);
});

test('slide inside the pass: the off of the overlapping note is art 2 at the next start', () => {
  const ev = liste(rb, zelle([note(0, 1, 36), note(0.5, 0.25, 38)]));
  assert.deepEqual(ev, [[0, 36, 100, 1], [0.5, 38, 100, 1], [0.5, 36, 0, 2], [0.75, 38, 0, 0]]);
});

test('slide over the pass seam: art 2 at P when the note reaches into the first note of the next pass', () => {
  const ev = liste(rb, zelle([note(0, 0.25, 36), note(3.5, 1, 38)]));
  assert.deepEqual(ev.at(-1), [4, 38, 0, 2]);
  // a note that ends before the first note of the next pass stays a plain off at P
  const ev2 = liste(rb, zelle([note(1, 0.25, 36), note(3.5, 1, 38)]));
  assert.deepEqual(ev2.at(-1), [4, 38, 0, 0]);
});

test('euclid: Bjorklund E(3,8) and E(5,8), rotation, xor, sub', () => {
  assert.equal(pulse(bjorklund(3, 8)), 'x..x..x.');
  assert.equal(pulse(bjorklund(5, 8)), 'x.xx.xx.');
  const e = (o) => ({ p1: 5, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or', ...o });
  assert.equal(pulse(euklidMuster(e({ r1: 1 }), 8)), '.x.xx.xx');
  assert.equal(pulse(euklidMuster(e({ tro: 1 }), 8)), '.x.xx.xx');
  assert.equal(pulse(euklidMuster(e({ p1: 3, p2: 5, op: 'xor' }), 8)), '..x..x..');
  assert.equal(pulse(euklidMuster(e({ p1: 5, p2: 3, op: 'sub' }), 8)), '..x..x..');
  assert.equal(pulse(euklidMuster(e({ p1: 3, p2: 5, op: 'and' }), 8)), 'x..x..x.');
});

test('euclid row replaces the own notes and takes vel and length of the first stored note', () => {
  const z = zelle([note(2, 0.5, 36, 80), note(1, 0.25, 38, 70)],
    { laenge_beats: 2, zeilen: { 36: { euklid: { p1: 3, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' } } } });
  const ev = liste(takt, z);
  const an36 = ev.filter((e) => e[3] === 1 && e[1] === 36);
  assert.deepEqual(an36.map((e) => [e[0], e[2]]), [[0, 80], [0.75, 80], [1.5, 80]]);   // x..x..x. over 8 steps of 0.25
  assert.equal(ev.filter((e) => e[1] === 38).length, 2);                                // pitch 38 has no euclid: own note stays
  assert.deepEqual(ev.find((e) => e[1] === 36 && e[3] === 0), [0.5, 36, 0, 0]);          // laenge 0.5 of the stored note
});

test('latched lock lane: every note-on carries the lane value as a knob triple', () => {
  const z = zelle([note(0, 0.25, 36), note(2, 0.25, 36)],
    { huellkurven: [{ ziel: 'geraet.k42', punkte: [{ beat: 0, wert: 0 }, { beat: 4, wert: 1 }] }] });
  const ev = liste(takt, z, info([41]));
  assert.deepEqual(ev[0], [0, 36, 100, 1, [[41, 0, 0]]]);
  assert.deepEqual(ev.find((e) => e[0] === 2 && e[3] === 1), [2, 36, 100, 1, [[41, 0.5, 0]]]);
  assert.equal(ev[1].length, 4);                                  // offs carry no triples
});

test('a lock lane on an unlatched knob or on an rb338 is refused huellkurve_ziel', () => {
  const z = zelle([note(0, 0.25, 36)], { huellkurven: [{ ziel: 'geraet.k42', punkte: [{ beat: 0, wert: 0.5 }] }] });
  assert.equal(pruefeMaschinenZeile(takt, [z], info([3])).grund, 'huellkurve_ziel');
  assert.equal(pruefeMaschinenZeile(takt, [z], info([41])), null);
  const zr = zelle([note(0, 0.25, 36)], { huellkurven: [{ ziel: 'geraet.cutoff', punkte: [{ beat: 0, wert: 0.5 }] }] });
  assert.equal(pruefeMaschinenZeile(rb, [zr], info([41])).grund, 'huellkurve_ziel');
  assert.throws(() => rolleZeileAus(rb, [zr], info()), { grund: 'huellkurve_ziel' });
});

test('kit: regler mapped to indices, omitted under perform', () => {
  const zr = zelle([], { regler: { cutoff: 0.4, lautstaerke: 0.9 } });
  assert.deepEqual(rolleZeileAus(rb, [zr], info()).strom[0].regler, [[0, 0.9], [2, 0.4]]);
  const zb = zelle([], { regler: { k42: 0.25, k1: 1 } });
  assert.deepEqual(rolleZeileAus(takt, [zb], info()).strom[0].regler, [[0, 1], [41, 0.25]]);
  assert.equal('regler' in rolleZeileAus({ ...takt, perform: true }, [zb], info()).strom[0], false);
  assert.equal('regler' in rolleZeileAus(takt, [zelle([])], info()).strom[0], false);
});

test('cap refusal: more than 2048 events in one pass, and more than 16384 per stream, name track and slot', () => {
  const viele = zelle(Array.from({ length: 1100 }, (_, i) => note((i % 128) / 4, 0.25, 30 + (i % 40))), { laenge_beats: 32 });
  const f = pruefeMaschinenZeile(takt, [viele], { rastend: () => new Set(), slot: 5, spurNamen: ['M1.1'] });
  assert.equal(f.grund, 'zu_viele_ereignisse');
  assert.match(f.text, /M1.1 slot 5: more than 2048 events in one pass/);
  const ok = zelle(Array.from({ length: 1000 }, (_, i) => note((i % 128) / 4, 0.25, 30 + (i % 40))), { laenge_beats: 32 });
  assert.equal(pruefeMaschinenZeile(takt, [ok], info()), null);   // 2000 events, 4000 in the stream
});

test('overlaps: slide (art 2) only on the RB-338 into another pitch; a TAKT trig and a same-pitch overlap end the old note with art 0 first', () => {
  // two 16ths of the same pitch, each half a beat long (gate longer than the step)
  const gleich = zelle([note(0, 0.5, 60), note(0.25, 0.5, 60)]);
  const t = liste(takt, gleich);
  assert.deepEqual(t.filter((e) => e[0] === 0.25).map((e) => e[3]), [0, 1]);   // off of the first, then the new on
  assert.ok(!t.some((e) => e[3] === 2));
  const r = liste(rb, gleich);
  assert.deepEqual(r.filter((e) => e[0] === 0.25).map((e) => e[3]), [0, 1]);   // same pitch on the RB-338: retrigger, no slide
  // another pitch: the RB-338 slides, TAKT cuts
  const anders = zelle([note(0, 0.5, 60), note(0.25, 0.5, 62)]);
  assert.deepEqual(liste(rb, anders).filter((e) => e[0] === 0.25).map((e) => e[3]), [1, 2]);
  assert.deepEqual(liste(takt, anders).filter((e) => e[0] === 0.25).map((e) => e[3]), [0, 1]);
});

test('kinds decide per track in a mixed row', () => {
  const frei = { typ: 'frei', raster: 'takt' };
  const arten = ['rb', 'bk'];
  const mi = (rast = []) => ({ rastend: () => new Set(rast), arten });
  const z = () => zelle([note(0, 1, 36), note(0.5, 0.25, 38)]);
  const r = rolleZeileAus(frei, [z(), z()], mi());
  const art0 = (s) => s.einlauf.n.filter((e) => e[0] === 0.5 && e[3] !== 1).map((e) => e[3]);
  assert.deepEqual(art0(r.strom[0]), [2], 'track 1 (rb): the overlap into another pitch slides');
  assert.deepEqual(art0(r.strom[1]), [0], 'track 2 (bk): a new trig cuts the old note');
  const lane = { huellkurven: [{ ziel: 'geraet.k3', punkte: [{ beat: 0, wert: 0.5 }] }] };
  assert.equal(pruefeMaschinenZeile(frei, [null, zelle([note(0, 0.25, 36)], lane)], mi([2])), null, 'a lock lane on the bk track is accepted');
  const f = pruefeMaschinenZeile(frei, [zelle([note(0, 0.25, 36)], lane), null], mi([2]));
  assert.equal(f.grund, 'huellkurve_ziel', 'on the rb track it is refused');
  assert.match(f.text, /not a latched knob/);
  // knob names: RB names on the rb track, k<n> on the bk track
  const k = rolleZeileAus(frei, [zelle([note(0, 1, 36)], { regler: { cutoff: 0.4 } }), zelle([note(0, 1, 36)], { regler: { k3: 0.4 } })], mi());
  assert.ok(k.strom[0].regler?.length === 1 && k.strom[1].regler?.length === 1, JSON.stringify([k.strom[0].regler, k.strom[1].regler]));
});
