// Host-runner test of stage 1 (plan task 12): the tap and a broadcast against a REAL core on test instance `i`.
//
//   CYPHERDJ_TEST_INSTANZ=i systemd-run --user --scope -q -p MemoryMax=4G node --test djk/sendung/host/tap_core.mjs
//
// Needs what a container does not have: a user systemd session (djk-start makes units), PipeWire, `fuser`, `ffmpeg`, an Icecast binary, and the built
// core programs of this checkout (djk/core/build/cypherdj-kern and cypherdj-abgriff, djk/fallback/build/cypherdj-notbahn). It is not collected by the
// suite glob `tests/*.test.mjs`; run it by hand on the runner host, never on the studio machine and never on the real instance.
// It fails naming the missing precondition, it never skips. Before it starts it waits until no CI job runs on this host (the task list of the CI
// server: CYPHERDJ_CI_TASKS_URL and CYPHERDJ_CI_TOKEN; CYPHERDJ_CI_WAIT=no says there is no CI on this host), at most 40 minutes, polled every 2 minutes.
//
// Story: (a) the tap reads the ring of the running core for 10 s: the core's gap counters do not move, the static part of the ring header is untouched;
// (b) a second djk-start of the same instance is refused with exit 4 (fuser busy test); djk-stop of the instance: the tap says `warte`, nothing holds
// the ring any more (scan of /proc), djk-start again: the tap says `liest`; (c) a deck plays a known file, a broadcast to the local test server runs,
// 5 s read back with ffmpeg: not silent and within 1 dB of the tap's own capture; (d) a broadcast runs, djk-stop of the instance: the target goes
// `waiting_for_studio` and keeps its dropout count, djk-start again: the target is `live` again with the same sender, the mount reads back.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nimmSperre } from '../../ui/lock.ts';
import { KernAnbindung } from '../../conductor/src/core.ts';
import { baueBestand } from '../../ui/tests/support/inventory.mjs';
import { holeIcecast, icecastCache } from '../testserver/icecast.ts';
import { standDatei } from '../paths_sendung.ts';
import { rmsDb } from '../tests/support/pcm.mjs';

