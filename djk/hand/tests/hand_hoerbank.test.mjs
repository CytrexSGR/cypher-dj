// The hand tools hoerbank and hoerbank_urteile, driven over stdio with the SDK client against the REAL /presets/hoerbank routes
// (Router, same dispatch as server.ts) with a fake preview service and fake outputs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Router } from '../../ui/http/router.ts';
import { json, postAbgewiesen } from '../../ui/http/transport.ts';
import { presetsBereich } from '../../ui/presets/area.ts';
import { speicherMit, rendererAttrappe, ausgangAttrappe, entwurf, DEMO_GRAPHEN } from '../../ui/tests/support/hoerbank_attrappen.mjs';
import { handQuelle } from './support/hand_source.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const lies = (r) => JSON.parse(r.content[0].text);

async function stapel(t) {
  const s = speicherMit(t);
  const kopf = ausgangAttrappe('kopfhoerer'), laut = ausgangAttrappe('lautsprecher');
  const router = new Router();
  router.melde(presetsBereich({ log: () => {}, quelle: () => 'cypher' }, { werk: path.join(s.d, 'werk'), nutzer: path.join(s.d, 'nutzer'),
    hoerbank: { kopfhoerer: kopf, lautsprecher: laut, klingt: () => false, renderer: rendererAttrappe(), graphenOrdner: DEMO_GRAPHEN } }));
  let port = 0;
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${port}`] }));
  t.after(async () => { await c.callTool({ name: 'hoerbank', arguments: { aktion: 'ende' } }).catch(() => {}); await c.close(); server.close(); });
  return { c, kopf, laut, url: `http://127.0.0.1:${port}`, ...s };
}

