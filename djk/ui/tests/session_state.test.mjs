// Session view M5, loop player L-P3: sessionStand, the pure stand of the session view (the places, with the columns of the loop player in place L).
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, loopDeckSpuren, sessionSzenen } from '../project/model.ts';
import { legeSpielerProjekt } from '../project/commands_loopdeck.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { sessionStand } from '../areas/live/session_state.ts';
import { pultPlaceIds } from '../../contract/pult.ts';

const SHA = 'a'.repeat(64);
const Z = (extra = {}) => ({ name: 'Loop', farbe: 3, art: 'loop', sha256: SHA, beats: 4, bpm: 120, gain_db: 0, ...extra });
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const L = pultPlaceIds.indexOf('L');
// a new live project with the player, made the way the store makes one
function live() {
  const p = neuesProjekt('x'); p.live = true;
  let n = 0;
  legeSpielerProjekt(p, { quelle: 'andreas', neueSpurVon: 'andreas', jetzt: () => ++n });
  return p;
}
const leerLauf = () => ({ zelle: null, verwaist: false, ab_beat: 0, versatz_beats: 0, wartend: null, zuletzt: null });
const UHR = { beat: 12.5, bpm: 126 };
const frames = (sha) => (sha === SHA ? 96000 : null);
const stand = (p, l = leerLauf) => sessionStand(p, l, frames, UHR);
const spieler = (p) => loopDeckSpuren(p, p.gruppen.find((g) => g.id === p.loopplayer));
const spalten = (p, l) => stand(p, l).container[L].spalten;

function voll() {
  const p = live();
  const sp = spieler(p);
  return lauf(p, { befehl: 'zelle_setzen', spur_id: sp[0].id, index: 2, zelle: Z({ name: 'a' }) }, { befehl: 'zelle_setzen', spur_id: sp[5].id, index: 8, zelle: Z({ name: 'b', sha256: 'b'.repeat(64) }) },
    { befehl: 'zelle_halten', spur_id: sp[1].id, index: 3, an: true });
}

test('containers come in place order with a letter; container L has the eight columns L1 to L8, no other has columns', () => {
  const p = voll();
  const s = stand(p);
  assert.deepEqual(s.container.map((c) => c.buchstabe), [...pultPlaceIds]);
  assert.deepEqual(s.container.filter((c) => c.spalten.length).map((c) => [c.buchstabe, c.typ]), [['L', 'loops']]);
  const c = s.container[L];
  assert.deepEqual(c.spalten.map((x) => [x.kurz, x.track, x.deck, x.spur]), [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [`L${n}`, n, undefined, undefined]));
  assert.deepEqual(c.spalten.map((x) => x.spur_id), spieler(p).map((x) => x.id));
  assert.equal(c.name, p.gruppen.find((g) => g.id === p.loopplayer).name);
  const sp = c.spalten[0];
  assert.deepEqual([sp.art, sp.fader_db, sp.mute, sp.filter, sp.lauf], ['audio', 0, false, 0, leerLauf()]);
  assert.equal(sp.zellen.length, 8);
  assert.equal(sp.zellen[1].name, 'a');
  assert.equal(sp.zellen[1].frames, 96000);
  assert.deepEqual([s.beat, s.bpm, s.raster], [12.5, 126, 'takt']);
  assert.ok('effekt' in sp && 'send' in sp && 'eq' in sp && 'kill' in sp);
  assert.deepEqual(sp.fx, { 1: false, 2: false, 3: false });
  assert.equal('geparkt' in s, false, 'there is no parked loop group');
});

test('the mirror state of a column comes from the lauf function', () => {
  const p = voll();
  const id = spieler(p)[0].id;
  const l = { ...leerLauf(), zelle: 2, ab_beat: 8 };
  const s = spalten(p, (sid) => (sid === id ? l : leerLauf()));
  assert.deepEqual(s[0].lauf, l);
  assert.deepEqual(s[1].lauf, leerLauf());
});

test('halten slots pass through as { halten: true } and empty slots are null', () => {
  const s = spalten(voll());
  assert.deepEqual(s[1].zellen[2], { halten: true });
  assert.equal(s[1].zellen[0], null);
  assert.equal(s[5].zellen[7].name, 'b');
});

test('other places have no columns and carry their name', () => {
  const p = lauf(live(), { befehl: 'platz_setzen', platz: 2, typ: 'seq' });
  const s = stand(p);
  assert.deepEqual([s.container[1].typ, s.container[1].spalten], ['seq', []]);
  assert.equal(s.container[1].name, p.gruppen.find((g) => g.seq).name);
  assert.equal(s.container[0].name, '');
});

test('szenen are the 8 scenes of sessionSzenen and raster is the session grid; a production project gives null', () => {
  let p = voll();
  assert.deepEqual(stand(p).szenen, sessionSzenen(p));
  p = lauf(p, { befehl: 'szene_aendern', zeile: 2, name: 'Drop', bpm: 130 }, { befehl: 'session_aendern', raster: '1' });
  const s = stand(p);
  assert.equal(s.szenen.length, 8);
  assert.equal(s.szenen[1].name, 'Drop');
  assert.equal(s.raster, '1');
  assert.equal(sessionStand(neuesProjekt('prod'), leerLauf, frames, UHR), null);
  assert.equal(sessionStand(undefined, leerLauf, frames, UHR), null);
  assert.equal(sessionStand(p, leerLauf, frames, null).beat, null);
});

test('a column carries nr (the project track number), solo and arm from the project track', () => {
  let p = voll();
  const sp = spieler(p);
  p = lauf(p, { befehl: 'spur_aendern', spur_id: sp[1].id, solo: true });
  const alle = spalten(p);
  assert.deepEqual(alle.map((c) => c.nr), spieler(p).map((x) => x.nr));
  assert.ok(alle.every((c) => Number.isInteger(c.nr) && c.nr >= 1));
  assert.deepEqual(alle.map((c) => c.solo), sp.map((_, i) => i === 1));
  assert.deepEqual(alle.map((c) => c.arm), sp.map(() => false));
  p.spuren.find((x) => x.id === sp[2].id).aufnahme = { scharf: true, eingang: { art: 'intern', quelle: 'master' } };
  assert.deepEqual(spalten(p).map((c) => c.arm), sp.map((_, i) => i === 2));
});

test('rueckgaenge: per column, which returns (HALL, DELAY) the player has, the rule of the translator for send targets', () => {
  const p = voll();   // the stand only reads owner and r.loopdeck of a return
  const ret = (art) => ({ id: `r${art}`, nr: 1, name: art, gruppe: p.loopplayer, loopdeck: { art } });
  p.returns = [ret('hall')];
  assert.deepEqual(spalten(p).map((c) => c.rueckgaenge), Array(8).fill({ hall: true, delay: false }));
  p.returns = [ret('delay')];
  assert.deepEqual(spalten(p).map((c) => c.rueckgaenge), Array(8).fill({ hall: false, delay: true }));
  delete p.returns;
  assert.deepEqual(spalten(p)[0].rueckgaenge, { hall: false, delay: false }, 'a project without returns');
});
