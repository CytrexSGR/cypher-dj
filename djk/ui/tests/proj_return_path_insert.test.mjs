// Dock stage 3 task 4: a controller grip on an insert row ins/<art>/<slot>/<field> (halter mensch) is written into the project as insert_param_setzen,
// coalesced like the mixer rows (one undo entry per gesture). Not for halter andreas, a laned or rack-mapped field, a switch or the value already there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sitzung, warteBis } from './support/proj_context.mjs';
import { reglerZuBefehl, istMixerRegler } from '../areas/proj/mapping.ts';

const schlaf = (ms) => new Promise((ok) => setTimeout(ok, ms));
const hand = (s, pfad, wert, halter = 'mensch') => s.ereignis('/e/regler', { pfad, wert, halter, sample: 0n, beat: 0 });
const stufe = (s) => s.aktuell().j.projekt.spuren[0].inserts[0];

async function aufbau(t, extra = []) {
  const { s, k } = sitzung(t);
  await s.neu('R', 'andreas');
  await s.aendern({ rev: 0, label: 'Aufbau', befehle: [{ befehl: 'spur_neu', art: 'audio' }] }, 'andreas');
  const id = s.aktuell().j.projekt.spuren[0].id;
  await s.aendern({ rev: s.aktuell().j.projekt.rev, label: 'Comp', befehle: [{ befehl: 'insert_setzen', strang_id: id, pos: 0, art: 'komp' }, ...extra.map((f) => f(id))] }, 'andreas');
  k.leere();
  return { s, k, id };
}
const eintraege = (s) => s.verlaufListe().j.filter((e) => e.label.startsWith('Controller'));

test('insert row: a human grip lands in the project after the rest time, one undo entry, nothing goes to the core', async (t) => {
  const { s, k } = await aufbau(t);
  const slot = stufe(s).slot;
  hand(s, `ins/komp/${slot}/schwelle`, -24);
  assert.ok(await warteBis(() => stufe(s).werte.schwelle === -24, 30000), `schwelle ${stufe(s).werte.schwelle}`);
  await schlaf(300);
  assert.deepEqual(eintraege(s).map((e) => [e.label, e.quelle]), [['Controller: Audio 1 Threshold', 'andreas']]);
  assert.equal(k.gesendet.length, 0, 'the write-back sends nothing to the core');
  const u = await s.umkehr('undo', { rev: s.aktuell().j.projekt.rev }, 'andreas');
  assert.notEqual(u.j.projekt.spuren[0].inserts[0].werte.schwelle, -24, 'undo takes the gesture back');
});

test('insert row: halter andreas and a value already stored change nothing; a value beyond the range is clamped', async (t) => {
  const { s } = await aufbau(t);
  const slot = stufe(s).slot;
  const rev = s.aktuell().j.projekt.rev;
  hand(s, `ins/komp/${slot}/ratio`, 8, 'andreas');
  hand(s, `ins/komp/${slot}/mix`, stufe(s).werte.mix ?? 1);
  await schlaf(900);
  assert.equal(s.aktuell().j.projekt.rev, rev, 'no change');
  hand(s, `ins/komp/${slot}/schwelle`, -99);
  assert.ok(await warteBis(() => stufe(s).werte.schwelle === -60, 30000), 'clamped to the range');
});

test('insert row: a lane on the field and a rack macro on it block the write; a switch is no mixer row', async (t) => {
  const { s, id } = await aufbau(t);
  const slot = stufe(s).slot, ins = stufe(s).id;
  const p = s.aktuell().j.projekt;
  await s.aendern({ rev: p.rev, label: 'Lane', befehle: [{ befehl: 'auto_neu', spur_id: id, ziel: `insert.${ins}.schwelle`, punkte: [{ beat: 0, wert: -20 }, { beat: 4, wert: -10 }] }] }, 'andreas');
  await s.aendern({ rev: s.aktuell().j.projekt.rev, label: 'Rack', befehle: [{ befehl: 'rack_setzen', strang_id: id, makros: [{ ziel: [{ insert: ins, param: 'ratio', von: 2, bis: 8 }] }] }] }, 'andreas');
  const proj = s.aktuell().j.projekt;
  assert.equal(reglerZuBefehl(proj, `ins/komp/${slot}/schwelle`, -33), null, 'lane');
  assert.equal(reglerZuBefehl(proj, `ins/komp/${slot}/ratio`, 3), null, 'rack macro');
  assert.notEqual(reglerZuBefehl(proj, `ins/komp/${slot}/knie`, 3), null, 'a free field');
  assert.equal(reglerZuBefehl(proj, 'ins/komp/9/knie', 3), null, 'no stage on that slot');
  assert.equal(istMixerRegler(`ins/komp/${slot}/knie`), true);
  for (const f of ['an', 'sc', 'glue', 'auto']) assert.equal(istMixerRegler(`ins/komp/${slot}/${f}`), false, f);
  assert.equal(istMixerRegler('ins/host/1/an'), false);
});
