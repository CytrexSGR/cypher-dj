import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { holeIcecast, starteIcecast } from '../testserver/icecast.ts';
import { IcecastQuelle } from '../icecast.ts';
import { PROFIL_VORGABE } from '../profile.ts';
import { icecastOderSkip } from './support/icecast_noetig.mjs';
import { schwaerze } from './support/schwaerzen.mjs';

// The loopback Icecast of the tests: where it comes from (holeIcecast), that it runs on a free port with generated credentials, and that
// stopp() ends exactly the process the helper started. Real Icecast tests skip outside the CI image when no binary can be found.
const START = fileURLToPath(new URL('../testserver/start.ts', import.meta.url));
const QUELL = 'quell-pw-7731';
const ADMIN = 'admin-pw-5520';

const tmp = (t, name) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `cdj-${name}-`));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};

async function hole(port, pfad, benutzer, passwort) {
  const kopf = {};
  if (benutzer !== undefined) kopf.authorization = `Basic ${Buffer.from(`${benutzer}:${passwort}`).toString('base64')}`;
  const r = await fetch(`http://127.0.0.1:${port}${pfad}`, { headers: kopf });
  return { status: r.status, text: await r.text() };
}

const lebt = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function portOffen(port) {
  return new Promise((r) => {
    const s = net.connect(port, '127.0.0.1');
    s.on('connect', () => { s.destroy(); r(true); });
    s.on('error', () => r(false));
  });
}

async function starte(t, extra = {}) {
  const dort = await icecastOderSkip(t);
  if (dort === null) return null;
  const ordner = tmp(t, 'ice');
  const s = await starteIcecast({ cache: dort.cache, ordner, quellPasswort: QUELL, adminPasswort: ADMIN, ...extra });
  t.after(() => s.stopp());
  return { s, ordner, dort };
}

test('a started server answers the public status and the admin stats only with the admin password', async (t) => {
  const e = await starte(t);
  if (e === null) return;
  const oeffentlich = await hole(e.s.port, '/status-json.xsl');
  assert.equal(oeffentlich.status, 200);
  // Icecast 2.4.4 answers with malformed JSON while no source is connected (`"icestats":"server_start"...`), so the text is not parsed.
  assert.match(oeffentlich.text, /"icestats"/);
  const stats = await hole(e.s.port, '/admin/stats.xml', 'admin', ADMIN);
  assert.equal(stats.status, 200);
  assert.match(stats.text, /<icestats>/);
  assert.equal((await hole(e.s.port, '/admin/stats.xml')).status, 401);
  assert.equal((await hole(e.s.port, '/admin/stats.xml', 'admin', 'falsch')).status, 401);
  assert.equal((await hole(e.s.port, '/admin/stats.xml', 'source', QUELL)).status, 401, 'the source password is not an admin password');
});

test('the listener is bound to loopback only and a second server gets another port', async (t) => {
  const a = await starte(t);
  if (a === null) return;
  const b = await starte(t);
  assert.notEqual(a.s.port, b.s.port);
  assert.equal((await hole(b.s.port, '/status-json.xsl')).status, 200);
  const nicht = Object.values(os.networkInterfaces()).flat().filter((i) => i && !i.internal && i.family === 'IPv4').map((i) => i.address);
  for (const adr of nicht) assert.equal(await new Promise((r) => {
    const s = net.connect(a.s.port, adr);
    s.on('connect', () => { s.destroy(); r(true); });
    s.on('error', () => r(false));
  }), false, `port must not answer on ${adr}`);
});

