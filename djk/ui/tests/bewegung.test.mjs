// Standstill reading: how many bars ago did each sounding stream and the mixer last change (GET /bewegung, hand tool analyse_live).
// Pure book first (injected clock), then the route on the stand-in kern.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BewegungsBuch, bewegungStand, bewegungBereich, STILLSTAND_TAKTE } from '../areas/live/bewegung.ts';
import { stapel } from './support/media_library.mjs';

const BAR_MS = 1875;   // 128 BPM, 4 beats: 60000 / 128 * 4 / 2 ... one bar = 1875 ms
const ein = (buch, jetzt, extra = {}) => bewegungStand({ buch, jetzt, bpm: 128, proTakt: 4, stroeme: [], ...extra });

test('bewegungStand: bars since the last change per sounding stream, from the pattern time, a graph or a sound write, and a scene load', () => {
  const t0 = 1_000_000;
  const buch = new BewegungsBuch(t0 - 100 * BAR_MS);
  buch.vermerke('erz/5', 'graph', t0 - 3 * BAR_MS);
  const r = ein(buch, t0, { stroeme: [{ kanal: 'erz/1', musterMs: t0 - 12 * BAR_MS }, { kanal: 'erz/5', musterMs: t0 - 20 * BAR_MS }] });
  assert.deepEqual(r.stroeme.map((s) => [s.kanal, s.seit_takten, s.quelle]), [['erz/1', 12, 'muster'], ['erz/5', 3, 'graph']]);
  // a scene load counts for every stream and the mixer
  buch.vermerkeSzene(t0 - 1 * BAR_MS);
  const s = ein(buch, t0, { stroeme: [{ kanal: 'erz/1', musterMs: t0 - 12 * BAR_MS }] });
  assert.deepEqual([s.stroeme[0].seit_takten, s.stroeme[0].quelle, s.mischer.seit_takten, s.mischer.quelle], [1, 'szene', 1, 'szene']);
});

test('bewegungStand: a stream without any known write reads from the start of the page server and says so', () => {
  const t0 = 5_000_000;
  const buch = new BewegungsBuch(t0 - 9 * BAR_MS);
  const r = ein(buch, t0, { stroeme: [{ kanal: 'erz/2', musterMs: null }] });
  assert.equal(r.stroeme[0].seit_takten, 9);
  assert.equal(r.stroeme[0].quelle, 'seit_start');
  assert.equal(r.mischer.quelle, 'seit_start');
});

test('bewegungStand: one line when everything stood still for 8 bars or more, none when anything moved, none without a sounding stream, none without tempo', () => {
  assert.equal(STILLSTAND_TAKTE, 8);
  const t0 = 9_000_000;
  const buch = new BewegungsBuch(t0 - 50 * BAR_MS);
  buch.vermerke('mischer', 'regler', t0 - 10 * BAR_MS);
  const still = ein(buch, t0, { stroeme: [{ kanal: 'erz/1', musterMs: t0 - 14 * BAR_MS }, { kanal: 'erz/5', musterMs: t0 - 9 * BAR_MS }] });
  assert.equal(still.still, true);
  assert.equal(still.still_seit_takten, 9);
  assert.match(still.zeile, /^Nothing changed for 9 bars: no pattern, sound or mixer move\./);
  assert.match(still.zeile, /Change something/);
  // the mixer moved 2 bars ago: not still
  buch.vermerke('mischer', 'regler', t0 - 2 * BAR_MS);
  const bewegt = ein(buch, t0, { stroeme: [{ kanal: 'erz/1', musterMs: t0 - 14 * BAR_MS }] });
  assert.equal(bewegt.still, false);
  assert.equal(bewegt.zeile, null);
  // a stream moved 7 bars ago: not still (the line needs 8)
  const sieben = ein(new BewegungsBuch(t0 - 50 * BAR_MS), t0, { stroeme: [{ kanal: 'erz/1', musterMs: t0 - 7 * BAR_MS }] });
  assert.equal(sieben.still, false);
  // nothing sounds, no tempo
  assert.equal(ein(new BewegungsBuch(t0 - 50 * BAR_MS), t0).zeile, null);
  const ohneTempo = bewegungStand({ buch, jetzt: t0, bpm: null, proTakt: 4, stroeme: [{ kanal: 'erz/1', musterMs: 0 }] });
  assert.equal(ohneTempo.zeile, null);
  assert.equal(ohneTempo.stroeme[0].seit_takten, null);
});

test('bewegungStand: a book keeps the newest of several writes and ignores an older one', () => {
  const buch = new BewegungsBuch(0);
  buch.vermerke('erz/6', 'graph', 5000);
  buch.vermerke('erz/6', 'klang', 3000);
  const r = ein(buch, 5000 + 2 * BAR_MS, { stroeme: [{ kanal: 'erz/6', musterMs: null }] });
  assert.equal(r.stroeme[0].seit_takten, 2);
  assert.equal(r.stroeme[0].quelle, 'graph');
});

