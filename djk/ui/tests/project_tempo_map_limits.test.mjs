// Tempo map task 7: an unwarped audio clip never overlaps a ramp (D6, reason tempo_im_clip), and the loop seam hint (D8, tempo_loop_naht).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { tempoImClip, tempoHinweise } from '../project/tempo_check.ts';
import { grundText } from '../http/reasons.ts';
import { SHA_A } from './support/project.mjs';

const WARP = { an: true, modus: 'complex', marker: [[0.5, -2], [1, -1], [1.5, 0], [2, 1], [4, 5]], versatz_beats: 0, quelle: 'werkstatt', transpose_st: 0, detune_ct: 0 };
const lauf = (p, ...b) => fuehreListeAus(p, b);
const fehler = (p, ...b) => { try { fuehreListeAus(p, b); return null; } catch (e) { return e; } };
const punkt = (beat, bpm, extra = {}) => ({ befehl: 'tempo_punkt', beat, bpm, ...extra });
const audio = (start, laenge, extra = {}) => ({ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: start, laenge_beats: laenge, sha256: SHA_A, pfad_hinweis: '/x/t.wav', ...extra });
const basis = (...b) => lauf(neuesProjekt('T'), { befehl: 'spur_neu', art: 'audio', name: 'A' }, ...b).projekt;

test('a step inside an unwarped clip is refused, with the text that says to warp the clip', () => {
  const p = basis(audio(8, 8));
  const e = fehler(p, punkt(12, 140));
  assert.equal(e?.grund, 'tempo_im_clip');
  assert.match(e.detail, /warp the clip first/);
  assert.match(e.detail, /c1/);
  assert.match(e.detail, /beat 12/);
  assert.doesNotMatch(e.detail, /[äöüß]/);
  assert.match(grundText('tempo_im_clip'), /warp/);
});

test('the same step passes after the clip is warped, and while the clip lies in one constant stretch', () => {
  const warped = basis(audio(8, 8, { warp: WARP }));
  assert.equal(fehler(warped, punkt(12, 140)), null);
  const p = basis(audio(8, 8));
  assert.equal(fehler(p, punkt(16, 140)), null, 'the step on the end of the clip: touching is not inside');
  assert.equal(fehler(p, punkt(4, 140)), null, 'a step before the clip');
  // warping and the step in one list also pass (the check runs once, after the list)
  assert.equal(fehler(p, { befehl: 'warp_setzen', clip_id: 'c1', warp: WARP }, punkt(12, 140)), null);
});

test('a ramp that ends before the clip passes, a ramp that reaches into it does not', () => {
  const p = basis(audio(8, 8));
  assert.equal(fehler(p, punkt(2, 140, { rampe_beats: 6 })), null);
  assert.equal(fehler(p, punkt(2, 140, { rampe_beats: 7 }))?.grund, 'tempo_im_clip');
});

test('a clip move across a step is refused with the clip text, inside a constant stretch it passes', () => {
  const p = basis(audio(0, 8), punkt(16, 140));
  assert.equal(fehler(p, { befehl: 'clip_aendern', clip_id: 'c1', start_beat: 20 }), null);
  const e = fehler(p, { befehl: 'clip_aendern', clip_id: 'c1', start_beat: 12 });
  assert.equal(e?.grund, 'tempo_im_clip');
  assert.match(e.detail, /c1 would cross the tempo change at beat 16; warp it first or keep it inside one tempo/);
});

test('a warped clip across a ramp passes', () => {
  const p = basis(audio(8, 8, { warp: WARP }), punkt(10, 150, { rampe_beats: 4 }));
  assert.equal(p.tempo_karte.length, 1);
  assert.equal(tempoImClip(p), null);
});

test('a warp that is switched off counts as unwarped', () => {
  const p = basis(audio(8, 8, { warp: WARP }), punkt(12, 140));
  const e = fehler(p, { befehl: 'warp_setzen', clip_id: 'c1', an: false });
  assert.equal(e?.grund, 'tempo_im_clip');
});

test('every loop copy counts: the clip text names the clip, not the copy', () => {
  const p = basis(audio(0, 8, { loop_beats: 2 }));
  const e = fehler(p, punkt(5, 140));
  assert.equal(e?.grund, 'tempo_im_clip');
  assert.doesNotMatch(e.detail, /~/);
});

