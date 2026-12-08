import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { IcecastQuelle, QuellFehler } from '../icecast.ts';
import { PROFIL_VORGABE } from '../profile.ts';
import { schwaerze } from './support/schwaerzen.mjs';
import { fake } from './support/quell_fake.mjs';

// Framing tests of the Icecast source client against a fake raw `net` server on a loopback port 0.
// The fake records every byte, splits the request at the first blank line and answers when the test says so.
const PW = 'sekret-pw-4711';
const KOPF = { name: 'Test radio', oeffentlich: false };
const ZUGANG = { benutzer: 'source', passwort: PW };

const ziel = (o = {}) => ({
  name: 'lokal', typ: 'icecast', host: '127.0.0.1', port: 0, mount: '/live.mp3', quell_benutzer: 'source', admin_benutzer: 'admin',
  tls: false, profil: { ...PROFIL_VORGABE }, ausgewaehlt: true, agent_darf_starten: false, ...o,
});

const warte = (ms) => new Promise((r) => setTimeout(r, ms));
async function bis(bedingung, text, ms = 3000) {
  const ende = Date.now() + ms;
  while (!bedingung()) {
    if (Date.now() > ende) assert.fail(`timeout waiting for: ${text}`);
    await warte(5);
  }
}

function quelle(t, f, zielFelder = {}, kopf = KOPF, opt = { zeitueberschreitungMs: 400 }) {
  const q = new IcecastQuelle(ziel({ port: f.port, ...zielFelder }), ZUGANG, kopf, opt);
  t.after(() => q.schliesse());
  return q;
}

async function scheitert(promise) {
  try { await promise; } catch (e) { return e; }
  return assert.fail('verbinde() should have been refused');
}

test('the request line, Basic auth and the ice headers of an MP3 target', async (t) => {
  const f = await fake(t);
  const q = quelle(t, f, {}, { name: 'Test radio', beschreibung: 'Desc', genre: 'Techno', url: 'http://example.org/', oeffentlich: true });
  await q.verbinde();
  assert.equal(f.zeilen()[0], 'PUT /live.mp3 HTTP/1.1');
  assert.equal(f.feld('Authorization'), `Basic ${Buffer.from(`source:${PW}`).toString('base64')}`);
  assert.equal(f.feld('Content-Type'), 'audio/mpeg');
  assert.equal(f.feld('ice-name'), 'Test radio');
  assert.equal(f.feld('ice-public'), '1');
  assert.equal(f.feld('ice-bitrate'), '192');
  assert.equal(f.feld('ice-audio-info'), 'samplerate=48000;channels=2;bitrate=192');
  assert.equal(f.feld('ice-description'), 'Desc');
  assert.equal(f.feld('ice-genre'), 'Techno');
  assert.equal(f.feld('ice-url'), 'http://example.org/');
  assert.equal(f.feld('Host'), `127.0.0.1:${f.port}`);
});

test('ice-public is 0 for a private target and the optional ice headers are left out when not set', async (t) => {
  const f = await fake(t);
  await quelle(t, f).verbinde();
  assert.equal(f.feld('ice-public'), '0');
  for (const n of ['ice-description', 'ice-genre', 'ice-url']) assert.equal(f.feld(n), undefined, n);
});

test('content type, bitrate and audio info follow the profile of the target', async (t) => {
  for (const [profil, ct, info] of [
    [{ ...PROFIL_VORGABE, format: 'aac', kbit: 128, rate: 44100 }, 'audio/aacp', 'samplerate=44100;channels=2;bitrate=128'],
    [{ ...PROFIL_VORGABE, format: 'opus', kbit: 96, rate: 48000 }, 'audio/ogg', 'samplerate=48000;channels=2;bitrate=96'],
  ]) {
    const f = await fake(t);
    await quelle(t, f, { profil, mount: '/x' }).verbinde();
    assert.equal(f.feld('Content-Type'), ct);
    assert.equal(f.feld('ice-bitrate'), String(profil.kbit));
    assert.equal(f.feld('ice-audio-info'), info);
  }
});

test('the request has no Transfer-Encoding and no Content-Length, and asks for 100-continue', async (t) => {
  const f = await fake(t);
  await quelle(t, f).verbinde();
  for (const n of ['Transfer-Encoding', 'Content-Length']) assert.equal(f.feld(n), undefined, n);
  assert.equal(f.feld('Expect'), '100-continue');
});

