// Return pan lane and return pan modulator in the playback translation (8E-6): a lane or a modulator makes the file cypherdj-arr/3 and carries `ziel: 'pan'`;
// without them the bytes are the /2 of before; a live project stays /4.
import test from 'node:test';
import assert from 'node:assert/strict';
import { uebersetze } from '../project/playback.ts';
import { pruefeProjekt, neuesProjekt } from '../project/model.ts';
import { fuehreAus, fuehreListeAus } from '../project/commands.ts';
import { specProjekt, kopie, SHA_A } from './support/project.mjs';

const opt = () => ({ nr: 1, audioOrdner: '/arbeit/arr/audio', frames: (sha) => (sha === SHA_A ? 2_000_000 : null) });
const basis = () => fuehreAus(pruefeProjekt(kopie(specProjekt())).projekt, { befehl: 'return_neu', name: 'Hall' }).projekt;
const lane = (p, ziel, punkte) => fuehreAus(p, { befehl: 'auto_neu', strang_id: p.returns[0].id, ziel, ...(punkte ? { punkte } : {}) }).projekt;

test('without a return lane the output has no returns[].auto and stays below /3', () => {
  const w = uebersetze(basis(), opt());
  assert.notEqual(w.format, 'cypherdj-arr/3');
  assert.equal(w.returns[0].auto, undefined);
});

test('a return pan lane gives /3 and returns[].auto with ziel pan; fader and pan keep the project order', () => {
  const p = lane(lane(basis(), 'pan', [{ beat: 0, wert: -1 }, { beat: 16, wert: 1 }]), 'fader');
  const w = uebersetze(p, opt());
  assert.equal(w.format, 'cypherdj-arr/3');
  assert.deepEqual(w.returns[0].auto.map((a) => a.ziel), ['pan', 'fader']);
  assert.deepEqual(w.returns[0].auto[0].punkte, [[0, -1, 0], [16, 1, 0]]);
});

test('a modulator on r1 pan gives { ret: 1, ziel: pan } and /3', () => {
  const p = fuehreListeAus(basis(), [{ befehl: 'mod_neu', form: 'sinus', takt: 1, ziele: [{ strang_id: basis().returns[0].id, ziel: 'pan', tiefe: 0.5 }] }], { quelle: 'andreas' }).projekt;
  const w = uebersetze(p, opt());
  assert.equal(w.format, 'cypherdj-arr/3');
  assert.deepEqual(w.mod[0].ziele, [{ ret: 1, ziel: 'pan', tiefe: 0.5, uni: false }]);
});

test('a live project with a return pan lane stays /4', () => {
  let p = neuesProjekt('x'); p.live = true; p.plaetze = [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }];
  p = fuehreListeAus(p, [{ befehl: 'platz_setzen', platz: 4, typ: 'loops' }, { befehl: 'return_neu', name: 'Hall' }]).projekt;
  const w = uebersetze(pruefeProjekt(JSON.parse(JSON.stringify(lane(p, 'pan')))).projekt, { nr: 1, audioOrdner: '/arbeit/arr/audio', frames: () => null });
  assert.equal(w.format, 'cypherdj-arr/4');
  assert.equal(w.returns[0].auto[0].ziel, 'pan');
});
