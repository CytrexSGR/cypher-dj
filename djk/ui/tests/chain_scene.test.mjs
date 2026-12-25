// A scene load on a chain: a newly loaded graph takes its knobs, on and mix with the load; the order of a strip that already has effects moves from the
// bar with the rest, on a strip that had none it goes with the load. Real in-process page server, the core is a log: the receipts come from the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const effekt = (name) => ({ format: 'baukasten/2', name, stimmen: 1, regler_namen: { 1: 'Time' },
  knoten: [{ id: 'e', art: 'eingang' }, { id: 'o', art: 'ausgang' }, { id: 'k1', art: 'regler', nr: 1, min: 0, max: 1, vorgabe: 0.5 }],
  kanten: [{ von: 'e.aus', nach: 'o.x' }] });

/** Saves a scene with two effects in the order 2 1, leaves `before` on the strip, loads the scene and answers the rows that went out with the graph loads. */
async function geladen(t, versatz, before) {
  const s = await echterServer(t, 'chs', versatz);
  for (const n of ['fx-a', 'fx-b', 'fx-c']) fs.writeFileSync(path.join(process.env.CYPHERDJ_BK_ORDNER, `${n}.json`), JSON.stringify(effekt(n)));
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  s.o.setzeGraphenGeladen({ 'deck/1': 'fx-a', 'deck/1.2': 'fx-b' });
  Object.assign(s.o.stand.regler, { 'deck/1/order': 6, 'deck/1.2/mix': 0.4 });
  assert.equal((await s.post('/szene', { aktion: 'sichern', name: 'k' }, CYPHER)).code, 200);
  s.o.setzeGraphenGeladen(before);
  delete s.o.stand.regler['deck/1/order']; delete s.o.stand.regler['deck/1.2/mix'];
  s.log.length = 0;
  let fertig = false;
  const p = s.post('/szene', { aktion: 'laden', name: 'k' }, CYPHER).then((r) => { fertig = true; return r; });
  const gesehen = new Set();
  for (let i = 0; i < 1500 && !fertig; i++) {
    for (const z of s.log.filter((x) => x.typ === 'an_kern' && (x.adresse === '/k/kanal/graph' || x.adresse === '/k/teil'))) {
      if (gesehen.has(z.felder.id)) continue;
      gesehen.add(z.felder.id);
      s.o.vomKern({ adresse: '/q', felder: { id: z.felder.id, quelle: z.felder.quelle, status: 2, ist_sample: 0, ist_beat: 0, grund: '' } });
    }
    await warte(20);
  }
  const antwort = await p;
  assert.equal(antwort.code, 200, JSON.stringify([antwort.j, s.log.filter((x) => /fehler/.test(x.typ))]));
  // the rows of a graph load are due at once (ab_beat = the current beat); the moves of the scene's track lie on the bar ahead
  return s.log.filter((x) => x.typ === 'an_kern' && x.adresse === '/k/teil' && x.felder.ab_beat <= 16).map((x) => x.felder.pfad);
}

test('a strip that already has effects keeps its order until the bar; the new graph gets knobs and mix with its load', async (t) => {
  const rows = await geladen(t, 30, { 'deck/1': 'fx-c' });
  assert.ok(rows.includes('deck/1.2/mix'), JSON.stringify(rows));
  assert.ok(!rows.includes('deck/1/order'), JSON.stringify(rows));
});

test('a strip that had no effect takes the order with the first load', async (t) => {
  const rows = await geladen(t, 31, {});
  assert.ok(rows.includes('deck/1/order'), JSON.stringify(rows));
});
