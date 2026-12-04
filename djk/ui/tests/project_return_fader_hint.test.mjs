// Return fader lane, T4: a write to the fader of a return that has a fader lane is kept (it is the rest value) but answered with the hint `lane_treibt`, like
// a chain parameter with a lane; a track fader lane gives the hint too (wave 22 A4: the write changes nothing audible while a lane holds the fader). The page shows the hint through meldeNachSchreiben.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreAus, fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { meldeNachSchreiben } from '../public/production/production.js';

const ok = (p, b) => fuehreAus(p, b);
// track s1 (with its own fader lane a1 after `spurLane`), return r1 at -6 dB; the return fader lane is a1, or a2 when the track has a lane too
function basis({ returnLane = true, spurLane = false } = {}) {
  let p = ok(neuesProjekt('T'), { befehl: 'spur_neu', art: 'audio', name: 'A' }).projekt;
  p = ok(p, { befehl: 'return_neu', name: 'Hall' }).projekt;
  p = ok(p, { befehl: 'return_aendern', return_id: 'r1', fader_db: -6 }).projekt;
  if (spurLane) p = ok(p, { befehl: 'auto_neu', spur_id: 's1', ziel: 'fader' }).projekt;
  if (returnLane) p = ok(p, { befehl: 'auto_neu', strang_id: 'r1', ziel: 'fader' }).projekt;
  return p;
}
const faderBefehl = (db) => ({ befehl: 'return_aendern', return_id: 'r1', fader_db: db });

test('hinweis_return_fader_lane: the write is kept and answered with lane_treibt for the lane of the return', () => {
  const p = basis();
  const r = ok(p, faderBefehl(-3));
  assert.equal(r.projekt.returns[0].fader_db, -3, 'the value is stored as the rest value');
  assert.equal(r.hinweise?.length, 1);
  assert.deepEqual({ ...r.hinweise[0], text: undefined }, { index: 0, hinweis: 'lane_treibt', lane_id: 'a1', ziel: 'fader', strang_id: 'r1', text: undefined });
  assert.match(r.hinweise[0].text, /driven by lane a1 \(fader\)/);
  assert.equal(typeof r.hinweise[0].text, 'string');
});

test('kein_hinweis: same value, other fields, no lane, track fader, and the command that creates the lane', () => {
  const p = basis();
  assert.equal(ok(p, faderBefehl(-6)).hinweise, undefined, 'same value: nothing changed');
  assert.equal(ok(p, { befehl: 'return_aendern', return_id: 'r1', pan: 0.5 }).hinweise, undefined, 'another field');
  assert.equal(ok(basis({ returnLane: false }), faderBefehl(-3)).hinweise, undefined, 'a return without the lane');
  const mit = basis({ returnLane: true, spurLane: true });
  assert.equal(mit.returns[0].automation[0].id, 'a2');
  assert.deepEqual(ok(mit, { befehl: 'spur_aendern', spur_id: 's1', fader_db: -3 }).hinweise.map((h) => [h.lane_id, h.strang_id]), [['a1', 's1']], 'only the lane of the track, not the one of the return');
  assert.equal(ok(basis({ returnLane: false, spurLane: true }), { befehl: 'spur_aendern', spur_id: 's1', pan: 0.2 }).hinweise, undefined, 'another field of the track');
  assert.equal(ok(basis({ returnLane: false, spurLane: true }), { befehl: 'spur_aendern', spur_id: 's1', fader_db: 0 }).hinweise, undefined, 'same value (0 dB is the start value)');
  assert.equal(ok(basis({ returnLane: false }), { befehl: 'auto_neu', strang_id: 'r1', ziel: 'fader' }).hinweise, undefined, 'creating the lane');
});

test('hinweis_liste: two writes in one list give a hint each, with the index of the command', () => {
  const r = fuehreListeAus(basis(), [faderBefehl(-3), faderBefehl(-4)], { quelle: 'andreas' });
  assert.deepEqual(r.hinweise.map((h) => [h.index, h.lane_id, h.strang_id]), [[0, 'a1', 'r1'], [1, 'a1', 'r1']]);
  assert.equal(r.projekt.returns[0].fader_db, -4);
});

test('hinweis_im_toast: the page says it (meldeNachSchreiben) and it is no error', () => {
  const r = ok(basis(), faderBefehl(-3));
  const gemeldet = [];
  meldeNachSchreiben({ hinweise: r.hinweise }, (text, fehler) => gemeldet.push([text, fehler]));
  assert.equal(gemeldet.length, 1);
  assert.ok(gemeldet[0][0].startsWith('Parameter is driven by the Volume lane:'), gemeldet[0][0]);
  assert.doesNotMatch(gemeldet[0][0], /\ba1\b/, 'the toast names the lane by its readable name, not its id');
  assert.equal(gemeldet[0][1], false);
});

test('hinweis_gruppe_fader_lane: the write to the fader of a group with a fader lane is kept and answered with lane_treibt; without a lane there is none', () => {
  let p = ok(neuesProjekt('T'), { befehl: 'spur_neu', art: 'audio', name: 'A' }).projekt;
  p = ok(p, { befehl: 'gruppenspur_neu', name: 'G' }).projekt;
  const gid = p.gruppen[0].id;
  const schreibe = (q, db) => ok(q, { befehl: 'gruppenspur_aendern', gruppe_id: gid, fader_db: db });
  assert.equal(schreibe(p, -3).hinweise, undefined, 'a group without the lane');
  const mit = ok(p, { befehl: 'auto_neu', strang_id: gid, ziel: 'fader' }).projekt;
  const r = schreibe(mit, -3);
  assert.equal(r.projekt.gruppen[0].fader_db, -3, 'the value is stored as the rest value');
  assert.equal(r.hinweise?.length, 1);
  assert.deepEqual({ ...r.hinweise[0], text: undefined }, { index: 0, hinweis: 'lane_treibt', lane_id: 'a1', ziel: 'fader', strang_id: gid, text: undefined });
  assert.equal(schreibe(mit, 0).projekt.gruppen[0].fader_db, 0);
  assert.equal(ok(mit, { befehl: 'gruppenspur_aendern', gruppe_id: gid, pan: 0.5 }).hinweise, undefined, 'another field');
});

test('A4: spur_aendern fader_db on a track with a fader lane answers lane_treibt with the lane id and says what holds the fader', () => {
  const t = basis({ returnLane: false, spurLane: true });
  const r = ok(t, { befehl: 'spur_aendern', spur_id: 's1', fader_db: -9 });
  assert.equal(r.projekt.spuren[0].fader_db, -9, 'the value is still stored');
  assert.deepEqual({ ...r.hinweise[0], text: undefined }, { index: 0, hinweis: 'lane_treibt', lane_id: 'a1', ziel: 'fader', strang_id: 's1', text: undefined });
  assert.match(r.hinweise[0].text, /lane a1/);
  assert.match(r.hinweise[0].text, /track fader/);
  // negative control: a track without a fader lane (a pan lane only) says nothing
  let q = ok(neuesProjekt('T'), { befehl: 'spur_neu', art: 'audio', name: 'A' }).projekt;
  q = ok(q, { befehl: 'auto_neu', spur_id: 's1', ziel: 'pan' }).projekt;
  assert.equal(ok(q, { befehl: 'spur_aendern', spur_id: 's1', fader_db: -9 }).hinweise, undefined);
});
