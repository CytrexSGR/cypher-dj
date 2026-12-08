// Host-runner test of task 22: the virtual master source against a REAL PipeWire (through its PulseAudio layer), with test instance `i`.
//
//   CYPHERDJ_TEST_INSTANZ=i systemd-run --user --scope -q -p MemoryMax=4G node --test djk/sendung/host/obs_source.mjs
//
// It runs the real unit program `source_main.ts` with the real `pactl` and `pw-cat`, and a fake tap (a sine at -6 dBFS: no core and no ring are needed).
// The only thing it adds to the machine's sound graph is the sink `cypherdj_master_<letter>` of the test instance, one playback stream of the unit and
// one short capture stream of the test, both linked to that sink and to nothing else. It never uses the sink of the live instance (`cypherdj_master`)
// and never changes the default sink.
// Checks: (1) the sink exists with two channels at 48 kHz and no other sink changed, (2) the capture of its monitor carries the sine at about -6 dBFS
// and at least 90 % of its energy sits at 1 kHz (Goertzel on one second of the left channel),
// (3) every link that leaves the unit's playback node ends at the sink, never at a hardware node, (4) after `kill -9` of the unit the sink stays and the next
// start leaves exactly one sink, (5) after SIGTERM the sink and both state files are gone, (6) `MasterSenke` against the real `pactl`: two `bereite` calls
// load one module and `entferne` removes it, (7) the sinks before and after are the same list, the default sink is unchanged and the live instance's
// sink and module ids (`cypherdj_master`, read only, whether it exists or not) are identical before and after.
// Teardown unloads only a module whose `sink_name` is exactly the own name and kills only the exact pids it started.
// Preconditions (pactl, pw-cat, pw-dump, a sound server, a free lock, a free own sink name) fail naming the missing one; nothing here skips. A host that cannot
// run it leaves the line "unchecked". The lock and the wait for an idle CI follow the other host tests (CYPHERDJ_CI_TASKS_URL and CYPHERDJ_CI_TOKEN, or
// CYPHERDJ_CI_WAIT=no when the host runs no CI jobs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nimmSperre } from '../../ui/lock.ts';
import { MasterSenke } from '../obs/source.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const QUELLE_MAIN = path.join(HIER, '..', 'source_main.ts');
const ABGRIFF = path.join(HIER, '..', 'tests', 'support', 'falscher_tap.mjs');
const I = process.env.CYPHERDJ_TEST_INSTANZ ?? 'i';
const SENKE = `cypherdj_master_${I}`;
const SPERRDATEI = `/dev/shm/cypherdj-testinstanz-${I}.sperre`;
const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));
const hat = (programm) => spawnSync('sh', ['-c', `command -v ${programm}`]).status === 0;
const pactl = (...a) => execFileSync('pactl', a, { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, timeout: 10000 });
const senken = () => pactl('list', 'short', 'sinks').split('\n').filter(Boolean).map((z) => z.split('\t')[1]).sort();
/** Ids of the live instance's sink and of its null-sink module (null when absent): read only, to compare before and after the run. */
const liveStand = () => ({
  senke: pactl('list', 'short', 'sinks').split('\n').filter(Boolean).map((z) => z.split('\t')).find((z) => z[1] === 'cypherdj_master')?.[0] ?? null,
  modul: pactl('list', 'short', 'modules').split('\n').filter(Boolean).map((z) => z.split('\t'))
    .find(([, n, ...a]) => n === 'module-null-sink' && a.join(' ').split(/\s+/).includes('sink_name=cypherdj_master'))?.[0] ?? null,
});
const eigeneModule = () => pactl('list', 'short', 'modules').split('\n').filter(Boolean).map((z) => z.split('\t'))
  .filter(([, n, ...a]) => n === 'module-null-sink' && a.join(' ').split(/\s+/).includes(`sink_name=${SENKE}`)).map(([id]) => id);

let freigabe = null;
let ordner = null;
let einheit = null;                       // { k, pid, log }
let vorherSenken = [];
let vorherStandard = '';
let vorherLive = null;
let bereit = false;

async function warteBis(fn, ms, was) {
  const ende = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > ende) assert.fail(`timeout after ${ms} ms: ${typeof was === 'function' ? was() : was}`);
    await schlaf(200);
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

const startPfad = (n) => path.join(ordner, n);
const lies = (n) => { try { return JSON.parse(fs.readFileSync(startPfad(n), 'utf8')); } catch { return null; } };

