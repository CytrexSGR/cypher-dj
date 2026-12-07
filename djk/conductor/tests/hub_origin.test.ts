// Origin and Host guard of the hub (contract/lokal_schutz.ts): a web page in the browser can open ws://127.0.0.1:<port>, so a foreign Origin or a
// foreign Host (DNS rebinding) is refused with 403 before the upgrade; no Origin (node clients, the hand, tests) and a loopback page pass.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { Hub } from '../src/hub.ts';
import { freierTcpPort } from './support/process.ts';

let hub: Hub;
let port: number;
const ZEIT = { sample: 0, beat: 0, takt: 1, phrase: 1 };

before(async () => {
  port = await freierTcpPort();
  hub = new Hub({ port, setId: 's', generation: () => 0, autonomie: () => 1, zeit: () => ZEIT, methoden: {}, empfangen: () => {} });
  await hub.starte();
});
after(() => hub.schliesse());

// Opens a WebSocket with the given headers: resolves 'offen' when the upgrade went through, or the HTTP status when it was refused.
function verbinde(headers: Record<string, string>): Promise<'offen' | number> {
  return new Promise((ok, f) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers });
    ws.once('open', () => { ws.close(); ok('offen'); });
    ws.once('unexpected-response', (_q, a) => { a.resume(); ok(a.statusCode ?? 0); });
    ws.once('error', (e) => { if (!/Unexpected server response/.test(e.message)) f(e); });
  });
}

test('foreign Origin is refused with 403 (a web page from another site)', async () => {
  assert.equal(await verbinde({ origin: 'https://evil.example' }), 403);
  assert.equal(await verbinde({ origin: 'http://evil.example:47200' }), 403);
  assert.equal(await verbinde({ origin: 'null' }), 403);
  assert.equal(await verbinde({ origin: 'http://127.0.0.1.evil.example:8080' }), 403);
});

test('no Origin (local node client, hand, tests) passes', async () => {
  assert.equal(await verbinde({}), 'offen');
});

test('own Origin passes: loopback page on the own port and on another port (control page of the UI server)', async () => {
  assert.equal(await verbinde({ origin: `http://127.0.0.1:${port}` }), 'offen');
  assert.equal(await verbinde({ origin: `http://localhost:${port}` }), 'offen');
  assert.equal(await verbinde({ origin: 'http://127.0.0.1:47300' }), 'offen');
  assert.equal(await verbinde({ origin: 'http://localhost:47300' }), 'offen');
});

test('foreign Host (DNS rebinding) is refused even without Origin', async () => {
  assert.equal(await verbinde({ host: `evil.example:${port}` }), 403);
  assert.equal(await verbinde({ host: `localhost:${port}` }), 'offen');
});
