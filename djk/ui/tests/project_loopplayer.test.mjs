// Loop player in the live project model: creation, the commands on the player, its fixed place, scenes and loop sets.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pruefeFehler, pruefeProjekt, loopDeckSpuren } from '../project/model.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { Projekte } from '../project/storage.ts';
import { loopsetsBereich } from '../areas/live/loopsets.ts';
import { schreibeWavAusF32Stueckweise } from '../project/recording.ts';
import { pultPlaces, pultPlaceKinds, pultFencedLoopTracks } from '../../contract/pult.ts';
import { loadProjects } from '../../tools/golden_coverage.mjs';
import { rampe } from './support/loopdeck_write.mjs';

const PLAYER = pultFencedLoopTracks;
const LOOPS = pultPlaceKinds.indexOf('loops');

const wurzel = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'loopplayer-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const spielerVon = (p) => p.gruppen.filter((g) => g.loopdeck);

test('a new live project is /4 with one player group of eight tracks of eight cells', (t) => {
  const store = new Projekte(wurzel(t));
  const { projekt: p, slug } = store.lege('Player', { live: true });
  assert.equal(p.format, 'cypherdj-projekt/4');
  assert.equal(pruefeFehler(p), null);
  const gruppen = spielerVon(p);
  assert.equal(gruppen.length, 1, 'exactly one loop group');
  const g = gruppen[0];
  assert.deepEqual([g.name, g.id === p.loopplayer, g.ausgang], ['LOOPS', true, undefined]);
  const spuren = p.spuren.filter((s) => s.ausgang?.id === g.id);
  assert.equal(spuren.length, PLAYER);
  assert.deepEqual(spuren.map((s) => s.name), Array.from({ length: PLAYER }, (_, i) => `L${i + 1}`));
  for (const s of spuren) {
    assert.equal(s.art, 'audio');
    assert.deepEqual(s.zellen, Array.from({ length: 8 }, () => null));
  }
  assert.equal(p.plaetze.length, pultPlaces);
  assert.deepEqual(p.plaetze[LOOPS], { typ: 'loops', gruppe: g.id });
  assert.equal(p.plaetze.filter((e) => e.typ === 'loops').length, 1);
  // what is on disk reads back to the same project
  assert.deepEqual(store.lies(slug), p);
});

test('the marker of the player and of its returns carry no deck number, and a file that has one is refused', (t) => {
  const store = new Projekte(wurzel(t));
  let p = store.lege('P', { live: true }).projekt;
  const spur = p.spuren.find((s) => s.ausgang?.id === p.loopplayer);
  p = fuehreListeAus(p, [{ befehl: 'loopdeck_send', spur_id: spur.id, ziel: 'hall', db: -6 }]).projekt;
  const g = p.gruppen.findIndex((x) => x.id === p.loopplayer);
  assert.deepEqual(p.gruppen[g].loopdeck, { raster: 'takt' });
  assert.deepEqual(p.returns[0].loopdeck, { art: 'hall' });
  const mit = (f) => { const q = structuredClone(p); f(q); return pruefeFehler(q) ?? 'accepted'; };
  assert.match(mit((q) => { q.gruppen[g].loopdeck.platz = 1; }), /loopdeck\.platz: unbekanntes Feld/);
  assert.match(mit((q) => { q.returns[0].loopdeck.platz = 1; }), /returns\[0\]\.loopdeck\.platz: unbekanntes Feld/);
});

// ---- the commands on the player ----------------------------------------------------------------------------------------------------
const SHA = 'a'.repeat(64);
const zelle = (n, extra = {}) => ({ name: `cell ${n}`, farbe: n % 16, art: 'loop', sha256: SHA, beats: 4, bpm: 120, gain_db: -n, ...extra });
const lauf = (p, ...befehle) => fuehreListeAus(p, befehle.flat()).projekt;
const refused = (p, befehl) => { try { fuehreListeAus(p, [befehl]); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e.grund; } return assert.fail('not refused'); };
const neu = (t) => new Projekte(wurzel(t)).lege('P', { live: true }).projekt;
const spuren = (p) => loopDeckSpuren(p, p.gruppen.find((g) => g.id === p.loopplayer));

