// Groove machines S2: the command family (build, place, clear, change, cells) and the place type in platz_setzen.
// takt16 counts 16 bk tracks against MAX_BK_SPUREN (32 since groove machines K5): two fit, a third or any takt16 on top of too many bk tracks is refused.
import { pultPlaces } from '../../contract/pult.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { neuesProjekt, pruefeProjekt, MAX_BK_SPUREN } from '../project/model.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { Verlauf, aendere, rueckgaengig } from '../project/history.ts';
import { MASCHINE_LABEL } from '../project/commands_machine.ts';
import { normalisiere } from '../project/storage.ts';
import { tmpOrdner, livePlayer } from './support/project.mjs';

const live = () => livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]);
// what the machine commands made: everything but the loop player and its tracks
const gruppenOhneSpieler = (p) => p.gruppen.filter((g) => g.id !== p.loopplayer);
const spurenOhneSpieler = (p) => p.spuren.filter((s) => s.ausgang?.id !== p.loopplayer);
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const fehler = (p, ...b) => { try { fuehreListeAus(p, b); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e;
  } return assert.fail(`${b.map((x) => x.befehl)} was not refused`); };
const kopie = (x) => JSON.parse(JSON.stringify(x));
const valide = (p) => { const u = pruefeProjekt(kopie(p)); assert.ok('projekt' in u, JSON.stringify(u)); };
const A = { quelle: 'andreas', label: 'Test' };
function mitUndo(t, p, ...befehle) {
  const dir = tmpOrdner(t);
  const v = new Verlauf(path.join(dir, 'undo.jsonl'), { jetzt: () => 0, zeitgeber: false });
  const r = aendere(v, p, befehle, A);
  valide(r.projekt);
  const u = rueckgaengig(v, r.projekt, { quelle: 'andreas' });
  const ohne = (x) => JSON.stringify({ ...x, rev: 0, wiedergabe_rev: 0, naechste_id: undefined, naechste_noten_id: undefined });
  assert.equal(ohne(u.projekt), ohne(p), `undo of ${befehle.map((b) => b.befehl)} restores the project`);
  return { vorher: p, nachher: r.projekt };
}
// a machine parked the way a project from before the fix holds it: the place is empty, the group and its tracks stay
const parken = (p, platz) => { const q = kopie(p); q.plaetze[platz - 1] = { typ: 'leer' }; return q; };
const maschine = (platz = 1, typ = 'rb338') => lauf(live(), { befehl: 'maschine_neu', platz, typ });
const gruppeVon = (p) => p.gruppen.find((g) => g.maschine);
const spuren = (p) => p.spuren.filter((s) => s.ausgang?.id === gruppeVon(p).id);
const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }], ...extra });

test('maschine_neu rb338: group MACHINE n, two instrument tracks <letter>.1 and .2 with 16 empty slots, marker takt; one undo step', (t) => {
  const { nachher: p } = mitUndo(t, live(), { befehl: 'maschine_neu', platz: 3, typ: 'rb338' });
  const g = gruppeVon(p);
  assert.deepEqual([g.name, g.maschine, g.ausgang], ['MACHINE C', { typ: 'rb338', raster: 'takt' }, undefined]);
  assert.deepEqual(p.plaetze[2], { typ: 'maschine', gruppe: g.id });
  const s = spuren(p);
  assert.deepEqual(s.map((x) => [x.name, x.art, x.geraet.name]), [['C.1', 'instrument', 'rb338'], ['C.2', 'instrument', 'rb338']]);
  assert.ok(s.every((x) => x.mzellen.length === 16 && x.mzellen.every((z) => z === null)));
});

test('new machine tracks are named by the letter of the place; a stored M<place>.<k> name stays valid and is not rewritten', () => {
  const p = maschine(3);
  assert.deepEqual(spuren(p).map((x) => x.name), ['C.1', 'C.2']);
  const alt = kopie(p);
  spuren(alt).forEach((s, k) => { s.name = `M3.${k + 1}`; });
  valide(alt);
  const zurueck = lauf(parken(alt, 3), { befehl: 'platz_setzen', platz: 3, typ: 'maschine', gruppe_id: gruppeVon(alt).id });
  assert.deepEqual(spuren(zurueck).map((x) => x.name), ['M3.1', 'M3.2'], 'back on its own place: the stored names stay');
});

