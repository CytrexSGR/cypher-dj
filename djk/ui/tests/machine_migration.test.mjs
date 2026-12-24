// Groovebox plan 1 task 8: old one-unit RB-338 machines get their second unit, the strips and an English group name (pure list, one undo step).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { Verlauf, aendere, rueckgaengig } from '../project/history.ts';
import { maschinenMigration, MIGRATION_LABEL } from '../project/machine_migration.ts';
import { kanalAnlegenBefehle } from '../project/machine_channel_anlegen.ts';
import { tmpOrdner, livePlayer } from './support/project.mjs';
import { sitzung } from './support/proj_context.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';

const kopie = (x) => JSON.parse(JSON.stringify(x));
const live = () => livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]);
const gruppe = (p, platz) => p.gruppen.find((g) => g.id === p.plaetze[platz - 1].gruppe);
const einheiten = (p, g) => p.spuren.filter((s) => s.ausgang?.id === g.id);
// the machine as an older version made it: one unit, no strips, no DELAY return, German name
function alt(platz, name = `MASCHINE ${platz}`, typ = 'rb338') {
  const p = kopie(fuehreListeAus(live(), [{ befehl: 'maschine_neu', platz, typ }]).projekt);
  const g = gruppe(p, platz);
  if (typ === 'rb338') p.spuren = p.spuren.filter((s) => !s.name.endsWith('.2'));
  p.spuren.filter((s) => s.mzellen).forEach((s, k) => { s.name = `M${platz}.${k + 1}`; });   // the track names of that time
  for (const x of [...p.spuren, ...p.gruppen]) delete x.inserts;
  delete p.returns;
  g.name = name;
  return p;
}
const zelle = { name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] };

test('old container gets two units, the strips and an English group name', (t) => {
  let p = alt(3);
  const u1 = einheiten(p, gruppe(p, 3))[0];
  p = fuehreListeAus(p, [{ befehl: 'maschine_zelle_setzen', spur_id: u1.id, slot: 1, zelle }]).projekt;
  const liste = maschinenMigration(p);
  assert.deepEqual(liste.slice(0, 2).map((b) => b.befehl), ['maschine_einheit_neu', 'gruppenspur_aendern']);
  assert.ok(liste.length > 2, 'the strips follow in the same list');
  assert.ok(liste.slice(2).every((b) => ['insert_setzen', 'insert_an', 'return_neu'].includes(b.befehl)));
  const dir = tmpOrdner(t);
  const v = new Verlauf(path.join(dir, 'undo.jsonl'), { jetzt: () => 0, zeitgeber: false });
  const r = aendere(v, p, liste, { quelle: 'andreas', label: MIGRATION_LABEL });
  const n = r.projekt, g = gruppe(n, 3);
  assert.ok('projekt' in pruefeProjekt(kopie(n)), 'the migrated project is valid');
  assert.deepEqual(einheiten(n, g).map((s) => s.name), ['M3.1', 'C.2'], 'the stored name stays, the new unit is named by the letter');
  assert.deepEqual(einheiten(n, g)[0].mzellen[0], einheiten(p, gruppe(p, 3))[0].mzellen[0], 'the cells of unit 1 are unchanged');
  assert.ok(einheiten(n, g)[1].mzellen.every((z) => z === null));
  assert.equal(g.name, 'MACHINE C');
  assert.deepEqual(kanalAnlegenBefehle(n, g, undefined, 3), [], 'the machine is complete: no structural write is left');
  assert.deepEqual(maschinenMigration(n), [], 'a second run finds nothing');
  const u = rueckgaengig(v, n, { quelle: 'andreas' });
  assert.equal(einheiten(u.projekt, gruppe(u.projekt, 3)).length, 1, 'one undo step takes the whole migration back');
  assert.equal(gruppe(u.projekt, 3).name, 'MASCHINE 3');
});

test('renamed group keeps its name', () => {
  const p = alt(2, 'Acid');
  const liste = maschinenMigration(p);
  assert.equal(liste[0].befehl, 'maschine_einheit_neu');
  assert.ok(liste.every((b) => b.befehl !== 'gruppenspur_aendern'));
  const n = fuehreListeAus(p, liste).projekt;
  assert.equal(gruppe(n, 2).name, 'Acid');
  assert.equal(einheiten(n, gruppe(n, 2)).length, 2);
});

test('nothing to do', () => {
  const p = fuehreListeAus(live(), [{ befehl: 'maschine_neu', platz: 1, typ: 'rb338' }, { befehl: 'maschine_neu', platz: 4, typ: 'takt16' }]).projekt;
  assert.deepEqual(maschinenMigration(p), []);
  assert.deepEqual(maschinenMigration(neuesProjekt('m')), [], 'not a live container');
});

