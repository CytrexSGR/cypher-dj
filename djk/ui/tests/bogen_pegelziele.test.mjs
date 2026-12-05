// W26 N4: an arc answers pegelziele [{pfad, von, nach}] for every fader move it carries, and a hint when the LAST target of a stream fader lies at -18 dB or lower
// while the arc writes a pattern to that stream. Real in-process page server, the core is a log, the clock is set by hand (128 BPM, 4 beats per bar).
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

// The erz/<n> aliases resolve onto the strom tracks of the live container: a stream has its track once a pattern was written to it
async function aufbau(t, versatz, stroeme = []) {
  const s = await echterServer(t, 'pz', versatz);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  for (const n of stroeme) {
    lebt(s.muster, n);
    const r = await s.post('/strudel', { text: NOTE, strom: n }, CYPHER);
    assert.equal(r.code, 200, JSON.stringify(r.j));
  }
  s.log.length = 0;
  return s;
}
const bogen = (schichten, fahrten, extra = {}) => ({ name: 'pz', takte: 8, schichten: schichten.map((strom) => ({ strom, muster: NOTE, ab_takt: 1 })), fahrten, ...extra });
const fahrt = (strom, ab_takt, nach, takte = 2) => ({ ziel: `erz/${strom}/fader`, ab_takt, takte, nach });
const probe = (s, body) => s.post('/bogen', { ...body, probe: true }, CYPHER);

test('every fader move is listed with von and nach; a chain on one path starts at the value before it; the last target below -18 warns', async (t) => {
  const s = await aufbau(t, 0, [2]);
  s.o.stand.regler['erz/2/fader'] = -3;
  const r = await probe(s, bogen([2], [fahrt(2, 3, -8), fahrt(2, 6, -20)]));
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.pegelziele, [{ pfad: 'erz/2/fader', von: -3, nach: -8 }, { pfad: 'erz/2/fader', von: -8, nach: -20 }]);
  assert.equal(r.j.hinweise.length, 1, JSON.stringify(r.j.hinweise));
  assert.match(r.j.hinweise[0], /the arc leaves stream 2 at -20 dB/);
  assert.match(r.j.hinweise[0], /close to inaudible/);
});

test('a last target above -18 dB: pegelziele, no hint; exactly -18 dB warns', async (t) => {
  const s = await aufbau(t, 1, [2]);
  s.o.stand.regler['erz/2/fader'] = 0;
  let r = await probe(s, bogen([2], [fahrt(2, 2, -17.5)]));
  assert.deepEqual(r.j.pegelziele, [{ pfad: 'erz/2/fader', von: 0, nach: -17.5 }]);
  assert.ok(!('hinweise' in r.j), JSON.stringify(r.j));
  r = await probe(s, bogen([2], [fahrt(2, 2, -18)]));
  assert.match(r.j.hinweise[0], /stream 2 at -18 dB/);
});

test('the last target counts, not the lowest: a dip that comes back up does not warn', async (t) => {
  const s = await aufbau(t, 2, [2]);
  const r = await probe(s, bogen([2], [fahrt(2, 2, -30), fahrt(2, 5, -6)]));
  assert.equal(r.j.pegelziele.length, 2);
  assert.ok(!('hinweise' in r.j), JSON.stringify(r.j));
});

test('a low fader of a stream the arc writes no pattern to: listed, no hint', async (t) => {
  const s = await aufbau(t, 3, [2, 3]);
  const r = await probe(s, bogen([2], [fahrt(3, 2, -40)]));
  assert.deepEqual(r.j.pegelziele.map((z) => z.pfad), ['erz/3/fader']);
  assert.ok(!('hinweise' in r.j), JSON.stringify(r.j));
});

test('no value known for the path: the entry has no von; an arc without fader moves has no pegelziele', async (t) => {
  const s = await aufbau(t, 4, [2]);
  let r = await probe(s, bogen([2], [fahrt(2, 2, -6)]));
  assert.deepEqual(r.j.pegelziele, [{ pfad: 'erz/2/fader', nach: -6 }]);
  r = await probe(s, bogen([2], []));
  assert.ok(!('pegelziele' in r.j), JSON.stringify(r.j));
  r = await probe(s, bogen([2], [{ ziel: 'erz/2/filter', ab_takt: 2, takte: 2, nach: 0.2 }]));
  assert.ok(!('pegelziele' in r.j), 'a filter is no fader');
});

test('at most three of these hints per answer', async (t) => {
  const s = await aufbau(t, 5, [1, 2, 3, 5]);
  lebt(s.muster, 5);   // the heartbeat of the erzeuger is fresh only for a few seconds
  const r = await probe(s, bogen([1, 2, 3, 5], [fahrt(1, 2, -30), fahrt(2, 2, -30), fahrt(3, 2, -30), fahrt(5, 2, -30)]));
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.pegelziele.length, 4);
  assert.equal(r.j.hinweise.filter((h) => /the arc leaves stream/.test(h)).length, 3);
});

test('a real start answers the same fields, next to the hint about a far anchor', async (t) => {
  const s = await aufbau(t, 6, [2]);
  const r = await s.post('/bogen', bogen([2], [fahrt(2, 2, -24)], { anker_takt: 10 }), CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.pegelziele, [{ pfad: 'erz/2/fader', nach: -24 }]);
  assert.equal(r.j.hinweise.length, 2, JSON.stringify(r.j.hinweise));
  assert.ok(r.j.hinweise.some((h) => /the arc leaves stream 2 at -24 dB/.test(h)));
  assert.ok(r.j.hinweise.some((h) => /anchor with ab: "takt"/.test(h)));
});

test('a real start reads von before the first move runs, not after the wait for the core', async (t) => {
  const s = await aufbau(t, 7, [2]);
  s.o.stand.regler['erz/2/fader'] = 0;
  const sende = s.o.kern.sende.bind(s.o.kern);
  s.o.kern.sende = (pfad, felder) => { sende(pfad, felder); if (pfad === '/k/teil') s.o.stand.regler['erz/2/fader'] = -24; };   // the running move changes the value
  const r = await s.post('/bogen', bogen([2], [fahrt(2, 1, -24, 0)]), CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.pegelziele, [{ pfad: 'erz/2/fader', von: 0, nach: -24 }]);
});
