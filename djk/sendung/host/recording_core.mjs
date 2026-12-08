// Host-runner test of stage 2 (plan task 19): a broadcast with and without a simultaneous recording against a REAL core on test instance `i`.
//
//   CYPHERDJ_TEST_INSTANZ=i systemd-run --user --scope -q -p MemoryMax=4G node --test djk/sendung/host/recording_core.mjs
//
// Same preconditions and rules as tap_core.mjs: a user systemd session, PipeWire, `fuser`, `ffmpeg`, an Icecast binary and the built core programs
// of this checkout; run by hand on the runner host after the CI is idle (CYPHERDJ_CI_TASKS_URL and CYPHERDJ_CI_TOKEN, or CYPHERDJ_CI_WAIT=no),
// never on the studio machine and never on the real instance. It fails naming the missing precondition, it never skips. It sends only to the
// local test server of the instance.
//
// Story: (a) a broadcast without recording runs; djk-stop of the instance: the tap lets go of the ring, so djk-start of the same instance is not
// refused (exit 0) and the target is live again; (b) a broadcast with `aufnahme: true` runs and answers the recording's file; djk-stop of the
// instance: the recorder still maps the ring, so djk-start exits 4 and names the held ring file; after the stop of the sender and the recorder
// djk-start exits 0.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nimmSperre } from '../../ui/lock.ts';
import { baueBestand } from '../../ui/tests/support/inventory.mjs';
import { holeIcecast, icecastCache } from '../testserver/icecast.ts';
import { standDatei } from '../paths_sendung.ts';

const I = 'i';
const K = 1000 * (I.charCodeAt(0) - 96);
const PORT_SEITE = 47300 + K;
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DJK = path.join(REPO, 'djk');
const SHM = `/dev/shm/cypherdj-${I}`;
const RING = path.join(SHM, 'bus');
const SPERRDATEI = `/dev/shm/cypherdj-testinstanz-${I}.sperre`;
const ABGRIFF = path.join(DJK, 'core', 'build', 'cypherdj-abgriff');
const BASIS = `http://127.0.0.1:${PORT_SEITE}`;
const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));
const START_ENV = { ...process.env, CYPHERDJ_INSTANZ: I };

async function warteBis(fn, ms, was) {
  const ende = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > ende) assert.fail(`timeout after ${ms} ms: ${typeof was === 'function' ? was() : was}`);
    await schlaf(100);
  }
}

function lauf(programm, args, { env = START_ENV, ms = 120000 } = {}) {
  return new Promise((resolve) => {
    execFile(programm, args, { env, timeout: ms, maxBuffer: 8 * 1024 * 1024 }, (err, aus, fehler) => {
      const code = err === null ? 0 : typeof err.code === 'number' ? err.code : null;
      resolve({ code, aus: String(aus), fehler: String(fehler) });
    });
  });
}
const djkStart = () => lauf(path.join(DJK, 'start', 'djk-start'), ['--instanz', I]);
const djkStop = () => lauf(path.join(DJK, 'start', 'djk-stop'), ['--instanz', I, '--still']);

