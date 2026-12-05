// Tempo map 2 task 6: the checker and the clip commands keep the stamp of a clip that was rendered or recorded under the tempo map (E4).
// The acceptance map: 120 up to beat 64, a step to 140, a ramp from 140 over 32 beats down to 100 (from beat 96). The clip lies on 56..132.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { kartenStempel, schneideStempel, stempelGleich } from '../project/karten_stempel.ts';
import { tempoImClipPruefung } from '../project/tempo_check.ts';
import { clipBpm } from '../project/tempo_rechnung.ts';
import { bpmBei, dauerSek } from '../public/production/tempo_map.js';
import { SHA_A } from './support/project.mjs';

const WARP = { an: true, modus: 'complex', marker: [[0.5, -2], [1, -1], [1.5, 0], [2, 1], [4, 5]], versatz_beats: 0, quelle: 'werkstatt', transpose_st: 0, detune_ct: 0 };
const naeher = (a, b, eps, was) => assert.ok(Math.abs(a - b) <= eps, `${was}: ${a} vs ${b}`);
const lauf = (p, b, o = {}) => fuehreListeAus(p, b, o);
const fehler = (p, b, o = {}) => { try { fuehreListeAus(p, b, o); return null; } catch (e) { return e; } };
const punkt = (beat, bpm, extra = {}) => ({ befehl: 'tempo_punkt', beat, bpm, ...extra });
const audio = (start, laenge, extra = {}) => ({ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: start, laenge_beats: laenge, sha256: SHA_A, pfad_hinweis: '/x/t.wav', ...extra });
const mitKarte = () => lauf(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'audio', name: 'A' }, punkt(64, 140), punkt(96, 100, { rampe_beats: 32 })]).projekt;
// the project with the clip 56..132 made as a render or a recording makes it: by clip_neu with the option karteStempeln
const mitClip = () => { const p = mitKarte(); return lauf(p, [audio(56, 76)], { karteStempeln: p }).projekt; };
const clipVon = (p, id = 'c1') => p.spuren.flatMap((s) => s.clips).find((c) => c.id === id);
const KARTE = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }];
const STEMPEL = { bpm: 120, punkte: [{ beat: 8, bpm: 140 }, { beat: 40, bpm: 100, rampe_beats: 32 }] };

test('clip_neu with karteStempeln accepts a clip over the changes and writes the stamp; without the option it is refused as in slice 1', () => {
  const p = mitKarte();
  const q = lauf(p, [audio(56, 76)], { karteStempeln: p }).projekt;
  assert.deepEqual(clipVon(q).karten_stempel, STEMPEL);
  const e = fehler(p, [audio(56, 76)]);
  assert.equal(e?.grund, 'tempo_im_clip');
  assert.match(e.detail, /t \(c1\) would cross the tempo change at beat 64; warp it first or keep it inside one tempo/);
});

test('clip_neu with karteStempeln: no stamp where the range holds no change, none for a warped clip', () => {
  const p = mitKarte();
  const q = lauf(p, [audio(0, 56), audio(65, 31), audio(56, 76, { warp: WARP })], { karteStempeln: p }).projekt;
  assert.equal(clipVon(q, 'c1').karten_stempel, undefined);
  assert.equal('karten_stempel' in clipVon(q, 'c1'), false);
  assert.equal('karten_stempel' in clipVon(q, 'c2'), false);
  assert.equal('karten_stempel' in clipVon(q, 'c3'), false);
  const ohne = lauf(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'audio', name: 'A' }]).projekt;
  const r = lauf(ohne, [audio(0, 8)], { karteStempeln: ohne }).projekt;
  assert.equal('karten_stempel' in clipVon(r), false, 'without a map the option writes nothing');
});

test('a map edit inside a stamped clip is refused with the map-edit text naming the clip range', () => {
  const p = mitClip();
  const e = fehler(p, [punkt(80, 130)]);
  assert.equal(e?.grund, 'tempo_im_clip');
  assert.match(e.detail, /^t \(c1\) was rendered under the tempo map and the edit changes the map inside it \(beat 56 to 132\): warp it, or render it again after the edit$/);
  assert.doesNotMatch(e.detail, /[äöüß]/);
});

test('an edit before the clip is refused when the tempo arriving at the clip changes, accepted when it returns (a dip)', () => {
  const p = mitClip();
  const e = fehler(p, [punkt(16, 110)]);
  assert.equal(e?.grund, 'tempo_im_clip', 'finding 3: the tempo at the clip start would be 110');
  const r = lauf(p, [punkt(16, 110), punkt(32, 120)]);
  assert.deepEqual(clipVon(r.projekt).karten_stempel, STEMPEL);
  assert.equal(r.projekt.tempo_karte.length, 4);
});

test('a move of the stamped clip is refused with the move text', () => {
  const e = fehler(mitClip(), [{ befehl: 'clip_aendern', clip_id: 'c1', start_beat: 60 }]);
  assert.equal(e?.grund, 'tempo_im_clip');
  assert.match(e.detail, /^t \(c1\) was rendered under the tempo map and fits only where the map changes as it does between beat 60 and 136: move it back, or warp it$/);
});

