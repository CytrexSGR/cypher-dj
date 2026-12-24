// Swapping or removing the content of a place: a machine that leaves its place goes with its tracks and returns in the same command (one undo step), so
// nothing piles up in the pools. A machine that a scene, a clip or a send from outside still uses is parked as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pruefeProjekt, MAX_RETURNS, geparkteGruppen } from '../project/model.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { Verlauf, aendere, rueckgaengig } from '../project/history.ts';
import { verwaisteGruppen } from '../project/verwaist.ts';
import { tmpOrdner, livePlayer } from './support/project.mjs';

const live = () => livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]);
// what the machine commands made, without the loop player every live container carries
const gruppen = (p) => (p.gruppen ?? []).filter((g) => g.id !== p.loopplayer);
const spuren = (p) => p.spuren.filter((s) => s.ausgang?.id !== p.loopplayer);
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const fehler = (p, ...b) => { try { fuehreListeAus(p, b); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e; } return assert.fail('not refused'); };
const kopie = (x) => JSON.parse(JSON.stringify(x));
const valide = (p) => { const u = pruefeProjekt(kopie(p)); assert.ok('projekt' in u, JSON.stringify(u)); };
const maschinen = (p) => (p.gruppen ?? []).filter((g) => g.maschine);
const Z = () => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] });
// one step in the undo history; the project afterwards must be what it was
function mitUndo(t, p, ...befehle) {
  const v = new Verlauf(path.join(tmpOrdner(t), 'undo.jsonl'), { jetzt: () => 0, zeitgeber: false });
  const r = aendere(v, p, befehle, { quelle: 'andreas', label: 'Test' });
  valide(r.projekt);
  const u = rueckgaengig(v, r.projekt, { quelle: 'andreas' });
  const ohne = (x) => JSON.stringify({ ...x, rev: 0, wiedergabe_rev: 0, naechste_id: undefined, naechste_noten_id: undefined });
  assert.equal(ohne(u.projekt), ohne(p), 'one undo restores the project');
  return r.projekt;
}
const mitMuster = (platz = 1, typ = 'rb338') => {
  const p = lauf(live(), { befehl: 'maschine_neu', platz, typ });
  const g = maschinen(p)[0];
  return lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: p.spuren.find((s) => s.ausgang?.id === g.id).id, slot: 1, zelle: Z() });
};

test('platz_setzen leer on a machine place removes the group, its tracks and its returns; one undo step', (t) => {
  const p = mitMuster(1);
  const n = spuren(p).length;
  assert.ok(n > 0 && p.returns.length > 0);
  const nach = mitUndo(t, p, { befehl: 'platz_setzen', platz: 1, typ: 'leer' });
  assert.deepEqual(nach.plaetze[0], { typ: 'leer' });
  assert.deepEqual([gruppen(nach).length, spuren(nach).length, nach.returns?.length ?? 0], [0, 0, 0]);
  assert.deepEqual(verwaisteGruppen(nach), []);
});

test('platz_setzen track and platz_setzen of another kind remove the machine too', () => {
  for (const typ of ['track', 'strudel', 'seq']) {
    const nach = lauf(mitMuster(2), { befehl: 'platz_setzen', platz: 2, typ });
    assert.equal(maschinen(nach).length, 0, typ);
    assert.equal(nach.plaetze[1].typ, typ);
    valide(nach);
  }
});

test('maschine_neu on a machine place is refused; the place switched to empty first takes a new machine in one list, one undo step', (t) => {
  const p = mitMuster(3, 'rb338');
  const alt = maschinen(p)[0].id;
  assert.equal(fehler(p, { befehl: 'maschine_neu', platz: 3, typ: 'takt16' }).grund, 'platz_belegt');
  const nach = mitUndo(t, p, { befehl: 'platz_setzen', platz: 3, typ: 'leer' }, { befehl: 'maschine_neu', platz: 3, typ: 'takt16' });
  assert.equal(maschinen(nach).length, 1);
  assert.notEqual(maschinen(nach)[0].id, alt);
  assert.equal(maschinen(nach)[0].maschine.typ, 'takt16');
  assert.equal(spuren(nach).length, 16);
  assert.deepEqual(spuren(nach).slice(0, 2).map((s) => s.name), ['C.1', 'C.2']);
  assert.ok(nach.returns.every((r) => r.gruppe === maschinen(nach)[0].id));
});

test('swapping a machine many times leaves the pools where one machine puts them', () => {
  let p = mitMuster(1, 'takt16');
  const eine = [gruppen(p).length, spuren(p).length, p.returns.length];
  for (let i = 0; i < 6; i++) p = lauf(p, { befehl: 'platz_setzen', platz: 1, typ: 'leer' }, { befehl: 'maschine_neu', platz: 1, typ: i % 2 ? 'takt16' : 'rb338' });
  p = lauf(p, { befehl: 'platz_setzen', platz: 1, typ: 'leer' }, { befehl: 'maschine_neu', platz: 1, typ: 'takt16' });
  assert.deepEqual([gruppen(p).length, spuren(p).length, p.returns.length], eine);
  assert.ok(p.returns.length < MAX_RETURNS);
});

