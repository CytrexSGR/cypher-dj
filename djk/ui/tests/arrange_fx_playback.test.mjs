// Tracker effect commands are part of the playback: a write or a delete loads a new playback and drops the freeze of a host track.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';

const HOST = () => {
  let p = fuehreAus(neuesProjekt('x'), { befehl: 'spur_neu', art: 'instrument', name: 'Surge', geraet: { art: 'wirt' } }).projekt;
  p = fuehreAus(p, { befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 0, laenge_beats: 4,
    noten: [{ beat: 0, laenge: 1, ton: 60, vel: 100 }] }).projekt;
  return p;
};
const frozen = (p) => { const q = structuredClone(p); q.spuren[0].freeze = { datei: 'f.wav', frames: 10, kennung: 1, sha256: 'a'.repeat(64) }; return q; };
const fx = (p, eintrag) => ({ befehl: 'fx_setzen', clip_id: p.spuren[0].clips[0].id, eintraege: [eintrag] });

test('fx_setzen writes and deletes reload the playback and drop the freeze', () => {
  const p = frozen(HOST());
  const written = fuehreAus(p, fx(p, { beat: 0, spalte: 0, code: 'RTG', wert: 4 }));
  assert.equal(written.betrifft_wiedergabe, true, 'a written effect is heard');
  assert.equal(written.projekt.spuren[0].freeze, null, 'the frozen audio is without the effect');
  const q = frozen(written.projekt);
  const deleted = fuehreAus(q, fx(q, { beat: 0, spalte: 0, code: null }));
  assert.equal(deleted.betrifft_wiedergabe, true, 'a deleted effect stops sounding');
  assert.equal(deleted.projekt.spuren[0].freeze, null);
});
