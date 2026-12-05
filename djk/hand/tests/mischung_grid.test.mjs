// W25 F5: `mischung` with strom says whether the onsets of a stream lie on the bar grid. Synthetic envelopes go through the real ring measurement
// (takteMessen finds the onsets), then through the grid verdict: a straight 16th hat, a swung hat, a triplet and (W27) straight 16ths at 174 and 200 BPM, which the detector dates now.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { rasterStrom, rasterPassung, rasterBeurteilbar, swingVon, RASTER_GRENZE_TEXT } from '../mischung_grid.ts';
import { urteilStrom, urteilTakt, praesenzZiel } from '../mischung.ts';
import { takteMessen } from '../../ui/ear.ts';
import { huellkurve, sek, sinus, FS } from '../../ui/tests/support/envelope.mjs';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HAND = path.join(DIR, 'hand.ts');

// hat hits at the given times (ms): short noise-like tone bursts in the presence band
function huete(sekunden, zeitenMs) {
  const x = sek(sekunden);
  for (const t of zeitenMs) {
    const i0 = Math.round(t / 1000 * FS);
    for (let i = 0; i + i0 < x.length && i < FS * 0.06; ++i) x[i0 + i] += 0.3 * Math.exp(-i / FS / 0.01) * Math.sin(2 * Math.PI * 5000 * i / FS);
  }
  return x;
}
// the ring measurement of such a stream: whole bars with their onsets, as GET /ohr/takte answers
function messe(bpm, zeitenMs, sekunden = 10) {
  return takteMessen(huellkurve(huete(sekunden, zeitenMs), { bpm, beat0: 0 }), { proTakt: 4, takte: 4 });
}
const reihe = (von, bis, schritt, f = (t) => t) => { const a = []; for (let t = von; t < bis; t += schritt) a.push(f(t)); return a; };

test('rasterPassung: a straight 16th hat is on the 16th grid; below 6 onsets nothing is said', () => {
  const bar = 2000;   // 120 bpm, 4/4
  const e = reihe(0, bar, bar / 16).map((pos) => ({ pos: pos + 3, takt_ms: bar }));
  const r = rasterPassung(e, 4);
  assert.deepEqual([r.art, r.auf_dem_raster, r.anteil_auf_raster, r.median_ms], ['sixteenth', true, 1, 3]);
  assert.match(r.urteil, /^on the 16th grid: 100 % of 16 onsets within 12 ms, median 3 ms$/);
  assert.equal(rasterPassung(e.slice(0, 5), 4), null);
});

test('rasterPassung: random positions are off the grid and say how far off the best grid is', () => {
  const bar = 2000;
  const e = [23, 140, 271, 390, 562, 700, 811, 1090, 1233, 1390, 1555, 1702].map((pos) => ({ pos, takt_ms: bar }));
  const r = rasterPassung(e, 4);
  assert.equal(r.auf_dem_raster, false, JSON.stringify(r));
  assert.match(r.urteil, /^off the grid \(best fit .*grid: \d+ % of 12 onsets within 12 ms, median \d+(\.\d)? ms\)$/);
});

test('swingVon: a constant late offset of the odd 16ths is a swing, scatter or no offset is none', () => {
  const bar = 2000, schritt = bar / 16;
  const swing = reihe(0, 16, 1, (j) => ({ pos: j * schritt + (j % 2 ? 40 : 0), takt_ms: bar }));
  assert.ok(Math.abs(swingVon(swing, 4) - 40) < 1);
  assert.equal(swingVon(reihe(0, 16, 1, (j) => ({ pos: j * schritt, takt_ms: bar })), 4), undefined);
  assert.equal(swingVon(reihe(0, 16, 1, (j) => ({ pos: j * schritt + (j % 2 ? [10, 35, 22, 48, 5, 30, 40, 15][j >> 1 & 7] : 0), takt_ms: bar })), 4), undefined, 'a scattering offset is no swing');
});

test('envelope: a straight 16th hat reads on the grid', () => {
  const t = messe(120, reihe(0, 10000, 125));
  const r = rasterStrom(t, 4, null);
  assert.ok(t.length >= 3 && t.every((x) => x.einsaetze >= 14), JSON.stringify(t.map((x) => x.einsaetze)));
  assert.equal(r.gesamt.art, 'sixteenth');
  assert.equal(r.gesamt.auf_dem_raster, true, r.gesamt.urteil);
  assert.ok(r.takte.every((x) => x.auf_dem_raster));
});

test('envelope: a swung hat (every second 16th late by 40 ms) reads on the swung grid, not off the grid', () => {
  const t = messe(120, reihe(0, 10000, 125).map((ms, j) => ms + (j % 2 ? 40 : 0)));
  const r = rasterStrom(t, 4, null);
  assert.equal(r.gesamt.art, 'swung_sixteenth', r.gesamt.urteil);
  assert.equal(r.gesamt.auf_dem_raster, true, r.gesamt.urteil);
  assert.ok(Math.abs(r.gesamt.swing_ms - 40) < 8, `swing ${r.gesamt.swing_ms}`);
  assert.match(r.gesamt.urteil, /^on the swung 16th grid \(every second 16th \d+(\.\d)? ms late\)/);
});

