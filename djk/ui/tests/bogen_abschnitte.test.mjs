// W28 B1: an arc (and a spur with strom: moves) is checked like single stream writes, per section: the hints of wave 25 (the stream cannot sound the pattern),
// the step map findings of wave 26 (low hits together, no hole, too dense) and the fields that do nothing on a stream, for the patterns that sound TOGETHER
// in each section. Real in-process page server and real check children; the core is a log, the clock is set by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { abschnittsSaetze } from '../areas/spur/bogen_hints.ts';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';
const T = { timeout: 300_000 };
const CYPHER = { 'x-djk-quelle': 'cypher' };
const NOTEN = (nr, ton) => Array.from({ length: 16 }, (_, i) => (nr.includes(i + 1) ? ton : '~')).join(' ');
const KICK = 's("bd*4")';
const BASS = `note("${NOTEN([2, 5, 8, 11, 14], 'g1')}")`;
const BASS_FREI = `note("${NOTEN([2, 8, 11, 14], 'g1')}")`;
const HATS = 's("hh*16")';

async function aufbau(t, versatz) {
  const s = await echterServer(t, 'ba', versatz);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  assert.equal((await s.o.proj.sitzung.liveOeffnen('andreas')).code, 200);
  return s;
}
// the session's case: a kick, a bass that hits the kick's step in section 2, a hat without a hole in section 3
const bogen3 = (extra = {}) => ({ name: 'dr', takte: 12, schichten: [
  { strom: 1, muster: KICK, ab_takt: 1, name: 'kick' },
  { strom: 2, muster: BASS, ab_takt: 5, name: 'bass' },
  { strom: 1, muster: HATS, ab_takt: 9, name: 'hats' }], ...extra });

test('abschnittsSaetze: one set per distinct combination, not per bar; a stream keeps its last pattern', () => {
  const f = (strom, ab_takt, muster) => ({ ziel: `strom:${strom}`, ab_takt, muster });
  const s = abschnittsSaetze([f(1, 1, 'a'), f(2, 5, 'b'), f(1, 9, 'c'), f(2, 9, 'b'), { ziel: 'erz/1/fader', ab_takt: 3, nach: -6 }]);
  assert.deepEqual(s.map((x) => x.takt), [1, 5, 9]);
  assert.deepEqual([...s[1].muster], [[1, 'a'], [2, 'b']]);
  assert.deepEqual([...s[2].muster], [[1, 'c'], [2, 'b']]);
  assert.deepEqual(abschnittsSaetze([f(1, 1, 'a'), f(2, 1, 'x'), f(1, 3, 'a')]).map((x) => x.takt), [1], 'a move that repeats the same set is no new section');
  assert.deepEqual(abschnittsSaetze([{ ziel: 'erz/1/fader', ab_takt: 1, nach: 0 }]), []);
});

