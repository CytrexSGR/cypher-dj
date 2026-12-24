// Wave 26 E1 and E2: the refusal `belegt` of POST /graph, GET /graph/plaetze and GET /graphen tell one story about a stream channel. An effect graph on erz/<n>
// is an insert (ins/bk/<slot>) of the strom track of stream n, an instrument graph is the slot strom/<n>: the refusal names the slot that holds the graph, the
// slot list shows the insert on the stream slot too, and GET /graphen names every channel that carries a graph (field belegt) next to the unchanged `geladen`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { echterServer, hol } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { schreibeLebt } from '../../generator/src/pattern_state.mjs';
import { stromSpur } from '../project/model.ts';

belegeTestInstanz();
const INST = { format: 'baukasten/2', name: 'inst', stimmen: 1, regler_namen: { 1: 'Rate' }, knoten: [
  { id: 'n', art: 'note' }, { id: 'a', art: 'regler', nr: 1, min: 0, max: 1, vorgabe: 0.25 }, { id: 'o', art: 'ausgang' }], kanten: [] };
const EFF = { format: 'baukasten/2', name: 'eff', stimmen: 1, knoten: [{ id: 'e', art: 'eingang' }, { id: 'o', art: 'ausgang' }], kanten: [] };
const LADEN = new Set(['/erz/strom', '/k/kanal/graph']);
const ack = (o, f, status) => o.vomKern({ adresse: '/q', felder: { id: f.id, quelle: f.quelle, status, ist_sample: 0, ist_beat: 0, grund: '' } });

async function aufbau(t, versatz) {
  const s = await echterServer(t, 'gb', versatz);
  const dir = process.env.CYPHERDJ_BK_ORDNER;
  for (const g of [INST, EFF]) fs.writeFileSync(path.join(dir, `${g.name}.json`), JSON.stringify(g));
  Object.defineProperty(s.o.kern, 'zustand', { get: () => 'verbunden', configurable: true });
  const orig = s.o.kern.sende.bind(s.o.kern);
  s.o.kern.sende = (adresse, f) => {
    const r = orig(adresse, f);
    // control rows are answered inside sende: an open writes some 20 000 of them in packets of 100, a timer would cost a 20 ms poll per packet
    if (adresse === '/k/teil') for (const st of [1, 3]) ack(s.o, f, st);
    if (LADEN.has(adresse)) setTimeout(() => { for (const st of [1, 3]) ack(s.o, f, st); }, 5);
    return r;
  };
  const lebt = () => { for (const n of [5, 6, 9, 10]) { fs.mkdirSync(`${s.muster}${n}`, { recursive: true }); schreibeLebt(`${s.muster}${n}`, { strom: n, ziel: 'x' }); } };
  lebt();
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  s.graph = (daten) => { lebt(); return s.post('/graph', daten); };
  s.projekt = () => s.o.proj.zugang.offen().projekt;
  s.holen = async (pfad) => (await hol(`${s.url}${pfad}`)).json();
  s.platzDe = async (id) => (await s.holen('/graph/plaetze')).plaetze.find((p) => p.id === id);
  return s;
}

test('E1: an instrument refused on a stream whose strom track holds an effect insert names the insert slot, and the way the text gives frees the channel', async (t) => {
  const s = await aufbau(t, 90);
  assert.equal((await s.graph({ kanal: 'erz/10', name: 'eff' })).code, 200);
  const r = await s.graph({ kanal: 'erz/10', name: 'inst' });
  assert.deepEqual([r.code, r.j.fehler, r.j.graph, r.j.art], [409, 'belegt', 'eff', 'effekt'], JSON.stringify(r.j));
  assert.match(r.j.platz, /^ins\/bk\/\d+$/);
  // the slot list tells the same: the insert slot holds that graph, and the stream slot points at it
  assert.equal((await s.platzDe(r.j.platz)).graph, 'eff');
  const strom = await s.platzDe('strom/10');
  assert.equal(strom.graph, null, 'the instrument side of the stream is empty');
  assert.deepEqual(strom.effekt, { platz: r.j.platz, graph: 'eff' });
  assert.ok(r.j.text.includes(r.j.platz) && r.j.text.includes('graph {kanal: "erz/10", name: ""}'), r.j.text);
  // GET /graphen: `geladen` keeps its shape (the page reads it), `belegt` names the channel
  const g = await s.holen('/graphen');
  assert.deepEqual(g.geladen, {});
  assert.deepEqual(g.belegt['erz/10'], { graph: 'eff', art: 'effekt', platz: r.j.platz });
  // follow the text
  const frei = await s.graph({ kanal: 'erz/10', name: '' });
  assert.equal(frei.code, 200, JSON.stringify(frei.j));
  assert.equal(frei.j.entfernt, true);
  assert.equal((await s.platzDe('strom/10')).effekt, undefined);
  assert.deepEqual((await s.holen('/graphen')).belegt, {});
  assert.equal((await s.graph({ kanal: 'erz/10', name: 'inst' })).code, 200);
});

