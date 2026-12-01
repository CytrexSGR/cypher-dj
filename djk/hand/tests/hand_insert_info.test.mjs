// insert_info: read only schema of the insert kinds, answered by the hand itself from the contract (no page needed, so the fake server is never asked).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { INSERT_ARTEN_AKTIV } from '../../ui/project/model.ts';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

test('insert_info: the list of kinds, one kind with its fields, folded and full, and the refusals', async (t) => {
  const gesehen = [];
  const s = http.createServer((q, a) => { q.resume(); gesehen.push(q.url); a.writeHead(500); a.end('{}'); });
  await new Promise((fertig) => s.listen(0, '127.0.0.1', fertig));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  const ruf = async (args) => { const r = await c.callTool({ name: 'insert_info', arguments: args }); return { fehler: r.isError === true, j: JSON.parse(r.content[0].text) }; };

  const tools = (await c.listTools()).tools;
  const sch = tools.find((x) => x.name === 'insert_info');
  assert.ok(sch, 'the tool is listed');
  assert.deepEqual(Object.keys(sch.inputSchema.properties).sort(), ['art', 'voll']);
  assert.match(sch.description, /read only|Free to read/i);

  const liste = await ruf({});
  assert.equal(liste.fehler, false);
  assert.deepEqual(liste.j.arten.map((x) => x.art).sort(), [...INSERT_ARTEN_AKTIV, 'host'].sort());
  assert.ok(liste.j.arten.every((x) => x.felder_zahl >= 0 && x.max_stufen > 0));

  const eq = await ruf({ art: 'eq' });
  assert.equal(eq.j.art, 'eq'); assert.ok(eq.j.felder.some((f) => f.name === 'b<n>/freq' && f.n[1] === 8));
  const eqVoll = await ruf({ art: 'eq', voll: true });
  assert.equal(eqVoll.j.felder.length, eq.j.felder_zahl); assert.ok(eqVoll.j.felder.some((f) => f.name === 'b8/freq'));
  const komp = await ruf({ art: 'komp' });
  assert.equal(komp.j.felder.find((f) => f.name === 'schwelle').min, -60);
  assert.equal(komp.j.schluessel.sc.max, 128);

  const unbekannt = await ruf({ art: 'rack' });
  assert.equal(unbekannt.j.fehler, 'art_unbekannt'); assert.deepEqual(unbekannt.j.detail.arten.sort(), [...INSERT_ARTEN_AKTIV, 'host'].sort());
  const falsch = await ruf({ art: 3 });
  assert.equal(falsch.j.fehler, 'argument_ungueltig');
  const falschVoll = await ruf({ art: 'eq', voll: 'ja' });
  assert.equal(falschVoll.j.fehler, 'argument_ungueltig');
  assert.deepEqual(gesehen, [], 'a read of the contract does not ask the page');
});