test('a clip over a single step carries the stamp of that step and may be shortened inside the same tempo', () => {
  const p = mitKarte();
  const q = lauf(p, [audio(40, 30)], { karteStempeln: p }).projekt;   // 40..70 holds the step at 64
  assert.deepEqual(clipVon(q).karten_stempel, { bpm: 120, punkte: [{ beat: 24, bpm: 140 }] });
  assert.equal(fehler(q, [{ befehl: 'clip_aendern', clip_id: 'c1', laenge_beats: 29 }]), null);
});

test('a right trim cuts the stamp; a trim past the last change drops it', () => {
  const p = mitClip();
  const r = lauf(p, [{ befehl: 'clip_aendern', clip_id: 'c1', laenge_beats: 30 }]).projekt;
  assert.deepEqual(clipVon(r).karten_stempel, { bpm: 120, punkte: [{ beat: 8, bpm: 140 }] });
  const s = lauf(p, [{ befehl: 'clip_aendern', clip_id: 'c1', laenge_beats: 6 }]).projekt;
  assert.equal('karten_stempel' in clipVon(s), false, 'the range 56..62 holds no change: the field is deleted, never written empty');
});

test('growth to the right takes the stamp of the map when the old stamp is the cut of it', () => {
  const p = mitClip();
  const kurz = lauf(p, [{ befehl: 'clip_aendern', clip_id: 'c1', laenge_beats: 30 }]).projekt;
  const lang = lauf(kurz, [{ befehl: 'clip_aendern', clip_id: 'c1', laenge_beats: 76 }]).projekt;
  assert.deepEqual(clipVon(lang).karten_stempel, STEMPEL, 'the old stamp is the cut of the new one');
  // a clip whose stamp was cut away grows over the first change: it is unstamped now and the slice 1 rule refuses it
  const s = lauf(p, [{ befehl: 'clip_aendern', clip_id: 'c1', laenge_beats: 6 }]).projekt;
  assert.equal(fehler(s, [{ befehl: 'clip_aendern', clip_id: 'c1', laenge_beats: 20 }])?.grund, 'tempo_im_clip');
});

test('clip_teilen reads the seconds from the stamp and cuts the stamp for both parts; clips_verbinden gives the whole clip back', () => {
  const p = mitClip();
  const r = lauf(p, [{ befehl: 'clip_teilen', clip_id: 'c1', beat: 100 }]).projekt;
  const [a, b] = [clipVon(r, 'c1'), clipVon(r, 'c2')];
  // the plan names 19.488610; the shared conversion gives 19.488613 for beats 56..100 (dauerSek), which is what the part must read
  naeher(b.offset_s, dauerSek(KARTE, 120, 56, 100), 1e-8, 'offset of part 2');
  naeher(b.offset_s, 19.488610, 5e-6, 'offset of part 2 against the plan figure');
  assert.equal(a.laenge_beats, 44);
  assert.deepEqual(a.karten_stempel, { bpm: 120, punkte: [{ beat: 8, bpm: 140 }, { beat: 40, bpm: 100, rampe_beats: 32 }] });
  // the plan names 125.6466; the map's tempo at beat 100 is 135.6466 (bpmBei), the ramp having run 4 of its 32 beats down from 140
  naeher(b.karten_stempel.bpm, bpmBei(KARTE, 120, 100), 1e-9, 'tempo at the split');
  naeher(b.karten_stempel.bpm, 135.6466, 1e-4, 'tempo at the split, literal');
  assert.deepEqual(b.karten_stempel.punkte, [{ beat: 0, bpm: 100, rampe_beats: 28 }]);
  const j = lauf(r, [{ befehl: 'clips_verbinden', clip_ids: ['c1', 'c2'] }]).projekt;
  const c = clipVon(j, 'c1');
  assert.equal(clipVon(j, 'c2'), undefined);
  assert.equal(c.start_beat, 56);
  assert.equal(c.laenge_beats, 76);
  assert.deepEqual(c.karten_stempel, STEMPEL);
  assert.equal(c.offset_s, 0);
});

test('clip_teilen of an unstamped clip keeps the slice 1 expression', () => {
  const p = lauf(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'audio', name: 'A' }, punkt(64, 140), audio(70, 20)]).projekt;
  const r = lauf(p, [{ befehl: 'clip_teilen', clip_id: 'c1', beat: 78 }]).projekt;
  assert.equal(clipVon(r, 'c2').offset_s, Math.round(8 * 60 / clipBpm(p, 70) * 1e9) / 1e9);
  assert.equal('karten_stempel' in clipVon(r, 'c1'), false);
  assert.equal('karten_stempel' in clipVon(r, 'c2'), false);
  const j = lauf(r, [{ befehl: 'clips_verbinden', clip_ids: ['c1', 'c2'] }]).projekt;
  assert.equal('karten_stempel' in clipVon(j, 'c1'), false);
});

