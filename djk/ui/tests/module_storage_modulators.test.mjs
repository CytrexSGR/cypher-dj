// A saved module keeps the modulators that move its own groups and tracks, and placing it puts them back (module store, project/module_storage.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeFehler, MAX_MODULATOREN } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { speichereModul, liesModul, setzeModulEin } from '../project/module_storage.ts';
import { setzeModulNachSeq } from '../project/module_after_seq.ts';
import { berichtText } from '../public/module_after_seq.js';
import { kopie, tmpOrdner, livePlayer } from './support/project.mjs';

const GERAET = { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} };
const lauf = (p, ...b) => fuehreListeAus(kopie(p), b).projekt;
// Kick (outside the module) and two module tracks Bass, Pad in group G; an LFO on the bass fader and one device knob, a follower (source Kick) on the pad,
// an LFO on the outside Kick only
function projekt() {
  let p = lauf(neuesProjekt('m'), { befehl: 'spur_neu', art: 'instrument', name: 'Kick', geraet: GERAET },
    { befehl: 'spur_neu', art: 'instrument', name: 'Bass', geraet: GERAET }, { befehl: 'spur_neu', art: 'instrument', name: 'Pad', geraet: GERAET },
    { befehl: 'gruppenspur_neu', name: 'G', mitglieder: ['s2', 's3'] });
  return lauf(p, { befehl: 'mod_neu', art: 'lfo', ziele: [{ strang_id: 's2', ziel: 'fader', tiefe: -6 }, { strang_id: 's2', ziel: 'geraet.k3', tiefe: 0.4 }] },
    { befehl: 'mod_neu', art: 'folger', quelle: 's1', ziele: [{ strang_id: 's3', ziel: 'fader', tiefe: -12 }] },
    { befehl: 'mod_neu', art: 'folger', quelle: 's2', ziele: [{ strang_id: 's3', ziel: 'pan', tiefe: 0.5 }, { strang_id: 's1', ziel: 'pan', tiefe: 0.5 }] },
    { befehl: 'mod_neu', art: 'lfo', ziele: [{ strang_id: 's1', ziel: 'fader', tiefe: -3 }] });
}
const gespeichert = (t, p) => {
  const basis = tmpOrdner(t);
  const { id } = speichereModul(p, p.gruppen[0].id, { basis });
  return { basis, j: liesModul(id, basis) };
};
const einsetzen = (t, p, j) => setzeModulEin(p, j, { modulOrdner: tmpOrdner(t), audioZiel: tmpOrdner(t), quelle: 'andreas' });

test('a module keeps the modulators of its tracks: placed again they move the new tracks, a follower from outside comes back switched off', (t) => {
  const p = projekt();
  const { j } = gespeichert(t, p);
  assert.equal(j.modulatoren?.length, 3, 'the modulator that only moves the outside kick stays out');
  const r = einsetzen(t, lauf(neuesProjekt('ziel'), { befehl: 'spur_neu', art: 'instrument', name: 'Other', geraet: GERAET },
    { befehl: 'mod_neu', art: 'lfo', ziele: [{ strang_id: 's1', ziel: 'fader', tiefe: -1 }] }), j);
  const q = r.projekt;
  assert.equal(pruefeFehler(q), null);
  const id = (name) => q.spuren.find((s) => s.name === name).id;
  const [, lfo, aussen, innen] = q.modulatoren;
  assert.deepEqual(lfo.ziele.map((z) => [z.strang_id, z.ziel, z.tiefe]), [[id('Bass'), 'fader', -6], [id('Bass'), 'geraet.k3', 0.4]]);
  assert.deepEqual([aussen.art, aussen.an, aussen.ziele[0].strang_id], ['folger', false, id('Pad')]);
  assert.ok(!q.spuren.some((s) => s.id === aussen.quelle), 'the outside source never points at a track of the new project');
  assert.deepEqual([innen.art, innen.an, innen.quelle, innen.ziele.map((z) => z.strang_id)], ['folger', undefined, id('Bass'), [id('Pad')]]);
  assert.equal(new Set(q.modulatoren.map((m) => m.id)).size, 4);
  assert.equal(new Set(q.modulatoren.map((m) => m.nr)).size, 4);
  assert.equal(r.modulatoren_weggelassen, undefined);
});

test('no free modulator slot: the module is placed, the answer counts the modulators that did not fit', (t) => {
  const { j } = gespeichert(t, projekt());
  let voll = lauf(neuesProjekt('voll'), { befehl: 'spur_neu', art: 'instrument', name: 'Other', geraet: GERAET });
  for (let i = 0; i < MAX_MODULATOREN - 1; i++) voll = lauf(voll, { befehl: 'mod_neu', art: 'lfo', ziele: [{ strang_id: 's1', ziel: 'fader', tiefe: -1 }] });
  const r = einsetzen(t, voll, j);
  assert.equal(pruefeFehler(r.projekt), null);
  assert.equal(r.projekt.modulatoren.length, MAX_MODULATOREN);
  assert.equal(r.modulatoren_weggelassen, 2);
});

test('a module without modulators writes no field, and an old module file without it still places', (t) => {
  const p = projekt();
  delete p.modulatoren;
  const { j } = gespeichert(t, p);
  assert.equal('modulatoren' in j, false);
  assert.equal(einsetzen(t, neuesProjekt('z'), j).projekt.modulatoren, undefined);
});

test('a SEQ deck carries no modulators: the report counts the ones on carried tracks and the page names them', () => {
  const p = projekt();
  p.werkbank = { schema: 1 };
  const { bericht } = setzeModulNachSeq(livePlayer(undefined, 'live'), p, 2);
  assert.equal(bericht.weggelassen.modulatoren, 4);
  assert.match(berichtText(bericht), /4 modulators/);
});

test('a target the project cannot take is left out alone: the other targets of that modulator move the placed track', (t) => {
  const { j } = gespeichert(t, projekt());
  const lfo = j.modulatoren[0];                                             // bass fader and one device knob
  lfo.ziele = [lfo.ziele[0], { strang_id: lfo.ziele[0].strang_id, ziel: 'send.r9', tiefe: 6 }];   // the file names a return the project lacks
  j.modulatoren = [lfo];
  const r = einsetzen(t, neuesProjekt('ziel'), j);
  assert.equal(pruefeFehler(r.projekt), null);
  assert.deepEqual(r.projekt.modulatoren.at(-1).ziele.map((z) => z.ziel), ['fader']);
  assert.equal(r.modulatoren_weggelassen, undefined);
  assert.equal(r.modulator_ziele_weggelassen, 1);
});
