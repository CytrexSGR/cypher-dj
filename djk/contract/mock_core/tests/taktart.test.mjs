// node --test tests/taktart.test.mjs: time signature phase 2 in the stand-in core (/k/taktart, INTERFACES §4.2). The core counts bars of n beats
// (2 to 12) instead of 4. Golden part: the 4/4 numbers (/takt stream with a tempo ramp, start quant 2, count-in entry, take inside a running transport) were
// recorded on the code BEFORE /k/taktart existed (tests/daten/taktart_4_mock.json). Rewrite only on a deliberate change: CDJ_TAKTART_SCHREIBE=1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fahre } from '../sequences_fast.mjs';
import { arbeitsbestand, sende, erwarte, q, S } from './help.mjs';

const N = (v) => (typeof v === 'bigint' ? Number(v) : v);
const aufnahmeCfg = (n) => ({ arbeitsbestand: arbeitsbestand(), arr_ordner: fs.mkdtempSync(path.join(os.tmpdir(), `attrappe-taktart${n}-`)) });
const nichts = (bis) => erwarte(bis, ['/nie']);
const ohneNie = (r) => r.fehler.filter((f) => !f.includes('"/nie"'));
const laden = (id, nr) => ['/k/arr/laden', 'hsi', id, 'andreas', nr];
const astart = (id, startBeat = 0, quant = 0) => ['/k/arr/start', 'hsdi', id, 'andreas', startBeat, quant];
const astopp = (id) => ['/k/arr/stopp', 'hsi', id, 'andreas', 0];
const spur = (id, nr, scharf, eingang) => ['/k/rec/spur', 'hsiiiii', id, 'andreas', nr, scharf, eingang, 0, 1];
const rstart = (id, kennung, vorzaehler = 0) => ['/k/rec/start', 'hsiiii', id, 'andreas', kennung, 0, 0, vorzaehler];
const taktart = (id, beats, quelle = 'andreas') => ['/k/taktart', 'hsi', id, quelle, beats];
const quitt = (r, id, status) => r.log.find((m) => m.adresse === '/q' && N(m.werte[0]) === id && N(m.werte[2]) === status);
const takte = (r) => r.log.filter((m) => m.adresse === '/takt').map((m) => [N(m.werte[0]), N(m.werte[1]), N(m.werte[2]), N(m.werte[3]), Math.round(m.werte[4] * 1e6) / 1e6]);

// the 4/4 scenarios; with `taktartVorweg` a /k/taktart 4 precedes them (an explicit 4 must change nothing either)
function szenarien(vorweg) {
  const v = vorweg ? [sende(100, taktart(90, 4))] : [];
  const cfg = () => aufnahmeCfg('g');
  const a = fahre([...v, sende(2000, ['/k/tempo/rampe', 'hsddd', 1, 'andreas', 20, 150, 16]), nichts(S(260))], { cfg: { arbeitsbestand: arbeitsbestand() } });
  const bStart = fahre([...v, sende(0, laden(1, 1)), sende(S(5.3), astart(2, 1.5, 2)), sende(S(30), astopp(3)), nichts(S(32))], { cfg: cfg() });
  const lauf = (vorzaehler, id0) => fahre([...v, sende(0, laden(1, 1)), sende(300, spur(2, 3, 1, 11)), sende(2100, rstart(3, 7, vorzaehler)), sende(3100, astart(4)),
    sende(S(14), astopp(5)), nichts(S(16))], { cfg: aufnahmeCfg(id0) });
  const c0 = lauf(0, 'c0'), c1 = lauf(1, 'c1'), c2 = lauf(2, 'c2');
  const d = fahre([...v, sende(0, laden(1, 1)), sende(300, spur(2, 3, 1, 11)), sende(2100, astart(3)), sende(S(5.3), rstart(4, 7, 0)),
    sende(S(14), ['/k/rec/stopp', 'hs', 5, 'andreas']), nichts(S(16))], { cfg: cfg() });
  for (const r of [a, bStart, c0, c1, c2, d]) assert.deepEqual(ohneNie(r), [], ohneNie(r).join('\n'));
  const e = (r, id, st) => N(quitt(r, id, st).werte[3]);
  return {
    takte: takte(a),
    start_quant2: { einsatz: e(bStart, 2, 2), ursprung: bStart.kern.arr.ursprung },
    vorzaehler: [e(c0, 3, 2), e(c1, 3, 2), e(c2, 3, 2)],
    laufend: { start: e(d, 4, 2), beat: quitt(d, 4, 2).werte[4] },
  };
}
const GOLDEN = new URL('./daten/taktart_4_mock.json', import.meta.url);