test('E1: an effect refused on a stream that plays an instrument names the stream slot; belegt of GET /graphen carries the instrument too', async (t) => {
  const s = await aufbau(t, 91);
  assert.equal((await s.graph({ kanal: 'erz/5', name: 'inst' })).code, 200);
  const r = await s.graph({ kanal: 'erz/5', name: 'eff' });
  assert.deepEqual([r.code, r.j.fehler, r.j.graph, r.j.art, r.j.platz], [409, 'belegt', 'inst', 'instrument', 'strom/5'], JSON.stringify(r.j));
  assert.ok(r.j.text.includes('strom/5') && r.j.text.includes('graph {kanal: "erz/5", name: ""}'), r.j.text);
  assert.equal((await s.platzDe('strom/5')).graph, 'inst');
  assert.equal((await s.platzDe('strom/5')).effekt, undefined);
  const g = await s.holen('/graphen');
  assert.deepEqual(g.geladen, { 'erz/5': 'inst' });
  assert.deepEqual(g.belegt, { 'erz/5': { graph: 'inst', art: 'instrument', platz: 'strom/5' } });
});

test('E2: belegt names console channels with their own id as the slot and every stream channel once', async (t) => {
  const s = await aufbau(t, 92);
  assert.equal((await s.graph({ kanal: 'deck/1', name: 'eff' })).code, 200);
  assert.equal((await s.graph({ kanal: 'erz/6', name: 'inst' })).code, 200);
  assert.equal((await s.graph({ kanal: 'erz/9', name: 'eff' })).code, 200);
  const g = await s.holen('/graphen');
  assert.deepEqual(Object.keys(g.belegt).sort(), ['deck/1', 'erz/6', 'erz/9']);
  assert.equal(g.belegt['deck/1'].platz, 'deck/1');
  assert.equal(g.belegt['deck/1'].art, 'effekt');
  assert.equal(g.belegt['erz/6'].platz, 'strom/6');
  assert.equal(g.belegt['erz/9'].art, 'effekt');
  assert.match(g.belegt['erz/9'].platz, /^ins\/bk\//);
  assert.deepEqual(g.geladen, { 'deck/1': 'eff', 'erz/6': 'inst' }, 'geladen: unchanged shape, the insert of erz/9 is not in it');
  for (const [kanal, e] of Object.entries(g.belegt)) assert.equal((await s.platzDe(e.platz)).graph, e.graph, kanal);
});

test('E1: a strom track with two effect inserts: the refusal names both slots and graph "" frees the channel in one step', async (t) => {
  const s = await aufbau(t, 95);
  assert.equal((await s.graph({ kanal: 'erz/9', name: 'eff' })).code, 200);
  const spur = stromSpur(s.projekt(), 9);
  const rev = s.projekt().rev;
  const a = await s.o.proj.sitzung.aendern({ rev, label: 'second insert', befehle: [{ befehl: 'insert_setzen', strang_id: spur.id, pos: 1, art: 'bk', graph: 'eff' }] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const r = await s.graph({ kanal: 'erz/9', name: 'inst' });
  assert.equal(r.code, 409);
  const slots = (await s.platzDe('strom/9')).effekt;
  assert.equal(slots.weitere.length, 1);
  assert.ok(r.j.text.includes(slots.platz) && r.j.text.includes(slots.weitere[0]), r.j.text);
  const frei = await s.graph({ kanal: 'erz/9', name: '' });
  assert.deepEqual([frei.code, frei.j.entfernt, frei.j.inserts_entfernt], [200, true, 2], JSON.stringify(frei.j));
  assert.equal((await s.platzDe('strom/9')).effekt, undefined);
  assert.equal((await s.graph({ kanal: 'erz/9', name: 'inst' })).code, 200);
});
