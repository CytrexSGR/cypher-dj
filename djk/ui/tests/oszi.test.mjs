// Oscilloscope: oszi() condenses the 1 ms envelope ring records of one channel (pure function, synthetic records).
import test from 'node:test';
import assert from 'node:assert/strict';
import { oszi } from '../ear.ts';

// One record per ms; amp(i) gives the peak, bands follow the peak (band 0 = sub, band 1 = low).
function reihe(n, amp, lowAmp = (i) => amp(i) * 0.5) {
  return Array.from({ length: n }, (_, i) => ({
    sample: i * 48, beat: i / 500, quell: NaN, band: [lowAmp(i), 0, 0, 0, 0, 0], k: 0, spitze: amp(i),
  }));
}
const db = (x) => 20 * Math.log10(x);
const endlich = (o) => {   // every number anywhere in the answer is finite (JSON would turn NaN/Infinity into null)
  if (typeof o === 'number') assert.ok(Number.isFinite(o));
  else if (o && typeof o === 'object') Object.values(o).forEach(endlich);
};

test('oszi: a known onset is found with time relative to the window end and its strength in dB', () => {
  // 2000 ms quiet (0.001), then loud (0.5) from ms 1000 on: end is ms 1999, so the onset sits near -1000 ms
  const r = oszi(reihe(2000, (i) => (i < 1000 ? 0.001 : 0.5)), { sek: 2, bpm: null });
  assert.equal(r.einsaetze.length, 1);
  assert.ok(Math.abs(r.einsaetze[0].t_ms - -1000) <= 20, `t_ms ${r.einsaetze[0].t_ms}`);
  assert.ok(Math.abs(r.einsaetze[0].db - db(500)) <= 3, `db ${r.einsaetze[0].db}`);
  assert.ok(Math.abs(r.spitze_db - db(0.5)) < 0.1);
  assert.ok(r.spitze_t_ms <= 0 && r.spitze_t_ms >= -1000);
  assert.equal(r.pumptiefe_db, null);   // no tempo
  assert.deepEqual(r.klick_verdacht, []);
  endlich(r);
});

test('oszi: a 6 dB duck on every beat gives a pump depth of about 6 dB, independent of the phase', () => {
  const bpm = 120;   // 500 ms per beat; duck to half amplitude for 100 ms at each beat start
  for (const phase of [0, 130, 333]) {
    const r = oszi(reihe(4000, (i) => (((i + phase) % 500) < 100 ? 0.25 : 0.5)), { sek: 4, bpm });
    assert.ok(Math.abs(r.pumptiefe_db - 6.02) < 0.5, `phase ${phase}: ${r.pumptiefe_db}`);
  }
  // steady tone: no pumping
  const still = oszi(reihe(4000, () => 0.5), { sek: 4, bpm });
  assert.ok(Math.abs(still.pumptiefe_db) < 0.1);
});

test('oszi: pump depth is null without tempo and null with less than one beat of data', () => {
  assert.equal(oszi(reihe(4000, () => 0.5), { sek: 4, bpm: 0 }).pumptiefe_db, null);
  assert.equal(oszi(reihe(300, () => 0.5), { sek: 1, bpm: 120 }).pumptiefe_db, null);
});

test('oszi: a single-ms jump over both neighbours is a click suspect, not an onset', () => {
  const r = oszi(reihe(1000, (i) => (i === 700 ? 0.9 : 0.05)), { sek: 1, bpm: null });
  assert.deepEqual(r.klick_verdacht, [-299]);
  assert.equal(r.einsaetze.length, 0);
  // a plain step is no click
  assert.deepEqual(oszi(reihe(1000, (i) => (i < 500 ? 0.01 : 0.5)), { sek: 1, bpm: null }).klick_verdacht, []);
  // the threshold is named and settable
  assert.deepEqual(oszi(reihe(1000, (i) => (i === 700 ? 0.1 : 0.05)), { sek: 1, bpm: null, klickSchwelleDb: 3 }).klick_verdacht, [-299]);
  assert.deepEqual(oszi(reihe(1000, (i) => (i === 700 ? 0.1 : 0.05)), { sek: 1, bpm: null }).klick_verdacht, []);
});

test('oszi: the envelope has at most 600 points with min and max, short peaks survive', () => {
  const r = oszi(reihe(15000, (i) => (i === 7777 ? 0.9 : 0.01)), { sek: 15, bpm: null });
  assert.ok(r.huellkurve_max_db.length <= 600 && r.huellkurve_max_db.length > 100);
  assert.equal(r.huellkurve_min_db.length, r.huellkurve_max_db.length);
  assert.ok(Math.max(...r.huellkurve_max_db) > db(0.9) - 0.2);
  assert.ok(r.huellkurve_min_db.every((v, i) => v <= r.huellkurve_max_db[i]));
  assert.ok(r.ms_je_punkt >= 25);
});

