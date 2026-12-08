// Host-runner test of stage 4 (plan task 20): the obs-websocket client against a REAL OBS that runs isolated, with no stream and no recording.
//
//   CYPHERDJ_TEST_INSTANZ=i systemd-run --user --scope -q -p MemoryMax=4G node --test djk/sendung/host/obs_real.mjs
//
// It never touches the owner's OBS. OBS keeps its configuration in `$XDG_CONFIG_HOME/obs-studio` and offers no isolation switch this test can rely on, so
// the test isolates through the environment: a temp folder `T` is the whole configuration, data and cache home and holds the obs-websocket settings
// (a free loopback port, a generated password, no alerts; global.ini for obs-websocket 5.3, config.json for 5.5 and later). OBS starts under
// `xvfb-run -a` with its own virtual display (the owner's display variables are removed) and `--multi`. PULSE_SERVER points at a socket that does
// not exist, so this OBS opens no audio capture of the machine it runs on.
// The fresh configuration has no stream service and no output profile; the test sends only GetVersion and GetSceneList and never StartStream or StartRecord.
// Checks: (1) /proc/<pid>/environ of the OBS process names XDG_CONFIG_HOME=T (a positive control that the isolation reached the process), (2) OBS wrote
// its own files into T, (3) the owner's `~/.config/obs-studio` file list, sizes and mtimes are identical before and after, (4) the test stops before the
// start when an OBS of the owner runs and `obs --help` does not list `--multi`.
// Teardown: SIGTERM to the exact OBS pid (never a name-based kill), SIGKILL to the exact pids found below xvfb-run after 10 s, then T is removed.
// Preconditions (obs, xvfb-run, a free lock) fail naming the missing one; nothing here skips. When a host cannot run it the line stays "unchecked".
// The lock of the test-instance letter and the wait for an idle CI follow the other host tests (CYPHERDJ_CI_TASKS_URL and CYPHERDJ_CI_TOKEN, or
// CYPHERDJ_CI_WAIT=no when the host runs no CI jobs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { nimmSperre } from '../../ui/lock.ts';
import { ObsClient, ObsFehler } from '../obs/client.ts';

const I = process.env.CYPHERDJ_TEST_INSTANZ ?? 'i';
const SPERRDATEI = `/dev/shm/cypherdj-testinstanz-${I}.sperre`;
const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));
const hat = (programm) => spawnSync('sh', ['-c', `command -v ${programm}`]).status === 0;
const EIGENE_OBS = path.join(os.homedir(), '.config', 'obs-studio');

async function warteBis(fn, ms, was) {
  const ende = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > ende) assert.fail(`timeout after ${ms} ms: ${typeof was === 'function' ? was() : was}`);
    await schlaf(250);
  }
}

async function warteAufLeerlaufDerCi() {
  if (process.env.CYPHERDJ_CI_WAIT === 'no') return;
  const url = process.env.CYPHERDJ_CI_TASKS_URL, token = process.env.CYPHERDJ_CI_TOKEN;
  assert.ok(url && token, 'precondition missing: CYPHERDJ_CI_TASKS_URL and CYPHERDJ_CI_TOKEN (task list of the CI server), or CYPHERDJ_CI_WAIT=no');
  const ende = Date.now() + 40 * 60000;
  for (;;) {
    const r = await fetch(url, { headers: { authorization: `token ${token}` } });
    assert.equal(r.status, 200, `the CI task list answered ${r.status}`);
    const aktiv = ((await r.json()).workflow_runs ?? []).filter((t) => t.status === 'running' || t.status === 'waiting');
    if (aktiv.length === 0) return;
    assert.ok(Date.now() < ende, `a CI job still runs after 40 minutes (${aktiv.length} running or waiting)`);
    await schlaf(120000);
  }
}