test('rb338 machine is created with two units', () => {
  const p = maschine(2, 'rb338');
  const s = spuren(p);
  assert.equal(s.length, 2);
  assert.deepEqual(s.map((x) => x.name), ['B.1', 'B.2']);
  assert.ok(s.every((x) => x.geraet.art === 'intern' && x.mzellen.length === 16 && x.mzellen.every((z) => z === null)));
});

test('rb338 with one track stays valid, three are refused', () => {
  const p = maschine(1, 'rb338');
  const g = gruppeVon(p);
  // one unit: drop the second track (an old workbench module keeps one)
  const eins = kopie(p);
  eins.spuren = eins.spuren.filter((x) => x.name !== 'M1.2');
  valide(eins);
  assert.ok(g);
  // a third rb track in the group
  const drei = kopie(p);
  const dritte = { ...kopie(spuren(drei)[1]), id: 'extra3', nr: drei.spuren.length + 1, name: 'M1.3' };
  drei.spuren.push(dritte);
  const u = pruefeProjekt(drei);
  assert.ok(!('projekt' in u), 'three tracks are refused');
  assert.match(JSON.stringify(u), /1 or 2 member tracks/);
  
});

test('maschine_neu takt16: 16 bk tracks A.1..16 with the TAKT graph (MAX_BK_SPUREN is 32: a second one fits, a third is refused)', (t) => {
  const { nachher: p } = mitUndo(t, live(), { befehl: 'maschine_neu', platz: 1, typ: 'takt16' });
  const s = spuren(p);
  assert.deepEqual(s.map((x) => x.name), Array.from({ length: 16 }, (_, i) => `A.${i + 1}`));
  assert.ok(s.every((x) => x.geraet.name === 'bk' && x.geraet.graph === 'takt-stimme' && x.mzellen.length === 16));
  // 16 + 16 = MAX_BK_SPUREN: a second takt16 fits, a third exceeds it
  const zwei = lauf(p, { befehl: 'maschine_neu', platz: 2, typ: 'takt16' });
  assert.equal(spurenOhneSpieler(zwei).length, 2 * 16);
  assert.equal(fehler(zwei, { befehl: 'maschine_neu', platz: 3, typ: 'takt16' }).grund, 'zu_viele_bk');
  // bk tracks beforehand: MAX_BK_SPUREN - 15 of them leave room for fewer than 16 more
  let mitBk = live();
  for (let i = 0; i < MAX_BK_SPUREN - 15; i++) mitBk = lauf(mitBk, { befehl: 'spur_neu', art: 'instrument', geraet: { art: 'intern', name: 'bk',
    graph: 'x' } });
  assert.equal(fehler(mitBk, { befehl: 'maschine_neu', platz: 1, typ: 'takt16' }).grund, 'zu_viele_bk');
});

