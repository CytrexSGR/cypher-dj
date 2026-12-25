// The hand tool `fx` writes the whole unit: a param the call leaves out keeps what the unit of the same effect holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(import.meta.dirname, '..', 'hand.ts');

async function aufbau(t, fx) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push({ pfad: q.url, koerper: b ? JSON.parse(b) : null });
      a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify(q.url === '/lage' ? { fx } : { ok: true }));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  const params = async (args) => {
    const r = await c.callTool({ name: 'fx', arguments: args });
    assert.ok(!r.isError, r.content[0].text);
    const k = gesehen.filter((g) => g.pfad === '/fx').at(-1).koerper;
    return [k.param1, k.param2, k.param3];
  };
  return { params, gesehen };
}
const PING = { einheit: 1, art: 7, beats: 1, wet: 0.5, an: false };

test('omitted params keep the values of the unit when it holds the same effect', async (t) => {
  const { params } = await aufbau(t, [{ einheit: 1, art: 7, beats: 1, wet: 0.5, param1: 0.8, param2: 0.3, param3: 0.9, an: 1 }, null]);
  assert.deepEqual(await params(PING), [0.8, 0.3, 0.9]);
  assert.deepEqual(await params({ ...PING, param1: 0.2 }), [0.2, 0.3, 0.9], 'a given value wins');
});

test('another effect or an untouched unit starts at 0.5', async (t) => {
  const { params } = await aufbau(t, [{ einheit: 1, art: 1, beats: 1, wet: 0.5, param1: 0.8, param2: 0.3, param3: 0.9, an: 1 }, null]);
  assert.deepEqual(await params(PING), [0.5, 0.5, 0.5]);
  assert.deepEqual(await params({ ...PING, einheit: 2 }), [0.5, 0.5, 0.5]);
});

test('with all three given nothing is read first', async (t) => {
  const { params, gesehen } = await aufbau(t, [null, null]);
  await params({ ...PING, param1: 0.1, param2: 0.2, param3: 0.3 });
  assert.deepEqual(gesehen.map((g) => g.pfad), ['/fx']);
});
