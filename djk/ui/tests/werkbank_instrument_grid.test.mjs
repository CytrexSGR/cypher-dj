// Pure grid layout of the instrument window (public/werkbank/instrument_grid.js): cells, counts, hit list, cycling, texts. No DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { grundText, rasterVon, zellRechteck, treffer, naechste, kopfText, zonenText, zahlMarke, detailText, hoehen } from '../public/werkbank/instrument_grid.js';

const zone = (nr, o = {}) => ({ nr, datei: '/x/a.wav', laenge: 1000, grund: 60, lo: 60, hi: 60, vlo: 1, vhi: 127, gain_db: 0, pan: 0, ...o });

test('three round-robin zones with equal ranges are one cell with count 3; a release zone joins it', () => {
  const zonen = [zone(0, { rr: 1 }), zone(1, { rr: 2 }), zone(2, { rr: 3 })];
  let r = rasterVon(zonen);
  assert.equal(r.zellen.length, 1);
  assert.deepEqual(r.zellen[0].nr, [0, 1, 2]);
  assert.equal(r.zellen[0].gespielt, 3);
  assert.equal(r.zellen[0].rr, true);
  assert.equal(r.zellen[0].teilweise, false);
  r = rasterVon([...zonen, zone(3, { art: 'release', rr: 1 })]);
  assert.equal(r.zellen.length, 1);
  assert.equal(r.zellen[0].release, 1);
  assert.equal(r.zellen[0].gespielt, 3);
});

test('four velocity layers on one key give four stacked cells that do not overlap', () => {
  const zonen = [[1, 31], [32, 63], [64, 95], [96, 127]].map(([a, b], i) => zone(i, { vlo: a, vhi: b }));
  const r = rasterVon(zonen);
  assert.equal(r.zellen.length, 4);
  assert.ok(r.zellen.every((z) => !z.teilweise));
  const rs = r.zellen.map((z) => zellRechteck(z, r, 240, 127)).sort((p, q) => p.y - q.y);
  for (let i = 1; i < rs.length; i++) assert.ok(rs[i].y >= rs[i - 1].y + rs[i - 1].h - 1e-9, 'rectangles do not overlap');
  assert.equal(rs[0].y, 0);
  assert.ok(Math.abs(rs[3].y + rs[3].h - 127) < 1e-9);
});

test('SFZ-style partial overlap: two cells, both teilweise; treffer gives both at velocity 70, only the first at 30', () => {
  const zonen = [zone(0, { vlo: 1, vhi: 80 }), zone(1, { vlo: 60, vhi: 127 })];
  const r = rasterVon(zonen);
  assert.equal(r.zellen.length, 2);
  assert.ok(r.zellen.every((z) => z.teilweise));
  const B = 120, H = 127;
  const yVon = (v) => (1 - (v - 0.5) / 127) * H;   // middle of velocity v
  const n = r.hi - r.lo + 1, x = (60 - r.lo + 0.5) / n * B;
  assert.deepEqual(treffer(zonen, r, x, yVon(70), B, H), [0, 1]);
  assert.deepEqual(treffer(zonen, r, x, yVon(30), B, H), [0]);
  assert.deepEqual(treffer(zonen, r, 0, yVon(70), B, H), [], 'a point beside the key is no hit');
});

test('treffer lists played zones before release zones, then stored order', () => {
  const zonen = [zone(0, { art: 'release' }), zone(1), zone(2)];
  const r = rasterVon(zonen);
  const n = r.hi - r.lo + 1;
  assert.deepEqual(treffer(zonen, r, (60 - r.lo + 0.5) / n * 100, 50, 100, 100), [1, 2, 0]);
});

test('naechste cycles and wraps; an unknown previous starts at the first; empty gives null', () => {
  assert.equal(naechste(0, [0, 1, 2]), 1);
  assert.equal(naechste(1, [0, 1, 2]), 2);
  assert.equal(naechste(2, [0, 1, 2]), 0);
  assert.equal(naechste(7, [0, 1, 2]), 0);
  assert.equal(naechste(null, [4, 5]), 4);
  assert.equal(naechste(0, []), null);
});

test('grundText splits the fractional root into key and cents', () => {
  assert.deepEqual(grundText(59.88), { taste: 60, cent: 12 });
  assert.deepEqual(grundText(60), { taste: 60, cent: 0 });
  assert.deepEqual(grundText(60.2), { taste: 60, cent: -20 });
});

test('a span of three keys is widened to 12 keys, centred, inside 0..127', () => {
  const r = rasterVon([zone(0, { lo: 60, hi: 62 })]);
  assert.equal(r.hi - r.lo + 1, 12);
  assert.ok(r.lo <= 60 && r.hi >= 62);
  const e = rasterVon([zone(0, { lo: 0, hi: 1 })]);
  assert.equal(e.lo, 0);
  assert.equal(e.hi - e.lo + 1, 12);
  const w = rasterVon([zone(0, { lo: 21, hi: 108 })]);
  assert.deepEqual([w.lo, w.hi], [21, 108]);
});

