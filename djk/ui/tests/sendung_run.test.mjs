// Live streaming, task 9: start, stop, state, test target and test server of the /sendung area on the real Router.
// The unit runner is a fake that spawns the given program (a fake sender or a fake test server); no systemd, no core, no real Icecast, port 0 only.
// The refusals come in the order of the plan, each before any unit start (the runner records no start); no answer, log or argument carries a secret.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Geheimnisse } from '../../sendung/geheimnisse.ts';
import { ZielAblage } from '../../sendung/target.ts';
import { fakeIcecast } from '../../sendung/tests/support/fake_icecast.mjs';
import { fakeShoutcast } from '../../sendung/tests/fakes/shoutcast_v1.mjs';
import { systemdArgumente, testEinheitName, SENDUNG_SPEICHER } from '../areas/sendung/unit.ts';
import { ATTRAPPE_SENDER, ATTRAPPE_TESTSERVER, prozessLaeufer } from './support/sendung_attrappen.mjs';
import { attrappeMitschnitt } from './support/sendung_mock_capture.mjs';
import { HAND, ICE, PW, SHOUT, stapel } from './support/sendung_stack.mjs';

const QUELLE_PW = 'Quelle-Geheim-4410';
const ADMIN_PW = 'Admin-Geheim-9902';
const EINHEIT = 'cypherdj-sendung-c';
const GEHEIME = [PW, QUELLE_PW, ADMIN_PW];

const warte = (ms) => new Promise((r) => setTimeout(r, ms));
async function bis(bedingung, text, ms = 10000) {
  const ende = Date.now() + ms;
  for (;;) {
    const v = await bedingung();
    if (v) return v;
    if (Date.now() > ende) assert.fail(`timeout waiting for: ${text}`);
    await warte(20);
  }
}

/** A stack with the spawning runner; `modus.wert` picks the fake sender's behaviour, `bereich` overrides area options. */
async function bau(t, o = {}) {
  const laeufer = prozessLaeufer(t);
  const modus = { wert: 'live', abbrueche: 0 };
  const s = await stapel(t, {
    laeufer, ordner: o.ordner,
    bereich: {
      anlaufMs: 300, stoppWarteMs: 3000, testserverWarteMs: 10000,
      sender: () => ({ programm: process.execPath, args: [ATTRAPPE_SENDER, '--shm', s.shm, '--modus', modus.wert, '--abbrueche', String(modus.abbrueche)] }),
      testserver: (ordner) => ({ programm: process.execPath, args: [ATTRAPPE_TESTSERVER, '--ordner', ordner] }),
      ...(o.bereich ?? {}),
    },
  });
  s.modus = modus;
  s.l = laeufer;
  return s;
}

/** A target with its source password set (through the page routes). */
async function lege(s, ziel, pw = PW) {
  const a = await s.post('/sendung/ziel', { ziel, neu: true });
  assert.equal(a.code, 200, a.text);
  const b = await s.post('/sendung/geheimnis', { ziel: ziel.name, art: 'quelle', wert: pw });
  assert.equal(b.code, 200, b.text);
}
const oeffentlich = (name, extra = {}) => ({ ...ICE, name, host: 'radio.example.org', mount: `/${name}.mp3`, ...extra });
const ohneGeheimnis = (s, ...antworten) => {
  const alles = JSON.stringify([s.log, ...antworten.map((r) => r.text)]) + JSON.stringify(s.l?.gestartet ?? []);
  for (const g of GEHEIME) assert.ok(!alles.includes(g), 'a secret leaked into an answer, the log or a unit call');
};
const ohneStart = (s) => assert.equal(s.l.gestartet.length, 0, 'a unit was started although the start was refused');

test('start refusals come in the plan order, each one before any unit start', async (t) => {
  const s = await bau(t);
  // 1. nothing selected
  let r = await s.post('/sendung/start', {});
  assert.deepEqual([r.code, r.j.grund], [409, 'sendung_kein_ziel']);
  r = await s.post('/sendung/start', { ziele: [] });
  assert.deepEqual([r.code, r.j.grund], [409, 'sendung_kein_ziel']);
  // 2. unknown name (also a name that cannot be a target name)
  r = await s.post('/sendung/start', { ziele: ['gibtsnicht'] });
  assert.deepEqual([r.code, r.j.grund], [404, 'sendung_ziel_unbekannt']);
  r = await s.post('/sendung/start', { ziele: ['../x'] });
  assert.deepEqual([r.code, r.j.grund], [404, 'sendung_ziel_unbekannt']);
  // a body of the wrong shape
  r = await s.post('/sendung/start', { ziele: 'lokal' });
  assert.deepEqual([r.code, r.j.grund], [400, 'argument_ungueltig']);
  r = await s.post('/sendung/start', { ziele: [1] });
  assert.deepEqual([r.code, r.j.grund], [400, 'argument_ungueltig']);
  r = await s.post('/sendung/start', { aufnahme: 'ja' });
  assert.deepEqual([r.code, r.j.grund], [400, 'argument_ungueltig']);
  r = await s.postRoh('/sendung/start', '{kaputt');
  assert.deepEqual([r.code, r.j.grund], [400, 'json']);
  // 3. no source password; the selected flag picks the target when no list is given
  assert.equal((await s.post('/sendung/ziel', { ziel: { ...ICE, ausgewaehlt: true }, neu: true })).code, 200);
  s.setzeKern(false);                                  // two reasons at once: the password comes first
  r = await s.post('/sendung/start', {});
  assert.deepEqual([r.code, r.j.grund, r.j.detail], [409, 'ziel_passwort_fehlt', 'lokal']);
  await s.post('/sendung/geheimnis', { ziel: 'lokal', art: 'quelle', wert: PW });
  // 4. more than two distinct profiles
  for (const [n, kbit] of [['p1', 96], ['p2', 128], ['p3', 160]]) await lege(s, { ...ICE, name: n, mount: `/${n}.mp3`, profil: { kbit } });
  r = await s.post('/sendung/start', { ziele: ['p1', 'p2', 'p3'] });
  assert.deepEqual([r.code, r.j.grund], [409, 'sendung_zu_viele_profile']);
  // 5. no encoder program
  const vorher = process.env.CYPHERDJ_FFMPEG;
  process.env.CYPHERDJ_FFMPEG = path.join(s.d, 'kein-ffmpeg');
  t.after(() => { if (vorher === undefined) delete process.env.CYPHERDJ_FFMPEG; else process.env.CYPHERDJ_FFMPEG = vorher; });
  r = await s.post('/sendung/start', { ziele: ['lokal'] });
  assert.deepEqual([r.code, r.j.grund], [503, 'sendung_encoder_fehlt']);
  if (vorher === undefined) delete process.env.CYPHERDJ_FFMPEG; else process.env.CYPHERDJ_FFMPEG = vorher;
  // 6. the agent gate comes before the studio check; 7. the studio
  await lege(s, oeffentlich('radio'));
  r = await s.post('/sendung/start', { ziele: ['radio'] }, HAND);
  assert.deepEqual([r.code, r.j.grund], [403, 'sendung_agent_gesperrt']);
  r = await s.post('/sendung/start', { ziele: ['lokal'] });
  assert.deepEqual([r.code, r.j.grund], [503, 'sendung_studio_fehlt']);
  // 8. a broadcast already runs (the studio is back)
  ohneStart(s);
  s.setzeKern(true);
  r = await s.post('/sendung/start', { ziele: ['lokal'] });
  assert.equal(r.code, 200, r.text);
  r = await s.post('/sendung/start', { ziele: ['lokal'] });
  assert.deepEqual([r.code, r.j.grund], [409, 'sendung_laeuft_schon']);
  assert.equal(s.l.starts(EINHEIT), 1, 'the second start did not start another unit');
  ohneGeheimnis(s, r);
});