test('envelope: 8th triplets read on the triplet grid', () => {
  const t = messe(120, reihe(0, 10000, 1000 / 6));
  const r = rasterStrom(t, 4, null);
  assert.equal(r.gesamt.art, 'eighth_triplet', r.gesamt.urteil);
  assert.equal(r.gesamt.auf_dem_raster, true, r.gesamt.urteil);
});

// W27 A2: the detector dates fast hits, so the verdict is given up to 200 BPM (before: none above 150 BPM, because the 100 ms pause made a comb of the dates)
for (const bpm of [126, 150, 174, 200]) {
  test(`envelope: a straight 16th hat at ${bpm} BPM reads on the 16th grid`, () => {
    const t = messe(bpm, reihe(0, 13000, 60000 / bpm / 4), 13);
    const r = rasterStrom(t, 4, null);
    assert.ok(t.length >= 4, `${t.length} bars`);
    assert.ok(t.every((x) => x.einsaetze >= 15 && x.einsaetze <= 16), JSON.stringify(t.map((x) => x.einsaetze)));
    assert.equal(r.gesamt.art, 'sixteenth', JSON.stringify(r.gesamt));
    assert.equal(r.gesamt.auf_dem_raster, true, r.gesamt.urteil);
    assert.ok(r.gesamt.median_ms <= 3, `median ${r.gesamt.median_ms} ms`);
    assert.ok(r.takte.every((x) => x !== null && x.auf_dem_raster));
    const z = praesenzZiel([100, 1000], [0, 0]);
    const u = urteilStrom(t, z, 'schlag', { pro_takt: 4, takt_ms: null });
    assert.equal(u.raster.art, 'sixteenth');
    assert.doesNotMatch(JSON.stringify(u), /off the grid/);
  });
}

test('envelope: swung 16ths (every second one 25 % of a 16th late) read on the swung grid at 126 and 174 BPM', () => {
  for (const bpm of [126, 174]) {
    const s = 60000 / bpm / 4;
    const t = messe(bpm, reihe(0, 13000, s).map((ms, j) => ms + (j % 2 ? s * 0.25 : 0)), 13);
    const r = rasterStrom(t, 4, null);
    assert.equal(r.gesamt.art, 'swung_sixteenth', `${bpm}: ${r.gesamt.urteil}`);
    assert.equal(r.gesamt.auf_dem_raster, true, `${bpm}: ${r.gesamt.urteil}`);
    assert.ok(Math.abs(r.gesamt.swing_ms - s * 0.25) < 6, `${bpm}: swing ${r.gesamt.swing_ms} against ${s * 0.25}`);
  }
});

test('envelope: 8th triplets read on the triplet grid at 174 and 200 BPM', () => {
  for (const bpm of [174, 200]) {
    const r = rasterStrom(messe(bpm, reihe(0, 13000, 60000 / bpm / 3), 13), 4, null);
    assert.equal(r.gesamt.art, 'eighth_triplet', `${bpm}: ${r.gesamt.urteil}`);
    assert.equal(r.gesamt.auf_dem_raster, true, `${bpm}: ${r.gesamt.urteil}`);
  }
});

test('envelope: a flam of 30 ms on every 16th stays one onset per hit and the hat stays on the grid at 126 BPM', () => {
  const s = 60000 / 126 / 4;
  const t = messe(126, reihe(0, 13000, s).flatMap((ms) => [ms, ms + 30]), 13);
  assert.ok(t.every((x) => x.einsaetze >= 15 && x.einsaetze <= 16), JSON.stringify(t.map((x) => x.einsaetze)));
  assert.equal(rasterStrom(t, 4, null).gesamt.auf_dem_raster, true);
});

test('envelope: a sustained pad with a slow swell gives no onsets and so no grid verdict', () => {
  const pad = sinus(13, 220, 1);
  for (let i = 0; i < pad.length; ++i) pad[i] *= 0.001 + 0.3 * (i / pad.length);
  const t = takteMessen(huellkurve(pad, { bpm: 174, beat0: 0 }), { proTakt: 4, takte: 4 });
  assert.ok(t.length >= 4);
  assert.ok(t.every((x) => x.einsaetze === 0), JSON.stringify(t.map((x) => x.einsaetze)));
  assert.equal(rasterStrom(t, 4, null).gesamt, null);
});

test('envelope: hits that really wander at 174 BPM read off the grid (before W27 they were not judged at all)', () => {
  const schritt = 60000 / 174 / 4, streu = [0, 24, -17, 28, -22, 12, 30, -19, 8, 26];
  const r = rasterStrom(messe(174, reihe(0, 13000, schritt).map((ms, j) => ms + streu[j % streu.length]), 13), 4, null);
  assert.equal(r.gesamt.auf_dem_raster, false, JSON.stringify(r.gesamt));
});