test('zellRechteck: key k spans its share of the width, velocity runs bottom to top', () => {
  const r = { lo: 60, hi: 71 };
  const c = { lo: 60, hi: 61, vlo: 1, vhi: 127 };
  const q = zellRechteck(c, r, 120, 127);
  assert.deepEqual(q, { x: 0, y: 0, b: 20, h: 127 });
  const o = zellRechteck({ lo: 71, hi: 71, vlo: 1, vhi: 64 }, r, 120, 127);
  assert.equal(o.x, 110);
  assert.equal(o.b, 10);
  assert.equal(o.y + o.h, 127, 'the lowest velocity sits at the bottom');
});

test('zonenText: release zone with a loop has both parts; fields as in the spec', () => {
  const t = zonenText(zone(5, {
    datei: '/lib/Piano/C3.wav', grund: 59.88, lo: 58, hi: 64, vlo: 1, vhi: 63, gain_db: -3, rr: 2, art: 'release', loop: [12034, 88211],
  }));
  assert.equal(t, 'C3.wav · root C3 +12 ct · keys A#2–E3 · vel 1–63 · -3.0 dB · pan 0 · RR 2 · release · loop 12034–88211');
  const u = zonenText(zone(0));
  assert.ok(!u.includes('ct') && !u.includes('RR') && !u.includes('release') && !u.includes('loop'));
  assert.ok(u.includes('keys C3 ·'));
});

test('kopfText: counts, round robin note, crossfade values only when present', () => {
  const zonen = [zone(0, { rr: 1 }), zone(1, { rr: 2 }), zone(2, { art: 'release' })];
  const a = kopfText({ zonen });
  assert.equal(a, '2 zones · 1 release · round robin x2', 'zones are the played ones, like the shelf row; a release zone is named as such');
  assert.ok(!a.includes('XFADE'));
  const b = kopfText({ zonen: [zone(0)], blenden: { taste_blende: 3, vel_blende: 20, frei_halte: 1.5 } });
  assert.equal(b, '1 zone · KEY XFADE 3 · VEL XFADE 20 · HOLD 1.5 s');
});

test('kopfText says the same as the shelf row: played zones, then the release zones', () => {
  assert.equal(kopfText({ zonen: [zone(0), zone(1, { art: 'release' }), zone(2, { art: 'release' })] }), '1 zone · 2 release');
  assert.equal(kopfText({ zonen: [zone(0, { art: 'release' })] }), '0 zones · 1 release');
});

test('zahlMarke: only a cell with several zones and room for the plate gets a mark', () => {
  const zelle = (n) => ({ nr: Array.from({ length: n }, (_, i) => i) });
  assert.equal(zahlMarke(zelle(1), { b: 200, h: 100 }), null);
  const m = zahlMarke(zelle(3), { b: 200, h: 100 });
  assert.equal(m.text, '3');
  assert.ok(m.b >= 13 && m.h >= 12);
  assert.equal(zahlMarke(zelle(3), { b: 4.7, h: 100 }), null, 'a narrow cell has no mark: the detail line says the count');
  assert.equal(zahlMarke(zelle(3), { b: 200, h: 8 }), null, 'a flat cell has none either');
  assert.ok(zahlMarke(zelle(12), { b: 200, h: 100 }).b > m.b, 'two digits need a wider plate');
});

test('detailText adds the count of the cell when several zones share it', () => {
  const zonen = [zone(0, { rr: 1 }), zone(1, { rr: 2 }), zone(2, { art: 'release', lo: 90, hi: 90 })];
  const raster = rasterVon(zonen);
  assert.ok(detailText(zonen[1], raster).endsWith('RR 2 · 2 zones in this cell'), detailText(zonen[1], raster));
  assert.equal(detailText(zonen[2], raster), zonenText(zonen[2]), 'a cell of one zone adds nothing');
});

test('hoehen: the grid gives up the overflow first, then the wave; both keep a minimum', () => {
  assert.deepEqual(hoehen(0), { raster: 220, welle: 90 });
  assert.deepEqual(hoehen(-30), { raster: 220, welle: 90 });
  assert.deepEqual(hoehen(Number.NaN), { raster: 220, welle: 90 });
  assert.deepEqual(hoehen(60), { raster: 160, welle: 90 }, 'the wave keeps its height while the grid can give');
  assert.deepEqual(hoehen(160), { raster: 60, welle: 90 }, 'the grid is at its minimum, exactly');
  assert.deepEqual(hoehen(180), { raster: 60, welle: 70 }, 'then the wave gives');
  assert.deepEqual(hoehen(500), { raster: 60, welle: 50 });
});