test('taktart golden: the 4/4 numbers of the stand-in core are unchanged (recorded before /k/taktart existed)', () => {
  const ist = szenarien(false);
  if (process.env.CDJ_TAKTART_SCHREIBE === '1') { fs.writeFileSync(GOLDEN, JSON.stringify(ist, null, 1) + '\n'); return; }
  assert.deepEqual(ist, JSON.parse(fs.readFileSync(GOLDEN, 'utf8')));
});

test('taktart golden: an explicit /k/taktart 4 first changes nothing (same numbers as without it)', () => {
  assert.deepEqual(szenarien(true), JSON.parse(fs.readFileSync(GOLDEN, 'utf8')));
});

test('taktart: /k/taktart 3 at beat 12.3 gives the next /takt at beat 15 (bar 6), then every 3 beats; a phrase is 8 bars', () => {
  const r = fahre([sende(S(12.3), taktart(1, 3)), nichts(S(80))], { cfg: { arbeitsbestand: arbeitsbestand() } });
  assert.deepEqual(ohneNie(r), [], ohneNie(r).join('\n'));
  const t = takte(r).filter((x) => x[3] >= 12.3);
  assert.deepEqual(t.slice(0, 3).map((x) => [x[0], x[3]]), [[6, 15], [7, 18], [8, 21]]);
  assert.deepEqual(takte(r).find((x) => x[3] === 12).slice(0, 2), [4, 1], 'the bar before the change is a 4/4 bar (beat 12, bar 4)');
  const p = t.filter((x) => x[1] !== t[0][1]);
  assert.ok(p.length > 0, 'the phrase number moves on');
  const andern = t.find((x, i) => i > 0 && x[1] !== t[i - 1][1]);
  assert.equal(andern[0] % 8, 1, `the phrase changes on bar 8k+1, here bar ${andern[0]}`);
  assert.equal(andern[3] % 24, 0, 'every 24 beats (8 bars of 3) in 3/4');
  const q1 = quitt(r, 1, 1), q3 = quitt(r, 1, 3);
  assert.ok(q1 && q3 && !quitt(r, 1, 6), 'receipts 1 and 3, no refusal');
});

test('taktart: 12 gives phrases of 96 beats', () => {
  const r = fahre([sende(100, taktart(1, 12)), nichts(S(260))], { cfg: { arbeitsbestand: arbeitsbestand() } });
  const t = takte(r);
  const w = t.filter((x, i) => i > 0 && x[1] !== t[i - 1][1]);
  assert.deepEqual(w.map((x) => x[3]), [96, 192]);
});

test('taktart: 1, 13 and 0 are refused with 6 ausserhalb_bereich and the meter stays; a real number is a type error', () => {
  for (const [id, n] of [[1, 1], [2, 13], [3, 0], [4, -3]]) {
    const r = fahre([sende(100, taktart(id, 3)), sende(S(1), taktart(id + 10, n)), nichts(S(30))], { cfg: { arbeitsbestand: arbeitsbestand() } });
    const q6 = quitt(r, id + 10, 6);
    assert.ok(q6, `beats ${n}: refused`);
    assert.equal(q6.werte[5], 'ausserhalb_bereich');
    assert.ok(takte(r).slice(-3).every((x) => x[3] % 3 === 0), `beats ${n}: the meter 3 stays`);
  }
  const r = fahre([sende(100, ['/k/taktart', 'hsd', 5, 'andreas', 3.5]), nichts(S(10))], { cfg: { arbeitsbestand: arbeitsbestand() } });
  assert.ok(r.log.some((m) => m.adresse === '/e/protokollfehler' && m.werte[1] === 'falsche_typen'), '3.5 does not even fit the type tag');
});

