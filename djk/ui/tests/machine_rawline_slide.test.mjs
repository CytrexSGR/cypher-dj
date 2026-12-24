// RAWLINE slide, all ways in: a slide on a rawline track is "overlap + lock k26 = 1 on the TARGET note" (spec 2.2: the voice glides only on a legato note
// whose slide lock is set). Housing (reference), text (reader, writer, round trip), MIDI in and out, random and mutate. lowline reads the same way (its
// graph latches k26 on the trig of the target note), so since the lowline gap closing its writers use the same target meaning (profile `slideZiel`); the
// lowline cases here pin that. Also the default gate of a text note (50 % like RW_GATE).
import test from 'node:test';
import assert from 'node:assert/strict';
import { pruefeProjekt } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { fuehreListeAus } from '../project/commands.ts';
import { BASS_PROFILE } from '../project/machine_bass_punkte.ts';
import { leseMaschinenText, maschinenTextBefehle, schreibeMusterText } from '../project/machine_text.ts';
import { zelleZuMidiNoten, midiNotenZuZelle } from '../project/machine_midi_zelle.ts';
import { zufallsZelle, mutierteZelle } from '../project/machine_random.ts';
import { RW_GATE, schritteAusZelle, zelleAusSchritten, setzeSchritt, schrittLeer } from '../public/maschine/rawline.js';

const RAW = BASS_PROFILE['rawline-stimme'], LOW = BASS_PROFILE['lowline-stimme'];
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => {
  const p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], 'live');
  return p;
};
const maschine = (typ) => lauf(live(), { befehl: 'maschine_neu', platz: 1, typ });
const gruppeAn = (p) => p.gruppen.find((g) => g.id === p.plaetze[0].gruppe);
const zelleVon = (p) => p.spuren.filter((s) => s.ausgang?.id === gruppeAn(p).id)[0].mzellen[0];
const schreibe = (p, text) => {
  const b = maschinenTextBefehle(p, 1, text);
  assert.ok(Array.isArray(b), JSON.stringify(b));
  const q = lauf(p, ...b);
  assert.ok('projekt' in pruefeProjekt(JSON.parse(JSON.stringify(q))));
  return { p: q, zelle: zelleVon(q) };
};
const bahn = (z, k) => (z.huellkurven ?? []).find((h) => h.ziel === `geraet.k${k}`);
const wertBei = (z, k, beat) => bahn(z, k)?.punkte.find((q) => Math.abs(q.beat - beat) < 1e-6)?.wert;
const sortiert = (z) => [...z.noten].sort((a, b) => a.beat - b.beat);
/** the invariant of a rawline cell: a note carries slide 1 exactly when the note before it reaches over its start; for the first note that is the last
 *  note over the seam (the cell repeats) */
function pruefeZiel(z, wo) {
  const n = sortiert(z);
  n.forEach((x, j) => {
    const vor = j > 0 ? n[j - 1] : n.length > 1 ? { beat: n[n.length - 1].beat - z.laenge_beats, laenge: n[n.length - 1].laenge } : null;
    const ueber = vor !== null && vor.beat + vor.laenge > x.beat + 1e-6;
    assert.equal((wertBei(z, 26, x.beat) ?? 0) >= 0.5, ueber, `${wo}: note ${j} at ${x.beat}`);
  });
}
const sperren = (z) => [wertBei(z, 25, 0), wertBei(z, 26, 0)];
const K = JSON.stringify;

// ---- text ----
const T = 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . d1^ . e1 . . .\n';

test('text: ^ on a rawline track writes the overlap AND slide 1 on the target note', () => {
  const { zelle } = schreibe(maschine('rawline'), T);
  const n = sortiert(zelle);
  assert.ok(n[1].beat + n[1].laenge > n[2].beat, 'the overlap');
  assert.deepEqual(n.map((x) => wertBei(zelle, 26, x.beat)), [0, 0, 1], 'the lock sits on the TARGET e1, not on the source d1');
  pruefeZiel(zelle, 'text');
});