async function ruf(methode, pfad, body) {
  const r = await fetch(`${BASIS}${pfad}`, {
    method: methode, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await r.text();
  let j = null;
  try { j = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, j, text };
}

// ---- preconditions -------------------------------------------------------------------------------------------------------------------------------

const hat = (programm) => spawnSync('sh', ['-c', `command -v ${programm}`]).status === 0;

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

let freigabe = null;   // the lock of instance i, held by THIS process once taken; cleanup and the story only run with it
let bereit = false;    // set at the very end of the precondition test: (a) to (c) do nothing, not even start the core, without it
const zuraeumen = [];   // child processes to end
const sauber = () => { for (const p of zuraeumen.splice(0)) { try { p.kill('SIGKILL'); } catch { /* gone */ } } };
process.on('exit', sauber);

test('preconditions: instance letter, user session, PipeWire, programs, lock, idle CI', async () => {
  assert.equal(process.env.CYPHERDJ_TEST_INSTANZ, I, `start with CYPHERDJ_TEST_INSTANZ=${I} (this file always uses instance ${I}, never the real one)`);
  const sd = spawnSync('systemctl', ['--user', 'is-system-running'], { encoding: 'utf8' });
  const sdZustand = sd.stdout.trim();
  assert.ok(['running', 'degraded'].includes(sdZustand), `precondition missing: user systemd session (systemctl --user: "${sdZustand}" ${sd.stderr.trim()})`);
  assert.equal(spawnSync('pactl', ['info']).status, 0, 'precondition missing: PipeWire answering pactl info');
  for (const p of ['fuser', 'ffmpeg', 'pw-jack']) assert.ok(hat(p), `precondition missing: ${p} in PATH`);
  // the recorder of (b) is its own program: without it the start answers `mitschnitt_fehler` after the broadcast is already up
  const gebaut = ['cypherdj-kern', 'cypherdj-setmitschnitt'].map((n) => path.join(DJK, 'core', 'build', n));
  for (const p of [ABGRIFF, ...gebaut, path.join(DJK, 'fallback', 'build', 'cypherdj-notbahn')]) {
    assert.ok(fs.existsSync(p), `precondition missing: built program ${path.relative(REPO, p)} (build the core first)`);
  }
  const ice = await holeIcecast(icecastCache());
  assert.ok(!('fehlt' in ice), `precondition missing: an Icecast binary (${'fehlt' in ice ? ice.fehlt : ''})`);
  try { freigabe = nimmSperre(SPERRDATEI); } catch (e) { assert.fail(`precondition missing: lock of instance ${I} is held (${SPERRDATEI}): ${e.message}`); }
  process.once('exit', () => { freigabe?.(); freigabe = null; });
  assert.deepEqual((await lauf('systemctl', ['--user', 'list-units', '--no-legend', '--plain', `cypherdj-*-${I}.service`])).aus.trim(), '',
    `units of instance ${I} are loaded from an earlier run: run djk-stop --instanz ${I}`);
  await warteAufLeerlaufDerCi();
  bereit = true;
});

// ---- helpers of the story ----------------------------------------------------------------------------------------------------------------------

/** Holders of a file by /proc: open descriptors and mappings; the process `ausser` is not counted. */
function halter(datei, ausser) {
  const echt = fs.existsSync(datei) ? fs.realpathSync(datei) : datei;
  const ziele = new Set([echt, `${echt} (deleted)`]);
  const treffer = [];
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name) || Number(name) === ausser) continue;
    let da = false;
    try {
      for (const fd of fs.readdirSync(`/proc/${name}/fd`)) { try { if (ziele.has(fs.readlinkSync(`/proc/${name}/fd/${fd}`))) da = true; } catch { /* gone */ } }
    } catch { /* not ours */ }
    try {
      for (const z of fs.readFileSync(`/proc/${name}/maps`, 'utf8').split('\n')) if ([...ziele].some((x) => z.endsWith(x))) da = true;
    } catch { /* not ours */ }
    if (da) treffer.push(Number(name));
  }
  return treffer;
}

/** The known file: a library entry of the instance (the page copies it into the working store on load). */
function legeBestandAn() {
  fs.rmSync(path.join(SHM, 'bestand'), { recursive: true, force: true });
  baueBestand(path.join(SHM, 'bestand'), [{ material_id: 'a1b2c3d4e5f60718', titel: 'Known sine', frames: 120 * 48000, basis_bpm: 128 }]);
}

async function starteInstanz() {
  legeBestandAn();
  let r = await djkStart();
  if (r.code === 4) { await schlaf(700); r = await djkStart(); }
  assert.equal(r.code, 0, `djk-start --instanz ${I} exited ${r.code}: ${r.fehler.slice(-600)}${r.aus.slice(-600)}`);
  await warteBis(async () => (await ruf('GET', '/lage')).status === 200, 15000, 'the page does not answer');
}

/** The state file of the sender, read directly: the page is down while the instance is stopped. */
function leseStand() {
  try { return JSON.parse(fs.readFileSync(standDatei(I), 'utf8')); } catch { return null; }
}

async function startSendung(body) {
  const ts = await ruf('POST', '/sendung/testserver', { aktion: 'start' });
  assert.equal(ts.status, 200, `testserver start answered ${ts.status}: ${ts.text.slice(0, 300)}`);
  const live = await ruf('POST', '/sendung/start', body);
  assert.equal(live.status, 200, `/sendung/start answered ${live.status}: ${live.text.slice(0, 300)}`);
  await warteBis(() => leseStand()?.ziele?.test?.zustand === 'live', 20000, () => `the target did not go live: ${JSON.stringify(leseStand())?.slice(0, 500)}`);
  return live.j;
}

let aufgeraeumt = false;
async function raeumeAuf() {
  sauber();
  if (aufgeraeumt || freigabe === null) return;   // without our lock the instance may belong to another run: touch nothing
  aufgeraeumt = true;
  try { await ruf('POST', '/sendung/stopp', {}); await ruf('POST', '/sendung/testserver', { aktion: 'stopp' }); } catch { /* page already gone */ }
  await lauf('systemctl', ['--user', 'stop', `cypherdj-sendung-${I}.service`, `cypherdj-sendung-testserver-${I}.service`,
    `cypherdj-setmitschnitt-${I}.service`]);
  await djkStop();
  await lauf('systemctl', ['--user', 'reset-failed', `cypherdj-*-${I}.service`]);
  fs.rmSync(SHM, { recursive: true, force: true });
  fs.rmSync(`${SHM}-bibliothek`, { recursive: true, force: true });
}
test.after(async () => { await raeumeAuf(); });
process.once('SIGINT', () => { void raeumeAuf().then(() => process.exit(130)); });