test('the source password of the helper is accepted by the server, a wrong one is refused by the source client', async (t) => {
  const e = await starte(t);
  if (e === null) return;
  const ziel = {
    name: 'lokal', typ: 'icecast', host: '127.0.0.1', port: e.s.port, mount: '/test.mp3', quell_benutzer: 'source', admin_benutzer: 'admin',
    tls: false, profil: { ...PROFIL_VORGABE }, ausgewaehlt: true, agent_darf_starten: false,
  };
  const kopf = { name: 'Test', oeffentlich: false };
  const gut = new IcecastQuelle(ziel, { benutzer: 'source', passwort: QUELL }, kopf);
  await gut.verbinde();
  gut.schliesse();
  const schlecht = new IcecastQuelle(ziel, { benutzer: 'source', passwort: 'falsch' }, kopf);
  await assert.rejects(schlecht.verbinde(), (err) => err.grund === 'quelle_anmeldung_abgelehnt');
});

test('stopp ends the process the helper started and nothing else, and frees the port', async (t) => {
  const e = await starte(t);
  if (e === null) return;
  const { pid, port } = e.s;
  assert.ok(Number.isInteger(pid) && pid > 1);
  assert.equal(fs.readFileSync(path.join(e.ordner, 'icecast.pid'), 'utf8').trim(), String(pid));
  assert.ok(lebt(pid));
  await e.s.stopp();
  assert.equal(lebt(pid), false, 'process is gone');
  assert.equal(await portOffen(port), false, 'port is closed');
  assert.equal(fs.existsSync(path.join(e.ordner, 'icecast.pid')), false, 'pid file removed');
  await e.s.stopp();   // a second call is harmless
});

test('the config sets the metadata charset of every mount to UTF-8, and leaves it out when asked for the stock server', async (t) => {
  const e = await starte(t);
  if (e === null) return;
  assert.match(fs.readFileSync(path.join(e.ordner, 'icecast.xml'), 'utf8'), /<mount><mount-name>\/\*<\/mount-name><charset>UTF-8<\/charset><\/mount>/);
  const roh = await starte(t, { titelZeichensatz: null });
  assert.doesNotMatch(fs.readFileSync(path.join(roh.ordner, 'icecast.xml'), 'utf8'), /<charset>/);
});

test('no generated password stands in clear in the config mode, the log or the helper log', async (t) => {
  const e = await starte(t);
  if (e === null) return;
  await hole(e.s.port, '/admin/stats.xml', 'admin', 'falsch');   // a failed login must not write the wrong password either
  const quelle = new IcecastQuelle({
    name: 'lokal', typ: 'icecast', host: '127.0.0.1', port: e.s.port, mount: '/test.mp3', quell_benutzer: 'source', admin_benutzer: 'admin',
    tls: false, profil: { ...PROFIL_VORGABE }, ausgewaehlt: true, agent_darf_starten: false,
  }, { benutzer: 'source', passwort: QUELL }, { name: 'Test', oeffentlich: false });
  await quelle.verbinde();
  quelle.schliesse();
  await e.s.stopp();
  const dateien = fs.readdirSync(e.ordner).filter((n) => /\.log$/.test(n)).map((n) => path.join(e.ordner, n));
  assert.ok(dateien.includes(e.s.log), 'the reported log is among the log files');
  for (const d of dateien) {
    const text = fs.readFileSync(d, 'utf8');
    assert.equal(schwaerze(text, [QUELL, ADMIN, 'falsch']), text, `${path.basename(d)} holds a password`);
  }
  const konfig = path.join(e.ordner, 'icecast.xml');
  assert.equal(fs.statSync(konfig).mode & 0o777, 0o600, 'the config holds the passwords and is 0600');
});

test('the Shoutcast-compatible listener takes the next two ports (listeners, then sources) when asked for', async (t) => {
  const e = await starte(t, { shoutcastMount: '/shout.mp3' });
  if (e === null) return;
  assert.equal(e.s.shoutcastPort, e.s.port + 1);
  assert.equal(e.s.shoutcastQuellPort, e.s.port + 2);
  assert.equal(await portOffen(e.s.shoutcastPort), true);
  assert.equal(await portOffen(e.s.shoutcastQuellPort), true);
});

test('without a Shoutcast mount no Shoutcast port is reported', async (t) => {
  const e = await starte(t);
  if (e === null) return;
  assert.equal(e.s.shoutcastPort, undefined);
  assert.equal(e.s.shoutcastQuellPort, undefined);
});

