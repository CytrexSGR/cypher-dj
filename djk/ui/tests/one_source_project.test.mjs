// One source, project model: the counts of the project model and its validators come from the pult module (contract/pult.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as typen from '../project/model_types.ts';
import { neuesProjekt } from '../project/model.ts';
import { ersterFreierPlatz } from '../project/model_ids.ts';
import { containerQuellen } from '../project/playback.ts';
import { pruefeProjekt } from '../project/model_check_project.ts';
import { fuehreAus, fuehreListeAus } from '../project/commands.ts';
import { eingangVon } from '../project/commands_helpers.ts';
import { pultPlaces, pultStroeme, pultArrTracks, pultGroups, pultArrReturns } from '../../contract/pult.ts';

const liveProjekt = (typen4) => {
  const p = neuesProjekt('x'); p.live = true;
  p.plaetze = typen4.map((typ) => ({ typ }));
  return p;
};

test('the model counts equal the pult module and today\'s values', () => {
  assert.equal(typen.PLAETZE, 9);
  assert.equal(typen.MAX_RETURNS, 8);
  assert.equal(typen.MAX_SPUREN, 128);
  assert.equal(typen.MAX_GRUPPEN, 16);
  assert.equal(typen.MAX_STROEME, 16);
  assert.equal(typen.PLAETZE, pultPlaces);
  assert.equal(typen.MAX_RETURNS, pultArrReturns);
  assert.equal(typen.MAX_SPUREN, pultArrTracks);
  assert.equal(typen.MAX_GRUPPEN, pultGroups);
  assert.equal(typen.MAX_STROEME, pultStroeme);
});

test('ersterFreierPlatz scans the pad places, then the deck places', () => {
  assert.equal(ersterFreierPlatz(liveProjekt(['track', 'track', 'track', 'track'])), 3);
  assert.equal(ersterFreierPlatz(liveProjekt(['track', 'track', 'seq', 'seq'])), 1);
  assert.equal(ersterFreierPlatz(liveProjekt(['seq', 'track', 'seq', 'seq'])), 2);
  assert.equal(ersterFreierPlatz(liveProjekt(['seq', 'seq', 'seq', 'seq'])), null);
});

test('containerQuellen of an all-track live project is [1, 1, 1, 1]; a production project gives null', () => {
  assert.deepEqual(containerQuellen(liveProjekt(['track', 'track', 'track', 'track'])), [1, 1, 1, 1]);
  assert.equal(containerQuellen(neuesProjekt('prod')), null);
});

test('pruefeProjekt rejects external input pair 5 with the list of pairs in the message', () => {
  const p = fuehreListeAus(neuesProjekt('x'), [{ befehl: 'spur_neu', art: 'audio' }]).projekt;
  const c = JSON.parse(JSON.stringify(p));
  c.spuren[0].aufnahme = { scharf: false, eingang: { art: 'extern', paar: 5, modus: 'stereo' } };
  const r = pruefeProjekt(c);
  assert.ok('fehler' in r, 'pair 5 is refused');
  assert.match(r.fehler, /\.aufnahme\.eingang\.paar: 1, 2, 3 or 4 expected$/);
  for (const paar of [1, 2, 3, 4]) {
    c.spuren[0].aufnahme.eingang.paar = paar;
    assert.ok('projekt' in pruefeProjekt(c), `pair ${paar} is accepted`);
  }
  for (const paar of [0, 1.5, '2', null]) {
    c.spuren[0].aufnahme.eingang.paar = paar;
    assert.ok('fehler' in pruefeProjekt(c), `pair ${JSON.stringify(paar)} is refused`);
  }
});

test('platz_setzen names the places of the console for a place outside it', () => {
  const p = liveProjekt(['track', 'track', 'track', 'track']);
  for (const platz of [0, pultPlaces + 1, 1.5, '2', null, undefined]) {
    assert.throws(() => fuehreAus(p, { befehl: 'platz_setzen', platz, typ: 'seq' }),
      (e) => e.grund === 'argument_ungueltig' && e.detail === `platz: integer 1..${pultPlaces} expected`, `platz ${String(platz)}`);
  }
});

test('eingangVon refuses an external pair outside 1..4 with the list in its message', () => {
  assert.throws(() => eingangVon('audio', { art: 'extern', paar: 5, modus: 'stereo' }),
    (e) => e.grund === 'eingang_fehlt' && e.detail === 'eingang: extern needs paar 1, 2, 3 or 4');
  for (const paar of [1, 2, 3, 4]) assert.deepEqual(eingangVon('audio', { art: 'extern', paar }), { art: 'extern', paar, modus: 'stereo' });
});