test('oszi: silence and empty input give clean zero values', () => {
  for (const eingabe of [reihe(1000, () => 0, () => 0), []]) {
    const r = oszi(eingabe, { sek: 1, bpm: 120 });
    assert.equal(r.spitze_db, -200);
    assert.equal(r.rms_db, -200);
    assert.deepEqual(r.einsaetze, []);
    assert.deepEqual(r.klick_verdacht, []);
    assert.ok(r.pumptiefe_db === null || r.pumptiefe_db === 0);
    endlich(r);
    JSON.parse(JSON.stringify(r));
    for (const [k, v] of Object.entries(r)) if (typeof v === 'number') assert.ok(Number.isFinite(v), k);
  }
  assert.equal(oszi([], { sek: 1, bpm: null }).n, 0);
});

test('oszi: fewer records than requested use what is there and say so', () => {
  const r = oszi(reihe(500, () => 0.5), { sek: 5, bpm: null });
  assert.equal(r.n, 500);
  assert.equal(r.angefragt_ms, 5000);
  assert.equal(r.verfuegbar_ms, 500);
  assert.equal(r.vollstaendig, false);
  assert.equal(oszi(reihe(5000, () => 0.5), { sek: 5, bpm: null }).vollstaendig, true);
  // more records than requested: only the last ones count
  const j = oszi(reihe(3000, (i) => (i < 1000 ? 0.9 : 0.1)), { sek: 1, bpm: null });
  assert.ok(Math.abs(j.spitze_db - db(0.1)) < 0.1);
});

test('oszi: min_pos is the phase inside the beat of the master clock, the same whatever moment the window ends at', () => {
  // dip at 200..300 ms of every 500 ms beat; the windows end at different moments of the beat
  for (const ende of [4000, 4130, 4290, 4470]) {
    const alle = reihe(ende, (i) => ((i % 500) >= 200 && (i % 500) < 300 ? 0.125 : 0.5));
    const r = oszi(alle, { sek: 4, bpm: 120 });
    assert.ok(r.pump_je_schlag.length >= 6, `end ${ende}: ${r.pump_je_schlag.length} beats`);
    for (const b of r.pump_je_schlag) {
      assert.ok(b.min_pos >= 0.4 && b.min_pos <= 0.6, `end ${ende} beat ${b.schlag} min at ${b.min_pos}`);
      assert.ok(Math.abs(b.tiefe_db - 12.04) < 0.8);
    }
  }
});

test('oszi: pump per beat lists the dip in dB and where in the beat the minimum sits (oldest beat first)', () => {
  const r = oszi(reihe(4000, (i) => ((i % 500) >= 200 && (i % 500) < 300 ? 0.125 : 0.5)), { sek: 4, bpm: 120 });
  assert.equal(r.pump_je_schlag.length, 8);
  r.pump_je_schlag.forEach((b, k) => {
    assert.equal(b.schlag, k + 1);
    assert.ok(Math.abs(b.tiefe_db - 12.04) < 0.8, `beat ${b.schlag}: ${b.tiefe_db}`);
    assert.ok(b.min_pos >= 0.4 && b.min_pos <= 0.6, `beat ${b.schlag} min at ${b.min_pos}`);
  });
  endlich(r);
  // no tempo, less than one beat, or silent beats: empty list
  assert.deepEqual(oszi(reihe(4000, () => 0.5), { sek: 4, bpm: null }).pump_je_schlag, []);
  assert.deepEqual(oszi(reihe(4000, () => 0.0001), { sek: 4, bpm: 120 }).pump_je_schlag, []);
});

