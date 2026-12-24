// D4 S4: the tool `graph` says the latency rule in its description and hands the text of a refusal on as its error text (409 latenz_zu_hoch, and a core refusal
// that the page server answers with 200 + quittung 6 + text). A stub page answers POST /graph; nothing else is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const TEXT = 'fx-werkbank delays its signal by 23 samples (0.5 ms at 48000 Hz); the master takes none: the sum stays sample exact for the recording, the limiter chain and the published beat. It fits FX3, FX4, a deck or pad strip and an insert of a production track';

async function verbinde(t, antwort) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push({ methode: q.method, pfad: q.url, koerper: b ? JSON.parse(b) : null });
      const [code, j] = antwort(q.url);
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}

test('graph description: 128 samples on strips, sends and the erz insert, the master none, nothing compensated, Mix 100 % on a send', async (t) => {
  const { c } = await verbinde(t, () => [200, {}]);
  const d = voll((await c.listTools()).tools.find((x) => x.name === 'graph'));
  for (const wort of ['at most 128', 'deck/1|2, pad/1|2, place/5|6|7|8, loops/1, fx/3, fx/4', 'stream channel erz/<n>', 'nothing is compensated', 'the master takes none', 'latenz_zu_hoch', 'Mix to 100 %', 'already carries the dry signal']) {
    assert.ok(d.includes(wort), `description names: ${wort}`);
  }
  assert.ok(!d.includes('latency 0)'), 'the old "latency 0" master wording is gone');
});

test('graph: 409 latenz_zu_hoch is a tool error that carries the text of the page server', async (t) => {
  const { c, gesehen } = await verbinde(t, (u) => (u === '/graph' ? [409, { fehler: 'latenz_zu_hoch', kanal: 'master', graph: 'fx-werkbank', latenz_samples: 23, latenz_max: 0, text: TEXT }] : [200, {}]));
  const r = await c.callTool({ name: 'graph', arguments: { kanal: 'master', name: 'fx-werkbank' } });
  assert.ok(r.isError);
  const j = JSON.parse(r.content[0].text);
  assert.equal(j.fehler, 'latenz_zu_hoch');
  assert.equal(j.text, TEXT);
  assert.deepEqual(gesehen.filter((g) => g.pfad === '/graph').map((g) => g.koerper), [{ kanal: 'master', name: 'fx-werkbank' }]);
});

test('graph: a core refusal (200, quittung 6) is a tool error with its reason and the text', async (t) => {
  const text = 'the core refused x: the graph file is unreadable or fails the core\'s check (the core\'s log names the line)';
  const { c } = await verbinde(t, (u) => (u === '/graph' ? [200, { ok: true, kanal: 'deck/1', name: 'x', quittung: { status: 6, grund: 'pruefung' }, text }] : [200, {}]));
  const r = await c.callTool({ name: 'graph', arguments: { kanal: 'deck/1', name: 'x' } });
  assert.ok(r.isError);
  const j = JSON.parse(r.content[0].text);
  assert.deepEqual([j.fehler, j.text], ['pruefung', text]);
});
