// strudel-clip: the child process layer (areas/proj/pattern_run.ts) and its use by the session. The server thread must never wait for a pattern:
// a pattern that crashes the child, runs out of memory or never ends is a cached refusal with a plain text, and the event loop keeps beating.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { vorlauf, ausCache, uebersetzeAusCache, pruefeAntwort, vergiss, messung, netzsperre, MUSTER_KINDER_MAX, MUSTER_RSS_MAX_KB, MUSTER_ZEITLIMIT_MS, MUSTER_WAND_MS } from '../areas/proj/pattern_run.ts';
import { sitzung } from './support/proj_context.mjs';

// longest gap between two beats of a 5 ms timer while f runs, in ms: how long the event loop stood still
async function stillstand(f) {
  let letzter = performance.now(), max = 0;
  const uhr = setInterval(() => { const jetzt = performance.now(); max = Math.max(max, jetzt - letzter); letzter = jetzt; }, 5);
  try { await f(); } finally { clearInterval(uhr); }
  return Math.max(max, performance.now() - letzter);
}
// The event loop may pause briefly under a loaded test machine (the fresh container build saw 53 ms while a 3 GB
// child was killed); compiling a pattern in the server itself would stall it for seconds, which this bound still catches.
const STILL_MAX_MS = 100;
const frage = (code, takte = null) => ({ code, takte });
const kein_v8 = (text) => assert.ok(!/node::|v8::|0x[0-9a-f]{6}|Native stack|\[node\]/.test(text), `no V8 crash line in: ${text}`);

test('crash by memory (a density spike in the third bar, past the cheap pre-check): the loop beats, the answer is a plain cached refusal', async () => {
  vergiss();
  const a = frage('s("<bd bd bd bd*1000000>")', 4);
  const still = await stillstand(() => vorlauf([a]));
  const r = uebersetzeAusCache(a);
  assert.equal(r.ok, false); assert.equal(r.grund, 'muster_zu_gross'); kein_v8(r.fehler);
  assert.ok(still < STILL_MAX_MS, `event loop stood still for ${still.toFixed(1)} ms`);
  const t0 = performance.now();
  assert.deepEqual(uebersetzeAusCache(a), r, 'the second ask is the cached answer');
  assert.ok(performance.now() - t0 < 5);
});

test('crash without an answer (process.exit): cached, plain text, loop free', async () => {
  vergiss();
  const a = frage('(process.exit(3), s("bd"))');
  const still = await stillstand(() => vorlauf([a]));
  const r = uebersetzeAusCache(a);
  assert.equal(r.grund, 'muster_fehler'); assert.match(r.fehler, /stopped without an answer/); kein_v8(r.fehler);
  assert.ok(still < STILL_MAX_MS, `${still} ms`);
  assert.deepEqual(ausCache(a), r);
});

test('a pattern that never ends: time limit after 5 s, cached, loop free', { timeout: 20000 }, async () => {
  vergiss();
  const a = frage('(() => { while (true) {} })()');
  const still = await stillstand(() => vorlauf([a]));
  const r = uebersetzeAusCache(a);
  assert.equal(r.grund, 'muster_zeitlimit'); assert.match(r.fehler, new RegExp(`${MUSTER_ZEITLIMIT_MS / 1000} s`));
  assert.ok(still < STILL_MAX_MS, `${still} ms`);
});

// The limit counts the processor time of the child, not the wall clock: a child that is starved by a loaded machine (CI: 3.7 to 5 s of wall clock for 0.35 s of CPU)
// is no runaway pattern, and its refusal would stay in the cache for every later ask. A blocking wait costs wall clock and almost no CPU.
test('a pattern that waits 5.6 s without using the processor is not over the time limit (the limit is processor time)', { timeout: 30000 }, async () => {
  vergiss();
  const a = frage('(Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5600), s("bd"))');
  const t0 = performance.now();
  await vorlauf([a]);
  const r = uebersetzeAusCache(a);
  assert.ok(performance.now() - t0 > MUSTER_ZEITLIMIT_MS, 'the wall clock ran past the limit');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(messung.cpuMaxMs > 0 && messung.cpuMaxMs < MUSTER_ZEITLIMIT_MS / 2, `the watcher saw ${messung.cpuMaxMs} ms of processor time`);
});

test('a pattern that blocks for ever is killed at the wall clock ceiling (MUSTER_WAND_MS, here 1.5 s), the answer is the time limit', { timeout: 20000 }, async () => {
  vergiss();
  assert.ok(MUSTER_WAND_MS >= 4 * MUSTER_ZEITLIMIT_MS, 'the ceiling sits far above the processor limit');
  process.env.MUSTER_WAND_MS = '1500';
  try {
    const a = frage('(Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0), s("bd"))');
    const t0 = performance.now();
    await vorlauf([a]);
    const dauer = performance.now() - t0;
    assert.equal(uebersetzeAusCache(a).grund, 'muster_zeitlimit');
    assert.ok(dauer >= 1400 && dauer < MUSTER_ZEITLIMIT_MS, `${dauer} ms`);
  } finally { delete process.env.MUSTER_WAND_MS; }
});