test('text: a slide at the end of the pattern wraps over the seam onto the first note', () => {
  const { zelle } = schreibe(maschine('rawline'), 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . . . d1 . . e1^\n');
  assert.equal(wertBei(zelle, 26, 0), 1, 'the first note is the target of the wrap');
  assert.equal(wertBei(zelle, 26, 1.75), 0);
});

test('text: an explicit werte slide stays possible, and it wins over the one the ^ derives', () => {
  const a = schreibe(maschine('rawline'), 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . d1 . e1\nwerte slide  1/16  . . 1\n').zelle;
  assert.deepEqual(sortiert(a).map((x) => wertBei(a, 26, x.beat)), [0, 1, 0], 'werte slide alone: the lock without the overlap');
  const b = schreibe(maschine('rawline'), 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . d1^ . e1\nwerte slide  1/16  . . . . 0\n').zelle;
  assert.deepEqual(sortiert(b).map((x) => wertBei(b, 26, x.beat)), [0, 0, 0], 'an explicit 0 on the target wins');
});

test('text: the note length default of a rawline track is 50 % of the cell (RW_GATE), a tie holds, werte len still wins', () => {
  const { zelle } = schreibe(maschine('rawline'), 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . d1 ~ e1 . f1\nwerte len  1/16  . . . . . . 0.75\n');
  const n = sortiert(zelle);
  assert.equal(RW_GATE, 50);
  assert.deepEqual(n.map((x) => x.laenge), [0.125, 0.5, 0.125, 0.1875]);
  assert.equal(n[0].laenge, 0.25 * RW_GATE / 100, 'no full cells: the notes do not touch');
});

test('text: lowline writes half cells and the lock of a ^ on the target note, like rawline', () => {
  const { zelle } = schreibe(maschine('lowline'), T);
  const n = sortiert(zelle);
  assert.equal(n[0].laenge, 0.25 * RW_GATE / 100, 'a plain lowline note is half a cell: notes that touch are no legato by accident');
  assert.ok(n[1].beat + n[1].laenge > n[2].beat, 'the overlap');
  assert.deepEqual(n.map((x) => wertBei(zelle, 26, x.beat)), [0, 0, 1], 'the lock sits on the TARGET note');
  pruefeZiel(zelle, 'lowline text');
});

test('text round trip: write, read, write again gives the same text and the same cell; the ^ alone says the slide', () => {
  const { p, zelle } = schreibe(maschine('rawline'), T + 'werte acc  1/16  1 . 1\n');
  const text = schreibeMusterText(p, 1, 1);
  assert.match(text, /d1\^/);
  assert.doesNotMatch(text, /werte slide/, 'the lock the ^ implies is not written out');
  const q = schreibe(maschine('rawline'), text);
  assert.equal(K(q.zelle.noten.map(({ id, ...r }) => r)), K(zelle.noten.map(({ id, ...r }) => r)));
  assert.equal(K(q.zelle.huellkurven), K(zelle.huellkurven));
  assert.equal(schreibeMusterText(q.p, 1, 1), text);
});

test('text round trip: a lock the ^ does not imply is written (and an explicit 0 under a ^)', () => {
  const a = schreibe(maschine('rawline'), 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . d1 . e1\nwerte slide  1/16  . . 1\n');
  const ta = schreibeMusterText(a.p, 1, 1);
  assert.match(ta, /werte slide/);
  assert.equal(K(schreibe(maschine('rawline'), ta).zelle.huellkurven), K(a.zelle.huellkurven));
  const b = schreibe(maschine('rawline'), 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . d1^ . e1\nwerte slide  1/16  . . . . 0\n');
  const tb = schreibeMusterText(b.p, 1, 1);
  assert.equal(K(schreibe(maschine('rawline'), tb).zelle.huellkurven), K(b.zelle.huellkurven));
});

// ---- housing (the reference) ----
test('housing: SLIDE on a step gives the overlap on the note before and the lock on the step itself', () => {
  let st = Array.from({ length: 16 }, schrittLeer);
  for (const [i, ton] of [[0, 36], [1, 38], [2, 40]]) st = setzeSchritt(st, i, { an: true, ton });
  st = setzeSchritt(st, 1, { slide: 1 });
  const z = zelleAusSchritten(st, null, { name: 'A', farbe: 1 });
  pruefeZiel(z, 'housing');
  assert.equal(wertBei(z, 26, 0.25), 1);
  assert.equal(schritteAusZelle(z, 16)[1].slide, 1, 'and the housing reads it back on the same step');
  assert.equal(schritteAusZelle(z, 16)[0].slide, 0);
});

// ---- MIDI ----
const M = (beat, ton, laenge, vel = 100) => ({ beat, laenge, ton, vel });
let nr = 0;
const id = () => `n${++nr}`;

test('MIDI in: an overlap sets the lock on the TARGET note on rawline and on lowline', () => {
  const noten = [M(0, 36, 0.1), M(0.25, 38, 0.4), M(0.5, 40, 0.1), M(0.75, 43, 0.1)];   // the second note reaches over the third start
  const r = midiNotenZuZelle(null, noten, { profil: RAW, neueId: id });
  assert.deepEqual([0, 0.25, 0.5, 0.75].map((b) => wertBei(r, 26, b)), [0, 0, 1, 0]);
  pruefeZiel(r, 'midi in');
  const l = midiNotenZuZelle(null, noten, { profil: LOW, neueId: id });
  assert.deepEqual([0, 0.25, 0.5, 0.75].map((b) => wertBei(l, 26, b)), [0, 0, 1, 0], 'lowline: the target too');
});

test('MIDI out: the lock on the target note makes the note before it reach over; the lock on the source does nothing, on rawline and on lowline', () => {
  const noten = [0, 1, 2, 3].map((i) => ({ id: `q${i}`, beat: i * 0.25, laenge: 0.125, ton: 36 + i, vel: 100 }));
  const lane = (k, f) => ({ ziel: `geraet.k${k}`, punkte: noten.map((x, i) => ({ beat: x.beat, wert: f(i), form: 'sprung' })) });
  const z = { name: 'A', farbe: 1, art: 'midi', laenge_beats: 4, noten, huellkurven: [lane(25, () => 0), lane(26, (i) => (i === 2 ? 1 : 0))] };
  const m = zelleZuMidiNoten(z, RAW);
  assert.ok(m[1].beat + m[1].laenge > m[2].beat + 1e-9, 'note 1 reaches over the start of the locked note 2');
  assert.ok(Math.abs(m[2].laenge - 0.125) < 1e-9, 'the locked note itself keeps its length');
  const l = zelleZuMidiNoten(z, LOW);
  assert.ok(l[1].beat + l[1].laenge > l[2].beat + 1e-9 && Math.abs(l[2].laenge - 0.125) < 1e-9, 'lowline reads the target too');
});

test('MIDI round trip on rawline: cell -> file notes -> cell keeps the lock on the target', () => {
  const r = midiNotenZuZelle(null, [M(0, 36, 0.1), M(0.25, 38, 0.4), M(0.5, 40, 0.1)], { profil: RAW, neueId: id });
  const hin = zelleZuMidiNoten(r, RAW);
  const zurueck = midiNotenZuZelle(null, hin, { profil: RAW, neueId: id });
  assert.equal(K(zurueck.huellkurven), K(r.huellkurven));
});

// ---- random and mutate ----
const leereZelle = () => ({ name: 'A', farbe: 1, art: 'midi', laenge_beats: 4, noten: [] });
const kontext = (profil) => ({ profil, neueId: id });

test('random on rawline (noten, akzente, alles): the lock sits on the note after an overlap, every time', () => {
  for (const modus of ['alles', 'noten', 'akzente']) {
    for (let seed = 1; seed <= 40; seed++) {
      // `noten` and `akzente` work on a cell that already has notes and locks (steps that keep a note keep their values)
      const start = modus === 'alles' ? leereZelle() : zufallsZelle(leereZelle(), 99 + seed, 'alles', kontext(RAW));
      const z = zufallsZelle(start, seed, modus, kontext(RAW));
      pruefeZiel(z, `random ${modus} seed ${seed}`);
      for (const x of z.noten) assert.ok(wertBei(z, 26, x.beat) !== undefined, 'a point on every note');
    }
  }
  const alleMit = Array.from({ length: 40 }, (_, s) => zufallsZelle(leereZelle(), s + 1, 'alles', kontext(RAW)))
    .some((z) => z.noten.some((x) => (wertBei(z, 26, x.beat) ?? 0) >= 0.5));
  assert.ok(alleMit, 'slides do occur (15 %)');
});

test('random on lowline: the lane value sits on the target note, like on rawline', () => {
  for (const seed of [3, 4, 5]) pruefeZiel(zufallsZelle(leereZelle(), seed, 'alles', kontext(LOW)), `lowline seed ${seed}`);
});

test('mutate on rawline: after any number of rounds the lock still sits on the note after an overlap', () => {
  let z = zufallsZelle(leereZelle(), 5, 'alles', kontext(RAW));
  pruefeZiel(z, 'start');
  for (let seed = 1; seed <= 60; seed++) {
    z = mutierteZelle(z, seed, 0.4, kontext(RAW));
    pruefeZiel(z, `mutate ${seed}`);
  }
});

// ---- the seam: the last note reaches over the cell end only with the lock on the first note ----
const NAHT = 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . . . d1 . . e1^\n';

test('seam: a text slide over the seam is a valid cell (lock on the first note, last note reaches over)', () => {
  const { zelle } = schreibe(maschine('rawline'), NAHT);
  const n = sortiert(zelle);
  assert.ok(n[2].beat + n[2].laenge > zelle.laenge_beats, 'reaches over the seam');
  pruefeZiel(zelle, 'text seam');
});

test('seam: random and mutate never leave an overlap over the seam without the lock on the first note', () => {
  const { zelle } = schreibe(maschine('rawline'), NAHT);
  for (const modus of ['akzente', 'noten', 'alles']) {
    for (let seed = 1; seed <= 40; seed++) pruefeZiel(zufallsZelle(zelle, seed, modus, kontext(RAW)), `seam ${modus} seed ${seed}`);
  }
  for (let seed = 1; seed <= 40; seed++) pruefeZiel(mutierteZelle(zelle, seed, 0.3, kontext(RAW)), `seam mutate seed ${seed}`);
});

test('seam: MIDI out cuts a last note that reaches over the seam without the lock on the first note, and keeps it with the lock', () => {
  const { zelle } = schreibe(maschine('rawline'), NAHT);
  const mit = zelleZuMidiNoten(zelle, RAW);
  assert.ok(mit[2].beat + mit[2].laenge > zelle.laenge_beats, 'with the lock the seam overlap is exported');
  const ohne = structuredClone(zelle);
  bahn(ohne, 26).punkte.forEach((q) => { q.wert = 0; });
  const aus = zelleZuMidiNoten(ohne, RAW);
  assert.ok(aus[2].beat + aus[2].laenge <= ohne.laenge_beats + 1e-9, 'no lock: no overlap into the first note');
});
