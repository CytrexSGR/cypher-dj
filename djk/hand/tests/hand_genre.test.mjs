// "What do I have for <genre>?" through the hand: presets_suchen {genre: [g], by_role: true} against the real /presets routes (same
// router dispatch as server.ts). One tool answers it; the flat search stays as it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Router } from '../../ui/http/router.ts';
import { json, postAbgewiesen } from '../../ui/http/transport.ts';
import { presetsBereich } from '../../ui/presets/area.ts';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

async function stack(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hand-genre-'));
  const router = new Router();
  router.melde(presetsBereich({ log: () => {}, quelle: () => 'cypher' }, { nutzer: path.join(d, 'nutzer'), kitsOrdner: path.join(d, 'kits') }));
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
  t.after(async () => { await c.close(); server.close(); fs.rmSync(d, { recursive: true, force: true }); });
  return c;
}

test('presets_suchen by_role: the hand answers what the studio has for a genre, whole and per role', async (t) => {
  const c = await stack(t);
  const tool = (await c.listTools()).tools.find((x) => x.name === 'presets_suchen');
  assert.match(tool.description, /by_role/);
  assert.equal(tool.inputSchema.properties.by_role.type, 'boolean');
  for (const genre of ['tech_house', 'techno', 'ambient']) {   // the biggest sheets: the answer must arrive uncut
    const r = await c.callTool({ name: 'presets_suchen', arguments: { genre: [genre], by_role: true } });
    assert.ok(!r.isError, r.content[0].text);
    const j = JSON.parse(r.content[0].text);
    assert.equal(j.genre, genre);
    assert.ok(j.roles.some((x) => x.role === 'bass' && x.presets.length > 0), genre);
  }
  const bad = await c.callTool({ name: 'presets_suchen', arguments: { genre: ['house'], by_role: true, art: ['bass'] } });
  assert.ok(bad.isError && /anfrage_ungueltig/.test(bad.content[0].text), bad.content[0].text);
});
