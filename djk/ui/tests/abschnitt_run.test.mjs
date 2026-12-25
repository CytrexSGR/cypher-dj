// AbschnittLauf: the low-priority child that recomputes the sections (track structure task 7), and FIX starting it from the page server.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AbschnittLauf } from '../abschnitt_run.ts';
import { baueBestand } from './support/inventory.mjs';
import { TMP, NIGHTSHIFT, postJson, geladenesDeck } from './server_test_help.mjs';

after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const bis = async (f, ms = 8000) => { const t0 = Date.now(); for (;;) { const r = f(); if (r) return r; if (Date.now() - t0 > ms) assert.fail('condition not met'); await warte(20); } };

// A stand-in module: it appends `<mid> <cwd> <bestand> <nice>` to a spool file, waits as long as a file `halt` exists, then exits with the code in `rc` (default 0).
function attrappe(t) {
  const d = fs.mkdtempSync(path.join(TMP, 'djk-al-'));
  fs.mkdirSync(path.join(d, 'attrappe'));
  fs.writeFileSync(path.join(d, 'attrappe', '__init__.py'), '');
  fs.writeFileSync(path.join(d, 'attrappe', 'standin.py'), [
    'import argparse, os, time',
    'ap = argparse.ArgumentParser()',
    'ap.add_argument("--material", required=True)',
    'ap.add_argument("--bestand", required=True)',
    'a = ap.parse_args()',
    'spool = os.environ.get("SPOOL", "spool.txt")',
    'open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "start.txt"), "a").write(f"{a.material} {os.getcwd()} {a.bestand} {os.nice(0)}\\n")',
    'halt = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "halt")',
    'while os.path.exists(halt): time.sleep(0.02)',
    'rcf = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "rc")',
    'raise SystemExit(int(open(rcf).read()) if os.path.exists(rcf) else 0)',
  ].join('\n'));
  const starts = () => { try { return fs.readFileSync(path.join(d, 'start.txt'), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
  return { d, starts, halt: (an) => (an ? fs.writeFileSync(path.join(d, 'halt'), '') : fs.rmSync(path.join(d, 'halt'), { force: true })) };
}

test('AbschnittLauf: one child with nice 19, the material and the bestand as arguments, cwd the workshop folder', async (t) => {
  const a = attrappe(t), log = [];
  const l = new AbschnittLauf({ python: 'python3', cwd: a.d, bestand: '/b/est', modul: 'attrappe.standin', log: (z) => log.push(z) });
  t.after(() => l.stoppe());
  l.starte('0123456789abcdef');
  await bis(() => a.starts().length === 1);
  const [mid, cwd, bestand, nice] = a.starts()[0].split(' ');
  assert.equal(mid, '0123456789abcdef'); assert.equal(cwd, fs.realpathSync(a.d)); assert.equal(bestand, '/b/est'); assert.equal(nice, '19');
  await warte(300);
  assert.deepEqual(log, [], 'a good run logs nothing');
});

test('AbschnittLauf: one run per material, a second request while it runs runs once after it, at most one child overall', async (t) => {
  const a = attrappe(t);
  const l = new AbschnittLauf({ python: 'python3', cwd: a.d, bestand: a.d, modul: 'attrappe.standin' });
  t.after(() => { a.halt(false); l.stoppe(); });
  a.halt(true);
  l.starte('aaaaaaaaaaaaaaaa');
  await bis(() => a.starts().length === 1);
  l.starte('aaaaaaaaaaaaaaaa'); l.starte('aaaaaaaaaaaaaaaa'); l.starte('bbbbbbbbbbbbbbbb'); l.starte('bbbbbbbbbbbbbbbb');
  await warte(300);
  assert.equal(a.starts().length, 1, 'nothing else runs while the child runs');
  a.halt(false);
  await bis(() => a.starts().length === 3);
  await warte(500);
  assert.deepEqual(a.starts().map((z) => z.split(' ')[0]), ['aaaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb'], 'the repeated request ran once, after the first run, in order of asking');
});

test('AbschnittLauf: a failing child logs one abschnitte_neu line and nothing else happens', async (t) => {
  const a = attrappe(t), log = [];
  fs.writeFileSync(path.join(a.d, 'rc'), '3');
  const l = new AbschnittLauf({ python: 'python3', cwd: a.d, bestand: a.d, modul: 'attrappe.standin', log: (z) => log.push(z) });
  t.after(() => l.stoppe());
  l.starte('cccccccccccccccc');
  await bis(() => log.length === 1);
  assert.deepEqual(log, [{ typ: 'abschnitte_neu', material_id: 'cccccccccccccccc', status: 'fehler', rc: 3 }]);
  fs.rmSync(path.join(a.d, 'rc'));
  l.starte('cccccccccccccccc');   // the failure left no stuck state: it runs again
  await bis(() => a.starts().length === 2);
});

test('AbschnittLauf: a child that cannot start logs fehler', async (t) => {
  const log = [];
  const l = new AbschnittLauf({ python: 'python3', cwd: '/nonexistent-cwd-for-test', bestand: '/x', log: (z) => log.push(z) });
  t.after(() => l.stoppe());
  l.starte('dddddddddddddddd');
  await bis(() => log.length === 1);
  assert.equal(log[0].status, 'fehler');
});

test('FIX with whole beats starts exactly one run for the material; a fine offset alone starts none', async (t) => {
  const dir = fs.mkdtempSync(path.join(TMP, 'djk-grideins-'));
  baueBestand(dir, [{ material_id: NIGHTSHIFT, titel: 'nightshift', frames: 48000 * 100 }]);
  const ro = fs.mkdtempSync(path.join(TMP, 'djk-raster-'));
  const { o, url } = await geladenesDeck(t, { rasterOrdner: ro, bestand: dir });
  const a = attrappe(t);
  o.abschnittLauf = new AbschnittLauf({ python: 'python3', cwd: a.d, bestand: dir, modul: 'attrappe.standin' });   // the server's own child is replaced by the stand-in
  t.after(() => o.abschnittLauf.stoppe());
  await postJson(url, '/deck/raster', { deck: 1, versatz_frames: 480 });   // 10 ms: no correction line, no run
  assert.equal((await postJson(url, '/deck/raster/fix', { deck: 1 })).code, 200);
  await warte(400);
  assert.deepEqual(a.starts(), []);
  await postJson(url, '/deck/raster', { deck: 1, versatz_frames: -45480 });   // -2 beats and 10 ms
  assert.equal((await postJson(url, '/deck/raster/fix', { deck: 1 })).code, 200);
  await bis(() => a.starts().length === 1);
  await warte(500);
  assert.equal(a.starts().length, 1);
  assert.equal(a.starts()[0].split(' ')[0], NIGHTSHIFT);
  assert.equal(a.starts()[0].split(' ')[2], dir);
});

// Bar one set by hand reaches the content store: that is what the CDJ stick and a new warp read.
async function mitKarte(t) {
  const dir = fs.mkdtempSync(path.join(TMP, 'djk-einsstore-'));
  baueBestand(dir, [{ material_id: NIGHTSHIFT, titel: 'nightshift', frames: 48000 * 100 }]);
  const sha = NIGHTSHIFT + 'ab'.repeat(24);
  fs.writeFileSync(path.join(dir, NIGHTSHIFT, 'material.json'), JSON.stringify({ schema: 1, material_id: NIGHTSHIFT,
    quelle: { sha256: sha, dauer_s: 100, sr: 48000, kanaele: 2 }, raster: { erste_eins_quell_beat: 0 },
    tempo_karte_quelle: Array.from({ length: 64 }, (_, i) => [0.5 + i * 0.5, i]) }));
  const inhalt = fs.mkdtempSync(path.join(TMP, 'djk-inhalt-'));
  const alt = process.env.CYPHERDJ_INHALT;
  process.env.CYPHERDJ_INHALT = inhalt;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_INHALT; else process.env.CYPHERDJ_INHALT = alt; });
  const ro = fs.mkdtempSync(path.join(TMP, 'djk-raster-'));
  const { o, url } = await geladenesDeck(t, { rasterOrdner: ro, bestand: dir });
  const a = attrappe(t);
  o.abschnittLauf = new AbschnittLauf({ python: 'python3', cwd: a.d, bestand: dir, modul: 'attrappe.standin' });
  t.after(() => o.abschnittLauf.stoppe());
  const datei = path.join(inhalt, sha.slice(0, 2), sha, 'beats.korrektur.json');
  return { dir, sha, o, url, datei };
}

test('FIX with whole beats writes the new bar one into the content store', async (t) => {
  const { url, datei } = await mitKarte(t);
  await postJson(url, '/deck/raster', { deck: 1, versatz_frames: -45480 });
  assert.equal((await postJson(url, '/deck/raster/fix', { deck: 1 })).code, 200);
  await bis(() => fs.existsSync(datei), 60000);
  assert.equal(JSON.parse(fs.readFileSync(datei, 'utf8')).stuecke[0].von, 'andreas');
});

test('Set 1.1.1 Here writes the new bar one into the content store', async (t) => {
  const { o, dir, sha, datei } = await mitKarte(t);
  fs.mkdirSync(path.join(dir, sha.slice(0, 16), 'fassungen', '128000_r1'), { recursive: true });
  o.proj.sitzung.bestand = dir;   // a test instance has none of its own
  const projekt = { spuren: [{ clips: [{ id: 'c1', art: 'audio', quelle: { sha256: sha } }] }] };
  const h = o.proj.sitzung.einsRueckweg({ projekt }, [{ befehl: 'eins_hier', clip_id: 'c1', quell_s: 3 }], 'andreas');
  assert.deepEqual(h, [{ index: 0, hinweis: 'eins_gemeldet' }]);
  await bis(() => fs.existsSync(datei), 60000);
});
