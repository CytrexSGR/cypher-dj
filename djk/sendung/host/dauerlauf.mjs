// Host-runner long-run of the live broadcast (plan task 24): a real core on test instance `i`, a deck that loops a constant tone, the
// loopback Icecast test server, the sender unit, and one listener that stays connected for the whole run. Inside the run: core restarts
// (two deliberate stops with a wait, one crash that systemd repairs) and one forced ring overrun (the tap is held for a while).
//
//   CYPHERDJ_TEST_INSTANZ=i CYPHERDJ_DAUERLAUF_AUS=<folder> systemd-run --user --scope -q -p MemoryMax=4G node --test djk/sendung/host/dauerlauf.mjs
//
// Not part of the default suite (outside `tests/*.test.mjs`): started by hand on the runner host, never on the studio machine and never on
// the real instance. It takes the lock of letter `i`, waits for an idle CI first (CYPHERDJ_CI_TASKS_URL and CYPHERDJ_CI_TOKEN, or
// CYPHERDJ_CI_WAIT=no) and fails naming a missing precondition; it never skips. It only talks to loopback: the broadcast goes to the test server.
// CYPHERDJ_DAUERLAUF_MINUTEN sets the length (default 120; a short pilot may use 8), the injections sit at fractions of it.
//
// What it measures, written to `ergebnis.json`, `rss.csv` and `ereignisse.jsonl` in the output folder:
//   - sampled RSS of the sender unit every 10 s (node process, all processes of the unit, open descriptors): no unbounded growth;
//   - the tap's own counters in the state file (gaps = overruns, jumps) and the waiting episodes of the studio, against what was injected;
//   - the read-back of the listener (decoded tone, `dauerlauf_analysis.mjs`): silent runs, phase jumps, stalls of the byte stream;
//   - the broadcast is still live at the end, in the same run, with no dropout counted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nimmSperre } from '../../ui/lock.ts';
import { KernAnbindung } from '../../conductor/src/core.ts';
import { baueBestand } from '../../ui/tests/support/inventory.mjs';
import { holeIcecast, icecastCache } from '../testserver/icecast.ts';
import { standDatei, einheitName } from '../paths_sendung.ts';
import { SignalPruefer, sinusBytes, steigung, median, wickle, erwarteterSprung, RATE } from './dauerlauf_analysis.mjs';

const I = 'i';
const K = 1000 * (I.charCodeAt(0) - 96);
const PORT_KERN = 47100 + K, PORT_SEITE = 47300 + K, PORT_ABO = PORT_KERN + 91;
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DJK = path.join(REPO, 'djk');
const SHM = `/dev/shm/cypherdj-${I}`;
const SPERRDATEI = `/dev/shm/cypherdj-testinstanz-${I}.sperre`;
const BASIS = `http://127.0.0.1:${PORT_SEITE}`;
const START_ENV = { ...process.env, CYPHERDJ_INSTANZ: I };
const EINHEIT = `${einheitName(I)}.service`;
const KERN_EINHEIT = `cypherdj-kern-${I}.service`;
const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));

const MINUTEN = Number(process.env.CYPHERDJ_DAUERLAUF_MINUTEN ?? 120);
const AUS = process.env.CYPHERDJ_DAUERLAUF_AUS || path.join(os.tmpdir(), `dauerlauf-${Date.now()}`);
// 384 Hz = a period of 125 samples; 8 beats at 120 bpm = 192000 frames = 1536 periods, so the loop wrap is phase-continuous. 125 is odd on purpose:
// the tap loses a multiple of 256 frames, which would be a whole number of periods (an invisible jump) for a period of 32 samples.
const TON_HZ = 384, PERIODE = RATE / TON_HZ, MATERIAL = 'a1b2c3d4e5f60718', LOOP_BEATS = 8, BASIS_BPM = 120;
const SAMPLE_MS = 10000;                  // RSS sampling interval
const STAND_MS = 1000;                    // state file sampling interval
const STALL_S = 1.5;                      // a longer pause of the listener's byte stream is a stall
const WARTE_S = MINUTEN >= 60 ? 45 : 12;  // how long a deliberate stop keeps the studio away
const UEBERLAUF_S = 4.14;                 // how long the tap is held for the forced overrun (the ring holds 65536 frames, about 1.4 s)
const STOER_ABSTAND_S = 10;               // events less than this apart in the decoded stream belong to one disturbance
/** The injections as fractions of the run, in order. `stopp` = djk-stop, wait, djk-start; `absturz` = the core is killed, systemd restarts it. */
const PLAN = [{ bei: 0.20, art: 'stopp' }, { bei: 0.40, art: 'ueberlauf' }, { bei: 0.55, art: 'absturz' }, { bei: 0.78, art: 'stopp' }];