/** File list with sizes and mtimes of a folder, no contents; an absent folder lists as empty. */
function liste(ordner) {
  const aus = [];
  const geh = (d) => {
    let eintraege;
    try { eintraege = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of eintraege.sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      const st = fs.lstatSync(p);
      aus.push(`${path.relative(ordner, p)}\t${st.size}\t${st.mtimeMs}`);
      if (e.isDirectory()) geh(p);
    }
  };
  geh(ordner);
  return aus;
}

const freierPort = () => new Promise((ok) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); });
});

/** All processes below `wurzel` (children, grandchildren, ...) by /proc, as { pid, name }. */
function nachkommen(wurzel) {
  const kinder = new Map();
  for (const n of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(n)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${n}/stat`, 'utf8');
      const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      const ppid = Number(rest[1]);
      if (!kinder.has(ppid)) kinder.set(ppid, []);
      kinder.get(ppid).push(Number(n));
    } catch { /* gone meanwhile */ }
  }
  const aus = [];
  const warteschlange = [wurzel];
  while (warteschlange.length > 0) {
    const p = warteschlange.shift();
    for (const k of kinder.get(p) ?? []) {
      let name = '';
      try { name = fs.readFileSync(`/proc/${k}/comm`, 'utf8').trim(); } catch { /* gone */ }
      aus.push({ pid: k, name });
      warteschlange.push(k);
    }
  }
  return aus;
}
const lebt = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// ---- state of the run ------------------------------------------------------------------------------------------------------------------------------

let freigabe = null;
let bereit = false;
let ordnerT = null;
let xvfb = null;          // the spawned xvfb-run process
let obsPid = null;        // the OBS process below it
let passwort = null;
let port = null;
let gefundenePids = [];   // every pid ever seen below xvfb-run: the exact set the teardown may kill
let vorher = null;        // the owner's folder before the start
const mehrfachMerken = { wert: false };   // whether `obs --help` lists --multi

function aufraeumen() {
  const ziel = [...new Set([...(obsPid === null ? [] : [obsPid]), ...gefundenePids])];
  for (const pid of ziel) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  if (xvfb !== null) { try { xvfb.kill('SIGKILL'); } catch { /* gone */ } }
  if (ordnerT !== null) { try { fs.rmSync(ordnerT, { recursive: true, force: true }); } catch { /* best effort */ } }
}
process.on('exit', aufraeumen);

async function stoppeObs() {
  if (obsPid === null) return;
  const gesehen = () => { for (const k of nachkommen(xvfb.pid)) if (!gefundenePids.includes(k.pid)) gefundenePids.push(k.pid); };
  gesehen();
  try { process.kill(obsPid, 'SIGTERM'); } catch { /* gone */ }
  const ende = Date.now() + 10000;
  while (lebt(obsPid) && Date.now() < ende) await schlaf(200);
  if (lebt(obsPid)) { try { process.kill(obsPid, 'SIGKILL'); } catch { /* gone */ } }
  // xvfb-run ends the virtual display itself once OBS is gone
  const ende2 = Date.now() + 10000;
  while (xvfb.exitCode === null && xvfb.signalCode === null && Date.now() < ende2) await schlaf(200);
  for (const pid of gefundenePids) if (lebt(pid)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
}

test('preconditions: programs, lock, no clash with an OBS of the owner, idle CI', async () => {
  assert.match(I, /^[a-m]$/, `CYPHERDJ_TEST_INSTANZ must be a test-instance letter (got "${I}")`);
  for (const p of ['obs', 'xvfb-run', 'Xvfb']) assert.ok(hat(p), `precondition missing: ${p} in PATH`);
  const hilfe = spawnSync('obs', ['--help'], { encoding: 'utf8' });
  const hilfeText = `${hilfe.stdout}${hilfe.stderr}`;
  const mehrfach = hilfeText.includes('--multi');
  const laeuft = spawnSync('pgrep', ['-x', 'obs'], { encoding: 'utf8' }).stdout.trim();
  assert.ok(laeuft === '' || mehrfach, `an OBS of the owner runs (pid ${laeuft}) and "obs --help" does not list --multi: refusing to start a second one`);
  try { freigabe = nimmSperre(SPERRDATEI); } catch (e) { assert.fail(`precondition missing: lock of instance ${I} is held (${SPERRDATEI}): ${e.message}`); }
  process.once('exit', () => { freigabe?.(); freigabe = null; });
  await warteAufLeerlaufDerCi();
  vorher = liste(EIGENE_OBS);
  bereit = true;
  mehrfachMerken.wert = mehrfach;
});
test('an isolated OBS starts under its own configuration folder and virtual display', async (t) => {
  assert.ok(bereit, 'the preconditions test did not pass');
  ordnerT = fs.mkdtempSync(path.join(os.tmpdir(), 'obs-echt-'));
  port = await freierPort();
  passwort = crypto.randomBytes(18).toString('base64url');
  // obs-websocket 5.3 (OBS 30) keeps its settings in the section [OBSWebSocket] of global.ini; from 5.5 on in plugin_config/obs-websocket/config.json.
  // Both are written, so the test works on either; a version that reads neither would show as FirstLoad in the OBS log and fail at the login below.
  const eigene = path.join(ordnerT, 'obs-studio');
  const konfig = path.join(eigene, 'plugin_config', 'obs-websocket');
  fs.mkdirSync(konfig, { recursive: true });
  fs.writeFileSync(path.join(konfig, 'config.json'), JSON.stringify({
    alerts_enabled: false, auth_required: true, first_load: false, server_enabled: true, server_password: passwort, server_port: port,
  }), { mode: 0o600 });
  fs.writeFileSync(path.join(eigene, 'global.ini'), [
    '[OBSWebSocket]', 'FirstLoad=false', 'ServerEnabled=true', `ServerPort=${port}`, 'AlertsEnabled=false', 'AuthRequired=true',
    `ServerPassword=${passwort}`, '',
  ].join('\n'), { mode: 0o600 });
  const env = { ...process.env };
  for (const k of ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY']) delete env[k];
  Object.assign(env, {
    XDG_CONFIG_HOME: ordnerT, XDG_DATA_HOME: path.join(ordnerT, 'data'), XDG_CACHE_HOME: path.join(ordnerT, 'cache'),
    PULSE_SERVER: `unix:${path.join(ordnerT, 'kein-pulse')}`, LIBGL_ALWAYS_SOFTWARE: '1', QT_QPA_PLATFORM: 'xcb',
  });
  const logDatei = fs.openSync(path.join(ordnerT, 'xvfb-run.log'), 'w');
  const args = ['-a', '-s', '-screen 0 1280x720x24', 'obs', ...(mehrfachMerken.wert ? ['--multi'] : []), '--disable-shutdown-check'];
  xvfb = spawn('xvfb-run', args, { env, stdio: ['ignore', logDatei, logDatei] });
  xvfb.on('error', (e) => assert.fail(`xvfb-run did not start: ${e.message}`));
  const gefunden = await warteBis(() => {
    for (const k of nachkommen(xvfb.pid)) if (!gefundenePids.includes(k.pid)) gefundenePids.push(k.pid);
    return nachkommen(xvfb.pid).find((k) => k.name === 'obs') ?? null;
  }, 60000, () => `no obs process below xvfb-run; its output: ${fs.readFileSync(path.join(ordnerT, 'xvfb-run.log'), 'utf8').slice(-600)}`);
  obsPid = gefunden.pid;
  t.diagnostic(`obs pid ${obsPid}, websocket port ${port}`);
  // (1) positive control: the isolation reached the process
  const umgebung = fs.readFileSync(`/proc/${obsPid}/environ`, 'latin1').split('\0');
  assert.ok(umgebung.includes(`XDG_CONFIG_HOME=${ordnerT}`), 'the OBS process does not carry XDG_CONFIG_HOME of the test folder');
  const anzeige = umgebung.find((e) => e.startsWith('DISPLAY='));
  assert.ok(anzeige !== undefined && anzeige !== `DISPLAY=${process.env.DISPLAY}`, `OBS has no display of its own (${anzeige})`);
});

/** A fresh client on the isolated OBS, closed by the test. */
const klient = (t, pw) => {
  const c = new ObsClient({ adresse: `127.0.0.1:${port}`, passwort: () => pw, timeoutMs: 5000 });
  t.after(() => c.schliesse());
  return c;
};

test('the client logs in to the real OBS and reads GetVersion and GetSceneList', async (t) => {
  assert.ok(obsPid !== null, 'the OBS start test did not pass');
  let info = null;
  let letzter = null;
  await warteBis(async () => {
    const c = new ObsClient({ adresse: `127.0.0.1:${port}`, passwort: () => passwort, timeoutMs: 5000 });
    try { info = await c.verbinde(); } catch (e) { letzter = e; c.schliesse(); return false; }
    c.schliesse();
    return true;
  }, 90000, () => `OBS never accepted the login (last: ${letzter instanceof ObsFehler ? letzter.message : String(letzter)})`);
  assert.ok(info.rpcVersion >= 1, `rpcVersion ${info.rpcVersion}`);
  assert.match(info.obsVersion, /^\d+\.\d+/);
  t.diagnostic(`OBS ${info.obsVersion}, rpc ${info.rpcVersion}`);
  const c = klient(t, passwort);
  const v = await c.anfrage('GetVersion');
  assert.equal(v.obsVersion, info.obsVersion);
  assert.ok(v.rpcVersion >= 1);
  const l = await c.anfrage('GetSceneList');
  assert.ok(Array.isArray(l.scenes), 'GetSceneList answers a scene array');
  t.diagnostic(`scenes: ${l.scenes.length}`);
  // the client sent nothing but GetVersion (login) and the two reads above: no output was started
  const s = await c.anfrage('GetStreamStatus');
  const a = await c.anfrage('GetRecordStatus');
  assert.equal(s.outputActive, false);
  assert.equal(a.outputActive, false);
});

test('the real OBS refuses a wrong password with close code 4009 (obs_anmeldung_abgelehnt) and a missing one the same way', async (t) => {
  assert.ok(obsPid !== null, 'the OBS start test did not pass');
  for (const pw of ['falsch-' + passwort, null]) {
    const c = klient(t, pw);
    let e = null;
    try { await c.verbinde(); } catch (x) { e = x; }
    assert.ok(e instanceof ObsFehler, 'a refusal');
    assert.equal(e.grund, 'obs_anmeldung_abgelehnt');
    assert.ok(!`${e.message}${e.detail ?? ''}`.includes(passwort));
  }
});

test('(2) OBS wrote its own files into the test folder', () => {
  assert.ok(ordnerT !== null, 'the OBS start test did not pass');
  const eigene = path.join(ordnerT, 'obs-studio');
  const dateien = liste(eigene).map((z) => z.split('\t')[0]);
  const ok = dateien.includes('global.ini') || dateien.some((d) => d.startsWith(`logs${path.sep}`));
  assert.ok(ok, `no global.ini and no log file below the test folder (found: ${dateien.slice(0, 12).join(', ')})`);
});

test('teardown: the exact OBS pid ends, the test folder goes, the owner folder is unchanged (3)', async () => {
  assert.ok(bereit, 'the preconditions test did not pass');
  await stoppeObs();
  if (obsPid !== null) assert.ok(!lebt(obsPid), `OBS (pid ${obsPid}) still runs`);
  for (const pid of gefundenePids) assert.ok(!lebt(pid), `a process below xvfb-run (pid ${pid}) still runs`);
  if (ordnerT !== null) { fs.rmSync(ordnerT, { recursive: true, force: true }); assert.ok(!fs.existsSync(ordnerT), 'the test folder is still there'); }
  assert.deepEqual(liste(EIGENE_OBS), vorher, 'the file list, sizes or mtimes of the owner OBS folder changed');
  obsPid = null;
  gefundenePids = [];
});