test('the same machine put on its own place again stays; another place takes a parked machine and the old one of that place goes', () => {
  const p = mitMuster(1);
  const gid = p.plaetze[0].gruppe;
  assert.equal(maschinen(lauf(p, { befehl: 'platz_setzen', platz: 1, typ: 'maschine', gruppe_id: gid })).length, 1);
  // a machine of before the fix sits parked; it replaces the machine of place 2
  let q = lauf(mitMuster(1), { befehl: 'maschine_neu', platz: 2, typ: 'rb338' });
  q = kopie(q); q.plaetze[0] = { typ: 'leer' };           // the first machine is parked
  const zwei = q.plaetze[1].gruppe;
  const nach = lauf(q, { befehl: 'platz_setzen', platz: 2, typ: 'maschine', gruppe_id: gid });
  assert.deepEqual(maschinen(nach).map((g) => g.id), [gid]);
  assert.ok(!nach.gruppen.some((g) => g.id === zwei));
});

test('a machine that a scene uses is parked, not removed; maschine_neu then refuses platz_belegt', () => {
  const p = kopie(mitMuster(1));
  const sid = spuren(p)[0].id;
  p.szenen = [{ an: [sid], aus: [] }, null, null, null, null, null, null, null];
  const geparkt = lauf(p, { befehl: 'platz_setzen', platz: 1, typ: 'leer' });
  assert.equal(maschinen(geparkt).length, 1);
  assert.equal(verwaisteGruppen(geparkt)[0].urteil, 'behalten');
  assert.equal(fehler(p, { befehl: 'maschine_neu', platz: 1, typ: 'rb338' }).grund, 'platz_belegt');
});

// review finding: a stage or modulator outside the tree that is keyed on a track, group or return of the machine uses it as well
const fremderInsert = (p, key, traeger) => {
  const q = traeger === 'gruppe' ? lauf(p, { befehl: 'gruppenspur_neu', name: 'BUS' }) : lauf(p, { befehl: 'spur_neu', art: 'audio', name: 'KICK' });
  return lauf(q, { befehl: 'insert_setzen', strang_id: traeger === 'gruppe' ? q.gruppen.at(-1).id : q.spuren.at(-1).id, pos: 0, art: 'komp', ...key(q) });
};
test('a machine whose track, group or return another strip keys a stage on is parked, not removed (sc, key spur/grp/ret)', () => {
  const p = mitMuster(1);
  const g = maschinen(p)[0];
  const tr = p.spuren.find((s) => s.ausgang?.id === g.id);
  const ret = p.returns.find((r) => r.gruppe === g.id);
  const faelle = {
    sc: () => ({ sc: tr.nr }),
    spur: () => ({ key: { quelle: 'spur', nr: tr.nr, punkt: 'post' } }),
    grp: () => ({ key: { quelle: 'grp', nr: g.nr, punkt: 'pre' } }),
    ret: () => ({ key: { quelle: 'grp', nr: g.nr, punkt: 'pre' } }),   // rewritten to a return key below: the rules refuse that source for every carrier
  };
  for (const [name, key] of Object.entries(faelle)) {
    const q = kopie(fremderInsert(p, key, name === 'grp' || name === 'ret' ? 'gruppe' : 'spur'));
    if (name === 'ret') q.gruppen.at(-1).inserts[0].key = { quelle: 'ret', nr: ret.nr, punkt: 'post' };
    const v = verwaisteGruppen(lauf(q, { befehl: 'platz_setzen', platz: 1, typ: 'leer' })).find((x) => x.gruppe_id === g.id);
    assert.ok(v, `${name}: the machine is parked`);
    assert.equal(v.urteil, 'behalten', name);
    assert.match(v.grund, /stage/, name);
  }
});
test('a machine track that a modulator source follows is parked, not removed', () => {
  const p = mitMuster(1);
  const g = maschinen(p)[0];
  const tr = p.spuren.find((s) => s.ausgang?.id === g.id);
  let q = lauf(p, { befehl: 'spur_neu', art: 'audio', name: 'KICK' });
  q = lauf(q, { befehl: 'mod_neu', ziele: [{ strang_id: q.spuren.at(-1).id, ziel: 'fader', tiefe: -6 }] });
  q = lauf(q, { befehl: 'mod_aendern', mod_id: 'm1', art: 'folger', quelle: tr.id });
  const v = verwaisteGruppen(lauf(q, { befehl: 'platz_setzen', platz: 1, typ: 'leer' })).find((x) => x.gruppe_id === g.id);
  assert.ok(v, 'the machine is parked');
  assert.equal(v.urteil, 'behalten');
  assert.match(v.grund, /modulator/);
});

test('maschine_leeren is unchanged: the place becomes empty and nothing is left', () => {
  const nach = lauf(mitMuster(4), { befehl: 'maschine_leeren', platz: 4 });
  assert.deepEqual([nach.plaetze[3], gruppen(nach).length, spuren(nach).length, nach.returns?.length ?? 0], [{ typ: 'leer' }, 0, 0, 0]);
});

test('geparkteGruppen lists a parked machine (the menu of a place offers it again)', () => {
  const p = kopie(mitMuster(1));
  p.plaetze[0] = { typ: 'leer' };
  assert.deepEqual(geparkteGruppen(p).map((g) => g.id), [maschinen(p)[0].id]);
});
