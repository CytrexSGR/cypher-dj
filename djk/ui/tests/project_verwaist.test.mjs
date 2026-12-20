// Leftovers of the live container (project/verwaist.ts): the pure analysis and the command verwaist_raeumen (one undo step, race-safe, playback unchanged).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { Verlauf, aendere, rueckgaengig } from '../project/history.ts';
import { verwaisteGruppen } from '../project/verwaist.ts';
import { uebersetze } from '../project/playback.ts';
import { tmpOrdner } from './support/project.mjs';

const live = () => { const p = neuesProjekt('x'); p.live = true; p.plaetze = [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]; return p; };
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const fehler = (p, ...b) => { try { fuehreListeAus(p, b); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e; } return assert.fail('not refused'); };
const kopie = (x) => JSON.parse(JSON.stringify(x));
const valide = (p) => { const u = pruefeProjekt(kopie(p)); assert.ok('projekt' in u, JSON.stringify(u)); };
const Z = () => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }, { beat: 1, laenge: 0.5, ton: 38, vel: 100 }] });
const opt = () => ({ nr: 1, audioOrdner: '/arbeit/arr/audio' });
const mAn = (p) => p.gruppen.filter((g) => g.maschine);

// a machine on `platz` with one cell, then parked the way a project of before the fix has it: the place goes empty, the group stays
function geparkt(p, platz, typ = 'rb338', mitZelle = true) {
  let q = lauf(p, { befehl: 'maschine_neu', platz, typ });
  const g = mAn(q).at(-1);
  if (mitZelle) {
    const s = q.spuren.find((x) => x.ausgang?.id === g.id);
    q = lauf(q, { befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: 1, zelle: Z() });
  }
  q = kopie(q);
  q.plaetze[platz - 1] = { typ: 'leer' };
  return { p: q, gid: g.id };
}

test('verwaisteGruppen: a project without places or without orphans lists nothing', () => {
  assert.deepEqual(verwaisteGruppen(live()), []);
  const p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  assert.deepEqual(verwaisteGruppen(p), [], 'a placed machine is no orphan');
  const x = neuesProjekt('prod');
  assert.deepEqual(verwaisteGruppen(x), [], 'a production project has no places');
});

test('verwaisteGruppen: a parked machine is listed with its tree, its content and the verdict entfernbar', () => {
  const { p, gid } = geparkt(live(), 2);
  const [v, ...rest] = verwaisteGruppen(p);
  assert.equal(rest.length, 0);
  assert.equal(v.gruppe_id, gid);
  assert.equal(v.art, 'maschine');
  assert.equal(v.urteil, 'entfernbar');
  assert.equal(v.spuren.length, 2, 'two rb338 units');
  assert.deepEqual([v.zellen, v.noten, v.clips, v.muster_spuren], [1, 2, 0, 2]);
  assert.deepEqual(v.gruppen, [gid]);
  assert.ok(v.returns.length >= 1, 'the DELAY return the machine owns');
  assert.equal(v.grund, undefined);
});

test('verwaisteGruppen: loop decks, the strudel module and decks with patterns are kept, with the reason', () => {
  let p = lauf(live(), { befehl: 'platz_setzen', platz: 1, typ: 'loops' }, { befehl: 'platz_setzen', platz: 2, typ: 'strudel' });
  p = lauf(p, { befehl: 'platz_setzen', platz: 1, typ: 'leer' }, { befehl: 'platz_setzen', platz: 2, typ: 'leer' });
  const art = Object.fromEntries(verwaisteGruppen(p).map((v) => [v.art, v]));
  assert.equal(art.loops.urteil, 'behalten');
  assert.match(art.loops.grund, /loop deck/);
  assert.equal(art.strudel.urteil, 'behalten');
  assert.match(art.strudel.grund, /strudel/);
});

test('verwaisteGruppen: an empty parked SEQ deck is removable, one with a pattern track is kept', () => {
  let p = lauf(live(), { befehl: 'seq_anlegen', platz: 1 });
  const gid = p.gruppen[0].id;
  p = lauf(p, { befehl: 'platz_setzen', platz: 1, typ: 'leer' });
  assert.equal(verwaisteGruppen(p)[0].urteil, 'entfernbar');
  p = lauf(p, { befehl: 'seq_folge_neu', gruppe_id: gid, name: 'p1', geraet: { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} } });
  const v = verwaisteGruppen(p)[0];
  assert.equal(v.urteil, 'behalten');
  assert.match(v.grund, /pattern/);
});

