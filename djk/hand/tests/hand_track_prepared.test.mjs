// djk-hand spur: prepare, start by name alone and discard reach POST /spur; spuren {prepared: true} asks for the stored ones (fake page server).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

async function aufbau(t) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push({ methode: q.method, pfad: q.url, koerper: b ? JSON.parse(b) : null });
      a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}

const F = [{ ziel: 'maschine/4/muster', ab_takt: 1, nach: 2 }];

test('spur: prepare, start by name, discard and the list of prepared tracks', async (t) => {
  const { c, gesehen } = await aufbau(t);
  const ruf = (name, args) => c.callTool({ name, arguments: args });
  await ruf('spur', { name: 'drop', fahrten: F, prepare: true });
  await ruf('spur', { name: 'drop' });
  await ruf('spur', { name: 'drop', anker_takt: 101 });
  await ruf('spur', { name: 'drop', ab: 'takt', probe: true });
  await ruf('spur', { name: 'drop', discard: true });
  await ruf('spuren', { prepared: true });
  await ruf('spuren', {});
  assert.deepEqual(gesehen.map((x) => [x.methode, x.pfad, x.koerper]), [
    ['POST', '/spur', { prepare: true, spur: { name: 'drop', fahrten: F } }],
    ['POST', '/spur', { start: 'drop' }],
    ['POST', '/spur', { start: 'drop', anker_takt: 101 }],
    ['POST', '/spur', { start: 'drop', ab: 'takt', probe: true }],
    ['POST', '/spur', { discard: 'drop' }],
    ['GET', '/spur?prepared=1', null],
    ['GET', '/spur', null]]);
  const tools = (await c.listTools()).tools;
  const w = voll(tools.find((x) => x.name === 'spur'));
  for (const wort of ['maschine/<place>/muster', 'maschine/<place>/<unit>/<param>', 'prepare', 'discard', 'replaced']) assert.ok(w.includes(wort), `names ${wort}`);
  assert.deepEqual(tools.find((x) => x.name === 'spur').inputSchema.required, ['name']);
});
