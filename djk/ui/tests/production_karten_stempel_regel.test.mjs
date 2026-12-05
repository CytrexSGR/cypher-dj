// Tempo map 2 follow-up N3: the page copies of two server rules must give the numbers of the server for the same stamped clip.
// The server rule wins: project/takes.ts istTakeKopie (beats, 1e-6) and project/notes_grid.ts clipRaster against
// public/production/takes.js and the grid of public/production/noten_adapter.js. Pure, no server, no port.
import test from 'node:test';
import assert from 'node:assert/strict';
import { istTakeKopie as serverKopie } from '../project/takes.ts';
import { clipRaster } from '../project/notes_grid.ts';
import { istTakeKopie as seitenKopie } from '../public/production/takes.js';
import { neuerNotenAdapter } from '../public/production/notes_adapter.js';
import { stempelBeat, stempelSek } from '../public/production/tempo_map.js';

const STEMPEL = { bpm: 120, punkte: [{ beat: 8, bpm: 140 }, { beat: 40, bpm: 100, rampe_beats: 32 }] };
const SHA = 'a'.repeat(64);
const audio = (id, start, laenge, offset, extra = {}) => ({
  id, art: 'audio', name: id, start_beat: start, laenge_beats: laenge, quelle: { sha256: SHA }, dekodiert: 'fertig', offset_s: offset, gain_db: 0,
  fade_ein_beats: 0, fade_aus_beats: 0, ...extra,
});

test('page and server decide the same take copy over a sweep of positions and offsets (stamped take)', () => {
  const take = audio('t1', 56, 76, 0.5, { karten_stempel: STEMPEL });
  let zaehlt = 0;
  // positions across the step (8), the ramp (40..72) and plain stretches; offsets from just inside to just outside the 1e-6 beat tolerance
  const ABSTAENDE = [0, 4e-7, 9e-7, 1e-6, 1.1e-6, 3e-6, -4e-7, -9e-7, -1e-6, -1.1e-6];
  for (let rel = 0.5; rel < 70; rel += 0.37) for (const nah of [rel, 8, 40, 72]) for (const d of ABSTAENDE) {
    const beats = nah;                                  // the beat the content shift is meant to sit at
    const haupt = audio('m1', 56 + beats + d, 10, 0.5 + stempelSek(STEMPEL, beats));
    const s = serverKopie(haupt, take, 120), p = seitenKopie(haupt, take, { tempo_bpm: 120 });
    assert.equal(p, s, `beats ${beats} d ${d}: page ${p}, server ${s}`);
    zaehlt++;
  }
  assert.ok(zaehlt > 1000);
});

test('the edge of the tolerance is the one of the server (beats), also exactly on it', () => {
  const take = audio('t1', 56, 76, 0, { karten_stempel: STEMPEL });
  // the content shift sits exactly 1e-6 beats away from the clip distance: the server compares in beats and says copy (<=). A seconds rule with a tolerance
  // converted at the tempo under the clip rounds differently on that edge and said no here.
  for (const [nah, d] of [[8, 1e-6], [8.000001, 1e-6], [40, -1e-6]]) {
    const haupt = audio('m1', 56 + nah + d, 10, stempelSek(STEMPEL, nah));
    assert.equal(serverKopie(haupt, take, 120), true, `server ${nah} ${d}`);
    assert.equal(seitenKopie(haupt, take, { tempo_bpm: 120 }), true, `page ${nah} ${d}`);
  }
  // clearly outside and clearly inside
  const aus = audio('m2', 64 + 1.1e-6, 10, stempelSek(STEMPEL, 8));
  assert.equal(serverKopie(aus, take, 120), false);
  assert.equal(seitenKopie(aus, take, { tempo_bpm: 120 }), false);
  const ein = audio('m3', 64 + 9e-7, 10, stempelSek(STEMPEL, 8));
  assert.equal(serverKopie(ein, take, 120), true);
  assert.equal(seitenKopie(ein, take, { tempo_bpm: 120 }), true);
});

function adapterRaster(clip, tempo) {
  const p = { rev: 1, tempo_bpm: tempo, taktart: [4, 4], spuren: [{ id: 's1', clips: [clip] }] };
  const ctx = { st: { slug: 'proj', projekt: p }, fehlerText: () => '', holeGet: async () => ({ status: 404, j: {} }),
    holeJson: async () => ({ status: 200, j: {} }), melde: () => {}, aendereAus: () => Promise.resolve(true) };
  const wellen = { hole: () => ({ welle: null, fehler: null }) };
  return neuerNotenAdapter(ctx, clip.id, { wellen }).lies();
}

test('the note grid of a stamped clip is the same on the page and on the server', () => {
  const clip = audio('c1', 56, 76, 1.25, { karten_stempel: STEMPEL });
  const seite = adapterRaster(clip, 120), server = clipRaster(clip, 120);
  assert.deepEqual(seite.hoerbarS, server.hoerbarS);
  for (let s = 1.25; s < 60; s += 0.731) assert.equal(seite.raster.beatBeiS(s), server.beatBeiS(s), `beatBeiS ${s}`);
  for (let b = 56; b < 132; b += 0.913) assert.equal(seite.raster.sBeiBeat(b), server.sBeiBeat(b), `sBeiBeat ${b}`);
  assert.equal(seite.raster.beatBeiS(1.25), 56);
  assert.ok(Math.abs(seite.raster.sBeiBeat(70) - (1.25 + stempelSek(STEMPEL, 14))) < 1e-12);
  assert.ok(Math.abs(server.beatBeiS(1.25 + stempelSek(STEMPEL, 14)) - 70) < 1e-9 && stempelBeat(STEMPEL, 0) === 0);
});

test('an unstamped clip has the same grid on the page and on the server', () => {
  const clip = audio('c2', 8, 16, 2);
  const seite = adapterRaster(clip, 120), server = clipRaster(clip, 120);
  assert.deepEqual(seite.hoerbarS, server.hoerbarS);
  for (let s = 2; s < 12; s += 0.43) assert.equal(seite.raster.beatBeiS(s), server.beatBeiS(s));
  for (let b = 8; b < 24; b += 0.61) assert.equal(seite.raster.sBeiBeat(b), server.sBeiBeat(b));
});