test('zelle_setzen, zelle_aendern, zelle_bewegen work on every one of the eight tracks', (t) => {
  let p = neu(t);
  const [s2, s6, s7] = [1, 5, 6].map((i) => spuren(p)[i].id);
  p = lauf(p, { befehl: 'zelle_setzen', spur_id: s6, index: 3, zelle: zelle(6) });
  assert.equal(spuren(p)[5].zellen[2].name, 'cell 6');
  p = lauf(p, { befehl: 'zelle_aendern', spur_id: s6, index: 3, name: 'renamed', gain_db: -3 });
  assert.deepEqual([spuren(p)[5].zellen[2].name, spuren(p)[5].zellen[2].gain_db], ['renamed', -3]);
  p = lauf(p, { befehl: 'zelle_setzen', spur_id: s2, index: 1, zelle: zelle(2) });
  // across tracks 2 -> 7, and back to the cell of track 6 (a swap)
  p = lauf(p, { befehl: 'zelle_bewegen', von: { spur_id: s2, index: 1 }, nach: { spur_id: s7, index: 8 } });
  assert.deepEqual([spuren(p)[1].zellen[0], spuren(p)[6].zellen[7].name], [null, 'cell 2']);
  assert.equal(pruefeFehler(p), null);
});

test('loopdeck_leeren clears all eight tracks; loopdeck_aendern sets the one grid of the player and the session', (t) => {
  let p = neu(t);
  const g = p.gruppen.find((x) => x.id === p.loopplayer);
  p = lauf(p, spuren(p).map((s, i) => ({ befehl: 'zelle_setzen', spur_id: s.id, index: 1 + (i % 8), zelle: zelle(i) })));
  assert.equal(spuren(p).filter((s) => s.zellen.some((z) => z)).length, PLAYER);
  p = lauf(p, { befehl: 'loopdeck_aendern', gruppe_id: g.id, raster: '1' });
  assert.equal(p.gruppen.find((x) => x.id === g.id).loopdeck.raster, '1');
  assert.equal(p.session.raster, '1');
  p = lauf(p, { befehl: 'loopdeck_leeren', gruppe_id: g.id });
  assert.equal(spuren(p).filter((s) => s.zellen.some((z) => z)).length, 0);
});

test('loopdeck_send creates L HALL / L DLY owned by the player and a second track reuses it', (t) => {
  let p = neu(t);
  const g = p.gruppen.find((x) => x.id === p.loopplayer);
  p = lauf(p, { befehl: 'loopdeck_send', spur_id: spuren(p)[2].id, ziel: 'hall', db: -6 },
    { befehl: 'loopdeck_send', spur_id: spuren(p)[7].id, ziel: 'delay', db: -9 });
  const hall = p.returns.filter((r) => r.loopdeck?.art === 'hall'), dly = p.returns.filter((r) => r.loopdeck?.art === 'delay');
  assert.deepEqual([hall.length, dly.length, hall[0].name, dly[0].name, hall[0].gruppe], [1, 1, 'L HALL', 'L DLY', g.id]);
  p = lauf(p, { befehl: 'loopdeck_send', spur_id: spuren(p)[5].id, ziel: 'hall', db: -12 });
  assert.equal(p.returns.filter((r) => r.loopdeck?.art === 'hall').length, 1, 'the same return, no second one');
  assert.deepEqual(spuren(p)[5].sends.map((x) => [x.id, x.db]), [[hall[0].id, -12]]);
  assert.equal(pruefeFehler(p), null);
});

test('loopdeck_effekt sets and removes the effect stage of a player track', (t) => {
  let p = neu(t);
  const id = spuren(p)[4].id;
  p = lauf(p, { befehl: 'loopdeck_effekt', spur_id: id, graph: 'fx-delay-sync' });
  assert.deepEqual(spuren(p)[4].inserts.map((i) => i.art), ['bk']);
  p = lauf(p, { befehl: 'loopdeck_effekt', spur_id: id, graph: '' });
  assert.equal((spuren(p)[4].inserts ?? []).length, 0);
});

test('the loops place holds the player and no other place may: platz_fest', (t) => {
  const p = neu(t);
  const lp = LOOPS + 1;
  assert.equal(refused(p, { befehl: 'platz_setzen', platz: 1, typ: 'loops' }), 'platz_fest');
  assert.equal(refused(p, { befehl: 'platz_setzen', platz: lp, typ: 'strudel' }), 'platz_fest');
  assert.equal(refused(p, { befehl: 'platz_setzen', platz: lp, typ: 'leer' }), 'platz_fest');
  assert.equal(refused(p, { befehl: 'platz_setzen', platz: lp, typ: 'track' }), 'platz_fest');
  // the same thing on its own place is no change; other places still take their other types
  assert.deepEqual(lauf(p, { befehl: 'platz_setzen', platz: lp, typ: 'loops' }).plaetze, p.plaetze);
  const q = lauf(p, { befehl: 'platz_setzen', platz: 1, typ: 'seq' });
  assert.equal(q.plaetze[0].typ, 'seq');
});