test('start: start.json, a unit with the instance, no secret in the call, the target is live and cannot be changed', async (t) => {
  const s = await bau(t);
  await lege(s, ICE);
  const r = await s.post('/sendung/start', { ziele: ['lokal'] });
  assert.equal(r.code, 200, r.text);
  assert.equal(r.j.ok, true);
  assert.deepEqual(r.j.ziele, ['lokal']);
  assert.match(r.j.seit, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.shm, 'start.json'), 'utf8')).ziele, ['lokal']);
  assert.equal(s.l.gestartet.length, 1);
  const g = s.l.gestartet[0];
  assert.equal(g.unit, EINHEIT);
  assert.equal(g.umgebung.CYPHERDJ_INSTANZ, 'c');
  assert.equal(g.logDatei, path.join(s.shm, 'sender.log'));
  assert.equal(await s.l.aktiv(EINHEIT), true);
  const st = await s.get('/sendung/stand');
  assert.equal(st.code, 200);
  assert.equal(st.j.laeuft, true);
  assert.equal(st.j.ziele.lokal.zustand, 'live');
  // review focus 4 with a real start: edit and delete of the live target are refused
  const e = await s.post('/sendung/ziel', { ziel: { ...ICE, port: 8001 }, neu: false });
  assert.deepEqual([e.code, e.j.grund], [409, 'ziel_loeschen_laeuft']);
  const d = await s.post('/sendung/ziel/loeschen', { name: 'lokal' });
  assert.deepEqual([d.code, d.j.grund], [409, 'ziel_loeschen_laeuft']);
  ohneGeheimnis(s, r, st, e, d);
});

test('an empty list starts the selected targets only', async (t) => {
  const s = await bau(t);
  await lege(s, { ...ICE, name: 'an', mount: '/an.mp3', ausgewaehlt: true });
  await lege(s, { ...ICE, name: 'aus', mount: '/aus.mp3' });
  const r = await s.post('/sendung/start', {});
  assert.equal(r.code, 200, r.text);
  assert.deepEqual(r.j.ziele, ['an']);
});

test('agent: start to a loopback target is allowed, to a public one only with the flag; stop is never gated', async (t) => {
  const s = await bau(t);
  await lege(s, ICE);
  await lege(s, oeffentlich('radio'));
  await lege(s, oeffentlich('frei', { agent_darf_starten: true }));
  let r = await s.post('/sendung/start', { ziele: ['lokal', 'radio'] }, HAND);
  assert.deepEqual([r.code, r.j.grund, r.j.detail], [403, 'sendung_agent_gesperrt', 'radio'], 'one gated target refuses the whole start');
  ohneStart(s);
  r = await s.post('/sendung/start', { ziele: ['radio'] }, HAND);
  assert.equal(r.j.grund, 'sendung_agent_gesperrt');
  ohneStart(s);
  r = await s.post('/sendung/start', { ziele: ['lokal'] }, HAND);
  assert.equal(r.code, 200, r.text);
  r = await s.post('/sendung/stopp', {}, HAND);
  assert.equal(r.code, 200, r.text);
  assert.equal(await s.l.aktiv(EINHEIT), false);
  // the flagged public target: a human click is never gated, the agent needs the flag
  r = await s.post('/sendung/start', { ziele: ['frei'] }, HAND);
  assert.equal(r.code, 200, r.text);
  await s.post('/sendung/stopp', {});
  r = await s.post('/sendung/start', { ziele: ['radio'] });
  assert.equal(r.code, 200, 'the page is never gated');
});

test('stop: control file, the unit ends, the state says not running; a second stop is sendung_laeuft_nicht', async (t) => {
  const s = await bau(t);
  assert.deepEqual((await s.post('/sendung/stopp', {})).j.grund, 'sendung_laeuft_nicht');
  await lege(s, ICE);
  await s.post('/sendung/start', { ziele: ['lokal'] });
  const r = await s.post('/sendung/stopp', {});
  assert.equal(r.code, 200, r.text);
  assert.equal(r.j.ok, true);
  assert.equal(await s.l.aktiv(EINHEIT), false);
  const st = await s.get('/sendung/stand');
  assert.equal(st.j.laeuft, false);
  assert.equal(st.j.beendet, undefined, 'a clean stop is no failure');
  assert.ok(!fs.existsSync(path.join(s.shm, 'start.json')), 'the start file is gone');
  const z = await s.post('/sendung/stopp', {});
  assert.deepEqual([z.code, z.j.grund], [409, 'sendung_laeuft_nicht']);
  assert.equal((await s.post('/sendung/ziel/loeschen', { name: 'lokal' })).code, 200, 'the target is free again');
});

test('stop one target: the others go on, an unknown or a not running target is refused', async (t) => {
  const s = await bau(t);
  await lege(s, { ...ICE, name: 'a', mount: '/a.mp3' });
  await lege(s, { ...ICE, name: 'b', mount: '/b.mp3' });
  await lege(s, { ...ICE, name: 'c', mount: '/c.mp3' });
  await s.post('/sendung/start', { ziele: ['a', 'b'] });
  assert.deepEqual((await s.post('/sendung/stopp', { ziel: 'nix' })).j.grund, 'sendung_ziel_unbekannt');
  assert.deepEqual((await s.post('/sendung/stopp', { ziel: 'c' })).j.grund, 'sendung_laeuft_nicht', 'known, but not part of the run');
  assert.equal((await s.post('/sendung/stopp', { ziel: 5 })).j.grund, 'argument_ungueltig');
  let r = await s.post('/sendung/stopp', { ziel: 'a' });
  assert.equal(r.code, 200, r.text);
  let st = (await s.get('/sendung/stand')).j;
  assert.equal(st.laeuft, true);
  assert.deepEqual([st.ziele.a.zustand, st.ziele.b.zustand], ['idle', 'live']);
  assert.equal((await s.post('/sendung/ziel/loeschen', { name: 'a' })).code, 200, 'a stopped target can be deleted while the other runs');
  r = await s.post('/sendung/stopp', { ziel: 'b' });
  assert.equal(r.code, 200, r.text);
  assert.equal(await s.l.aktiv(EINHEIT), false, 'the last target ended the sender');
});