test('a left trim keeps the stamp of what is left', () => {
  const p = mitClip();
  const r = lauf(p, [{ befehl: 'clip_aendern', clip_id: 'c1', start_beat: 70, laenge_beats: 62, offset_s: 6.604396 }]).projekt;
  assert.deepEqual(clipVon(r).karten_stempel, { bpm: 140, punkte: [{ beat: 26, bpm: 100, rampe_beats: 32 }] });
  assert.deepEqual(clipVon(r).karten_stempel, kartenStempel(r, 70, 132));
});

test('a loop on a stamped clip is refused with the loop text', () => {
  const e = fehler(mitClip(), [{ befehl: 'clip_aendern', clip_id: 'c1', loop_beats: 8 }]);
  assert.equal(e?.grund, 'tempo_im_clip');
  assert.match(e.detail, /^t \(c1\) was rendered under the tempo map and cannot loop; warp it first$/);
});

test('a warped stamped clip is accepted under a moved map: the stamp is kept and ignored', () => {
  const p = mitClip();
  const r = lauf(p, [{ befehl: 'warp_setzen', clip_id: 'c1', warp: WARP }, punkt(80, 130)]).projekt;
  assert.deepEqual(clipVon(r).karten_stempel, STEMPEL);
  assert.equal(clipVon(r).warp.an, true);
});

test('the clip commands never take the stamp from the user', () => {
  const e = fehler(mitClip(), [{ befehl: 'clip_aendern', clip_id: 'c1', karten_stempel: STEMPEL }]);
  assert.equal(e?.grund, 'argument_unbekannt');
});

test('tempoImClipPruefung: a project without a map or a stamp answers as slice 1 did', () => {
  const p = mitKarte();
  assert.equal(tempoImClipPruefung({ ...p, tempo_karte: undefined, spuren: [] }), null);
  const q = { ...p, spuren: [{ ...p.spuren[0], clips: [{ ...audio(0, 8), id: 'x', art: 'audio', fade_ein_beats: 0, fade_aus_beats: 0 }] }] };
  assert.equal(tempoImClipPruefung(q), null);
  const r = { ...p, spuren: [{ ...p.spuren[0], clips: [{ ...q.spuren[0].clips[0], start_beat: 60, laenge_beats: 10 }] }] };
  assert.equal(tempoImClipPruefung(r)?.clip_id, 'x');
  assert.match(tempoImClipPruefung(r).text, /would cross the tempo change at beat 64/);
  assert.match(tempoImClipPruefung(r, { ...r, tempo_karte: [] }).text, /is not warped and would sit on the tempo change at beat 64; warp the clip first/);
  const benannt = { ...r, spuren: [{ ...r.spuren[0], clips: [{ ...r.spuren[0].clips[0], name: 'Click loop' }] }] };
  assert.match(tempoImClipPruefung(benannt).text, /^Click loop \(x\) would cross the tempo change at beat 64/, 'a named clip is named, the id stands in brackets');
  assert.match(tempoImClipPruefung(r).text, /^x would cross/, 'an unnamed clip keeps its id');
});

test('without a stamp and without an option the commands stay byte-identical: a stamp is not written by clip_neu alone', () => {
  const p = lauf(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'audio', name: 'A' }, audio(0, 8)]).projekt;
  assert.equal(JSON.stringify(clipVon(p)).includes('karten_stempel'), false);
});

test('review fix: a map removed under a stamped clip is refused, an unstamped clip stays free', () => {
  const p = mitClip();
  const e = fehler(p, [{ befehl: 'tempo_karte_setzen', eintraege: [] }]);
  assert.equal(e?.grund, 'tempo_im_clip');
  assert.match(e.detail, /edit changes the map inside it/);
  const q = { ...p, tempo_karte: undefined };
  assert.match(tempoImClipPruefung(q, p).text, /edit changes the map inside it/);
  assert.equal(tempoImClipPruefung({ ...q, spuren: [{ ...q.spuren[0], clips: [] }] }, p), null);
});

test('review fix: a cut of a stamp equals the stamp of the map at cuts off the sample grid (rounding of the segment starts)', () => {
  const st = (von, bis) => kartenStempel({ tempo_bpm: 120, tempo_karte: KARTE }, von, bis);
  let n = 0;
  for (let s = 56.0123; s < 100; s += 3.7771) {
    for (const m of [s + 1.3333, s + 7.9137, 64.00547876, 96.00031]) {
      const e = 132.0291;
      if (!(m > s && m < e)) continue;
      const rechts = schneideStempel(st(s, e), m - s, e - s), soll = st(m, e);
      assert.equal(stempelGleich(rechts, soll), true, `cut ${s}..${m}..${e}: ${JSON.stringify(rechts)} vs ${JSON.stringify(soll)}`);
      n += 1;
    }
  }
  assert.ok(n > 30);
});
