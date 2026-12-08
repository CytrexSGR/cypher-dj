import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { adminGet, setzeTitelIcecast, versucheTitelIcecast } from '../icecast.ts';

// Title calls against a fake HTTP server on loopback port 0: the request line, the order of the accounts, the refusal mapping, the error text.
const QUELL = { benutzer: 'source', passwort: 'quell-pw-123' };
const ADMIN = { benutzer: 'admin', passwort: 'admin-pw-456' };
const basic = (z) => `Basic ${Buffer.from(`${z.benutzer}:${z.passwort}`).toString('base64')}`;
const ziel = (port, o = {}) => ({ name: 't', typ: 'icecast', host: '127.0.0.1', port, mount: '/live.mp3', tls: false, ...o });

/** answer(req) => [status, body]; the server records `anfragen` ({ url, auth }). */
async function fake(t, answer = () => [200, 'ok']) {
  const f = { anfragen: [] };
  f.server = http.createServer((req, res) => {
    f.anfragen.push({ url: req.url, auth: req.headers.authorization ?? '', methode: req.method, host: req.headers.host });
    const [code, body] = answer(req, f.anfragen.length);
    res.writeHead(code, { 'Content-Type': 'text/plain', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  });
  await new Promise((r) => f.server.listen(0, '127.0.0.1', r));
  f.port = f.server.address().port;
  t.after(() => { f.server.closeAllConnections(); f.server.close(); });
  return f;
}

test('adminGet sends a Basic header, never credentials in the URL, and returns code and text', async (t) => {
  const f = await fake(t, () => [200, 'hello']);
  const r = await adminGet(ziel(f.port), '/admin/stats.xml', ADMIN);
  assert.deepEqual(r, { code: 200, text: 'hello' });
  assert.equal(f.anfragen[0].auth, basic(ADMIN));
  assert.equal(f.anfragen[0].url, '/admin/stats.xml');
  assert.ok(!f.anfragen[0].url.includes(ADMIN.passwort));
  assert.equal(f.anfragen[0].methode, 'GET');
});

test('adminGet answers a 401 as a value, not as a throw', async (t) => {
  const f = await fake(t, () => [401, 'no']);
  assert.deepEqual(await adminGet(ziel(f.port), '/admin/x', ADMIN), { code: 401, text: 'no' });
});

test('an error of adminGet names the error code and the host, never the URL, a header or a password', async (t) => {
  const s = net.createServer((c) => c.destroy());
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => s.close());
  const port = s.address().port;
  await assert.rejects(adminGet(ziel(port), '/admin/metadata?song=geheim-song&pass=zzz', ADMIN), (e) => {
    const alles = `${e.message} ${e.stack} ${JSON.stringify(e)}`;
    assert.ok(e.code, 'has a code');
    assert.ok(alles.includes('127.0.0.1'), 'names the host');
    const base64 = Buffer.from(`${ADMIN.benutzer}:${ADMIN.passwort}`).toString('base64');
    for (const verboten of [ADMIN.passwort, 'geheim-song', 'zzz', '/admin/metadata', basic(ADMIN), base64]) {
      assert.ok(!alles.includes(verboten), `the error carries "${verboten}"`);
    }
    return true;
  });
});

test('adminGet times out after the given time', async (t) => {
  const s = net.createServer(() => {});
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => { s.close(); });
  const t0 = Date.now();
  await assert.rejects(adminGet(ziel(s.address().port), '/x', ADMIN, { zeitMs: 300 }), (e) => e.code === 'ETIMEDOUT');
  assert.ok(Date.now() - t0 < 3000);
  s.closeAllConnections?.();
});

test('the title call carries mode, charset UTF-8, the mount and the encoded song, in this order', async (t) => {
  const f = await fake(t);
  assert.equal(await setzeTitelIcecast(ziel(f.port), 'Plain Title', [QUELL]), 'ok');
  assert.equal(f.anfragen[0].url, '/admin/metadata?mode=updinfo&charset=UTF-8&mount=/live.mp3&song=Plain%20Title');
});

