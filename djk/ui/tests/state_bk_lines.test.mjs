// Wave 26 E3: the knob rows <channel>/bk/<k> of /lage. The core keeps its row table when a graph leaves a channel, so the mirror holds rows of graphs that are gone
// (erz/2/bk/1..56 on a stream that plays Surge, erz/7/bk/5 and 6 for a graph with four knobs). /lage shows a row only while a graph on that channel has that knob.
// The mirror itself keeps the value: the same graph loaded again without defaults (a restore) finds it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { echterServer, hol } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { schreibeLebt } from '../../generator/src/pattern_state.mjs';
import { bkAbweichend } from '../server_kopf.ts';

belegeTestInstanz();
const knoten = (nrs) => [{ id: 'n', art: 'note' }, ...nrs.map((nr) => ({ id: `r${nr}`, art: 'regler', nr, min: 0, max: 1, vorgabe: nr === 1 ? 0.25 : 0.5 })), { id: 'o', art: 'ausgang' }];
const VIER = { format: 'baukasten/2', name: 'vier', stimmen: 1, regler_namen: { 1: 'A', 2: 'B', 3: 'C', 4: 'D' }, knoten: knoten([1, 2, 3, 4]), kanten: [] };
const ZWEI = { format: 'baukasten/2', name: 'zwei', stimmen: 1, regler_namen: { 1: 'A', 3: 'C' }, knoten: knoten([1, 3]), kanten: [] };
const LADEN = new Set(['/erz/strom', '/k/kanal/graph']);
const ack = (o, f, status) => o.vomKern({ adresse: '/q', felder: { id: f.id, quelle: f.quelle, status, ist_sample: 0, ist_beat: 0, grund: '' } });

async function aufbau(t, versatz) {
  const s = await echterServer(t, 'lb', versatz);
  for (const g of [VIER, ZWEI]) fs.writeFileSync(path.join(process.env.CYPHERDJ_BK_ORDNER, `${g.name}.json`), JSON.stringify(g));
  Object.defineProperty(s.o.kern, 'zustand', { get: () => 'verbunden', configurable: true });
  const orig = s.o.kern.sende.bind(s.o.kern);
  s.o.kern.sende = (adresse, f) => {
    const r = orig(adresse, f);
    // control rows are answered inside sende: an open writes some 20 000 of them in packets of 100, a timer would cost a 20 ms poll per packet
    if (adresse === '/k/teil') for (const st of [1, 3]) ack(s.o, f, st);
    if (LADEN.has(adresse)) setTimeout(() => { for (const st of [1, 3]) ack(s.o, f, st); }, 5);
    return r;
  };
  s.lebt = () => { for (const n of [5, 6, 7, 9, 10]) { fs.mkdirSync(`${s.muster}${n}`, { recursive: true }); schreibeLebt(`${s.muster}${n}`, { strom: n, ziel: 'x' }); } };
  s.lebt();
  s.zeile = (pfad, wert) => s.o.vomKern({ adresse: '/e/regler', felder: { pfad, wert } });
  s.graph = (daten) => { s.lebt(); return s.post('/graph', daten); };
  s.bk = async (kanal) => Object.fromEntries(Object.entries((await (await hol(`${s.url}/lage`)).json()).regler).filter(([p]) => p.startsWith(`${kanal}/bk/`)));
  return s;
}

test('E3: bkAbweichend drops a row of a channel without a graph and a row of a knob the graph does not have', async (t) => {
  const s = await aufbau(t, 93);
  const wert = (p, w, geladen) => bkAbweichend(p, w, geladen);
  assert.equal(wert('erz/2/bk/1', 0.9, {}), false, 'no graph on the channel');
  assert.equal(wert('erz/7/bk/5', 0.05, { 'erz/7': 'vier' }), false, 'knob 5 is not a knob of the graph');
  assert.equal(wert('erz/7/bk/4', 0.9, { 'erz/7': 'vier' }), true);
  assert.equal(wert('erz/7/bk/1', 0.25, { 'erz/7': 'vier' }), false, 'the graph default is no deviation');
  assert.equal(wert('erz/7/bk/2', 0.5, { 'erz/7': 'vier' }), false);
  assert.equal(wert('erz/7/bk/1', 0.9, { 'erz/7': 'graph-ohne-datei' }), true, 'a graph file that cannot be read: no judgement, the row stays as before');
  assert.equal(s.o !== undefined, true);
});

test('E3: /lage shows a knob row only while a graph on the channel has that knob; the mirror keeps the value for a return', async (t) => {
  const s = await aufbau(t, 94);
  for (const k of [1, 2, 3, 4, 5, 6]) { s.zeile(`erz/2/bk/${k}`, 0.9); s.zeile(`erz/7/bk/${k}`, 0.9); }
  assert.deepEqual(await s.bk('erz/2'), {}, 'no graph on erz/2: nothing');
  assert.deepEqual(await s.bk('erz/7'), {}, 'no graph on erz/7 either');
  assert.equal((await s.graph({ kanal: 'erz/7', name: 'vier', vorgaben: false })).code, 200);
  assert.deepEqual(await s.bk('erz/7'), { 'erz/7/bk/1': 0.9, 'erz/7/bk/2': 0.9, 'erz/7/bk/3': 0.9, 'erz/7/bk/4': 0.9 }, 'knobs 5 and 6 are not rows of this graph');
  assert.equal((await s.graph({ kanal: 'erz/7', name: 'zwei', vorgaben: false })).code, 200);
  assert.deepEqual(await s.bk('erz/7'), { 'erz/7/bk/1': 0.9, 'erz/7/bk/3': 0.9 }, 'the graph changed: only its own knobs');
  assert.equal((await s.graph({ kanal: 'erz/7', name: '' })).code, 200);
  assert.deepEqual(await s.bk('erz/7'), {}, 'the graph left the channel');
  assert.equal(s.o.stand.regler['erz/7/bk/4'], 0.9, 'the mirror still holds the value');
  assert.equal((await s.graph({ kanal: 'erz/7', name: 'vier', vorgaben: false })).code, 200, 'the same graph returns without defaults (a restore)');
  assert.equal((await s.bk('erz/7'))['erz/7/bk/4'], 0.9);
});