test('the page server restarts while a broadcast runs: state and stop find the unit (review focus 2)', async (t) => {
  const s = await bau(t);
  await lege(s, ICE);
  assert.equal((await s.post('/sendung/start', { ziele: ['lokal'] })).code, 200);
  const neu = await bau(t, { ordner: s.d });            // a fresh area over the same folders; the unit runner knows the unit
  neu.l.kinder.set(EINHEIT, s.l.kinder.get(EINHEIT));
  const st = await neu.get('/sendung/stand');
  assert.equal(st.j.laeuft, true);
  assert.equal(st.j.ziele.lokal.zustand, 'live');
  assert.equal((await neu.post('/sendung/ziel/loeschen', { name: 'lokal' })).j.grund, 'ziel_loeschen_laeuft');
  const r = await neu.post('/sendung/stopp', {});
  assert.equal(r.code, 200, r.text);
  assert.equal(await neu.l.aktiv(EINHEIT), false);
});

test('a unit that was killed leaves laeuft false with a reason, and a new start works (review focus 3)', async (t) => {
  const s = await bau(t);
  await lege(s, ICE);
  await s.post('/sendung/start', { ziele: ['lokal'] });
  await bis(async () => (await s.get('/sendung/stand')).j.laeuft, 'the sender state');
  await s.l.toete(EINHEIT);
  const st = await s.get('/sendung/stand');
  assert.equal(st.code, 200);
  assert.equal(st.j.laeuft, false);
  assert.equal(st.j.beendet.grund, 'sendung_encoder_abgebrochen');
  assert.match(st.j.beendet.detail, /ended unexpectedly/);
  assert.match(st.j.beendet.um, /^\d{4}-\d\d-\d\dT/);
  assert.equal((await s.post('/sendung/ziel/loeschen', { name: 'lokal' })).j.grund, undefined, 'a dead unit blocks nothing');
  await lege(s, ICE);
  const neu = await s.post('/sendung/start', { ziele: ['lokal'] });
  assert.equal(neu.code, 200, neu.text);
  assert.equal((await s.get('/sendung/stand')).j.laeuft, true);
  assert.equal(s.l.starts(EINHEIT), 2);
});

test('a unit that ends within the start window: the sender\'s reason is the answer, nothing is left running', async (t) => {
  const s = await bau(t);
  await lege(s, ICE);
  s.modus.wert = 'scheitern';
  const r = await s.post('/sendung/start', { ziele: ['lokal'] });
  assert.deepEqual([r.code, r.j.grund, r.j.detail], [502, 'quelle_anmeldung_abgelehnt', 'lokal']);
  assert.equal(await s.l.aktiv(EINHEIT), false);
  assert.ok(!fs.existsSync(path.join(s.shm, 'start.json')), 'no start file is left');
  const st = await s.get('/sendung/stand');
  assert.equal(st.j.laeuft, false);
  assert.equal(st.j.beendet.grund, 'quelle_anmeldung_abgelehnt', 'the page can still show why');
  s.modus.wert = 'live';
  assert.equal((await s.post('/sendung/start', { ziele: ['lokal'] })).code, 200, 'a new start needs no cleanup');
});

test('a unit that dies at once without a state file is sendung_encoder_abgebrochen with the log line', async (t) => {
  const absturz = ['-e', 'console.error("boom from the sender"); process.exit(7)'];
  const s = await bau(t, { bereich: { sender: () => ({ programm: process.execPath, args: absturz }) } });
  await lege(s, ICE);
  const r = await s.post('/sendung/start', { ziele: ['lokal'] });
  assert.deepEqual([r.code, r.j.grund], [500, 'sendung_encoder_abgebrochen']);
  assert.match(r.j.detail, /boom from the sender/);
  assert.ok(!fs.existsSync(path.join(s.shm, 'start.json')));
});

test('state without any broadcast, and while the sender has not written a state yet', async (t) => {
  const s = await bau(t);
  let st = await s.get('/sendung/stand');
  assert.deepEqual([st.code, st.j], [200, { laeuft: false }]);
  fs.writeFileSync(path.join(s.shm, 'stand.json'), '{kaputt');
  st = await s.get('/sendung/stand');
  assert.deepEqual(st.j, { laeuft: false }, 'a damaged state file is no broadcast');
  const stumm = await bau(t, { ordner: s.d, bereich: { sender: () => ({ programm: process.execPath, args: ['-e', 'setTimeout(() => {}, 20000)'] }) } });
  await lege(stumm, ICE);
  assert.equal((await stumm.post('/sendung/start', { ziele: ['lokal'] })).code, 200);
  st = await stumm.get('/sendung/stand');
  assert.equal(st.j.laeuft, true);
  assert.deepEqual(st.j.ziele, {});
});

test('test target: a second of silence reaches the server, then the connection is closed', async (t) => {
  const s = await bau(t);
  const server = await fakeIcecast(t);
  await lege(s, { ...ICE, port: server.port });
  const r = await s.post('/sendung/ziel/test', { name: 'lokal' });
  assert.equal(r.code, 200, r.text);
  assert.deepEqual(r.j, { ok: true });
  assert.equal(server.verbindungen.length, 1);
  const v = server.verbindungen[0];
  assert.match(v.kopf, /^PUT \/live\.mp3 HTTP\/1\.1/);
  await bis(() => v.zu, 'the connection closes');
  assert.ok(v.body.length > 2000, `audio arrived (${v.body.length} bytes)`);
  assert.equal(s.l.gestartet.length, 0, 'the test needs no unit');
  ohneGeheimnis(s, r);
});

