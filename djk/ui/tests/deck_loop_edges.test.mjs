// Loop IN and OUT by hand (POST /deck/loop {deck, edge, quell_beat?, raster}): the range arithmetic, the route against the core stand-in,
// what SAVE and the loop player export do with a loop of an odd length, and the learned controller keys.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { edgeBeat, loopRange } from '../areas/live/loop_edges.ts';
import { zielArt, loopEdgeName, LOOP_EDGE_PFADE } from '../areas/learn/targets.ts';
import { LernzielWeiterleitung } from '../areas/lernziele/weiterleitung.ts';
import { TMP, postJson, geladenesDeck, zustand, eins } from './server_test_help.mjs';

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('edgeBeat: with snap the nearest beat (1/4 on the 1/4 grid, a beat on the bar grids), without snap the exact place', () => {
  assert.equal(edgeBeat(9.4, 1, 0), 9);
  assert.equal(edgeBeat(9.6, 4, 0), 10, 'the bar grid still snaps IN and OUT to a beat');
  assert.equal(edgeBeat(9.6, 16, 0), 10);
  assert.equal(edgeBeat(9.4, 0.25, 0), 9.5);
  assert.equal(edgeBeat(9.437, 0, 0), 9.437, 'snap off');
  assert.equal(edgeBeat(9.4, 1, 0.5), 9.5, 'the grid counts from the first downbeat');
});

test('loopRange: IN remembers, OUT closes; a running loop moves one edge and keeps the other', () => {
  assert.deepEqual(loopRange({ edge: 'in', at: 8, loop: null, pending: null }), { pending: 8 });
  assert.deepEqual(loopRange({ edge: 'out', at: 14, loop: null, pending: 8 }), { start: 8, laenge: 6 });
  assert.deepEqual(loopRange({ edge: 'in', at: 9, loop: { start: 8, laenge: 4 }, pending: null }), { start: 9, laenge: 3 });
  assert.deepEqual(loopRange({ edge: 'out', at: 20, loop: { start: 8, laenge: 4 }, pending: 2 }), { start: 8, laenge: 12 });
  assert.deepEqual(loopRange({ edge: 'out', at: 14, loop: null, pending: null }), { fehler: 'kein_loop_in' });
  assert.deepEqual(loopRange({ edge: 'out', at: 8, loop: null, pending: 8 }), { fehler: 'out_vor_in' });
  assert.deepEqual(loopRange({ edge: 'in', at: 12, loop: { start: 8, laenge: 4 }, pending: null }), { fehler: 'in_nach_out' });
  assert.deepEqual(loopRange({ edge: 'out', at: 200, loop: null, pending: 0 }), { fehler: 'loop_zu_lang' });
  // grid arithmetic noise must not make a 4-beat loop 3.9999999 beats long (SAVE counts whole beats)
  assert.equal(loopRange({ edge: 'out', at: 0.1 + 0.2 + 4, loop: null, pending: 0.3 }).laenge, 4);
});

const loopOf = async (url) => (await fetch(`${url}/deck/loop?deck=1`)).json();
const jump = async (o, url, beat) => {
  assert.equal((await postJson(url, '/deck/sprung', { deck: 1, ziel: beat, raster: 0 })).code, 200);
  await zustand(o, (x) => Math.abs(x.quell_beat - beat) < 1e-6);
};

