// Tempo map task 5: server helpers on a project (project/tempo_rechnung.ts) and the two reason texts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hatKarte, clipBpm, renderBpm, dauerMs, langsamsteBpm, tempoWechselAb, stempelKarte } from '../project/tempo_rechnung.ts';
import { beatZuSek, bpmBei } from '../public/production/tempo_map.js';
import { GRUND_TEXT, grundText } from '../http/reasons.ts';

const KARTE = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 16 }];
const mit = { tempo_bpm: 120, tempo_karte: KARTE };
const ohne = { tempo_bpm: 120 };

test('hatKarte', () => {
  assert.equal(hatKarte(mit), true);
  assert.equal(hatKarte(ohne), false);
  assert.equal(hatKarte({ tempo_bpm: 120, tempo_karte: [] }), false);
});

test('without a map: the old expressions, literally', () => {
  for (const [a, b, bpm] of [[0, 8, 120], [3.3, 17.9, 127.5], [10, 10.1, 93]]) {
    const p = { tempo_bpm: bpm };
    assert.ok(dauerMs(p, a, b) === (b - a) * 60000 / bpm);
    assert.ok(renderBpm(p, a) === bpm);
    assert.ok(clipBpm(p, a) === bpm);
    assert.ok(langsamsteBpm(p) === bpm);
  }
  assert.equal(tempoWechselAb(ohne, 0), false);
  assert.deepEqual(stempelKarte(ohne), {});
});

test('with a map: tempo, duration and slowest tempo', () => {
  assert.equal(Math.round(renderBpm(mit, 0) * 1e6) / 1e6, 120);
  assert.equal(Math.round(renderBpm(mit, 80) * 1e6) / 1e6, 140);
  assert.ok(Math.abs(clipBpm(mit, 70) - 140) < 1e-6, 'a constant stretch');
  assert.ok(Math.abs(clipBpm(mit, 120) - bpmBei(KARTE, 120, 120)) < 1e-9);
  assert.ok(Math.abs(dauerMs(mit, 10, 100) - (beatZuSek(KARTE, 120, 100) - beatZuSek(KARTE, 120, 10)) * 1000) < 1e-6);
  assert.equal(langsamsteBpm(mit), 100);
  assert.equal(langsamsteBpm({ tempo_bpm: 90, tempo_karte: [{ beat: 8, bpm: 140 }] }), 90);
});

test('tempoWechselAb: any ramp ends after the beat', () => {
  assert.equal(tempoWechselAb(mit, 0), true);
  assert.equal(tempoWechselAb(mit, 111.9), true);
  assert.equal(tempoWechselAb(mit, 112), false, 'the last ramp ends at 112');
  assert.equal(tempoWechselAb(mit, 200), false);
});

test('stempelKarte spreads into a stamp only with a map', () => {
  assert.deepEqual({ a: 1, ...stempelKarte(ohne) }, { a: 1 });
  assert.deepEqual(stempelKarte(mit), { tempo_karte: KARTE });
});

test('reason texts tempo_karte and tempo_im_clip exist and say what to do', () => {
  for (const g of ['tempo_karte', 'tempo_im_clip']) {
    assert.equal(typeof GRUND_TEXT[g], 'string', g);
    assert.match(GRUND_TEXT[g], /^[A-Z][\x20-\x7e]{20,}$/, g);
    assert.equal(grundText(g), GRUND_TEXT[g]);
  }
});