test('both tools are listed, with the bench described for the human and the tool count equal to the entries in the sources', async (t) => {
  const { c } = await stapel(t);
  const tools = (await c.listTools()).tools;
  const b = tools.find((x) => x.name === 'hoerbank'), u = tools.find((x) => x.name === 'hoerbank_urteile');
  assert.ok(b && u); assert.equal(b.inputSchema.type, 'object'); assert.match(b.description, /master_belegt/); assert.match(b.description, /-18 LUFS/);
  assert.equal(tools.length, (handQuelle().match(/^ {2}\{ name: '/gm) ?? []).length);
});

test('start by ids and by a filter, then stand, weiter and ende', async (t) => {
  const { c, ids } = await stapel(t);
  const a = lies(await c.callTool({ name: 'hoerbank', arguments: { ids: [ids[3], ids[1]] } }));
  assert.equal(a.ok, true); assert.equal(a.anzahl, 2); assert.equal(a.aktuell.name, 'Delta'); assert.equal(a.spielt, true);
  assert.equal(lies(await c.callTool({ name: 'hoerbank', arguments: { aktion: 'weiter' } })).index, 1);
  assert.equal(lies(await c.callTool({ name: 'hoerbank', arguments: { aktion: 'stand' } })).aktuell.name, 'Bravo');
  const f = lies(await c.callTool({ name: 'hoerbank', arguments: { filter: { genre: ['house'] }, nur_ungehoert: true } }));
  assert.equal(f.anzahl, 2);
  assert.equal(lies(await c.callTool({ name: 'hoerbank', arguments: { aktion: 'ende' } })).aktiv, false);
});

test('start without anything to queue, a bad action and a refusal of the route are errors with a reason', async (t) => {
  const { c } = await stapel(t);
  const leer = await c.callTool({ name: 'hoerbank', arguments: {} });
  assert.equal(leer.isError, true); assert.equal(lies(leer).fehler, 'argument_fehlt');
  const schief = await c.callTool({ name: 'hoerbank', arguments: { aktion: 'tanzen' } });
  assert.equal(schief.isError, true); assert.equal(lies(schief).fehler, 'aktion_unbekannt');
  const keine = await c.callTool({ name: 'hoerbank', arguments: { aktion: 'weiter' } });
  assert.equal(keine.isError, true); assert.equal(lies(keine).fehler, 'keine_sitzung');
  const leerFilter = await c.callTool({ name: 'hoerbank', arguments: { filter: { q: 'zzzqqq' } } });
  assert.equal(leerFilter.isError, true); assert.equal(lies(leerFilter).fehler, 'leere_liste');
});

test('hoerbank_urteile reads the verdicts compactly, filtered', async (t) => {
  const { c, ids, url } = await stapel(t);
  await c.callTool({ name: 'hoerbank', arguments: { ids: ids.slice(0, 3) } });
  const leer = lies(await c.callTool({ name: 'hoerbank_urteile', arguments: {} }));
  assert.deepEqual(leer, { ok: true, anzahl: 0, zaehlung: { behalten: 0, ueberarbeiten: 0, verwerfen: 0 }, urteile: [] });
  // the human rates with the keys: the same route the page uses
  const urteil = (urteil, notiz) => fetch(`${url}/presets/hoerbank/urteil`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ urteil, notiz }) });
  await urteil('behalten', ''); await urteil('verwerfen', 'harsh');
  const alle = lies(await c.callTool({ name: 'hoerbank_urteile', arguments: {} }));
  assert.equal(alle.anzahl, 2); assert.deepEqual(alle.zaehlung, { behalten: 1, ueberarbeiten: 0, verwerfen: 1 });
  assert.deepEqual(alle.urteile.map((x) => [x.id, x.urteil, x.notiz]), [[ids[0], 'behalten', undefined], [ids[1], 'verwerfen', 'harsh']]);
  assert.deepEqual(lies(await c.callTool({ name: 'hoerbank_urteile', arguments: { mit_notiz: true } })).urteile.map((x) => x.id), [ids[1]]);
  assert.deepEqual(lies(await c.callTool({ name: 'hoerbank_urteile', arguments: { urteil: 'behalten' } })).urteile.map((x) => x.id), [ids[0]]);
  assert.equal(lies(await c.callTool({ name: 'hoerbank_urteile', arguments: { seit: '2999-01-01' } })).anzahl, 0);
  const falsch = await c.callTool({ name: 'hoerbank_urteile', arguments: { urteil: 'gut' } });
  assert.equal(falsch.isError, true);
});

test('entwurf takes drafts of the plugin effects: values are numbers, choices and switches, no graph', async (t) => {
  const { c } = await stapel(t);
  const beschreibung = { art: 'eq', unterart: 'tilt', charakter: ['warm'], genre: ['techno'], einsatz: ['drop'], energie: 3, text: 'An EQ draft by hand.' };
  const a = lies(await c.callTool({ name: 'hoerbank', arguments: { aktion: 'entwurf', entwuerfe: [{ name: 'Hand Tilt', geraet: 'eq', werte: { on_2: true, type_2: 'Bell', gain_2: 3 }, beschreibung }] } }));
  assert.equal(a.ok, true, JSON.stringify(a)); assert.deepEqual(a.entwuerfe.angelegt, [{ id: 'entwurf:eq/hand-tilt', name: 'Hand Tilt' }]);
  const b = (await c.listTools()).tools.find((x) => x.name === 'hoerbank');
  assert.deepEqual(b.inputSchema.properties.entwuerfe.items.properties.geraet.enum, ['baukasten', 'surge', 'eq', 'komp', 'saett']);
});

test('entwurf builds drafts and queues them; entwuerfe lists them; a verdict of keep promotes one; refusals carry a reason', async (t) => {
  const { c, url } = await stapel(t);
  const a = lies(await c.callTool({ name: 'hoerbank', arguments: { aktion: 'entwurf', entwuerfe: [entwurf('Hand Draft'), { ...entwurf('Hand Bad'), graph: 'nope' }] } }));
  assert.equal(a.ok, true); assert.equal(a.aktiv, true); assert.equal(a.aktuell.id, 'entwurf:baukasten/hand-draft');
  assert.deepEqual(a.entwuerfe.angelegt, [{ id: 'entwurf:baukasten/hand-draft', name: 'Hand Draft' }]);
  assert.equal(a.entwuerfe.abgelehnt[0].grund, 'graph_unbekannt');
  const l = lies(await c.callTool({ name: 'hoerbank', arguments: { aktion: 'entwuerfe' } }));
  assert.equal(l.anzahl, 1); assert.equal(l.entwuerfe[0].eingereiht, true);
  const k = await (await fetch(`${url}/presets/hoerbank/urteil`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ urteil: 'behalten' }) })).json();
  assert.equal(k.befoerdert.nach, 'nutzer:baukasten/hand-draft');
  assert.equal(lies(await c.callTool({ name: 'hoerbank', arguments: { aktion: 'entwuerfe' } })).anzahl, 0);
  const leer = await c.callTool({ name: 'hoerbank', arguments: { aktion: 'entwurf' } });
  assert.equal(leer.isError, true); assert.equal(lies(leer).fehler, 'argument_fehlt');
  const alle = await c.callTool({ name: 'hoerbank', arguments: { aktion: 'entwurf', entwuerfe: [{ ...entwurf('Only Bad'), graph: 'nope' }] } });
  assert.equal(alle.isError, undefined);   // the call worked, the draft was refused in the answer
  assert.equal(lies(alle).entwuerfe.abgelehnt.length, 1);
});
