// Wave 4 lane A (D2): GET /graph/plaetze and POST /graph/platz {id, name|null}. Real in-process page server, the core is a log that acknowledges every
// message (pattern of graph_container.test.mjs). POST /graph/platz delegates to the existing load paths and answers with their errors.
import { pultChainExtraSlots, pultContainerPfad } from '../../contract/pult.ts';
const KONSOLE = [...pultContainerPfad, 'fx/3', 'fx/4', 'master', ...pultChainExtraSlots];   // the further slots of the effect chains follow the strips
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { echterServer, hol } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { schreibeLebt } from '../../generator/src/pattern_state.mjs';
import { stromSpur } from '../project/model.ts';

belegeTestInstanz();
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const bis = async (f, ms = 30000) => { for (let i = 0; i < ms / 20 && !(await f()); i++) await warte(20); return f(); };
const INST = { format: 'baukasten/2', name: 'inst', stimmen: 1, regler_namen: { 1: 'Rate', 3: 'Tone' }, knoten: [
  { id: 'n', art: 'note' }, { id: 'a', art: 'regler', nr: 1, min: 0, max: 1, vorgabe: 0.25 }, { id: 'b', art: 'regler', nr: 3, min: 0, max: 1, vorgabe: 0.75 }, { id: 'o', art: 'ausgang' }], kanten: [] };
const INST2 = { ...INST, name: 'inst2' };
const EFF = { format: 'baukasten/2', name: 'eff', stimmen: 1, regler_namen: { 2: 'Mix' }, knoten: [{ id: 'e', art: 'eingang' }, { id: 'o', art: 'ausgang' }], kanten: [] };
const EFF2 = { ...EFF, name: 'eff2' };

const LADEN = new Set(['/erz/strom', '/k/kanal/graph']);
const ladungen = (s) => s.log.filter((z) => z.typ === 'an_kern' && LADEN.has(z.adresse));
const ack = (o, f, status) => o.vomKern({ adresse: '/q', felder: { id: f.id, quelle: f.quelle, status, ist_sample: 0, ist_beat: 0, grund: '' } });