test('test target: the server\'s refusal comes back as its reason; no password, no encoder program, an unknown name', async (t) => {
  const s = await bau(t);
  const nein = await fakeIcecast(t, { antwort: 'HTTP/1.0 401 Unauthorized\r\n\r\n' });
  await lege(s, { ...ICE, port: nein.port });
  let r = await s.post('/sendung/ziel/test', { name: 'lokal' });
  assert.deepEqual([r.code, r.j.grund], [502, 'quelle_anmeldung_abgelehnt']);
  ohneGeheimnis(s, r);
  await s.post('/sendung/geheimnis/loeschen', { ziel: 'lokal', art: 'quelle' });
  r = await s.post('/sendung/ziel/test', { name: 'lokal' });
  assert.deepEqual([r.code, r.j.grund], [409, 'ziel_passwort_fehlt']);
  r = await s.post('/sendung/ziel/test', { name: 'weg' });
  assert.deepEqual([r.code, r.j.grund], [404, 'sendung_ziel_unbekannt']);
  r = await s.post('/sendung/ziel/test', {});
  assert.deepEqual([r.code, r.j.grund], [400, 'argument_ungueltig']);
  const zu = await bau(t);
  const frei = net.createServer();
  await new Promise((ok) => frei.listen(0, '127.0.0.1', ok));
  const toterPort = frei.address().port;
  await new Promise((ok) => frei.close(ok));            // a port nothing listens on
  await lege(zu, { ...ICE, port: toterPort });
  r = await zu.post('/sendung/ziel/test', { name: 'lokal' });
  assert.deepEqual([r.code, r.j.grund], [502, 'quelle_nicht_erreichbar']);
  const vorher = process.env.CYPHERDJ_FFMPEG;
  process.env.CYPHERDJ_FFMPEG = path.join(zu.d, 'kein-ffmpeg');
  t.after(() => { if (vorher === undefined) delete process.env.CYPHERDJ_FFMPEG; else process.env.CYPHERDJ_FFMPEG = vorher; });
  r = await zu.post('/sendung/ziel/test', { name: 'lokal' });
  assert.deepEqual([r.code, r.j.grund], [503, 'sendung_encoder_fehlt']);
});

test('test target, Shoutcast v1: the silence goes to the source port (listener + 1), then the connection is closed', async (t) => {
  const s = await bau(t);
  const server = await fakeShoutcast(t, { passwort: PW });
  await lege(s, { ...SHOUT, host: '127.0.0.1', port: server.port });
  const r = await s.post('/sendung/ziel/test', { name: 'sc' });
  assert.equal(r.code, 200, r.text);
  assert.deepEqual(r.j, { ok: true });
  assert.equal(server.quellen.length, 1);
  const v = server.quellen[0];
  assert.equal(v.passwort, PW);
  await bis(() => v.zu, 'the connection closes');
  assert.ok(v.body.length > 2000, `audio arrived (${v.body.length} bytes)`);
  assert.equal(s.l.gestartet.length, 0, 'the test needs no unit');
  ohneGeheimnis(s, r);
});

test('test target, Shoutcast v1: a refused login, a password with a colon and Opus come back as their reasons', async (t) => {
  const s = await bau(t);
  const nein = await fakeShoutcast(t, { modus: 'passwort_text' });
  await lege(s, { ...SHOUT, host: '127.0.0.1', port: nein.port });
  let r = await s.post('/sendung/ziel/test', { name: 'sc' });
  assert.deepEqual([r.code, r.j.grund], [502, 'quelle_anmeldung_abgelehnt']);
  ohneGeheimnis(s, r);
  // a hand-edited password file with a colon: the client refuses before any connection
  const doppel = await bau(t);
  const server = await fakeShoutcast(t);
  await lege(doppel, { ...SHOUT, host: '127.0.0.1', port: server.port });
  const g = new Geheimnisse(doppel.konfig);
  g.setze({ ziel: 'sc', art: 'quelle' }, 'ab:cd');
  r = await doppel.post('/sendung/ziel/test', { name: 'sc' });
  assert.deepEqual([r.code, r.j.grund], [400, 'ziel_passwort_doppelpunkt']);
  assert.equal(server.quellen.length, 0, 'no connection');
  // Opus on Shoutcast: the route refuses to save it, and a hand-edited file never reaches a connection
  const opus = await bau(t);
  const o = await fakeShoutcast(t);
  const nein2 = await opus.post('/sendung/ziel', { ziel: { ...SHOUT, host: '127.0.0.1', port: o.port, profil: { format: 'opus', bitrate: 96 } }, neu: true });
  assert.equal(nein2.j.grund, 'ziel_format_nicht_moeglich');
  fs.mkdirSync(opus.konfig, { recursive: true });
  const handZiel = { ...SHOUT, host: '127.0.0.1', port: o.port, profil: { format: 'opus', bitrate: 96 } };
  fs.writeFileSync(path.join(opus.konfig, 'ziele.json'), JSON.stringify({ ziele: [handZiel] }));
  await opus.post('/sendung/geheimnis', { ziel: 'sc', art: 'quelle', wert: PW });
  r = await opus.post('/sendung/ziel/test', { name: 'sc' });
  assert.notEqual(r.code, 200);
  assert.equal(o.quellen.length, 0, 'no connection');
});

test('test target is gated like start for an agent; a target that is live is not tested', async (t) => {
  const s = await bau(t);
  const server = await fakeIcecast(t);
  await lege(s, oeffentlich('radio', { port: server.port }));
  await lege(s, { ...ICE, port: server.port });
  let r = await s.post('/sendung/ziel/test', { name: 'radio' }, HAND);
  assert.deepEqual([r.code, r.j.grund], [403, 'sendung_agent_gesperrt']);
  assert.equal(server.verbindungen.length, 0, 'the gate comes before any connection');
  r = await s.post('/sendung/ziel/test', { name: 'lokal' }, HAND);
  assert.equal(r.code, 200, r.text);
  await s.post('/sendung/start', { ziele: ['lokal'] });
  r = await s.post('/sendung/ziel/test', { name: 'lokal' });
  assert.deepEqual([r.code, r.j.grund], [409, 'sendung_laeuft_schon']);
});

