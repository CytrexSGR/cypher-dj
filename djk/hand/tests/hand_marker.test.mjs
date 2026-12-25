// The hand sets marks in a running set recording (mix_aufnahme, action marke).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const HAND = path.resolve(HIER, '..', 'hand.ts');

async function aufbau(t, antworten = () => undefined) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper });
      const x = antworten(q.method, q.url, koerper) ?? [200, { ok: true }];
      a.writeHead(x[0], { 'content-type': 'application/json' }); a.end(JSON.stringify(x[1]));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.closeAllConnections(); s.close(); });
  return { c, gesehen };
}
const rufe = async (c, name, args) => { const r = await c.callTool({ name, arguments: args ?? {} }); return { fehler: r.isError === true, j: JSON.parse(r.content[0].text) }; };

test('mix_aufnahme marke: sets a mark on the running recording through POST /mitschnitt/marke', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, { ok: true, s: 12.5 }]);
  assert.deepEqual((await rufe(c, 'mix_aufnahme', { aktion: 'marke', text: 'that was good' })).j.s, 12.5);
  await rufe(c, 'mix_aufnahme', { aktion: 'marke' });
  assert.deepEqual(gesehen.map((x) => [x.methode, x.pfad, x.koerper]), [['POST', '/mitschnitt/marke', { text: 'that was good' }], ['POST', '/mitschnitt/marke', {}]]);
  const werkzeug = (await c.listTools()).tools.find((x) => x.name === 'mix_aufnahme');
  assert.ok(werkzeug.inputSchema.properties.aktion.enum.includes('marke'));
  assert.ok(voll(werkzeug).includes('marke {text?}'));
});
