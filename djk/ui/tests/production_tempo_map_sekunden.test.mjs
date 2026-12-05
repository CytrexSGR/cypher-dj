// Tempo map task 15: the page's seconds go through the one conversion (public/production/tempo_map.js). Pure functions, no browser.
// The acceptance map: 120 up to beat 64, a step to 140 (one beat), at beat 96 a ramp over 32 beats down to 100.
// Numbers by hand: beat 64 at 32 s; the step takes 60/130 s; 31 beats at 140 reach beat 96 at 45.7472527 s; the ramp (140 to 100) takes 32*60/120 = 16 s
// and ends at beat 128 at 61.7472527 s; 32 beats at 100 more reach beat 160 at 80.9472527 s.
import test from 'node:test';
import assert from 'node:assert/strict';
import { quellSpalten, welleSpalteFuer, lokalBpm } from '../public/production/layout.js';
import { kuerzeLinks, zugBefehle } from '../public/production/clips.js';
import { istTakeKopie, genutzteBereiche } from '../public/production/takes.js';
import { ablageBefehl } from '../public/production/drag.js';
import { exportDauerS } from '../public/production/output.js';
import { neuerNotenAdapter } from '../public/production/notes_adapter.js';
import { beatZuSek } from '../public/production/tempo_map.js';

const KARTE = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }];
const P = { tempo_bpm: 120, tempo_karte: KARTE };
const OHNE = { tempo_bpm: 120 };
const ENDE_160 = 32 + 60 / 130 + (31 * 60) / 140 + 16 + 19.2;
const SHA = 'a'.repeat(64);
const audio = (id, start, laenge, offset, extra = {}) => ({
  id, art: 'audio', name: id, start_beat: start, laenge_beats: laenge, quelle: { sha256: SHA }, dekodiert: 'fertig', offset_s: offset, gain_db: 0,
  fade_ein_beats: 0, fade_aus_beats: 0, ...extra,
});
const nah = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

test('lokalBpm: a number stays itself, a project gives the tempo at the clip start', () => {
  assert.equal(lokalBpm(128, 80), 128);
  assert.equal(lokalBpm(OHNE, 80), 120);
  assert.equal(lokalBpm({ ...OHNE, tempo_karte: [] }, 80), 120);
  nah(lokalBpm(P, 10), 120);
  nah(lokalBpm(P, 80), 140);
  nah(lokalBpm(P, 65), 140, 1e-3);   // the step's ramp ended: a clip may start here
  nah(lokalBpm(P, 140), 100, 1e-3);
});

test('a waveform after the step shows the source columns of 140, before it those of 120', () => {
  const hop = 256, px = 10, c = audio('c1', 80, 16, 1.5);
  const [a0, b0] = quellSpalten(c, P, hop, px, 40);
  const [a1, b1] = quellSpalten(c, 140, hop, px, 40);
  nah(a0, a1, 1e-6); nah(b0, b1, 1e-6);
  nah(a0, ((1.5 + (4 * 60) / 140) * 48000) / hop, 1e-3);
  assert.notEqual(a0, quellSpalten(c, 120, hop, px, 40)[0]);
  const frueh = audio('c2', 8, 16, 0);
  assert.deepEqual(quellSpalten(frueh, P, hop, px, 40), quellSpalten(frueh, 120, hop, px, 40));
  assert.deepEqual(welleSpalteFuer(c, P, hop, px, 40, 1e6), welleSpalteFuer(c, 140, hop, px, 40, 1e6));
});

test('without a map every function returns the old numbers', () => {
  const hop = 256, px = 10, c = audio('c1', 80, 16, 1.5);
  for (const p of [OHNE, { ...OHNE, tempo_karte: [] }]) {
    assert.deepEqual(quellSpalten(c, p, hop, px, 40), quellSpalten(c, 120, hop, px, 40));
    assert.deepEqual(kuerzeLinks(c, 2, 1, p), kuerzeLinks(c, 2, 1, 120));
    assert.equal(exportDauerS({ ...p, spuren: [{ clips: [c] }] }), 96 * 60 / 120);
  }
  const nutz = { sha: SHA, dauer_s: 3.3 };
  const sp = { spuren: [{ id: 's1', art: 'audio' }] };
  assert.equal(ablageBefehl({ ...sp, tempo_bpm: 128 }, nutz, 0, 4, 1).befehl.laenge_beats, (3.3 * 128) / 60);
  assert.equal(ablageBefehl({ ...sp, tempo_bpm: 128, tempo_karte: [] }, nutz, 0, 4, 1).befehl.laenge_beats, (3.3 * 128) / 60);
});