test('maschine_neu: occupied place, bad arguments, no live project', () => {
  const p = maschine(1);
  assert.equal(fehler(p, { befehl: 'maschine_neu', platz: 1, typ: 'rb338' }).grund, 'platz_belegt');
  valide(lauf(p, { befehl: 'maschine_neu', platz: 2, typ: 'rb338' }));
  const seq = lauf(live(), { befehl: 'platz_setzen', platz: 1, typ: 'seq' });
  assert.equal(fehler(seq, { befehl: 'maschine_neu', platz: 1, typ: 'rb338' }).grund, 'platz_belegt');
  assert.equal(fehler(live(), { befehl: 'maschine_neu', platz: pultPlaces + 1, typ: 'rb338' }).grund, 'argument_ungueltig');
  assert.equal(fehler(live(), { befehl: 'maschine_neu', platz: 1, typ: 'x' }).grund, 'argument_ungueltig');
  assert.equal(fehler(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338', x: 1 }).grund, 'argument_unbekannt');
  assert.equal(fehler(neuesProjekt('n'), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' }).grund, 'kein_liveprojekt');
});

test('maschine_leeren removes group and tracks, place back to leer; one undo step; no machine = maschine_fehlt', (t) => {
  const p = maschine(2);
  const { nachher } = mitUndo(t, p, { befehl: 'maschine_leeren', platz: 2 });
  assert.deepEqual([gruppenOhneSpieler(nachher), spurenOhneSpieler(nachher), nachher.plaetze[1]], [[], [], { typ: 'leer' }]);
  assert.equal(fehler(p, { befehl: 'maschine_leeren', platz: 1 }).grund, 'maschine_fehlt');
  const t16 = maschine(1, 'takt16');
  assert.equal(spurenOhneSpieler(lauf(t16, { befehl: 'maschine_leeren', platz: 1 })).length, 0);
});

test('maschine_aendern: raster, swing (50 never written), perform, laenge_steps; null removes; refusals; one undo step', (t) => {
  const p = maschine(1);
  const { nachher } = mitUndo(t, p, { befehl: 'maschine_aendern', platz: 1, raster: 'ende', swing: 62, perform: true, laenge_steps: 12 });
  assert.deepEqual(gruppeVon(nachher).maschine, { typ: 'rb338', raster: 'ende', swing: 62, perform: true, laenge_steps: 12 });
  const q = lauf(nachher, { befehl: 'maschine_aendern', platz: 1, swing: null, perform: null, laenge_steps: null });
  assert.deepEqual(gruppeVon(q).maschine, { typ: 'rb338', raster: 'ende' });
  assert.deepEqual(gruppeVon(lauf(nachher, { befehl: 'maschine_aendern', platz: 1, swing: 50, perform: false })).maschine,
    { typ: 'rb338', raster: 'ende', laenge_steps: 12 });
  for (const b of [{ raster: 'x' }, { raster: null }, { swing: 49 }, { swing: 81 }, { perform: 'ja' }, { laenge_steps: 1 }, { laenge_steps: 129 },
    { laenge_steps: 4.5 }, {}]) {
    assert.equal(fehler(p, { befehl: 'maschine_aendern', platz: 1, ...b }).grund, 'argument_ungueltig', JSON.stringify(b));
  }
  assert.equal(fehler(p, { befehl: 'maschine_aendern', platz: 2, swing: 60 }).grund, 'maschine_fehlt');
});

test('maschine_zelle_setzen: set, replace, empty; ids for the cell and its notes; one undo step', (t) => {
  const p = maschine(1);
  const sid = spuren(p)[0].id;
  const { nachher } = mitUndo(t, p, { befehl: 'maschine_zelle_setzen', spur_id: sid, slot: 3, zelle: Z({ noten: [
    { beat: 0, laenge: 0.5, ton: 36, vel: 100 }, { beat: 1, laenge: 0.5, ton: 38, vel: 90 }] }) });
  const z = spuren(nachher)[0].mzellen[2];
  assert.match(z.id, /^z\d+$/);
  assert.ok(z.noten.every((n) => /^n\d+$/.test(n.id)) && z.noten[0].id !== z.noten[1].id);
  assert.equal(spuren(nachher)[0].mzellen.filter(Boolean).length, 1);
  // whole replace keeps a given id; new notes without id are numbered again
  const q = lauf(nachher, { befehl: 'maschine_zelle_setzen', spur_id: sid, slot: 3, zelle: Z({ id: z.id, name: 'B', noten: [] }) });
  assert.deepEqual([spuren(q)[0].mzellen[2].id, spuren(q)[0].mzellen[2].name, spuren(q)[0].mzellen[2].noten], [z.id, 'B', []]);
  const leer = lauf(nachher, { befehl: 'maschine_zelle_setzen', spur_id: sid, slot: 3, zelle: null });
  assert.ok(spuren(leer)[0].mzellen.every((x) => x === null));
  valide(leer);
  // two cells get different ids
  const zwei = lauf(nachher, { befehl: 'maschine_zelle_setzen', spur_id: sid, slot: 4, zelle: Z() });
  assert.notEqual(spuren(zwei)[0].mzellen[3].id, z.id);
  // a cell id of another cell is refused
  assert.equal(fehler(zwei, { befehl: 'maschine_zelle_setzen', spur_id: sid, slot: 5, zelle: Z({ id: z.id }) }).grund, 'argument_ungueltig');
});

test('maschine_zelle_setzen: the S1 refusals come as argument_ungueltig with the text; arguments; no machine track', () => {
  const p = maschine(1);
  const sid = spuren(p)[0].id;
  const set = (zelle, extra = {}) => fehler(p, { befehl: 'maschine_zelle_setzen', spur_id: sid, slot: 1, zelle, ...extra });
  const rt = set(Z({ noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100, wdh: 2, retrig: { rate: 3, vfad: 0 } }] }));
  assert.equal(rt.grund, 'argument_ungueltig'); assert.match(rt.message, /retrig and wdh/);
  for (const f of ['swing', 'schritte', 'richtung']) {
    const e = set(Z({ noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }], zeilen: { 36: { [f]: f === 'richtung' ? 'pendel' : 60 } } }));
    assert.equal(e.grund, 'argument_ungueltig', f); assert.match(e.message, /machine cell/);
  }
  const weit = set(Z({ noten: [{ beat: 4, laenge: 0.5, ton: 36, vel: 100 }] }));
  assert.equal(weit.grund, 'argument_ungueltig'); assert.match(weit.message, /not inside the cell/);
  assert.equal(set(Z({ name: undefined })).grund, 'argument_ungueltig');
  assert.equal(set(Z({ laenge_beats: 0.3 })).grund, 'argument_ungueltig');
  assert.equal(set(Z({ bogus: 1 })).grund, 'argument_unbekannt');
  assert.equal(set('x').grund, 'argument_ungueltig');
  assert.equal(set(Z(), { slot: 0 }).grund, 'argument_ungueltig');
  assert.equal(set(Z(), { slot: 17 }).grund, 'argument_ungueltig');
  assert.equal(fehler(p, { befehl: 'maschine_zelle_setzen', spur_id: 's99', slot: 1, zelle: null }).grund, 'spur_unbekannt');
  const mit = lauf(live(), { befehl: 'spur_neu', art: 'instrument' });
  assert.equal(fehler(mit, { befehl: 'maschine_zelle_setzen', spur_id: mit.spuren.at(-1).id, slot: 1, zelle: null }).grund, 'maschine_fehlt');
  // bk knobs on an rb338 cell are refused too
  assert.equal(set(Z({ regler: { k1: 0.5 } })).grund, 'argument_ungueltig');
  assert.equal(spuren(lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: sid, slot: 1, zelle: Z({ regler: { cutoff: 0.5 } }) }))[0].mzellen[0].regler.cutoff,
    0.5);
});

