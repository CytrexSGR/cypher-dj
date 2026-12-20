// Groove machines, server strand fix round (review findings F1 F2 F3 F5 F6 F7 F8 F9 F10): unroller invariants and the row check of the commands.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rolleZeileAus, pruefeMaschinenZeile } from '../project/machine_ausrollen.ts';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { maschinenStroeme } from '../project/playback.ts';
import { maschinenTextBefehle, schreibeMusterText } from '../project/machine_text.ts';

const takt = { typ: 'takt16', raster: 'takt' };
const info = { rastend: () => new Set() };
let nr = 0;
const note = (beat, laenge, ton, vel = 100, extra = {}) => ({ id: `n${++nr}`, beat, laenge, ton, vel, ...extra });
const zelle = (noten, extra = {}) => ({ id: 'c1', name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten, ...extra });
const liste = (z, m = takt) => rolleZeileAus(m, [z], info).strom[0].einlauf.n;
const ons = (l) => l.filter((e) => e[3] === 1);

// a small deterministic generator (mulberry32)
const zufall = (seed) => () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

function pruefeReihenfolge(l, was) {
  for (let i = 1; i < l.length; i++) {
    assert.ok(l[i][0] >= l[i - 1][0], `${was}: beats rise (${JSON.stringify(l[i - 1])} before ${JSON.stringify(l[i])})`);
  }
  // contract order at one beat: art 0, then 1, then 2 (an on never precedes an off)
  for (let i = 1; i < l.length; i++) if (l[i][0] === l[i - 1][0]) assert.ok(!(l[i - 1][3] > l[i][3]), `${was}: art order at beat ${l[i][0]}`);
  const an = new Map(), aus = new Map();
  for (const e of l) { const m = e[3] === 1 ? an : aus; m.set(e[1], (m.get(e[1]) ?? 0) + 1); }
  for (const [ton, n] of an) assert.equal(aus.get(ton) ?? 0, n, `${was}: every on has an off (pitch ${ton})`);
}

test('F8: float noise never puts an on before an off at one beat (retrig rate 13, tempo_faktor 0.75 / rate 14)', () => {
  const a = liste(zelle([note(1, 1, 60, 100, { retrig: { rate: 13, vfad: 0 } })]));
  pruefeReihenfolge(a, 'rate 13');
  const b = liste(zelle([note(0, 1, 60, 100, { retrig: { rate: 14, vfad: 0 } })], { tempo_faktor: 0.75 }));
  pruefeReihenfolge(b, 'rate 14 / 0.75');
});

test('F8: seeded sweep over tempo_faktor x retrig rate x vfad keeps the contract order and every on has an off', () => {
  const z = zufall(20261203);
  let n = 0;
  for (const tf of [undefined, 0.125, 0.25, 0.5, 0.75, 1.5, 2]) for (let rate = 0; rate <= 16; rate++) for (const vfad of [-64, -17, 0, 31, 64]) {
    const beat = Math.floor(z() * 8) / 4, laenge = [0.25, 0.5, 1, 1.5, 2][Math.floor(z() * 5)];
    const c = zelle([note(beat, laenge, 60, 100, { retrig: { rate, vfad } }), note(Math.floor(z() * 16) / 4, 0.25, 62)], tf === undefined ? {} : { tempo_faktor: tf });
    pruefeReihenfolge(liste(c), `tf ${tf} rate ${rate} vfad ${vfad} beat ${beat} len ${laenge}`);
    n++;
  }
  assert.ok(n >= 400);
});

test('F6: a row of many long retrig notes at rate 16 is refused zu_viele_ereignisse, fast', () => {
  const noten = Array.from({ length: 300 }, (_, i) => note((i % 16) / 4, 8, 36 + (i % 12), 100, { retrig: { rate: 16, vfad: 0 } }));
  const z = zelle(noten, { laenge_beats: 32 });
  const t0 = performance.now();
  const f = pruefeMaschinenZeile(takt, [z], info);
  const ms = performance.now() - t0;
  assert.equal(f?.grund, 'zu_viele_ereignisse');
  assert.ok(ms < 1000, `refused in ${ms} ms`);
});

test('F6: the hit lookup is not quadratic (2000 plain notes unroll in well under a second)', () => {
  const noten = Array.from({ length: 1000 }, (_, i) => note(i / 32, 0.01, 36));
  const t0 = performance.now();
  const f = pruefeMaschinenZeile({ typ: 'rb338', raster: 'takt' }, [zelle(noten, { laenge_beats: 32 })], info);
  assert.equal(f, null);
  assert.ok(performance.now() - t0 < 1000);
});

