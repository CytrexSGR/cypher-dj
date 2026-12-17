// Wave 31 G2: `warte` adds the line of a far overdue voice to hinweise when the page has one, and nothing otherwise.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const LAGE = { uhr: { beat: 40, takt: 11, schlag: 1, bpm: 128 }, decks: [] };
const LINIE = 'stream 2 (bass) has played the same material for 200 bars (300), more than twice the 48 bars at which a bass is overdue: its turn is now; a bass is not taken out, change its filter, figure or role';

async function aufbau(t, ruf) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    q.resume(); q.on('end', () => {
      gesehen.push(`${q.method} ${q.url}`);
      const [code, j] = q.url === '/lage' ? [200, LAGE] : q.url === '/gewissen/ruf' ? ruf() : [404, { fehler: 'unbekannt' }];
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const warte = (c, args = { bis_takt: 1 }) => c.callTool({ name: 'warte', arguments: args });
const text = (r) => JSON.parse(r.content[0].text);

test('G2 warte: the line of the page is the last entry of hinweise, the lage fields stay', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, { zeile: LINIE, strom: 2 }]);
  const r = await warte(c);
  assert.ok(!r.isError, r.content[0].text);
  const j = text(r);
  assert.deepEqual(j.hinweise, [LINIE]);
  assert.equal(j.grund, 'schon_da');
  assert.equal(j.uhr.takt, 11, 'the wait answer is unchanged otherwise');
  assert.ok(gesehen.includes('GET /gewissen/ruf'));
});

test('G2 warte: no line, no field (the page says null, does not know the route, or fails)', async (t) => {
  for (const ruf of [() => [200, { zeile: null }], () => [404, { fehler: 'unbekannt' }], () => [500, { fehler: 'x' }], () => [200, { zeile: '' }]]) {
    const { c } = await aufbau(t, ruf);
    const r = await warte(c);
    assert.ok(!r.isError, r.content[0].text);
    assert.equal('hinweise' in text(r), false, JSON.stringify(text(r)).slice(0, 80));
  }
});

test('G2 warte: a refused wait is the error as before and does not ask for the line (it would use up the call)', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, { zeile: LINIE }]);
  const r = await warte(c, { bis_takt: 1, takte: 2 });
  assert.equal(r.isError, true);
  assert.equal(gesehen.includes('GET /gewissen/ruf'), false);
});

test('G2 the tool text of warte names the line, its limit and its silences', async (t) => {
  const { c } = await aufbau(t, () => [200, { zeile: null }]);
  const d = voll((await c.listTools()).tools.find((x) => x.name === 'warte'));
  for (const wort of ['more than twice the bars at which its role is overdue', 'once per 16 bars', 'gewissen lassen', 'closed fader', 'Stop Cypher']) assert.ok(d.includes(wort), wort);
});