test('memory outside the heap (a 3 GB buffer) is killed by the RSS watcher far below 3 GB', { timeout: 20000 }, async () => {
  vergiss();
  const a = frage('(new Uint8Array(3e9).fill(7), s("bd"))');
  const t0 = performance.now();
  const still = await stillstand(() => vorlauf([a]));
  const r = uebersetzeAusCache(a);
  assert.equal(r.grund, 'muster_zu_gross'); assert.match(r.fehler, /memory/);
  assert.ok(messung.spitzeKB > MUSTER_RSS_MAX_KB * 0.5, `the watcher saw ${messung.spitzeKB} kB`);
  assert.ok(messung.spitzeKB < 1.3 * 1024 * 1024, `peak RSS seen ${Math.round(messung.spitzeKB / 1024)} MB (limit ${Math.round(MUSTER_RSS_MAX_KB / 1024)} MB)`);
  assert.ok(performance.now() - t0 < 4000 && still < STILL_MAX_MS, `${performance.now() - t0} ms, loop ${still} ms`);
});

test('the pre-check refuses a dense pattern in the child at once, without the heap running full', async () => {
  vergiss();
  for (const code of ['s("bd*1000000")', 's("bd*5").fast(1e9)']) {
    const t0 = performance.now();
    await vorlauf([frage(code)]);
    const r = uebersetzeAusCache(frage(code));
    assert.equal(r.grund, 'muster_zu_gross', code); assert.match(r.fehler, /more than 20000 events/);
    assert.ok(performance.now() - t0 < 3000, `${code}: ${performance.now() - t0} ms`);
  }
});

test('the child sees none of the server environment', async () => {
  vergiss();
  process.env.MUSTER_TEST_TOKEN = 'geheim';
  try {
    const a = frage('s(process.env.MUSTER_TEST_TOKEN === undefined && process.env.HOME === undefined ? "bd" : "hh")');
    await vorlauf([a]);
    const r = uebersetzeAusCache(a);
    assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.ereignisse[0].werte.s, 'bd');
  } finally { delete process.env.MUSTER_TEST_TOKEN; }
});

test('at most MUSTER_KINDER_MAX children at a time; the rest waits; the same pattern asked twice runs once', { timeout: 30000 }, async () => {
  vergiss();
  const langsam = (i) => frage(`(() => { const t = Date.now(); while (Date.now() - t < 400) {} return s("bd:${i}"); })()`);
  const alle = [0, 1, 2, 3, 4, 5].map(langsam);
  const t0 = performance.now();
  await vorlauf([...alle, alle[0], alle[1]]);
  const dauer = performance.now() - t0;
  assert.equal(messung.kinderMax, MUSTER_KINDER_MAX, 'never more than the cap alive at once');
  assert.ok(dauer >= 3 * 400 * 0.9, `6 children of 0.4 s with 2 at a time take at least 1.2 s: ${dauer}`);
  assert.ok(alle.every((a) => ausCache(a)?.ok === true));
});

test('a miss in the cache is a refusal, not a process: the synchronous side never starts anything', () => {
  vergiss();
  const r = uebersetzeAusCache(frage('s("hh*3")'));
  assert.equal(r.ok, false); assert.equal(r.grund, 'muster_nicht_verfuegbar');
});

test('the answer of the child is checked: werte null, a string where a number belongs, too many events are refused', () => {
  const gut = { ok: true, takte: 1, laenge_beats: 4, loop_beats: null, periode_takte: 1, stetig: [], komplex: [], hinweise: [],
    ereignisse: [{ beat: 0, laenge: 1, ton: 36, werte: { s: 'bd' } }] };
  assert.ok(pruefeAntwort(gut));
  const mit = (e) => ({ ...gut, ereignisse: [{ ...gut.ereignisse[0], ...e }] });
  assert.equal(pruefeAntwort(mit({ werte: null })), null);
  assert.equal(pruefeAntwort(mit({ beat: '0' })), null);
  assert.equal(pruefeAntwort(mit({ werte: { x: {} } })), null);
  assert.equal(pruefeAntwort({ ...gut, takte: NaN }), null);
  assert.equal(pruefeAntwort({ ...gut, ereignisse: new Array(20001).fill(gut.ereignisse[0]) }), null);
  assert.equal(pruefeAntwort(null), null);
});