fs.mkdirSync(AUS, { recursive: true });
const protokoll = (o) => fs.appendFileSync(path.join(AUS, 'ereignisse.jsonl'), `${JSON.stringify({ t: new Date().toISOString(), ...o })}\n`);
const zeile = (s) => process.stdout.write(`# ${s}\n`);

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
const djkStart = async () => {
  const start = () => lauf(path.join(DJK, 'start', 'djk-start'), ['--instanz', I]);
  let r = await start();
  for (let n = 0; n < 3 && r.code === 4; n++) { await schlaf(700); r = await start(); }   // inside the 500 ms window of the tap
  return r;
};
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

const leseStand = () => { try { return JSON.parse(fs.readFileSync(standDatei(I), 'utf8')); } catch { return null; } };
const hat = (programm) => spawnSync('sh', ['-c', `command -v ${programm}`]).status === 0;

// ---- idle CI ------------------------------------------------------------------------------------------------------------------------------------

/** Number of CI jobs running or waiting on this host, null when the CI is not asked or does not answer. */
async function ciAktiv() {
  const url = process.env.CYPHERDJ_CI_TASKS_URL, token = process.env.CYPHERDJ_CI_TOKEN;
  if (!url || !token) return null;
  try {
    const r = await fetch(url, { headers: { authorization: `token ${token}` } });
    if (r.status !== 200) return null;
    return ((await r.json()).workflow_runs ?? []).filter((t) => t.status === 'running' || t.status === 'waiting').length;
  } catch { return null; }
}
async function warteAufLeerlaufDerCi() {
  if (process.env.CYPHERDJ_CI_WAIT === 'no') return;
  assert.ok(process.env.CYPHERDJ_CI_TASKS_URL && process.env.CYPHERDJ_CI_TOKEN,
    'precondition missing: CYPHERDJ_CI_TASKS_URL and CYPHERDJ_CI_TOKEN (task list of the CI server), or CYPHERDJ_CI_WAIT=no');
  const ende = Date.now() + 40 * 60000;
  for (;;) {
    const n = await ciAktiv();
    assert.notEqual(n, null, 'the CI task list did not answer');
    if (n === 0) return;
    assert.ok(Date.now() < ende, `a CI job still runs after 40 minutes (${n} running or waiting)`);
    await schlaf(120000);
  }
}

// ---- state of the run ---------------------------------------------------------------------------------------------------------------------------

let freigabe = null;     // the lock of instance i, held by THIS process; cleanup and the story only run with it
let bereit = false;      // set at the end of the precondition test
const zuraeumen = [];    // child processes to end
const sauber = () => { for (const p of zuraeumen.splice(0)) { try { p.kill('SIGKILL'); } catch { /* gone */ } } };
process.on('exit', sauber);

const lauf0 = { start: 0, ende: 0, seit: null, hoeren: null };
const eingespritzt = { stopp: 0, absturz: 0, ueberlauf: 0 };
const einspritzLog = [];     // { art, um, verloren } in the order of the run; `verloren` = frames the tap reported lost for this injection
const rssReihe = [];         // { t_min, node_kb, einheit_kb, fds, cgroup_kb, last, ci }
const beobachtung = { warteEpisoden: 0, zielWarteEpisoden: 0, zielZustaende: new Set(), standLuecken: 0 };
let letzterAbgriff = null, letzterZiel = null, ciLetzter = null;
let kern = null;
const kernStand = [];
let timerStand = null, timerRss = null;

const einheitPids = () => {
  const cg = spawnSync('systemctl', ['--user', 'show', '-p', 'ControlGroup', '--value', EINHEIT], { encoding: 'utf8' }).stdout.trim();
  if (!cg) return { cg: '', pids: [] };
  try {
    return { cg, pids: fs.readFileSync(`/sys/fs/cgroup${cg}/cgroup.procs`, 'utf8').split('\n').filter(Boolean).map(Number) };
  } catch { return { cg, pids: [] }; }
};
const vmRss = (pid) => { try { return Number(/VmRSS:\s+(\d+) kB/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))[1]); } catch { return 0; } };
const cmdline = (pid) => { try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' '); } catch { return ''; } };
const fdZahl = (pid) => { try { return fs.readdirSync(`/proc/${pid}/fd`).length; } catch { return 0; } };

