// Loop player M2: the command family and the filter in the mixer paths.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pruefeProjekt, loopDeckSpuren, platzVonGruppe, MAX_SPUREN } from '../project/model.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { Verlauf, aendere, rueckgaengig } from '../project/history.ts';
import { alleSpurRegler, reglerZuBefehl } from '../areas/proj/mapping.ts';
import { pultFencedLoopTracks, pultPlaces } from '../../contract/pult.ts';
import { tmpOrdner, livePlayer } from './support/project.mjs';

const live = () => livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]);
const spieler = (p) => p.gruppen.find((g) => g.id === p.loopplayer);
const spuren = (p) => loopDeckSpuren(p, spieler(p));
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const fehler = (p, ...b) => { try { fuehreListeAus(p, b); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e; } return assert.fail(`${b.map((x) => x.befehl)} was not refused`); };
const kopie = (x) => JSON.parse(JSON.stringify(x));
const valide = (p) => { const u = pruefeProjekt(kopie(p)); assert.ok('projekt' in u, JSON.stringify(u)); };
const SHA = 'a'.repeat(64);
const Z = (extra = {}) => ({ name: 'Loop', farbe: 3, art: 'loop', sha256: SHA, beats: 4, bpm: 120, gain_db: 0, ...extra });
const A = { quelle: 'andreas', label: 'Test' };
// every command forward and back through the history (one undo step each)
function mitUndo(t, p, ...befehle) {
  const dir = tmpOrdner(t);
  const v = new Verlauf(path.join(dir, 'undo.jsonl'), { jetzt: () => 0, zeitgeber: false });
  const r = aendere(v, p, befehle, A);
  valide(r.projekt);
  const u = rueckgaengig(v, r.projekt, { quelle: 'andreas' });
  const ohne = (x) => JSON.stringify({ ...x, rev: 0, wiedergabe_rev: 0, naechste_id: undefined });
  assert.equal(ohne(u.projekt), ohne(p), `undo of ${befehle.map((b) => b.befehl)} restores the project`);
  return { v, vorher: p, nachher: r.projekt };
}

test('the loop player of a live project: one group in its fixed place, its tracks with 8 empty cells, default grid takt', () => {
  const p = live();
  const g = spieler(p);
  assert.deepEqual([g.name, g.loopdeck, g.ausgang], ['LOOPS', { raster: 'takt' }, undefined]);
  assert.equal(platzVonGruppe(p, g.id), pultPlaces);
  assert.deepEqual(spuren(p).map((s) => [s.name, s.art]), Array.from({ length: pultFencedLoopTracks }, (_, i) => [`L${i + 1}`, 'audio']));
  assert.ok(spuren(p).every((s) => s.zellen.length === 8 && s.zellen.every((z) => z === null)));
  valide(p);
});

test('a loop player cell is written and read back; one undo step', (t) => {
  const p0 = live();
  const { nachher: p } = mitUndo(t, p0, { befehl: 'zelle_setzen', spur_id: spuren(p0)[0].id, index: 1, zelle: Z() });
  const z = spuren(p)[0].zellen[0];
  assert.deepEqual([z.name, z.art, z.sha256, z.beats], ['Loop', 'loop', SHA, 4]);
});

test('a loop player track takes no take lanes; a cell name of spaces only is refused', () => {
  const p = live();
  const [a] = spuren(p);
  assert.equal(fehler(p, { befehl: 'take_neu', spur_id: a.id }).grund, 'argument_ungueltig');
  const e = fehler(p, { befehl: 'zelle_setzen', spur_id: a.id, index: 1, zelle: Z({ name: '   ' }) });
  assert.match(String(e.detail ?? e.message), /spaces only/);
});

