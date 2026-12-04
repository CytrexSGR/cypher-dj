// Instrument window: the zone wave draw module (pure columns, loop lines, length text). No DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wellenSpalten, loopLinien, laengeText, zeichneWelle } from '../public/werkbank/instrument_wave.js';

const rampe = (n) => ({ min: Array.from({ length: n }, (_, i) => -i / n), max: Array.from({ length: n }, (_, i) => i / n) });

test('2000 points into 400 px give 400 columns that merge five points each', () => {
  const sp = rampe(2000);
  const cols = wellenSpalten(sp, 400);
  assert.equal(cols.length, 400);
  cols.forEach((c, x) => {
    assert.equal(c.x, x);
    assert.equal(c.oben, Math.max(...sp.max.slice(x * 5, x * 5 + 5)));
    assert.equal(c.unten, Math.min(...sp.min.slice(x * 5, x * 5 + 5)));
  });
});

test('100 points into 400 px stretch to 400 columns', () => {
  const cols = wellenSpalten(rampe(100), 400);
  assert.equal(cols.length, 400);
  assert.equal(cols[0].oben, 0);
  assert.equal(cols[3].oben, 0);
  assert.equal(cols[4].oben, 0.01);
});

test('values are clamped to -1..1 and empty input gives no columns', () => {
  const cols = wellenSpalten({ min: [-3, -0.5], max: [0.5, 2] }, 2);
  assert.deepEqual(cols, [{ x: 0, oben: 0.5, unten: -1 }, { x: 1, oben: 1, unten: -0.5 }]);
  assert.deepEqual(wellenSpalten({ min: [], max: [] }, 400), []);
  assert.deepEqual(wellenSpalten(null, 400), []);
  assert.deepEqual(wellenSpalten(rampe(10), 0), []);
});

test('loop lines map zone frames to pixels', () => {
  assert.deepEqual(loopLinien([24000, 48000], 48000, 400), { x0: 200, x1: 400 });
  assert.equal(loopLinien(undefined, 48000, 400), null);
  assert.equal(loopLinien([5, 5], 48000, 400), null);
  assert.equal(loopLinien([0, 10], 0, 400), null);
});

test('the length shows seconds at 48 kHz with two decimals', () => {
  assert.equal(laengeText(60000), '1.25 s');
  assert.equal(laengeText(48000), '1.00 s');
});

test('zeichneWelle runs on a stub context', () => {
  const aufrufe = [];
  const g = new Proxy({}, { get: (_, k) => (...a) => { aufrufe.push(String(k)); }, set: () => true });
  zeichneWelle(g, { ...rampe(50), laenge: 60000 }, [100, 30000], 300, 80, 2);
  zeichneWelle(g, rampe(50), null, 300, 80, 1);
  assert.ok(aufrufe.includes('fillRect'));
});