test('tempoImClip: without a map nothing is found, with one the first unwarped clip that meets a ramp', () => {
  const p = basis(audio(0, 8), audio(16, 8));
  assert.equal(tempoImClip(p), null);
  const q = { ...p, tempo_karte: [{ beat: 20, bpm: 140 }] };
  assert.deepEqual(tempoImClip(q), { clip_id: 'c2', beat: 20 });
});

test('a project without a map pays nothing and answers without hints', () => {
  const r = lauf(basis(audio(0, 8)), { befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: 8 });
  assert.equal(r.hinweise, undefined);
});

test('the loop hint appears on tempo_punkt and loop_setzen, not when the tempos are equal', () => {
  const p = basis({ befehl: 'loop_setzen', an: true, von_beat: 8, bis_beat: 16 });
  const a = lauf(p, punkt(12, 140));
  assert.equal(a.hinweise.length, 1);
  assert.equal(a.hinweise[0].hinweis, 'tempo_loop_naht');
  assert.equal(a.hinweise[0].index, 0);
  assert.match(a.hinweise[0].text, /loop/);
  assert.doesNotMatch(a.hinweise[0].text, /jumps/, 'the core ramps at the seam, the tempo does not jump');
  assert.match(a.hinweise[0].text, /every pass after the first begins with a one-beat ramp from 140 BPM back to 120 BPM/, 'what the core does at the wrap (wave 29 K1)');
  assert.doesNotMatch(a.hinweise[0].text, /holds|keeps/);
  assert.doesNotMatch(a.hinweise[0].text, /[äöüß]/);
  // the same tempo at both ends of the loop: no hint
  assert.equal(lauf(p, punkt(2, 140)).hinweise, undefined);
  assert.equal(lauf(p, punkt(2, 140), punkt(12, 140)).hinweise, undefined);
  // loop_setzen (light path) onto a loop whose ends differ
  const q = lauf(basis(), punkt(12, 140)).projekt;
  const b = lauf(q, { befehl: 'loop_setzen', an: true, von_beat: 8, bis_beat: 16 });
  assert.equal(b.hinweise.length, 1);
  assert.equal(b.hinweise[0].hinweis, 'tempo_loop_naht');
  // loop off: nothing; an unrelated command later: nothing again
  assert.equal(lauf(q, { befehl: 'loop_setzen', an: false, von_beat: 8, bis_beat: 16 }).hinweise, undefined);
  assert.equal(lauf(b.projekt, { befehl: 'spur_neu', art: 'audio', name: 'B' }).hinweise, undefined);
  assert.equal(lauf(b.projekt, { befehl: 'loop_setzen', an: true, von_beat: 8, bis_beat: 16 }).hinweise, undefined, 'nothing changed');
});

test('the loop hint says what happens when the core adds no seam ramp (a change in the first beat or over the loop end)', () => {
  const p = basis({ befehl: 'loop_setzen', an: true, von_beat: 8, bis_beat: 16 });
  const a = lauf(p, punkt(8.5, 100), punkt(12, 140));   // an entry inside the first beat of the loop
  assert.equal(a.hinweise.length, 2, 'one hint per command that changes the ends of the loop');
  assert.match(a.hinweise[1].text, /no ramp is added at the wrap/);
  assert.doesNotMatch(a.hinweise[1].text, /one-beat ramp/);
  const b = lauf(p, punkt(15, 140, { rampe_beats: 2 }));   // a ramp over the loop end
  assert.match(b.hinweise[0].text, /no ramp is added at the wrap/);
  const c = lauf(p, punkt(9, 140));   // an entry right behind the first beat leaves room for the ramp
  assert.match(c.hinweise[0].text, /one-beat ramp/);
});

test('tempoHinweise: pure function of the old and the new state, carries the index', () => {
  const alt = { tempo_bpm: 120, loop: { an: true, von_beat: 0, bis_beat: 8 } };
  const neu = { ...alt, tempo_karte: [{ beat: 4, bpm: 150 }] };
  assert.deepEqual(tempoHinweise(alt, alt, 3), []);
  const h = tempoHinweise(alt, neu, 3);
  assert.equal(h.length, 1);
  assert.equal(h[0].index, 3);
  assert.equal(h[0].hinweis, 'tempo_loop_naht');
});
