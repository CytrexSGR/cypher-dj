// Tempo map 2 task 7: comping, note grid, stems and the content view read a stamped clip by its stamp (E2, E4).
// The stamped clip lies on beats 56..132 of the acceptance map (120, step to 140 at 64, ramp to 100 over 32 beats from 96).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { istTakeKopie } from '../project/takes.ts';
import { clipRaster } from '../project/notes_grid.ts';
import { stemsPlan } from '../project/stems.ts';
import { bereichsSicht } from '../inhalt/area_view.ts';
import { SHA_A } from './support/project.mjs';
import { audio } from './helpers/take_fixtures.mjs';

const naeher = (a, b, eps, was) => assert.ok(Math.abs(a - b) <= eps, `${was}: ${a} vs ${b}`);
const lauf = (p, b, o = {}) => fuehreListeAus(p, b, o).projekt;
const punkt = (beat, bpm, extra = {}) => ({ befehl: 'tempo_punkt', beat, bpm, ...extra });
const STEMPEL = { bpm: 120, punkte: [{ beat: 8, bpm: 140 }, { beat: 40, bpm: 100, rampe_beats: 32 }] };
const mitClip = () => {
  const p = lauf(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'audio', name: 'A' }, punkt(64, 140), punkt(96, 100, { rampe_beats: 32 })]);
  return lauf(p, [{ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 56, laenge_beats: 76, sha256: SHA_A, pfad_hinweis: '/x/t.wav' }], { karteStempeln: p });
};

test('a comp copy at beat 70 with offset 6.604396 counts as a copy of the stamped take (one tempo says no)', () => {
  const take = audio('c1', 'A', 56, 76, 0, { karten_stempel: STEMPEL });
  const haupt = audio('m1', 'A', 70, 40, 6.604396);
  assert.equal(istTakeKopie(haupt, take, 120), true);
  const ohne = audio('c1', 'A', 56, 76, 0);
  assert.equal(istTakeKopie(haupt, ohne, 120), false, 'without the stamp one tempo is used');
  assert.equal(istTakeKopie(audio('m2', 'A', 70.5, 40, 6.604396), take, 120), false);
});

test('clipRaster of a stamped clip maps 6.604396 s to beat 70 and back', () => {
  const clip = { ...audio('c1', 'A', 56, 76, 0, { karten_stempel: STEMPEL }) };
  const r = clipRaster(clip, 120);
  naeher(r.beatBeiS(6.604396), 70, 1e-5, 'beat');
  naeher(r.sBeiBeat(70), 6.604396, 1e-5, 'seconds');
  naeher(r.hoerbarS[1], 36.147252747, 1e-5, 'audible end');
  const plain = clipRaster(audio('c2', 'A', 0, 8, 1), 120);
  assert.deepEqual([plain.hoerbarS[0], plain.hoerbarS[1], plain.beatBeiS(3), plain.sBeiBeat(4)], [1, 5, 4, 3]);
});

test('stems of a stamped clip cut the source at the stamp seconds (beat 100 is 19.488610 s)', () => {
  const p = mitClip();
  const z = stemsPlan(p, { clip_id: 'c1', von_beat: 56, bis_beat: 100 });
  assert.equal(z.f0, 0);
  naeher(z.f1, Math.round(19.488610 * 48000), 48, 'f1');
});

test('bereichsSicht puts source second 6.604396 on clip beat 14 of a stamped clip', () => {
  const clip = audio('c1', 'A', 56, 76, 0, { karten_stempel: STEMPEL });
  const u = { format: 'cypherdj-inhalt/1', art: 'onsets', quelle_sha: SHA_A, ara: false, erzeuger: { name: 'test', version: '1' }, grad: 'erkannt',
    erzeugt: '2026-12-02T08:00:00Z', eintraege: [{ s: 6.604396, staerke: 1, grad: 'erkannt' }] };
  const r = bereichsSicht(clip, 120, u, null);
  naeher(r.eintraege[0].beat, 56 + 14, 1e-4, 'beat');
});