test('scenes are the rows of the player: a scene command moves a row across all eight tracks', (t) => {
  let p = neu(t);
  p = lauf(p, spuren(p).map((s, i) => ({ befehl: 'zelle_setzen', spur_id: s.id, index: 2, zelle: zelle(i) })));
  p = lauf(p, { befehl: 'szene_neu', nach: 1 });                    // an empty row after row 1: the cells of row 2 move to row 3 on every track
  assert.deepEqual(spuren(p).map((s) => [s.zellen[1], s.zellen[2] !== null]), spuren(p).map(() => [null, true]));
  p = lauf(p, { befehl: 'szene_doppeln', zeile: 3 });
  assert.equal(spuren(p).every((s) => s.zellen[3] !== null && s.zellen[3].id !== s.zellen[2].id), true);
  const ids = spuren(p).map((s) => s.id);
  p = lauf(p, { befehl: 'szene_fangen', nach: 0, zellen: { [ids[7]]: 3, [ids[0]]: null } });
  assert.equal(spuren(p)[7].zellen[0] !== null, true);
  assert.equal(pruefeFehler(p), null);
  p = lauf(p, { befehl: 'session_aendern', raster: '1/2' });
  assert.equal(p.session.raster, '1/2');
});

// ---- loop sets ---------------------------------------------------------------------------------------------------------------------
// The loop sets area on a live project: the project is held here, the deck area's gates are doubles, the commands run the model.
async function setAufbau(t) {
  const dir = wurzel(t), projektOrdner = path.join(dir, 'proj'), store = path.join(dir, 'sets');
  fs.mkdirSync(path.join(projektOrdner, 'loops'), { recursive: true });
  const z = { projekt: neu(t) };
  let n = 0;
  const zugang = { offen: () => ({ slug: 'p', ordner: projektOrdner, projekt: z.projekt, verlauf: {} }), naechsteNummer: () => ++n };
  const bereich = { riegel() {}, async container() {}, audioBytes: () => 0, fehlerVon: (e) => e,
    async schreibe(befehle, _label, quelle) { z.projekt = fuehreListeAus(z.projekt, befehle, { quelle }).projekt; } };
  const sets = loopsetsBereich({ quelle: () => 'andreas' }, zugang, { ordner: () => store, loopdeck: bereich });
  const audio = async (nr) => {   // a real one-beat loop file of the project, its checksum is the cell's
    const f32 = path.join(dir, `a${nr}.f32`);
    fs.writeFileSync(f32, rampe(4800, 1000, 3 + nr));
    const tmp = path.join(dir, `a${nr}.wav`);
    const w = await schreibeWavAusF32Stueckweise(f32, tmp);
    fs.renameSync(tmp, path.join(projektOrdner, 'loops', `${w.sha256}.wav`));
    return w.sha256;
  };
  const setze = (spurNr, index, sha, name) => lauf(z.projekt, { befehl: 'zelle_setzen', spur_id: spuren(z.projekt)[spurNr - 1].id, index,
    zelle: { name, farbe: 3, art: 'loop', sha256: sha, beats: 4, bpm: 120, gain_db: -2, pfad_hinweis: `loops/${sha}.wav` } });
  return { z, sets, store, audio, setze, bytes: (name) => fs.readFileSync(path.join(store, name, 'set.json'), 'utf8') };
}

test('saving stores format 2: eight tracks of eight cells, the whole player; there is no half to name', async (t) => {
  const a = await setAufbau(t);
  const sha = await a.audio(1);
  a.z.projekt = a.setze(1, 1, sha, 'one');
  a.z.projekt = a.setze(6, 8, sha, 'six');
  const r = await a.sets.speichern({ name: 'whole' }, 'andreas');
  assert.deepEqual([r.code, r.j], [200, { ok: true, name: 'whole' }]);
  const s = JSON.parse(a.bytes('whole'));
  assert.deepEqual([s.format, s.raster, s.spuren.length, s.spuren.map((x) => x.zellen.length)], [2, 'takt', PLAYER, Array(PLAYER).fill(8)]);
  const namen = s.spuren.map((x) => x.zellen.map((c) => c?.name ?? null));
  assert.deepEqual([namen[0][0], namen[5][7], namen[1][0]], ['one', 'six', null]);
  assert.ok(fs.existsSync(path.join(a.store, 'whole', s.spuren.find((x) => x.zellen[0]).zellen[0].datei)));
  for (const [f, arg] of [['speichern', { haelfte: 2, name: 'half' }], ['laden', { haelfte: 1, name: 'whole' }], ['laden', { deck: 1, name: 'whole' }]]) {
    const x = await a.sets[f](arg, 'andreas');
    assert.deepEqual([x.code, x.j.grund], [400, 'argument_unbekannt'], `${f} ${JSON.stringify(arg)}`);
  }
  assert.equal(fs.existsSync(path.join(a.store, 'half')), false);
});