test('test server: unit, target "test" with both secrets from the 0600 files, listen link; page only; stop; start is idempotent', async (t) => {
  const s = await bau(t);
  const einheit = testEinheitName('c');
  assert.equal(einheit, 'cypherdj-sendung-test-c');
  assert.equal(testEinheitName(''), 'cypherdj-sendung-test');
  let r = await s.post('/sendung/testserver', { aktion: 'start' }, HAND);
  assert.deepEqual([r.code, r.j.grund], [403, 'nur_andreas'], 'it writes a target and secrets: page only');
  r = await s.post('/sendung/testserver', { aktion: 'mitte' });
  assert.deepEqual([r.code, r.j.grund], [400, 'argument_ungueltig']);
  assert.equal(s.l.gestartet.length, 0);
  r = await s.post('/sendung/testserver', { aktion: 'start' });
  assert.equal(r.code, 200, r.text);
  assert.ok(Number.isInteger(r.j.port) && r.j.port > 0);
  assert.equal(r.j.hoeren, `http://127.0.0.1:${r.j.port}/test.mp3`);
  assert.equal(s.l.gestartet[0].unit, einheit);
  const z = new ZielAblage(s.konfig).hole('test');
  assert.deepEqual([z.typ, z.host, z.port, z.mount, z.tls, z.ausgewaehlt], ['icecast', '127.0.0.1', r.j.port, '/test.mp3', false, true]);
  assert.equal(z.profil.format, 'mp3');
  const g = new Geheimnisse(s.konfig);
  assert.equal(g.hole({ ziel: 'test', art: 'quelle' }), QUELLE_PW);
  assert.equal(g.hole({ ziel: 'test', art: 'admin' }), ADMIN_PW);
  const liste = await s.get('/sendung/ziele');
  assert.deepEqual(liste.j.ziele[0].geheim.quelle.gesetzt, true);
  ohneGeheimnis(s, r, liste);
  const nochmal = await s.post('/sendung/testserver', { aktion: 'start' });
  assert.deepEqual([nochmal.code, nochmal.j.port], [200, r.j.port], 'a running test server is reported, not started twice');
  assert.equal(s.l.starts(einheit), 1);
  const aus = await s.post('/sendung/testserver', { aktion: 'stopp' });
  assert.equal(aus.code, 200, aus.text);
  assert.equal(await s.l.aktiv(einheit), false);
  assert.equal((await s.post('/sendung/testserver', { aktion: 'stopp' })).code, 200, 'stopping a stopped test server is no error');
  const neu = await s.post('/sendung/testserver', { aktion: 'start' });
  assert.equal(neu.code, 200, neu.text);
  assert.equal(s.l.starts(einheit), 2);
});

test('test server that cannot start: the log line is the detail, the unit is gone', async (t) => {
  const aus = ['-e', 'console.error("no icecast here"); process.exit(1)'];
  const s = await bau(t, { bereich: { testserver: () => ({ programm: process.execPath, args: aus }) } });
  const r = await s.post('/sendung/testserver', { aktion: 'start' });
  assert.deepEqual([r.code, r.j.grund], [502, 'quelle_server_fehler']);
  assert.match(r.j.detail, /no icecast here/);
  assert.equal(await s.l.aktiv('cypherdj-sendung-test-c'), false);
  assert.equal(new ZielAblage(s.konfig).hole('test'), null, 'no target was made');
});

test('the test server updates an existing target "test" but keeps its profile; a live "test" target is not touched', async (t) => {
  const s = await bau(t);
  await lege(s, { ...ICE, name: 'test', port: 1234, mount: '/alt.mp3', profil: { kbit: 128 }, ausgewaehlt: false });
  const r = await s.post('/sendung/testserver', { aktion: 'start' });
  assert.equal(r.code, 200, r.text);
  const z = new ZielAblage(s.konfig).hole('test');
  assert.deepEqual([z.port, z.mount, z.profil.kbit, z.ausgewaehlt], [r.j.port, '/test.mp3', 128, false]);
  assert.equal((await s.post('/sendung/start', { ziele: ['test'] })).code, 200);    // the target "test" is live ...
  const nochmal = await s.post('/sendung/testserver', { aktion: 'start' });
  assert.equal(nochmal.code, 200, 'a running test server is only reported while its target is live');
  await s.post('/sendung/testserver', { aktion: 'stopp' });
  const live = await s.post('/sendung/testserver', { aktion: 'start' });                // ... and the server is gone: a new one would need a new port
  assert.deepEqual([live.code, live.j.grund], [409, 'ziel_loeschen_laeuft']);
  assert.equal(s.l.starts('cypherdj-sendung-test-c'), 1, 'refused before the server was started');
});

test('the unit call: memory cap, low priority, both outputs to the log, no secret', () => {
  const a = systemdArgumente('cypherdj-sendung-c', '/usr/bin/node', ['sender_main.ts', '--instanz', 'c'], { CYPHERDJ_INSTANZ: 'c' }, '/tmp/x/sender.log');
  assert.deepEqual(a.slice(0, 4), ['--user', '--quiet', '--unit=cypherdj-sendung-c', '--setenv=CYPHERDJ_INSTANZ=c']);
  assert.equal(SENDUNG_SPEICHER, '768M');
  assert.ok(a.includes('MemoryMax=768M') && a.includes('Nice=5'));
  assert.ok(a.includes('StandardOutput=append:/tmp/x/sender.log') && a.includes('StandardError=append:/tmp/x/sender.log'));
  assert.deepEqual(a.slice(-4), ['/usr/bin/node', 'sender_main.ts', '--instanz', 'c']);
});

// ---- history (task 16) ----------------------------------------------------------------------------------------------------------------------------

const verlauf = async (s) => {
  const r = await s.get('/sendung/verlauf');
  assert.equal(r.code, 200, r.text);
  assert.ok(Array.isArray(r.j.eintraege));
  return r.j.eintraege;
};

test('history: empty at first, readable by an agent, an entry opens with the start and closes with the stop', async (t) => {
  const s = await bau(t);
  assert.deepEqual(await verlauf(s), []);
  assert.equal((await s.get('/sendung/verlauf', HAND)).code, 200, 'reading the history is open to an agent');
  await lege(s, ICE);
  s.modus.abbrueche = 2;
  const vorher = Date.now();
  assert.equal((await s.post('/sendung/start', { ziele: ['lokal'] })).code, 200);
  let l = await verlauf(s);
  assert.equal(l.length, 1);
  assert.deepEqual([l[0].offen, l[0].ende, l[0].grund, l[0].ziele, l[0].aufnahme], [true, null, null, ['lokal'], null]);
  assert.ok(Date.parse(l[0].seit) >= vorher - 1000 && Date.parse(l[0].seit) <= Date.now());
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.shm, 'start.json'), 'utf8')).verlauf_id, l[0].id, 'the id goes into the start file');
  assert.equal((await s.post('/sendung/stopp', {})).code, 200);
  l = await verlauf(s);
  assert.equal(l.length, 1);
  assert.deepEqual([l[0].offen, l[0].grund, l[0].abbrueche, l[0].geschaetzt], [false, null, { lokal: 2 }, undefined]);
  assert.ok(Date.parse(l[0].ende) >= Date.parse(l[0].seit));
  const roh = await s.get('/sendung/verlauf');
  ohneGeheimnis(s, roh);
});

