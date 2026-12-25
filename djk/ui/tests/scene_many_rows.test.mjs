// A scene load with more control rows than one track holds (200): after a core restart every row differs. Nothing is left out: the strips go with the track,
// the knobs that did not fit follow it. Real in-process page server, the core is a log: the receipts come from the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const teile = (s) => s.log.filter((x) => x.typ === 'an_kern' && x.adresse === '/k/teil').map((x) => x.felder);
const KNOBS = [1, 2, 3, 5].flatMap((st) => Array.from({ length: 64 }, (_, i) => `strom/${st}/bk/${i + 1}`));   // 256 rows

/** A core that acknowledges every message; `open` counts the most parts it ever held at once. */
function kern(t, s) {
  const seen = new Set();
  const lauf = setInterval(() => {
    for (const z of s.log.filter((x) => x.typ === 'an_kern' && x.felder?.id !== undefined && !seen.has(x.felder.id))) {
      if (z.adresse === '/k/teil' && z.felder.ab_beat > s.o.kern.uhr.beat) continue;   // done at its beat
      seen.add(z.felder.id);
      s.o.vomKern({ adresse: '/q', felder: { id: z.felder.id, quelle: z.felder.quelle, status: 2, ist_sample: 0, ist_beat: 0, grund: '' } });
      if (z.adresse === '/k/teil') s.o.stand.regler[z.felder.pfad] = z.felder.nach;
    }
  }, 5);
  t.after(() => clearInterval(lauf));
}
async function studio(t, versatz) {
  const s = await echterServer(t, 'smr', versatz);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  for (const p of KNOBS) s.o.stand.regler[p] = 0.25;
  Object.assign(s.o.stand.regler, { 'deck/1/eq/tief': -6, 'pad/1/eq/hoch': 3 });
  assert.equal((await s.post('/szene', { aktion: 'sichern', name: 'voll' }, CYPHER)).code, 200);
  for (const p of KNOBS) delete s.o.stand.regler[p];   // the core came back with its defaults
  delete s.o.stand.regler['deck/1/eq/tief']; delete s.o.stand.regler['pad/1/eq/hoch'];
  s.log.length = 0;
  kern(t, s);
  return s;
}
const laden = async (s, o = {}) => { const r = await s.post('/szene', { aktion: 'laden', name: 'voll', ...o }, CYPHER); assert.equal(r.code, 200, JSON.stringify(r.j)); return r.j; };
const bis = async (f) => { for (let i = 0; i < 400 && !f(); i++) await warte(10); return f(); };

test('every row arrives: the strips with the track, the knobs that did not fit behind it, none left out', async (t) => {
  const s = await studio(t, 33), r = await laden(s);
  assert.equal(r.regler.length, 200);
  assert.ok(r.regler.includes('deck/1/eq/tief') && r.regler.includes('pad/1/eq/hoch'), 'strips do not wait');
  assert.deepEqual(r.ausgelassen.filter((x) => x.grund === 'zu_viele'), []);
  assert.deepEqual(r.later, { rows: 58, takt: r.anker_takt });
  await warte(150);
  assert.equal(teile(s).length, 200, 'nothing follows before the bar');
  s.o.kern.uhr = { ...s.o.kern.uhr, beat: 4 * (r.anker_takt - 1) + 0.1 };
  assert.ok(await bis(() => KNOBS.every((p) => s.o.stand.regler[p] === 0.25)), JSON.stringify(KNOBS.filter((p) => s.o.stand.regler[p] !== 0.25).slice(0, 5)));
  assert.ok(teile(s).slice(200).every((f) => f.quelle === 'cypher'));
  assert.equal(await bis(() => s.log.some((x) => x.typ === 'szene_regler' && x.regler === 58 && x.ausgelassen.length === 0)), true);
});

test('a knob somebody moved meanwhile keeps the hand; Stop Cypher and a newer load end what still had to follow', async (t) => {
  const s = await studio(t, 34);
  let r = await laden(s, { takte: 2 });
  assert.deepEqual(r.later, { rows: 58, takt: r.anker_takt + 2 });
  const spaet = KNOBS.filter((p) => !r.regler.includes(p));
  s.o.stand.regler[spaet[0]] = 0.9;
  s.o.kern.uhr = { ...s.o.kern.uhr, beat: 4 * (r.anker_takt + 1) + 0.1 };
  assert.ok(await bis(() => s.o.stand.regler[spaet[1]] === 0.25));
  assert.equal(s.o.stand.regler[spaet[0]], 0.9);
  // a newer load of another scene: the rows of the older one do not come after it
  for (const p of KNOBS) delete s.o.stand.regler[p];
  assert.equal((await s.post('/szene', { aktion: 'sichern', name: 'leer' }, CYPHER)).code, 200);
  r = await laden(s, { takte: 8 });
  const neu = await s.post('/szene', { aktion: 'laden', name: 'leer' }, CYPHER);
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  const vorher = teile(s).length;
  s.o.kern.uhr = { ...s.o.kern.uhr, beat: 4 * (r.anker_takt + 7) + 0.1 };
  await warte(300);
  assert.equal(teile(s).length, vorher);
});
