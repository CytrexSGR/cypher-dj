// Wave 4 lane A (A3): the read-only hand tool `graph_plaetze` (GET /graph/plaetze). A stub page records every request.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const PLATZ = { id: 'deck/1', ebene: 'pult', ort: { art: 'container', ref: 'A' }, arten: ['effekt'], latenz_max: 0, besitzer: 'kern', graph: null, knopf_praefix: 'deck/1/bk/', knoepfe: [] };

async function verbinde(t) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push({ methode: q.method, pfad: q.url, quelle: q.headers['x-djk-quelle'] });
      a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify({ plaetze: [PLATZ] }));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}

test('graph_plaetze description names every slot family and field; ebene is an optional pult|modul enum', async (t) => {
  const { c } = await verbinde(t);
  const w = (await c.listTools()).tools.find((x) => x.name === 'graph_plaetze');
  assert.ok(w, 'tool listed');
  for (const wort of ['deck/1', 'strom/<n>', 'ins/bk/<slot>', 'spur/<nr>/bk', 'ebene', 'ort', 'arten', 'latenz_max', 'besitzer', 'graph', 'knopf_praefix', 'knoepfe', 'read only']) {
    assert.ok(w.description.includes(wort), `description names ${wort}`);
  }
  assert.deepEqual(w.inputSchema.properties.ebene.enum, ['pult', 'modul']);
  assert.ok(!(w.inputSchema.required ?? []).includes('ebene'));
});

test('graph_plaetze calls GET /graph/plaetze, with ?ebene= when given, and returns the page answer; nothing is written', async (t) => {
  const { c, gesehen } = await verbinde(t);
  const r = await c.callTool({ name: 'graph_plaetze', arguments: {} });
  assert.ok(!r.isError);
  assert.deepEqual(JSON.parse(r.content[0].text).plaetze[0].id, 'deck/1');
  await c.callTool({ name: 'graph_plaetze', arguments: { ebene: 'modul' } });
  assert.deepEqual(gesehen.map((g) => `${g.methode} ${g.pfad}`), ['GET /graph/plaetze', 'GET /graph/plaetze?ebene=modul']);
  assert.ok(gesehen.every((g) => g.quelle === 'cypher'));
});