test('history: every start is a new entry, newest first, and the file lives in the config folder', async (t) => {
  const s = await bau(t);
  await lege(s, ICE);
  await s.post('/sendung/start', { ziele: ['lokal'] });
  await s.post('/sendung/stopp', {});
  await s.post('/sendung/start', { ziele: ['lokal'] });
  await s.post('/sendung/stopp', {});
  const l = await verlauf(s);
  assert.equal(l.length, 2);
  assert.ok(Date.parse(l[0].seit) >= Date.parse(l[1].seit));
  assert.notEqual(l[0].id, l[1].id);
  assert.ok(fs.existsSync(path.join(s.konfig, 'verlauf.json')));
  assert.ok(!fs.existsSync(path.join(s.shm, 'verlauf.json')), 'the history is not run state: it stays after a reboot');
});

test('history: stopping one of two targets leaves the entry open, the end of the run closes it with both targets', async (t) => {
  const s = await bau(t);
  await lege(s, { ...ICE, name: 'a', mount: '/a.mp3' });
  await lege(s, { ...ICE, name: 'b', mount: '/b.mp3' });
  await s.post('/sendung/start', { ziele: ['a', 'b'] });
  await s.post('/sendung/stopp', { ziel: 'a' });
  let l = await verlauf(s);
  assert.deepEqual([l.length, l[0].offen, l[0].ziele], [1, true, ['a', 'b']]);
  await s.post('/sendung/stopp', {});
  l = await verlauf(s);
  assert.deepEqual([l.length, l[0].offen], [1, false]);
});

test('history: a sender that was killed leaves an open entry that the next state call closes with the estimated end (review focus 3)', async (t) => {
  const s = await bau(t);
  await lege(s, ICE);
  s.modus.abbrueche = 1;
  await s.post('/sendung/start', { ziele: ['lokal'] });
  await bis(async () => { const st = await s.get('/sendung/stand'); return st.j.ziele?.lokal?.abbrueche === 1; }, 'the sender wrote its state');
  assert.equal((await verlauf(s))[0].offen, true);
  await s.l.toete(EINHEIT);
  const letzterStand = JSON.parse(fs.readFileSync(path.join(s.shm, 'stand.json'), 'utf8')).aktualisiert_ms;
  const st = await s.get('/sendung/stand');
  assert.equal(st.j.beendet.grund, 'sendung_encoder_abgebrochen');
  const l = await verlauf(s);
  assert.equal(l.length, 1);
  assert.deepEqual([l[0].offen, l[0].grund, l[0].geschaetzt, l[0].abbrueche], [false, 'sendung_encoder_abgebrochen', true, { lokal: 1 }]);
  assert.equal(l[0].ende, new Date(letzterStand).toISOString(), 'the end is the last state write');
  await s.get('/sendung/stand');
  assert.deepEqual(await verlauf(s), l, 'asking again changes nothing');
});

test('history: the history route closes an orphan too, without a state call before it', async (t) => {
  const s = await bau(t);
  await lege(s, ICE);
  await s.post('/sendung/start', { ziele: ['lokal'] });
  await s.l.toete(EINHEIT);
  const l = await verlauf(s);
  assert.deepEqual([l[0].offen, l[0].grund, l[0].geschaetzt], [false, 'sendung_encoder_abgebrochen', true]);
});

test('history: the page server was down when the sender died: the next start closes the orphan with the last state write and opens a new entry', async (t) => {
  const s = await bau(t);
  await lege(s, ICE);
  s.modus.abbrueche = 3;
  await s.post('/sendung/start', { ziele: ['lokal'] });
  const erste = (await verlauf(s))[0];
  const dreiAbbrueche = () => {
    try { return JSON.parse(fs.readFileSync(path.join(s.shm, 'stand.json'), 'utf8')).ziele.lokal.abbrueche === 3; } catch { return false; }
  };
  await bis(dreiAbbrueche, 'state');
  await s.l.toete(EINHEIT);
  const letzterStand = JSON.parse(fs.readFileSync(path.join(s.shm, 'stand.json'), 'utf8')).aktualisiert_ms;
  const neu = await bau(t, { ordner: s.d });               // a second page server over the same folders: it never saw the end
  neu.modus.abbrueche = 0;
  assert.equal((await neu.post('/sendung/start', { ziele: ['lokal'] })).code, 200);
  const l = await verlauf(neu);
  assert.equal(l.length, 2);
  assert.deepEqual([l[0].offen, l[0].id === erste.id], [true, false], 'the new run is open');
  assert.deepEqual([l[1].id, l[1].offen, l[1].geschaetzt, l[1].grund, l[1].abbrueche], [erste.id, false, true, 'sendung_encoder_abgebrochen', { lokal: 3 }]);
  assert.equal(l[1].ende, new Date(letzterStand).toISOString());
});

test('history: an orphan without any state file ends at its start time', async (t) => {
  const s = await bau(t);
  await lege(s, ICE);
  await s.post('/sendung/start', { ziele: ['lokal'] });
  const erste = (await verlauf(s))[0];
  await s.l.toete(EINHEIT);
  fs.rmSync(path.join(s.shm, 'stand.json'));
  assert.equal((await s.post('/sendung/start', { ziele: ['lokal'] })).code, 200);
  const alt = (await verlauf(s)).find((e) => e.id === erste.id);
  assert.deepEqual([alt.offen, alt.ende, alt.geschaetzt, alt.abbrueche], [false, erste.seit, true, {}]);
});

test('history: a sender that gave up by itself closes the entry with its reason and time, not as an estimate', async (t) => {
  const s = await bau(t);
  await lege(s, ICE);
  s.modus.wert = 'beendet';
  assert.equal((await s.post('/sendung/start', { ziele: ['lokal'] })).code, 200);
  await bis(async () => (await s.get('/sendung/stand')).j.laeuft === false, 'the sender ended');
  await bis(async () => (await verlauf(s))[0].offen === false, 'the unit is gone and the entry closed');   // the state is written a moment before the exit
  const l = await verlauf(s);
  const b = (await s.get('/sendung/stand')).j.beendet;
  assert.deepEqual([l[0].offen, l[0].grund, l[0].geschaetzt, l[0].ende], [false, 'sendung_studio_fehlt', undefined, b.um]);
});

test('history: a start that fails leaves a closed entry with the reason, and no open one', async (t) => {
  const s = await bau(t);
  await lege(s, ICE);
  s.modus.wert = 'scheitern';
  assert.equal((await s.post('/sendung/start', { ziele: ['lokal'] })).j.grund, 'quelle_anmeldung_abgelehnt');
  const l = await verlauf(s);
  assert.deepEqual([l.length, l[0].offen, l[0].grund, l[0].ziele], [1, false, 'quelle_anmeldung_abgelehnt', ['lokal']]);
});