function sampleRss() {
  const { cg, pids } = einheitPids();
  if (pids.length === 0) return;
  const node = pids.find((p) => /sender_main/.test(cmdline(p)));
  let cgroupKb = 0;
  try { cgroupKb = Number(fs.readFileSync(`/sys/fs/cgroup${cg}/memory.current`, 'utf8')) / 1024; } catch { /* no memory controller */ }
  const s = {
    t_min: Math.round(((Date.now() - lauf0.start) / 60000) * 100) / 100,
    node_kb: node ? vmRss(node) : 0,
    einheit_kb: pids.reduce((a, p) => a + vmRss(p), 0),
    fds: node ? fdZahl(node) : 0,
    cgroup_kb: Math.round(cgroupKb),
    last: os.loadavg()[0],
    ci: ciLetzter,
  };
  rssReihe.push(s);
  fs.appendFileSync(path.join(AUS, 'rss.csv'), `${[s.t_min, s.node_kb, s.einheit_kb, s.fds, s.cgroup_kb, s.last.toFixed(2), s.ci ?? ''].join(',')}\n`);
}

function sampleStand() {
  const s = leseStand();
  if (s === null) { beobachtung.standLuecken += 1; return; }
  const ab = s.abgriff?.zustand;
  if (ab && letzterAbgriff && ab !== letzterAbgriff) {
    protokoll({ e: 'abgriff', von: letzterAbgriff, nach: ab });
    if (ab === 'warte') beobachtung.warteEpisoden += 1;
  }
  letzterAbgriff = ab ?? letzterAbgriff;
  const z = s.ziele?.test?.zustand;
  if (z) {
    beobachtung.zielZustaende.add(z);
    if (letzterZiel && z !== letzterZiel) {
      protokoll({ e: 'ziel', von: letzterZiel, nach: z });
      if (z === 'waiting_for_studio') beobachtung.zielWarteEpisoden += 1;
    }
    letzterZiel = z;
  }
}

// ---- the listener -------------------------------------------------------------------------------------------------------------------------------

const hoerer = { p: null, pruefer: new SignalPruefer({ hz: TON_HZ }), bytes: 0, letzterChunk: 0, stalls: [], abbrueche: 0, rest: Buffer.alloc(0) };

