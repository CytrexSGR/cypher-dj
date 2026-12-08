import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ObsClient, ObsFehler, obsAuth } from '../obs/client.ts';
import { obsAufnahme, obsSendung, obsStand, obsSzene } from '../obs/steuerung.ts';
import { akzeptWert, fakeObs } from './fakes/obs_ws.mjs';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const PW = 'test-geheim-ä&#/Wort';
const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));

async function warteBis(fn, ms, was) {
  const ende = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > ende) assert.fail(`timeout after ${ms} ms: ${was}`);
    await schlaf(10);
  }
}

/** A client on the fake, closed at the end of the test; timings are short so reconnects are quick. */
function klient(t, fake, o = {}) {
  const c = new ObsClient({ adresse: fake.adresse, passwort: () => PW, timeoutMs: 1000, wartezeitenMs: [20, 20, 40], ...o });
  t.after(() => c.schliesse());
  return c;
}
/** A loopback port that nobody listens on. */
const freierPort = () => new Promise((ok) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); });
});
async function fehlerVon(p) {
  try { await p; } catch (e) { return e; }
  return assert.fail('expected a rejection');
}
const sha = (text) => execFileSync('openssl', ['dgst', '-sha256', '-binary'], { input: text }).toString('base64');
// the same hash, but the base64 step is the command line's too, as the plan says: `openssl dgst -sha256 -binary | base64`
const opensslAuth = (passwort, salt, challenge) => {
  const b64 = (text) => execFileSync('sh', ['-c', 'openssl dgst -sha256 -binary | base64 -w0'], { input: text }).toString();
  return b64(b64(passwort + salt) + challenge);
};

// ---- the fake server itself ---------------------------------------------------------------------------------------------------------------------

