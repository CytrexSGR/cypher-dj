// Tempo map task 8: edits of unwarped audio clips compute at the tempo the clip lies in (clipBpm); without a map every number is the old one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreAus, fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { clipRaster } from '../project/notes_grid.ts';
import { stemsPlan, pruefeNochGleich } from '../project/stems.ts';
import { notenVarianten, grooveVonDatei } from '../project/notes_variants.ts';
import { SHA_A } from './support/project.mjs';

const nah = (a, b, wo = '', tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${wo}: ${a} vs ${b}`);
const KARTE = { befehl: 'tempo_karte_setzen', eintraege: [{ beat: 8, bpm: 140 }] };   // 120 up to beat 8, a step to 140 over beat 8..9
const mitKarte = (p) => fuehreAus(p, KARTE).projekt;
const lauf = (p, ...b) => fuehreListeAus(structuredClone(p), b).projekt;
const clipsVon = (p) => p.spuren[0].clips;
// audio track s1 with one unwarped clip c1 at beats 16..32 (after the step), offset 1 s
function audioProjekt() {
  return lauf(neuesProjekt('K'), { befehl: 'spur_neu', art: 'audio', name: 'A' },
    { befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 16, laenge_beats: 16, sha256: SHA_A, pfad_hinweis: '/x/a.wav' },
    { befehl: 'clip_aendern', clip_id: 'c1', offset_s: 1 });
}

test('split: a clip after a step to 140 splits at the source second of its own tempo', () => {
  const p = mitKarte(audioProjekt());
  const r = fuehreAus(p, { befehl: 'clip_teilen', clip_id: 'c1', beat: 24 }).projekt;
  nah(clipsVon(r)[1].offset_s, 1 + 8 * 60 / 140, 'second part offset');
});

test('split without a map is the old number bit for bit', () => {
  const r = fuehreAus(audioProjekt(), { befehl: 'clip_teilen', clip_id: 'c1', beat: 24 }).projekt;
  assert.equal(clipsVon(r)[1].offset_s, Math.round((1 + 8 * 60 / 120) * 1e9) / 1e9);
});

test('join: the two halves of a split under a map glue again', () => {
  const p = mitKarte(audioProjekt());
  const geteilt = fuehreAus(p, { befehl: 'clip_teilen', clip_id: 'c1', beat: 24 }).projekt;
  const r = fuehreAus(geteilt, { befehl: 'clips_verbinden', clip_ids: ['c1', 'c2'] }).projekt;
  assert.equal(clipsVon(r).length, 1);
});

test('comp: the seam fade is 4 ms at the tempo of the clip, 140 bpm after the step', () => {
  const au = (id, start, offset) => ({ id, art: 'audio', name: id, start_beat: start, laenge_beats: 16, quelle: { sha256: SHA_A, pfad_hinweis: '/x/a.wav' },
    dekodiert: 'fertig', offset_s: offset, gain_db: 0, fade_ein_beats: 0, fade_aus_beats: 0 });
  let p = fuehreAus(neuesProjekt('C'), { befehl: 'spur_neu', art: 'audio', name: 'A' }).projekt;
  p = structuredClone(p);
  p.spuren[0].clips = [au('m1', 16, 0)];
  p.spuren[0].takes = [{ id: 't1', name: 'T1', clips: [au('c9', 16, 3)] }];
  p.naechste_id = { ...p.naechste_id, clip: 100, take: 10 };
  p = mitKarte(pruefeProjekt(JSON.parse(JSON.stringify(p))).projekt);
  const c = fuehreAus(p, { befehl: 'comp_waehlen', spur_id: 's1', take_id: 't1', von_beat: 20, bis_beat: 24 }).projekt.spuren[0].clips;
  nah(c[0].fade_aus_beats, 0.004 * 140 / 60, 'main fade out');
  nah(c[1].fade_ein_beats, 0.004 * 140 / 60, 'clone fade in');
  nah(c[1].offset_s, 3 + 4 * 60 / 140, 'clone offset');
});

test('clipRaster takes the bpm of the caller; audio_noten_raster quantises at the clip tempo (1/16 = 107.14 ms at 140)', () => {
  const k = clipRaster({ start_beat: 16, laenge_beats: 16, offset_s: 1 }, 140);
  nah(k.hoerbarS[1], 1 + 16 * 60 / 140, 'hoerbar end');
  let p = mitKarte(audioProjekt());
  clipsVon(p)[0].audio_noten = { kurve: 'pyin-1.noten_hmm-1', liste: [{ id: 't1', qa: 1.12, qe: 1.5, qton: 60, p: 0.9 }] };
  const r = fuehreAus(p, { befehl: 'audio_noten_raster', clip_id: 'c1', zeit: '1/16' }).projekt;
  // line nearest to 1.12 s: (1.12 - 1) * 140 / 60 = 0.2800 beats -> 0.25 beats (round) -> 1 + 0.25 * 60 / 140 s
  nah(clipsVon(r)[0].audio_noten.liste[0].a, 1 + 0.25 * 60 / 140, 'quantised start', 1e-6);
});

test('stems: the source range of an unwarped clip uses its tempo; the stamp carries the map only when one is set', () => {
  const p = mitKarte(audioProjekt());
  const z = stemsPlan(p, { clip_id: 'c1' });
  assert.equal(z.f0, Math.round(1 * 48000));
  assert.equal(z.f1, Math.round((1 + 16 * 60 / 140) * 48000));
  assert.deepEqual(z.tempo_karte, p.tempo_karte);
  assert.equal(pruefeNochGleich(p, z), null);
  assert.equal(pruefeNochGleich(fuehreAus(p, { befehl: 'tempo_karte_setzen', eintraege: [{ beat: 8, bpm: 150 }] }).projekt, z), 'veraltet');
  const ohne = stemsPlan(audioProjekt(), { clip_id: 'c1' });
  assert.equal('tempo_karte' in ohne, false);
  assert.equal(ohne.f1, Math.round((1 + 16 * 60 / 120) * 48000));
});

test('groove variant: a bar at 140 uses 107.14 ms steps, a bar at 120 keeps 125 ms', () => {
  const G = { schema: 1, bass: { noten: [
    { takt: 3, beat: 0, ton: 33, laenge: 0.75, versatz_ms: 0, vel: 120 }, { takt: 3, beat: 0.75, ton: 33, laenge: 0.25, versatz_ms: 12, vel: 70 },
    { takt: 3, beat: 2, ton: 36, laenge: 1.5, versatz_ms: -6, vel: 100 }, { takt: 4, beat: 0.5, ton: 33, laenge: 0.5, versatz_ms: 0, vel: 90 },
    { takt: 4, beat: 1.25, ton: 40, laenge: 1, versatz_ms: 0, vel: 110 }] } };
  const noten = Array.from({ length: 16 }, (_, i) => ({ beat: i, laenge: 0.5, ton: 57 + (i % 4), vel: 100 }));
  const gerat = { art: 'intern', name: 'bk', graph: 'fm-bass', parameter: {} };
  let p = lauf(neuesProjekt('x'), { befehl: 'tonart_setzen', grundton: 9, skala: 'minor' }, { befehl: 'spur_neu', art: 'instrument', name: 'L', geraet: gerat },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', name: 'm', start_beat: 0, laenge_beats: 16, noten });
  const nutz = (q) => {
    const [k] = notenVarianten(q, q.spuren[0], { arten: ['referenz'], groove: grooveVonDatei(G, 'ref') });
    return lauf(q, ...k.befehle).spuren[0].clips[0].noten;
  };
  const alt = nutz(p), neu = nutz(fuehreAus(p, { befehl: 'tempo_karte_setzen', eintraege: [{ beat: 4, bpm: 140 }] }).projekt);
  assert.deepEqual(alt.slice(0, 4).map((x) => x.versatz), [undefined, 10, undefined, -5]);
  assert.deepEqual(alt.slice(8, 12).map((x) => x.versatz), [undefined, 10, undefined, -5], 'without a map every bar is the old number');
  assert.deepEqual(neu.slice(0, 4).map((x) => x.versatz), [undefined, 10, undefined, -5], 'bar 1 starts before the step');
  assert.deepEqual(neu.slice(8, 12).map((x) => x.versatz), [undefined, 11, undefined, -6], 'bar 3 starts at beat 8, after the ramp 4..5');
});