test('history: a refused start (no target, wrong password, gate) writes no entry', async (t) => {
  const s = await bau(t);
  await s.post('/sendung/start', {});
  await lege(s, oeffentlich('radio'));
  await s.post('/sendung/start', { ziele: ['radio'] }, HAND);
  s.setzeKern(false);
  await s.post('/sendung/start', { ziele: ['radio'] });
  assert.deepEqual(await verlauf(s), []);
});

test('history: a damaged history file does not block a start', async (t) => {
  const s = await bau(t);
  await lege(s, ICE);
  fs.writeFileSync(path.join(s.konfig, 'verlauf.json'), 'kein json');
  assert.equal((await s.post('/sendung/start', { ziele: ['lokal'] })).code, 200);
  assert.equal((await verlauf(s)).length, 1);
});

// ---- recording alongside (task 19) ----------------------------------------------------------------------------------------------------------------
// The area starts and stops the existing REC MIX recorder through its routes on the page server's own port; here a fake recorder stands in for it.

/** A stack whose recorder calls go to a fake recorder. */
async function bauMitAufnahme(t, o = {}) {
  const rec = await attrappeMitschnitt(t);
  const s = await bau(t, { ...o, bereich: { port: () => rec.port, ...(o.bereich ?? {}) } });
  s.rec = rec;
  return s;
}
const aufnahmeVon = async (s) => (await verlauf(s))[0].aufnahme;

test('recording: start with aufnahme true starts the recorder on the own port, the file lands in the history, the answer says the ring is held', async (t) => {
  const s = await bauMitAufnahme(t);
  await lege(s, ICE);
  const r = await s.post('/sendung/start', { ziele: ['lokal'], aufnahme: true });
  assert.equal(r.code, 200, r.text);
  assert.deepEqual(r.j.aufnahme, { datei: s.rec.datei, ring_belegt: true });
  assert.equal(r.j.aufnahme_fehler, undefined);
  const aufrufe = s.rec.rufe('POST', '/mitschnitt/start');
  assert.equal(aufrufe.length, 1);
  assert.equal(aufrufe[0].kopf['content-type'], 'application/json');
  assert.equal(aufrufe[0].kopf.origin, undefined, 'no Origin header: the recorder route takes it as the page server itself');
  assert.deepEqual(JSON.parse(aufrufe[0].body), {});
  assert.deepEqual(await aufnahmeVon(s), { datei: s.rec.datei }, 'the entry names the recording file');
  assert.equal(await s.l.aktiv(EINHEIT), true, 'the broadcast runs');
  ohneGeheimnis(s, r);
});

test('recording: without aufnahme the recorder is never called, also not by a stop or a state call', async (t) => {
  const s = await bauMitAufnahme(t);
  await lege(s, ICE);
  for (const body of [{ ziele: ['lokal'] }, { ziele: ['lokal'], aufnahme: false }]) {
    const r = await s.post('/sendung/start', body);
    assert.equal(r.code, 200, r.text);
    assert.equal(r.j.aufnahme, undefined);
    assert.equal(r.j.aufnahme_fehler, undefined);
    await s.get('/sendung/stand');
    assert.equal((await s.post('/sendung/stopp', {})).code, 200);
  }
  assert.deepEqual(s.rec.aufrufe, []);
});

test('recording: a refusal of the recorder does not stop the broadcast and is reported as aufnahme_fehler', async (t) => {
  const s = await bauMitAufnahme(t);
  await lege(s, ICE);
  s.rec.abgelehnt = { code: 503, grund: 'kern_fehlt' };
  const r = await s.post('/sendung/start', { ziele: ['lokal'], aufnahme: true });
  assert.equal(r.code, 200, r.text);
  assert.equal(r.j.aufnahme_fehler, 'kern_fehlt');
  assert.equal(r.j.aufnahme, undefined);
  assert.equal(await s.l.aktiv(EINHEIT), true, 'the broadcast goes on');
  assert.equal((await s.get('/sendung/stand')).j.laeuft, true);
  assert.equal(await aufnahmeVon(s), null);
  // a recording that already runs (a REC MIX recording of its own) is the same: refused, not taken over
  const s2 = await bauMitAufnahme(t);
  await lege(s2, ICE);
  s2.rec.laeuft = true;
  s2.rec.datei = '/tmp/attrappe/eigene.wav';
  const r2 = await s2.post('/sendung/start', { ziele: ['lokal'], aufnahme: true });
  assert.equal(r2.code, 200, r2.text);
  assert.equal(r2.j.aufnahme_fehler, 'mitschnitt_laeuft');
  await s2.post('/sendung/stopp', {});
  assert.equal(s2.rec.laeuft, true, 'a recording the broadcast did not start is left running');
  assert.equal(s2.rec.rufe('POST', '/mitschnitt/stopp').length, 0);
});

test('recording: a recorder that cannot be reached is mitschnitt_fehler, the broadcast runs', async (t) => {
  const s = await bauMitAufnahme(t);
  await lege(s, ICE);
  s.rec.server.closeAllConnections();
  await new Promise((r) => s.rec.server.close(r));
  const r = await s.post('/sendung/start', { ziele: ['lokal'], aufnahme: true });
  assert.equal(r.code, 200, r.text);
  assert.equal(r.j.aufnahme_fehler, 'mitschnitt_fehler');
  assert.equal(await s.l.aktiv(EINHEIT), true);
});

test('recording: a start that fails does not start the recorder', async (t) => {
  const s = await bauMitAufnahme(t);
  await lege(s, ICE);
  s.modus.wert = 'scheitern';
  const r = await s.post('/sendung/start', { ziele: ['lokal'], aufnahme: true });
  assert.equal(r.j.grund, 'quelle_anmeldung_abgelehnt');
  assert.deepEqual(s.rec.aufrufe, []);
  // and a refused start (no target selected) does not either
  assert.equal((await s.post('/sendung/start', { aufnahme: true })).j.grund, 'sendung_kein_ziel');
  assert.deepEqual(s.rec.aufrufe, []);
});

test('recording: stop ends the broadcast first and the recording second', async (t) => {
  const s = await bauMitAufnahme(t);
  await lege(s, ICE);
  await s.post('/sendung/start', { ziele: ['lokal'], aufnahme: true });
  let senderBeiStopp = null;
  s.rec.beiStopp = async () => { senderBeiStopp = await s.l.aktiv(EINHEIT); };
  const r = await s.post('/sendung/stopp', {});
  assert.equal(r.code, 200, r.text);
  assert.equal(senderBeiStopp, false, 'the sender was already gone when the recorder was told to stop');
  assert.equal(s.rec.laeuft, false);
  assert.equal(s.rec.rufe('POST', '/mitschnitt/stopp').length, 1);
  assert.deepEqual(r.j.aufnahme, { datei: '/tmp/attrappe/mix-1.wav' });
  assert.equal(r.j.aufnahme_fehler, undefined);
  const e = (await verlauf(s))[0];
  assert.deepEqual([e.offen, e.aufnahme], [false, { datei: '/tmp/attrappe/mix-1.wav' }]);
});

