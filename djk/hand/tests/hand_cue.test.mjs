// CUE for the agent: the action `cue` of loopdeck, seq and maschine all go to POST /cue of a fake page server, with the cypher header.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const SEQ = { 2: { gruppe_id: 'g', folgen: [{ spur_id: 's7', name: 'Bass' }] } };

async function aufbau(t) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      if (q.method === 'POST') gesehen.push({ pfad: q.url, quelle: q.headers['x-djk-quelle'], koerper: b ? JSON.parse(b) : null });
      a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify(q.url === '/seq/stand' ? SEQ : { ok: true, cue: null }));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const FAELLE = [
  ['loopdeck', { aktion: 'cue', track: 3, zelle: 5 }, { loop: { track: 3, zelle: 5 } }],
  ['loopdeck', { aktion: 'cue', an: false }, { aus: true }],
  ['seq', { aktion: 'cue', platz: 2, name: 'bass' }, { seq: { platz: 2, spur_id: 's7' } }],
  ['seq', { aktion: 'cue', an: false }, { aus: true }],
  ['maschine', { aktion: 'cue', platz: 1, muster: 4 }, { maschine: { platz: 1, muster: 4 } }],
  ['maschine', { aktion: 'cue', platz: 1, muster: 4, spur: 2 }, { maschine: { platz: 1, muster: 4, spur: 2 } }],
  ['maschine', { aktion: 'cue', an: 0 }, { aus: true }],
];

test('cue of loopdeck, seq and maschine is POST /cue', async (t) => {
  const { c, gesehen } = await aufbau(t);
  for (const [name, args, koerper] of FAELLE) {
    const r = await c.callTool({ name, arguments: args });
    assert.ok(!r.isError, `${name} ${JSON.stringify(args)}: ${JSON.stringify(r.content)}`);
    assert.deepEqual(gesehen.at(-1), { pfad: '/cue', quelle: 'cypher', koerper }, `${name} ${JSON.stringify(args)}`);
  }
  const n = gesehen.length;
  const r = await c.callTool({ name: 'seq', arguments: { aktion: 'cue', platz: 2, name: 'nope' } });
  assert.match(r.content[0].text, /folge_unbekannt/);
  assert.equal(gesehen.length, n);
});

test('the three tools say that cue is heard on the headphones only', async (t) => {
  const { c } = await aufbau(t);
  const tools = (await c.listTools()).tools;
  for (const name of ['loopdeck', 'seq', 'maschine']) {
    const w = tools.find((x) => x.name === name);
    assert.ok(w.inputSchema.properties.aktion.enum.includes('cue'), name);
    assert.match(w.description, /\bcue\b/, name);
  }
});