// --- through the session --------------------------------------------------------------------------------------------------------------------------
const fehlerVon = async (p) => { try { await p; } catch (e) { return e; } return null; };
async function mitRb(t) {
  const { s, k } = sitzung(t);
  await s.neu('M', 'andreas');
  await s.aendern({ rev: 0, label: 'Track', befehle: [{ befehl: 'spur_neu', art: 'instrument', geraet: { art: 'intern', name: 'rb338' } }] }, 'andreas');
  return { s, k };
}

test('session: a crashing pattern is a 400 muster_zu_gross, the loop stays free during the call, the second call answers at once', { timeout: 30000 }, async (t) => {
  vergiss();
  const { s } = await mitRb(t);
  const befehl = { befehl: 'clip_aus_muster', spur_id: 's1', start_beat: 0, takte: 4, code: 'note("<c3 c3 c3 c3*1000000>")' };
  let e;
  const still = await stillstand(async () => { e = await fehlerVon(s.aendern({ rev: 1, label: 'p', befehle: [befehl] }, 'andreas')); });
  assert.equal(e?.grund ?? e?.fehler, 'muster_zu_gross', String(e)); kein_v8(String(e?.detail ?? e?.extra?.detail ?? ''));
  assert.ok(still < STILL_MAX_MS, `the event loop stood still for ${still.toFixed(1)} ms`);
  const t0 = performance.now();
  const e2 = await fehlerVon(s.aendern({ rev: 1, label: 'p', befehle: [befehl] }, 'andreas'));
  assert.equal(e2?.grund ?? e2?.fehler, 'muster_zu_gross');
  assert.ok(performance.now() - t0 < 500, `the second call took ${performance.now() - t0} ms (cached)`);
  assert.equal(s.aktuell().j.projekt.rev, 1, 'nothing was created');
});

test('session: a pattern for a clip that an earlier command of the same list makes (its length is only known in the run) is found by the dry run', async (t) => {
  vergiss();
  const { s } = await mitRb(t);
  const r = await s.aendern({ rev: 1, label: 'zwei', befehle: [
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 0, laenge_beats: 8 },
    { befehl: 'clip_aus_muster', clip_id: 'c1', code: 'note("c3 e3")' }] }, 'andreas');
  assert.equal(r.code, 200);
  const clip = r.j.projekt.spuren[0].clips[0];
  assert.equal(clip.laenge_beats, 8); assert.equal(clip.muster.code, 'note("c3 e3")');
  assert.equal(r.j.muster[0].takte, 2);
});

test('session: more than 8 clip_aus_muster in one call are refused before any child starts', async (t) => {
  vergiss();
  const { s } = await mitRb(t);
  const befehle = Array.from({ length: 9 }, (_, i) => ({ befehl: 'clip_aus_muster', spur_id: 's1', start_beat: i * 4, code: `note("c${i % 5}")` }));
  const e = await fehlerVon(s.aendern({ rev: 1, label: 'viele', befehle }, 'andreas'));
  assert.deepEqual([e?.code, e?.fehler], [400, 'argument_ungueltig']);
  assert.equal(messung.kinderMax, 0, 'no child was started');
});

test('the child has no network: a pattern that imports node:net and connects to the studio side reaches nothing', { timeout: 20000 }, async (t) => {
  if (!netzsperre()) return t.skip('no usable bwrap on this machine (the child runs without the network lock)');
  vergiss();
  let gesehen = 0;
  const srv = net.createServer((c) => { gesehen += 1; c.destroy(); });
  await new Promise((f) => srv.listen(0, '127.0.0.1', f));
  try {
    const a = frage(`(import("node:net").then((n) => { const c = n.connect(${srv.address().port}, "127.0.0.1"); c.on("error", () => {}); }), s("bd"))`);
    await vorlauf([a]);
    await new Promise((f) => setTimeout(f, 300));
    const r = uebersetzeAusCache(a);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(gesehen, 0, 'the listener on 127.0.0.1 of the server side must not see the child');
  } finally { srv.close(); }
});

test('negative control of the network test: a child WITHOUT the lock does reach the listener (so the test can see a leak)', { timeout: 20000 }, async () => {
  const { spawn } = await import('node:child_process');
  let gesehen = 0;
  const srv = net.createServer((c) => { gesehen += 1; c.destroy(); });
  await new Promise((f) => srv.listen(0, '127.0.0.1', f));
  try {
    const k = spawn(process.execPath, ['--input-type=module', '-e', `const n = await import("node:net"); const c = n.connect(${srv.address().port}, "127.0.0.1"); c.on("error", () => {}); await new Promise((f) => c.on("close", f));`], { stdio: 'ignore' });
    await new Promise((f) => k.on('close', f));
    assert.ok(gesehen >= 1);
  } finally { srv.close(); }
});
