// RAWLINE task 15: the note field `schleife` (loop rolls 2, 3, 4, 8, 16): unrolled hit times, silenced covered notes, copied lock values, direction,
// refused combinations, the text token L2..L16 and its round trip. Pure model tests, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { RAWLINE_GRAPH } from '../project/model_types.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { rolleZeileAus, rolleZeileAusTreffer } from '../project/machine_ausrollen.ts';
import { flushBefehl } from '../project/machine_recording.ts';
import { leseMaschinenText, maschinenTextBefehle, schreibeMusterText } from '../project/machine_text.ts';

const rawline = { typ: 'rawline', raster: 'takt' };
const lowline = { typ: 'lowline', raster: 'takt' };
const takt16 = { typ: 'takt16', raster: 'takt' };
const info = (graph = RAWLINE_GRAPH) => ({ rastend: () => new Set([24, 25]), graphen: [graph] });
const zelle = (noten, extra = {}) => ({ id: 'c1', name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten, ...extra });
const note = (beat, laenge, ton, extra = {}) => ({ id: `n${beat}`, beat, laenge, ton, vel: 100, ...extra });
const treffer = (m, z, i = info()) => rolleZeileAusTreffer(m, [z], i).spuren[0].einlauf.n;
const nah = (a, b, was = '') => assert.ok(Math.abs(a - b) < 1e-9, `${was} ${a} vs ${b}`);
const zeiten = (t) => t.map((h) => h.beat);
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => { const p = neuesProjekt('live'); p.live = true; p.plaetze = [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' },
  { typ: 'leer' }]; return p; };
const valide = (p) => { const u = pruefeProjekt(JSON.parse(JSON.stringify(p))); assert.ok('projekt' in u, JSON.stringify(u)); };
const gruppeAn = (p, platz) => p.gruppen.find((g) => g.id === p.plaetze[platz - 1].gruppe);
const spurenVon = (p, g) => p.spuren.filter((s) => s.ausgang?.id === g.id);

// source at step 1 (beat 0.25), gate 0.25 beat; step = 0.25 beat
const ERWARTET = {
  2: [0.25, 0.5],
  3: [0.25, 0.25 + 0.25 * 4 / 3, 0.25 + 0.25 * 8 / 3],
  4: [0.25, 0.5, 0.75, 1],
  8: Array.from({ length: 8 }, (_, h) => 0.25 + h * 0.0625),
  16: Array.from({ length: 16 }, (_, h) => 0.25 + h * 0.03125),
};
for (const [w, soll] of Object.entries(ERWARTET)) {
  test(`schleife ${w}: ${soll.length} hits at the expected beats, same pitch and velocity, gate under the spacing`, () => {
    const t = treffer(rawline, zelle([note(0.25, 0.25, 40, { schleife: Number(w), vel: 90 })]));
    assert.equal(t.length, soll.length);
    soll.forEach((b, i) => nah(t[i].beat, b, `hit ${i}`));
    assert.ok(t.every((h) => h.ton === 40 && h.vel === 90));
    const abstand = Number(w) === 3 ? 0.25 * 4 / 3 : Number(w) <= 4 ? 0.25 : Number(w) === 8 ? 0.0625 : 0.03125;
    t.forEach((h) => nah(h.laenge, Math.min(0.25, abstand) * 0.9, 'length'));
  });
}

test('a long source gate is cut to the spacing, no hit overlaps the next (no slide)', () => {
  const t = treffer(rawline, zelle([note(0, 2, 40, { schleife: 4 })]));
  t.forEach((h, i) => { nah(h.laenge, 0.25 * 0.9); if (i > 0) assert.ok(t[i - 1].beat + t[i - 1].laenge < h.beat); });
  const e = rolleZeileAus(rawline, [zelle([note(0, 2, 40, { schleife: 4 })])], info()).strom[0].einlauf.n;
  assert.ok(e.every((x) => x[3] !== 2), 'no late off (slide)');
});

test('notes starting inside the covered range are silent, the ones outside play; the range per value', () => {
  const noten = [note(0, 0.25, 40, { schleife: 2 }), note(0.25, 0.25, 41), note(0.5, 0.25, 42)];
  assert.deepEqual(treffer(rawline, zelle(noten)).map((h) => h.ton), [40, 40, 42]);
  const n4 = [note(0, 0.25, 40, { schleife: 4 }), note(0.75, 0.25, 41), note(1, 0.25, 42)];
  assert.deepEqual(treffer(rawline, zelle(n4)).map((h) => h.ton), [40, 40, 40, 40, 42]);
  const n8 = [note(0, 0.25, 40, { schleife: 8 }), note(0.4, 0.25, 41), note(0.5, 0.25, 42)];
  const t8 = treffer(rawline, zelle(n8));
  assert.deepEqual(t8.map((h) => h.ton), [40, 40, 40, 40, 40, 40, 40, 40, 42]);
});