// ---- (a) a broadcast without recording does not hold the ring -----------------------------------------------------------------------------------

test('(a) broadcast without recording: djk-stop, then djk-start of the instance is not refused and the target is live again', async () => {
  assert.ok(bereit, 'the preconditions failed (see the first test): nothing is started');
  await starteInstanz();
  const antwort = await startSendung({ ziele: ['test'] });
  assert.equal(antwort.aufnahme, undefined, 'a start without aufnahme answered a recording');
  assert.equal(antwort.aufnahme_fehler, undefined);
  const stopp = await djkStop();
  assert.equal(stopp.code, 0, `djk-stop exited ${stopp.code}: ${stopp.fehler.slice(-400)}`);
  await warteBis(() => leseStand()?.abgriff?.zustand === 'warte' && leseStand()?.ziele?.test?.zustand === 'waiting_for_studio', 15000,
    () => `the target did not wait for the studio: ${JSON.stringify(leseStand())?.slice(0, 500)}`);
  assert.deepEqual(halter(RING, process.pid), [], 'something still holds the ring although only the tap ran');
  let r = await djkStart();
  if (r.code === 4) { await schlaf(700); r = await djkStart(); }   // one retry inside the 500 ms window of the tap
  assert.equal(r.code, 0, `djk-start with a broadcast without recording exited ${r.code}: ${r.fehler.slice(-400)}`);
  await warteBis(() => leseStand()?.abgriff?.zustand === 'liest' && leseStand()?.ziele?.test?.zustand === 'live', 30000,
    () => `the target did not come back to live: ${JSON.stringify(leseStand())?.slice(0, 500)}`);
  await warteBis(async () => (await ruf('GET', '/lage')).status === 200, 15000, 'the page does not answer after the restart');
  const halt = await ruf('POST', '/sendung/stopp', {});
  assert.equal(halt.status, 200, `/sendung/stopp answered ${halt.status}: ${halt.text.slice(0, 200)}`);
  assert.equal((await ruf('POST', '/sendung/testserver', { aktion: 'stopp' })).status, 200);
});

// ---- (b) a broadcast with recording: the recorder holds the ring -------------------------------------------------------------------------------

test('(b) broadcast with aufnahme: djk-start of the instance exits 4 and names the ring; after the stop of both it exits 0', async () => {
  assert.ok(bereit, 'the preconditions failed (see the first test): nothing is started');
  await warteBis(async () => (await ruf('GET', '/lage')).status === 200, 15000, 'the page does not answer');
  const antwort = await startSendung({ ziele: ['test'], aufnahme: true });
  assert.equal(antwort.aufnahme_fehler, undefined, `the recorder refused: ${antwort.aufnahme_fehler}`);
  assert.equal(antwort.aufnahme?.ring_belegt, true, `the answer has no held ring: ${JSON.stringify(antwort.aufnahme)}`);
  assert.equal(typeof antwort.aufnahme?.datei, 'string', 'the answer names no recording file');
  const stand = (await ruf('GET', '/mitschnitt/stand')).j;
  assert.equal(stand?.laeuft, true, 'the recorder does not run');
  assert.equal(stand.datei, antwort.aufnahme.datei, 'the recorder runs another file than the answer says');
  await schlaf(3000);
  assert.notDeepEqual(halter(RING, process.pid), [], 'positive control: the recorder must hold the ring while it runs');

  const stopp = await djkStop();
  assert.equal(stopp.code, 0, `djk-stop exited ${stopp.code}: ${stopp.fehler.slice(-400)}`);
  assert.ok(stopp.fehler.includes(`${RING} is still held`), `djk-stop did not say that the recorder holds the ring: ${stopp.fehler.slice(-400)}`);
  const zweite = await djkStart();
  assert.equal(zweite.code, 4, `djk-start during a recording must exit 4, got ${zweite.code}: ${zweite.fehler.slice(-400)}`);
  assert.ok(zweite.fehler.includes(`${RING} is held by another process`), `the refusal does not name the ring: ${zweite.fehler.slice(-400)}`);
  process.stdout.write(`# recording file ${path.basename(antwort.aufnahme.datei)} held the ring: djk-start exit ${zweite.code}\n`);

  await lauf('systemctl', ['--user', 'stop', `cypherdj-sendung-${I}.service`, `cypherdj-sendung-testserver-${I}.service`]);
  await lauf('systemctl', ['--user', 'stop', `cypherdj-setmitschnitt-${I}.service`]);
  await warteBis(() => halter(RING, process.pid).length === 0, 10000, 'something still holds the ring after the sender and the recorder were stopped');
  await djkStop();
  let r = await djkStart();
  if (r.code === 4) { await schlaf(700); r = await djkStart(); }
  assert.equal(r.code, 0, `djk-start after the stop of both exited ${r.code}: ${r.fehler.slice(-400)}`);
});
