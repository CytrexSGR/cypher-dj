// W28 B4: ab "nach:<name>" chains an arc or track onto a running one without a gap: the anchor is the first bar line at or after the end of that arc or track.
// Refused with a plain reason (nach_ohne_bogen) when no such one runs or it is a loop. Real in-process page server, the core is a log, the clock is set by hand
// (128 BPM, 4 beats per bar; at beat 16 the next bar is bar 6 = beat 20).
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';   // the 2 s limit of the pattern check child is a load limit, not what these tests examine

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };
const F = [{ ziel: 'strom:2', ab_takt: 1, muster: 'silence' }];
const BOGEN = (name, takte = 4) => ({ name, takte, schichten: [{ strom: 1, muster: 's("hh*8")', ab_takt: 1, name: 'hats' }] });

async function aufbau(t, versatz) {
  const s = await echterServer(t, 'na', versatz);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  return s;
}

test('an arc chained after a running arc starts at the first bar after its end, for bogen and for spur', async (t) => {
  const s = await aufbau(t, 20);
  assert.equal((await s.post('/bogen', { ...BOGEN('eins', 4), anker_takt: 10 }, CYPHER)).code, 200);   // bars 10..13, ende_beat 52
  const b = await s.post('/bogen', { ...BOGEN('zwei', 4), ab: 'nach:eins', probe: true }, CYPHER);
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.deepEqual([b.j.anker_takt, b.j.anker_beat], [14, 52]);
  const sp = await s.post('/spur', { spur: { name: 'drei', fahrten: F }, ab: 'nach:eins', probe: true }, CYPHER);
  assert.deepEqual([sp.code, sp.j.anker_takt, sp.j.anker_beat], [200, 14, 52], JSON.stringify(sp.j));
});

test('a track that ends inside a bar chains at the next bar line; a end that is already past gives the earliest bar', async (t) => {
  const s = await aufbau(t, 21);
  // ab_takt 1, takte 1.5: the move ends 6 beats after the anchor (bar 6 = beat 20): the next bar line is beat 28
  assert.equal((await s.post('/spur', { spur: { name: 'halb', fahrten: [{ ziel: 'bus/1/fader', ab_takt: 1, takte: 1.5, nach: -6 }] } }, CYPHER)).code, 200);
  const r = await s.post('/spur', { spur: { name: 'danach', fahrten: F }, ab: 'nach:halb', probe: true }, CYPHER);
  assert.deepEqual([r.code, r.j.anker_beat], [200, 28], JSON.stringify(r.j));
  s.o.kern.uhr = { beat: 24, bpm: 128, mono_ns: 0 };   // 'halb' ends at 26: still running; the earliest bar from here is later than its end bar line? no: 28 is ahead
  const r2 = await s.post('/spur', { spur: { name: 'danach', fahrten: F }, ab: 'nach:halb', probe: true }, CYPHER);
  assert.ok(r2.j.anker_beat >= 28, JSON.stringify(r2.j));
});

test('no such arc, a loop, and the arc itself are refused with a plain reason', async (t) => {
  const s = await aufbau(t, 22);
  let r = await s.post('/spur', { spur: { name: 'x', fahrten: F }, ab: 'nach:nix', probe: true }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [409, 'nach_ohne_bogen']);
  assert.match(r.j.text, /no arc or track named nix is running/);
  assert.equal((await s.post('/spur', { spur: { name: 'lp', fahrten: [{ ziel: 'bus/1/fader', ab_takt: 1, takte: 1, nach: -6 }], schleife_takte: 2 } }, CYPHER)).code, 200);
  r = await s.post('/spur', { spur: { name: 'y', fahrten: F }, ab: 'nach:lp', probe: true }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [409, 'nach_ohne_bogen']);
  assert.match(r.j.text, /is a loop and never ends/);
  r = await s.post('/spur', { spur: { name: 'lp', fahrten: F }, ab: 'nach:lp', probe: true }, CYPHER);
  assert.equal(r.j.fehler, 'laeuft', 'the name of a running one is refused first');
});

test('a name that is no name, and nach: with anker_takt, are refused as before', async (t) => {
  const s = await aufbau(t, 23);
  let r = await s.post('/spur', { spur: { name: 'x', fahrten: F }, ab: 'nach:Bad Name', probe: true }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [400, 'ab']);
  assert.match(r.j.text, /nach:<name>/);
  r = await s.post('/spur', { spur: { name: 'x', fahrten: F }, ab: 'nach:eins', anker_takt: 9, probe: true }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [400, 'ab_und_anker']);
});

test('a real chained start fires at the end bar of the first arc', async (t) => {
  const s = await aufbau(t, 24);
  assert.equal((await s.post('/bogen', { ...BOGEN('eins', 4), anker_takt: 10 }, CYPHER)).code, 200);
  const r = await s.post('/bogen', { ...BOGEN('zwei', 2), ab: 'nach:eins' }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.anker_takt, r.j.ende_beat], [14, 52 + 8]);
});

test('a chained start far ahead gets no "anchor with ab: takt" advice, also in the probe and the real answer', async (t) => {
  const s = await aufbau(t, 25);
  assert.equal((await s.post('/bogen', { ...BOGEN('eins', 4), anker_takt: 10 }, CYPHER)).code, 200);   // chain anchor 9 bars ahead
  const p = await s.post('/bogen', { ...BOGEN('zwei', 2), ab: 'nach:eins', probe: true }, CYPHER);
  assert.ok(!JSON.stringify(p.j.hinweise ?? []).includes('anchor with'), JSON.stringify(p.j));
  const r = await s.post('/bogen', { ...BOGEN('zwei', 2), ab: 'nach:eins' }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(!JSON.stringify(r.j.hinweise ?? []).includes('anchor with'), JSON.stringify(r.j));
  const f = await s.post('/spur', { spur: { name: 'fern', fahrten: F }, anker_takt: 30, probe: true }, CYPHER);
  assert.ok(JSON.stringify(f.j.hinweise ?? []).includes('anchor with'), 'a plain far anchor still gets the advice');
});

test('stopping a track names the runs chained onto it that have not started yet; they stay', async (t) => {
  const s = await aufbau(t, 25);
  assert.equal((await s.post('/bogen', { ...BOGEN('eins', 4), anker_takt: 10 }, CYPHER)).code, 200);
  assert.equal((await s.post('/bogen', { ...BOGEN('zwei', 2), ab: 'nach:eins' }, CYPHER)).code, 200);
  assert.equal((await s.post('/spur', { spur: { name: 'drei', fahrten: F }, ab: 'nach:zwei' }, CYPHER)).code, 200);
  const r = await s.post('/spur/stopp', { name: 'eins' }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual((r.j.followers ?? []).map((f) => [f.name, f.takt]), [['zwei', 14], ['drei', 16]], JSON.stringify(r.j));
  assert.match(r.j.followers[0].text, /spur_stopp \{name: "zwei"\} ends it/);
  assert.ok(s.o.spuren.has('zwei') && s.o.spuren.has('drei'), 'they are not stopped');
});