test('a covered note that carries a loop itself does not roll; a chord at the same beat is not covered', () => {
  const t = treffer(rawline, zelle([note(0, 0.25, 40, { schleife: 4 }), note(0.5, 0.25, 41, { schleife: 2 })]));
  assert.deepEqual(t.map((h) => h.ton), [40, 40, 40, 40]);
  const akkord = treffer(rawline, zelle([note(0, 0.25, 40, { schleife: 2 }), { ...note(0, 0.25, 47), id: 'x' }]));
  assert.deepEqual(akkord.map((h) => h.ton).sort(), [40, 40, 47]);
});

test('a source silenced by chance covers nothing', () => {
  const z = zelle([note(0, 0.25, 40, { schleife: 2, bed: '!1st' }), note(0.25, 0.25, 41)]);
  const strom = rolleZeileAusTreffer(rawline, [z], info()).spuren[0];
  assert.deepEqual(strom.einlauf.n.map((h) => h.ton), [41]);
});

test('the lock lanes are copied to every hit; the derived slide lane is not written for the voice without it', () => {
  const lane = { ziel: 'geraet.k25', punkte: [{ beat: 0, wert: 0.2, form: 'sprung' }, { beat: 0.25, wert: 0.9, form: 'sprung' }] };
  const t = treffer(rawline, zelle([note(0.25, 0.25, 40, { schleife: 4 })], { huellkurven: [lane] }));
  assert.equal(t.length, 4);
  for (const h of t) assert.deepEqual(h.sperr, [[24, 0.9]]);
  const e = rolleZeileAus(rawline, [zelle([note(0.25, 0.25, 40, { schleife: 4 })], { huellkurven: [lane] })], info()).strom[0].einlauf.n;
  assert.ok(e.filter((x) => x[3] === 1).every((x) => x[4].length === 1 && x[4][0][0] === 24));
});

test('lowline: the derived k31 lane follows the previous hit gate', () => {
  const i = { rastend: () => new Set([24, 25, 26, 27, 28, 29, 30]), graphen: ['lowline-stimme'] };
  const z = zelle([note(0, 0.25, 40, { schleife: 2 })]);
  const t = treffer(lowline, z, i);
  assert.equal(t.length, 2);
  assert.ok(t.every((h) => h.sperr.some((x) => x[0] === 30)));
});

test('direction: the roll starts at the played source (bwd) and follows the step order', () => {
  // four steps of a one-beat cell, source at step 0 plays last under bwd: position 3 (beat 0.75)
  const z = zelle([note(0, 0.25, 40, { schleife: 2 }), note(0.5, 0.25, 43)], { laenge_beats: 1, richtung: 'bwd' });
  const t = treffer(rawline, z);
  // bwd: order 3,2,1,0: step 2 (pitch 43) sits at position 1 (beat 0.25), step 0 at position 3 (beat 0.75); the roll's second hit would be 1.0 = pass end
  assert.deepEqual(t.map((h) => [h.ton, h.beat]), [[43, 0.25], [40, 0.75]]);
  const z2 = zelle([note(0.25, 0.25, 40, { schleife: 2 }), note(0.5, 0.25, 43)], { laenge_beats: 1, richtung: 'bwd' });
  const t2 = treffer(rawline, z2);
  // step 1 sits at position 2 (beat 0.5); the covered step 2 sits at position 1 (before the source in the played order): it plays
  assert.deepEqual(t2.map((h) => [h.ton, h.beat]), [[43, 0.25], [40, 0.5], [40, 0.75]]);
});

test('tempo_faktor halves the core beats of the hits', () => {
  const t = treffer(rawline, zelle([note(0, 0.25, 40, { schleife: 4 })], { tempo_faktor: 2 }));
  [0, 0.125, 0.25, 0.375].forEach((b, i) => nah(t[i].beat, b));
});

test('a roll near the pass end drops the hits behind the end', () => {
  const t = treffer(rawline, zelle([note(3.75, 0.25, 40, { schleife: 4 })]));
  assert.equal(t.length, 1);
});

test('without schleife nothing changes (K unchanged, events identical)', () => {
  const a = rolleZeileAus(rawline, [zelle([note(0, 0.25, 40), note(1, 0.25, 41)])], info());
  assert.equal(a.K, 1);
  assert.equal(a.strom[0].einlauf.n.length, 4);
});

