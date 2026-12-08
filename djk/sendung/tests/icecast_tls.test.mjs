import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AdminFehler, IcecastQuelle, QuellFehler, adminGet, liesHoerer, versucheTitelIcecast } from '../icecast.ts';
import { PROFIL_VORGABE } from '../profile.ts';
import { fake } from './support/quell_fake.mjs';
import { macheZertifikat } from './support/tls_zertifikat.mjs';

// Task 19: https targets. The source client and the admin GETs take `tls: { ca }` (set by tests only), verify the chain and the host name, and send
// nothing before the handshake succeeded. The certificates are made in a temp folder by the test; the servers bind loopback port 0.
const PW = 'sekret-pw-4711';
const KOPF = { name: 'Test radio', oeffentlich: false };
const ZUGANG = { benutzer: 'source', passwort: PW };

const ziel = (o = {}) => ({
  name: 'tls', typ: 'icecast', host: '127.0.0.1', port: 0, mount: '/live.mp3', quell_benutzer: 'source', admin_benutzer: 'admin',
  tls: true, profil: { ...PROFIL_VORGABE }, ausgewaehlt: true, agent_darf_starten: false, ...o,
});

function ordner(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-tls-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
async function scheitert(promise) {
  try { await promise; } catch (e) { return e; }
  return assert.fail('the call should have been refused');
}
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

/** The header block with the port of the Host line removed, so a TLS run and a plain run can be compared byte for byte. */
const kopfOhnePort = (f) => f.kopf.replace(/^Host: .*$/m, 'Host: x');

test('with the test CA the TLS client connects and the framing is the framing of a plain connection', async (t) => {
  const zert = macheZertifikat(ordner(t));
  const sicher = await fake(t, { tls: zert });
  const klar = await fake(t);
  const qs = new IcecastQuelle(ziel({ port: sicher.port }), ZUGANG, KOPF, { zeitueberschreitungMs: 2000, tls: { ca: zert.cert } });
  const qk = new IcecastQuelle(ziel({ port: klar.port, tls: false }), ZUGANG, KOPF, { zeitueberschreitungMs: 2000 });
  t.after(() => { qs.schliesse(); qk.schliesse(); });
  await Promise.all([qs.verbinde(), qk.verbinde()]);
  assert.equal(kopfOhnePort(sicher), kopfOhnePort(klar), 'the same request over TLS and over plain TCP');
  assert.equal(sicher.zeilen()[0], 'PUT /live.mp3 HTTP/1.1');
  assert.equal(sicher.feld('Expect'), '100-continue');
  for (const n of ['Transfer-Encoding', 'Content-Length']) assert.equal(sicher.feld(n), undefined, n);
  const daten = [Buffer.from('first'), Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.from('third')];
  for (const d of daten) assert.equal(qs.schreibe(d), true);
  const erwartet = Buffer.concat(daten);
  const t0 = Date.now();
  while (sicher.rest.length < erwartet.length && Date.now() - t0 < 3000) await warte(5);
  assert.deepEqual(sicher.rest, erwartet, 'the body bytes are exactly the buffers passed to schreibe');
});

test('no audio byte leaves before the TLS server has answered', async (t) => {
  const zert = macheZertifikat(ordner(t));
  const f = await fake(t, { tls: zert, antwort: null });
  const q = new IcecastQuelle(ziel({ port: f.port }), ZUGANG, KOPF, { zeitueberschreitungMs: 5000, tls: { ca: zert.cert } });
  t.after(() => q.schliesse());
  const verbunden = q.verbinde();
  const t0 = Date.now();
  while (f.kopf === null && Date.now() - t0 < 3000) await warte(5);
  assert.notEqual(f.kopf, null, 'the request reached the server');
  assert.equal(q.schreibe(Buffer.from('too early')), false);
  await warte(100);
  assert.equal(f.rest.length, 0);
  f.sende('HTTP/1.0 200 OK\r\n\r\n');
  await verbunden;
  assert.equal(q.schreibe(Buffer.from('first')), true);
});

test('without the option the same server is refused as quelle_nicht_erreichbar and it saw no request byte', async (t) => {
  const zert = macheZertifikat(ordner(t));
  const f = await fake(t, { tls: zert });
  const q = new IcecastQuelle(ziel({ port: f.port }), ZUGANG, KOPF, { zeitueberschreitungMs: 2000 });
  t.after(() => q.schliesse());
  const e = await scheitert(q.verbinde());
  assert.ok(e instanceof QuellFehler);
  assert.equal(e.grund, 'quelle_nicht_erreichbar');
  await warte(100);
  assert.equal(f.empfangen.length, 0, 'no byte of a request, so no password went out');
  assert.equal(f.kopf, null);
  assert.ok(!JSON.stringify({ m: e.message, d: e.detail }).includes(PW));
});

test('a certificate for another name is refused even when its own certificate is the CA', async (t) => {
  const zert = macheZertifikat(ordner(t), { name: 'other', dns: ['other.example'], ip: false });
  const f = await fake(t, { tls: zert });
  const q = new IcecastQuelle(ziel({ port: f.port }), ZUGANG, KOPF, { zeitueberschreitungMs: 2000, tls: { ca: zert.cert } });
  t.after(() => q.schliesse());
  const e = await scheitert(q.verbinde());
  assert.equal(e.grund, 'quelle_nicht_erreichbar');
  assert.match(e.detail ?? '', /ALTNAME/);
  await warte(100);
  assert.equal(f.empfangen.length, 0);
});

test('a CA that did not sign the server certificate is refused', async (t) => {
  const d = ordner(t);
  const server = macheZertifikat(d, { name: 'server' });
  const fremd = macheZertifikat(d, { name: 'fremd' });
  const f = await fake(t, { tls: server });
  const q = new IcecastQuelle(ziel({ port: f.port }), ZUGANG, KOPF, { zeitueberschreitungMs: 2000, tls: { ca: fremd.cert } });
  t.after(() => q.schliesse());
  assert.equal((await scheitert(q.verbinde())).grund, 'quelle_nicht_erreichbar');
  assert.equal(f.empfangen.length, 0);
});

/** An https server that answers every GET with 200 and records the request lines and the Authorization headers. */
async function adminServer(t, zert) {
  const a = { anfragen: [], auth: [] };
  a.server = https.createServer({ key: zert.key, cert: zert.cert }, (q, r) => {
    a.anfragen.push(q.url);
    a.auth.push(q.headers.authorization);
    r.writeHead(200, { 'content-type': 'text/xml', connection: 'close' });
    r.end('<icestats><source mount="/live.mp3"><listeners>3</listeners></source></icestats>');
  });
  await new Promise((r) => a.server.listen(0, '127.0.0.1', r));
  a.port = a.server.address().port;
  t.after(() => { a.server.closeAllConnections(); a.server.close(); });
  return a;
}

test('the https adminGet honours the same option, and refuses without it or for another name', async (t) => {
  const d = ordner(t);
  const zert = macheZertifikat(d);
  const a = await adminServer(t, zert);
  const z = ziel({ port: a.port });
  const zugang = { benutzer: 'admin', passwort: PW };
  const r = await adminGet(z, '/admin/stats.xml', zugang, { tls: { ca: zert.cert } });
  assert.equal(r.code, 200);
  assert.equal(a.auth[0], `Basic ${Buffer.from(`admin:${PW}`).toString('base64')}`);
  const ohne = await scheitert(adminGet(z, '/admin/stats.xml', zugang));
  assert.ok(ohne instanceof AdminFehler, 'without the option the self-signed server is refused');
  assert.equal(a.anfragen.length, 1, 'the refused call sent no request');
  const falsch = macheZertifikat(d, { name: 'other', dns: ['other.example'], ip: false });
  const b = await adminServer(t, falsch);
  const e = await scheitert(adminGet(ziel({ port: b.port }), '/admin/stats.xml', zugang, { tls: { ca: falsch.cert } }));
  assert.ok(e instanceof AdminFehler);
  assert.equal(b.anfragen.length, 0);
  assert.ok(!JSON.stringify({ m: e.message, c: e.code }).includes(PW));
});

test('title update and listener count pass the option to the https admin calls', async (t) => {
  const zert = macheZertifikat(ordner(t));
  const a = await adminServer(t, zert);
  const z = ziel({ port: a.port });
  const zugang = { benutzer: 'admin', passwort: PW };
  const titel = await versucheTitelIcecast(z, 'Night Drive', [zugang], { tls: { ca: zert.cert } });
  assert.deepEqual(titel, { ergebnis: 'ok', konto: 0 });
  assert.match(a.anfragen[0], /^\/admin\/metadata\?mode=updinfo&charset=UTF-8&mount=\/live\.mp3&song=Night%20Drive$/);
  assert.equal(await liesHoerer(z, zugang, { tls: { ca: zert.cert } }), 3);
  assert.equal(await liesHoerer(z, zugang), null, 'without the option the answer is "unknown", never a crash');
});

test('the source tree switches no certificate check off', () => {
  const wurzel = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const quellen = [];
  const sammle = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!['node_modules', 'tests', 'host'].includes(e.name)) sammle(p); } else if (/\.(ts|mjs|js)$/.test(e.name)) quellen.push(p);
    }
  };
  sammle(path.join(wurzel, 'sendung'));
  sammle(path.join(wurzel, 'ui', 'areas', 'sendung'));
  sammle(path.join(wurzel, 'ui', 'public', 'sendung'));
  assert.ok(quellen.length > 15, `looked at ${quellen.length} source files`);
  for (const p of quellen) {
    const text = fs.readFileSync(p, 'utf8');
    assert.ok(!/rejectUnauthorized\s*:\s*false/.test(text), `${path.relative(wurzel, p)} switches certificate checks off`);
    assert.ok(!/NODE_TLS_REJECT_UNAUTHORIZED/.test(text), `${path.relative(wurzel, p)} names NODE_TLS_REJECT_UNAUTHORIZED`);
  }
});
