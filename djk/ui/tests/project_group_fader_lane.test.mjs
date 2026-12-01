// Group fader lane (W2-K1): the model and the commands take a `fader` lane on a group, refuse pan, mute and solo on it and still refuse the master's fader.
// One undo step per command; the lane starts at the fader of the group.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreAus, BefehlFehler } from '../project/commands.ts';
import { neuesProjekt, pruefeProjekt, kanonisch } from '../project/model.ts';
import { wende } from '../project/patch.ts';
import { ohneAbgeleitetes } from './support/project.mjs';

const ok = (p, b) => fuehreAus(p, b);
const lehntAb = (p, b, grund, text) => assert.throws(() => fuehreAus(p, b), (e) => e instanceof BefehlFehler && e.grund === grund && (!text || text.test(e.detail)),
  `expected ${grund} for ${JSON.stringify(b).slice(0, 100)}`);
const gueltig = (p) => pruefeProjekt(JSON.parse(JSON.stringify(p))).fehler;
const mitGruppe = () => {
  let p = ok(neuesProjekt('T'), { befehl: 'spur_neu', art: 'audio', name: 'A' }).projekt;
  p = ok(p, { befehl: 'gruppenspur_neu', name: 'G' }).projekt;
  return ok(p, { befehl: 'gruppenspur_aendern', gruppe_id: p.gruppen[0].id, fader_db: -6 }).projekt;
};

test('gruppe_fader_lane_anlegen: auto_neu on a group makes a fader lane that starts at the group fader; the model accepts it', () => {
  const p = mitGruppe(), gid = p.gruppen[0].id;
  const r = ok(p, { befehl: 'auto_neu', strang_id: gid, ziel: 'fader' });
  assert.deepEqual(r.projekt.gruppen[0].automation, [{ id: 'a1', ziel: 'fader', punkte: [{ beat: 0, wert: -6 }, { beat: 32, wert: -6 }] }]);
  assert.equal(r.betrifft_wiedergabe, true);
  assert.equal(gueltig(r.projekt), undefined, 'the model loads a group fader lane');
  assert.equal(p.gruppen[0].automation, undefined, 'the input is untouched');
  assert.equal(kanonisch(JSON.parse(kanonisch(r.projekt))), kanonisch(r.projekt), 'canonical form is stable');
  lehntAb(r.projekt, { befehl: 'auto_neu', strang_id: gid, ziel: 'fader' }, 'lane_doppelt');
  const q = ok(r.projekt, { befehl: 'auto_punkte', lane_id: 'a1', setze: [{ beat: 0, wert: -200 }, { beat: 16, wert: 0 }], loesche_von: 0, loesche_bis: 1e6 });
  assert.deepEqual(q.projekt.gruppen[0].automation[0].punkte, [{ beat: 0, wert: -200 }, { beat: 16, wert: 0 }]);
  assert.equal(gueltig(q.projekt), undefined);
  const m = ok(p, { befehl: 'auto_neu', strang_id: gid, ziel: 'fader', punkte: [{ beat: 0, wert: -200 }, { beat: 16, wert: 0, form: 's' }] });
  assert.equal(m.projekt.gruppen[0].automation[0].punkte.length, 2);
});

test('gruppe_fader_lane_ein_undo_schritt: one command is one patch; undo removes the lane, redo restores it', () => {
  const p = mitGruppe(), gid = p.gruppen[0].id;
  const r = ok(p, { befehl: 'auto_neu', strang_id: gid, ziel: 'fader' });
  const zurueck = wende(r.projekt, r.zurueck);
  assert.equal(ohneAbgeleitetes(zurueck), ohneAbgeleitetes(p), 'undo removes the lane');
  assert.equal(zurueck.gruppen[0].automation, undefined);
  assert.deepEqual(wende(zurueck, r.vor).gruppen[0].automation, r.projekt.gruppen[0].automation, 'redo restores it');
});

test('gruppe_pan_mute_solo_abgelehnt: a group takes the fader lane only', () => {
  const p = mitGruppe(), gid = p.gruppen[0].id;
  for (const ziel of ['pan', 'mute', 'solo', 'geraet.cutoff']) lehntAb(p, { befehl: 'auto_neu', strang_id: gid, ziel }, 'ziel_unbekannt');
  const roh = JSON.parse(JSON.stringify(p));
  roh.gruppen[0].automation = [{ id: 'a1', ziel: 'pan', punkte: [{ beat: 0, wert: 0 }, { beat: 8, wert: 0.5 }] }];
  roh.naechste_id.lane = 2;
  assert.ok(pruefeProjekt(roh).fehler, 'the model refuses a pan lane on a group');
});

test('master_fader_lane_noch_abgelehnt: the master takes no volume curve', () => {
  const p = mitGruppe();
  lehntAb(p, { befehl: 'auto_neu', strang_id: 'master', ziel: 'fader' }, 'ziel_unbekannt', /the master takes no volume curve/);
  const roh = JSON.parse(JSON.stringify(p));
  roh.master = { ...(roh.master ?? { fader_db: 0 }), automation: [{ id: 'a1', ziel: 'fader', punkte: [{ beat: 0, wert: 0 }, { beat: 8, wert: -6 }] }] };
  roh.naechste_id.lane = 2;
  assert.match(JSON.stringify(pruefeProjekt(roh).fehler), /the master takes no volume curve/);
});
