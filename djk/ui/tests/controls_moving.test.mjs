// W28 B2: a hand move (regler) against a path that a running arc or track moves answers a hint (no refusal): "this path is moved by arc <name>: its next move in
// <n> bars sets it to <value>". An arc or track start whose moves touch a path with a running regler ramp names that ramp. No refusal in either direction.
// Real in-process page server, the core is a log, the clock is set by hand (128 BPM, 4 beats per bar; beat 16 is the start of bar 5).
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';   // the 2 s limit of the pattern check child is a load limit, not what these tests examine

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };
const F = (ziel, ab_takt, nach, takte = 1) => ({ ziel, ab_takt, takte, nach });

async function aufbau(t, versatz) {
  const s = await echterServer(t, 'rb', versatz);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  for (const n of [1, 2]) s.o.stand.regler[`bus/${n}/fader`] = 0;   // a known level, so a set below it needs no ramp
  return s;
}

test('a hand move against a path a running arc moves: the hint names the arc, the bars to its next move and the value; the move goes through', async (t) => {
  const s = await aufbau(t, 30);
  const sb = await s.post('/bogen', { name: 'bg', takte: 8, schichten: [{ strom: 1, muster: 'silence', ab_takt: 1 }], fahrten: [F('bus/1/fader', 3, -12)], anker_takt: 10 }, CYPHER);
  assert.equal(sb.code, 200, JSON.stringify(sb.j));
  // the move starts at bar 12 (beat 44); the clock is at beat 16: 7 bars ahead
  const r = await s.post('/regler', { pfad: 'bus/1/fader', nach: -6, takte: 0 }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.hinweise, ['this path is moved by arc bg: its next move in 7 bars sets it to -12']);
  // a path nothing moves: no hint
  const r2 = await s.post('/regler', { pfad: 'bus/2/fader', nach: -6, takte: 0 }, CYPHER);
  assert.equal(r2.code, 200);
  assert.ok(!('hinweise' in r2.j), JSON.stringify(r2.j));
});

test('a track that is not an arc is named as a track; a move that runs now names its end; a track whose last move is over names nothing', async (t) => {
  const s = await aufbau(t, 31);
  assert.equal((await s.post('/spur', { spur: { name: 'sp', fahrten: [F('bus/1/fader', 1, -9, 4), F('bus/1/fader', 8, -20)] }, anker_takt: 6 }, CYPHER)).code, 200);   // ramp beat 20..36, move at beat 48
  let r = await s.post('/regler', { pfad: 'bus/1/fader', nach: -3, takte: 0 }, CYPHER);
  assert.deepEqual(r.j.hinweise, ['this path is moved by track sp: its next move in 1 bar sets it to -9'], JSON.stringify(r.j));
  s.o.kern.uhr = { beat: 24, bpm: 128, mono_ns: 0 };
  r = await s.post('/regler', { pfad: 'bus/1/fader', nach: -3, takte: 0 }, CYPHER);
  assert.deepEqual(r.j.hinweise, ['this path is moved by track sp: it is moving it now (to -9, ends in 3 bars); its next move in 6 bars sets it to -20'], JSON.stringify(r.j));
  s.o.kern.uhr = { beat: 60, bpm: 128, mono_ns: 0 };   // after the move at beat 48 and its end at beat 52
  r = await s.post('/regler', { pfad: 'bus/1/fader', nach: -3, takte: 0 }, CYPHER);
  assert.ok(!('hinweise' in r.j), JSON.stringify(r.j));
});

test('an arc start whose move touches a path with a running regler ramp names that ramp; probe too; no refusal', async (t) => {
  const s = await aufbau(t, 32);
  assert.equal((await s.post('/regler', { pfad: 'bus/1/fader', nach: -12, takte: 4 }, CYPHER)).code, 200);   // beat 20..36
  const arc = (ab) => ({ name: 'ab', takte: 4, schichten: [{ strom: 1, muster: 'silence', ab_takt: 1 }], fahrten: [F('bus/1/fader', ab, -3)], ab: 'phrase', probe: true });
  let r = await s.post('/bogen', arc(1), CYPHER);   // anchor bar 9 (beat 32): the move runs while the ramp (beat 20..36) is still going
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(r.j.hinweise.some((h) => /this arc moves bus\/1\/fader, which a running regler ramp is moving \(it ends in 5 bars\)/.test(h)), JSON.stringify(r.j.hinweise));
  // a move that starts after the ramp has ended touches nothing
  r = await s.post('/bogen', { ...arc(1), ab: 'phrase+1' }, CYPHER);
  assert.ok(!(r.j.hinweise ?? []).some((h) => /running regler ramp/.test(h)), JSON.stringify(r.j.hinweise));
  // a real start answers the same and goes through
  r = await s.post('/bogen', { ...arc(1), probe: undefined }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(r.j.hinweise.some((h) => /running regler ramp/.test(h)));
});

test('a path with no regler ramp and no running track gives no hint, an immediate set is no ramp', async (t) => {
  const s = await aufbau(t, 33);
  assert.equal((await s.post('/regler', { pfad: 'bus/1/fader', nach: -12, takte: 0 }, CYPHER)).code, 200);   // a set (dauer 0) moves nothing
  const r = await s.post('/spur', { spur: { name: 'x', fahrten: [F('bus/1/fader', 2, -3)] }, probe: true }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(!(r.j.hinweise ?? []).some((h) => /regler ramp/.test(h)), JSON.stringify(r.j));
});
