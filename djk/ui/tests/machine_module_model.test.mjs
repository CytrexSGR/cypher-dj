// Machine in a workbench module (plan S6.2): the model rule, place 1 addressing, the workbench track count.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { maschineInsLive, maschineAlsModul } from '../project/machine_module.ts';
import { kanalStand, kanalBefehle } from '../project/machine_channel.ts';

const modul = () => { const p = neuesProjekt('m'); p.werkbank = { schema: 1 }; return p; };
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const fehler = (p, ...b) => { try { fuehreListeAus(p, b); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e;
  } return assert.fail(`${b.map((x) => x.befehl)} was not refused`); };
const kopie = (x) => JSON.parse(JSON.stringify(x));
const valide = (p) => { const u = pruefeProjekt(kopie(p)); assert.ok('projekt' in u, JSON.stringify(u)); };
const gruppeVon = (p) => p.gruppen?.find((g) => g.maschine);
const spuren = (p) => p.spuren.filter((s) => s.ausgang?.id === gruppeVon(p).id);
const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }], ...extra });

test('rb338 machine in a module: group, two tracks M1.1 and M1.2, no place, model passes', () => {
  const p = lauf(modul(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  valide(p);
  assert.equal(p.plaetze, undefined);
  assert.deepEqual(spuren(p).map((s) => s.name), ['M1.1', 'M1.2']);
  assert.ok(spuren(p)[0].mzellen.length === 16);
});

test('takt16 machine in a module: 16 tracks M1.1..16, model passes', () => {
  const p = lauf(modul(), { befehl: 'maschine_neu', platz: 1, typ: 'takt16' });
  valide(p);
  assert.deepEqual(spuren(p).map((s) => s.name), Array.from({ length: 16 }, (_, i) => `M1.${i + 1}`));
});

test('a wrongly named track in a module machine is refused by the model', () => {
  const p = kopie(lauf(modul(), { befehl: 'maschine_neu', platz: 1, typ: 'takt16' }));
  p.spuren.find((s) => s.name === 'M1.3').name = 'M2.3';
  assert.ok('fehler' in pruefeProjekt(p) || !('projekt' in pruefeProjekt(p)));
});

test('a second machine in a module is refused: platz_belegt for the command, model text for a built draft', () => {
  const p = lauf(modul(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  assert.equal(fehler(p, { befehl: 'maschine_neu', platz: 1, typ: 'rb338' }).grund, 'platz_belegt');
  const zwei = kopie(p);
  const g2 = { ...kopie(gruppeVon(p)), id: 'g_zwei', nr: 2, name: 'MACHINE 2' };
  const s2 = { ...kopie(spuren(p)[0]), id: 's_zwei', nr: 99, name: 'M1.1', ausgang: { art: 'gruppe', id: 'g_zwei' } };
  s2.mzellen = s2.mzellen.map(() => null);
  zwei.gruppen.push(g2); zwei.spuren.push(s2);
  const u = pruefeProjekt(zwei);
  assert.ok(!('projekt' in u) && /at most one machine/.test(JSON.stringify(u)), JSON.stringify(u));
});

test('maschine_neu in a plain production project: kein_liveprojekt; model refuses a marker there', () => {
  assert.equal(fehler(neuesProjekt('x'), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' }).grund, 'kein_liveprojekt');
  const p = kopie(lauf(modul(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' }));
  delete p.werkbank;
  const u = pruefeProjekt(p);
  assert.ok(!('projekt' in u) && /live container or in a workbench module/.test(JSON.stringify(u)), JSON.stringify(u));
});

test('platz 2..4 in a module: maschine_fehlt for every command; platz 1 without a machine too', () => {
  const p = lauf(modul(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  assert.equal(fehler(p, { befehl: 'maschine_neu', platz: 2, typ: 'rb338' }).grund, 'maschine_fehlt');
  for (const platz of [2, 3, 4]) {
    assert.equal(fehler(p, { befehl: 'maschine_aendern', platz, swing: 60 }).grund, 'maschine_fehlt');
    assert.equal(fehler(p, { befehl: 'maschine_leeren', platz }).grund, 'maschine_fehlt');
  }
  assert.equal(fehler(modul(), { befehl: 'maschine_aendern', platz: 1, swing: 60 }).grund, 'maschine_fehlt');
  assert.equal(fehler(modul(), { befehl: 'maschine_leeren', platz: 1 }).grund, 'maschine_fehlt');
});

test('maschine_aendern, maschine_zelle_setzen, maschine_leeren in a module', () => {
  let p = lauf(modul(), { befehl: 'maschine_neu', platz: 1, typ: 'takt16' });
  p = lauf(p, { befehl: 'maschine_aendern', platz: 1, swing: 60, laenge_steps: 8 });
  assert.deepEqual([gruppeVon(p).maschine.swing, gruppeVon(p).maschine.laenge_steps], [60, 8]);
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: spuren(p)[0].id, slot: 2, zelle: Z() });
  valide(p);
  assert.equal(spuren(p)[0].mzellen[1].noten.length, 1);
  p = lauf(p, { befehl: 'maschine_leeren', platz: 1 });
  valide(p);
  assert.deepEqual([p.spuren.length, (p.gruppen ?? []).length], [0, 0]);
});

test('a module with a takt16 machine still takes 8 ordinary workbench tracks, not 9', () => {
  let p = lauf(modul(), { befehl: 'maschine_neu', platz: 1, typ: 'takt16' });
  for (let i = 0; i < 8; i++) p = lauf(p, { befehl: 'werkbank_spur_neu', name: `T${i}`, geraet: { art: 'intern' } });
  valide(p);
  assert.equal(fehler(p, { befehl: 'werkbank_spur_neu', name: 'neun', geraet: { art: 'intern' } }).grund, 'werkbank_voll');
});

test('reasons kein_produktionsprojekt (409) and verlauf_leer exist', async () => {
  const { GRUND_TEXT: GRUENDE } = await import('../http/reasons.ts');
  for (const g of ['kein_produktionsprojekt', 'verlauf_leer']) assert.ok(GRUENDE[g], g);
});

// --- Groovebox plan 1 task 9: a box copy carries the strips ---------------------------------------------------------------------------------
const live = () => { const p = neuesProjekt('live'); p.live = true; p.plaetze = Array.from({ length: 4 }, () => ({ typ: 'leer' })); return p; };
const strip = (p, platz, ziel, a) => lauf(p, ...kanalBefehle(p, platz, ziel, a, { quelle: 'andreas' }));
const zelle = { name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] };
const stufen = (s) => (s.inserts ?? []).filter((i) => i.art === 'saett' && i.an);

test('box copy carries unit and master strip', () => {
  let m = lauf(modul(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  m = strip(m, 1, 2, { dist: 0.5 });
  m = strip(m, 1, 'master', { delay: -10 });
  const { projekt } = maschineInsLive(live(), m, 2);
  valide(projekt);
  const g = projekt.gruppen.find((x) => x.maschine);
  const u = projekt.spuren.filter((s) => s.ausgang?.id === g.id);
  assert.equal(stufen(u[1]).length, 1, 'unit 2 has its DIST stage on');
  assert.equal(kanalStand(projekt, 2, 2).dist, 0.5);
  assert.equal(stufen(u[0]).length, 0, 'an untouched unit 1 has no DIST stage on');
  const r = projekt.returns.filter((x) => x.gruppe === g.id);
  assert.deepEqual(r.map((x) => [x.name, x.fader_db]), [['DELAY 2', -10]]);
  assert.equal(kanalStand(projekt, 2, 'master').delay, -10);
});

test('one-unit box loads as two units', () => {
  let m = lauf(modul(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  m = lauf(m, { befehl: 'maschine_zelle_setzen', spur_id: spuren(m)[0].id, slot: 1, zelle: Z() });
  m = kopie(m);
  const g = gruppeVon(m);
  m.spuren = m.spuren.filter((s) => s.name !== 'M1.2');
  for (const x of [...m.spuren, ...m.gruppen]) delete x.inserts;
  delete m.returns;
  const { projekt } = maschineInsLive(live(), m, 4);
  valide(projekt);
  const u = projekt.spuren.filter((s) => s.ausgang?.id === projekt.gruppen.find((x) => x.maschine).id);
  assert.equal(u.length, 2);
  assert.equal(u[0].mzellen[0].noten.length, 1, 'unit 1 carries the old cells');
  assert.ok(u[1].mzellen.every((z) => z === null), 'unit 2 is empty');
  assert.ok(g);
});

test('box copy into a module carries the delay; back to a place the return is owned again', () => {
  let p = lauf(live(), { befehl: 'maschine_neu', platz: 2, typ: 'rb338' });
  p = strip(p, 2, 1, { delay: -6 });
  p = strip(p, 2, 'master', { delay: -12, delay_fb: 0.5 });
  const modulP = maschineAlsModul(modul(), p, 2);
  valide(modulP);
  const rs = modulP.returns.filter((r) => r.name === 'DELAY');
  assert.equal(rs.length, 1);
  assert.equal(rs[0].gruppe, undefined, 'no owner in a module');
  const einheit1 = modulP.spuren.find((s) => s.name === 'M1.1');
  assert.deepEqual(einheit1.sends.map((x) => [x.id, x.db]), [[rs[0].id, -6]]);
  assert.equal(rs[0].fader_db, -12);
  const zurueck = maschineInsLive(live(), modulP, 3).projekt;
  valide(zurueck);
  const g = zurueck.gruppen.find((x) => x.maschine);
  assert.deepEqual(zurueck.returns.map((r) => [r.name, r.gruppe === g.id]), [['DELAY 3', true]]);
  assert.equal(kanalStand(zurueck, 3, 1).delay, -6);
  assert.equal(kanalStand(zurueck, 3, 'master').delay, -12);
  assert.equal(kanalStand(zurueck, 3, 'master').delay_fb, 0.5);
});

test('box copy keeps a free layout', () => {
  let p = lauf(live(), { befehl: 'maschine_neu', platz: 2, typ: 'frei', spuren: ['rb338', 'bk:takt-stimme', 'bk:takt-stimme'] });
  const t2 = p.spuren.filter((s) => s.ausgang?.id === gruppeVon(p).id)[1];
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: t2.id, slot: 3, zelle: Z({ noten: [{ beat: 1, laenge: 0.25, ton: 60, vel: 90 }] }) });
  const m = maschineAlsModul(modul(), p, 2);                 // TO STUDIO
  valide(m);
  assert.equal(gruppeVon(m).maschine.typ, 'frei');
  const { projekt } = maschineInsLive(live(), m, 4);         // TO DECK
  valide(projekt);
  const g = projekt.gruppen.find((x) => x.maschine);
  assert.equal(g.maschine.typ, 'frei');
  const u = projekt.spuren.filter((s) => s.ausgang?.id === g.id);
  assert.deepEqual(u.map((s) => [s.name, s.geraet.name ?? 'rb338', s.geraet.graph ?? null]),
    [['M4.1', 'rb338', null], ['M4.2', 'bk', 'takt-stimme'], ['M4.3', 'bk', 'takt-stimme']]);
  assert.deepEqual(u[1].mzellen[2].noten.map((n) => [n.beat, n.ton]), [[1, 60]]);
  assert.ok(u[0].mzellen.every((z) => z === null) && u[2].mzellen.every((z) => z === null));
});
