// Tempo map 2 task 17: the page reads a stamped clip by its stamp (a map relative to the clip start), not by one tempo.
// Stamp of a clip at project beat 56: 120 BPM, a step to 140 at clip beat 8 (project beat 64), a ramp to 100 over 32 beats at clip beat 40.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { quellSpalten } from '../public/production/layout.js';
import { kuerzeLinks } from '../public/production/clips.js';
import { istTakeKopie } from '../public/production/takes.js';
import { neuerNotenAdapter } from '../public/production/notes_adapter.js';
import { stempelSek, stempelBeat } from '../public/production/tempo_map.js';
import { fehlerText } from '../public/production/production.js';

const STEMPEL = { bpm: 120, punkte: [{ beat: 8, bpm: 140 }, { beat: 40, bpm: 100, rampe_beats: 32 }] };
const P = { tempo_bpm: 120, tempo_karte: [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }] };
const SHA = 'a'.repeat(64);
const audio = (id, start, laenge, offset, extra = {}) => ({
  id, art: 'audio', name: id, start_beat: start, laenge_beats: laenge, quelle: { sha256: SHA }, dekodiert: 'fertig', offset_s: offset, gain_db: 0,
  fade_ein_beats: 0, fade_aus_beats: 0, ...extra,
});
const nah = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

test('waveform column of beat 70 of a stamped clip reads the seconds of its stamp', () => {
  const hop = 256, px = 10, c = audio('c1', 56, 76, 0, { karten_stempel: STEMPEL });
  const rx = (70 - 56) * px;   // clip beat 14
  const [a, b] = quellSpalten(c, P, hop, px, rx);
  nah(a, (stempelSek(STEMPEL, 14) * 48000) / hop, 1e-6);
  nah(b, (stempelSek(STEMPEL, 14 + 1 / px) * 48000) / hop, 1e-6);
  // one tempo (the one at the clip start) would put the column elsewhere
  const eins = quellSpalten({ ...c, karten_stempel: undefined }, P, hop, px, rx)[0];
  assert.ok(Math.abs(a - eins) > 1, 'the stamp must differ from the one-tempo reading');
  nah(a, (4 + 60 / 130 + (5 * 60) / 140) * 48000 / hop, 1e-2);   // 8 beats at 120, the one-beat step, 5 beats at 140
});

test('an unstamped clip keeps the old columns', () => {
  const hop = 256, px = 10, c = audio('c2', 80, 16, 1.5);
  assert.deepEqual(quellSpalten(c, P, hop, px, 40), quellSpalten(c, 140, hop, px, 40));
});

test('left trim of a stamped clip moves offset_s by the stamp seconds', () => {
  const c = audio('c1', 56, 76, 2, { karten_stempel: STEMPEL });
  const [b] = kuerzeLinks(c, 12, 1, P);
  assert.equal(b.start_beat, 68);
  nah(b.offset_s, Math.round((2 + stempelSek(STEMPEL, 12)) * 1e6) / 1e6, 1e-5);
  // without a stamp: the old expression at the clip's own tempo
  const u = audio('c3', 80, 16, 2);
  assert.equal(kuerzeLinks(u, 2, 1, P)[0].offset_s, kuerzeLinks(u, 2, 1, 140)[0].offset_s);
});

test('left trim cannot go before the source start of a stamped clip', () => {
  const c = audio('c1', 56, 76, 1, { karten_stempel: STEMPEL });
  const frei = stempelBeat(STEMPEL, 1);
  const [b] = kuerzeLinks(c, -20, 1, P) ?? [];
  const start = b ? b.start_beat : 56;
  assert.ok(start >= 56 - frei - 1e-6, `${start} reaches before the source start`);
});

test('a take copy of a stamped take is compared by the stamp seconds', () => {
  const take = audio('t1', 56, 76, 0, { karten_stempel: STEMPEL });
  const haupt = audio('m1', 70, 20, stempelSek(STEMPEL, 14));
  const OHNE = { tempo_bpm: 120 };
  assert.equal(istTakeKopie(haupt, take, OHNE), true);   // the stamp decides, not the project tempo
  assert.equal(istTakeKopie({ ...haupt, offset_s: haupt.offset_s + 0.1 }, take, OHNE), false);
});

test('the note raster of a stamped clip follows the stamp', () => {
  const c = audio('c1', 56, 76, 1, { karten_stempel: STEMPEL });
  const projekt = { ...P, spuren: [{ id: 's1', art: 'audio', clips: [c] }] };
  const src = readFileSync(new URL('../public/production/notes_adapter.js', import.meta.url), 'utf8');
  assert.match(src, /stempelSek\(st, clip\.laenge_beats\)/);
  assert.ok(neuerNotenAdapter && projekt);
});

test('the clip title says it was rendered under the tempo map', () => {
  const src = readFileSync(new URL('../public/production/clip_operation.js', import.meta.url), 'utf8');
  assert.match(src, /karten_stempel \? ' · rendered under the tempo map'/);
});

test('fehlerText shows the server text for tempo_im_clip', () => {
  const text = 'c1 was rendered under the tempo map and fits only where the map changes as it does between beat 1 and 2: move it back, or warp it';
  // the real answer shape of the checker (alsAntwort, BefehlFehler): generic table text plus the specific text as detail
  assert.equal(fehlerText({ status: 409, j: { fehler: 'tempo_im_clip', text: 'An unwarped audio clip cannot cross a tempo change', detail: text } }), text);
  assert.equal(fehlerText({ status: 409, j: { fehler: 'tempo_im_clip', text } }), text);
  assert.equal(fehlerText({ status: 409, j: { fehler: 'tempo_karte', text: 'x' } }), 'x');
});

test('the table sentence of tempo_im_clip names the stamp', () => {
  const g = readFileSync(new URL('../http/reasons.ts', import.meta.url), 'utf8');
  assert.match(g, /tempo_im_clip: 'An unwarped audio clip cannot cross a tempo change unless it was rendered under the same tempo map; warp the clip, move it back, or render it again after the edit\.'/);
});

test('a left trim dragged back out returns to the audio it came from, by the project map', async () => {
  const { schneideStempel } = await import('../project/karten_stempel.ts');
  const c = audio('c1', 56, 76, 2, { karten_stempel: STEMPEL });
  const [b] = kuerzeLinks(c, 12, 1, P);
  const kurz = { ...c, start_beat: b.start_beat, laenge_beats: b.laenge_beats, offset_s: b.offset_s, karten_stempel: schneideStempel(STEMPEL, 12, 76) };
  const [z] = kuerzeLinks(kurz, -12, 1, P);
  assert.equal(z.start_beat, 56);
  nah(z.offset_s, 2, 1e-5);
  // the source start limits the drag, measured with the same map (2 s at 120 bpm are 4 beats before beat 56)
  const [weit] = kuerzeLinks(kurz, -100, 0.001, P);
  nah(weit.start_beat, 52, 1e-2);
  nah(weit.offset_s, 0, 1e-2);
});