test('/deck/loop edge: IN then OUT set a loop of 6 beats on a standing deck; IN and OUT adjust it; errors say why', async (t) => {
  const { o, url } = await geladenesDeck(t);
  const e = eins();
  let r = await postJson(url, '/deck/loop', { deck: 1, edge: 'out', raster: 4 });
  assert.equal(r.code, 409); assert.equal(r.j.fehler, 'kein_loop_in'); assert.match(r.j.text, /IN first/);
  await jump(o, url, e + 8.3);
  r = await postJson(url, '/deck/loop', { deck: 1, edge: 'in', raster: 4 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.in, e + 8);
  assert.deepEqual(await loopOf(url), { in: e + 8 }, 'the page shows the IN mark');
  await jump(o, url, e + 13.8);
  r = await postJson(url, '/deck/loop', { deck: 1, edge: 'out', raster: 4 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.loop, { start: e + 8, laenge: 6 });
  await zustand(o, (x) => !Number.isFinite(x.beats_bis_ende));
  assert.deepEqual(await loopOf(url), { start: e + 8, laenge: 6 });
  // the page drags a flag in the wave: the same call with an explicit place
  r = await postJson(url, '/deck/loop', { deck: 1, edge: 'in', quell_beat: e + 10.2, raster: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(await loopOf(url), { start: e + 10, laenge: 4 });
  r = await postJson(url, '/deck/loop', { deck: 1, edge: 'out', quell_beat: e + 17.5, raster: 0 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(await loopOf(url), { start: e + 10, laenge: 7.5 });
  r = await postJson(url, '/deck/loop', { deck: 1, edge: 'in', quell_beat: e + 30, raster: 1 });
  assert.equal(r.code, 409); assert.equal(r.j.fehler, 'in_nach_out');
  assert.deepEqual(await loopOf(url), { start: e + 10, laenge: 7.5 }, 'a refused move leaves the loop');
  assert.equal((await postJson(url, '/deck/loop', { deck: 1, edge: 'here', raster: 1 })).code, 400);

  // SAVE: the loop library keeps whole beats only, a 7.5 beat loop says so instead of vanishing from the list
  r = await postJson(url, '/deck/loop/sichern', { deck: 1 });
  assert.equal(r.code, 409, JSON.stringify(r.j));
  assert.equal(r.j.fehler, 'laenge_nicht_speicherbar');
  assert.match(r.j.text, /7\.5 beats/);
  assert.match(r.j.text, /EXPORT/);
  // EXPORT: the loop player counts quarter beats
  assert.equal((await postJson(url, '/deck/loop', { deck: 1, edge: 'out', quell_beat: e + 13.37, raster: 0 })).code, 200);
  const cut = o.deckLoopAusschnitt(1);
  assert.equal(cut.laenge_beats, 3.25);
  assert.equal(cut.frames, Math.round(3.25 * 48000 * 60 / 128));
  assert.ok(Math.abs(cut.gerundet_von - 3.37) < 1e-6, String(cut.gerundet_von));

  // a 6 beat loop is a library length: SAVE takes it
  assert.equal((await postJson(url, '/deck/loop', { deck: 1, edge: 'out', quell_beat: e + 16, raster: 1 })).code, 200);
  r = await postJson(url, '/deck/loop/sichern', { deck: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.match(r.j.titel, /6 beats/);
  assert.equal(o.deckLoopAusschnitt(1).gerundet_von, undefined);
});

test('/deck/loop edge at the track end: an OUT that snaps past it steps back one beat; a refused OUT keeps IN', async (t) => {
  const { o, url } = await geladenesDeck(t);
  const e = eins();
  await jump(o, url, e + 4);
  const z = await zustand(o, (x) => Number.isFinite(x.beats_bis_ende));
  const end = z.quell_beat + z.beats_bis_ende;
  assert.ok(Math.abs(end - e - Math.round(end - e)) > 0.01, `the track must not end on a beat for this test (${end - e})`);
  const last = e + Math.floor(end - e);   // the last whole beat of the track
  assert.equal((await postJson(url, '/deck/loop', { deck: 1, edge: 'in', quell_beat: last - 8, raster: 1 })).code, 200);
  let r = await postJson(url, '/deck/loop', { deck: 1, edge: 'out', quell_beat: last + 20, raster: 1 });
  assert.equal(r.code, 409, JSON.stringify(r.j));
  assert.equal(r.j.fehler, 'ausserhalb_bereich');
  assert.deepEqual(await loopOf(url), { in: last - 8 }, 'IN is still there after a refused OUT');
  r = await postJson(url, '/deck/loop', { deck: 1, edge: 'out', quell_beat: last + 0.7, raster: 1 });   // the nearest beat lies behind the end
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.loop, { start: last - 8, laenge: 8 });
  await zustand(o, (x) => !Number.isFinite(x.beats_bis_ende));
  assert.deepEqual(await loopOf(url), { start: last - 8, laenge: 8 });
});

test('/deck/loop edge on a running deck: OUT closes the loop and the deck stays inside it', async (t) => {
  const { o, url } = await geladenesDeck(t);
  const e = eins();
  await jump(o, url, e + 4);
  o.kern.sende('/k/deck/start', { id: 931, quelle: 'andreas', plan: '', gruppe: '', hoerschein: '', deck: 1,
    ab_beat: Math.ceil(o.kern.uhr.beat) + 1, quell_beat: e + 4, politik: 1 });
  await zustand(o, (x) => x.status === 2);
  assert.equal((await postJson(url, '/deck/loop', { deck: 1, edge: 'in', raster: 1 })).code, 200);
  await zustand(o, (x) => x.quell_beat > e + 6.2);
  const r = await postJson(url, '/deck/loop', { deck: 1, edge: 'out', raster: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  await zustand(o, (x) => x.status === 3);
  const { start, laenge } = r.j.loop;
  assert.ok(Number.isInteger(start - e) && Number.isInteger(laenge) && laenge >= 1, `${start} ${laenge}`);
  const seen = [];
  for (let i = 0; i < 80; i++) { seen.push(Number(o.stand.decks['1'].quell_beat)); await new Promise((ok) => setTimeout(ok, 20)); }
  assert.ok(seen.every((x) => x >= start - 0.05 && x <= start + laenge + 0.05), `loop [${start}, ${start + laenge}] seen ${Math.min(...seen)}..${Math.max(...seen)}`);
});

test('learned keys: modul/<place>/loop_in and loop_out are deck actions the page server runs', async () => {
  assert.ok(LOOP_EDGE_PFADE.includes('modul/A/loop_in') && LOOP_EDGE_PFADE.includes('modul/B/loop_out'));
  assert.equal(zielArt('modul/A/loop_in'), 'aktion');
  assert.equal(zielArt('modul/A/loop_sideways'), null);
  assert.equal(loopEdgeName('modul/A/loop_in'), 'Loop IN, deck A');
  assert.equal(loopEdgeName('modul/B/loop_out'), 'Loop OUT, deck B');
  const calls = [];
  const bruecke = { loop: async (d) => { calls.push(d); return { code: 200, j: {} }; } };
  const w = new LernzielWeiterleitung({ deck: () => bruecke, log: () => {} });
  w.ereignis('/e/seitenziel', { ziel: 'modul/A/loop_in', wert: 1 });
  w.ereignis('/e/seitenziel', { ziel: 'modul/A/loop_in', wert: 0 });   // the release does nothing
  w.ereignis('/e/seitenziel', { ziel: 'modul/B/loop_out', wert: 1 });
  for (let i = 0; i < 5; i++) await new Promise((ok) => setImmediate(ok));
  assert.deepEqual(calls, [{ deck: 1, edge: 'in', raster: 1 }, { deck: 2, edge: 'out', raster: 1 }]);
  assert.equal(w.zaehler().ausgefuehrt, 2);
});