/** The unit, as the area starts it, with the fake tap; the log goes to a file in the test folder. */
function starteEinheit() {
  const abgriff = startPfad('abgriff');
  fs.writeFileSync(abgriff, `#!/bin/sh\nexec "${process.execPath}" "${ABGRIFF}" --dbfs=-6\n`, { mode: 0o755 });
  const log = startPfad(`quelle-${Date.now()}.log`);
  const fd = fs.openSync(log, 'a');
  const k = spawn(process.execPath, [QUELLE_MAIN, '--instanz', I, '--shm', ordner], {
    stdio: ['ignore', fd, fd], env: { ...process.env, CYPHERDJ_ABGRIFF: abgriff },
  });
  fs.closeSync(fd);
  const e = { k, pid: k.pid, log, ende: null };
  e.zu = new Promise((ok) => k.once('close', (code, signal) => { e.ende = { code, signal }; ok(); }));
  einheit = e;
  return e;
}
const meldet = () => lies('quelle.json')?.pid === einheit?.pid && fs.existsSync(startPfad('anzeige.json')) && senken().includes(SENKE);
const logText = () => { try { return fs.readFileSync(einheit.log, 'utf8').split('\n').filter(Boolean).slice(-3).join(' | '); } catch { return ''; } };

/** Share of the energy of the left channel (float32 stereo bytes) that sits at `hz`: Goertzel, 1 for a pure sine, near 0 for noise or another tone. */
function anteilBei(buf, hz, rate = 48000) {
  const n = Math.floor(buf.length / 8);
  const k = 2 * Math.cos((2 * Math.PI * hz) / rate);
  let s1 = 0, s2 = 0, energie = 0;
  for (let i = 0; i < n; i++) {
    const x = buf.readFloatLE(i * 8);
    const s0 = x + k * s1 - s2;
    s2 = s1; s1 = s0; energie += x * x;
  }
  const leistung = s1 * s1 + s2 * s2 - k * s1 * s2;
  return energie > 0 ? (2 * leistung) / (n * energie) : 0;
}

/** Peak in dBFS of float32 stereo bytes. */
function spitze(buf) {
  let m = 0;
  for (let o = 0; o + 4 <= buf.length; o += 4) m = Math.max(m, Math.abs(buf.readFloatLE(o)));
  return m > 0 ? 20 * Math.log10(m) : -200;
}

test('preconditions: programs, a sound server, lock, a free own sink name, idle CI', async () => {
  for (const p of ['pactl', 'pw-cat', 'pw-dump', 'parec']) assert.ok(hat(p), `precondition missing: ${p}`);
  assert.match(I, /^[a-i]$/, `CYPHERDJ_TEST_INSTANZ must be a letter from a to i, got "${I}"`);
  try { vorherSenken = senken(); } catch (e) { assert.fail(`precondition missing: a sound server that pactl reaches (${String(e.message).split('\n')[0]})`); }
  assert.ok(!vorherSenken.includes(SENKE) && eigeneModule().length === 0, `precondition missing: the sink ${SENKE} exists already`);
  try { freigabe = nimmSperre(SPERRDATEI); } catch (e) { assert.fail(`precondition missing: lock of instance ${I} is held (${SPERRDATEI}): ${e.message}`); }
  process.once('exit', () => { freigabe?.(); freigabe = null; });
  await warteAufLeerlaufDerCi();
  vorherStandard = pactl('get-default-sink').trim();
  vorherLive = liveStand();
  ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'obs-quelle-'));
  bereit = true;
});

test('(1) the unit makes the sink with two channels at 48 kHz and changes no other sink', async () => {
  assert.ok(bereit, 'the preconditions test did not pass');
  const e = starteEinheit();
  await warteBis(meldet, 20000, () => `the unit did not report; its log: ${logText()}`);
  const zeile = pactl('list', 'short', 'sinks').split('\n').find((z) => z.split('\t')[1] === SENKE);
  assert.match(zeile, /2ch\s+48000Hz/, zeile);
  assert.deepEqual(senken().filter((n) => n !== SENKE), vorherSenken, 'another sink appeared or went');
  assert.equal(eigeneModule().length, 1);
  assert.equal(e.ende, null, 'the unit is still running');
});

test('(2) the monitor of the sink carries the master: the capture reads a sine at about -6 dBFS', async () => {
  const aus = await new Promise((ok, nein) => {
    const args = ['-d', `${SENKE}.monitor`, '--format=float32le', '--rate=48000', '--channels=2', '--latency-msec=50'];
    const k = spawn('parec', args, { stdio: ['ignore', 'pipe', 'ignore'] });
    const stuecke = [];
    let n = 0;
    k.stdout.on('data', (d) => { stuecke.push(d); n += d.length; if (n >= 48000 * 8 * 2) k.kill('SIGTERM'); });   // two seconds
    const frist = setTimeout(() => { k.kill('SIGKILL'); nein(new Error('the capture produced too little within 15 s')); }, 15000);
    k.once('close', () => { clearTimeout(frist); ok(Buffer.concat(stuecke)); });
  });
  const hinten = aus.subarray(aus.length - 48000 * 8);       // the last second: the stream is settled
  const db = spitze(hinten);
  assert.ok(db > -7 && db < -5, `peak ${db.toFixed(2)} dBFS, expected about -6`);
  const anzeige = lies('anzeige.json');
  const anteil = anteilBei(hinten, 1000);
  assert.ok(anteil >= 0.9, `the share of 1 kHz in the capture is ${anteil.toFixed(3)}, expected at least 0.9`);
  assert.ok(anzeige && anzeige.pegel_db > -7 && anzeige.pegel_db < -5, `the unit's own meter reads ${anzeige?.pegel_db}`);
});

