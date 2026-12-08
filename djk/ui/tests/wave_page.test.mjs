// Command line of one page waveform (vorbereitung task 7c): node wave_page.ts --datei P --sha S [--cache DIR] [--python P] [--dauer S].
// Real run: a generated tone (ffmpeg sine) goes through the real decoder and waveform.py. The page route is checked with a counting stub:
// a WelleCache built like the server's finds the finished file and starts neither a decoder nor a calculator.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { WelleCache, dateiQuelle } from '../wave_cache.ts';

const SKRIPT = path.resolve(import.meta.dirname, '..', 'wave_page.ts');
const SHA = 'ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12';

function tmp(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'welle-seite-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
// a 3 s tone in a folder whose name has an umlaut, a space, an apostrophe and a hash (no shell anywhere)
function ton(d) {
  const ordner = path.join(d, "Müller's Ordner #1");
  fs.mkdirSync(ordner, { recursive: true });
  const datei = path.join(ordner, 'ton ä.wav');
  const r = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=3', '-ar', '48000', datei], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return datei;
}
function lauf(args, env = {}) {
  return spawnSync(process.execPath, [SKRIPT, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
}
const python = process.env.CYPHERDJ_PYTHON || 'python3';

test('writes datei-v2-<sha>.welle with the page format and leaves no temp file', (t) => {
  const d = tmp(t), datei = ton(d), cache = path.join(d, 'cache');
  const r = lauf(['--datei', datei, '--sha', SHA, '--cache', cache, '--python', python]);
  assert.equal(r.status, 0, r.stderr);
  const ziel = path.join(cache, `datei-v2-${SHA}.welle`);
  assert.ok(fs.existsSync(ziel), 'cache file exists under the page cache name');
  const b = fs.readFileSync(ziel);
  assert.equal(b.subarray(0, 4).toString('latin1'), 'DJKW');
  assert.equal(b.readUInt32LE(4), 1, 'format version');
  assert.equal(b.readUInt32LE(8), 256, 'hop');
  assert.ok(b.readUInt32LE(12) > 400, 'about 3 s at hop 256 and 48 kHz');
  assert.equal(b.length, 16 + 4 * b.readUInt32LE(12));
  assert.deepEqual(fs.readdirSync(cache).filter((n) => !n.endsWith('.welle')), [], 'no .teil, .neu or other leftovers');
  assert.deepEqual(JSON.parse(r.stdout.trim()), { ziel, neu: true });
});

test('a second call is a no-op: same bytes, same mtime, answer says neu:false', (t) => {
  const d = tmp(t), datei = ton(d), cache = path.join(d, 'cache');
  const a = lauf(['--datei', datei, '--sha', SHA, '--cache', cache, '--python', python]);
  assert.equal(a.status, 0, a.stderr);
  const ziel = path.join(cache, `datei-v2-${SHA}.welle`);
  const vorher = fs.statSync(ziel);
  fs.rmSync(datei);   // even a missing source does not matter once the entry exists: the cache is keyed by content
  const b = lauf(['--datei', datei, '--sha', SHA, '--cache', cache, '--python', python]);
  assert.equal(b.status, 0, b.stderr);
  assert.deepEqual(JSON.parse(b.stdout.trim()), { ziel, neu: false });
  assert.equal(fs.statSync(ziel).mtimeMs, vorher.mtimeMs);
});

test('the page route answers from that cache without computing (counting stub)', async (t) => {
  const d = tmp(t), datei = ton(d), cache = path.join(d, 'cache');
  assert.equal(lauf(['--datei', datei, '--sha', SHA, '--cache', cache, '--python', python]).status, 0);
  const zaehler = path.join(d, 'start.log');
  const stub = path.join(d, 'stub.sh');
  fs.writeFileSync(stub, `echo "$0 $*" >> "${zaehler}"\nexit 1\n`, { mode: 0o755 });
  // the same construction as the server: a WelleCache over the cache folder, the file source of the route (loop_wave.ts)
  const c = new WelleCache(cache, '/bin/sh', stub, undefined, { ffmpeg: ['/bin/sh', stub] });
  const ziel = await c.hole(dateiQuelle(datei, SHA, 3));
  assert.equal(ziel, path.join(cache, `datei-v2-${SHA}.welle`));
  assert.equal(fs.existsSync(zaehler), false, 'neither decoder nor calculator was started');
  // control: another sha is not in the cache, so the stub is asked (and fails): the counter is not vacuous
  await assert.rejects(() => c.hole(dateiQuelle(datei, 'cd'.repeat(32), 3)));
  assert.ok(fs.existsSync(zaehler), 'the stub counts a start for an uncached sha');
});

test('missing source: exit 1, reason on stderr, no cache file', (t) => {
  const d = tmp(t), cache = path.join(d, 'cache');
  const r = lauf(['--datei', path.join(d, 'weg.wav'), '--sha', SHA, '--cache', cache, '--python', python]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /datei_fehlt/);
  assert.deepEqual(fs.existsSync(cache) ? fs.readdirSync(cache) : [], []);
});

test('a file that ffmpeg cannot decode: exit 1, no cache file', (t) => {
  const d = tmp(t), cache = path.join(d, 'cache'), kaputt = path.join(d, 'kaputt.mp3');
  fs.writeFileSync(kaputt, 'this is not audio');
  const r = lauf(['--datei', kaputt, '--sha', SHA, '--cache', cache, '--python', python]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ffmpeg rc/);
  assert.deepEqual(fs.readdirSync(cache).filter((n) => n.endsWith('.welle')), []);
});

test('arguments: missing or unsafe values exit 2 and write nothing', (t) => {
  const d = tmp(t), datei = ton(d), cache = path.join(d, 'cache');
  const schlecht = [
    ['--sha', SHA, '--cache', cache],                                       // no --datei
    ['--datei', datei, '--cache', cache],                                   // no --sha
    ['--datei', datei, '--sha', '../x', '--cache', cache],                  // sha becomes part of a file name
    ['--datei', datei, '--sha', 'ABC', '--cache', cache],                   // not hex of a plausible length
    ['--datei', datei, '--sha', SHA, '--cache', cache, '--dauer', 'x'],     // not a number
    ['--datei', datei, '--sha', SHA, '--cache', cache, '--unbekannt', '1'], // unknown option
  ];
  for (const a of schlecht) {
    const r = lauf(a);
    assert.equal(r.status, 2, `${a.join(' ')}: ${r.stderr}`);
    assert.match(r.stderr, /Aufruf: welle_seite\.ts/);
  }
  assert.equal(fs.existsSync(cache), false, 'a bad call creates nothing');
});

test('default cache folder is the instance cache of the page (test instance: its own /dev/shm folder)', (t) => {
  const d = tmp(t), datei = ton(d);
  const r = lauf(['--datei', datei, '--sha', SHA, '--python', python], { CYPHERDJ_INSTANZ: 'j' });
  t.after(() => fs.rmSync(`/dev/shm/cypherdj-j/welle/datei-v2-${SHA}.welle`, { force: true }));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout.trim()).ziel, `/dev/shm/cypherdj-j/welle/datei-v2-${SHA}.welle`);
});