function starteHoerer(url) {
  hoerer.letzterChunk = Date.now();
  const f = spawn('ffmpeg', ['-hide_banner', '-nostats', '-loglevel', 'error', '-i', url, '-f', 'f32le', '-ar', String(RATE), '-ac', '1', 'pipe:1'],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  zuraeumen.push(f);
  hoerer.p = f;
  f.stdout.on('data', (d) => {
    const jetzt = Date.now();
    const pause = (jetzt - hoerer.letzterChunk) / 1000;
    if (pause > STALL_S) {
      hoerer.stalls.push({ um: new Date(jetzt).toISOString(), t_min: Math.round(((jetzt - lauf0.start) / 60000) * 100) / 100,
        pause_s: Math.round(pause * 100) / 100 });
      protokoll({ e: 'stall', pause_s: pause });
    }
    hoerer.letzterChunk = jetzt;
    hoerer.bytes += d.length;
    const alle = hoerer.rest.length ? Buffer.concat([hoerer.rest, d]) : d;
    const ganz = alle.length - (alle.length % 4);
    hoerer.rest = alle.subarray(ganz);
    const f32 = new Float32Array(ganz / 4);   // copied: a Buffer chunk may start at an odd offset
    new Uint8Array(f32.buffer).set(alle.subarray(0, ganz));
    hoerer.pruefer.push(f32);
  });
  f.stderr.on('data', (d) => protokoll({ e: 'ffmpeg', text: String(d).slice(0, 300) }));
  f.on('exit', (c) => { hoerer.p = null; if (lauf0.ende === 0) { hoerer.abbrueche += 1; protokoll({ e: 'hoerer_ende', code: c }); } });
}

// ---- preconditions -------------------------------------------------------------------------------------------------------------------------------

test('analysis positive control: the checker finds an injected jump and an injected silence in a synthetic tone, and nothing in a clean one', () => {
  const mono = (frames, off = 0) => {
    const b = sinusBytes(frames + off, TON_HZ);
    const f = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
    return Float32Array.from({ length: frames }, (_, i) => f[2 * (i + off)]);
  };
  const sauberes = new SignalPruefer({ hz: TON_HZ });
  sauberes.push(mono(RATE * 10));
  assert.deepEqual(sauberes.ende(), [], 'a clean tone must give no event');
  const mit = new SignalPruefer({ hz: TON_HZ });
  const a = mono(RATE * 5), b = mono(RATE * 5, RATE * 5 + 1234), c = mono(RATE * 5, 777);
  const alles = new Float32Array(a.length + b.length + RATE * 3 + c.length);
  alles.set(a, 0); alles.set(b, a.length); alles.set(c, a.length + b.length + RATE * 3);
  mit.push(alles);
  mit.ende();
  assert.equal(mit.zaehle('sprung'), 1, `jumps: ${JSON.stringify(mit.ereignisse)}`);
  assert.equal(mit.zaehle('stille'), 1, `silences: ${JSON.stringify(mit.ereignisse)}`);
  const sprung = mit.ereignisse.find((e) => e.typ === 'sprung');
  assert.ok(Math.abs(wickle(sprung.rad - erwarteterSprung(1234, PERIODE))) < 0.1,
    `the heard step ${sprung.rad} rad differs from the computed ${erwarteterSprung(1234, PERIODE).toFixed(3)} rad for 1234 skipped frames`);
  assert.equal(mit.stoerungen(1).length, 2, `disturbances: ${JSON.stringify(mit.stoerungen(1))}`);
  assert.equal(mit.stoerungen(STOER_ABSTAND_S).length, 1, `merged disturbances: ${JSON.stringify(mit.stoerungen(STOER_ABSTAND_S))}`);
});

test('preconditions: instance letter, user session, PipeWire, programs, lock, idle CI', async () => {
  assert.equal(process.env.CYPHERDJ_TEST_INSTANZ, I, `start with CYPHERDJ_TEST_INSTANZ=${I} (this file always uses instance ${I}, never the real one)`);
  assert.ok(MINUTEN >= 4, `CYPHERDJ_DAUERLAUF_MINUTEN=${MINUTEN} is too short for the injections`);
  const sd = spawnSync('systemctl', ['--user', 'is-system-running'], { encoding: 'utf8' });
  assert.ok(['running', 'degraded'].includes(sd.stdout.trim()), `precondition missing: user systemd session ("${sd.stdout.trim()}" ${sd.stderr.trim()})`);
  assert.equal(spawnSync('pactl', ['info']).status, 0, 'precondition missing: PipeWire answering pactl info');
  for (const p of ['fuser', 'ffmpeg', 'pw-jack']) assert.ok(hat(p), `precondition missing: ${p} in PATH`);
  const abgriff = process.env.CYPHERDJ_ABGRIFF || path.join(DJK, 'core', 'build', 'cypherdj-abgriff');
  for (const p of [abgriff, path.join(DJK, 'core', 'build', 'cypherdj-kern'), path.join(DJK, 'fallback', 'build', 'cypherdj-notbahn')]) {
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

/** The library entry of the run: a constant tone of 384 Hz, 64 s, at 120 bpm (the loop of 8 beats holds a whole number of periods). */
function legeBestandAn() {
  fs.rmSync(path.join(SHM, 'bestand'), { recursive: true, force: true });
  const frames = 64 * RATE;
  baueBestand(path.join(SHM, 'bestand'), [{ material_id: MATERIAL, titel: 'Long-run tone', frames, basis_bpm: BASIS_BPM }]);
  const ordner = path.join(SHM, 'bestand', MATERIAL, 'fassungen', `${BASIS_BPM * 1000}_r1`);
  const ton = sinusBytes(frames, TON_HZ);
  fs.writeFileSync(path.join(ordner, 'basis.f32'), ton);
  const fj = JSON.parse(fs.readFileSync(path.join(ordner, 'fassung.json'), 'utf8'));
  fj.sha256 = crypto.createHash('sha256').update(ton).digest('hex');
  fs.writeFileSync(path.join(ordner, 'fassung.json'), JSON.stringify(fj, null, 1));
}

async function oeffneMonitor() {
  if (kern) return;
  kern = new KernAnbindung({ kernPort: PORT_KERN, aboPort: PORT_ABO, name: 'sendung-dauerlauf' }, {
    nachricht(d) { if (d.adresse === '/zustand/kern') { kernStand.push({ t: Date.now(), ...d.felder }); if (kernStand.length > 50) kernStand.splice(0, 25); } },
    gesendet() {}, zustand() {}, unlesbar() {},
  });
  await kern.starte();
}

/** Load the tone on deck 1, set the levels, start it and loop 8 beats. Needed after every restart of the core (the deck state is gone). */
async function spieleDeck() {
  await warteBis(async () => { try { return (await ruf('GET', '/lage')).status === 200; } catch { return false; } }, 60000, 'the page does not answer');
  const laden = await ruf('POST', '/laden', { deck: 1, material_id: MATERIAL });
  assert.equal(laden.status, 200, `/laden answered ${laden.status}: ${laden.text.slice(0, 300)}`);
  await warteBis(async () => JSON.stringify((await ruf('GET', '/lage')).j ?? {}).includes(MATERIAL), 20000, 'the deck did not report the loaded material');
  for (const [pfad, nach] of [['deck/1/trim', 0], ['deck/1/fader', -6]]) {
    const r = await ruf('POST', '/regler', { pfad, nach, takte: 0, ab: 'jetzt' });
    assert.equal(r.status, 200, `/regler ${pfad} answered ${r.status}: ${r.text.slice(0, 300)}`);
  }
  const start = await ruf('POST', '/deck/start', { deck: 1, ab: 'jetzt' });
  assert.equal(start.status, 200, `/deck/start answered ${start.status}: ${start.text.slice(0, 300)}`);
  await schlaf(1500);
  const loop = await ruf('POST', '/deck/loop', { deck: 1, laenge: LOOP_BEATS });
  assert.equal(loop.status, 200, `/deck/loop answered ${loop.status}: ${loop.text.slice(0, 300)}`);
}

const standOk = (zustand) => {
  const s = leseStand();
  return s?.abgriff?.zustand === zustand && s?.ziele?.test?.zustand === (zustand === 'liest' ? 'live' : 'waiting_for_studio');
};

/** Total frames the tap reported lost so far ("N frames lost in k gap(s)" in the state's note); 0 without a note. */
const verloreneFrames = (stand) => Number(/^(\d+) frames lost/.exec(stand?.abgriff?.hinweis?.detail ?? '')?.[1] ?? 0);

async function einspritzen(art) {
  const um = Date.now();
  const vor = leseStand();
  protokoll({ e: 'einspritzung', art, vor: { luecken: vor?.abgriff?.luecken, spruenge: vor?.abgriff?.spruenge, abbrueche: vor?.ziele?.test?.abbrueche } });
  const zurueck = () => `the sender did not come back to live: ${JSON.stringify(leseStand())?.slice(0, 400)}`;
  if (art === 'stopp') {
    const stopp = await djkStop();
    assert.equal(stopp.code, 0, `djk-stop exited ${stopp.code}: ${stopp.fehler.slice(-300)}`);
    await warteBis(() => standOk('warte'), 20000, () => `the sender did not wait for the studio: ${JSON.stringify(leseStand())?.slice(0, 400)}`);
    await schlaf(WARTE_S * 1000);
    const r = await djkStart();
    assert.equal(r.code, 0, `djk-start exited ${r.code}: ${r.fehler.slice(-300)}`);
    await spieleDeck();
    await warteBis(() => standOk('liest'), 60000, zurueck);
  } else if (art === 'absturz') {
    const g0 = kernStand.at(-1)?.generation;
    const k = await lauf('systemctl', ['--user', 'kill', '-s', 'KILL', '--kill-whom=main', KERN_EINHEIT]);
    assert.equal(k.code, 0, `systemctl kill exited ${k.code}: ${k.fehler.slice(-300)}`);
    await warteBis(() => kernStand.length > 0 && kernStand.at(-1).generation !== g0 && Date.now() - kernStand.at(-1).t < 2000, 60000,
      () => `the core did not come back (generation ${g0}, last ${JSON.stringify(kernStand.at(-1))})`);
    await spieleDeck();
    await warteBis(() => standOk('liest'), 60000, zurueck);
  } else if (art === 'ueberlauf') {
    const { pids } = einheitPids();
    const tap = pids.find((p) => /cypherdj-abgriff/.test(cmdline(p)));
    assert.ok(tap, 'the tap process of the sender unit was not found');
    const l0 = leseStand().abgriff.luecken;
    process.kill(tap, 'SIGSTOP');
    await schlaf(UEBERLAUF_S * 1000);
    process.kill(tap, 'SIGCONT');
    await warteBis(() => (leseStand()?.abgriff?.luecken ?? 0) > l0, 15000, 'the tap reported no gap after the hold');
  }
  eingespritzt[art] += 1;
  const nach = leseStand();
  einspritzLog.push({ art, um, verloren: art === 'ueberlauf' ? verloreneFrames(nach) - verloreneFrames(vor) : 0 });
  protokoll({ e: 'einspritzung_fertig', art, dauer_s: (Date.now() - um) / 1000,
    nach: { luecken: nach?.abgriff?.luecken, spruenge: nach?.abgriff?.spruenge, abbrueche: nach?.ziele?.test?.abbrueche, hinweis: nach?.abgriff?.hinweis } });
}

let aufgeraeumt = false;
async function raeumeAuf() {
  clearInterval(timerStand);
  clearInterval(timerRss);
  sauber();
  if (aufgeraeumt || freigabe === null) return;   // without our lock the instance may belong to another run: touch nothing
  aufgeraeumt = true;
  try { await kern?.stoppe(); } catch { /* best effort */ }
  try { await ruf('POST', '/sendung/stopp', {}); await ruf('POST', '/sendung/testserver', { aktion: 'stopp' }); } catch { /* page already gone */ }
  await lauf('systemctl', ['--user', 'stop', EINHEIT, `cypherdj-sendung-testserver-${I}.service`]);
  await djkStop();
  await lauf('systemctl', ['--user', 'reset-failed', `cypherdj-*-${I}.service`, EINHEIT, `cypherdj-sendung-testserver-${I}.service`]);
  fs.rmSync(SHM, { recursive: true, force: true });
  fs.rmSync(`${SHM}-bibliothek`, { recursive: true, force: true });
}
test.after(async () => { await raeumeAuf(); });
process.once('SIGINT', () => { void raeumeAuf().then(() => process.exit(130)); });

// ---- the run ------------------------------------------------------------------------------------------------------------------------------------

test(`the run: ${MINUTEN} minutes live with core restarts and a forced ring overrun`, async () => {
  assert.ok(bereit, 'the preconditions failed (see the first tests): nothing is started');
  legeBestandAn();
  const r = await djkStart();
  assert.equal(r.code, 0, `djk-start --instanz ${I} exited ${r.code}: ${r.fehler.slice(-600)}${r.aus.slice(-600)}`);
  await oeffneMonitor();
  await warteBis(() => kernStand.length >= 5, 30000, 'the kern did not report /zustand/kern');
  await spieleDeck();
  const ts = await ruf('POST', '/sendung/testserver', { aktion: 'start' });
  assert.equal(ts.status, 200, `testserver start answered ${ts.status}: ${ts.text.slice(0, 300)}`);
  lauf0.hoeren = ts.j.hoeren;
  assert.match(lauf0.hoeren, /^http:\/\/127\.0\.0\.1:\d+\//, 'the listen link of the test server is not a loopback address');
  const live = await ruf('POST', '/sendung/start', { ziele: ['test'] });
  assert.equal(live.status, 200, `/sendung/start answered ${live.status}: ${live.text.slice(0, 300)}`);
  await warteBis(() => leseStand()?.ziele?.test?.zustand === 'live', 30000, () => `the target did not go live: ${JSON.stringify(leseStand())?.slice(0, 500)}`);
  lauf0.seit = leseStand().seit;
  assert.ok(lauf0.seit, 'the state has no start time of the run');
  await schlaf(3000);

  lauf0.start = Date.now();
  protokoll({ e: 'start', minuten: MINUTEN, plan: PLAN, warte_s: WARTE_S, ueberlauf_s: UEBERLAUF_S, ci: await ciAktiv() });
  starteHoerer(lauf0.hoeren);
  const ciTimer = setInterval(() => { void ciAktiv().then((n) => { ciLetzter = n; if (n) protokoll({ e: 'ci', aktiv: n }); }); }, 120000);
  letzterAbgriff = leseStand().abgriff.zustand;
  letzterZiel = leseStand().ziele.test.zustand;
  timerStand = setInterval(sampleStand, STAND_MS);
  timerRss = setInterval(sampleRss, SAMPLE_MS);
  sampleRss();
  const ende = lauf0.start + MINUTEN * 60000;
  zeile(`run started ${new Date(lauf0.start).toISOString()}, ends ${new Date(ende).toISOString()}, output ${AUS}`);

  try {
    for (const schritt of PLAN) {
      const faellig = lauf0.start + schritt.bei * MINUTEN * 60000;
      while (Date.now() < faellig) await schlaf(500);
      zeile(`inject ${schritt.art} at ${((Date.now() - lauf0.start) / 60000).toFixed(1)} min`);
      await einspritzen(schritt.art);
    }
    while (Date.now() < ende) await schlaf(1000);
  } finally {
    clearInterval(ciTimer);
    sampleRss();
    sampleStand();
    lauf0.ende = Date.now();
    clearInterval(timerStand);
    clearInterval(timerRss);
  }
});

// ---- the verdict ------------------------------------------------------------------------------------------------------------------------------

test('verdict: memory bounded, gaps and jumps as injected, the broadcast still live in the same run', async () => {
  assert.ok(lauf0.ende > 0, 'the run did not finish (see the test above)');
  const stand = leseStand();
  const ev = hoerer.pruefer.ende();
  const stoerungen = hoerer.pruefer.stoerungen(STOER_ABSTAND_S);
  const dauerMin = (lauf0.ende - lauf0.start) / 60000;

  // memory: median of the late window against the median of an early window after warm-up
  const fenster = (a, b, feld) => rssReihe.filter((s) => s.t_min >= a * MINUTEN && s.t_min <= b * MINUTEN).map((s) => s[feld]);
  const mediane = (a, b) => ({
    node: median(fenster(a, b, 'node_kb')) / 1024, einheit: median(fenster(a, b, 'einheit_kb')) / 1024, fds: median(fenster(a, b, 'fds')),
  });
  const frueh = mediane(0.10, 0.25), spaet = mediane(0.80, 1.0);
  const nach = rssReihe.filter((s) => s.t_min >= 0.10 * MINUTEN);
  const steigungNodeMbH = steigung(nach.map((s) => s.t_min / 60), nach.map((s) => s.node_kb / 1024));
  const steigungEinheitMbH = steigung(nach.map((s) => s.t_min / 60), nach.map((s) => s.einheit_kb / 1024));
  const maxEinheitMb = Math.max(...rssReihe.map((s) => s.einheit_kb)) / 1024;
  const maxCgroupMb = Math.max(...rssReihe.map((s) => s.cgroup_kb)) / 1024;

  const ergebnis = {
    minuten: Math.round(dauerMin * 10) / 10, injiziert: eingespritzt,
    rss_mb: { frueh, spaet, wachstum_node: spaet.node - frueh.node, wachstum_einheit: spaet.einheit - frueh.einheit,
      steigung_node_mb_h: Math.round(steigungNodeMbH * 100) / 100, steigung_einheit_mb_h: Math.round(steigungEinheitMbH * 100) / 100,
      max_einheit: Math.round(maxEinheitMb), max_cgroup: Math.round(maxCgroupMb), proben: rssReihe.length },
    abgriff: { luecken: stand?.abgriff?.luecken, spruenge: stand?.abgriff?.spruenge, hinweis: stand?.abgriff?.hinweis,
      warte_episoden: beobachtung.warteEpisoden },
    ziel: { zustand: stand?.ziele?.test?.zustand, abbrueche: stand?.ziele?.test?.abbrueche, warte_episoden: beobachtung.zielWarteEpisoden,
      zustaende: [...beobachtung.zielZustaende], fehler: stand?.ziele?.test?.fehler ?? null },
    stand: { seit_gleich: stand?.seit === lauf0.seit, beendet: stand?.beendet ?? null, luecken_beim_lesen: beobachtung.standLuecken },
    hoerer: { sekunden_dekodiert: Math.round(hoerer.bytes / 4 / RATE), abbrueche: hoerer.abbrueche, stalls: hoerer.stalls,
      stille: ev.filter((e) => e.typ === 'stille'), spruenge: ev.filter((e) => e.typ === 'sprung'), stoerungen, einspritzungen: einspritzLog },
    ci_aktiv_proben: rssReihe.filter((s) => s.ci).length,
  };
  fs.writeFileSync(path.join(AUS, 'ergebnis.json'), `${JSON.stringify(ergebnis, null, 2)}\n`);
  zeile(`result ${JSON.stringify(ergebnis)}`);

  const einheitAktiv = (await lauf('systemctl', ['--user', 'is-active', EINHEIT])).aus.trim();
  assert.equal(einheitAktiv, 'active', `the sender unit is ${einheitAktiv} at the end`);
  assert.equal(stand?.ziele?.test?.zustand, 'live', 'the target is not live at the end');
  assert.equal(stand?.seit, lauf0.seit, 'the broadcast run was replaced during the long-run');
  assert.equal(stand?.beendet, undefined, `the sender ended its run: ${JSON.stringify(stand?.beendet)}`);
  assert.equal(hoerer.abbrueche, 0, 'the listener lost its connection');
  assert.ok(hoerer.p !== null, 'the listener is gone at the end');
  assert.ok(hoerer.bytes / 4 / RATE >= 0.95 * dauerMin * 60, `the listener decoded ${Math.round(hoerer.bytes / 4 / RATE)} s of ${Math.round(dauerMin * 60)} s`);

  // memory bounded: the late median must not exceed the early one by more than 25 MB, and the unit stays far below its cap (768 MB)
  assert.ok(ergebnis.rss_mb.wachstum_einheit <= 25,
    `the unit grew by ${ergebnis.rss_mb.wachstum_einheit.toFixed(1)} MB (early ${frueh.einheit.toFixed(0)}, late ${spaet.einheit.toFixed(0)})`);
  assert.ok(ergebnis.rss_mb.wachstum_node <= 25, `the sender process grew by ${ergebnis.rss_mb.wachstum_node.toFixed(1)} MB`);
  assert.ok(spaet.fds <= frueh.fds + 10, `open descriptors grew from ${frueh.fds} to ${spaet.fds}`);
  assert.ok(maxEinheitMb < 600, `the unit peaked at ${maxEinheitMb.toFixed(0)} MB`);

  // gaps and jumps as injected
  assert.equal(stand?.abgriff?.luecken, eingespritzt.ueberlauf, `tap gaps ${stand?.abgriff?.luecken}, injected overruns ${eingespritzt.ueberlauf}`);
  assert.equal(stand?.abgriff?.spruenge, eingespritzt.absturz, `tap jumps ${stand?.abgriff?.spruenge}, injected crashes ${eingespritzt.absturz}`);
  assert.equal(beobachtung.warteEpisoden, eingespritzt.stopp, `waiting episodes of the tap ${beobachtung.warteEpisoden}, injected stops ${eingespritzt.stopp}`);
  assert.equal(beobachtung.zielWarteEpisoden, eingespritzt.stopp,
    `waiting episodes of the target ${beobachtung.zielWarteEpisoden}, injected stops ${eingespritzt.stopp}`);
  assert.equal(stand?.ziele?.test?.abbrueche, 0, 'a dropout was counted: restarts of the core and the overrun must not drop the connection');
  assert.equal(hoerer.stalls.length, eingespritzt.ueberlauf, `stalls of the byte stream ${hoerer.stalls.length}: ${JSON.stringify(hoerer.stalls)}`);

  // What the listener heard, as disturbances of the tone in the order of the run: one per injection, none besides. A restart of the core
  // leaves a silent run (a deliberate stop: as long as the wait; a crash may be shorter than the checker's 100 ms) and a few unsettled blocks.
  // The overrun is no silence but one phase step: the frames the tap reported lost, taken modulo the tone period.
  assert.equal(stoerungen.length, einspritzLog.length,
    `disturbances heard ${stoerungen.length}, injected ${einspritzLog.length}: ${JSON.stringify(stoerungen)}`);
  einspritzLog.forEach((e, n) => {
    const g = stoerungen[n];
    if (e.art === 'stopp') {
      assert.ok(g.stille_s >= 0.6 * WARTE_S, `disturbance ${n} (stop): silence ${g.stille_s} s heard, the studio was away ${WARTE_S} s: ${JSON.stringify(g)}`);
    } else if (e.art === 'ueberlauf') {
      const erwartet = erwarteterSprung(e.verloren, PERIODE);
      assert.equal(g.stille_s, 0, `disturbance ${n} (overrun) has silence: ${JSON.stringify(g)}`);
      if (Math.abs(erwartet) >= 0.5) assert.ok(g.spruenge >= 1, `disturbance ${n} (overrun): no phase jump heard, expected ${erwartet.toFixed(2)} rad`);
      assert.ok(Math.abs(wickle(g.rad_summe - erwartet)) < 0.5,
        `disturbance ${n} (overrun): heard ${g.rad_summe} rad, expected ${erwartet.toFixed(3)} rad for ${e.verloren} lost frames`);
    }
  });
});