test('GET /bewegung: a mixer move through POST /regler reads as 0 bars ago, the answer has the shape of the book', async (t) => {
  const { url } = await stapel(t);
  const vor = await (await fetch(`${url}/bewegung`)).json();
  assert.equal(typeof vor.bpm, 'number');
  assert.ok(Array.isArray(vor.stroeme));
  assert.equal(vor.mischer.quelle, 'seit_start');
  // the kern reports a control only on change: the first POST is already a move
  let nach = null;
  await new Promise((ok) => setTimeout(ok, 2100));   // the replay window right after the start of the server
  // ab 'takt': stamped at the next bar line, so a starved stand-in still gets the packet in time and echoes the row there. With 'jetzt' the stamp is a few ms ahead;
  // a stand-in that got its turn later refused the packet "zu_spaet" (receipt 4) and never echoed, so the book never saw a move ("seit_start" in CI runs 407 and 408;
  // 3 of 3 runs with 16 busy processes on the test's core). The echo comes at the bar line (1.9 s at 128 BPM): wait for it, the cap only bounds a hang.
  const r = await fetch(`${url}/regler`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pfad: 'color/param', nach: 0.6, ab: 'takt' }) });
  assert.equal(r.status, 200, await r.clone().text());
  for (let n = 0; n < 750; n++) {   // the kern echo arrives at the bar line
    await new Promise((ok) => setTimeout(ok, 20));
    nach = await (await fetch(`${url}/bewegung`)).json();
    if (nach.mischer.quelle === 'regler') break;
  }
  assert.equal(nach.mischer.quelle, 'regler');
  assert.equal(nach.mischer.seit_takten, 0);
});

test('bewegungBereich: the first report of a control is a move, the replay after a hello and an unchanged value are not; a Baukasten knob counts for its stream', () => {
  const buch = new BewegungsBuch(0);
  let jetzt = 10_000;
  const b = bewegungBereich({}, { buch, bpm: () => 128, proTakt: () => 4, stroeme: () => [], jetzt: () => jetzt });
  const quelle = (k) => buch.letzte(k).quelle;
  // right after the start of the server the kern replays the controls it knows: no move
  jetzt = 10_500;
  b.ereignis('/e/regler', { pfad: 'erz/5/fader', wert: 0.5 });
  assert.equal(quelle('mischer'), 'seit_start');
  jetzt = 20_000;
  b.ereignis('/e/regler', { pfad: 'erz/5/fader', wert: 0.5 });   // unchanged
  assert.equal(quelle('mischer'), 'seit_start');
  b.ereignis('/e/regler', { pfad: 'erz/5/fader', wert: 0.6 });
  assert.equal(quelle('mischer'), 'regler');
  // a control not seen before: its first report is a move
  assert.equal(quelle('erz/5'), 'seit_start');
  b.ereignis('/e/regler', { pfad: 'erz/5/bk/3', wert: 0.1 });
  assert.equal(quelle('erz/5'), 'regler');
  // the first hello of a generation opens a replay window; a keep-alive hello of the same generation does not
  jetzt = 25_000;
  b.ereignis('/k/willkommen', { generation: 0 });
  b.ereignis('/e/regler', { pfad: 'erz/8/bk/1', wert: 0.3 });
  assert.equal(quelle('erz/8'), 'seit_start');
  jetzt = 28_000;
  b.ereignis('/k/willkommen', { generation: 0 });
  b.ereignis('/e/regler', { pfad: 'erz/8/bk/2', wert: 0.3 });
  assert.equal(quelle('erz/8'), 'regler');
  jetzt = 30_000;
  b.ereignis('/k/willkommen', { generation: 1 });
  b.ereignis('/e/regler', { pfad: 'erz/6/bk/1', wert: 0.3 });
  assert.equal(quelle('erz/6'), 'seit_start');
  jetzt = 33_000;
  b.ereignis('/e/regler', { pfad: 'erz/6/bk/1', wert: 0.4 });
  assert.equal(quelle('erz/6'), 'regler');
  // graphs: the core names the stream slot strom/<n>, the book keys erz/<n>
  b.ereignis('/e/graph', { kanal: 'strom/6', name: '' });
  assert.equal(quelle('erz/7'), 'seit_start');
  b.ereignis('/e/graph', { kanal: 'strom/7', name: 'acid' });
  assert.equal(quelle('erz/7'), 'seit_start');
  b.ereignis('/e/graph', { kanal: 'strom/7', name: 'bass' });
  assert.equal(quelle('erz/7'), 'graph');
  b.ereignis('/uhr', { beat: 1 });   // other addresses are ignored
});
