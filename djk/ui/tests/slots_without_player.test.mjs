// Spec D1: a place without a player (the module places) plays no track and no stems module. The command, the module placement and the reader hold that;
// SEQ decks, the strudel module and machines sit on those places as before. A place whose module goes away is empty there, never a track place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pruefeProjekt, platzVonGruppe } from '../project/model.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { waehleModulSlot } from '../areas/live/platzwahl.ts';
import { GRUND_TEXT } from '../http/reasons.ts';
import { pultPlaceNumbers, pultContainerPlayer, pultInternalInputs, pultPlaceIds, pultPlaceKinds } from '../../contract/pult.ts';
import { livePlayer } from './support/project.mjs';

const OHNE = pultPlaceNumbers.filter((n) => pultContainerPlayer[n - 1] === null && pultPlaceKinds[n - 1] !== 'loops');
const kopie = (x) => JSON.parse(JSON.stringify(x));
const live = () => livePlayer([]);
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const grund = (p, ...b) => { try { fuehreListeAus(p, b); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e.grund; } return null; };
const herkunft = () => ({ quelle_sha256: 'c'.repeat(64), titel: 'Song', fassung: '1', basis_bpm: 120, von_beat: 4, laenge_beats: 16, bpm: 120, datum: '2026-11-12' });
const mitModul = () => {
  const q = lauf(live(), { befehl: 'gruppenspur_neu', name: 'M' });
  const id = q.gruppen.at(-1).id;
  return { p: lauf(q, { befehl: 'modul_setzen', gruppe_id: id, modul: herkunft() }), id };
};

test('this console has places without a player', () => assert.ok(OHNE.length > 0));

test('platz_setzen: track and stems on a place without a player are refused platz_kein_player and nothing changes', () => {
  const { p, id } = mitModul();
  for (const platz of OHNE) {
    assert.equal(grund(p, { befehl: 'platz_setzen', platz, typ: 'track' }), 'platz_kein_player', `track on ${platz}`);
    assert.equal(grund(p, { befehl: 'platz_setzen', platz, typ: 'stems', gruppe_id: id }), 'platz_kein_player', `stems on ${platz}`);
  }
  const platz = OHNE[0];
  for (const befehl of [{ typ: 'seq' }, { typ: 'strudel' }, { typ: 'leer' }]) assert.equal(grund(p, { befehl: 'platz_setzen', platz, ...befehl }), null, befehl.typ);
  assert.equal(grund(p, { befehl: 'maschine_neu', platz, typ: 'rb338' }), null);
  assert.equal(grund(p, { befehl: 'platz_setzen', platz: 4, typ: 'stems', gruppe_id: id }), null, 'a pad place takes stems');
  assert.equal(grund(p, { befehl: 'platz_setzen', platz: 1, typ: 'track' }), null);
});

test('the refusal has a text', () => assert.match(GRUND_TEXT.platz_kein_player, /player/));

test('a deck group that is removed leaves its place empty where there is no player, a track place where there is one', () => {
  for (const [platz, typ] of [[OHNE[0], 'leer'], [4, 'track']]) {
    const p = lauf(live(), { befehl: 'platz_setzen', platz, typ: 'seq' });
    const id = p.plaetze[platz - 1].gruppe;
    assert.deepEqual(lauf(p, { befehl: 'gruppenspur_loeschen', gruppe_id: id }).plaetze[platz - 1], { typ }, `place ${platz}`);
  }
});

test('a machine or a module that leaves a place without a player leaves it empty', () => {
  const platz = OHNE[0];
  const m = lauf(live(), { befehl: 'maschine_neu', platz, typ: 'rb338' });
  assert.deepEqual(lauf(m, { befehl: 'maschine_leeren', platz }).plaetze[platz - 1], { typ: 'leer' });
  assert.deepEqual(lauf(m, { befehl: 'platz_setzen', platz, typ: 'leer' }).plaetze[platz - 1], { typ: 'leer' });
});

test('a module wish for a place without a player is platz_kein_player; the search offers places with a player only', () => {
  const p = live();
  for (const platz of OHNE) {
    assert.throws(() => waehleModulSlot(p, pultPlaceIds[platz - 1], undefined), (e) => e.code === 409 && e.fehler === 'platz_kein_player');
  }
  let voll = p;
  for (const platz of pultPlaceNumbers.filter((n) => pultContainerPlayer[n - 1] !== null)) voll = lauf(voll, { befehl: 'platz_setzen', platz, typ: 'seq' });
  assert.throws(() => waehleModulSlot(voll, undefined, undefined), (e) => e.fehler === 'slot_belegt', 'the empty places E to H are not offered');
});

test('a stored /4 project with track or stems on a place without a player opens; the place reads as empty, the module group stays', () => {
  const { p, id } = mitModul();
  const roh = kopie(p);
  roh.plaetze[OHNE[0] - 1] = { typ: 'track' };
  roh.plaetze[OHNE[1] - 1] = { typ: 'stems', gruppe: id };
  roh.plaetze[0] = { typ: 'track' };
  const u = pruefeProjekt(roh);
  assert.ok(u.projekt, JSON.stringify(u));
  assert.deepEqual([u.projekt.plaetze[OHNE[0] - 1], u.projekt.plaetze[OHNE[1] - 1], u.projekt.plaetze[0]], [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'track' }]);
  assert.ok(u.projekt.gruppen.some((g) => g.id === id && g.modul), 'the module is parked, not removed');
  assert.equal(platzVonGruppe(u.projekt, id), null);
});

test('eingang_fehlt names the internal inputs of the table', () => {
  const p = lauf(live(), { befehl: 'spur_neu', art: 'audio', name: 'in' });
  try { fuehreListeAus(p, [{ befehl: 'spur_aendern', spur_id: p.spuren.at(-1).id, eingang: { art: 'intern', name: 'nix' } }]); assert.fail('not refused'); }
  catch (e) { assert.ok(e.message.includes(`name: ${pultInternalInputs.join('|')}}`), e.message); }
});