test('F3: notes the euclid row ignores do not feed K', () => {
  const z = zelle([note(0, 0.25, 60, 100, { bed: '7:8' }), note(1, 0.25, 60, 100, { bed: '5:7' }), note(2, 0.25, 60, 100, { bed: '3:5' })],
    { zeilen: { 60: { euklid: { p1: 4, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' } } } });
  assert.equal(rolleZeileAus(takt, [z], info).K, 1);
});

test('F1: a retrig hit never sounds past the end of its note (rate 0 with a 1/16 note)', () => {
  const l = liste(zelle([note(0, 0.25, 60, 100, { retrig: { rate: 0, vfad: 0 } })]));
  assert.deepEqual(l, [[0, 60, 100, 1], [0.25, 60, 0, 0]]);
  // the last hit of a longer note is cut at the note end: 3 beats at rate 3 (1 beat) = 3 hits; 1.5 beats = 1 hit cut at 1 beat... plus a half hit
  const m = liste(zelle([note(0, 1.5, 60, 100, { retrig: { rate: 3, vfad: 0 } })]));
  assert.deepEqual(m.filter((e) => e[3] === 0).map((e) => e[0]), [1]);
});

test('F2: a single retrig hit keeps the note velocity whatever vfad says', () => {
  for (const vfad of [-64, 0, 64]) {
    const l = ons(liste(zelle([note(0, 0.25, 60, 90, { retrig: { rate: 3, vfad } })])));
    assert.deepEqual(l.map((e) => e[2]), [90], `vfad ${vfad}`);
  }
});

test('F10: chance draws follow the content (machine, track, slot, beat, pitch, pass), not cell or note ids', () => {
  const bau = (zid, prefix) => zelle(Array.from({ length: 8 }, (_, i) => ({ id: `${prefix}${i}`, beat: i / 2, laenge: 0.25, ton: 36, vel: 100, chance: 50 })), { id: zid });
  const lauf = (z) => JSON.stringify(rolleZeileAus(takt, [z], { ...info, maschineId: 'g1', slot: 3 }));
  assert.equal(lauf(bau('c1', 'a')), lauf(bau('c77', 'zz')));
  const andere = JSON.stringify(rolleZeileAus(takt, [bau('c1', 'a')], { ...info, maschineId: 'g2', slot: 3 }));
  assert.notEqual(lauf(bau('c1', 'a')), andere, 'another machine draws differently');
});

// ---- commands ----
const live = () => { const p = neuesProjekt('x'); p.live = true; p.plaetze = [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]; return p; };
const Z = (extra = {}, nExtra = {}) => ({ name: 'c', farbe: 0, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.25, ton: 60, vel: 100, ...nExtra }], ...extra });
const maschine = () => {
  let p = fuehreListeAus(live(), [{ befehl: 'maschine_neu', platz: 1, typ: 'takt16' }]).projekt;
  const g = p.gruppen.find((x) => x.maschine);
  return { p, g, sp: p.spuren.filter((s) => s.ausgang?.id === g.id).map((s) => s.id) };
};
const setze = (sp, i, z, slot = 1) => ({ befehl: 'maschine_zelle_setzen', spur_id: sp[i], slot, zelle: z });
const grund = (p, bs) => { try { fuehreListeAus(p, bs); return 'ok'; } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e.grund; } };

test('F5: lock lanes of a machine cell are absolute 0..1: negatives, other targets, loop_beats and unlinked lanes are refused, naming the lane', () => {
  const { p, sp } = maschine();
  const bahn = (o) => ({ ziel: 'geraet.k1', punkte: [{ beat: 0, wert: 0.5 }], ...o });
  assert.equal(grund(p, [setze(sp, 0, Z({ huellkurven: [bahn({})] }))]), 'ok');
  const neg = (() => { try { fuehreListeAus(p, [setze(sp, 0, Z({ huellkurven: [bahn({ punkte: [{ beat: 0, wert: -0.5 }] })] }))]); } catch (e) { return e; } })();
  assert.ok(neg instanceof BefehlFehler);
  assert.equal(neg.grund, 'punkte_ungueltig');
  assert.match(neg.message, /geraet\.k1/);
  assert.equal(grund(p, [setze(sp, 0, Z({ huellkurven: [bahn({ ziel: 'spur_pan' })] }))]), 'huellkurve_ziel');
  assert.equal(grund(p, [setze(sp, 0, Z({ huellkurven: [bahn({ ziel: 'transpose', punkte: [{ beat: 0, wert: 2 }] })] }))]), 'huellkurve_ziel');
  assert.equal(grund(p, [setze(sp, 0, Z({ huellkurven: [bahn({ verknuepft: false })] }))]), 'argument_ungueltig');
  assert.equal(grund(p, [setze(sp, 0, Z({ huellkurven: [bahn({ verknuepft: false, loop_beats: 2 })] }))]), 'argument_ungueltig');
});

test('F7: the row check sees the final state of the list, so the batch order does not decide acceptance', () => {
  let { p, sp } = maschine();
  p = fuehreListeAus(p, [setze(sp, 0, Z({}, { bed: '3:7' })), setze(sp, 1, Z({}, { bed: '5:8' }))]).projekt;   // K = 56
  assert.equal(grund(p, [setze(sp, 2, Z({}, { bed: '5:6' })), setze(sp, 0, Z({}))]), 'ok');
  assert.equal(grund(p, [setze(sp, 0, Z({})), setze(sp, 2, Z({}, { bed: '5:6' }))]), 'ok');
  // a row that is still too long at the end of the list is refused, whatever the order
  assert.equal(grund(p, [setze(sp, 2, Z({}, { bed: '5:6' }))]), 'zu_viele_durchlaeufe');
  assert.equal(grund(p, [setze(sp, 2, Z({}, { bed: '5:6' })), setze(sp, 3, Z({}))]), 'zu_viele_durchlaeufe');
});

test('F9: track order is the order of p.spuren (the order the names M<platz>.<k> follow), also after a parked machine was reordered', () => {
  let { p, g, sp } = maschine();
  p = fuehreListeAus(p, [setze(sp, 0, Z({}, { bed: '1:2' })), setze(sp, 1, Z({}, { bed: 'nei' }))]).projekt;
  p = JSON.parse(JSON.stringify(p)); p.plaetze[0] = { typ: 'leer' };   // parked as a project from before the fix holds it (platz_setzen leer removes the machine now)
  p = fuehreListeAus(p, [{ befehl: 'spur_verschieben', spur_id: sp[0], index: p.spuren.length - 1 }]).projekt;
  p = fuehreListeAus(p, [{ befehl: 'platz_setzen', platz: 1, typ: 'maschine', gruppe_id: g.id }]).projekt;
  const namen = p.spuren.filter((s) => s.ausgang?.id === g.id).map((s) => s.id);
  assert.equal(namen[0], sp[1], 'the track named M1.1 is now the former second one');
  // unroller: track 1 has no track below it, so its nei note is silent in pass 1
  const st = maschinenStroeme(p, g, () => null).get(sp[1])[0];
  assert.equal(st.einlauf.n.filter((e) => e[3] === 1).length, 0);
  // text: `spur 1` writes the track named M1.1
  const r = maschinenTextBefehle(p, 1, 'muster 2  1bar\nspur 1\nnoten b  1/16  c1\n');
  assert.ok(Array.isArray(r), JSON.stringify(r));
  assert.equal(r[0].spur_id, sp[1]);
});

test('F11: the text writer says in a `;` comment that chord notes carry data of their own', () => {
  let { p, sp } = maschine();
  const noten = [{ beat: 0, laenge: 0.25, ton: 60, vel: 100 }, { beat: 0, laenge: 0.5, ton: 64, vel: 70, chance: 50 }, { beat: 1, laenge: 0.25, ton: 60, vel: 100 }, { beat: 1, laenge: 0.25, ton: 67, vel: 100 }];
  p = fuehreListeAus(p, [setze(sp, 0, Z({ noten }))]).projekt;
  const t = schreibeMusterText(p, 1, 1);
  assert.match(t, /; not written \(the text cannot say it\): .*1 chord note\(s\) with their own velocity, length, chance, condition or retrig/);
  // a chord whose notes agree says nothing
  p = fuehreListeAus(p, [setze(sp, 0, Z({ noten: [noten[2], noten[3]] }))]).projekt;
  assert.doesNotMatch(schreibeMusterText(p, 1, 1), /chord note/);
});
