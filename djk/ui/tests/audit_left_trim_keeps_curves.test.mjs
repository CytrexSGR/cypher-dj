// Audit PS-4: trimming a clip at its left edge leaves the content where it sounds. That holds for clip envelopes and tracker effects too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { hkWert } from '../project/envelope.ts';
import { kuerzeLinks } from '../public/production/clips.js';
import { SHA_A } from './support/project.mjs';

const lauf = (p, befehle) => fuehreListeAus(p, befehle, { quelle: 'andreas' }).projekt;
const clip = (p, spur = 0) => p.spuren[spur].clips[0];
function midi() {
  let p = neuesProjekt('probe');
  p = lauf(p, [{ befehl: 'spur_neu', art: 'instrument', name: 'Bass', geraet: { art: 'intern', name: 'rb338', parameter: {} } }]);
  p = lauf(p, [{ befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 4, laenge_beats: 12, noten: [{ beat: 4, laenge: 1, ton: 36, vel: 100 }] }]);
  p = lauf(p, [{ befehl: 'huellkurve_setzen', clip_id: 'c1', ziel: 'geraet.cutoff', punkte: [{ beat: 0, wert: 0 }, { beat: 4, wert: 0 }, { beat: 8, wert: 1 }] }]);
  return lauf(p, [{ befehl: 'fx_setzen', clip_id: 'c1', eintraege: [{ beat: 0, spalte: 0, code: 'RTG', wert: 1 }, { beat: 4, spalte: 0, code: 'RTG', wert: 3 }] }]);
}
// what sounds at a project beat: the envelope value there
const wertBei = (c, projektBeat) => hkWert(c.huellkurven[0], projektBeat - c.start_beat, c.loop_beats);
const fxBeats = (c) => (c.fx ?? []).map((f) => [c.start_beat + f.beat, f.wert]);

test('left trim inwards: envelope and effects stay on their project beats, effects before the new start go', () => {
  const p = midi();
  const q = lauf(p, kuerzeLinks(clip(p), 2, 1, p));
  assert.equal(pruefeProjekt(JSON.parse(JSON.stringify(q))).fehler, undefined);
  assert.equal(clip(q).start_beat, 6);
  for (const b of [6, 8, 9, 10, 12, 15]) assert.equal(wertBei(clip(q), b), wertBei(clip(p), b), `beat ${b}`);
  assert.deepEqual(fxBeats(clip(q)), [[8, 3]]);
});

test('left trim outwards: envelope and effects stay on their project beats', () => {
  const p = midi();
  const q = lauf(p, kuerzeLinks(clip(p), -4, 1, p));
  assert.equal(clip(q).start_beat, 0);
  for (const b of [4, 8, 9, 10, 12, 15]) assert.equal(wertBei(clip(q), b), wertBei(clip(p), b), `beat ${b}`);
  assert.deepEqual(fxBeats(clip(q)), [[4, 1], [8, 3]]);
});

test('left trim of an audio clip moves its gain envelope with the content', () => {
  let p = neuesProjekt('probe');
  p = lauf(p, [{ befehl: 'spur_neu', art: 'audio', name: 'A' }]);
  p = lauf(p, [{ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 16, sha256: SHA_A, pfad_hinweis: '/a.wav' }]);
  p = lauf(p, [{ befehl: 'huellkurve_setzen', clip_id: 'c1', ziel: 'gain', punkte: [{ beat: 8, wert: 0 }, { beat: 12, wert: -12 }] }]);
  const q = lauf(p, kuerzeLinks(clip(p), 4, 1, p));
  for (const b of [6, 8, 10, 12, 15]) assert.equal(wertBei(clip(q), b), wertBei(clip(p), b), `beat ${b}`);
});

test('a move (start alone) still takes envelope and effects along', () => {
  const p = midi();
  const q = lauf(p, [{ befehl: 'clip_aendern', clip_id: 'c1', start_beat: 20 }]);
  assert.deepEqual(clip(q).huellkurven, clip(p).huellkurven);
  assert.deepEqual(clip(q).fx, clip(p).fx);
});

test('a right trim leaves envelope and effects where they are', () => {
  const p = midi();
  const q = lauf(p, [{ befehl: 'clip_aendern', clip_id: 'c1', laenge_beats: 8 }]);
  assert.deepEqual(clip(q).huellkurven, clip(p).huellkurven);
  assert.deepEqual(clip(q).fx, clip(p).fx);
});