test('rasterPassung: the old 100 / 160 ms figure is off the grid when it is the evidence; the verdict stops where the 16th is shorter than 73 ms (above about 205 BPM)', () => {
  const bar = 60000 / 174 * 4, zeiten = []; let ms = 0;
  for (let k = 0; ms < 4 * bar; k++) { zeiten.push(ms); ms += k % 2 === 0 ? 100 : 160; }
  const e = (b) => zeiten.filter((z) => z >= b * bar && z < (b + 1) * bar).map((z) => ({ pos: z - b * bar, takt_ms: bar }));
  assert.equal(rasterPassung([0, 1, 2, 3].flatMap(e), 4).auf_dem_raster, false);
  assert.equal(rasterBeurteilbar(60000 / 200 * 4 - 8, 4), true, 'a 200 BPM bar of 1192 ms (ring rounding) is judged');
  assert.equal(rasterBeurteilbar(60000 / 205 * 4, 4), true);
  assert.equal(rasterBeurteilbar(60000 / 210 * 4, 4), false);
  assert.equal(rasterPassung(reihe(0, 1100, 68).map((pos) => ({ pos, takt_ms: 1088 })), 4), null);
  const slow = reihe(0, 2000, 125).map((pos, j) => ({ pos: pos + (j % 3) * 15, takt_ms: 2000 }));
  assert.equal(rasterPassung(slow, 4).auf_dem_raster, false);
});

test('RASTER_GRENZE_TEXT names the real limits of the detector: 200 bpm, 50 ms, 6 dB, one plain line', () => {
  assert.match(RASTER_GRENZE_TEXT, /up to 200 bpm/);
  assert.match(RASTER_GRENZE_TEXT, /50 ms/);
  assert.match(RASTER_GRENZE_TEXT, /6 dB/);
  assert.doesNotMatch(RASTER_GRENZE_TEXT, /100 ms|—|\n/);
});

test('envelope: hits that really wander at 140 BPM (16th 107 ms, longer than the pause) still read off the grid', () => {
  const schritt = 60000 / 140 / 4, streu = [0, 31, -22, 40, -35, 18, 44, -28, 9, 38];
  const t = messe(140, reihe(0, 13000, schritt).map((ms, j) => ms + streu[j % streu.length]), 13);
  const r = rasterStrom(t, 4, null);
  assert.equal(r.gesamt.auf_dem_raster, false, JSON.stringify(r.gesamt));
});

test('urteilStrom: on the grid the answer stays as it was (no raster text in the bar line); a master channel is not judged; no grid argument, no raster', () => {
  const z = praesenzZiel([100, 1000], [0, 0]);
  const t = messe(120, reihe(0, 10000, 125));
  const gut = urteilStrom(t, z, 'schlag', { pro_takt: 4, takt_ms: null });
  assert.doesNotMatch(gut.takte[0].urteil, /grid/);
  assert.equal(gut.urteil, 'percussion: sharpness and density not judged');
  assert.equal(gut.raster.art, 'sixteenth');
  assert.equal(urteilStrom(t, z, 'summe', { pro_takt: 4, takt_ms: null }).raster, undefined);
  assert.equal(urteilStrom(t, z, 'schlag').raster, undefined);
  const wenig = urteilTakt({ takt: 3, n: 2000, spitze_db: -6, rms_db: -20, baender_db: [], einsaetze: 4, praesenz_rel_db: -20, praesenz_rel_spitze_db: -15 }, z, 'ton', null);
  assert.equal(wenig.urteil, 'bar 3: ok, 4 onsets');
});

test('mischung strom: the hand tool passes the grid verdict through and names the detector limit in grenzen', async (t) => {
  const takte = messe(120, reihe(0, 10000, 125)).map((x) => ({ ...x, takt: x.takt }));
  const s = http.createServer((q, a) => {
    const pfad = q.url.split('?')[0];
    const j = pfad === '/lage' ? { uhr: { beat: 100, bpm: 120, takt: 26 }, decks: [] }
      : pfad === '/ohr/takte' ? { bpm: 120, pro_takt: 4, takte_geliefert: takte.length, kanaele: { 'erz/1': takte } }
      : pfad === '/strudel' ? { text: 's("hh*16")' } : { fehler: 'x' };
    a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  const r = JSON.parse((await c.callTool({ name: 'mischung', arguments: { strom: [1], takte: 3 } })).content[0].text);
  assert.equal(r.stroeme['erz/1'].raster.art, 'sixteenth', JSON.stringify(r.stroeme['erz/1']));
  assert.equal(r.stroeme['erz/1'].raster.anteil_auf_raster >= 0.7, true);
  assert.ok(r.grenzen.some((g) => /200 bpm/.test(g) && /grid/.test(g) && !/100 ms/.test(g)), JSON.stringify(r.grenzen));
});