test('(3) every link that leaves the unit\'s playback node ends at the sink, none at a hardware node', async () => {
  const kinder = execFileSync('pgrep', ['-P', String(einheit.pid), '-f', 'pw-cat'], { encoding: 'utf8' }).trim().split('\n').map(Number);
  assert.equal(kinder.length, 1, `exactly one pw-cat below the unit, got ${kinder.length}`);
  const dump = JSON.parse(execFileSync('pw-dump', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15000 }));
  const knoten = dump.filter((o) => o.type === 'PipeWire:Interface:Node');
  // pw-cat is a native client: its node names the client (`client.id`), and the client object names the process
  const clients = new Set(dump.filter((o) => o.type === 'PipeWire:Interface:Client' && Number(o.info?.props?.['application.process.id']) === kinder[0])
    .map((o) => o.id));
  const meiner = knoten.filter((o) => clients.has(Number(o.info?.props?.['client.id'])));
  assert.ok(meiner.length >= 1, 'pw-dump shows no node of the unit\'s pw-cat');
  const senkeKnoten = knoten.find((o) => o.info?.props?.['node.name'] === SENKE);
  assert.ok(senkeKnoten, 'pw-dump shows no node of the sink');
  const ids = new Set(meiner.map((o) => o.id));
  const links = dump.filter((o) => o.type === 'PipeWire:Interface:Link' && ids.has(o.info?.['output-node-id']));
  assert.ok(links.length >= 1, 'the playback node has no link');
  for (const l of links) assert.equal(l.info['input-node-id'], senkeKnoten.id, `a link of the unit ends at node ${l.info['input-node-id']}, not at the sink`);
});

test('(4) after kill -9 the sink stays, and the next start leaves exactly one sink', async () => {
  const alt = einheit;
  alt.k.kill('SIGKILL');
  await alt.zu;
  const kindPids = spawnSync('pgrep', ['-f', `pw-cat.*--target ${SENKE}`], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean);
  // the orphaned player of the killed unit: exact pids of this test's sink
  for (const p of kindPids) { try { process.kill(Number(p), 'SIGTERM'); } catch { /* gone */ } }
  assert.equal(eigeneModule().length, 1, 'the crash left the sink');
  const neu = starteEinheit();
  await warteBis(meldet, 20000, () => `the second unit did not report; its log: ${logText()}`);
  assert.equal(eigeneModule().length, 1, 'exactly one module after the restart');
  assert.equal(lies('quelle.json').pid, neu.pid);
});

test('(5) after SIGTERM the unit ends with 0 and the sink and both state files are gone', async () => {
  einheit.k.kill('SIGTERM');
  await einheit.zu;
  assert.deepEqual(einheit.ende, { code: 0, signal: null }, logText());
  assert.equal(eigeneModule().length, 0);
  assert.ok(!senken().includes(SENKE));
  assert.ok(!fs.existsSync(startPfad('quelle.json')) && !fs.existsSync(startPfad('anzeige.json')), 'a state file is left');
});

test('(6) MasterSenke against the real pactl: two bereite calls load one module, entferne removes it', async () => {
  assert.ok(bereit, 'the preconditions test did not pass');
  assert.equal(eigeneModule().length, 0, 'the sink of the instance is still there after the unit ended');
  const direkt = new MasterSenke({ instanz: I, zustandsDatei: startPfad('direkt.json') });
  const erst = await direkt.bereite(process.pid);
  const zweit = await direkt.bereite(process.pid);
  assert.deepEqual([erst.neu, zweit.neu, erst.monitor], [true, false, `${SENKE}.monitor`]);
  assert.equal(eigeneModule().length, 1, 'two bereite calls must leave one module');
  assert.equal(senken().filter((n) => n === SENKE).length, 1);
  assert.equal(lies('direkt.json')?.pid, process.pid);
  await direkt.entferne();
  assert.equal(eigeneModule().length, 0, 'entferne left the module');
  assert.ok(!senken().includes(SENKE), 'entferne left the sink');
  assert.ok(!fs.existsSync(startPfad('direkt.json')), 'entferne left the state file');
  assert.deepEqual(senken(), vorherSenken);
});

test('teardown (7): sinks, default sink and the live instance\'s sink and module ids are as before, the test folder goes', async () => {
  try {
    if (einheit && einheit.ende === null) { einheit.k.kill('SIGKILL'); await einheit.zu; }
    for (const id of eigeneModule()) pactl('unload-module', id);        // only a module with exactly the own sink name
    if (bereit) {
      assert.deepEqual(senken(), vorherSenken);
      assert.equal(pactl('get-default-sink').trim(), vorherStandard);
      assert.deepEqual(liveStand(), vorherLive, 'the sink or module of the live instance changed');
    }
  } finally {
    if (ordner) fs.rmSync(ordner, { recursive: true, force: true });
    freigabe?.();
    freigabe = null;
  }
});