test('loopdeck_aendern sets the grid and loopdeck_leeren empties all cells; both forward and undo', (t) => {
  let p = live();
  const [a, b] = spuren(p);
  const id = spieler(p).id;
  p = lauf(p, { befehl: 'zelle_setzen', spur_id: a.id, index: 1, zelle: Z() }, { befehl: 'zelle_setzen', spur_id: b.id, index: 8, zelle: Z() });
  assert.equal(spieler(mitUndo(t, p, { befehl: 'loopdeck_aendern', gruppe_id: id, raster: '4takte' }).nachher).loopdeck.raster, '4takte');
  const leer = mitUndo(t, p, { befehl: 'loopdeck_leeren', gruppe_id: id }).nachher;
  assert.ok(spuren(leer).every((s) => s.zellen.every((z) => z === null)));
  assert.equal(fehler(p, { befehl: 'loopdeck_aendern', gruppe_id: id, raster: 'nope' }).grund, 'argument_ungueltig');
  const ohne = lauf(live(), { befehl: 'gruppenspur_neu', name: 'G' });
  assert.equal(fehler(ohne, { befehl: 'loopdeck_leeren', gruppe_id: ohne.gruppen.at(-1).id }).grund, 'kein_loopdeck');
});

test('zelle_setzen writes with a new id, replaces, clears with null; zelle_aendern is partial and refused on an empty cell', (t) => {
  const p0 = live();
  const s = p0.spuren[0].id;
  const { nachher: p } = mitUndo(t, p0, { befehl: 'zelle_setzen', spur_id: s, index: 3, zelle: Z() });
  assert.equal(p.spuren[0].zellen[2].id, 'z1');
  const p2 = lauf(p, { befehl: 'zelle_setzen', spur_id: s, index: 3, zelle: Z({ name: 'Other' }) });
  assert.deepEqual([p2.spuren[0].zellen[2].id, p2.spuren[0].zellen[2].name], ['z2', 'Other']);
  assert.equal(mitUndo(t, p2, { befehl: 'zelle_setzen', spur_id: s, index: 3, zelle: null }).nachher.spuren[0].zellen[2], null);
  const a = mitUndo(t, p, { befehl: 'zelle_aendern', spur_id: s, index: 3, name: 'New', gain_db: -6, farbe: 9, beats: 8, art: 'einmal' }).nachher.spuren[0].zellen[2];
  assert.deepEqual([a.id, a.name, a.gain_db, a.farbe, a.beats, a.art, a.sha256], ['z1', 'New', -6, 9, 8, 'einmal', SHA]);
  assert.equal(fehler(p, { befehl: 'zelle_aendern', spur_id: s, index: 4, name: 'x' }).grund, 'zelle_leer');
  assert.equal(fehler(p, { befehl: 'zelle_aendern', spur_id: s, index: 3 }).grund, 'argument_ungueltig');
  assert.equal(fehler(p, { befehl: 'zelle_setzen', spur_id: s, index: 9, zelle: Z() }).grund, 'argument_ungueltig');
  assert.equal(fehler(p, { befehl: 'zelle_setzen', spur_id: s, index: 1, zelle: Z({ extra: 1 }) }).grund, 'argument_unbekannt');
  assert.equal(fehler(p, { befehl: 'zelle_setzen', spur_id: s, index: 1, zelle: Z({ beats: undefined }) }).grund, 'projekt_ungueltig');
  const ohne = lauf(live(), { befehl: 'spur_neu', art: 'audio' });
  assert.equal(fehler(ohne, { befehl: 'zelle_setzen', spur_id: ohne.spuren.at(-1).id, index: 1, zelle: Z() }).grund, 'kein_loopdeck');
});

test('zelle_bewegen: move, swap when filled, across the two halves of the player, ids kept; empty source refused', (t) => {
  let p = live();
  const [a, b] = [spuren(p)[0], spuren(p)[pultFencedLoopTracks / 2]];
  p = lauf(p, { befehl: 'zelle_setzen', spur_id: a.id, index: 1, zelle: Z({ name: 'One' }) }, { befehl: 'zelle_setzen', spur_id: b.id, index: 5, zelle: Z({ name: 'Two' }) });
  const zelle = (q, id, i) => q.spuren.find((s) => s.id === id).zellen[i - 1];
  const m = mitUndo(t, p, { befehl: 'zelle_bewegen', von: { spur_id: a.id, index: 1 }, nach: { spur_id: a.id, index: 2 } }).nachher;
  assert.deepEqual([zelle(m, a.id, 1), zelle(m, a.id, 2).id], [null, 'z1']);
  const w = mitUndo(t, p, { befehl: 'zelle_bewegen', von: { spur_id: a.id, index: 1 }, nach: { spur_id: b.id, index: 5 } }).nachher;
  assert.deepEqual([zelle(w, a.id, 1).id, zelle(w, a.id, 1).name, zelle(w, b.id, 5).id, zelle(w, b.id, 5).name], ['z2', 'Two', 'z1', 'One']);
  assert.equal(fehler(p, { befehl: 'zelle_bewegen', von: { spur_id: a.id, index: 2 }, nach: { spur_id: a.id, index: 3 } }).grund, 'zelle_leer');
  assert.equal(fehler(p, { befehl: 'zelle_bewegen', von: { spur_id: a.id }, nach: { spur_id: a.id, index: 3 } }).grund, 'argument_ungueltig');
});