test('platz_setzen handles maschine: a parked machine comes back by gruppe_id, names follow the place; bad cases', (t) => {
  const p = maschine(1);
  const gid = gruppeVon(p).id;
  const geparkt = parken(p, 1);
  assert.deepEqual(geparkt.plaetze[0], { typ: 'leer' });
  assert.equal(gruppeVon(geparkt).id, gid);
  const { nachher } = mitUndo(t, geparkt, { befehl: 'platz_setzen', platz: 4, typ: 'maschine', gruppe_id: gid });
  assert.deepEqual(nachher.plaetze[3], { typ: 'maschine', gruppe: gid });
  assert.deepEqual(spuren(nachher).map((s) => s.name), ['D.1', 'D.2']);
  // without gruppe_id a machine is not invented; a non-machine group and a group held by another place are refused
  assert.equal(fehler(live(), { befehl: 'platz_setzen', platz: 1, typ: 'maschine' }).grund, 'argument_ungueltig');
  const s = lauf(live(), { befehl: 'platz_setzen', platz: 2, typ: 'seq' });
  assert.equal(fehler(s, { befehl: 'platz_setzen', platz: 1, typ: 'maschine', gruppe_id: s.plaetze[1].gruppe }).grund, 'gruppe_unbekannt');
  assert.equal(fehler(p, { befehl: 'platz_setzen', platz: 2, typ: 'maschine', gruppe_id: gid }).grund, 'gruppe_vergeben');
  // a takt16 machine put back keeps its 16 names in order
  const t16 = parken(maschine(2, 'takt16'), 2);
  const zurueck = lauf(t16, { befehl: 'platz_setzen', platz: 3, typ: 'maschine', gruppe_id: gruppeVon(t16).id });
  assert.deepEqual(spuren(zurueck).map((x) => x.name), Array.from({ length: 16 }, (_, i) => `C.${i + 1}`));
  valide(zurueck);
});

test('every command has an undo label', () => {
  assert.deepEqual(Object.keys(MASCHINE_LABEL).sort(),
    ['maschine_aendern', 'maschine_duck', 'maschine_einheit_neu', 'maschine_klang', 'maschine_leeren', 'maschine_midi_herein', 'maschine_mutiere', 'maschine_neu',
      'maschine_noten_setzen', 'maschine_spur_neu', 'maschine_spur_tauschen', 'maschine_spur_weg', 'maschine_spur_zurueck', 'maschine_zelle_setzen', 'maschine_zufall']);
  assert.equal(MASCHINE_LABEL.maschine_einheit_neu, 'Add unit');
  assert.equal(MASCHINE_LABEL.maschine_noten_setzen, 'Edit pattern notes');
});