test('100 Continue is the go-ahead (Icecast 2.5): the source is live and audio may follow', async (t) => {
  const f = await fake(t, { antwort: 'HTTP/1.1 100 Continue\r\n\r\n' });
  const q = quelle(t, f);
  await q.verbinde();
  assert.equal(q.schreibe(Buffer.from('first')), true);
});

test('no audio byte reaches the server before it has answered', async (t) => {
  const f = await fake(t, { antwort: null });
  const q = quelle(t, f, {}, KOPF, { zeitueberschreitungMs: 5000 });
  const verbunden = q.verbinde();
  await bis(() => f.kopf !== null, 'request header at the fake');
  assert.equal(q.schreibe(Buffer.from('too early')), false, 'not live yet: the write is refused');
  await warte(120);
  assert.equal(f.rest.length, 0, 'zero body bytes before the answer');
  f.sende('HTTP/1.0 200 OK\r\n\r\n');
  await verbunden;
  assert.equal(q.schreibe(Buffer.from('first')), true);
  await bis(() => f.rest.length === 5, 'first audio at the fake');
  assert.equal(f.rest.toString(), 'first');
});

test('after the answer the body bytes are exactly the buffers passed to schreibe, with no chunk size lines', async (t) => {
  const f = await fake(t);
  const q = quelle(t, f);
  await q.verbinde();
  const teile = [Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(1000, 7), Buffer.from('\r\n\r\n'), Buffer.from([1, 2, 3])];
  for (const b of teile) assert.equal(q.schreibe(b), true);
  const soll = Buffer.concat(teile);
  await bis(() => f.rest.length >= soll.length, 'all audio at the fake');
  await warte(30);
  assert.deepEqual(f.rest, soll);
});

test('a status line that arrives in pieces or with a bare line feed is understood', async (t) => {
  const f1 = await fake(t, { antwort: null });
  const q1 = quelle(t, f1);
  const v1 = q1.verbinde();
  await bis(() => f1.kopf !== null, 'header');
  f1.sende('HTTP/1.0 2');
  await warte(30);
  f1.sende('00 OK\r\n\r\n');
  await v1;
  const f2 = await fake(t, { antwort: 'HTTP/1.1 200 OK\n\n' });
  await quelle(t, f2).verbinde();
});

test('the mount is percent-encoded in the request line: umlaut, ampersand, hash, inner slash', async (t) => {
  const f = await fake(t);
  await quelle(t, f, { mount: '/Café&x#y/z.mp3' }).verbinde();
  assert.equal(f.zeilen()[0], 'PUT /Caf%C3%A9%26x%23y/z.mp3 HTTP/1.1');
});

test('a user name with an umlaut is sent as UTF-8 in Basic auth', async (t) => {
  const f = await fake(t);
  const q = new IcecastQuelle(ziel({ port: f.port }), { benutzer: 'quälle', passwort: PW }, KOPF);
  t.after(() => q.schliesse());
  await q.verbinde();
  assert.equal(f.feld('Authorization'), `Basic ${Buffer.from(`quälle:${PW}`, 'utf8').toString('base64')}`);
});

test('a line break in a header text cannot inject a header', async (t) => {
  const f = await fake(t);
  await quelle(t, f, {}, { name: 'a\r\nX-Evil: 1', genre: 'g\nSet: 2', oeffentlich: false }).verbinde();
  assert.equal(f.feld('X-Evil'), undefined);
  assert.equal(f.feld('Set'), undefined);
  assert.ok(f.feld('ice-name').startsWith('a'));
});

test('401 is quelle_anmeldung_abgelehnt, 403 is quelle_mount_belegt, other non-2xx is quelle_server_fehler with the status line', async (t) => {
  for (const [status, grund] of [
    ['401 Authorization Required', 'quelle_anmeldung_abgelehnt'],
    ['403 Forbidden', 'quelle_mount_belegt'],
    ['500 Internal Server Error', 'quelle_server_fehler'],
    ['404 Not Found', 'quelle_server_fehler'],
    ['302 Found', 'quelle_server_fehler'],
  ]) {
    const f = await fake(t, { antwort: `HTTP/1.0 ${status}\r\n\r\n` });
    const e = await scheitert(quelle(t, f).verbinde());
    assert.ok(e instanceof QuellFehler, status);
    assert.equal(e.grund, grund, status);
    if (grund === 'quelle_server_fehler') assert.ok(e.detail.includes(status.slice(0, 3)), `detail "${e.detail}" names the status`);
  }
});