// ---- W27 A1: the onset detector dates fast hits (no fixed pause; it follows the level) ----
// Hits as an envelope: each hit jumps to `a` (after a linear attack of `att` ms) and decays with `tau` ms; tails of neighbours add up.
function treffer(n, zeiten, { tau = 20, a = 0.3, att = 0, boden = 0.0005 } = {}) {
  return reihe(n, (i) => {
    let v = boden;
    for (const t of zeiten) if (i >= t) { const d = i - t; v += a * (d < att ? d / att : 1) * Math.exp(-Math.max(0, d - att) / tau); }
    return v;
  });
}
const datum = (r) => r.einsaetze.map((e) => r.n - 1 + e.t_ms);   // onset dates as record index (ms from the window start)
// every hit has exactly one onset, dated within `tol` ms of the hit
function trifft(r, zeiten, tol, was) {
  const d = datum(r);
  assert.equal(d.length, zeiten.length, `${was}: ${d.length} onsets for ${zeiten.length} hits: ${d.slice(0, 12)}`);
  d.forEach((x, k) => assert.ok(Math.abs(x - zeiten[k]) <= tol, `${was}: hit ${k} at ${zeiten[k]} dated ${x}`));
}
const sechzehntel = (bpm, von = 200, bis = 5000, swing = 0) => {
  const s = 60000 / bpm / 4, z = [];
  for (let k = 0, t = von; t < bis; k++, t = von + k * s) z.push(Math.round(t + (k % 2 ? swing * s : 0)));
  return z;
};

test('oszi: straight 16ths at 126, 150, 174 and 200 BPM each give one onset per hit, dated within 2 ms', () => {
  for (const bpm of [126, 150, 174, 200]) {
    const z = sechzehntel(bpm);
    trifft(oszi(treffer(5200, z), { sek: 5.2, bpm: null }), z, 2, `${bpm} BPM`);
  }
});

test('oszi: hits on the tail of the one before are found while the tail has fallen 6 dB or more between them', () => {
  for (const tau of [10, 30, 60]) for (const bpm of [126, 200]) {
    const z = sechzehntel(bpm);
    trifft(oszi(treffer(5200, z, { tau }), { sek: 5.2, bpm: null }), z, 2, `tau ${tau} ms at ${bpm} BPM`);
  }
  // a tail that stays within 6 dB of the next hit hides it: the limit of an envelope detector, not a pause
  const z = sechzehntel(200);
  assert.ok(oszi(treffer(5200, z, { tau: 100 }), { sek: 5.2, bpm: null }).einsaetze.length < z.length / 2);
});

test('oszi: swung 16ths and 8th triplets are dated too', () => {
  const sw = sechzehntel(126, 200, 5000, 0.25);
  trifft(oszi(treffer(5200, sw), { sek: 5.2, bpm: null }), sw, 2, 'swung 126');
  const sw174 = sechzehntel(174, 200, 5000, 0.25);
  trifft(oszi(treffer(5200, sw174), { sek: 5.2, bpm: null }), sw174, 2, 'swung 174');
  const tri = []; for (let t = 200; t < 5000; t += 1000 / 6) tri.push(Math.round(t));
  trifft(oszi(treffer(5200, tri), { sek: 5.2, bpm: null }), tri, 2, 'triplets');
});

test('oszi: a flam of 30 ms stays one onset, a pair 60 ms apart is two', () => {
  for (let phase = 0; phase < 10; ++phase) {   // the 10 ms blocks make the result depend on where the hit falls in a block: every phase must give one onset
    const flam = []; for (let t = 200 + phase; t < 4800; t += 500) flam.push(t, t + 30);
    const e = datum(oszi(treffer(5200, flam, { tau: 10 }), { sek: 5.2, bpm: null }));
    assert.equal(e.length, flam.length / 2, `phase ${phase}: ${e}`);
  }
  const paar = []; for (let t = 200; t < 4800; t += 500) paar.push(t, t + 60);
  trifft(oszi(treffer(5200, paar, { tau: 10 }), { sek: 5.2, bpm: null }), paar, 2, 'pairs 60 ms apart');
});

test('oszi: a long attack ramp is one onset, a slow swell of a pad is none', () => {
  for (const att of [5, 20, 35]) {
    const z = [300, 1300, 2300];
    trifft(oszi(treffer(3000, z, { tau: 200, att }), { sek: 3, bpm: null }), z, att + 10, `attack ${att} ms`);
  }
  // 0.0005 -> 0.3 over 4 s is 55 dB: 0.7 dB per 50 ms
  const swell = oszi(reihe(4000, (i) => 0.0005 * (600 ** (i / 4000))), { sek: 4, bpm: null });
  assert.deepEqual(swell.einsaetze, []);
});

test('oszi: an onset needs the quiet reference after the peak of the last one (a bump on a steady tone is none)', () => {
  const z = [200];
  const r = oszi(reihe(3000, (i) => (i < 200 ? 0.0005 : 0.3 * (1 + 0.15 * Math.sin(i / 40)))), { sek: 3, bpm: null });
  assert.equal(r.einsaetze.length, 1, JSON.stringify(r.einsaetze));
  trifft(r, z, 2, 'steady tone');
});
