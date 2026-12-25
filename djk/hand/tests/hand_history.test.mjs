// proj_verlauf of a long project: the newest entries reach the agent (the answer cap cuts the END of a text, and the history only grows).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(import.meta.dirname, '..', 'hand.ts');
const zeilen = (n, breite = 20) => Array.from({ length: n }, (_, i) => ({ rev: i + 1, zeit: 1_700_000_000_000 + i, quelle: 'andreas', label: `change ${i + 1} `.padEnd(breite, '.'), art: 'aendern' }));

async function aufbau(t, rows) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    gesehen.push(q.url);
    a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify(rows));
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  const ruf = async (args = {}) => {
    const r = await c.callTool({ name: 'proj_verlauf', arguments: args });
    assert.ok(!r.isError, r.content[0].text);
    return JSON.parse(r.content[0].text);   // a cut answer is no JSON and fails here
  };
  return { ruf, gesehen };
}

test('a short history stays the plain list, oldest first', async (t) => {
  const { ruf } = await aufbau(t, zeilen(7));
  assert.deepEqual((await ruf()).map((e) => e.rev), [1, 2, 3, 4, 5, 6, 7]);
});

test('a long history answers the newest entries and says what was left out; bis_rev pages back', async (t) => {
  const { ruf, gesehen } = await aufbau(t, zeilen(1500, 100));
  const a = await ruf();
  assert.deepEqual([a.eintraege.length, a.eintraege[0].rev, a.eintraege.at(-1).rev, a.ausgelassen], [100, 1401, 1500, 1400]);
  assert.match(a.hinweis, /bis_rev 1401/);
  const b = await ruf({ bis_rev: 1401, anzahl: 50 });
  assert.deepEqual([b.eintraege[0].rev, b.eintraege.at(-1).rev, b.ausgelassen], [1351, 1400, 1350]);
  assert.deepEqual((await ruf({ bis_rev: 4 })).map((e) => e.rev), [1, 2, 3], 'nothing left out: the plain list');
  assert.ok(gesehen.every((u) => u === '/proj/verlauf'), 'the page route gets no query');
});

test('long labels never push the newest entry past the answer cap', async (t) => {
  const { ruf } = await aufbau(t, zeilen(900, 200));
  const a = await ruf({ anzahl: 500 });
  assert.equal(a.eintraege.at(-1).rev, 900);
  assert.equal(a.ausgelassen + a.eintraege.length, 900);
  assert.ok(a.eintraege.length > 200, `${a.eintraege.length} entries`);
});