test('umlauts, apostrophe, ampersand and hash are encoded as UTF-8 bytes; a mount with odd characters is encoded too', async (t) => {
  const f = await fake(t);
  const titel = "Café Ölmühle – Rock 'n' Roll & #1";
  await setzeTitelIcecast(ziel(f.port, { mount: '/Bär&Co #1.mp3' }), titel, [QUELL]);
  const u = new URL(`http://x${f.anfragen[0].url}`);
  assert.equal(u.searchParams.get('song'), titel, 'the server side decodes the same text');
  assert.equal(u.searchParams.get('mount'), '/Bär&Co #1.mp3');
  assert.equal(u.searchParams.get('charset'), 'UTF-8');
  assert.ok(/%C3%A9/.test(f.anfragen[0].url), 'é is %C3%A9');
  assert.ok(!f.anfragen[0].url.includes("'"), 'the apostrophe is encoded');
  assert.ok(!/[ &#]/.test(f.anfragen[0].url.split('song=')[1]), 'no raw space, ampersand or hash after song=');
});

test('the source account is tried first, the admin account second; the first working one ends the tries and is reported', async (t) => {
  const f = await fake(t, (req) => (req.headers.authorization === basic(QUELL) ? [401, 'no'] : [200, 'ok']));
  const r = await versucheTitelIcecast(ziel(f.port), 'T', [QUELL, ADMIN]);
  assert.deepEqual(r, { ergebnis: 'ok', konto: 1 });
  assert.deepEqual(f.anfragen.map((a) => a.auth), [basic(QUELL), basic(ADMIN)]);
});

test('when the source account works the admin account is not tried', async (t) => {
  const f = await fake(t);
  assert.deepEqual(await versucheTitelIcecast(ziel(f.port), 'T', [QUELL, ADMIN]), { ergebnis: 'ok', konto: 0 });
  assert.equal(f.anfragen.length, 1);
});

test('every account refused with 401 or 403 is nicht_moeglich', async (t) => {
  const f = await fake(t, (_r, n) => [n === 1 ? 401 : 403, 'no']);
  assert.equal(await setzeTitelIcecast(ziel(f.port), 'T', [QUELL, ADMIN]), 'nicht_moeglich');
  assert.equal(f.anfragen.length, 2);
});

test('400 and 404 answers of updinfo (an Ogg mount, a mount that is not there) are nicht_moeglich', async (t) => {
  for (const code of [400, 404]) {
    const f = await fake(t, () => [code, 'Mountpoint will not accept URL updates']);
    assert.equal(await setzeTitelIcecast(ziel(f.port), 'T', [QUELL, ADMIN]), 'nicht_moeglich', `status ${code}`);
  }
});

test('a server error, a closed connection or a timeout is a fehler', async (t) => {
  const f = await fake(t, () => [500, 'boom']);
  assert.equal(await setzeTitelIcecast(ziel(f.port), 'T', [QUELL]), 'fehler');
  const s = net.createServer((c) => c.destroy());
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => s.close());
  assert.equal(await setzeTitelIcecast(ziel(s.address().port), 'T', [QUELL]), 'fehler');
  const lahm = net.createServer(() => {});
  await new Promise((r) => lahm.listen(0, '127.0.0.1', r));
  t.after(() => { lahm.closeAllConnections?.(); lahm.close(); });
  assert.equal(await setzeTitelIcecast(ziel(lahm.address().port), 'T', [QUELL], { zeitMs: 250 }), 'fehler');
});

test('no account at all is nicht_moeglich without a request', async (t) => {
  const f = await fake(t);
  assert.equal(await setzeTitelIcecast(ziel(f.port), 'T', []), 'nicht_moeglich');
  assert.equal(f.anfragen.length, 0);
});