test('spur_aendern filter: ok on a player track refused on another track; two changes coalesce into one undo step', (t) => {
  const p = lauf(live(), { befehl: 'spur_neu', art: 'audio', name: 'Plain' });
  const deckSpur = p.spuren[0].id, plain = p.spuren.at(-1).id;
  assert.equal(lauf(p, { befehl: 'spur_aendern', spur_id: deckSpur, filter: 0.5 }).spuren[0].filter, 0.5);
  assert.equal(fuehreListeAus(p, [{ befehl: 'spur_aendern', spur_id: deckSpur, filter: 0.5 }]).betrifft_wiedergabe, false, 'the filter is a control row, not playback');
  assert.equal(fehler(p, { befehl: 'spur_aendern', spur_id: plain, filter: 0.5 }).grund, 'argument_ungueltig');
  assert.equal(fehler(p, { befehl: 'spur_aendern', spur_id: deckSpur, filter: 1.5 }).grund, 'argument_ungueltig');
  const r = fuehreListeAus(p, [{ befehl: 'spur_aendern', spur_id: deckSpur, filter: -0.25 }]);
  assert.deepEqual(r.regler_aenderungen.filter((x) => /filter/.test(x.pfad)), [{ pfad: 'spur/1/filter', wert: -0.25 }]);
  const dir = tmpOrdner(t), uhr = { t: 0 };
  const v = new Verlauf(path.join(dir, 'undo.jsonl'), { jetzt: () => uhr.t, zeitgeber: false });
  const f = (q, w) => aendere(v, q, [{ befehl: 'spur_aendern', spur_id: deckSpur, filter: w }], A).projekt;
  let q = f(p, 0.2); uhr.t += 300; q = f(q, 0.7);
  assert.equal(q.spuren[0].filter, 0.7);
  const u = rueckgaengig(v, q, { quelle: 'andreas' });
  assert.equal(u.projekt.spuren[0].filter, 0, 'one undo step takes both drags back');
});

test('abbildung maps filter to spur/<nr>/filter, both ways', () => {
  let p = live();
  p = lauf(p, { befehl: 'spur_aendern', spur_id: p.spuren[1].id, filter: 0.4 });
  const regler = alleSpurRegler(p);
  assert.equal(regler.filter((x) => /\/filter$/.test(x.pfad)).length, MAX_SPUREN);
  assert.deepEqual(regler.find((x) => x.pfad === 'spur/2/filter'), { pfad: 'spur/2/filter', wert: 0.4 });
  assert.equal(regler.find((x) => x.pfad === 'spur/3/filter').wert, 0);
  const r = reglerZuBefehl(p, 'spur/3/filter', -0.6);
  assert.deepEqual(r.befehl, { befehl: 'spur_aendern', spur_id: p.spuren[2].id, filter: -0.6 });
  assert.equal(reglerZuBefehl(p, 'spur/3/filter', 0), null, 'already there');
  assert.equal(reglerZuBefehl(p, 'spur/2/filter', 5).befehl.filter, 1, 'clamped');
  const plain = lauf(p, { befehl: 'spur_neu', art: 'audio' });
  assert.equal(reglerZuBefehl(plain, `spur/${plain.spuren.at(-1).nr}/filter`, 0.5), null, 'a track outside the player has no filter');
});
