// Plan P3-vox task 2: /vox/transkript, /vox/regionen, /vox/woerter, /vox/loop of the page server. The transcript run is a stand-in program (support/vox_mock.mjs)
// that writes a fixed transcript; the loop route runs the real werkstatt.vox_loop on a synthetic WAV (CPU only, no GPU, no model).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stapel } from './support/media_library.mjs';
import { ruf, bis } from './support/proj_stack.mjs';
import { sinusWav } from './support/sinus_wav.mjs';
import { leseLoops, leseLoopQuelle } from '../loops.ts';
import { sha256Datei, worteDatei } from '../sampler/worte.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const ATTRAPPE = path.join(HIER, 'support', 'vox_mock.mjs');

async function aufbau(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vox-route-'));
  const d = { root, loops: path.join(root, 'loops'), module: path.join(root, 'module'), sampler: path.join(root, 'sampler'), bk: path.join(root, 'bk'), lib: path.join(root, 'lib'), prog: path.join(root, 'prog') };
  for (const p of Object.values(d)) if (p !== root) fs.mkdirSync(p);
  fs.copyFileSync(ATTRAPPE, path.join(d.prog, 'vox_mock.mjs'));
  const alt = { bk: process.env.CYPHERDJ_BK_ORDNER, sampler: process.env.CYPHERDJ_SAMPLER };
  process.env.CYPHERDJ_BK_ORDNER = d.bk;
  process.env.CYPHERDJ_SAMPLER = d.sampler;
  t.after(() => {
    for (const [k, v] of [['CYPHERDJ_BK_ORDNER', alt.bk], ['CYPHERDJ_SAMPLER', alt.sampler]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(root, { recursive: true, force: true });
  });
  const wav = path.join(d.lib, 'vocals.wav');
  sinusWav(wav, { hz: 220, sekunden: 6, rate: 48000, kanaele: 1 });
  const s = await stapel(t, { loops: d.loops });
  s.optionen.modulOrdner = d.module;
  s.optionen.samplerOrdner = d.sampler;
  s.optionen.vox = { programm: [process.execPath, path.join(d.prog, 'vox_mock.mjs')], erlaubt: () => [{ name: 'T', pfad: fs.realpathSync(root) }], fristMs: 3000, killMs: 200 };
  const modus = (m) => fs.writeFileSync(path.join(d.prog, 'modus'), m);
  const starts = () => { try { return fs.readFileSync(path.join(d.prog, 'starts.log'), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
  return { ...s, d, wav, modus, starts, post: (p, k, kopf) => ruf(s.url, 'POST', p, k, kopf), hol: (p) => ruf(s.url, 'GET', p) };
}

test('transkript: runs the program once, stores by sha256, the second call comes from the cache (no spawn)', async (t) => {
  const a = await aufbau(t);
  const r = await a.post('/vox/transkript', { pfad: a.wav });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.aus_cache, false);
  assert.equal(r.j.woerter, 5); assert.equal(r.j.zweifel, 1); assert.equal(r.j.regionen, 2); assert.equal(r.j.sprache, 'en');
  assert.match(r.j.text.split('\n')[0], /^vocals\.wav 6 s · en 0\.97 · 5 words \(1 doubtful\) · 2 regions · large-v3 21\.4 s · cache no$/);
  assert.equal(r.j.text.split('\n')[1], '#0  0.45-1.45  1.00s  -14dB  "hold me?"');
  assert.ok(fs.existsSync(worteDatei(sha256Datei(a.wav), a.d.sampler)));
  assert.equal(a.starts().length, 1);
  assert.match(a.starts()[0], /--quelle .*vocals\.wav --aus .*worte\/[0-9a-f]{16}\.json\.lauf$/);
  const r2 = await a.post('/vox/transkript', { pfad: a.wav });
  assert.equal(r2.code, 200); assert.equal(r2.j.aus_cache, true); assert.match(r2.j.text.split('\n')[0], /cache yes$/);
  assert.equal(a.starts().length, 1, 'the cache hit does not spawn');
  const r3 = await a.post('/vox/transkript', { pfad: a.wav, neu: true, sprache: 'de' });
  assert.equal(r3.code, 200); assert.equal(r3.j.aus_cache, false); assert.equal(r3.j.sprache, 'de');
  assert.equal(a.starts().length, 2); assert.match(a.starts()[1], /--sprache de/);
});

test('transkript refusals: path outside the roots, missing file, folder, bad arguments', async (t) => {
  const a = await aufbau(t);
  let r = await a.post('/vox/transkript', { pfad: '/etc/passwd' });
  assert.equal(r.code, 403); assert.equal(r.j.fehler, 'pfad_ausserhalb'); assert.ok(r.j.text);
  r = await a.post('/vox/transkript', { pfad: path.join(a.d.lib, 'nein.wav') });
  assert.equal(r.code, 404); assert.equal(r.j.fehler, 'pfad_fehlt');
  r = await a.post('/vox/transkript', { pfad: a.d.lib });
  assert.equal(r.code, 400); assert.equal(r.j.fehler, 'ist_ordner');
  r = await a.post('/vox/transkript', { pfad: 'relativ.wav' });
  assert.equal(r.code, 400); assert.equal(r.j.fehler, 'argument_ungueltig');
  r = await a.post('/vox/transkript', { pfad: a.wav, sprache: 'Deutsch!' });
  assert.equal(r.code, 400); assert.equal(r.j.fehler, 'argument_ungueltig');
  r = await a.post('/vox/transkript', { pfad: a.wav, unbekannt: 1 });
  assert.equal(r.code, 400); assert.equal(r.j.fehler, 'argument_unbekannt');
  assert.equal(a.starts().length, 0, 'no refusal spawns');
});

test('transkript: the GPU refusal of the program, a crash, and the stop of Cypher', async (t) => {
  const a = await aufbau(t);
  a.modus('gpu');
  let r = await a.post('/vox/transkript', { pfad: a.wav });
  assert.equal(r.code, 409); assert.equal(r.j.fehler, 'gpu_belegt'); assert.match(r.j.text, /GPU/); assert.doesNotMatch(r.j.text, /separation/);
  a.modus('schweigt');
  r = await a.post('/vox/transkript', { pfad: a.wav });
  assert.equal(r.code, 502); assert.equal(r.j.fehler, 'transkript_fehler'); assert.match(r.j.detail, /boom|rc 3/);
  assert.equal(fs.existsSync(worteDatei(sha256Datei(a.wav), a.d.sampler)), false);
  a.modus('ok');
});

test('quelle: a non-audio or oversized file is refused before it is hashed, and hashing does not block the event loop', async (t) => {
  const a = await aufbau(t);
  const txt = path.join(a.d.lib, 'notiz.txt'); fs.writeFileSync(txt, 'not audio');
  let r = await a.post('/vox/transkript', { pfad: txt });
  assert.equal(r.code, 415, JSON.stringify(r.j)); assert.equal(r.j.fehler, 'typ_unbekannt');
  r = await a.hol(`/vox/regionen?pfad=${encodeURIComponent(txt)}`);
  assert.equal(r.code, 415, JSON.stringify(r.j));
  const gross = path.join(a.d.lib, 'riesig.wav'); fs.closeSync(fs.openSync(gross, 'w')); fs.truncateSync(gross, 2 * 2 ** 30 + 1);   // sparse, costs no disk
  const t0 = Date.now();
  r = await a.post('/vox/transkript', { pfad: gross });
  assert.equal(r.code, 413, JSON.stringify(r.j)); assert.equal(r.j.fehler, 'datei_zu_gross');
  assert.ok(Date.now() - t0 < 1000, 'refused by size, not after reading 2 GB');
  assert.equal(a.starts().length, 0, 'no refusal spawns');
  const mittel = path.join(a.d.lib, 'mittel.wav'); fs.closeSync(fs.openSync(mittel, 'w')); fs.truncateSync(mittel, 600 * 2 ** 20);
  let letzte = Date.now(), laengste = 0;
  const uhr = setInterval(() => { const jetzt = Date.now(); laengste = Math.max(laengste, jetzt - letzte); letzte = jetzt; }, 5);
  try { r = await a.hol(`/vox/regionen?pfad=${encodeURIComponent(mittel)}`); } finally { clearInterval(uhr); }
  assert.equal(r.code, 404, JSON.stringify(r.j)); assert.equal(r.j.fehler, 'transkript_fehlt');
  assert.ok(laengste < 120, `the event loop stood still for ${laengste} ms while hashing`);
});

test('transkript: 429 while a run is going on, then the time limit kills the child and answers zeitlimit', async (t) => {
  const a = await aufbau(t);
  a.modus('schlaf');
  const erste = a.post('/vox/transkript', { pfad: a.wav });
  assert.ok(await bis(() => a.starts().length === 1), 'the first run started');
  const r2 = await a.post('/vox/transkript', { pfad: a.wav });
  assert.equal(r2.code, 429); assert.equal(r2.j.fehler, 'vox_laeuft');
  const t0 = Date.now();
  const r = await erste;
  assert.equal(r.code, 504, JSON.stringify(r.j)); assert.equal(r.j.fehler, 'zeitlimit');
  assert.ok(Date.now() - t0 < 6000, 'SIGTERM is ignored by the program: SIGKILL after killMs');
  const pid = Number(a.starts()[0].split(' ')[0]);
  assert.throws(() => process.kill(pid, 0), 'the child is gone');
  a.modus('ok');
  const r3 = await a.post('/vox/transkript', { pfad: a.wav });
  assert.equal(r3.code, 200, 'the slot is free again');
});

test('transkript: a time limit with neu keeps the previous valid transcript and leaves no temp file', async (t) => {
  const a = await aufbau(t);
  const r1 = await a.post('/vox/transkript', { pfad: a.wav });
  assert.equal(r1.code, 200, JSON.stringify(r1.j));
  const datei = worteDatei(sha256Datei(a.wav), a.d.sampler);
  const vorher = fs.readFileSync(datei, 'utf8');
  a.modus('schlaf');
  const r = await a.post('/vox/transkript', { pfad: a.wav, neu: true });
  assert.equal(r.code, 504, JSON.stringify(r.j)); assert.equal(r.j.fehler, 'zeitlimit');
  assert.ok(fs.existsSync(datei), 'the old transcript is still there');
  assert.equal(fs.readFileSync(datei, 'utf8'), vorher, 'and unchanged');
  assert.deepEqual(fs.readdirSync(path.dirname(datei)), [path.basename(datei)], 'no temp file is left');
  a.modus('ok');
  const r3 = await a.post('/vox/transkript', { pfad: a.wav });
  assert.equal(r3.code, 200); assert.equal(r3.j.aus_cache, true, 'the old transcript answers from the cache');
});

test('stopping the server kills a running transcription child at once (no wait for its deadline)', async (t) => {
  const a = await aufbau(t);
  a.optionen.vox.fristMs = 120_000;   // the deadline is far away: only the stop can end the run
  a.modus('schlaf');
  const lauf = a.post('/vox/transkript', { pfad: a.wav });
  assert.ok(await bis(() => a.starts().length === 1), 'the run started');
  const pid = Number(a.starts()[0].split(' ')[0]);
  process.kill(pid, 0);   // alive
  const t0 = Date.now();
  await a.o.stoppe();
  assert.ok(await bis(() => { try { process.kill(pid, 0); return false; } catch { return true; } }), 'the child is gone after stoppe()');
  assert.ok(Date.now() - t0 < 5000);
  await lauf.catch(() => {});
});

test('regionen and woerter: filters, caps, text format, missing transcript', async (t) => {
  const a = await aufbau(t);
  let r = await a.hol(`/vox/regionen?pfad=${encodeURIComponent(a.wav)}`);
  assert.equal(r.code, 404); assert.equal(r.j.fehler, 'transkript_fehlt'); assert.ok(r.j.text);
  assert.equal((await a.post('/vox/transkript', { pfad: a.wav })).code, 200);
  const q = `pfad=${encodeURIComponent(a.wav)}`;
  r = await a.hol(`/vox/regionen?${q}`);
  assert.equal(r.code, 200);
  assert.equal(r.j.text, '#0  0.45-1.45  1.00s  -14dB  "hold me?"\n#1  2.45-3.55  1.10s  -13dB  "through the night"');
  assert.equal(r.j.gesamt, 2); assert.equal(r.j.regionen[0].zweifel, 1);
  r = await a.hol(`/vox/regionen?${q}&suche=NIGHT`);
  assert.equal(r.j.regionen.length, 1); assert.equal(r.j.regionen[0].nr, 1);
  r = await a.hol(`/vox/regionen?${q}&von_s=0&bis_s=2`);
  assert.deepEqual(r.j.regionen.map((x) => x.nr), [0]);
  r = await a.hol(`/vox/regionen?${q}&max=1`);
  assert.equal(r.j.regionen.length, 1); assert.equal(r.j.mehr, true); assert.match(r.j.text, /1 more/);
  r = await a.hol(`/vox/regionen?${q}&von_s=4&bis_s=5`);
  assert.equal(r.j.text, '(no regions)');
  assert.equal((await a.hol(`/vox/regionen?${q}&max=0`)).code, 400);
  const sha = sha256Datei(a.wav);
  assert.equal((await a.hol(`/vox/regionen?sha=${sha}`)).code, 200, 'by sha256 as well');
  assert.equal((await a.hol('/vox/regionen?pfad=/etc/passwd')).j.fehler, 'pfad_ausserhalb');
  assert.equal((await a.hol('/vox/regionen')).j.fehler, 'argument_ungueltig');

  r = await a.hol(`/vox/woerter?${q}&von_s=2.4&bis_s=3.2`);
  assert.equal(r.code, 200);
  assert.equal(r.j.text, '2.50-2.90  through  0.95\n2.90-3.10  the  0.90\n3.10-3.50  night  0.97');
  r = await a.hol(`/vox/woerter?${q}&von_s=0&bis_s=2`);
  assert.equal(r.j.text, '0.50-0.90  hold  0.99\n1.00-1.40  me?  0.40');
  assert.equal((await a.hol(`/vox/woerter?${q}&von_s=4&bis_s=5`)).j.text, '(no words)');
  assert.equal((await a.hol(`/vox/woerter?${q}&von_s=0&bis_s=121`)).code, 400);
  assert.equal((await a.hol(`/vox/woerter?${q}&von_s=0`)).code, 400);
  assert.equal((await a.hol(`/vox/woerter?${q}&von_s=3&bis_s=2`)).code, 400);
});

test('loop: the real vox_loop builds a library loop from a region take and a time take; the loop is loadable and has its words; cut at once', async (t) => {
  const a = await aufbau(t);
  const q = { pfad: a.wav, name: 'hold1', beats: 16, takes: [{ region: 0, takt: 1 }, { von_s: 2.5, bis_s: 3.5, takt: 3 }] };
  let r = await a.post('/vox/loop', q);
  assert.equal(r.code, 404); assert.equal(r.j.fehler, 'transkript_fehlt');
  assert.equal((await a.post('/vox/transkript', { pfad: a.wav })).code, 200);
  r = await a.post('/vox/loop', q);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.loop, 'hold1'); assert.equal(r.j.beats, 16); assert.equal(r.j.takes, 2); assert.equal(r.j.worte, 5);
  assert.match(r.j.text, /^loop hold1 · 16 beats · 2 takes · 5 words/);
  const l = leseLoops(a.d.loops).find((x) => x.name === 'hold1');
  assert.ok(l && l.ladbar, JSON.stringify(l));
  const lq = leseLoopQuelle(a.d.loops, 'hold1');
  assert.equal(lq.frames, 16 * 22500); assert.equal(lq.herkunft.art, 'vox');
  const w = JSON.parse(fs.readFileSync(path.join(a.d.loops, 'hold1', 'worte.json'), 'utf8'));
  assert.equal(w.art, 'loop_worte'); assert.equal(w.woerter[0].wort, 'hold');
  assert.equal(w.woerter[0].von, Math.round((0.5 - 0.42) * 48000), 'the take starts 30 ms before the region (0.45 - 0.03), the word 0.5 s into the file');
  r = await a.post('/vox/loop', q);
  assert.equal(r.code, 409); assert.equal(r.j.fehler, 'loop_vorhanden');
  r = await a.post('/vox/loop', { ...q, name: 'hold2', schneiden: 'raster' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(typeof r.j.schnitt === 'string' && r.j.scheiben > 0, JSON.stringify(r.j));
  assert.match(r.j.text, /cut .* by raster/);
});

test('loop refusals: name, beats, takes, bar out of range, unknown region', async (t) => {
  const a = await aufbau(t);
  assert.equal((await a.post('/vox/transkript', { pfad: a.wav })).code, 200);
  const g = { pfad: a.wav, name: 'x1', beats: 8, takes: [{ region: 0, takt: 1 }] };
  const f = async (z, code, grund) => { const r = await a.post('/vox/loop', { ...g, ...z }); assert.equal(r.code, code, JSON.stringify(r.j)); assert.equal(r.j.fehler, grund); assert.ok(r.j.text); };
  await f({ name: 'Gross Name' }, 400, 'argument_ungueltig');
  await f({ beats: 12 }, 400, 'argument_ungueltig');
  await f({ takes: [] }, 400, 'argument_ungueltig');
  await f({ takes: [{ region: 0, takt: 3 }] }, 400, 'take_ungueltig');
  await f({ takes: [{ region: 9, takt: 1 }] }, 400, 'take_ungueltig');
  await f({ takes: [{ region: 0, takt: 1, dehnen: 3 }] }, 400, 'take_ungueltig');
  await f({ takes: [{ von_s: 2, bis_s: 1, takt: 1 }] }, 400, 'take_ungueltig');
  await f({ takes: [{ region: 0, von_s: 1, bis_s: 2, takt: 1 }] }, 400, 'take_ungueltig');
  await f({ schneiden: 'nix' }, 400, 'argument_ungueltig');
  await f({ pfad: '/etc/passwd' }, 403, 'pfad_ausserhalb');
  assert.deepEqual(leseLoops(a.d.loops), [], 'nothing was built');
});

// Optional, GPU: the real whisper through the route. Runs only with CYPHERDJ_VOX_ECHT_WAV=<a vocal wav under /mnt or home> and more than 5 GB of free GPU memory.
test('real whisper through POST /vox/transkript (optional)', { skip: !process.env.CYPHERDJ_VOX_ECHT_WAV, timeout: 300_000 }, async (t) => {
  const a = await aufbau(t);
  delete a.optionen.vox.programm;
  a.optionen.vox.erlaubt = undefined; delete a.optionen.vox.erlaubt;
  a.optionen.vox.fristMs = 240_000;
  const t0 = Date.now();
  const r = await a.post('/vox/transkript', { pfad: process.env.CYPHERDJ_VOX_ECHT_WAV });
  console.log(`real transcript: ${Date.now() - t0} ms, ${r.code}, ${r.j.text?.split('\n')[0] ?? JSON.stringify(r.j)}`);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(r.j.regionen > 0);
});