test('the status line in detail is cut at 80 characters', async (t) => {
  const f = await fake(t, { antwort: `HTTP/1.0 500 ${'x'.repeat(300)}\r\n\r\n` });
  const e = await scheitert(quelle(t, f).verbinde());
  assert.equal(e.grund, 'quelle_server_fehler');
  assert.ok(e.detail.length <= 80, `${e.detail.length} characters`);
});

test('a server that never answers gives quelle_zeitueberschreitung', async (t) => {
  const f = await fake(t, { antwort: null });
  const e = await scheitert(quelle(t, f, {}, KOPF, { zeitueberschreitungMs: 80 }).verbinde());
  assert.equal(e.grund, 'quelle_zeitueberschreitung');
});

test('a closed port gives quelle_nicht_erreichbar', async (t) => {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  await new Promise((r) => s.close(r));
  const q = new IcecastQuelle(ziel({ port }), ZUGANG, KOPF, { zeitueberschreitungMs: 400 });
  const e = await scheitert(q.verbinde());
  assert.equal(e.grund, 'quelle_nicht_erreichbar');
});

test('a server that closes without any answer gives quelle_server_fehler', async (t) => {
  const f = await fake(t, { antwort: null });
  const q = quelle(t, f, {}, KOPF, { zeitueberschreitungMs: 2000 });
  const v = q.verbinde();
  await bis(() => f.kopf !== null, 'header');
  f.schliesse();
  const e = await scheitert(v);
  assert.equal(e.grund, 'quelle_server_fehler');
});

test('the password appears in no error message and no detail, even when the server echoes it', async (t) => {
  for (const antwort of [`HTTP/1.0 500 bad password ${PW}\r\n\r\n`, `HTTP/1.0 401 ${PW}\r\n\r\n`, 'HTTP/1.0 403 Forbidden\r\n\r\n']) {
    const f = await fake(t, { antwort });
    const e = await scheitert(quelle(t, f).verbinde());
    const text = JSON.stringify({ m: e.message, d: e.detail, g: e.grund, s: e.stack });
    assert.ok(!text.includes(PW), schwaerze(text, [PW]));
    assert.ok(!text.includes(Buffer.from(`source:${PW}`).toString('base64')), 'not the Basic token either');
  }
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  await new Promise((r) => s.close(r));
  const e = await scheitert(new IcecastQuelle(ziel({ port }), ZUGANG, KOPF).verbinde());
  assert.ok(!JSON.stringify({ m: e.message, d: e.detail }).includes(PW));
});

test('ende: our own schliesse() reports null once, a server that drops the connection reports a QuellFehler once', async (t) => {
  const f1 = await fake(t);
  const q1 = quelle(t, f1);
  const e1 = [];
  q1.on('ende', (x) => e1.push(x));
  await q1.verbinde();
  q1.schliesse();
  q1.schliesse();
  await bis(() => e1.length >= 1, 'ende after schliesse');
  await warte(40);
  assert.deepEqual(e1, [null]);
  assert.equal(q1.schreibe(Buffer.from('x')), false, 'closed: the write is refused');

  const f2 = await fake(t);
  const q2 = quelle(t, f2);
  const e2 = [];
  q2.on('ende', (x) => e2.push(x));
  await q2.verbinde();
  f2.schliesse();
  await bis(() => e2.length >= 1, 'ende after the server dropped us');
  await warte(40);
  assert.equal(e2.length, 1);
  assert.ok(e2[0] instanceof QuellFehler);
  assert.equal(e2[0].grund, 'quelle_nicht_erreichbar');
  assert.ok(!JSON.stringify({ m: e2[0].message, d: e2[0].detail }).includes(PW));
});

test('a refused connect does not fire ende (the rejected verbinde() is the report)', async (t) => {
  const f = await fake(t, { antwort: 'HTTP/1.0 401 Authorization Required\r\n\r\n' });
  const q = quelle(t, f);
  let n = 0;
  q.on('ende', () => { n += 1; });
  await scheitert(q.verbinde());
  await warte(60);
  assert.equal(n, 0);
});

test('a Shoutcast target is refused by the constructor', () => {
  assert.throws(() => new IcecastQuelle(ziel({ typ: 'shoutcast' }), ZUGANG, KOPF), /icecast/i);
});
