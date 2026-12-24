// The sound map of the media library (GET /klaenge/karte) is two aggregations over the whole library, about 2.7 s of CPU on a
// 338 MB library. On the event loop that stopped every other answer of the page server, so it runs in a worker thread, one run at
// a time, cached per library state. Pure library tests, no server; the route is covered in media_library.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Mediathek } from '../media_library.ts';
import { baueMediathek, sha, HOST } from './fixtures/hardening/media_library_db.mjs';
import { tmpDir } from './fixtures/hardening/mutant.mjs';

const klang = (n) => ({ n, werk: null, felder: { typ: 'oneshot', pack: 'Upright' }, pfad: `/nix/da/${n}.wav` });
const library = (t, n = 3, opt) => baueMediathek(tmpDir(t), Array.from({ length: n }, (_, i) => klang(i + 1)), opt);

// a writer run: one more sound, then a new mtime (the file system clock is coarser than two statements of a test)
let spaeter = 0;
function addSound(datei, n) {
  const db = new DatabaseSync(datei);
  db.prepare('INSERT INTO objekt(inhalt_sha256, dauer_s) VALUES (?,1)').run(sha(n));
  db.prepare('INSERT INTO angabe(inhalt_sha256, feld, wert, quelle, erhoben_am) VALUES (?,?,?,?,?)').run(sha(n), 'typ', 'oneshot', 'tag', '2026-01-01');
  db.prepare('INSERT INTO fundort(host, pfad, inhalt_sha256, erreichbar) VALUES (?,?,?,1)').run(HOST, `/nix/da/${n}.wav`, sha(n));
  db.close();
  const am = new Date(Date.now() + (spaeter += 5000));
  fs.utimesSync(datei, am, am);
}

test('library state: an empty -wal beside the database does not count, one with frames does', (t) => {
  const datei = library(t);
  const m = new Mediathek(datei);
  const ohne = m.stand();
  const am = new Date(Date.now() + 60_000);
  fs.writeFileSync(`${datei}-wal`, ''); fs.utimesSync(`${datei}-wal`, am, am);
  assert.equal(m.stand(), ohne, 'an empty -wal holds no change');
  fs.writeFileSync(`${datei}-wal`, 'frames'); fs.utimesSync(`${datei}-wal`, am, am);
  assert.equal(m.stand(), fs.statSync(`${datei}-wal`).mtimeMs, 'a writer writes through the -wal');
});

test('library state: reading a library in WAL mode after a writer run does not change it', (t) => {
  const datei = library(t, 3, { wal: true });
  assert.ok(!fs.existsSync(`${datei}-wal`), 'as after a writer run: checkpointed, no -wal beside it');
  const am = new Date(Date.now() - 60_000);
  fs.utimesSync(datei, am, am);
  const m = new Mediathek(datei);
  const vorher = m.stand();
  m.karte();
  assert.ok(fs.existsSync(`${datei}-wal`), 'the read-only open itself creates the -wal');
  assert.equal(m.stand(), vorher);
});

test('sound map: computed off the calling thread, same answer as karte()', async (t) => {
  const datei = library(t);
  const soll = new Mediathek(datei).karte();
  const karte = t.mock.method(Mediathek.prototype, 'karte', () => { throw new Error('karte() ran on the calling thread'); });
  assert.deepEqual(await new Mediathek(datei).karteImHintergrund(), soll);
  assert.equal(karte.mock.callCount(), 0);
});

test('sound map: one run for callers that wait together, cached while the library stays the same', async (t) => {
  const m = new Mediathek(library(t));
  const [a, b] = await Promise.all([m.karteImHintergrund(), m.karteImHintergrund()]);
  assert.equal(a, b, 'the second caller joins the run');
  assert.equal(await m.karteImHintergrund(), a, 'cached');
});

test('sound map: a call after a write gets the new numbers, also while an older run is still busy', async (t) => {
  const datei = library(t);
  const m = new Mediathek(datei);
  const alt = m.karteImHintergrund();
  addSound(datei, 50);
  const neu = m.karteImHintergrund();
  addSound(datei, 51);
  const neuer = m.karteImHintergrund();
  assert.equal((await neu).je_typ.oneshot.gesamt >= 4, true, 'at least the state at its own call');
  assert.equal((await neuer).je_typ.oneshot.gesamt, 5);
  assert.equal((await neu), (await neuer), 'callers that queue behind a running one share the next run');
  assert.ok((await alt).je_typ.oneshot.gesamt >= 3);
  assert.equal((await m.karteImHintergrund()).je_typ.oneshot.gesamt, 5);
});

test('sound map: a failing run rejects with its message and the next call tries again', async (t) => {
  const datei = library(t);
  const heil = fs.readFileSync(datei);
  fs.writeFileSync(datei, 'not a database'.repeat(100));
  const m = new Mediathek(datei);
  await assert.rejects(m.karteImHintergrund(), /not a database/);
  fs.writeFileSync(datei, heil);
  const am = new Date(Date.now() + 60_000); fs.utimesSync(datei, am, am);
  assert.equal((await m.karteImHintergrund()).je_typ.oneshot.gesamt, 3);
});

test('sound map: a missing library rejects like karte()', async (t) => {
  const m = new Mediathek(path.join(tmpDir(t), 'none.sqlite'));
  await assert.rejects(m.karteImHintergrund(), (e) => e.code === 503 && e.fehler === 'mediathek_fehlt');
});