test('verwaisteGruppen: a scene that names a track of the tree, a clip, a send from outside keep the machine', () => {
  const { p, gid } = geparkt(live(), 1);
  const sid = p.spuren.find((x) => x.ausgang?.id === gid).id;
  const mitSzene = kopie(p);
  mitSzene.szenen = [{ an: [sid], aus: [] }, null, null, null, null, null, null, null];
  assert.equal(verwaisteGruppen(mitSzene)[0].urteil, 'behalten');
  assert.match(verwaisteGruppen(mitSzene)[0].grund, /scene/);
  const mitClip = kopie(p);
  mitClip.spuren.find((x) => x.id === sid).clips.push({ id: 'c1', art: 'midi', name: 'c', farbe: 1, start_beat: 0, laenge_beats: 4, noten: [] });
  assert.match(verwaisteGruppen(mitClip)[0].grund, /clip/);
  // a send of a track outside the tree into the DELAY return the machine owns
  let q = lauf(p, { befehl: 'spur_neu', art: 'instrument', name: 'fremd', geraet: { art: 'intern' } });
  const ret = q.returns.find((r) => r.gruppe === gid);
  assert.ok(ret, 'the machine owns a return');
  const fremd = q.spuren.at(-1);
  q = kopie(q);
  q.spuren.find((x) => x.id === fremd.id).sends = [{ id: ret.id, db: -6 }];
  const v = verwaisteGruppen(q).find((x) => x.gruppe_id === gid);
  assert.equal(v.urteil, 'behalten');
  assert.match(v.grund, /send/);
});

test('verwaist_raeumen: removes tracks, group and owned returns of every removable orphan in one undo step; the playback does not change', (t) => {
  let { p } = geparkt(live(), 1);
  p = geparkt(p, 3, 'takt16').p;
  p = lauf(p, { befehl: 'maschine_neu', platz: 2, typ: 'rb338' });   // a placed machine must stay
  const platziert = p.plaetze[1].gruppe;
  assert.equal(verwaisteGruppen(p).length, 2);
  const dir = tmpOrdner(t);
  const v = new Verlauf(path.join(dir, 'undo.jsonl'), { jetzt: () => 0, zeitgeber: false });
  const r = aendere(v, p, [{ befehl: 'verwaist_raeumen' }], { quelle: 'andreas', label: 'Clean up' });
  valide(r.projekt);
  assert.deepEqual(verwaisteGruppen(r.projekt), []);
  assert.deepEqual(mAn(r.projekt).map((g) => g.id), [platziert]);
  assert.equal(r.projekt.spuren.length, 2, 'only the two units of the placed machine are left');
  assert.ok(r.projekt.returns.every((x) => x.gruppe === platziert), 'no return of a removed group is left');
  // the translation is the same (a parked machine is not part of the playback)
  const a = uebersetze(p, opt()), b = uebersetze(r.projekt, opt());
  assert.deepEqual(b.spuren, a.spuren);
  assert.deepEqual(b.gruppen, a.gruppen);
  assert.deepEqual(b.returns, a.returns);
  // one undo step brings every removed thing back
  const u = rueckgaengig(v, r.projekt, { quelle: 'andreas' });
  assert.equal(verwaisteGruppen(u.projekt).length, 2);
  assert.equal(u.projekt.spuren.length, p.spuren.length);
  valide(u.projekt);
});

test('verwaist_raeumen {gruppe_ids}: only the named ones; a placed, a missing and a kept group are refused', () => {
  const { p, gid } = geparkt(live(), 1);
  const q = geparkt(p, 3, 'rb338');
  const nur = lauf(q.p, { befehl: 'verwaist_raeumen', gruppe_ids: [gid] });
  assert.deepEqual(verwaisteGruppen(nur).map((x) => x.gruppe_id), [q.gid]);
  const platziert = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  assert.equal(fehler(platziert, { befehl: 'verwaist_raeumen', gruppe_ids: [platziert.plaetze[0].gruppe] }).grund, 'nicht_verwaist');
  assert.equal(fehler(p, { befehl: 'verwaist_raeumen', gruppe_ids: ['g999'] }).grund, 'gruppe_unbekannt');
  const loops = lauf(lauf(live(), { befehl: 'platz_setzen', platz: 1, typ: 'loops' }), { befehl: 'platz_setzen', platz: 1, typ: 'leer' });
  assert.equal(fehler(loops, { befehl: 'verwaist_raeumen', gruppe_ids: [loops.gruppen[0].id] }).grund, 'verwaist_behalten');
  assert.equal(fehler(p, { befehl: 'verwaist_raeumen', gruppe_ids: [] }).grund, 'argument_ungueltig');
  assert.equal(fehler(p, { befehl: 'verwaist_raeumen', bogus: 1 }).grund, 'argument_unbekannt');
});

test('verwaist_raeumen without anything to remove changes nothing and is no error; a kept group stays', () => {
  const loops = lauf(lauf(live(), { befehl: 'platz_setzen', platz: 1, typ: 'loops' }), { befehl: 'platz_setzen', platz: 1, typ: 'leer' });
  const r = lauf(loops, { befehl: 'verwaist_raeumen' });
  assert.equal(r.gruppen.length, loops.gruppen.length);
  assert.equal(fuehreListeAus(live(), [{ befehl: 'verwaist_raeumen' }]).projekt.gruppen?.length ?? 0, 0);
});

test('verwaist_raeumen on a project without places is refused kein_liveprojekt', () => {
  assert.equal(fehler(neuesProjekt('prod'), { befehl: 'verwaist_raeumen' }).grund, 'kein_liveprojekt');
});
