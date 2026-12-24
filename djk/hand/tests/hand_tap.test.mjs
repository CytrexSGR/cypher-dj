// oszilloskop with `tap`: the agent reads the live tap (real samples) through the existing scope tool. It waits for the ring window, gets numbers
// without the sample blobs, and a refusal says who holds the two slots. Fake page server: GET /scope/samples, GET /oszi.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const db = Array.from({ length: 120 }, (_, i) => (i >= 40 && i < 44 ? -12 : -100));
const LIVE = { tap: 'spur/1:post', slot: 0, state: 'live', w: 4096, rate: 48000, silent: false, peak_db: -6, rms_db: -12,
  scope: { hz: 110, note: 'A1', cents: 0, clarity: 0.97, periods: 2, span_ms: 18.2, points: 512, scale: 0.5, l: 'AAAA', r: 'AAAA' },
  stereo: { correlation: 0.95, correlation_min: 0.8, width_db: -14, vector: 'AAAA' },
  spectrum: { hz: Array.from({ length: 120 }, (_, i) => 20 * 2 ** ((i + 0.5) / 12)), db } };

async function connect(t, answers) {
  const seen = [];
  const s = http.createServer((q, a) => {
    seen.push(q.url);
    const [route] = q.url.split('?');
    const [code, j] = route === '/scope/samples' ? answers(seen.length) : route === '/oszi' ? [200, { kanal: 'master', spitze_db: -10 }] : [200, {}];
    a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, seen };
}
const call = async (c, args) => (await c.callTool({ name: 'oszilloskop', arguments: args })).content[0].text;

test('tap: waits until the ring holds the point, answers numbers and third octaves, no sample blobs', async (t) => {
  const { c, seen } = await connect(t, (n) => [200, n < 3 ? { tap: 'spur/1:post', slot: 0, state: 'starting' } : LIVE]);
  const out = await call(c, { tap: 'spur/1' });
  assert.ok(seen.length >= 3, `polled while starting: ${seen.length}`);
  assert.ok(seen.every((u) => u === '/scope/samples?holder=hand&tap=spur%2F1'), seen.join(' '));
  assert.match(out, /110 Hz/);
  assert.match(out, /A1/);
  assert.match(out, /correlation 0\.95/);
  assert.match(out, /Peak -6 dB/);
  assert.doesNotMatch(out, /AAAA/);
});

test('tap: both slots taken is told with the holders; master needs one request only; without tap the envelope scope as before', async (t) => {
  const busy = await connect(t, () => [409, { fehler: 'no_free_slot', tap: 'ret/1:post', taps: [{ tap: 'spur/1:post', viewers: 1 }, { tap: 'strom/2', viewers: 2 }] }]);
  const out = await call(busy.c, { tap: 'ret/1' });
  assert.match(out, /no_free_slot|slots/);
  assert.match(out, /spur\/1:post/);
  assert.match(out, /strom\/2/);
  const master = await connect(t, () => [200, { ...LIVE, tap: 'master', slot: undefined }]);
  assert.match(await call(master.c, { tap: 'master' }), /110 Hz/);
  assert.equal(master.seen.length, 1);
  await call(master.c, { kanal: 'master' });
  assert.equal(master.seen[1], '/oszi?kanal=master&sek=5');
});

test('tap: a point that is gone, a silent one and a missing ring are said in words', async (t) => {
  const answers = [{ tap: 'spur/9:post', slot: 0, state: 'gone', w: 10 }, { ...LIVE, silent: true, peak_db: -200, rms_db: -200, scope: null },
    { tap: 'spur/9:post', slot: 0, state: 'unavailable', reason: 'no_ring' }, { tap: 'spur/9:post', slot: 0, state: 'unavailable', reason: 'no_answer' }];
  let now = 0;
  const { c } = await connect(t, () => [200, answers[now]]);
  assert.match(await call(c, { tap: 'spur/9' }), /gone/);
  now = 1;
  assert.match(await call(c, { tap: 'spur/9' }), /silent/);
  now = 2;
  assert.match(await call(c, { tap: 'spur/9' }), /no tap ring/);
  now = 3;
  assert.match(await call(c, { tap: 'spur/9' }), /does not answer/);
});

test('tap: master is asked again until the page server has seen the core write', async (t) => {
  const { c, seen } = await connect(t, (n) => [200, n < 2 ? { tap: 'master', state: 'starting' } : { ...LIVE, tap: 'master', slot: undefined }]);
  assert.match(await call(c, { tap: 'master' }), /110 Hz/);
  assert.ok(seen.length >= 2, seen.join(' '));
});
