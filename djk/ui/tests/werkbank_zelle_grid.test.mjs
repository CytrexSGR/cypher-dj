// Plan S6 P2: the pure grid adapter for a machine cell (public/werkbank/zelle_grid.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { clipAusZelle, zelleAusBefehlen, FEHLER_FLAECHE } from '../public/werkbank/zelle_grid.js';

const zelle = () => ({
  id: 'z1', name: 'Hats', farbe: 3, art: 'midi', laenge_beats: 4, tempo_faktor: 2,
  noten: [
    { id: 'n1', beat: 0, laenge: 0.25, ton: 42, vel: 100, bed: '1st', retrig: { rate: 0.5, vfad: 20 } },
    { id: 'n2', beat: 1, laenge: 0.25, ton: 46, vel: 90, chance: 50 },
    { id: 'n3', beat: 3.5, laenge: 0.5, ton: 42, vel: 80, bed: '!fill' },
  ],
  huellkurven: [{ ziel: 'geraet.k3', punkte: [{ beat: 0, wert: 0.4, form: 'sprung' }] }],
  regler: { k1: 0.7 }, zeilen: { 42: { euklid: { p1: 3, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' } } },
});
const ohneNoten = (z) => { const { noten, ...rest } = z; return rest; };

test('clipAusZelle: pseudo clip of a cell and of an empty slot', () => {
  const z = zelle();
  const c = clipAusZelle(z, 1);
  assert.deepEqual(c, { id: 'z1', art: 'midi', name: 'Hats', start_beat: 0, laenge_beats: 4, loop_beats: 4, noten: z.noten, zeilen: {} });
  c.noten[0].vel = 1;
  assert.equal(z.noten[0].vel, 100, 'a copy');
  const leer = clipAusZelle(null, 2);
  assert.equal(leer.id, null);
  assert.equal(leer.laenge_beats, 4);
  assert.deepEqual(leer.noten, []);
});

test('noten_neu / noten_aendern / noten_loeschen keep the fields the grid does not edit', () => {
  const z = zelle(), vorher = structuredClone(z);
  const r = zelleAusBefehlen(z, [
    { befehl: 'noten_neu', clip_id: 'z1', noten: [{ beat: 2, laenge: 0.25, ton: 42, vel: 110 }] },
    { befehl: 'noten_aendern', clip_id: 'z1', noten: [{ id: 'n2', vel: 60, chance: null }] },
    { befehl: 'noten_aendern', clip_id: 'z1', wahl: { ids: ['n1'] }, verschiebe: { ton: 2, vel: -10 } },
    { befehl: 'noten_loeschen', clip_id: 'z1', ids: ['n3'] },
  ]);
  assert.deepEqual(z, vorher, 'the input is not changed');
  const c = r.zelle;
  assert.deepEqual(ohneNoten(c), ohneNoten(vorher));
  assert.equal(c.noten.length, 3);
  assert.deepEqual(c.noten[0], { id: 'n1', beat: 0, laenge: 0.25, ton: 44, vel: 90, bed: '1st', retrig: { rate: 0.5, vfad: 20 } });
  assert.deepEqual(c.noten[1], { id: 'n2', beat: 1, laenge: 0.25, ton: 46, vel: 60 });
  assert.equal(c.noten[2].id, undefined, 'a new note has no id yet');
  assert.deepEqual(c.noten[2], { beat: 2, laenge: 0.25, ton: 42, vel: 110 });
});

test('noten_aendern by wahl: setze and verschiebe, bed and retrig stay', () => {
  const r = zelleAusBefehlen(zelle(), [
    { befehl: 'noten_aendern', clip_id: 'z1', wahl: { ton: [42] }, setze: { vel: 70 } },
    { befehl: 'noten_aendern', clip_id: 'z1', wahl: { beat_von: 3 }, verschiebe: { laenge: -0.25 } },
  ]);
  const n = r.zelle.noten;
  assert.deepEqual(n.map((x) => x.vel), [70, 90, 70]);
  assert.equal(n[2].laenge, 0.25);
  assert.equal(n[2].bed, '!fill');
  assert.deepEqual(n[0].retrig, { rate: 0.5, vfad: 20 });
});

test('verschiebe beat is clamped to the cell length', () => {
  const r = zelleAusBefehlen(zelle(), [
    { befehl: 'noten_aendern', clip_id: 'z1', wahl: { ids: ['n3'] }, verschiebe: { beat: 10 } },
    { befehl: 'noten_aendern', clip_id: 'z1', wahl: { ids: ['n2'] }, verschiebe: { beat: -5 } },
  ]);
  assert.ok(r.zelle.noten[2].beat < 4 && r.zelle.noten[2].beat > 3.9);
  assert.equal(r.zelle.noten[1].beat, 0);
});

test('an empty slot becomes a new cell without id', () => {
  const r = zelleAusBefehlen(null, [{ befehl: 'noten_neu', clip_id: null, noten: [{ beat: 0, laenge: 1, ton: 36, vel: 100 }] }], 3);
  assert.equal(r.zelle.name, 'A03');
  assert.equal(r.zelle.laenge_beats, 4);
  assert.equal('id' in r.zelle, false);
  assert.equal(r.zelle.noten.length, 1);
});

test('row and envelope commands are refused, nothing else is applied', () => {
  for (const befehl of ['zeile_setzen', 'huellkurve_setzen', 'huellkurve_loeschen']) {
    assert.deepEqual(zelleAusBefehlen(zelle(), [{ befehl: 'noten_loeschen', clip_id: 'z1', ids: ['n1'] }, { befehl, clip_id: 'z1' }]), { fehler: FEHLER_FLAECHE });
  }
  assert.equal(FEHLER_FLAECHE, 'This setting lives on the machine face');
});

test('invalid commands answer fehler', () => {
  assert.ok(zelleAusBefehlen(zelle(), [{ befehl: 'noten_aendern', clip_id: 'z1', noten: [{ id: 'nope', vel: 5 }] }]).fehler);
  assert.ok(zelleAusBefehlen(zelle(), [{ befehl: 'noten_aendern', clip_id: 'z1', wahl: { ids: ['n1'] }, verschiebe: { vel: 500 } }]).fehler);
  assert.ok(zelleAusBefehlen(zelle(), [{ befehl: 'noten_loeschen', clip_id: 'z1', ids: ['x'] }]).fehler);
  assert.ok(zelleAusBefehlen(zelle(), [{ befehl: 'noten_neu', clip_id: 'z1', noten: [{ beat: 9, laenge: 1, ton: 40, vel: 90 }] }]).fehler);
});
