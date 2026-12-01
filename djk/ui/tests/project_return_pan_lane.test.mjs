// Return pan lane (8E-6, card t_8ec3d888 point 6): auto_neu takes a `pan` lane on a return (one undo step, start value = the pan of the return), the model loads it, a
// pan write on a lane-driven return gives the lane_treibt hint. Mute and solo on a return and pan on a group stay refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreAus, BefehlFehler } from '../project/commands.ts';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { wende } from '../project/patch.ts';
import { ohneAbgeleitetes } from './support/project.mjs';

const ok = (p, b) => fuehreAus(p, b);
const lehntAb = (p, b, grund) => assert.throws(() => fuehreAus(p, b), (e) => e instanceof BefehlFehler && e.grund === grund, `expected ${grund} for ${JSON.stringify(b).slice(0, 100)}`);
const mitReturn = () => {
  let p = ok(neuesProjekt('T'), { befehl: 'spur_neu', art: 'audio', name: 'A' }).projekt;
  p = ok(p, { befehl: 'return_neu', name: 'Hall' }).projekt;
  return ok(p, { befehl: 'return_aendern', return_id: p.returns[0].id, pan: -0.5 }).projekt;
};

test('auto_neu pan on a return: accepted, starts at the pan of the return, one undo step', () => {
  const p = mitReturn();
  const rid = p.returns[0].id;
  const r = ok(p, { befehl: 'auto_neu', strang_id: rid, ziel: 'pan' });
  assert.deepEqual(r.projekt.returns[0].automation, [{ id: 'a1', ziel: 'pan', punkte: [{ beat: 0, wert: -0.5 }, { beat: 32, wert: -0.5 }] }]);
  assert.equal(r.betrifft_wiedergabe, true);
  assert.equal(pruefeProjekt(JSON.parse(JSON.stringify(r.projekt))).fehler, undefined);
  assert.equal(ohneAbgeleitetes(wende(r.projekt, r.zurueck)), ohneAbgeleitetes(p), 'undo removes the lane');
  lehntAb(r.projekt, { befehl: 'auto_neu', strang_id: rid, ziel: 'pan' }, 'lane_doppelt');
  // fader and pan lane side by side
  const beide = ok(r.projekt, { befehl: 'auto_neu', strang_id: rid, ziel: 'fader' });
  assert.deepEqual(beide.projekt.returns[0].automation.map((l) => l.ziel), ['pan', 'fader']);
  // the pan range is -1..1
  lehntAb(r.projekt, { befehl: 'auto_punkte', lane_id: 'a1', setze: [{ beat: 4, wert: 1.5 }] }, 'argument_ungueltig');
});

test('mute and solo on a return and pan on a group are still refused', () => {
  const p = mitReturn();
  const rid = p.returns[0].id;
  for (const ziel of ['mute', 'solo']) lehntAb(p, { befehl: 'auto_neu', strang_id: rid, ziel }, 'ziel_unbekannt');
  const g = ok(p, { befehl: 'gruppenspur_neu', name: 'G' }).projekt;
  lehntAb(g, { befehl: 'auto_neu', strang_id: g.gruppen[0].id, ziel: 'pan' }, 'ziel_unbekannt');
});

test('the model loads a return pan lane and refuses a group pan lane', () => {
  const p = mitReturn();
  const roh = JSON.parse(JSON.stringify(p));
  roh.returns[0].automation = [{ id: 'a1', ziel: 'pan', punkte: [{ beat: 0, wert: -1 }, { beat: 8, wert: 1 }] }];
  roh.naechste_id.lane = 2;
  assert.equal(pruefeProjekt(roh).fehler, undefined);
  const g = JSON.parse(JSON.stringify(ok(p, { befehl: 'gruppenspur_neu', name: 'G' }).projekt));
  g.gruppen[0].automation = [{ id: 'a1', ziel: 'pan', punkte: [{ beat: 0, wert: 0 }, { beat: 8, wert: 1 }] }];
  g.naechste_id.lane = 2;
  assert.ok(pruefeProjekt(g).fehler, 'a group takes no pan lane');
});

test('a pan write on a return with a pan lane gives the lane_treibt hint', () => {
  const p = ok(mitReturn(), { befehl: 'auto_neu', strang_id: 'r1', ziel: 'pan' }).projekt;
  const r = ok(p, { befehl: 'return_aendern', return_id: 'r1', pan: 0.25 });
  assert.equal(r.hinweise?.length, 1, JSON.stringify(r.hinweise));
  assert.deepEqual([r.hinweise[0].hinweis, r.hinweise[0].ziel, r.hinweise[0].strang_id], ['lane_treibt', 'pan', 'r1']);
});
