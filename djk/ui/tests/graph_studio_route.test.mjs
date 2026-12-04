// Wave 4 (D5): GET /graph/studio, one test per level against a real in-process page server on its own project folders (pattern of graph_container.test.mjs).
// The core is not connected: the kern mirror is fed through vomKern like the /e/regler echo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { echterServer, hol } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { schreibeLebt, setzeAutonom } from '../../generator/src/pattern_state.mjs';

belegeTestInstanz();
const EFF = { format: 'baukasten/2', name: 'eff', stimmen: 1, regler_namen: { 2: 'Mix' }, knoten: [{ id: 'e', art: 'eingang' },
  { id: 'k2', art: 'regler', nr: 2, min: 0, max: 1, vorgabe: 0.35 }, { id: 'm', art: 'mul' }, { id: 'o', art: 'ausgang' }],
  kanten: [{ von: 'e', nach: 'm.a' }, { von: 'k2', nach: 'm.b' }, { von: 'm', nach: 'o.in' }] };

async function aufbau(t, versatz) {
  const s = await echterServer(t, 'gs', versatz);
  fs.writeFileSync(path.join(process.env.CYPHERDJ_BK_ORDNER, 'eff.json'), JSON.stringify(EFF));
  for (const n of [5, 6, 9, 10]) { fs.mkdirSync(`${s.muster}${n}`, { recursive: true }); schreibeLebt(`${s.muster}${n}`, { strom: n, ziel: 'x' }); }
  s.get = async (pfad) => { const r = await hol(`${s.url}${pfad}`); return { code: r.status, j: await r.json() }; };
  s.aendere = async (befehle) => {
    const r = await s.o.proj.sitzung.aendern({ rev: s.projekt().rev, label: 'test', befehle }, 'andreas');
    assert.equal(r.code, 200, JSON.stringify(r.j));
  };
  return s;
}
const kno = (a, id) => a.knoten.find((k) => k.id === id);

test('level pult: nodes, fixed edges and the live target from the kern mirror; works without a project', async (t) => {
  const s = await aufbau(t, 1);
  const ohne = await s.get('/graph/studio?ebene=pult');
  assert.equal(ohne.code, 200, JSON.stringify(ohne.j));
  assert.equal(ohne.j.ebene, 'pult');
  assert.equal(kno(ohne.j, 'A').name, 'empty');
  assert.ok(ohne.j.kanten.some((k) => k.von === 'A' && k.nach === 'master'));
  s.o.vomKern({ adresse: '/e/regler', felder: { pfad: 'deck/1/ziel', wert: 2 } });
  s.o.vomKern({ adresse: '/e/regler', felder: { pfad: 'deck/2/send/4', wert: -9 } });
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  await s.aendere([{ befehl: 'platz_setzen', platz: 2, typ: 'seq' }]);
  const r = await s.get('/graph/studio?ebene=pult');
  assert.equal(kno(r.j, 'B').info.typ, 'seq');
  assert.match(kno(r.j, 'B').name, /^seq /);
  assert.ok(r.j.kanten.some((k) => k.von === 'A' && k.nach === 'bus/2') && !r.j.kanten.some((k) => k.von === 'A' && k.nach === 'master'));
  assert.deepEqual(r.j.kanten.filter((k) => k.art === 'send'), [{ von: 'B', nach: 'fx/4', art: 'send', wert: -9 }]);
  assert.equal((await s.get('/graph/studio?ebene=quatsch')).code, 400);
  assert.equal((await s.get('/graph/studio')).j.ebene, 'pult', 'pult is the default level');
});

test('level modul: the module of a container, errors for no live project and an empty container', async (t) => {
  const s = await aufbau(t, 2);
  const kein = await s.get('/graph/studio?ebene=modul&container=B');
  assert.deepEqual([kein.code, kein.j.fehler], [409, 'kein_liveprojekt']);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  await s.aendere([{ befehl: 'platz_setzen', platz: 3, typ: 'strudel' }, { befehl: 'strom_spur_neu', strom: 2 }, { befehl: 'platz_setzen', platz: 4, typ: 'leer' }]);
  const r = await s.get('/graph/studio?ebene=modul&container=C');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.ebene, 'modul');
  const spur = r.j.knoten.find((k) => k.art === 'spur');
  assert.deepEqual(spur.platz_ids, ['strom/2']);
  assert.ok(r.j.kanten.some((k) => k.von === spur.id && k.art === 'signal'));
  assert.ok(r.j.knoten.some((k) => k.id === 'C' && k.art === 'container'));
  const leer = await s.get('/graph/studio?ebene=modul&container=D');
  assert.deepEqual([leer.code, leer.j.fehler], [409, 'leerer_container']);
  assert.equal((await s.get('/graph/studio?ebene=modul&container=Q')).code, 400);
});

test('level block: the graph file of a slot; kein_graph for an empty slot, unbekannter_platz for an id that is no slot', async (t) => {
  const s = await aufbau(t, 3);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  await s.aendere([{ befehl: 'platz_setzen', platz: 3, typ: 'strudel' }]);
  const leer = await s.get('/graph/studio?ebene=block&platz=strom/2');
  assert.deepEqual([leer.code, leer.j.fehler], [404, 'kein_graph']);
  const geladen = await s.post('/graph', { kanal: 'erz/2', name: 'eff' }, { 'x-djk-quelle': 'cypher' });   // effect on a stream: a bk insert on its strom track
  assert.equal(geladen.code, 200, JSON.stringify(geladen.j));
  s.o.vomKern({ adresse: '/e/regler', felder: { pfad: 'strom/2/bk/2', wert: 0.6 } });
  const r = await s.get('/graph/studio?ebene=block&platz=strom/2');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.ebene, 'block');
  assert.deepEqual(r.j.knoten.map((k) => k.id), ['e', 'k2', 'm', 'o']);
  assert.deepEqual(kno(r.j, 'k2'), { id: 'k2', art: 'regler', name: 'Mix', info: { nr: 2, min: 0, max: 1, vorgabe: 0.35, wert: 0.6 } });
  assert.deepEqual(r.j.kanten, [{ von: 'e', nach: 'm', art: 'signal' }, { von: 'k2', nach: 'm', art: 'signal' }, { von: 'm', nach: 'o', art: 'signal' }]);
  const insertPlatz = (await s.get('/graph/studio?ebene=modul&container=C')).j.knoten.find((k) => k.art === 'spur').platz_ids.find((p) => p.startsWith('ins/bk/'));
  assert.equal((await s.get(`/graph/studio?ebene=block&platz=${insertPlatz}`)).j.knoten.length, 4, 'the insert slot of the same strip reads the same graph');
  assert.equal((await s.get('/graph/studio?ebene=block&platz=bus/1')).j.fehler, 'unbekannter_platz');
  assert.equal((await s.get('/graph/studio?ebene=block')).code, 404);
});