test('probe: the bass on the kick is named in section 2, the hat without a hole in section 3, section 1 says nothing', T, async (t) => {
  const s = await aufbau(t, 50);
  const r = await s.post('/bogen', bogen3({ probe: true }), CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(!('geprueft' in r.j), 'something was found');
  assert.deepEqual(r.j.abschnitte.map((x) => x.ab_takt), [5, 9], JSON.stringify(r.j.abschnitte));
  assert.match(r.j.abschnitte[0].hinweise[0], /^Low hits together on step 5: stream 1 bd and stream 2 g1 49 Hz\./);
  assert.ok(r.j.abschnitte[0].hinweise.length <= 3);
  const h3 = r.j.abschnitte[1].hinweise.join('\n');
  assert.match(h3, /Low hits together on step 5/);
  assert.match(h3, /Stream 1 hh strikes all 16 steps of the bar, no hole/);
});

test('probe: an arc with nothing to say answers geprueft true and no abschnitte', T, async (t) => {
  const s = await aufbau(t, 51);
  const r = await s.post('/bogen', { name: 'ok', takte: 8, schichten: [{ strom: 1, muster: KICK, ab_takt: 1 }, { strom: 2, muster: BASS_FREI, ab_takt: 3 }] , probe: true }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.geprueft, true);
  assert.ok(!('abschnitte' in r.j), JSON.stringify(r.j.abschnitte));
});

test('a stream that cannot sound the pattern comes first, with the section it starts in', T, async (t) => {
  const s = await aufbau(t, 52);
  s.o.setzeGraphenGeladen({ 'erz/2': 'conga' });   // an instrument graph is played by note(...): a pattern of sounds only triggers nothing
  const r = await s.post('/bogen', { name: 'leer', takte: 8, schichten: [{ strom: 1, muster: KICK, ab_takt: 1 }, { strom: 2, muster: 's("hh*8")', ab_takt: 3 }], probe: true }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.abschnitte.map((x) => x.ab_takt), [3]);
  assert.match(r.j.abschnitte[0].hinweise[0], /^stream 2 carries the instrument graph conga: it is played by note\(\.\.\.\)/);
});

test('the start carries the same fields and is never refused for a hint', T, async (t) => {
  const s = await aufbau(t, 53);
  const r = await s.post('/bogen', bogen3({ anker_takt: 10 }), CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.abschnitte.map((x) => x.ab_takt), [5, 9]);
  assert.ok(!r.j.probe);
});

test('a spur with strom: moves is checked the same way; a spur without patterns gets no field', T, async (t) => {
  const s = await aufbau(t, 54);
  const r = await s.post('/spur', { spur: { name: 'sp', fahrten: [{ ziel: 'strom:1', ab_takt: 1, muster: KICK }, { ziel: 'strom:2', ab_takt: 3, muster: BASS }] }, probe: true }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.abschnitte.map((x) => x.ab_takt), [3]);
  const q = await s.post('/spur', { spur: { name: 'sq', fahrten: [{ ziel: 'bus/1/fader', ab_takt: 1, takte: 2, nach: -6 }] }, probe: true }, CYPHER);
  assert.equal(q.code, 200, JSON.stringify(q.j));
  assert.ok(!('abschnitte' in q.j) && !('geprueft' in q.j), JSON.stringify(q.j));
});

// The session's case: `"<...>".slow(2)` came back ok with a hint and the write at its bar was then refused. A track with such a pattern is not started.
test('a track with a pattern that does not evaluate is refused with the move, the bar and the place of the error; nothing is sent or stored', T, async (t) => {
  const s = await aufbau(t, 55);
  const gesendet = () => s.log.filter((z) => z.typ === 'an_kern' && z.adresse !== '/k/hallo').length;
  const vorher = gesendet();
  const fahrten = [{ ziel: 'bus/1/fader', ab_takt: 1, nach: -6 }, { ziel: 'strom:1', ab_takt: 1, muster: KICK }, { ziel: 'strom:2', ab_takt: 9, muster: '"<[c2 ~] [c2 ~]>".slow(2)' }];
  for (const extra of [{ probe: true }, {}, { prepare: true }]) {
    const r = await s.post('/spur', { spur: { name: 'kaputt', fahrten }, ...extra }, CYPHER);
    assert.equal(r.code, 400, JSON.stringify([extra, r.j]));
    assert.deepEqual([r.j.fehler, r.j.index, r.j.strom, r.j.ab_takt], ['muster_fehler', 2, 2, 9]);
    assert.match(r.j.text, /^fahrten\[2\] \(strom:2, bar 9\): Line 1: .*slow is not a function; nothing of the track was started$/);
  }
  assert.equal(gesendet(), vorher, 'no core command');
  assert.deepEqual(await (await fetch(`${s.url}/spur`)).json(), [], 'no track runs');
  assert.deepEqual((await (await fetch(`${s.url}/spur?prepared`)).json()), [], 'none is stored');
  // an error that only shows when the pattern is queried: Strudel logs it and plays nothing; the place is the line of the pattern
  const spaet = 'stack(\n  s("bd*4"),\n  note("c2").fmap(v => v.x.y)\n)';
  const q = await s.post('/bogen', { name: 'spaet', takte: 8, schichten: [{ strom: 1, muster: KICK, ab_takt: 1 }, { strom: 2, muster: spaet, ab_takt: 3 }], probe: true }, CYPHER);
  assert.equal(q.code, 400, JSON.stringify(q.j));
  assert.deepEqual([q.j.fehler, q.j.strom, q.j.ab_takt], ['muster_fehler', 2, 3]);
  // an arc wraps the layer: the line counts in the compiled text, which comes with the refusal
  assert.match(q.j.text, /Line 4: .*reading 'y'/);
  assert.match(q.j.muster.split('\n')[3], /v\.x\.y/);
  const r = await s.post('/spur', { spur: { name: 'spaet', fahrten: [{ ziel: 'strom:2', ab_takt: 3, muster: spaet }] }, probe: true }, CYPHER);
  assert.match(r.j.text, /Line 3: .*reading 'y'/);
});

// A closed channel clashes with nothing; what the track itself opens does.
test('the sections take the faders of the track: a quiet stream is not named, one the track opens is', T, async (t) => {
  const s = await aufbau(t, 57);
  for (const [strom, text] of [[1, KICK], [2, BASS]]) assert.equal((await s.post('/strudel', { strom, text })).code, 200);   // the strom tracks of the faders
  s.o.stand.regler['erz/2/fader'] = -45;
  const muster = [{ ziel: 'strom:1', ab_takt: 1, muster: KICK }, { ziel: 'strom:2', ab_takt: 1, muster: BASS }];
  const zu = await s.post('/spur', { spur: { name: 'zu', fahrten: muster }, probe: true }, CYPHER);
  assert.equal(zu.code, 200, JSON.stringify(zu.j));
  assert.equal(zu.j.geprueft, true, JSON.stringify(zu.j.abschnitte));
  const auf = await s.post('/spur', { spur: { name: 'auf', fahrten: [...muster, { ziel: 'erz/2/fader', ab_takt: 9, takte: 4, nach: -3 }, { ziel: 'strom:2', ab_takt: 17, muster: BASS_FREI }, { ziel: 'erz/2/fader', ab_takt: 17, nach: -45 }] }, probe: true }, CYPHER);
  assert.equal(auf.code, 200, JSON.stringify(auf.j));
  assert.deepEqual(auf.j.abschnitte.map((x) => x.ab_takt), [1], `the fader opens at bar 9, inside the first section: ${JSON.stringify(auf.j.abschnitte)}`);
  assert.match(auf.j.abschnitte[0].hinweise[0], /^Low hits together on step 5: stream 1 bd and stream 2 g1 49 Hz\./);
  // a track that closes a stream and then writes to it: nothing clashes there
  const ab = await s.post('/spur', { spur: { name: 'ab', fahrten: [{ ziel: 'erz/1/fader', ab_takt: 1, nach: -45 }, ...muster] }, probe: true }, CYPHER);
  assert.equal(ab.j.geprueft, true, JSON.stringify(ab.j.abschnitte));
});

test('at most eight sections are named, then a count', T, async (t) => {
  const s = await aufbau(t, 56);
  const schichten = [{ strom: 1, muster: KICK, ab_takt: 1 }];
  for (let i = 0; i < 10; i++) schichten.push({ strom: 2, muster: `note("${NOTEN([2, 5, 8, 11, 14], i % 2 === 0 ? 'g1' : 'a1')}")`, ab_takt: 2 + i * 2, bis_takt: 3 + i * 2 });
  const r = await s.post('/bogen', { name: 'viele', takte: 24, schichten, probe: true }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(r.j.abschnitte.length <= 8, JSON.stringify(r.j.abschnitte.map((x) => x.ab_takt)));
  assert.ok(r.j.weitere_abschnitte >= 1, JSON.stringify(r.j));
});
