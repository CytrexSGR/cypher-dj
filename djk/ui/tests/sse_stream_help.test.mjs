// The SSE test helper (support/sse_stream.mjs): anfangsbild() with and without the option `waechter`, against a stream stand-in that numbers its pictures.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { sse } from './support/sse_stream.mjs';

// /strom answers each connection with one picture {a:'stand', f:{n}} where n counts the connections (1, 2, 3 ...); `still` sends only a comment line
async function strom(t, { still = false } = {}) {
  const z = { verbindungen: 0, offen: 0 };
  const srv = http.createServer((q, a) => {
    z.verbindungen++; z.offen++;
    a.on('close', () => { z.offen--; });
    a.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    if (still) a.write(': open\n\n'); else a.write(`data: ${JSON.stringify({ a: 'stand', f: { n: z.verbindungen } })}\n\n`);
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return { z, url: `http://127.0.0.1:${srv.address().port}` };
}

test('anfangsbild without a waechter returns the first picture of the stream and opens no second connection', async (t) => {
  const { z, url } = await strom(t);
  const s = sse(url); t.after(s.zu);
  const b = await s.anfangsbild();
  assert.deepEqual(b, { a: 'stand', f: { n: 1 } });
  assert.equal(b, s.ereignisse[0], 'it is the picture of the stream itself');
  assert.equal(z.verbindungen, 1);
});

test('anfangsbild with a waechter reads fresh pictures until one satisfies it, and closes the extra connections', async (t) => {
  const { z, url } = await strom(t);
  const s = sse(url); t.after(s.zu);
  const b = await s.anfangsbild({ waechter: (x) => x.f.n >= 3 });
  assert.deepEqual(b, { a: 'stand', f: { n: 3 } }, 'the first picture (1) and the next (2) fail, the third passes');
  assert.equal(z.verbindungen, 3);
  for (let i = 0; i < 200 && z.offen > 1; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(z.offen, 1, 'only the stream of the helper object stays open');
  assert.deepEqual(s.ereignisse.map((e) => e.f.n), [1], 'the extra pictures do not enter ereignisse');
});

test('anfangsbild: a waechter that never holds returns the last picture seen at the cap (the test then names it), no picture at all returns undefined', async (t) => {
  const a = await strom(t);
  const s = sse(a.url); t.after(s.zu);
  const t0 = Date.now();
  const b = await s.anfangsbild({ waechter: () => false, cap: 300 });
  assert.ok(b && b.f.n >= 1, JSON.stringify(b));
  assert.ok(Date.now() - t0 < 5000, 'the cap bounds it');
  const stumm = await strom(t, { still: true });
  const s2 = sse(stumm.url); t.after(s2.zu);
  assert.equal(await s2.anfangsbild({ cap: 200 }), undefined, 'error case: a stream without a picture');
});
