// W28 B3: the "highest fader" hint. A regler ramp to a stream fader, and the last fader target per stream of an arc, say when that stream would end as the highest
// stream fader by 3 dB or more while at least two other streams play. It uses the fader values the page server knows (stand.regler), with no level read.
// Real in-process page server, the core is a log, the clock is set by hand (128 BPM, 4 beats per bar).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { schreibeLebt } from '../../generator/src/pattern_state.mjs';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';
const CYPHER = { 'x-djk-quelle': 'cypher' };
const lebt = (muster, strom) => { fs.mkdirSync(`${muster}${strom}`, { recursive: true }); schreibeLebt(`${muster}${strom}`, { strom, ziel: 'x' }, Date.now()); };
const NOTE = 'note("c3 e3")';

// streams 1, 2, 3 play (a pattern each); their faders: 1 at -10, 2 at -9, 3 at -12
async function aufbau(t, versatz, fader = { 1: -10, 2: -9, 3: -12 }) {
  const s = await echterServer(t, 'hf', versatz);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  for (const n of [1, 2, 3]) {
    lebt(s.muster, n);
    const r = await s.post('/strudel', { text: NOTE, strom: n }, CYPHER);
    assert.equal(r.code, 200, JSON.stringify(r.j));
    s.o.stand.regler[`erz/${n}/fader`] = fader[n];
  }
  s.log.length = 0;
  return s;
}
const ramp = (s, strom, nach, takte = 2) => s.post('/regler', { pfad: `erz/${strom}/fader`, nach, takte }, CYPHER);

test('a ramp that ends as the highest stream fader by 3 dB or more: the hint names the stream, the level and the margin', async (t) => {
  const s = await aufbau(t, 40);
  const r = await ramp(s, 3, -4);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.hinweise, ['stream 3 ends as the highest fader at -4 dB, 5 dB above the next (stream 2 at -9 dB)']);
});

test('less than 3 dB above the next: no hint; exactly 3 dB: a hint; a set (no ramp) gives none', async (t) => {
  const s = await aufbau(t, 41);
  let r = await ramp(s, 3, -7);   // 2 dB above stream 2
  assert.ok(!('hinweise' in r.j), JSON.stringify(r.j));
  r = await ramp(s, 3, -6);   // 3 dB: queued behind the first ramp, the hint is about its target
  assert.match(r.j.hinweise[0], /stream 3 ends as the highest fader at -6 dB, 3 dB above the next/, JSON.stringify(r.j));
  const set = await s.post('/regler', { pfad: 'erz/1/fader', nach: -2, takte: 0 }, CYPHER);
  assert.equal(set.code, 200, JSON.stringify(set.j));
  assert.ok(!(set.j.hinweise ?? []).some((h) => /highest fader/.test(h)), JSON.stringify(set.j));
});

test('fewer than two other streams play: no hint; the other faders unknown: no hint', async (t) => {
  const s = await aufbau(t, 42);
  assert.equal((await s.post('/strudel', { text: 'silence', strom: 1 }, CYPHER)).code, 200);   // streams 2 and 3 play: one other stream for stream 3
  let r = await ramp(s, 3, -4);
  assert.ok(!('hinweise' in r.j), JSON.stringify(r.j));
  assert.equal((await s.post('/strudel', { text: NOTE, strom: 1 }, CYPHER)).code, 200);
  delete s.o.stand.regler['erz/1/fader'];
  delete s.o.stand.regler['erz/2/fader'];
  r = await ramp(s, 3, -4);
  assert.ok(!('hinweise' in r.j), JSON.stringify(r.j));
});

test('an arc: the last fader target of a stream is judged against the faders the arc leaves the others at; the start is never refused', async (t) => {
  const s = await aufbau(t, 43);
  const bogen = (fahrten) => ({ name: 'hf', takte: 8, schichten: [{ strom: 1, muster: NOTE, ab_takt: 1 }], fahrten, probe: true });
  const f = (strom, ab_takt, nach) => ({ ziel: `erz/${strom}/fader`, ab_takt, takte: 2, nach });
  let r = await s.post('/bogen', bogen([f(3, 2, -2), f(3, 5, -4)]), CYPHER);   // the LAST target of stream 3 is -4, 5 dB above stream 2 at -9
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(r.j.hinweise.includes('stream 3 ends as the highest fader at -4 dB, 5 dB above the next (stream 2 at -9 dB)'), JSON.stringify(r.j.hinweise));
  // the arc raises stream 2 as well: stream 3 at -4 is only 1 dB above it
  r = await s.post('/bogen', bogen([f(3, 2, -4), f(2, 3, -5)]), CYPHER);
  assert.ok(!(r.j.hinweise ?? []).some((h) => /highest fader/.test(h)), JSON.stringify(r.j.hinweise));
  // a real start answers the same
  r = await s.post('/bogen', { ...bogen([f(3, 2, -4)]), probe: undefined }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(r.j.hinweise.some((h) => /stream 3 ends as the highest fader at -4 dB/.test(h)), JSON.stringify(r.j.hinweise));
});

test('an arc that silences the other streams at its end leaves too few playing: no hint', async (t) => {
  const s = await aufbau(t, 44);
  const r = await s.post('/bogen', { name: 'hf', takte: 8, probe: true,
    schichten: [{ strom: 1, muster: NOTE, ab_takt: 1, bis_takt: 6 }, { strom: 2, muster: NOTE, ab_takt: 1, bis_takt: 6 }, { strom: 3, muster: NOTE, ab_takt: 1 }],
    fahrten: [{ ziel: 'erz/3/fader', ab_takt: 2, takte: 2, nach: -4 }] }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(!(r.j.hinweise ?? []).some((h) => /highest fader/.test(h)), JSON.stringify(r.j.hinweise));
});