test('maschine_neu rb338 makes its strips: three off stages per strand, one owned DELAY return, gone with maschine_leeren; four places fit', () => {
  let p = maschine(1);
  for (const platz of [2, 3, 4]) p = lauf(p, { befehl: 'maschine_neu', platz, typ: 'rb338' });
  valide(p);
  assert.deepEqual(p.returns.map((r) => r.name), ['DELAY 1', 'DELAY 2', 'DELAY 3', 'DELAY 4']);
  const kette = (s) => (s.inserts ?? []).map((i) => [i.art, i.an].join(':')).join(',');
  assert.deepEqual(spurenOhneSpieler(p).map(kette), Array(8).fill('saett:false,eq:false,komp:false'));
  const r = fuehreListeAus(p, [{ befehl: 'maschine_leeren', platz: 2 }]);
  valide(r.projekt);
  assert.deepEqual(r.projekt.returns.map((x) => x.name), ['DELAY 1', 'DELAY 3', 'DELAY 4']);
  assert.equal(r.projekt.plaetze[1].typ, 'leer');
  // a placed machine can be made again on the freed place: the return number comes back
  assert.deepEqual(lauf(r.projekt, { befehl: 'maschine_neu', platz: 2, typ: 'rb338' }).returns.map((x) => x.nr), [1, 2, 3, 4]);
  // takt16 has 16 tracks: no per-track strips, but the group stages and the DELAY return are made
  assert.deepEqual(maschine(1, 'takt16').returns.map((r) => r.name), ['DELAY 1']);
});

test('maschine_einheit_neu adds unit 2 and refuses a third', (t) => {
  const p0 = kopie(maschine(2, 'rb338'));
  p0.spuren = p0.spuren.filter((s) => s.name !== 'B.2');   // the old one-unit machine
  valide(p0);
  const { nachher: p } = mitUndo(t, p0, { befehl: 'maschine_einheit_neu', platz: 2 });
  assert.deepEqual(spuren(p).map((x) => [x.name, x.geraet.art, x.mzellen.length, x.mzellen.every((z) => z === null)]),
    [['B.1', 'intern', 16, true], ['B.2', 'intern', 16, true]]);
  assert.equal(fehler(p, { befehl: 'maschine_einheit_neu', platz: 2 }).grund, 'maschine_voll');
  assert.equal(fehler(maschine(1, 'takt16'), { befehl: 'maschine_einheit_neu', platz: 1 }).grund, 'argument_ungueltig');
  assert.equal(fehler(live(), { befehl: 'maschine_einheit_neu', platz: 1 }).grund, 'maschine_fehlt');
});

// ---------- plan 2 task 1: note-level write ----------
const mitNotenZelle = (noten) => {
  const p = maschine(1);
  return lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: spuren(p)[0].id, slot: 2, zelle: Z({ noten }) });
};
const NOTE_A = { id: 'a', beat: 0, laenge: 0.125, ton: 36, vel: 100 }, NOTE_B = { id: 'b', beat: 1, laenge: 0.125, ton: 38, vel: 100 };

test('noten diff adds and removes by id', () => {
  const p = mitNotenZelle([NOTE_A, NOTE_B]);
  const id = spuren(p)[0].id;
  const q = lauf(p, { befehl: 'maschine_noten_setzen', spur_id: id, slot: 2, weg: ['a'], dazu: [{ beat: 2, laenge: 0.125, ton: 36, vel: 100 }] });
  const noten = spuren(q)[0].mzellen[1].noten;
  assert.equal(noten.length, 2);
  assert.deepEqual(noten.find((n) => n.id === 'b'), NOTE_B, 'b keeps its id and fields');
  const neu = noten.find((n) => n.beat === 2);
  assert.ok(typeof neu.id === 'string' && neu.id !== 'a' && neu.id !== 'b', 'a fresh id');
  valide(q);
  // an id another writer already removed is ignored, never a refusal
  const r = lauf(p, { befehl: 'maschine_noten_setzen', spur_id: id, slot: 2, weg: ['gone'] });
  assert.deepEqual(spuren(r)[0].mzellen[1].noten, [NOTE_A, NOTE_B]);
});