test('a format 2 set loads into the whole player and saves again to the same bytes', async (t) => {
  const a = await setAufbau(t);
  const [s1, s2] = [await a.audio(1), await a.audio(2)];
  a.z.projekt = a.setze(2, 3, s1, 'two');
  a.z.projekt = a.setze(8, 1, s2, 'eight');
  assert.equal((await a.sets.speichern({ name: 'a' }, 'andreas')).code, 200);
  a.z.projekt = lauf(a.z.projekt, { befehl: 'loopdeck_leeren', gruppe_id: a.z.projekt.loopplayer });
  assert.equal(spuren(a.z.projekt).every((x) => x.zellen.every((c) => c === null)), true);
  const l = await a.sets.laden({ name: 'a' }, 'andreas');
  assert.deepEqual([l.code, l.j], [200, { ok: true }]);
  assert.deepEqual([spuren(a.z.projekt)[1].zellen[2].name, spuren(a.z.projekt)[7].zellen[0].name], ['two', 'eight']);
  assert.match(spuren(a.z.projekt)[1].zellen[2].pfad_hinweis, /^loops\/\d+-LP-two\.wav$/);
  assert.equal(pruefeFehler(a.z.projekt), null);
  assert.equal((await a.sets.speichern({ name: 'b' }, 'andreas')).code, 200);
  assert.equal(a.bytes('b').replace('"name": "b"', '"name": "a"'), a.bytes('a'));
});

// a format 1 set as the deck era stored it: four tracks, one cell on each of the first and the fourth
function schreibeAltesSet(a, name, sha) {
  const dir = path.join(a.store, name);
  fs.mkdirSync(path.join(dir, 'audio'), { recursive: true });
  fs.copyFileSync(path.join(path.dirname(a.store), 'proj', 'loops', `${sha}.wav`), path.join(dir, 'audio', `${sha}.wav`));
  const c = (n) => ({ name: n, farbe: 1, art: 'loop', sha256: sha, beats: 4, bpm: 120, gain_db: 0, datei: `audio/${sha}.wav` });
  const leer = () => Array(8).fill(null);
  fs.writeFileSync(path.join(dir, 'set.json'), JSON.stringify({ format: 1, name, raster: 'takt', spuren: [
    { zellen: [c('d1'), ...leer().slice(1)] }, { zellen: leer() }, { zellen: leer() }, { zellen: [...leer().slice(0, 7), c('d4')] }] }));
}

test('a format 1 set is refused on loading and on saving over it; it stays byte for byte and the player is unchanged', async (t) => {
  const a = await setAufbau(t);
  const [s1, s2] = [await a.audio(1), await a.audio(2)];
  schreibeAltesSet(a, 'old', s1);
  a.z.projekt = a.setze(2, 5, s2, 'keep');
  const vorher = a.bytes('old'), projekt = JSON.stringify(a.z.projekt), dateien = fs.readdirSync(path.join(a.store, 'old', 'audio'));
  for (const f of ['laden', 'speichern']) {
    const x = await a.sets[f]({ name: 'old' }, 'andreas');
    assert.deepEqual([x.code, x.j.grund], [409, 'set_format'], f);
    assert.match(x.j.text, /old four track format/);
    assert.match(x.j.text, /tools\/convert-1x\/convert/);
  }
  assert.equal(a.bytes('old'), vorher);
  assert.equal(JSON.stringify(a.z.projekt), projekt);
  assert.deepEqual(fs.readdirSync(path.join(a.store, 'old', 'audio')), dateien);
  assert.deepEqual(fs.readdirSync(a.store), ['old'], 'no temp folder is left');
});

// ---- the corpus ---------------------------------------------------------------------------------------------------------------------
const KORPUS = process.env.CYPHERDJ_CORPUS || '';   // the corpus lives outside the repo; unset means skip
test('the corpus: every project passes the check, the live one takes zelle_setzen on track 6', { skip: !(KORPUS && fs.existsSync(KORPUS)) && 'no corpus (set CYPHERDJ_CORPUS)' }, () => {
  let live = 0;
  for (const { name, doc } of loadProjects(KORPUS)) {
    const r = pruefeProjekt(structuredClone(doc));
    assert.ok('projekt' in r, `${name}: ${r.fehler}`);
    assert.equal(pruefeFehler(r.projekt), null, name);
    if (doc.live !== true) continue;
    live++;
    const p = r.projekt;
    assert.equal(spuren(p).length, PLAYER, name);
    const q = lauf(p, { befehl: 'zelle_setzen', spur_id: spuren(p)[5].id, index: 2, zelle: zelle(6) });
    assert.equal(spuren(q)[5].zellen[1].name, 'cell 6', name);
    assert.equal(pruefeFehler(q), null, name);
  }
  assert.equal(live, 1, 'the corpus holds one live project');
});
