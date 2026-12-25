// Settings plan task 7 (D11): "music sounds" as one pure function; every witness alone, the -60 dBFS threshold.
import test from 'node:test';
import assert from 'node:assert/strict';
import { musikKlingt, KLANG_SCHWELLE_DB, KLANG_FENSTER_MS } from '../musik_klingt.ts';

const still = { decksOderArr: false, stromSpielt: false, seqSpielt: false, masterSpitzeDb2s: null };

test('silence: no witness, no master reading', () => {
  assert.equal(musikKlingt(still), false);
});

test('each witness alone makes music sound', () => {
  assert.equal(musikKlingt({ ...still, decksOderArr: true }), true);
  assert.equal(musikKlingt({ ...still, stromSpielt: true }), true);
  assert.equal(musikKlingt({ ...still, seqSpielt: true }), true);
});

test('master peak: -59.9 sounds, -60.1 and -60 do not, null does not, NaN does not', () => {
  assert.equal(musikKlingt({ ...still, masterSpitzeDb2s: -59.9 }), true);
  assert.equal(musikKlingt({ ...still, masterSpitzeDb2s: -60.1 }), false);
  assert.equal(musikKlingt({ ...still, masterSpitzeDb2s: -60 }), false);
  assert.equal(musikKlingt({ ...still, masterSpitzeDb2s: null }), false);
  assert.equal(musikKlingt({ ...still, masterSpitzeDb2s: Number.NaN }), false);
  assert.equal(musikKlingt({ ...still, masterSpitzeDb2s: -200 }), false);
});

test('constants: threshold -60 dBFS over 2000 ms', () => {
  assert.equal(KLANG_SCHWELLE_DB, -60);
  assert.equal(KLANG_FENSTER_MS, 2000);
});

// the witness the Oberflaeche builds (areas/live/instrument_host.ts), on a stand-in for `this`
import { klangZeuge, klingt } from '../areas/live/instrument_host.ts';
const falsch = (x = {}) => ({
  seqPlaetzeOffen: () => ({ seq: new Set(), geladen: new Set() }), deckStand: () => null, seqRampeLaeuft: () => false, musikLaeuft: () => false,
  gewissen: { material: () => [{ strom: 1, spielt: false }] }, pegelPuffer: { lies: () => ({}) }, ...x,
});

test('klangZeuge: silent studio, then each source reports through the witness', () => {
  const o = falsch();
  assert.deepEqual(klangZeuge.call(o), still);
  o.klangZeuge = klangZeuge; assert.equal(klingt.call(o), false);
  assert.equal(klangZeuge.call(falsch({ musikLaeuft: () => true })).decksOderArr, true);
  assert.equal(klangZeuge.call(falsch({ gewissen: { material: () => [{ spielt: false }, { spielt: true }] } })).stromSpielt, true);
  assert.equal(klangZeuge.call(falsch({ seqPlaetzeOffen: () => ({ seq: new Set([2]), geladen: new Set([2]) }), deckStand: () => ({ z: { status: 2 } }) })).seqSpielt, true);
  assert.equal(klangZeuge.call(falsch({ seqPlaetzeOffen: () => ({ seq: new Set([2]), geladen: new Set() }), seqRampeLaeuft: () => true })).seqSpielt, true);
  assert.equal(klangZeuge.call(falsch({ seqPlaetzeOffen: () => ({ seq: new Set([2]), geladen: new Set([2]) }), deckStand: () => ({ z: { status: 1 } }) })).seqSpielt, false);
});

test('klangZeuge: the master peak of the last 2 s from the unthrottled buffer; klingt judges it', () => {
  let sek = 0;
  const o = falsch({ pegelPuffer: { lies: (s) => { sek = s; return { master: { n: 3, max_db: -40, median_db: -45 } }; } } });
  assert.equal(klangZeuge.call(o).masterSpitzeDb2s, -40);
  assert.equal(sek, 2);
  o.klangZeuge = klangZeuge;
  assert.equal(klingt.call(o), true);
  assert.equal(klangZeuge.call(falsch({ pegelPuffer: { lies: () => ({ master: { n: 1, max_db: -200, median_db: null } }) } })).masterSpitzeDb2s, -200);
});

// the ramps of places 3 and 4 are keyed by their strips pad/1 and pad/2
import { seqRampeLaeuft } from '../areas/live/controls.ts';
test('seqRampeLaeuft: a ramp of Cypher on the strip of place 3 counts', () => {
  const o = { seqPlaetzeOffen: () => ({ seq: new Set([3]) }), kern: { uhr: { beat: 10 } }, fahrtEnde: new Map([['pad/1/fader', [{ id: 1, ab: 12, dauer: 4 }]]]) };
  assert.equal(seqRampeLaeuft.call(o, 3), true);
});