const I = 'i';
const K = 1000 * (I.charCodeAt(0) - 96);
const PORT_KERN = 47100 + K, PORT_SEITE = 47300 + K, PORT_ABO = PORT_KERN + 91;
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DJK = path.join(REPO, 'djk');
const SHM = `/dev/shm/cypherdj-${I}`;
const RING = path.join(SHM, 'bus');
const SPERRDATEI = `/dev/shm/cypherdj-testinstanz-${I}.sperre`;
const ABGRIFF = process.env.CYPHERDJ_ABGRIFF || path.join(DJK, 'core', 'build', 'cypherdj-abgriff');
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
  for (const p of [ABGRIFF, path.join(DJK, 'core', 'build', 'cypherdj-kern'), path.join(DJK, 'fallback', 'build', 'cypherdj-notbahn')]) {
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

/** The tap on instance i; stdout bytes are kept only while `halte` is true (a capture window), stderr lines are parsed. */
function starteAbgriff() {
  const p = spawn(ABGRIFF, ['--instanz', I], { stdio: ['ignore', 'pipe', 'pipe'], env: START_ENV });
  zuraeumen.push(p);
  const t = { p, zeilen: [], rest: '', halte: false, chunks: [], ende: null, bytes: 0 };
  p.stdout.on('data', (d) => { t.bytes += d.length; if (t.halte) t.chunks.push(d); });
  p.stderr.on('data', (d) => {
    t.rest += d;
    const teile = t.rest.split('\n');
    t.rest = teile.pop();
    for (const z of teile) { try { t.zeilen.push({ t: Date.now(), o: JSON.parse(z) }); } catch { t.zeilen.push({ t: Date.now(), o: z }); } }
  });
  p.on('exit', (c) => { t.ende = c; });
  t.anzahl = (art) => t.zeilen.filter((z) => typeof z.o === 'object' && z.o.e === art).length;
  t.fenster = async (ms) => { t.chunks = []; t.halte = true; await schlaf(ms); t.halte = false; return Buffer.concat(t.chunks); };
  return t;
}

/** Holders of a file by /proc (decision 15): open descriptors and mappings; the process `ausser` is not counted. */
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

const kopfHash = () => {
  const f = fs.openSync(RING, 'r');
  const b = Buffer.alloc(64);
  fs.readSync(f, b, 0, 64, 0);
  fs.closeSync(f);
  return { stat: crypto.createHash('sha256').update(b.subarray(0, 32)).digest('hex'), w: b.readBigUInt64LE(32), magic: b.subarray(0, 4).toString() };
};

/** The known file: a constant-level sine, 120 s, as a library entry of the instance (the page copies it into the working store on load). */
function legeBestandAn() {
  fs.rmSync(path.join(SHM, 'bestand'), { recursive: true, force: true });
  baueBestand(path.join(SHM, 'bestand'), [{ material_id: 'a1b2c3d4e5f60718', titel: 'Known sine', frames: 120 * 48000, basis_bpm: 128 }]);
}

async function starteInstanz() {
  legeBestandAn();
  let r = await djkStart();
  if (r.code === 4) { await schlaf(700); r = await djkStart(); }   // inside the 500 ms stall window of a tap that still holds the ring
  assert.equal(r.code, 0, `djk-start --instanz ${I} exited ${r.code}: ${r.fehler.slice(-600)}${r.aus.slice(-600)}`);
}

let kern = null;   // the monitor subscription: /zustand/kern frames
const kernStand = [];
async function oeffneMonitor() {
  if (kern) return;
  kern = new KernAnbindung({ kernPort: PORT_KERN, aboPort: PORT_ABO, name: 'sendung-host' }, {
    nachricht(d) { if (d.adresse === '/zustand/kern') kernStand.push({ t: Date.now(), ...d.felder }); },
    gesendet() {}, zustand() {}, unlesbar() {},
  });
  await kern.starte();
}

let aufgeraeumt = false;
async function raeumeAuf() {
  sauber();
  if (aufgeraeumt || freigabe === null) return;   // without our lock the instance may belong to another run: touch nothing
  aufgeraeumt = true;
  try { await kern?.stoppe(); } catch { /* best effort */ }
  try { await ruf('POST', '/sendung/stopp', {}); await ruf('POST', '/sendung/testserver', { aktion: 'stopp' }); } catch { /* page already gone */ }
  await lauf('systemctl', ['--user', 'stop', `cypherdj-sendung-${I}.service`, `cypherdj-sendung-testserver-${I}.service`]);
  await djkStop();
  await lauf('systemctl', ['--user', 'reset-failed', `cypherdj-*-${I}.service`, `cypherdj-sendung-${I}.service`,
    `cypherdj-sendung-testserver-${I}.service`]);
  fs.rmSync(SHM, { recursive: true, force: true });
  fs.rmSync(`${SHM}-bibliothek`, { recursive: true, force: true });
}
test.after(async () => { await raeumeAuf(); });
process.once('SIGINT', () => { void raeumeAuf().then(() => process.exit(130)); });

// ---- (a) the tap against the running core ------------------------------------------------------------------------------------------------------

test('(a) the tap reads the running core for 10 s: gap counters unchanged, static ring header untouched, w advances', async () => {
  assert.ok(bereit, 'the preconditions failed (see the first test): nothing is started');
  await starteInstanz();
  await oeffneMonitor();
  await warteBis(() => kernStand.length >= 5, 15000, 'the kern did not report /zustand/kern');
  const kopf0 = kopfHash();
  assert.equal(kopf0.magic, 'CDJB', 'the ring of the instance is not a CDJB ring');
  const tap = starteAbgriff();
  await warteBis(() => tap.anzahl('liest') >= 1 || tap.ende !== null, 5000, 'the tap did not say liest');
  assert.equal(tap.ende, null, `the tap ended with ${tap.ende}: ${JSON.stringify(tap.zeilen.slice(-3))}`);
  assert.ok(halter(RING, process.pid).includes(tap.p.pid), 'positive control: the /proc scan must find the tap holding the ring while it reads');
  const vor = kernStand.at(-1);
  const aus = await tap.fenster(10000);
  const nach = kernStand.at(-1);
  const kopf1 = kopfHash();
  assert.equal(nach.generation, vor.generation, 'the core restarted during the window');
  assert.equal(nach.frame_luecken, vor.frame_luecken, `frame_luecken moved from ${vor.frame_luecken} to ${nach.frame_luecken}`);
  assert.equal(nach.ausgelassene_perioden, vor.ausgelassene_perioden, 'ausgelassene_perioden moved');
  assert.equal(kopf1.stat, kopf0.stat, 'the static part of the ring header (bytes 0 to 31) changed');
  assert.ok(kopf1.w > kopf0.w, 'w did not advance: the core is not writing the ring, the check is empty');
  assert.equal(tap.anzahl('luecke'), 0, 'the tap lost frames against a running core');
  assert.ok(aus.length >= 9 * 48000 * 8, `the tap handed out ${aus.length} bytes in 10 s, expected about ${10 * 48000 * 8}`);
  tap.p.kill('SIGTERM');
  await warteBis(() => tap.ende !== null, 3000, 'the tap did not end on SIGTERM');
  assert.equal(tap.ende, 0);
});

// ---- (b) busy, release, resume -----------------------------------------------------------------------------------------------------------------

test('(b) second djk-start is refused (exit 4, ring held); after djk-stop the tap waits, holds nothing, and reads again after the next start', async () => {
  assert.ok(bereit, 'the preconditions failed (see the first test): nothing is started');
  const zweite = await djkStart();
  assert.equal(zweite.code, 4, `a second djk-start must exit 4, got ${zweite.code}: ${zweite.fehler.slice(-400)}`);
  assert.match(zweite.fehler, /busy/, 'the refusal does not say busy');
  assert.ok(zweite.fehler.includes(`${RING} is held by another process`), 'the fuser test of djk-start did not name the ring');

  const tap = starteAbgriff();
  await warteBis(() => tap.anzahl('liest') >= 1 || tap.ende !== null, 5000, 'the tap did not say liest');
  await oeffneMonitor();
  const stopp = await djkStop();
  assert.equal(stopp.code, 0, `djk-stop exited ${stopp.code}: ${stopp.fehler.slice(-400)}`);
  await warteBis(() => tap.anzahl('warte') >= 1, 5000, 'the tap did not say warte after the core stopped');
  assert.equal(tap.ende, null, 'the tap ended instead of waiting');
  for (let n = 0; n < 3; n++) {
    assert.deepEqual(halter(RING, process.pid).filter((p) => p !== process.pid), [], 'something still holds the ring while the tap waits');
    await schlaf(100);
  }
  const liest0 = tap.anzahl('liest');
  let r = await djkStart();
  if (r.code === 4) { await schlaf(700); r = await djkStart(); }   // one retry inside the 500 ms window of the tap
  assert.equal(r.code, 0, `djk-start after the stop exited ${r.code}: ${r.fehler.slice(-400)}`);
  await warteBis(() => tap.anzahl('liest') > liest0, 15000, 'the tap did not say liest after the next start');
  tap.p.kill('SIGTERM');
  await warteBis(() => tap.ende !== null, 3000, 'the tap did not end on SIGTERM');
  assert.equal(tap.ende, 0);
});

// ---- (c) end to end ----------------------------------------------------------------------------------------------------------------------------

test('(c) a deck plays a known file, a broadcast reaches the local test server, 5 s read back are not silent and within 1 dB of the tap', async () => {
  assert.ok(bereit, 'the preconditions failed (see the first test): nothing is started');
  // the page of the restarted instance reads its library at start: the fixture is made again by starteInstanz(), the restart of (b) did that
  await warteBis(async () => (await ruf('GET', '/lage')).status === 200, 15000, 'the page does not answer');
  const laden = await ruf('POST', '/laden', { deck: 1, material_id: 'a1b2c3d4e5f60718' });
  assert.equal(laden.status, 200, `/laden answered ${laden.status}: ${laden.text.slice(0, 300)}`);
  await warteBis(async () => {
    const l = (await ruf('GET', '/lage')).j;
    return JSON.stringify(l ?? {}).includes('a1b2c3d4e5f60718');
  }, 15000, 'the deck did not report the loaded material');
  for (const [pfad, nach] of [['deck/1/trim', 0], ['deck/1/fader', -6]]) {
    const r = await ruf('POST', '/regler', { pfad, nach, takte: 0, ab: 'jetzt' });
    assert.equal(r.status, 200, `/regler ${pfad} answered ${r.status}: ${r.text.slice(0, 300)}`);
  }
  const start = await ruf('POST', '/deck/start', { deck: 1, ab: 'jetzt' });
  assert.equal(start.status, 200, `/deck/start answered ${start.status}: ${start.text.slice(0, 300)}`);

  const ts = await ruf('POST', '/sendung/testserver', { aktion: 'start' });
  assert.equal(ts.status, 200, `testserver start answered ${ts.status}: ${ts.text.slice(0, 300)}`);
  const hoeren = ts.j.hoeren;
  assert.match(hoeren, /^http:\/\/127\.0\.0\.1:\d+\//, 'the listen link of the test server is not a loopback address');
  const live = await ruf('POST', '/sendung/start', { ziele: ['test'] });
  assert.equal(live.status, 200, `/sendung/start answered ${live.status}: ${live.text.slice(0, 300)}`);
  let letzterStand = '';
  await warteBis(async () => {
    const r = await ruf('GET', '/sendung/stand');
    letzterStand = r.text.slice(0, 600);
    return r.j?.ziele?.test?.zustand === 'live';
  }, 20000, () => `the target test did not go live, last /sendung/stand: ${letzterStand}`);
  await schlaf(3000);   // the mount fills; the listener starts behind the burst

  const tap = starteAbgriff();
  await warteBis(() => tap.anzahl('liest') >= 1, 5000, 'the tap did not say liest');
  const lesen = new Promise((resolve, reject) => {
    const f = spawn('ffmpeg', ['-hide_banner', '-nostats', '-loglevel', 'error', '-t', '5', '-i', hoeren, '-f', 'f32le', '-ar', '48000', '-ac', '2', 'pipe:1'],
      { stdio: ['ignore', 'pipe', 'pipe'] });
    zuraeumen.push(f);
    const teile = [];
    let err = '';
    f.stdout.on('data', (d) => teile.push(d));
    f.stderr.on('data', (d) => { err += d; });
    f.on('error', reject);
    f.on('exit', (c) => (c === 0 ? resolve(Buffer.concat(teile)) : reject(new Error(`ffmpeg read-back exited ${c}: ${err.slice(-300)}`))));
  });
  const [eigen, zurueck] = await Promise.all([tap.fenster(5000), lesen]);
  tap.p.kill('SIGTERM');
  const rmsTap = rmsDb(eigen), rmsLesen = rmsDb(zurueck);
  const stand = (await ruf('GET', '/sendung/stand')).j;
  process.stdout.write(`# tap RMS ${rmsTap.toFixed(2)} dBFS (${eigen.length} bytes), read-back RMS ${rmsLesen.toFixed(2)} dBFS (${zurueck.length} bytes)\n`);
  assert.ok(zurueck.length >= 4 * 48000 * 8, `the read-back is short: ${zurueck.length} bytes`);
  assert.ok(rmsTap > -60, `the tap's own capture is silent (${rmsTap.toFixed(2)} dBFS): the deck does not reach the master`);
  assert.ok(rmsLesen > -60, `the read-back is silent (${rmsLesen.toFixed(2)} dBFS)`);
  assert.ok(Math.abs(rmsLesen - rmsTap) <= 1, `read-back ${rmsLesen.toFixed(2)} dBFS and tap ${rmsTap.toFixed(2)} dBFS differ by more than 1 dB`);
  assert.equal(stand?.ziele?.test?.zustand, 'live', 'the target left the live state during the read-back');

  const halt = await ruf('POST', '/sendung/stopp', {});
  assert.equal(halt.status, 200, `/sendung/stopp answered ${halt.status}: ${halt.text.slice(0, 200)}`);
  await ruf('POST', '/deck/stopp', { deck: 1 });
  const aus = await ruf('POST', '/sendung/testserver', { aktion: 'stopp' });
  assert.equal(aus.status, 200);
});

// ---- (d) the studio goes away and comes back during a broadcast ---------------------------------------------------------------------------------

/** The state file of the sender, read directly: the page is down while the instance is stopped. */
function leseStand() {
  try { return JSON.parse(fs.readFileSync(standDatei(I), 'utf8')); } catch { return null; }
}

test('(d) djk-stop during a broadcast: the target waits for the studio, djk-start: live again in the same run, mount reads back', async () => {
  assert.ok(bereit, 'the preconditions failed (see the first test): nothing is started');
  await warteBis(async () => (await ruf('GET', '/lage')).status === 200, 15000, 'the page does not answer');
  const ts = await ruf('POST', '/sendung/testserver', { aktion: 'start' });
  assert.equal(ts.status, 200, `testserver start answered ${ts.status}: ${ts.text.slice(0, 300)}`);
  const hoeren = ts.j.hoeren;
  const live = await ruf('POST', '/sendung/start', { ziele: ['test'] });
  assert.equal(live.status, 200, `/sendung/start answered ${live.status}: ${live.text.slice(0, 300)}`);
  await warteBis(() => leseStand()?.ziele?.test?.zustand === 'live', 20000, () => `the target did not go live: ${JSON.stringify(leseStand())?.slice(0, 500)}`);
  const seit0 = leseStand().seit;
  assert.ok(seit0, 'the state has no start time of the run');

  const stopp = await djkStop();
  assert.equal(stopp.code, 0, `djk-stop exited ${stopp.code}: ${stopp.fehler.slice(-400)}`);
  await warteBis(() => leseStand()?.abgriff?.zustand === 'warte' && leseStand()?.ziele?.test?.zustand === 'waiting_for_studio', 15000,
    () => `the target did not wait for the studio: ${JSON.stringify(leseStand())?.slice(0, 500)}`);
  assert.equal(leseStand().ziele.test.abbrueche, 0, 'waiting for the studio was counted as a dropout');
  assert.equal(leseStand().seit, seit0, 'the run was replaced while the studio was away');
  await schlaf(2000);
  assert.equal(leseStand().ziele.test.zustand, 'waiting_for_studio', 'the target left the waiting state without the studio');

  let r = await djkStart();
  if (r.code === 4) { await schlaf(700); r = await djkStart(); }
  assert.equal(r.code, 0, `djk-start after the stop exited ${r.code}: ${r.fehler.slice(-400)}`);
  await warteBis(() => leseStand()?.abgriff?.zustand === 'liest' && leseStand()?.ziele?.test?.zustand === 'live', 30000,
    () => `the target did not come back to live: ${JSON.stringify(leseStand())?.slice(0, 500)}`);
  const nach = leseStand();
  assert.equal(nach.seit, seit0, 'the run was replaced');
  assert.equal(nach.ziele.test.abbrueche, 0, 'the studio restart was counted as a dropout');
  assert.equal(nach.ziele.test.fehler, undefined, 'a failure reason is left on a live target');

  await schlaf(2000);
  const zurueck = await new Promise((resolve, reject) => {
    const f = spawn('ffmpeg', ['-hide_banner', '-nostats', '-loglevel', 'error', '-t', '3', '-i', hoeren, '-f', 'f32le', '-ar', '48000', '-ac', '2',
      'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
    zuraeumen.push(f);
    const teile = [];
    let err = '';
    f.stdout.on('data', (d) => teile.push(d));
    f.stderr.on('data', (d) => { err += d; });
    f.on('error', reject);
    f.on('exit', (c) => (c === 0 ? resolve(Buffer.concat(teile)) : reject(new Error(`ffmpeg read-back exited ${c}: ${err.slice(-300)}`))));
  });
  assert.ok(zurueck.length >= 2 * 48000 * 8, `the mount reads back ${zurueck.length} bytes after the studio came back`);

  await warteBis(async () => (await ruf('GET', '/lage')).status === 200, 15000, 'the page does not answer after the restart');
  const halt = await ruf('POST', '/sendung/stopp', {});
  assert.equal(halt.status, 200, `/sendung/stopp answered ${halt.status}: ${halt.text.slice(0, 200)}`);
  const aus = await ruf('POST', '/sendung/testserver', { aktion: 'stopp' });
  assert.equal(aus.status, 200);
});