test('a one-unit machine with strips only gets the unit; a two-unit machine without strips only gets the strips; takt16 gets only the name', () => {
  const eins = fuehreListeAus(live(), [{ befehl: 'maschine_neu', platz: 1, typ: 'rb338' }]).projekt;
  const e = kopie(eins);
  e.spuren = e.spuren.filter((s) => s.name !== 'A.2');
  assert.deepEqual(maschinenMigration(e).map((b) => b.befehl), ['maschine_einheit_neu', 'insert_setzen', 'insert_an', 'insert_setzen', 'insert_an',
    'insert_setzen', 'insert_an']);
  const ohne = kopie(eins);
  for (const x of [...ohne.spuren, ...ohne.gruppen]) delete x.inserts;
  delete ohne.returns;
  assert.ok(maschinenMigration(ohne).every((b) => ['insert_setzen', 'insert_an', 'return_neu'].includes(b.befehl)));
  assert.deepEqual(maschinenMigration(alt(4, 'MASCHINE 4', 'takt16')).map((b) => [b.befehl, b.name]), [['gruppenspur_aendern', 'MACHINE D']]);
  assert.deepEqual(maschinenMigration(alt(4, 'MACHINE 4', 'takt16')).map((b) => [b.befehl, b.name]), [['gruppenspur_aendern', 'MACHINE D']], 'a numbered English name too');
  const seq = fuehreListeAus(live(), [{ befehl: 'seq_anlegen', platz: 2 }]).projekt;
  seq.gruppen.find((g) => g.seq).name = 'SEQ 2';
  assert.deepEqual(maschinenMigration(seq).map((b) => [b.befehl, b.name]), [['gruppenspur_aendern', 'SEQ B']], 'a numbered SEQ deck');
  const zwei = fuehreListeAus(alt(1), [{ befehl: 'maschine_einheit_neu', platz: 1 }]).projekt;
  assert.equal(fuehreListeAus(zwei, maschinenMigration(zwei)).projekt.returns.length, 1);
});

// ---------- the session: every open of the live container ----------

// a live container on disk with an old machine on place 1: unit 2 gone, German name (what an older version left), then the container is left
async function altesContainer(t) {
  maschinenGraphen(t);
  const z = sitzung(t, { arrFristMs: 30 });
  assert.equal((await z.s.liveOeffnen('andreas')).code, 200);
  let r = await z.s.aendern({ rev: z.s.aktuell('rev').j.rev, label: 'machine', befehle: [{ befehl: 'platz_setzen', platz: 1, typ: 'track' },
    { befehl: 'maschine_neu', platz: 1, typ: 'rb338' }] }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const p1 = z.s.aktuell().j.projekt, g = gruppe(p1, 1), u2 = einheiten(p1, g)[1];
  r = await z.s.aendern({ rev: p1.rev, label: 'old', befehle: [{ befehl: 'spur_loeschen', spur_id: u2.id },
    { befehl: 'gruppenspur_aendern', gruppe_id: g.id, name: 'MASCHINE 1' }] }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  await z.s.neu('Flat', 'andreas');
  return z;
}

test('opening the live container migrates the old machine as one undo step; a second open finds nothing', async (t) => {
  const z = await altesContainer(t);
  const r = await z.s.liveOeffnen('andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const p = z.s.aktuell().j.projekt, g = gruppe(p, 1);
  assert.deepEqual(einheiten(p, g).map((s) => s.name), ['A.1', 'A.2']);
  assert.equal(g.name, 'MACHINE A');
  assert.deepEqual(kanalAnlegenBefehle(p, g, undefined, 1), []);
  assert.equal(r.j.projekt.rev, p.rev, 'the answer carries the migrated project');
  const rev = p.rev;
  assert.equal((await z.s.liveOeffnen('andreas')).code, 200);
  assert.equal(z.s.aktuell().j.projekt.rev, rev, 'an open container is not migrated again');
});

test('a refused migration is logged once and the container still opens', async (t) => {
  const z = await altesContainer(t);
  const echt = z.s.aendern.bind(z.s);
  z.s.aendern = async (d, q, e) => { if (d.label === MIGRATION_LABEL) throw new Error('refused for the test'); return echt(d, q, e); };
  const r = await z.s.liveOeffnen('andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(z.k.protokoll.filter((x) => x.typ === 'maschine_migration_abgelehnt').length, 1);
  assert.equal(einheiten(z.s.aktuell().j.projekt, gruppe(z.s.aktuell().j.projekt, 1)).length, 1, 'the machine is as it was');
});