// holeIcecast without a real Icecast: the order of the sources and the message when nothing works. `ohneSystem` and `ohneApt` keep the
// lookup away from the machine's own packages, so these tests run everywhere (dpkg-deb is part of the image).
function falschesPaket(t) {
  const wurzel = tmp(t, 'deb');
  fs.mkdirSync(path.join(wurzel, 'pk', 'DEBIAN'), { recursive: true });
  fs.mkdirSync(path.join(wurzel, 'pk', 'usr', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(wurzel, 'pk', 'DEBIAN', 'control'),
    'Package: icecast2\nVersion: 2.4.99\nArchitecture: all\nMaintainer: test <t@example.invalid>\nDescription: fake\n');
  fs.writeFileSync(path.join(wurzel, 'pk', 'usr', 'bin', 'icecast2'), '#!/bin/sh\necho "Icecast 2.4.99"\n', { mode: 0o755 });
  const deb = path.join(wurzel, 'icecast2_2.4.99_all.deb');
  execFileSync('dpkg-deb', ['-b', path.join(wurzel, 'pk'), deb], { stdio: 'ignore' });
  return { wurzel, deb };
}

test('holeIcecast unpacks a .deb from CYPHERDJ_ICECAST_DEB into the cache, as a file and as a folder', async (t) => {
  const p = falschesPaket(t);
  for (const quelle of [p.deb, p.wurzel]) {
    const cache = tmp(t, 'cache');
    const r = await holeIcecast(cache, { env: { ...process.env, CYPHERDJ_ICECAST_DEB: quelle }, ohneSystem: true, ohneApt: true });
    assert.ok(!('fehlt' in r), `fehlt: ${r.fehlt}`);
    assert.equal(r.binaer, path.join(cache, 'usr', 'bin', 'icecast2'));
    assert.equal(r.wurzel, cache);
    assert.equal(r.version, '2.4.99');
  }
});

test('holeIcecast reuses an unpacked cache and names every source it tried when none works', async (t) => {
  const leer = tmp(t, 'leer');
  const cache = tmp(t, 'cache');
  const r = await holeIcecast(cache, { env: { ...process.env, CYPHERDJ_ICECAST_DEB: leer }, ohneSystem: true, ohneApt: true });
  assert.ok('fehlt' in r);
  for (const wort of ['system', 'CYPHERDJ_ICECAST_DEB', 'apt-get']) assert.ok(r.fehlt.includes(wort), `names ${wort}: ${r.fehlt}`);
  const p = falschesPaket(t);
  const erst = await holeIcecast(cache, { env: { ...process.env, CYPHERDJ_ICECAST_DEB: p.deb }, ohneSystem: true, ohneApt: true });
  assert.ok(!('fehlt' in erst));
  const zweit = await holeIcecast(cache, { env: { ...process.env, CYPHERDJ_ICECAST_DEB: undefined }, ohneSystem: true, ohneApt: true });
  assert.ok(!('fehlt' in zweit), 'the unpacked cache is found without the variable');
  assert.equal(zweit.version, '2.4.99');
});

test('start.ts prints one JSON line with the port and the password file, keeps the passwords out of its output and stops on SIGTERM', async (t) => {
  const dort = await icecastOderSkip(t);
  if (dort === null) return;
  const ordner = tmp(t, 'cli');
  const kind = spawn(process.execPath, [START, '--ordner', ordner, '--cache', dort.cache], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => kind.kill('SIGKILL'));
  let aus = '';
  let fehler = '';
  kind.stdout.on('data', (d) => { aus += d; });
  kind.stderr.on('data', (d) => { fehler += d; });
  const ende = new Promise((r) => kind.once('exit', (code, signal) => r({ code, signal })));
  const frist = Date.now() + 20000;
  while (!aus.includes('\n')) {
    assert.ok(Date.now() < frist, `no output line in 20 s: ${fehler}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  const zeile = JSON.parse(aus.split('\n')[0]);
  assert.deepEqual(Object.keys(zeile).sort(), ['hoeren', 'port', 'quelle_passwort_datei']);
  assert.equal(zeile.hoeren, `http://127.0.0.1:${zeile.port}/test.mp3`);
  assert.equal(path.dirname(zeile.quelle_passwort_datei), ordner);
  assert.equal(fs.statSync(zeile.quelle_passwort_datei).mode & 0o777, 0o600);
  const pw = fs.readFileSync(zeile.quelle_passwort_datei, 'utf8').trim();
  assert.ok(pw.length >= 16);
  assert.equal((await hole(zeile.port, '/status-json.xsl')).status, 200);
  const ziel = {
    name: 'lokal', typ: 'icecast', host: '127.0.0.1', port: zeile.port, mount: '/test.mp3', quell_benutzer: 'source', admin_benutzer: 'admin',
    tls: false, profil: { ...PROFIL_VORGABE }, ausgewaehlt: true, agent_darf_starten: false,
  };
  const q = new IcecastQuelle(ziel, { benutzer: 'source', passwort: pw }, { name: 'Test', oeffentlich: false });
  await q.verbinde();
  q.schliesse();
  kind.kill('SIGTERM');
  const r = await ende;
  assert.equal(r.code, 0, `exit ${r.code} ${r.signal}: ${fehler}`);
  assert.equal(schwaerze(aus + fehler, [pw]), aus + fehler, 'the password is not printed');
  assert.equal(await portOffen(zeile.port), false);
});

// ---- Option `port` (task 15): the sender tests restart the server on the same port ----

test('the port option starts the server on exactly that port and reports it', async (t) => {
  const frei = net.createServer();
  await new Promise((r) => frei.listen(0, '127.0.0.1', r));
  const port = frei.address().port;
  await new Promise((r) => frei.close(r));
  const e = await starte(t, { port });
  if (e === null) return;
  assert.equal(e.s.port, port);
  assert.equal((await hole(port, '/status-json.xsl')).status, 200);
  assert.match(fs.readFileSync(path.join(e.ordner, 'icecast.xml'), 'utf8'), new RegExp(`<port>${port}</port>`));
});

test('a busy port is an error that names it, at once', async (t) => {
  const besetzt = net.createServer();
  await new Promise((r) => besetzt.listen(0, '127.0.0.1', r));
  t.after(() => besetzt.close());
  const port = besetzt.address().port;
  const dort = await icecastOderSkip(t);
  if (dort === null) return;
  const t0 = Date.now();
  await assert.rejects(starteIcecast({ cache: dort.cache, ordner: tmp(t, 'ice'), quellPasswort: QUELL, adminPasswort: ADMIN, port }),
    (e) => e.message.includes('testserver_port_belegt') && e.message.includes(String(port)));
  assert.ok(Date.now() - t0 < 3000, 'a port that is really in use is not waited for');
});

test('the same port can be used again right after stopp()', async (t) => {
  const a = await starte(t);
  if (a === null) return;
  const port = a.s.port;
  await hole(port, '/status-json.xsl');
  await a.s.stopp();
  const b = await starte(t, { port });
  assert.equal(b.s.port, port);
  assert.equal((await hole(port, '/status-json.xsl')).status, 200);
});

test('with a Shoutcast mount the option names the first of three ports', async (t) => {
  const frei = net.createServer();
  await new Promise((r) => frei.listen(0, '127.0.0.1', r));
  const port = frei.address().port;
  await new Promise((r) => frei.close(r));
  const e = await starte(t, { port, shoutcastMount: '/shout.mp3' });
  if (e === null) return;
  assert.equal(e.s.port, port);
  assert.equal(e.s.shoutcastPort, port + 1);
  assert.equal(e.s.shoutcastQuellPort, port + 2);
});

test('without the option the behaviour is unchanged: a free port is picked', async (t) => {
  const e = await starte(t);
  if (e === null) return;
  assert.ok(e.s.port > 1023);
});