async function aufbau(t, versatz, { spuren = [] } = {}) {
  const s = await echterServer(t, 'gp', versatz);
  const dir = process.env.CYPHERDJ_BK_ORDNER;
  for (const g of [INST, INST2, EFF, EFF2]) fs.writeFileSync(path.join(dir, `${g.name}.json`), JSON.stringify(g));
  Object.defineProperty(s.o.kern, 'zustand', { get: () => 'verbunden', configurable: true });
  const orig = s.o.kern.sende.bind(s.o.kern);
  s.o.kern.sende = (adresse, f) => {
    const r = orig(adresse, f);
    // control rows are answered inside sende: an open writes some 20 000 of them in packets of 100, a timer would cost a 20 ms poll per packet
    if (adresse === '/k/teil') for (const st of [1, 3]) ack(s.o, f, st);
    if (LADEN.has(adresse)) setTimeout(() => { for (const st of [1, 3]) ack(s.o, f, st); }, 5);
    return r;
  };
  s.lebt = () => { for (const n of [5, 6, 9, 10]) { fs.mkdirSync(`${s.muster}${n}`, { recursive: true }); schreibeLebt(`${s.muster}${n}`, { strom: n, ziel: 'x' }); } };
  s.lebt();
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  for (const n of spuren) await aendere(s, [{ befehl: 'strom_spur_neu', strom: n }]);
  s.log.length = 0;
  s.platz = (daten, kopf = {}) => { s.lebt(); return s.post('/graph/platz', daten, kopf); };
  s.plaetze = async (q = '') => { const r = await hol(`${s.url}/graph/plaetze${q}`); return { code: r.status, j: await r.json() }; };
  s.eintrag = async (id) => (await s.plaetze()).j.plaetze.find((p) => p.id === id);
  return s;
}
async function aendere(s, befehle) {
  const r = await s.o.proj.sitzung.aendern({ rev: s.projekt().rev, label: 'test', befehle }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  return r;
}
const bkInsert = (s, n) => (stromSpur(s.projekt(), n)?.inserts ?? []).find((i) => i.art === 'bk');

test('GET /graph/plaetze lists the console and stream slots; ?ebene filters; a bad ebene is 400', async (t) => {
  const s = await aufbau(t, 1);
  const r = await s.plaetze();
  assert.equal(r.code, 200);
  assert.deepEqual(r.j.plaetze.map((p) => p.id), [...KONSOLE,
    'strom/1', 'strom/2', 'strom/3', 'strom/5', 'strom/6', 'strom/7', 'strom/9', 'strom/10']);
  const pult = await s.plaetze('?ebene=pult');
  assert.deepEqual(pult.j.plaetze.map((p) => p.id), KONSOLE);
  const modul = await s.plaetze('?ebene=modul');
  assert.ok(modul.j.plaetze.every((p) => p.ebene === 'modul') && modul.j.plaetze.length === 8);
  assert.equal((await s.plaetze('?ebene=block')).code, 400);
  assert.deepEqual((await s.plaetze('?ebene=block')).j, { fehler: 'ebene' });
});

test('POST /graph/platz on a console slot goes the /k/kanal/graph way and answers like POST /graph; GET shows it with knob names', async (t) => {
  const s = await aufbau(t, 2);
  const r = await s.platz({ id: 'deck/1', name: 'eff' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.ok, true);
  assert.equal(r.j.kanal, 'deck/1');
  assert.equal(r.j.name, 'eff');
  const l = ladungen(s);
  assert.equal(l.length, 1);
  assert.equal(l[0].adresse, '/k/kanal/graph');
  assert.deepEqual({ ...l[0].felder, id: 0 }, { id: 0, quelle: 'andreas', kanal: 'deck/1', name: 'eff' });
  assert.ok(await bis(async () => (await s.eintrag('deck/1')).graph === 'eff'));
  const p = await s.eintrag('deck/1');
  assert.deepEqual(p.knoepfe.map((k) => [k.k, k.name]), [[2, 'Mix']]);
  assert.equal(p.knopf_praefix, 'deck/1/bk/');
  // null clears
  const aus = await s.platz({ id: 'deck/1', name: null });
  assert.equal(aus.code, 200, JSON.stringify(aus.j));
  assert.equal(aus.j.name, '');
  assert.ok(await bis(async () => (await s.eintrag('deck/1')).graph === null));
});

test('POST /graph/platz on a stream slot goes the /erz/strom way; the slot shows the graph after the load', async (t) => {
  const s = await aufbau(t, 3);
  const r = await s.platz({ id: 'strom/5', name: 'inst' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const l = ladungen(s);
  assert.equal(l.length, 1);
  assert.equal(l[0].adresse, '/erz/strom');
  assert.deepEqual({ ...l[0].felder, id: 0 }, { id: 0, quelle: 'andreas', strom: 5, ziel: 'bk:inst' });
  assert.ok(await bis(async () => (await s.eintrag('strom/5')).graph === 'inst'));
  assert.equal((await s.platz({ id: 'strom/5', name: null })).code, 200);
  assert.ok(await bis(async () => (await s.eintrag('strom/5')).graph === null));
});

test('falsche_art: an instrument graph on an effect slot and the reverse, nothing is sent; stream 1 takes no graph', async (t) => {
  const s = await aufbau(t, 4);
  const a = await s.platz({ id: 'deck/1', name: 'inst' });
  assert.deepEqual([a.code, a.j.fehler, a.j.art], [400, 'falsche_art', 'instrument']);
  const b = await s.platz({ id: 'strom/5', name: 'eff' });
  assert.deepEqual([b.code, b.j.fehler, b.j.art], [400, 'falsche_art', 'effekt']);
  const c = await s.platz({ id: 'strom/1', name: 'inst' });
  assert.deepEqual([c.code, c.j.fehler], [400, 'falsche_art']);
  assert.equal(ladungen(s).length, 0);
  assert.equal(s.log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/teil').length, 0);
});

test('unbekannter_platz (404) for ids that are not slots; the errors of the load path pass through (unbekannt, name, body)', async (t) => {
  const s = await aufbau(t, 5);
  for (const id of ['deck/3', 'fx/1', 'bus/1', 'strom/4', 'erz/2', 'ins/bk/1', 'spur/1/bk', 'nix']) {
    const r = await s.platz({ id, name: 'eff' });
    assert.deepEqual([r.code, r.j.fehler], [404, 'unbekannter_platz'], id);
  }
  assert.equal((await s.platz({ id: 7, name: 'eff' })).code, 400);
  assert.equal((await s.platz({ name: 'eff' })).code, 400);
  const unbekannt = await s.platz({ id: 'deck/1', name: 'gibt-es-nicht' });
  assert.deepEqual([unbekannt.code, unbekannt.j.fehler], [404, 'unbekannt']);
  const name = await s.platz({ id: 'deck/1', name: 'Gross Geschrieben' });
  assert.deepEqual([name.code, name.j.fehler], [400, 'name']);
  const zahl = await s.platz({ id: 'deck/1', name: 5 });
  assert.equal(zahl.code, 400);
  assert.equal(ladungen(s).length, 0);
});

test('a refusal of the core passes through as 200 with the quittung, like POST /graph', async (t) => {
  const s = await aufbau(t, 6);
  s.o.kern.sende = (adresse, f) => { if (LADEN.has(adresse)) setTimeout(() => { ack(s.o, f, 6); }, 5); };
  const r = await s.platz({ id: 'deck/2', name: 'eff' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.quittung?.status, 6);
  assert.equal((await s.eintrag('deck/2')).graph, null, 'the slot shows what the core holds, not the refused request');
});

test('clearing an empty stream slot does not touch the effect insert of its strom track', async (t) => {
  const s = await aufbau(t, 7, { spuren: [5] });
  assert.equal((await s.post('/graph', { kanal: 'erz/5', name: 'eff' })).code, 200);
  const insertId = bkInsert(s, 5)?.id;
  assert.ok(insertId, 'the effect on erz/5 is a bk insert');
  s.log.length = 0;
  const r = await s.platz({ id: 'strom/5', name: null });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(bkInsert(s, 5)?.id, insertId, 'the insert stays');
  assert.equal(ladungen(s).length, 0, 'nothing is sent to the core for an empty slot');
});

test('arrangement insert slot: listed after the insert exists, graph replaced by name, removed by null; instrument graphs are falsche_art', async (t) => {
  const s = await aufbau(t, 8, { spuren: [5] });
  assert.equal((await s.post('/graph', { kanal: 'erz/5', name: 'eff' })).code, 200);
  const ins = bkInsert(s, 5);
  const e = await s.eintrag(`ins/bk/${ins.slot}`);
  assert.equal(e.graph, 'eff');
  assert.deepEqual(e.arten, ['effekt']);
  assert.equal(e.besitzer, 'projekt');
  assert.equal(e.knopf_praefix, `ins/bk/${ins.slot}/k`);
  assert.deepEqual(e.ort, { art: 'spur', ref: stromSpur(s.projekt(), 5).nr });
  const rev = s.projekt().rev;
  const r = await s.platz({ id: e.id, name: 'eff2' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(bkInsert(s, 5).graph, 'eff2');
  assert.equal((stromSpur(s.projekt(), 5).inserts ?? []).filter((i) => i.art === 'bk').length, 1, 'replaced, not added');
  assert.equal(r.j.insert_id, bkInsert(s, 5).id);
  assert.equal(s.projekt().rev, rev + 1, 'one project step (one undo)');
  const falsch = await s.platz({ id: e.id, name: 'inst' });
  assert.deepEqual([falsch.code, falsch.j.fehler], [400, 'falsche_art']);
  assert.equal(bkInsert(s, 5).graph, 'eff2');
  const unbekannt = await s.platz({ id: e.id, name: 'gibt-es-nicht' });
  assert.deepEqual([unbekannt.code, unbekannt.j.fehler], [404, 'unbekannt']);
  const weg = await s.platz({ id: e.id, name: null });
  assert.equal(weg.code, 200, JSON.stringify(weg.j));
  assert.equal(bkInsert(s, 5), undefined);
  assert.deepEqual((await s.platz({ id: e.id, name: 'eff' })).j.fehler, 'unbekannter_platz', 'the slot is gone with its insert');
});

test('arrangement bk track slot: graph replaced through spur_aendern, effect graphs are falsche_art, null is nicht_leerbar', async (t) => {
  const s = await aufbau(t, 9);
  await aendere(s, [{ befehl: 'spur_neu', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'inst', parameter: { k1: 0.9 } } }]);
  const spur = s.projekt().spuren.find((x) => x.geraet?.name === 'bk');
  const id = `spur/${spur.nr}/bk`;
  const e = await s.eintrag(id);
  assert.equal(e.graph, 'inst');
  assert.deepEqual(e.arten, ['instrument']);
  assert.deepEqual(e.knoepfe, [{ k: 1, name: 'Rate', wert: 0.9 }, { k: 3, name: 'Tone', wert: 0.5 }]);
  const r = await s.platz({ id, name: 'inst2' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(s.projekt().spuren.find((x) => x.id === spur.id).geraet.graph, 'inst2');
  const falsch = await s.platz({ id, name: 'eff' });
  assert.deepEqual([falsch.code, falsch.j.fehler], [400, 'falsche_art']);
  const leer = await s.platz({ id, name: null });
  assert.deepEqual([leer.code, leer.j.fehler], [400, 'nicht_leerbar']);
  assert.equal(s.projekt().spuren.find((x) => x.id === spur.id).geraet.graph, 'inst2');
});

test('the source header of Cypher reaches the core message', async (t) => {
  const s = await aufbau(t, 10);
  const r = await s.platz({ id: 'deck/1', name: 'eff' }, { 'x-djk-quelle': 'cypher' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(ladungen(s)[0].felder.quelle, 'cypher');
});

// ---- A2 (D3): the core reports a stream slot as strom/<n> (osc.json graph_platz), the page keys it as erz/<n> (POST /graph, graphen_geladen) ----
const eg = (o, kanal, name) => o.vomKern({ adresse: '/e/graph', felder: { kanal, name } });
const geladen = async (s) => (await (await hol(`${s.url}/graphen`)).json()).geladen;

test('A2: /e/graph strom/<n> is the stream the page knows as erz/<n>: no second key, the slot follows the core', async (t) => {
  const s = await aufbau(t, 11);
  eg(s.o, 'strom/5', 'inst');
  assert.deepEqual(await geladen(s), { 'erz/5': 'inst' }, 'keyed like POST /graph keys it');
  assert.equal((await s.eintrag('strom/5')).graph, 'inst');
  eg(s.o, 'strom/5', '');
  assert.deepEqual(await geladen(s), {}, 'the core unloads it: the page entry goes');
  assert.equal((await s.eintrag('strom/5')).graph, null);
});

test('A2: a load through the page and the core echo of it leave ONE entry (before the fix a stray strom/<n> key stayed next to erz/<n>)', async (t) => {
  const s = await aufbau(t, 12);
  s.lebt();
  assert.equal((await s.post('/graph', { kanal: 'erz/6', name: 'inst' })).code, 200);
  eg(s.o, 'strom/6', 'inst');   // what the core sends after every stream load
  assert.deepEqual(await geladen(s), { 'erz/6': 'inst' });
  eg(s.o, 'strom/6', 'inst2');   // an outside change (the core's word wins)
  assert.deepEqual(await geladen(s), { 'erz/6': 'inst2' });
});

test('A2: a console slot name from the core is taken as it is; a stream number the page does not know is ignored', async (t) => {
  const s = await aufbau(t, 13);
  eg(s.o, 'deck/1', 'eff');
  eg(s.o, 'strom/4', 'inst');   // not in alias_stroeme: no page key exists for it
  assert.deepEqual(await geladen(s), { 'deck/1': 'eff' });
});