test('trim: the left edge moves the offset by seconds at the clip tempo', () => {
  const c = audio('c1', 80, 16, 1.5);
  const [b] = kuerzeLinks(c, 2, 1, P);
  assert.equal(b.start_beat, 82);
  nah(b.offset_s, 1.5 + (2 * 60) / 140, 1e-6);
  assert.deepEqual(kuerzeLinks(c, 2, 1, P), kuerzeLinks(c, 2, 1, 140));
  const z = zugBefehle(P, { clip: c, zone: 'links' }, [], 2, 0, 1, P);
  assert.deepEqual(z, [b]);
  // a clip before the map still uses 120
  assert.equal(kuerzeLinks(audio('c2', 8, 16, 1.5), 2, 1, P)[0].offset_s, 1.5 + 1);
  // never before the start of the source: the free offset is in seconds at 140 beats
  const nahAmAnfang = kuerzeLinks(audio('c3', 80, 16, 0.5), -10, 1, P)[0];
  nah(nahAmAnfang.start_beat, 80 - (0.5 * 140) / 60, 1e-6);
});

test('drop: the length is the file seconds run through the map', () => {
  const sp = { spuren: [{ id: 's1', art: 'audio' }], ...P };
  const nutz = { sha: SHA, dauer_s: 3 };
  nah(ablageBefehl(sp, nutz, 0, 70, 1).befehl.laenge_beats, 7);                   // 3 s at 140
  nah(ablageBefehl(sp, nutz, 0, 140, 1).befehl.laenge_beats, 5, 1e-3);            // 3 s at 100
  nah(ablageBefehl(sp, nutz, 0, 4, 1).befehl.laenge_beats, 6);                    // 3 s at 120
  const quer = ablageBefehl(sp, { sha: SHA, dauer_s: 20 }, 0, 63, 1).befehl.laenge_beats;
  nah(beatZuSek(KARTE, 120, 63 + quer) - beatZuSek(KARTE, 120, 63), 20, 1e-6);    // a drop across the step: the seconds hold
});

test('export duration of the acceptance map', () => {
  nah(ENDE_160, 80.9472527, 1e-6);
  const p = { ...P, spuren: [{ clips: [audio('c1', 0, 160, 0)] }] };
  nah(exportDauerS(p), ENDE_160, 1e-3);
  nah(exportDauerS({ ...p, loop: { an: true, von_beat: 64, bis_beat: 65 } }), 60 / 130, 1e-3);
  assert.equal(exportDauerS({ ...OHNE, spuren: [] }), 0);
});

test('take copy rule: under a map the offset difference is seconds between the start beats', () => {
  const take = audio('t', 70, 30, 0), kopie = audio('m', 80, 10, (10 * 60) / 140);
  assert.equal(istTakeKopie(kopie, take, P), true);
  assert.equal(istTakeKopie(audio('m', 80, 10, (10 * 60) / 120), take, P), false, 'the 120 reading no longer matches at 140');
  assert.equal(istTakeKopie(audio('m', 80, 10, 0.5), take, P), false);
  const spur = { clips: [kopie], takes: [{ id: 't1', clips: [take] }] };
  assert.deepEqual(genutzteBereiche(spur, P), [{ take_id: 't1', von: 80, bis: 90 }]);
  // without a map the number and the project agree
  const a = audio('t', 0, 8, 0), b = audio('m', 3, 5, 1.5);
  assert.equal(istTakeKopie(b, a, 120), true);
  assert.equal(istTakeKopie(b, a, OHNE), true);
});

test('note editor: the audible seconds and the grid use the tempo at the clip', () => {
  const c = audio('c1', 80, 16, 2, { audio_noten: { kurve: 'k', liste: [] } });
  const ctx = {
    st: { slug: 'p', projekt: { rev: 1, ...P, taktart: [4, 4], spuren: [{ id: 's1', clips: [c] }] } },
    holeGet: async () => ({ status: 404, j: {} }), holeJson: async () => ({ status: 200, j: {} }), melde() {}, aendereAus: () => Promise.resolve(true),
  };
  const wellen = { hole: () => ({ welle: null, fehler: null }) };
  const s = neuerNotenAdapter(ctx, 'c1', { wellen }).lies();
  nah(s.hoerbarS[1], 2 + (16 * 60) / 140, 1e-6);
  nah(s.raster.beatBeiS(2 + 60 / 140), 81, 1e-6);
  nah(s.raster.sBeiBeat(82), 2 + 120 / 140, 1e-6);
});
