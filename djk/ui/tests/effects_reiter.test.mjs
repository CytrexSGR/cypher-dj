// EFFECTS: the stored channel choice (FX_REITER, reiterWahl) and the pure markup the MASTER card's windows build on (bus strip, limiter reading).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FX_REITER, reiterWahl } from '../public/effects_reiter.js';
import { busStreifenHtml, masterLimiterLesung, BUS_KANAELE } from '../public/effects.js';
import { FX_KANAELE } from '../public/live_kanaele.js';

test('FX_REITER: the place strips only; no master, sends, bus or stream entry', () => {
  assert.equal(FX_REITER.length, 9);
  assert.deepEqual(FX_REITER.map((r) => r.id), FX_KANAELE.map(([k]) => k));
  assert.deepEqual(FX_REITER.map((r) => r.text), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'L']);
});

test('reiterWahl: a stored id of the list, else the default (container A)', () => {
  assert.equal(reiterWahl('pad/1'), 'pad/1');
  for (const alt of ['sends', 'bus', 'master']) assert.equal(reiterWahl(alt), 'deck/1', `${alt} of the former tab row falls back`);
  assert.equal(reiterWahl('erz/3'), 'deck/1', 'a stream is no tab any more');
  assert.equal(reiterWahl(null), 'deck/1');
  assert.equal(reiterWahl(''), 'deck/1');
});

test('wiring (text check): the master insert knobs follow /e/regler, the LIMITER meter follows /zustand/arr', () => {
  const strom = readFileSync(new URL('../public/stream.js', import.meta.url), 'utf8');
  assert.ok(/if \(\/\^master\\\/bk\\\/\/\.test\(f\.pfad\)\) zeigeSendKnobs\(\);/.test(strom), 'master/bk echo refreshes the knob row');
  assert.ok(/if \(a === '\/zustand\/arr'\) \{ merkeArr\(f\); zeigeMasterLimiter\(f\); \}/.test(strom), 'limiter_db of /zustand/arr drives the meter');
});

test('masterLimiterLesung: reduction >= 0 from limiter_db <= 0; missing, text and NaN give no reading', () => {
  assert.equal(masterLimiterLesung({ limiter_db: -3.5 }), 3.5);
  assert.equal(masterLimiterLesung({ limiter_db: 0 }), 0);
  assert.equal(masterLimiterLesung({ limiter_db: 0.4 }), 0, 'never negative');
  for (const x of [{}, null, undefined, { limiter_db: '-3' }, { limiter_db: NaN }, { limiter_db: Infinity }]) assert.equal(masterLimiterLesung(x), null, JSON.stringify(x));
});

test('BUS panel: multiband, limiter (switch, ceiling, release, meter, reason) and utility on every bus, as before', () => {
  for (const k of BUS_KANAELE) {
    const html = busStreifenHtml(k, 'x');
    for (const f of ['lim/an', 'lim/decke', 'lim/abklingen', 'mb/an', 'util/dc', 'mb/grenze_tief']) assert.ok(html.includes(`data-werk-pfad="${k}/${f}"`), `${k} ${f}`);
    assert.ok(html.includes(`data-messer="${k}|lim_db"`) && html.includes('lim-grund'), `${k} limiter meter and reason`);
  }
});
