// Tempo map task 5: the one beat-to-seconds conversion (public/production/tempo_map.js) against the closed form of the core clock
// (clock.cpp Karte::rampe). The pinned numbers below were computed outside the module with the core's own steps (sample-rounded segment starts).
// The reference file the core test of task 1 writes (djk/core/tests/daten/tempo_karte_referenz.json) is not part of this tree yet: the
// reference test below runs only when the file is there and says so when it is not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { TEMPO_KARTE_MAX, tempoSegmente, beatZuSek, sekZuBeat, bpmBei, dauerSek, tempoWechselIn, rampeEnde } from '../public/production/tempo_map.js';

const RATE = 48000;
const KARTE = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 16 }, { beat: 128, bpm: 160, rampe_beats: 8 }];
const PIN = [[0, 0], [64, 32], [65, 32.46153846153846], [96, 45.74725274725289], [112, 53.74725320512821], [128, 63.34725320512737],
  [136, 67.03956015779093], [160, 76.03956015779093], [176, 82.03956015779093]];

test('the limit is 31 entries (two segments each fit the core card of 64)', () => {
  assert.equal(TEMPO_KARTE_MAX, 31);
});

test('beatZuSek follows the closed form of the core within one sample', () => {
  for (const [b, s] of PIN) assert.ok(Math.abs(beatZuSek(KARTE, 120, b) * RATE - s * RATE) <= 1, `beat ${b}`);
});

test('a step of one beat at 64 from 120 to 140: beat 65 sits at 32 s + 60/130 s', () => {
  assert.ok(Math.abs(beatZuSek([{ beat: 64, bpm: 140 }], 120, 65) - (32 + 60 / 130)) < 1e-6);
});

test('sekZuBeat inverts beatZuSek within 1e-9 over 0..400', () => {
  for (let b = 0; b <= 400; b += 0.37) assert.ok(Math.abs(sekZuBeat(KARTE, 120, beatZuSek(KARTE, 120, b)) - b) < 1e-9, `beat ${b}`);
});

test('bpmBei at the probes', () => {
  const w = (b) => bpmBei(KARTE, 120, b);
  assert.equal(w(0), 120);
  assert.equal(w(64), 120);
  assert.ok(Math.abs(w(64.5) - 130) < 0.5, 'halfway up the step');
  assert.equal(Math.round(w(65) * 1e6) / 1e6, 140);
  assert.ok(Math.abs(w(96) - 140) < 1e-3);
  assert.ok(w(104) > 100 && w(104) < 140, 'inside the ramp');
  assert.ok(Math.abs(w(112) - 100) < 1e-3, 'the ramp ends at 112');
  assert.ok(Math.abs(w(128) - 100) < 1e-3);
  assert.equal(Math.round(w(160) * 1e6) / 1e6, 160);
  assert.equal(Math.round(w(176) * 1e6) / 1e6, 160);
});

test('dauerSek is the difference of the conversions', () => {
  assert.ok(Math.abs(dauerSek(KARTE, 120, 60, 100) - (beatZuSek(KARTE, 120, 100) - beatZuSek(KARTE, 120, 60))) < 1e-9);
});

test('two segments per ramp, the first at the base tempo', () => {
  const s = tempoSegmente(KARTE, 120);
  assert.equal(s.length, 1 + 2 * KARTE.length);
  assert.equal(s[0].bpm0, 120);
  assert.deepEqual(tempoSegmente([], 120).length, 1);
});

test('without a map every function is the old expression, literally', () => {
  for (let i = 0; i < 1000; i++) {
    const b = Math.random() * 500, c = b + Math.random() * 100, bpm = 60 + Math.random() * 140;
    for (const k of [undefined, null, []]) {
      assert.ok(beatZuSek(k, bpm, b) === b * 60 / bpm);
      assert.ok(sekZuBeat(k, bpm, b) === b * bpm / 60);
      assert.ok(bpmBei(k, bpm, b) === bpm);
      assert.ok(dauerSek(k, bpm, b, c) === (c - b) * 60 / bpm);
    }
  }
});

test('tempoWechselIn: the first entry whose [beat, end) meets (von, bis); touching is not inside', () => {
  assert.equal(tempoWechselIn(KARTE, 0, 64), null, 'bis at the entry beat touches');
  assert.equal(tempoWechselIn(KARTE, 65, 96), null, 'von at the end of the step, bis at the next entry');
  assert.equal(tempoWechselIn(KARTE, 0, 64.5), KARTE[0]);
  assert.equal(tempoWechselIn(KARTE, 64.5, 70), KARTE[0]);
  assert.equal(tempoWechselIn(KARTE, 100, 101), KARTE[1]);
  assert.equal(tempoWechselIn(KARTE, 111, 200), KARTE[1], 'the first of several');
  assert.equal(tempoWechselIn(KARTE, 112, 113), null, 'von at the end of a ramp touches it');
  assert.equal(tempoWechselIn(KARTE, 136, 500), null, 'after the last ramp');
  assert.equal(tempoWechselIn(undefined, 0, 500), null);
  assert.equal(tempoWechselIn([], 0, 500), null);
});

test('rampeEnde: absent rampe_beats means a step of one beat', () => {
  assert.equal(rampeEnde({ beat: 64, bpm: 140 }), 65);
  assert.equal(rampeEnde({ beat: 96, bpm: 100, rampe_beats: 16 }), 112);
});

const REF = new URL('../../core/tests/daten/tempo_karte_referenz.json', import.meta.url);
test('reference file of the core test (task 1): every probe within one sample', { skip: existsSync(REF) ? false : 'reference file not in this tree yet (task 1 writes it): OPEN' }, () => {
  const ref = JSON.parse(readFileSync(REF, 'utf8'));
  // Shape fixed by task 1: {"basis_bpm":120,"punkte":[{beat,bpm,rampe_beats?}],"proben":[[beat,sample],...]}
  assert.equal(typeof ref.basis_bpm, 'number', 'basis_bpm');
  assert.ok(Array.isArray(ref.punkte) && ref.punkte.length > 0, 'punkte');
  assert.ok(Array.isArray(ref.proben) && ref.proben.length > 0, 'proben');
  for (const p of ref.proben) {
    assert.ok(Array.isArray(p) && p.length === 2 && p.every(Number.isFinite), `probe is a [beat, sample] pair: ${JSON.stringify(p)}`);
    const [b, s] = p;
    assert.ok(Math.abs(beatZuSek(ref.punkte, ref.basis_bpm, b) * RATE - s) <= 1, `beat ${b}`);
  }
});