test('noten diff into an empty slot is refused', () => {
  const p = maschine(1);
  const e = fehler(p, { befehl: 'maschine_noten_setzen', spur_id: spuren(p)[0].id, slot: 5, dazu: [{ beat: 0, laenge: 0.125, ton: 36, vel: 100 }] });
  assert.equal(e.grund, 'muster_leer');
  assert.deepEqual(spuren(p)[0].mzellen[4], null);
  // neither `weg` nor `dazu` filled: no change given
  const q = mitNotenZelle([NOTE_A]);
  assert.equal(fehler(q, { befehl: 'maschine_noten_setzen', spur_id: spuren(q)[0].id, slot: 2, weg: [], dazu: [] }).grund, 'argument_ungueltig');
});

test('noten diff keeps the row check', () => {
  const viele = Array.from({ length: 1000 }, (_, i) => ({ id: `v${i}`, beat: i * 0.003, laenge: 0.001, ton: 36, vel: 100 }));
  const p = mitNotenZelle(viele);
  const dazu = Array.from({ length: 40 }, (_, i) => ({ beat: 3.5 + i * 0.003, laenge: 0.001, ton: 40, vel: 100 }));
  const e = fehler(p, { befehl: 'maschine_noten_setzen', spur_id: spuren(p)[0].id, slot: 2, dazu });
  assert.equal(e.grund, 'zu_viele_ereignisse');
});

// Groovebox plan 3 task 5: the free box (typ frei), 1..16 tracks of RB-338 units and Cypher Modular graphs
const FREI = ['rb338', 'bk:takt-stimme', 'bk:takt-stimme'];
test('free box with an RB-338 unit and two TAKT voices', (t) => {
  const { nachher: p } = mitUndo(t, live(), { befehl: 'maschine_neu', platz: 2, typ: 'frei', spuren: FREI });
  const g = gruppeVon(p);
  assert.deepEqual([g.name, g.maschine], ['MACHINE B', { typ: 'frei', raster: 'takt' }]);
  assert.deepEqual(p.plaetze[1], { typ: 'maschine', gruppe: g.id });
  const s = spuren(p);
  assert.deepEqual(s.map((x) => [x.name, x.art, x.geraet.art, x.geraet.name ?? 'rb338', x.geraet.graph ?? null]),
    [['B.1', 'instrument', 'intern', 'rb338', null], ['B.2', 'instrument', 'intern', 'bk', 'takt-stimme'],
      ['B.3', 'instrument', 'intern', 'bk', 'takt-stimme']]);
  assert.ok(s.every((x) => x.mzellen.length === 16 && x.mzellen.every((z) => z === null)));
  valide(p);
});

test('free box refusals', () => {
  for (const spurenArg of [Array.from({ length: 17 }, () => 'rb338'), ['kit:x'], ['bk:takt-stimme', 'surge'], 'rb338', [3]]) {
    assert.equal(fehler(live(), { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren: spurenArg }).grund, 'argument_ungueltig', JSON.stringify(spurenArg));
  }
  // an empty free box: tracks are added one by one
  assert.deepEqual(spuren(lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'frei' })), []);
  const e = fehler(live(), { befehl: 'maschine_neu', platz: 1, typ: 'takt16', spuren: ['rb338'] });
  assert.deepEqual([e.grund, e.detail], ['argument_ungueltig', 'spuren: only a free box takes a track list']);
  assert.match(fehler(live(), { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren: ['kit:x'] }).detail, /a kit track cannot play machine cells yet/);
  // a kit track in a free group: the model refuses it with the sentence (projekt_ungueltig for a command, the text for a stored project)
  const satz = /a free box takes RB-338 and Cypher Modular tracks \(a kit track cannot play machine cells yet\)/;
  const frei = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren: FREI });
  const k = fehler(frei, { befehl: 'spur_aendern', spur_id: spuren(frei)[1].id, geraet: { art: 'intern', name: 'kit', kit: 'x' } });
  assert.equal(k.grund, 'projekt_ungueltig');
  assert.match(k.detail, satz);
  const p = kopie(frei);
  p.spuren.find((s) => s.name === 'A.2').geraet = { art: 'intern', name: 'kit', kit: 'x' };
  assert.match(pruefeProjekt(p).fehler ?? '', satz);
  // 17 tracks in a free group: refused by the model
  const v = kopie(lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren: Array.from({ length: 16 }, () => 'rb338') }));
  v.spuren.push({ ...kopie(v.spuren.at(-1)), id: 'extra17', nr: 99, name: 'M1.17' });
  assert.match(JSON.stringify(pruefeProjekt(v)), /at most 16 member tracks/);
});