test('fake: the RFC 6455 accept value of the specification example', () => {
  assert.equal(akzeptWert('dGhlIHNhbXBsZSBub25jZQ=='), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
});

test('fake: handshake with the subprotocol, a text frame each way, a close code and a silent drop (read by the Node global WebSocket)', async (t) => {
  const fake = await fakeObs();
  t.after(() => fake.stopp());
  const ws = new WebSocket(`ws://${fake.adresse}`, 'obswebsocket.json');
  const nachrichten = [];
  ws.addEventListener('message', (e) => nachrichten.push(JSON.parse(e.data)));
  await warteBis(() => nachrichten.length >= 1, 2000, 'Hello');
  assert.equal(ws.protocol, 'obswebsocket.json');
  assert.equal(nachrichten[0].op, 0);
  assert.equal(nachrichten[0].d.rpcVersion, 1);
  assert.equal(nachrichten[0].d.authentication, undefined, 'no password: no challenge');
  ws.send(JSON.stringify({ op: 1, d: { rpcVersion: 1 } }));
  await warteBis(() => nachrichten.length >= 2, 2000, 'Identified');
  assert.deepEqual(nachrichten[1], { op: 2, d: { negotiatedRpcVersion: 1 } });
  ws.send(JSON.stringify({ op: 6, d: { requestType: 'GetVersion', requestId: 'x1' } }));
  await warteBis(() => nachrichten.length >= 3, 2000, 'response');
  assert.equal(nachrichten[2].op, 7);
  assert.equal(nachrichten[2].d.requestId, 'x1');
  assert.equal(nachrichten[2].d.requestStatus.code, 100);
  // a close frame with a chosen code
  const zu = new Promise((ok) => ws.addEventListener('close', (e) => ok(e.code)));
  fake.schliesse(4009, 'x');
  assert.equal(await zu, 4009);
  // a drop without a close frame
  const ws2 = new WebSocket(`ws://${fake.adresse}`, 'obswebsocket.json');
  const n2 = [];
  ws2.addEventListener('message', (e) => n2.push(e.data));
  await warteBis(() => n2.length >= 1, 2000, 'Hello 2');
  ws2.send(JSON.stringify({ op: 1, d: { rpcVersion: 1 } }));
  await warteBis(() => fake.verbindungen === 2, 2000, 'second identified connection');
  const zu2 = new Promise((ok) => ws2.addEventListener('close', (e) => ok(e.code)));
  fake.kappe();
  assert.equal(await zu2, 1006);
});

test('fake: a client that offers no subprotocol is refused at the upgrade, and a large text frame (64 KiB) arrives whole', async (t) => {
  const fake = await fakeObs();
  t.after(() => fake.stopp());
  const status = await new Promise((ok, nein) => {
    const headers = { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13' };
    const q = http.request({ host: '127.0.0.1', port: fake.port, headers });
    q.on('upgrade', (r, s) => { s.destroy(); ok(r.statusCode); });
    q.on('response', (r) => { r.resume(); ok(r.statusCode); });
    q.on('error', nein);
    q.end();
  });
  assert.equal(status, 400);
  const ws = new WebSocket(`ws://${fake.adresse}`, 'obswebsocket.json');
  await warteBis(() => ws.readyState === 1, 2000, 'open');
  ws.send(JSON.stringify({ op: 1, d: { rpcVersion: 1 } }));
  await warteBis(() => fake.verbindungen === 1, 2000, 'identified');
  const gross = 'x'.repeat(60 * 1024);
  ws.send(JSON.stringify({ op: 6, d: { requestType: 'GetSceneList', requestId: 'g', requestData: { fuell: gross } } }));
  await warteBis(() => fake.anfragen.length === 1, 2000, 'request received');
  assert.equal(fake.anfragen[0].requestData.fuell.length, gross.length);
  ws.close();
});

// ---- the authentication formula -----------------------------------------------------------------------------------------------------------------

// The example inputs of the obs-websocket protocol document (the document gives these, and its final authentication string, as the worked example).
const BEISPIEL = {
  passwort: 'supersecretpassword', salt: 'lM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI=', challenge: '+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeYcTNS3PDaeY=',
};

test('obsAuth: the worked example, computed by the openssl command line and not by the client', () => {
  assert.ok(sha('x').length > 20, 'openssl answered');
  const erwartet = opensslAuth(BEISPIEL.passwort, BEISPIEL.salt, BEISPIEL.challenge);
  assert.equal(obsAuth(BEISPIEL.passwort, BEISPIEL.salt, BEISPIEL.challenge), erwartet);
  assert.equal(erwartet, '1Ct943GAT+6YQUUX47Ia/ncufilbe6+oD6lY+5kaCu4=', 'the final string printed in the protocol document');
});

test('obsAuth: umlauts and symbols in the password hash as UTF-8 bytes, equal to openssl', () => {
  for (const pw of ['pässwörd', 'a b&c#d/e', PW]) {
    assert.equal(obsAuth(pw, 'c2FsdA==', 'Y2hhbGxlbmdl'), opensslAuth(pw, 'c2FsdA==', 'Y2hhbGxlbmdl'));
  }
});

test('the client sends the openssl value in Identify (fixed salt and challenge in the fake)', async (t) => {
  const fake = await fakeObs({ passwort: BEISPIEL.passwort, salt: BEISPIEL.salt, challenge: BEISPIEL.challenge });
  t.after(() => fake.stopp());
  const c = klient(t, fake, { passwort: () => BEISPIEL.passwort });
  await c.verbinde();
  assert.equal(fake.identifiziert.length, 1);
  assert.equal(fake.identifiziert[0].authentication, opensslAuth(BEISPIEL.passwort, BEISPIEL.salt, BEISPIEL.challenge));
  assert.equal(fake.identifiziert[0].rpcVersion, 1);
  assert.deepEqual(fake.protokolle[0], ['obswebsocket.json']);
});

// ---- connecting -----------------------------------------------------------------------------------------------------------------------------------

test('verbinde: without authentication the Identify carries none, and the answer names the versions', async (t) => {
  const fake = await fakeObs();
  t.after(() => fake.stopp());
  const c = klient(t, fake, { passwort: () => null });
  const info = await c.verbinde();
  assert.deepEqual(info, { obsVersion: '30.0.2', rpcVersion: 1 });
  assert.equal(fake.identifiziert[0].authentication, undefined);
  assert.equal(c.verbunden, true);
  assert.deepEqual(await c.verbinde(), info, 'a second call joins the open connection');
  assert.equal(fake.versuche, 1);
});

test('verbinde: concurrent calls share one connection attempt', async (t) => {
  const fake = await fakeObs({ passwort: PW });
  t.after(() => fake.stopp());
  const c = klient(t, fake);
  await Promise.all([c.verbinde(), c.verbinde(), c.anfrage('GetVersion')]);
  assert.equal(fake.versuche, 1);
  assert.equal(fake.verbindungen, 1);
});

test('verbinde: a wrong password is obs_anmeldung_abgelehnt (close code 4009) and is not retried by itself', async (t) => {
  const fake = await fakeObs({ passwort: PW });
  t.after(() => fake.stopp());
  const c = klient(t, fake, { passwort: () => 'falsch' });
  const e = await fehlerVon(c.verbinde());
  assert.ok(e instanceof ObsFehler);
  assert.equal(e.grund, 'obs_anmeldung_abgelehnt');
  await schlaf(150);
  assert.equal(fake.versuche, 1, 'no background reconnect after a refused login');
  assert.equal(c.verbunden, false);
});

test('verbinde: authentication required and no password set is obs_anmeldung_abgelehnt, and no Identify leaves', async (t) => {
  const fake = await fakeObs({ passwort: PW });
  t.after(() => fake.stopp());
  const c = klient(t, fake, { passwort: () => null });
  const e = await fehlerVon(c.verbinde());
  assert.equal(e.grund, 'obs_anmeldung_abgelehnt');
  assert.equal(fake.identifiziert.length, 0);
});

test('verbinde: an rpcVersion of 0 or a missing one is obs_version_alt', async (t) => {
  for (const rpc of [0, null]) {
    const fake = await fakeObs({ rpcVersion: rpc });
    const c = new ObsClient({ adresse: fake.adresse, passwort: () => null, timeoutMs: 1000 });
    const e = await fehlerVon(c.verbinde());
    assert.equal(e.grund, 'obs_version_alt', `rpcVersion ${rpc}`);
    c.schliesse();
    await fake.stopp();
  }
});

test('verbinde: a closed port is obs_nicht_erreichbar', async (t) => {
  const frei = await freierPort();
  const c = new ObsClient({ adresse: `127.0.0.1:${frei}`, passwort: () => null, timeoutMs: 1000 });
  t.after(() => c.schliesse());
  assert.equal((await fehlerVon(c.verbinde())).grund, 'obs_nicht_erreichbar');
});

test('verbinde: a server that never answers the upgrade runs into the timeout', async (t) => {
  const fake = await fakeObs({ stilleAufUpgrade: true });
  t.after(() => fake.stopp());
  const c = new ObsClient({ adresse: fake.adresse, passwort: () => null, timeoutMs: 200 });
  t.after(() => c.schliesse());
  const t0 = Date.now();
  const e = await fehlerVon(c.verbinde());
  assert.equal(e.grund, 'obs_nicht_erreichbar');
  assert.ok(Date.now() - t0 < 1500, `took ${Date.now() - t0} ms`);
});

test('verbinde: an address with a scheme works as well as host:port', async (t) => {
  const fake = await fakeObs();
  t.after(() => fake.stopp());
  const c = klient(t, fake, { adresse: `ws://${fake.adresse}`, passwort: () => null });
  assert.equal((await c.verbinde()).rpcVersion, 1);
});

test('the injected WebSocket class is the one used', async (t) => {
  const fake = await fakeObs();
  t.after(() => fake.stopp());
  const gebaut = [];
  class Zaehler extends WebSocket { constructor(...a) { super(...a); gebaut.push(a); } }
  const c = klient(t, fake, { WebSocketImpl: Zaehler, passwort: () => null });
  await c.verbinde();
  assert.equal(gebaut.length, 1);
  assert.equal(gebaut[0][1], 'obswebsocket.json');
});

// ---- requests and events --------------------------------------------------------------------------------------------------------------------------

test('anfrage: connects on demand and returns the response data', async (t) => {
  const fake = await fakeObs({ passwort: PW });
  t.after(() => fake.stopp());
  const c = klient(t, fake);
  const v = await c.anfrage('GetSceneList');
  assert.equal(v.currentProgramSceneName, 'Main');
  assert.deepEqual(fake.anfragen.map((a) => a.requestType), ['GetVersion', 'GetSceneList'], 'the login reads the version first');
});

test('anfrage: request data goes out as requestData, a refusal carries the status code', async (t) => {
  const fake = await fakeObs();
  t.after(() => fake.stopp());
  const c = klient(t, fake, { passwort: () => null });
  const e = await fehlerVon(c.anfrage('SetCurrentProgramScene', { sceneName: 'Nope' }));
  assert.ok(e instanceof ObsFehler);
  assert.equal(e.code, 600);
  assert.deepEqual(fake.anfragen.at(-1), { requestType: 'SetCurrentProgramScene', requestData: { sceneName: 'Nope' } });
  await c.anfrage('SetCurrentProgramScene', { sceneName: 'Break' });
  assert.equal(fake.zustand.szene, 'Break');
});

test('anfrage: a request nobody answers times out after timeoutMs', async (t) => {
  const fake = await fakeObs({ ignoriere: ['GetSceneList'] });
  t.after(() => fake.stopp());
  const c = klient(t, fake, { passwort: () => null, timeoutMs: 150 });
  await c.verbinde();
  const t0 = Date.now();
  const e = await fehlerVon(c.anfrage('GetSceneList'));
  assert.equal(e.grund, 'obs_nicht_erreichbar');
  assert.match(e.detail, /timed out/);
  assert.ok(Date.now() - t0 < 1000);
  assert.ok((await c.anfrage('GetVersion')).obsVersion, 'the connection still works');
});

test('events: an op 5 message reaches the listener with its type and data', async (t) => {
  const fake = await fakeObs();
  t.after(() => fake.stopp());
  const c = klient(t, fake, { passwort: () => null });
  const gesehen = [];
  c.on('ereignis', (typ, daten) => gesehen.push([typ, daten]));
  await c.verbinde();
  await c.anfrage('StartRecord');
  await warteBis(() => gesehen.length >= 1, 2000, 'event');
  assert.equal(gesehen[0][0], 'RecordStateChanged');
  assert.equal(gesehen[0][1].outputActive, true);
  fake.sendeEreignis('StreamStateChanged', { outputActive: true, outputState: 'OBS_WEBSOCKET_OUTPUT_STARTED' });
  await warteBis(() => gesehen.length >= 2, 2000, 'second event');
  assert.equal(gesehen[1][0], 'StreamStateChanged');
});

// ---- connection loss and closing ------------------------------------------------------------------------------------------------------------------

test('reconnect: after the fake drops the socket the client connects again by itself, with the same password', async (t) => {
  const fake = await fakeObs({ passwort: PW });
  t.after(() => fake.stopp());
  const c = klient(t, fake);
  const getrennt = [];
  c.on('getrennt', () => getrennt.push(Date.now()));
  const gesehen = [];
  c.on('ereignis', (typ) => gesehen.push(typ));
  await c.verbinde();
  fake.kappe();
  await warteBis(() => fake.verbindungen === 2, 3000, 'second identified connection');
  assert.equal(getrennt.length, 1);
  assert.equal(c.verbunden, true);
  fake.sendeEreignis('StreamStateChanged', {});
  await warteBis(() => gesehen.includes('StreamStateChanged'), 2000, 'event after the reconnect');
  assert.ok((await c.anfrage('GetVersion')).obsVersion);
});

test('reconnect: a request in flight when the connection drops is rejected with obs_nicht_erreichbar', async (t) => {
  const fake = await fakeObs({ ignoriere: ['GetSceneList'] });
  t.after(() => fake.stopp());
  const c = klient(t, fake, { passwort: () => null, timeoutMs: 5000 });
  await c.verbinde();
  const p = c.anfrage('GetSceneList');
  await warteBis(() => fake.anfragen.some((a) => a.requestType === 'GetSceneList'), 2000, 'request at the fake');
  fake.kappe();
  assert.equal((await fehlerVon(p)).grund, 'obs_nicht_erreichbar');
});

test('reconnect: a server that stays away is retried quietly (failed attempts raise no uncaught error)', async (t) => {
  const fake = await fakeObs();
  const c = new ObsClient({ adresse: fake.adresse, passwort: () => null, timeoutMs: 500, wartezeitenMs: [20, 20] });
  t.after(() => c.schliesse());
  await c.verbinde();
  await fake.stopp();
  await warteBis(() => !c.verbunden, 2000, 'client noticed the loss');
  await schlaf(200);   // several failed attempts against the closed port
  assert.equal(c.verbunden, false);
});

test('reconnect: a login refused during a reconnect stops the retrying', async (t) => {
  const fake = await fakeObs({ passwort: PW });
  t.after(() => fake.stopp());
  let pw = PW;
  const c = klient(t, fake, { passwort: () => pw });
  await c.verbinde();
  pw = 'geaendert';
  fake.kappe();
  await warteBis(() => fake.versuche === 2, 2000, 'reconnect attempt');
  await schlaf(200);
  assert.equal(fake.versuche, 2, 'no third attempt after the refusal');
  assert.equal(c.verbunden, false);
});

test('schliesse: idempotent, rejects pending requests, stops the reconnecting, later requests fail with obs_nicht_erreichbar', async (t) => {
  const fake = await fakeObs({ ignoriere: ['GetSceneList'] });
  t.after(() => fake.stopp());
  const c = klient(t, fake, { passwort: () => null, timeoutMs: 5000 });
  await c.verbinde();
  const p = c.anfrage('GetSceneList');
  await warteBis(() => fake.anfragen.some((a) => a.requestType === 'GetSceneList'), 2000, 'request at the fake');
  c.schliesse();
  c.schliesse();
  assert.equal((await fehlerVon(p)).grund, 'obs_nicht_erreichbar');
  assert.equal(c.verbunden, false);
  assert.equal((await fehlerVon(c.anfrage('GetVersion'))).grund, 'obs_nicht_erreichbar');
  assert.equal((await fehlerVon(c.verbinde())).grund, 'obs_nicht_erreichbar');
  await schlaf(150);
  assert.equal(fake.versuche, 1, 'no connect attempt after schliesse');
});

test('schliesse during the wait for the next reconnect cancels it', async (t) => {
  const fake = await fakeObs();
  t.after(() => fake.stopp());
  const c = klient(t, fake, { passwort: () => null, wartezeitenMs: [300] });
  await c.verbinde();
  fake.kappe();
  await warteBis(() => !c.verbunden, 2000, 'loss seen');
  c.schliesse();
  await schlaf(500);
  assert.equal(fake.versuche, 1);
});

test('no handle stays: a process that connects, loses the server and closes the client ends by itself', async () => {
  const kind = path.join(HIER, 'support', 'obs_without_reste.mjs');
  const aus = await new Promise((ok) => {
    const p = spawn(process.execPath, [kind], { stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    p.stdout.on('data', (d) => { text += d; });
    p.stderr.on('data', (d) => { text += d; });
    const wacht = setTimeout(() => { p.kill('SIGKILL'); ok({ code: 'haengt', text }); }, 8000);
    p.on('close', (code) => { clearTimeout(wacht); ok({ code, text }); });
  });
  assert.equal(aus.code, 0, aus.text);
  assert.match(aus.text, /fertig/);
});

// ---- steuerung: the reasons of spec 9 -------------------------------------------------------------------------------------------------------------

test('obsStand: connection, versions, stream, recording and scenes', async (t) => {
  const fake = await fakeObs({ passwort: PW });
  t.after(() => fake.stopp());
  const c = klient(t, fake);
  const s = await obsStand(c);
  assert.equal(s.verbunden, true);
  assert.equal(s.obsVersion, '30.0.2');
  assert.equal(s.rpcVersion, 1);
  assert.equal(s.stream.aktiv, false);
  assert.equal(s.aufnahme.aktiv, false);
  assert.equal(s.szene, 'Main');
  assert.deepEqual(s.szenen, ['Main', 'Break']);
  fake.zustand.stream = true;
  fake.zustand.aufnahme = true;
  const s2 = await obsStand(c);
  assert.equal(s2.stream.aktiv, true);
  assert.equal(s2.stream.dauer_ms, 1234);
  assert.equal(s2.aufnahme.aktiv, true);
});

test('obsSendung: start and stop, "already running" is obs_ausgabe_laeuft, "not running" is obs_ausgabe_laeuft_nicht', async (t) => {
  const fake = await fakeObs();
  t.after(() => fake.stopp());
  const c = klient(t, fake, { passwort: () => null });
  assert.equal((await fehlerVon(obsSendung(c, false))).grund, 'obs_ausgabe_laeuft_nicht');
  assert.deepEqual(await obsSendung(c, true), { aktiv: true });
  assert.equal(fake.zustand.stream, true);
  assert.equal((await fehlerVon(obsSendung(c, true))).grund, 'obs_ausgabe_laeuft');
  assert.deepEqual(await obsSendung(c, false), { aktiv: false });
  assert.equal(fake.zustand.stream, false);
});

test('obsAufnahme: start and stop with the same mapping; the stop names the file by its base name only', async (t) => {
  const fake = await fakeObs();
  t.after(() => fake.stopp());
  const c = klient(t, fake, { passwort: () => null });
  assert.equal((await fehlerVon(obsAufnahme(c, false))).grund, 'obs_ausgabe_laeuft_nicht');
  assert.deepEqual(await obsAufnahme(c, true), { aktiv: true });
  assert.equal((await fehlerVon(obsAufnahme(c, true))).grund, 'obs_ausgabe_laeuft');
  assert.deepEqual(await obsAufnahme(c, false), { aktiv: false, datei: 'aufnahme.mkv' });
});

test('obsSzene: switches, and an unknown scene (600) is obs_szene_unbekannt; the name goes out as it is', async (t) => {
  const fake = await fakeObs({ szenen: ['Main', 'Pause & Ä/#'] });
  t.after(() => fake.stopp());
  const c = klient(t, fake, { passwort: () => null });
  assert.equal((await fehlerVon(obsSzene(c, 'Gibt es nicht'))).grund, 'obs_szene_unbekannt');
  assert.deepEqual(await obsSzene(c, 'Pause & Ä/#'), { szene: 'Pause & Ä/#' });
  assert.equal(fake.zustand.szene, 'Pause & Ä/#');
  assert.equal((await fehlerVon(obsSzene(c, ''))).grund, 'obs_szene_unbekannt', 'an empty name never reaches OBS');
  assert.equal(fake.anfragen.filter((a) => a.requestType === 'SetCurrentProgramScene').length, 2);
});

test('steuerung: unreachable, refused login and old version map to their reasons', async (t) => {
  const frei = await freierPort();
  const tot = new ObsClient({ adresse: `127.0.0.1:${frei}`, passwort: () => null, timeoutMs: 500 });
  t.after(() => tot.schliesse());
  for (const f of [() => obsStand(tot), () => obsSendung(tot, true), () => obsAufnahme(tot, true), () => obsSzene(tot, 'x')]) {
    assert.equal((await fehlerVon(f())).grund, 'obs_nicht_erreichbar');
  }
  const mitPw = await fakeObs({ passwort: PW });
  t.after(() => mitPw.stopp());
  const falsch = klient(t, mitPw, { passwort: () => 'falsch' });
  assert.equal((await fehlerVon(obsStand(falsch))).grund, 'obs_anmeldung_abgelehnt');
  const alt = await fakeObs({ rpcVersion: 0 });
  t.after(() => alt.stopp());
  const cAlt = klient(t, alt, { passwort: () => null });
  assert.equal((await fehlerVon(obsStand(cAlt))).grund, 'obs_version_alt');
});

test('steuerung: a refusal OBS gives that has no reason of its own keeps the code in the detail', async (t) => {
  const fake = await fakeObs();
  t.after(() => fake.stopp());
  const c = klient(t, fake, { passwort: () => null });
  const e = await fehlerVon(c.anfrage('GibtEsNicht'));
  assert.equal(e.code, 204);
  assert.match(e.detail, /204/);
});

test('no error, detail or message of the client carries the password', async (t) => {
  const fake = await fakeObs({ passwort: PW });
  t.after(() => fake.stopp());
  const falsch = klient(t, fake, { passwort: () => PW + 'x' });
  const e = await fehlerVon(falsch.verbinde());
  const alles = JSON.stringify({ m: e.message, g: e.grund, d: e.detail, s: String(e.stack) });
  assert.ok(!alles.includes(PW), alles);
  assert.ok(!alles.includes(encodeURIComponent(PW)), alles);
});
