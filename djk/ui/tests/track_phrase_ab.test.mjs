// W26 N5: the symbolic anchors of spur and bogen. ab "takt" and "phrase" resolve at the moment of the call; "phrase+1" is the phrase bar after the next one.
// A refusal anker_vorbei names them. Real in-process page server, the core is a log, the clock is set by hand (128 BPM, 4 beats per bar):
// at beat 16 the next bar is bar 6 (beat 20), the next phrase bar is bar 9 (beat 32), the one after it bar 17 (beat 64).
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';   // the 2 s limit of the pattern check child is a load limit, not what these tests examine

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };
const F = [{ ziel: 'strom:2', ab_takt: 1, muster: 'silence' }];
const spur = (extra = {}) => ({ spur: { name: 'ph', fahrten: F }, probe: true, ...extra });
const BOGEN = { name: 'bph', takte: 4, schichten: [{ strom: 1, muster: 's("hh*8")', ab_takt: 1, name: 'hats' }] };

async function aufbau(t, versatz) {
  const s = await echterServer(t, 'ph', versatz);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  return s;
}

test('spur probe: ab phrase is bar 9, ab phrase+1 is bar 17, ab takt is bar 6', async (t) => {
  const s = await aufbau(t, 0);
  const wert = async (ab) => { const r = await s.post('/spur', spur({ ab }), CYPHER); assert.equal(r.code, 200, JSON.stringify(r.j)); return [r.j.anker_takt, r.j.anker_beat]; };
  assert.deepEqual(await wert('takt'), [6, 20]);
  assert.deepEqual(await wert('phrase'), [9, 32]);
  assert.deepEqual(await wert('phrase+1'), [17, 64]);
});

test('spur phrase+1 follows the clock: a bar later in the phrase moves nothing, the next phrase moves it by a phrase', async (t) => {
  const s = await aufbau(t, 1);
  s.o.kern.uhr = { beat: 31, bpm: 128, mono_ns: 0 };   // bar 8 is running, the lead pushes the earliest bar to 9 or later
  let r = await s.post('/spur', spur({ ab: 'phrase+1' }), CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.anker_takt, 17);
  s.o.kern.uhr = { beat: 32, bpm: 128, mono_ns: 0 };   // bar 9 begins: the next phrase bar is now 17, the one after it 25
  r = await s.post('/spur', spur({ ab: 'phrase+1' }), CYPHER);
  assert.equal(r.j.anker_takt, 25, JSON.stringify(r.j));
});

test('bogen probe takes the same anchors', async (t) => {
  const s = await aufbau(t, 2);
  const r = await s.post('/bogen', { ...BOGEN, ab: 'phrase+1', probe: true }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.anker_takt, r.j.anker_beat], [17, 64]);
});

test('an unknown ab is 400 ab and the text names phrase+1; ab with anker_takt stays ab_und_anker', async (t) => {
  const s = await aufbau(t, 3);
  let r = await s.post('/spur', spur({ ab: 'phrase+2' }), CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [400, 'ab']);
  assert.match(r.j.text, /takt, phrase or phrase\+1/);
  r = await s.post('/spur', spur({ ab: 'phrase+1', anker_takt: 20 }), CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [400, 'ab_und_anker']);
});

test('anker_vorbei names the symbolic anchors and the earliest bar', async (t) => {
  const s = await aufbau(t, 4);
  const r = await s.post('/spur', spur({ anker_takt: 5 }), CYPHER);
  assert.deepEqual([r.code, r.j.fehler, r.j.fruehester_takt], [409, 'anker_vorbei', 6], JSON.stringify(r.j));
  assert.match(r.j.text, /ab: "takt", "phrase" or "phrase\+1"/);
  assert.match(r.j.text, /at the moment of the call/);
});

test('the same refusal through bogen carries the same text', async (t) => {
  const s = await aufbau(t, 5);
  const r = await s.post('/bogen', { ...BOGEN, anker_takt: 5, probe: true }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [409, 'anker_vorbei'], JSON.stringify(r.j));
  assert.match(r.j.text, /phrase\+1/);
});
