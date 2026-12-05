// W25 F1 to F3: a ramp answers where the path stands (von), a stop lists what it left where (liegen_geblieben), a track or arc says how far its anchor lies.
// Real in-process page server, the core is a log: acks come from the test; the clock is set by hand (128 BPM, 4 beats per bar).
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { ankerAbstand, liegenGeblieben } from '../areas/spur/liegen.ts';
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';   // the 2 s limit of the pattern check child is a load limit, not what these tests examine

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const teile = (s) => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/teil');
const ack = (o, f) => o.vomKern({ adresse: '/q', felder: { id: f.id, quelle: f.quelle, status: 2, ist_sample: 0, ist_beat: 0, grund: '' } });

// runs a request; the core double acks every part that arrives while it waits
async function mitAck(s, anfrage) {
  const p = anfrage();
  let fertig = false;
  void p.then(() => { fertig = true; });
  let quittiert = teile(s).length;
  for (let i = 0; i < 1500 && !fertig; i++) {
    while (teile(s).length > quittiert) { ack(s.o, teile(s)[quittiert].felder); quittiert++; }
    await warte(20);
  }
  return p;
}
const regler = (s, body) => mitAck(s, () => s.post('/regler', body, CYPHER));
const stand = (s, pfad, wert) => s.o.vomKern({ adresse: '/e/regler', felder: { pfad, wert, halter: 'frei' } });
async function aufbau(t, versatz) {
  const s = await echterServer(t, 'fa', versatz);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };   // the next bar start is beat 20 = bar 6
  return s;
}

test('ankerAbstand: whole bars to the anchor, a hint only beyond 2 bars, counted to the first move', () => {
  assert.deepEqual(ankerAbstand(20, 16, 4, 1), { takte_bis_anker: 1 });
  assert.deepEqual(ankerAbstand(24, 16, 4, 1), { takte_bis_anker: 2 });
  assert.deepEqual(ankerAbstand(16, 18, 4, 1), { takte_bis_anker: 0 }, 'an anchor not ahead is 0');
  const r = ankerAbstand(116, 16, 4, 1);
  assert.equal(r.takte_bis_anker, 25);
  assert.deepEqual(r.hinweise, ['the first move fires in 25 bars; anchor with ab: "takt" when it should land soon']);
  assert.match(ankerAbstand(116, 16, 4, 3).hinweise[0], /fires in 27 bars/, 'the first move lies 2 bars behind the anchor');
  assert.equal(ankerAbstand(20, 16, 3, 1).takte_bis_anker, 2, 'a 3/4 bar is 3 beats');
});

test('liegenListe: a path with a known value carries wert, one without does not; each path once', () => {
  assert.deepEqual(liegenGeblieben.call({ kernPfadVon: () => null, stand: { regler: { a: -3 } } }, ['a', 'b', 'a']), [{ pfad: 'a', wert: -3 }, { pfad: 'b' }]);
});

test('F1: a ramp answers von = the value the page server knows; no known value, a set, or a ramp queued behind another: no von', async (t) => {
  const s = await aufbau(t, 20);
  stand(s, 'deck/2/filter', 0.25);
  const a = await regler(s, { pfad: 'deck/2/filter', nach: 1, takte: 2, ab: 'takt' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.von, 0.25);
  assert.equal(a.j.felder.nach, 1);
  const b = await regler(s, { pfad: 'deck/1/filter', nach: 1, takte: 2, ab: 'takt' });   // no value known for this path
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.ok(!('von' in b.j), JSON.stringify(b.j));
  stand(s, 'pad/1/filter', 0.5);
  const c = await regler(s, { pfad: 'pad/1/filter', nach: 0, takte: 0, ab: 'takt' });   // a set has no start to name
  assert.ok(!('von' in c.j), JSON.stringify(c.j));
  const d = await regler(s, { pfad: 'deck/2/filter', nach: 0, takte: 2, ab: 'takt' });   // the first ramp still runs: this one starts behind it
  assert.ok(d.j.verschoben_auf !== undefined && !('von' in d.j), JSON.stringify(d.j));
});

test('F2: abbrechen lists the ramps it left with their values (a path without a value has no wert); nothing moving: no field', async (t) => {
  const s = await aufbau(t, 21);
  assert.deepEqual((await s.post('/abbruch', {}, CYPHER)).j.liegen_geblieben, undefined, 'nothing was moving');
  stand(s, 'deck/2/filter', 0.4);
  await regler(s, { pfad: 'deck/2/filter', nach: 1, takte: 4, ab: 'takt' });
  await regler(s, { pfad: 'pad/1/filter', nach: 1, takte: 4, ab: 'takt' });
  await regler(s, { pfad: 'deck/1/filter', nach: 0.5, takte: 0, ab: 'takt' });   // a set moves nothing
  const r = await s.post('/abbruch', {}, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.liegen_geblieben, [{ pfad: 'deck/2/filter', wert: 0.4 }, { pfad: 'pad/1/filter' }]);
});

test('F2: spur_stopp lists the paths of the stopped track with their values', async (t) => {
  const s = await aufbau(t, 22);
  stand(s, 'deck/1/filter', -0.3);
  const spur = { spur: { name: 'fahrt', fahrten: [{ ziel: 'deck/1/filter', ab_takt: 1, takte: 2, nach: 0.5 }, { ziel: 'deck/2/filter', ab_takt: 1, takte: 2, nach: 0.5 }] } };
  const st = await mitAck(s, () => s.post('/spur', spur, CYPHER));
  assert.equal(st.code, 200, JSON.stringify(st.j));
  const r = await s.post('/spur/stopp', { name: 'fahrt' }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.liegen_geblieben, [{ pfad: 'deck/1/filter', wert: -0.3 }, { pfad: 'deck/2/filter' }]);
});

test('F3: spur names the bars to its anchor; a far anchor carries the hint, a near one only the number; the probe says it too', async (t) => {
  const s = await aufbau(t, 23);
  const f = [{ ziel: 'deck/1/filter', ab_takt: 1, takte: 1, nach: -0.5 }];
  const nah = await s.post('/spur', { spur: { name: 'nah', fahrten: f }, probe: true }, CYPHER);
  assert.deepEqual([nah.code, nah.j.anker_takt, nah.j.takte_bis_anker], [200, 6, 1], JSON.stringify(nah.j));
  assert.ok(!('hinweise' in nah.j), JSON.stringify(nah.j));
  const fern = await s.post('/spur', { spur: { name: 'fern', fahrten: f }, anker_takt: 30, probe: true }, CYPHER);
  assert.deepEqual([fern.code, fern.j.takte_bis_anker], [200, 25], JSON.stringify(fern.j));
  assert.deepEqual(fern.j.hinweise, ['the first move fires in 25 bars; anchor with ab: "takt" when it should land soon']);
  const echt = await mitAck(s, () => s.post('/spur', { spur: { name: 'echt', fahrten: f }, anker_takt: 30 }, CYPHER));
  assert.deepEqual([echt.code, echt.j.takte_bis_anker, echt.j.hinweise?.length], [200, 25, 1], JSON.stringify(echt.j));
});

test('F3: bogen carries the same fields as the spur it compiles to', async (t) => {
  const s = await aufbau(t, 24);
  const bogen = { name: 'bg', takte: 8, schichten: [{ strom: 1, muster: 's("hh*8")', ab_takt: 1 }], anker_takt: 30, probe: true };
  const r = await s.post('/bogen', bogen, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.takte_bis_anker, r.j.hinweise?.length], [25, 1], JSON.stringify(r.j));
});