test('taktart: Stop Cypher does not refuse it, /k/set/neu does not reset it, a restarted core counts 4 again', () => {
  const r = fahre([sende(100, ['/k/ki/stopp', 'hs', 9, 'leitstand']), sende(200, taktart(1, 3, 'cypher')), sende(S(20), setNeuSchritt(2)), nichts(S(60))],
    { cfg: { arbeitsbestand: arbeitsbestand() } });
  assert.ok(quitt(r, 1, 3) && !quitt(r, 1, 6), 'cypher in the AI stop may still sync the meter');
  assert.ok(takte(r).slice(-5).every((x) => x[3] % 3 === 0), 'after /k/set/neu the meter is still 3');
  const n = fahre([sende(100, taktart(1, 3)), { t: 'neustart', sample: S(10), pause_samples: 9600 }, nichts(S(60))], { cfg: { arbeitsbestand: arbeitsbestand() } });
  const nach = takte(n).filter((x) => N(x[2]) > S(11));
  assert.ok(nach.length > 3 && nach.every((x) => x[3] % 4 === 0), 'the restarted core counts 4 until the page server sends it again');
});
const setNeuSchritt = (id) => ['/k/set/neu', 'hsd', id, 'leitstand', 128];

test('taktart: the arrangement quant 2 lands on start_beat + 3k, the count-in of 1 bar is 3 beats, a take inside a running transport starts at the next multiple of 3', () => {
  const cfgA = (c) => aufnahmeCfg(c);
  const a = fahre([sende(100, taktart(7, 3)), sende(0, laden(1, 1)), sende(S(5.3), astart(2, 1.5, 2)), sende(S(30), astopp(3)), nichts(S(32))], { cfg: cfgA('a') });
  const e = N(quitt(a, 2, 2).werte[3]);
  const kb = (e / 48000) * 128 / 60;
  assert.ok(Math.abs((kb - 1.5) / 3 - Math.round((kb - 1.5) / 3)) < 1e-3, `entry at beat ${kb}: 1.5 + 3k`);
  const lauf = (vorzaehler, c) => fahre([sende(100, taktart(7, 3)), sende(0, laden(1, 1)), sende(300, spur(2, 3, 1, 11)), sende(2100, rstart(3, 7, vorzaehler)), sende(3100, astart(4)),
    sende(S(14), astopp(5)), nichts(S(16))], { cfg: cfgA(c) });
  const c0 = lauf(0, 'c0'), c1 = lauf(1, 'c1'), c2 = lauf(2, 'c2');
  const ent = (r) => N(quitt(r, 3, 2).werte[3]);
  assert.ok(Math.abs(ent(c1) - ent(c0) - S(3)) <= 1, 'count-in of 1 bar = 3 beats');
  assert.ok(Math.abs(ent(c2) - ent(c0) - S(6)) <= 1, 'count-in of 2 bars = 6 beats');
  const d = fahre([sende(100, taktart(7, 3)), sende(0, laden(1, 1)), sende(300, spur(2, 3, 1, 11)), sende(2100, astart(3)), sende(S(10.1), rstart(4, 7, 0)),
    sende(S(20), ['/k/rec/stopp', 'hs', 5, 'andreas']), nichts(S(22))], { cfg: cfgA('d') });
  assert.equal(quitt(d, 4, 2).werte[4], 12, 'REC at 10.1 starts at project beat 12 (next multiple of 3)');
});

test('taktart: contract lists (fx beats 3 and 14 yes, 13 no; loop REC 12 yes, 13 no)', () => {
  const osc = JSON.parse(fs.readFileSync(new URL('../../osc.json', import.meta.url), 'utf8'));
  const fx = osc.werte.fx_beats.zahlen;
  assert.ok(fx.includes(3) && fx.includes(14) && fx.includes(12) && !fx.includes(13) && fx.includes(0.25) && fx.at(-1) === 16);
  const adr = osc.adressen.find((a) => a.adresse === '/k/taktart');
  assert.deepEqual(adr.felder.find((f) => f.name === 'beats').bereich, [2, 12]);
});
