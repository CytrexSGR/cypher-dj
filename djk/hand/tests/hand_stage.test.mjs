// The hand tool `stage` (the optional add-on cypher-vision) against a stub page server over stdio: every action maps to its route, directions pass
// unchanged, a direction in the wrong action is refused without a request, and a refusal of the page reaches the caller with its text.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { klasseVon } from '../../ui/http/hand_klassen.ts';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

async function hand(t, answer) {
  const seen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      seen.push([q.method, q.url, b ? JSON.parse(b) : null, q.headers['x-djk-quelle']]);
      const [code, j] = answer(q.method, q.url);
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  const call = async (args) => { const r = await c.callTool({ name: 'stage', arguments: args }); return { error: r.isError === true, text: r.content[0].text }; };
  return { c, seen, call };
}

test('every action goes to its route', async (t) => {
  const { seen, call } = await hand(t, () => [200, { state: 'running' }]);
  for (const aktion of ['state', 'start', 'stop']) assert.equal((await call({ aktion })).error, false, aktion);
  await call({ aktion: 'show', set: 'club', title: '', drop: 96 });
  assert.deepEqual(seen, [['GET', '/stage', null, 'cypher'], ['POST', '/stage/start', {}, 'cypher'], ['POST', '/stage/stop', {}, 'cypher'],
    ['POST', '/stage/show', { set: 'club', title: '', drop: 96 }, 'cypher']]);
});

test('a direction belongs to show, and unknown actions and fields make no request', async (t) => {
  const { seen, call } = await hand(t, () => [200, {}]);
  for (const args of [{ aktion: 'start', set: 'club' }, { aktion: 'open' }, { aktion: 'show', url: 'x' }]) {
    assert.equal(await call(args).then((r) => r.error, () => true), true, JSON.stringify(args));
  }
  assert.deepEqual(seen, []);
});

test('a refusal arrives with its reason and text', async (t) => {
  const { call } = await hand(t, () => [409, { ok: false, fehler: 'stage_refused', grund: 'stage_refused', text: 'set is one of club, flut' }]);
  const r = await call({ aktion: 'show', set: 'moon' });
  assert.equal(r.error, true);
  assert.match(r.text, /stage_refused/);
  assert.match(r.text, /set is one of club, flut/);
});

test('the state is a read, the rest are writes', () => {
  assert.deepEqual(klasseVon('stage', 'state'), klasseVon('obs', 'stand'));
  for (const aktion of ['start', 'stop', 'show']) assert.deepEqual(klasseVon('stage', aktion), klasseVon('obs', 'szene'), aktion);
});