test('recording: stopping the last target by its name is a full stop: the sender is gone, the recording and the history entry are closed', async (t) => {
  const s = await bauMitAufnahme(t);
  await lege(s, { ...ICE, name: 'a', mount: '/a.mp3' });
  await lege(s, { ...ICE, name: 'b', mount: '/b.mp3' });
  await s.post('/sendung/start', { ziele: ['a', 'b'], aufnahme: true });
  await s.post('/sendung/stopp', { ziel: 'a' });
  const r = await s.post('/sendung/stopp', { ziel: 'b' });
  assert.equal(r.code, 200, r.text);
  assert.equal(await s.l.aktiv(EINHEIT), false, 'the answer comes when the sender has ended');
  assert.deepEqual(r.j.aufnahme, { datei: s.rec.datei }, 'the answer names the recording');
  assert.equal(s.rec.laeuft, false);
  assert.ok(!fs.existsSync(path.join(s.shm, 'start.json')), 'the start file is gone');
  const [e] = await verlauf(s);
  assert.deepEqual([e.offen, e.geschaetzt ?? false], [false, false], 'a clean end, not an estimate');
});

test('stopping the only target that still sends is a full stop, also when another one of the run has failed before', async (t) => {
  const s = await bau(t);
  await lege(s, { ...ICE, name: 'a', mount: '/a.mp3' });
  await lege(s, { ...ICE, name: 'b', mount: '/b.mp3' });
  s.modus.wert = 'teilausfall';
  assert.equal((await s.post('/sendung/start', { ziele: ['a', 'b'] })).code, 200);
  assert.equal((await s.get('/sendung/stand')).j.ziele.a.zustand, 'failed');
  const r = await s.post('/sendung/stopp', { ziel: 'b' });
  assert.equal(r.code, 200, r.text);
  assert.equal(await s.l.aktiv(EINHEIT), false, 'the answer comes when the sender has ended');
  assert.ok(!fs.existsSync(path.join(s.shm, 'start.json')), 'the start file is gone');
});

test('recording: stopping one target leaves the recording alone; a refusal of the recorder at the end does not undo the stop', async (t) => {
  const s = await bauMitAufnahme(t);
  await lege(s, { ...ICE, name: 'a', mount: '/a.mp3' });
  await lege(s, { ...ICE, name: 'b', mount: '/b.mp3' });
  await s.post('/sendung/start', { ziele: ['a', 'b'], aufnahme: true });
  await s.post('/sendung/stopp', { ziel: 'a' });
  assert.equal(s.rec.laeuft, true);
  assert.equal(s.rec.rufe('POST', '/mitschnitt/stopp').length, 0);
  s.rec.stoppAbgelehnt = { code: 500, grund: 'mitschnitt_fehler' };
  const r = await s.post('/sendung/stopp', {});
  assert.equal(r.code, 200, r.text);
  assert.equal(r.j.aufnahme_fehler, 'mitschnitt_fehler');
  assert.equal(await s.l.aktiv(EINHEIT), false, 'the broadcast is stopped');
  assert.equal((await verlauf(s))[0].offen, false);
});

test('recording: a killed sender with a recorder that still runs gets the recorder stopped by the next state call', async (t) => {
  const s = await bauMitAufnahme(t);
  await lege(s, ICE);
  await s.post('/sendung/start', { ziele: ['lokal'], aufnahme: true });
  await s.l.toete(EINHEIT);
  assert.equal(s.rec.laeuft, true, 'nobody stopped it yet');
  const st = await s.get('/sendung/stand');
  assert.equal(st.j.laeuft, false);
  assert.equal(s.rec.laeuft, false, 'the dead sender no longer holds the ring');
  assert.equal(s.rec.rufe('POST', '/mitschnitt/stopp').length, 1);
  const e = (await verlauf(s))[0];
  assert.deepEqual([e.offen, e.geschaetzt, e.aufnahme], [false, true, { datei: '/tmp/attrappe/mix-1.wav' }]);
  await s.get('/sendung/stand');
  assert.equal(s.rec.rufe('POST', '/mitschnitt/stopp').length, 1, 'asking again stops nothing twice');
});

test('recording: the history route and the next start clean up the same way, and a foreign recording is never touched', async (t) => {
  const s = await bauMitAufnahme(t);
  await lege(s, ICE);
  await s.post('/sendung/start', { ziele: ['lokal'], aufnahme: true });
  await s.l.toete(EINHEIT);
  await verlauf(s);                                      // the history route alone
  assert.equal(s.rec.laeuft, false);
  // an orphan whose recorder still runs, found by the next start: stopped before the new run begins
  await s.post('/sendung/start', { ziele: ['lokal'], aufnahme: true });
  await s.l.toete(EINHEIT);
  const r = await s.post('/sendung/start', { ziele: ['lokal'], aufnahme: true });
  assert.equal(r.code, 200, r.text);
  assert.deepEqual(r.j.aufnahme, { datei: '/tmp/attrappe/mix-3.wav', ring_belegt: true }, 'the old recording was stopped, a new one runs');
  assert.deepEqual(s.rec.aufrufe.map((x) => `${x.methode} ${x.pfad}`).filter((x) => x !== 'GET /mitschnitt/stand'),
    ['POST /mitschnitt/start', 'POST /mitschnitt/stopp', 'POST /mitschnitt/start', 'POST /mitschnitt/stopp', 'POST /mitschnitt/start']);
  // an orphan whose entry has a recording, but the recorder now runs another file (somebody started their own): it stays
  await s.l.toete(EINHEIT);
  s.rec.datei = '/tmp/attrappe/fremd.wav';
  const vorher = s.rec.rufe('POST', '/mitschnitt/stopp').length;
  await s.get('/sendung/stand');
  assert.equal(s.rec.laeuft, true);
  assert.equal(s.rec.rufe('POST', '/mitschnitt/stopp').length, vorher, 'no stop call for a file the broadcast did not start');
});

test('recording: an orphan without a recording does not even ask the recorder', async (t) => {
  const s = await bauMitAufnahme(t);
  await lege(s, ICE);
  await s.post('/sendung/start', { ziele: ['lokal'] });
  await s.l.toete(EINHEIT);
  await s.get('/sendung/stand');
  assert.deepEqual(s.rec.aufrufe, []);
});