test('the model accepts 2 3 4 8 16 and refuses everything else, wdh, retrig and 0', () => {
  const mit = (extra) => {
    const p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rawline' });
    const s = spurenVon(p, gruppeAn(p, 1))[0];
    return fuehreListeAus(p, [{ befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: 1,
      zelle: { name: 'A', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.25, ton: 40, vel: 100, ...extra }] } }]).projekt;
  };
  const fehler = (extra) => { try { mit(extra); return null; } catch (e) { return e.message ?? String(e); } };
  for (const w of [2, 3, 4, 8, 16]) assert.equal(fehler({ schleife: w }), null, `value ${w}`);
  for (const w of [0, 1, 5, 6, 32, 2.5, '4', null]) assert.notEqual(fehler({ schleife: w }), null, `value ${w}`);
  assert.match(fehler({ schleife: 4, wdh: 2 }), /exclude/);
  assert.match(fehler({ schleife: 4, retrig: { rate: 3, vfad: 0 } }), /exclude/);
  valide(mit({ schleife: 16 }));
});

test('text: L2..L16 after a note (after the marks) reads into the field; chord and marks work', () => {
  const t = leseMaschinenText('muster 1  1bar\nspur 1\nnoten bass  1/16  c1L4 . d1!L16 . e1^L2 . f1+a1L3 .\n', 'rawline', 1, ['bass'], [RAWLINE_GRAPH]);
  assert.ok(Array.isArray(t), JSON.stringify(t));
  const n = t[0].spuren[0].zelle.noten;
  assert.deepEqual(n.map((x) => [x.beat, x.schleife, x.vel]), [[0, 4, 100], [0.5, 16, 127], [1, 2, 100], [1.5, 3, 100], [1.5, 3, 100]]);
  assert.equal(n.filter((x) => x.beat === 1.5).length, 2);
});

test('text: L5, L1 and L0 are refused with a reason', () => {
  for (const tok of ['c1L5', 'c1L1', 'c1L0', 'c1L']) {
    const t = leseMaschinenText(`muster 1  1bar\nspur 1\nnoten bass  1/16  ${tok}\n`, 'rawline', 1, ['bass'], [RAWLINE_GRAPH]);
    assert.ok(!Array.isArray(t), tok);
    assert.equal(t.grund, 'argument_ungueltig');
  }
});

test('text: round trip through the project (write, read, same notes)', () => {
  let p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rawline' });
  const quelle = 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1L4 . d1!L16 . e1^L2 . f1L3 .\n';
  const b = maschinenTextBefehle(p, 1, quelle);
  assert.ok(Array.isArray(b), JSON.stringify(b));
  p = lauf(p, ...b);
  valide(p);
  const text = schreibeMusterText(p, 1, 1);
  assert.match(text, /c1L4/);
  assert.match(text, /d1!L16/);
  assert.match(text, /L3/);
  const b2 = maschinenTextBefehle(live2(), 1, text);
  assert.ok(Array.isArray(b2), JSON.stringify(b2));
  const z1 = spurenVon(p, gruppeAn(p, 1))[0].mzellen[0].noten;
  const p2 = lauf(live2(), ...b2);
  const z2 = spurenVon(p2, gruppeAn(p2, 1))[0].mzellen[0].noten;
  const rein = (l) => l.map((x) => [x.beat, x.ton, x.vel, x.schleife ?? 0]);
  assert.deepEqual(rein(z2), rein(z1));
  function live2() { return lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rawline' }); }
});

test('text: a takt16 track takes the token too (note feature, every machine track)', () => {
  const t = leseMaschinenText('muster 1  1bar\nspur 1\nnoten bass  1/16  c1L4\n', 'takt16', 1, ['bk'], [null]);
  assert.ok(Array.isArray(t), JSON.stringify(t));
  assert.equal(t[0].spuren[0].zelle.noten[0].schleife, 4);
  void takt16;
});

test('recording: an overdub over a rolling note keeps its schleife; a cleared take and other steps do not', () => {
  const z = zelle([note(0.25, 0.25, 40, { schleife: 4 }), note(1, 0.25, 41)]);
  const an = (schritt, ton) => ({ schritt, durchlauf: 0, ton, vel: 100, schritte: 1 });
  const b = flushBefehl({ spur_id: 's', slot: 1, zelle: z, rb: false, ersetzen: false, noten: [an(1, 40), an(2, 42), an(4, 41)] });
  assert.deepEqual(b.dazu.map((d) => [d.ton, d.schleife]), [[40, 4], [42, undefined], [41, undefined]]);
  assert.ok(!('schleife' in b.dazu[1]));
  const c = flushBefehl({ spur_id: 's', slot: 1, zelle: z, rb: false, ersetzen: true, noten: [an(1, 40)] });
  assert.ok(!('schleife' in c.dazu[0]));
  const r = flushBefehl({ spur_id: 's', slot: 1, zelle: z, rb: true, ersetzen: false, noten: [an(1, 44)] });
  assert.equal(r.dazu[0].schleife, 4);
});