test('free box counts its bk tracks', () => {
  const zwei = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'takt16' }, { befehl: 'maschine_neu', platz: 2, typ: 'takt16' });
  const e = fehler(zwei, { befehl: 'maschine_neu', platz: 3, typ: 'frei', spuren: ['rb338', 'bk:takt-stimme'] });
  assert.equal(e.grund, 'zu_viele_bk');
  assert.match(e.detail, /1 Cypher Modular track; 32 of 32 are used/);
  assert.match(e.detail, /32 of 32 are used \(machine MACHINE A: 16, machine MACHINE B: 16\)/, e.detail);   // C5: what occupies the pool
  // loose bk tracks are named by track
  let lose = live();
  for (let i = 0; i < MAX_BK_SPUREN; i++) lose = lauf(lose, { befehl: 'spur_neu', art: 'instrument', name: `b${i}`, geraet: { art: 'intern', name: 'bk', graph: 'x' } });
  const e2 = fehler(lose, { befehl: 'maschine_neu', platz: 1, typ: 'takt16' });
  assert.match(e2.detail, /32 of 32 are used \(track b0: 1, track b1: 1, .*, \.\.\.\)/, e2.detail);
  const ok = lauf(zwei, { befehl: 'maschine_neu', platz: 3, typ: 'frei', spuren: ['rb338', 'rb338'] });
  valide(ok);
  assert.equal(ok.plaetze[2].typ, 'maschine');
});

test('stored rb338 and takt16 projects still pass', () => {
  const bytes = fs.readFileSync(new URL('./fixtures/maschine_rb338_takt16_vor_frei.json', import.meta.url), 'utf8');
  const u = pruefeProjekt(JSON.parse(bytes));
  assert.ok('projekt' in u, JSON.stringify(u));
  assert.deepEqual(u.projekt.gruppen.filter((g) => g.maschine).map((g) => g.maschine.typ), ['rb338', 'takt16']);
  assert.equal(JSON.stringify(normalisiere(u.projekt), null, 1) + '\n', bytes, 'checking and saving changes nothing');
});

test("LIFE's keep-still switches stay with their track when a track leaves the box", (t) => {
  const frei = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren: ['rb338', 'rb338', 'rb338'] });
  const still = (off) => lauf(frei, { befehl: 'maschine_aendern', platz: 1, life: { amount: 80, off } });
  const stillIds = (p) => (gruppeVon(p).maschine.life?.off ?? []).map((n) => spuren(p)[n - 1]?.id);
  const [first, kick, hats] = spuren(frei).map((s) => s.id);
  const weg = mitUndo(t, still([2]), { befehl: 'maschine_spur_weg', spur_id: first }).nachher;
  assert.deepEqual([gruppeVon(weg).maschine.life.off, stillIds(weg)], [[1], [kick]], 'the kick is track 1 now and still keeps still');
  const own = lauf(still([2]), { befehl: 'maschine_spur_weg', spur_id: kick });
  assert.equal(gruppeVon(own).maschine.life.off, undefined, 'the switch leaves with its track');
  // Delete track in the production and workbench views, then a new track
  const last = lauf(still([3]), { befehl: 'spur_loeschen', spur_id: hats }, { befehl: 'maschine_spur_neu', platz: 1, geraet: 'rb338' });
  assert.equal(gruppeVon(last).maschine.life.off, undefined, 'a new track does not inherit the switch of a removed one');
  const other = lauf(still([2]), { befehl: 'spur_neu', art: 'audio', name: 'loose' });
  const gone = lauf(other, { befehl: 'spur_loeschen', spur_id: other.spuren.at(-1).id });
  assert.deepEqual(gruppeVon(gone).maschine.life, { amount: 80, off: [2] }, 'a track outside the box changes nothing');
  // a setting that only held switches goes with the last of them, as when it is switched by hand
  const only = lauf(frei, { befehl: 'maschine_aendern', platz: 1, life: { off: [2] } }, { befehl: 'maschine_spur_weg', spur_id: kick });
  assert.equal(gruppeVon(only).maschine.life, undefined);
  valide(only);
});
