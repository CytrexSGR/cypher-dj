// Stick reader and health (plan task 18): the reader over the stage-1 stick of the synthetic fixture and over damaged copies of it. Everything is
// built from generated audio in temp folders; the reference stick is only read, and only when CYPHERDJ_CDJ_REFERENZ names it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { baueFixtur, mitCues } from './fixtur.ts';
import { laufe } from '../export_main.ts';
import { liesStick } from '../read.ts';
import { liesExport } from '../pdb/leser.ts';
import { schreibeExportPdb } from '../pdb/writer.ts';
import { baueSatz } from '../source.ts';
import { schreibeMarke, liesMarke } from '../stick.ts';
import { CdjFehler, GRUND_TEXT } from '../reasons.ts';

const HIER = path.dirname(new URL(import.meta.url).pathname);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-lesen-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const neuerOrdner = (name) => { const p = path.join(tmp, name); fs.mkdirSync(p, { recursive: true }); return p; };

const fixtur = await baueFixtur(neuerOrdner('quelle'));
const lauf = (ziel, z = fixtur, extra = []) =>
  laufe(['--ordner', ziel, '--cache', path.join(tmp, 'cache'), '--datum', '2026-01-02', '--liste', fixtur.liste, ...extra], z);

const PLAIN = neuerOrdner('stick-plain');
await lauf(PLAIN);
const MIT_CUES = neuerOrdner('stick-cues');
await lauf(MIT_CUES, mitCues(fixtur, true), ['--memory-cues']);

/** A private copy of the plain stick for a test that damages it. */
let nr = 0;
function kopie(von = PLAIN) {
  const ziel = path.join(tmp, `kopie-${nr++}`);
  fs.cpSync(von, ziel, { recursive: true });
  return ziel;
}
const pdbPfad = (w) => path.join(w, 'PIONEER', 'rekordbox', 'export.pdb');
/** Path, size and mtime of every entry below a folder: what a read must leave unchanged. */
function abbild(w) {
  const aus = [];
  const geh = (rel) => {
    for (const e of fs.readdirSync(path.join(w, rel), { withFileTypes: true })) {
      const r = path.join(rel, e.name);
      const st = fs.lstatSync(path.join(w, r));
      aus.push(`${r}|${st.size}|${st.mtimeMs}`);
      if (e.isDirectory()) geh(r);
    }
  };
  geh('');
  return aus.sort();
}
const ordnerVon = (t) => path.posix.dirname(t.anlz);
const nachTitel = (r) => new Map(r.tracks.map((t) => [t.titel, t]));

// ---------------------------------------------------------------- the healthy stick

test('a healthy stick: six tracks, every one healthy with the tag fields of the database, no orphans, ours', () => {
  const r = liesStick(PLAIN);
  assert.equal(r.tracks.length, 6);
  assert.equal(r.fremd, false);
  assert.deepEqual(r.waisen, { anlz: [], audio: [] });
  for (const t of r.tracks) {
    assert.deepEqual(t.gesund, { audio: true, anlz: true }, `track ${t.id}`);
    assert.ok(t.pfad.startsWith('/Contents/'), t.pfad);
    assert.ok(t.anlz.endsWith('/ANLZ0000.DAT'), t.anlz);
    assert.ok(fs.statSync(path.join(PLAIN, t.pfad)).isFile());
    assert.ok(fs.statSync(path.join(PLAIN, t.anlz)).isFile());
    assert.equal(t.bpm, 120);
    assert.equal(t.tonart, '8A');
    assert.equal(t.raster, true, 'a grid is written');
    assert.equal(t.welle, true, 'a preview waveform is written');
    assert.equal(t.cues, 0, 'the plain fixture has no cues');
  }
  const db = liesExport(fs.readFileSync(pdbPfad(PLAIN)));
  assert.deepEqual(r.tracks.map((t) => t.id).sort((a, b) => a - b), db.tracks.map((t) => t.id).sort((a, b) => a - b));
  assert.deepEqual(r.tracks.map((t) => t.titel), db.tracks.map((t) => t.titel), 'row order of the database');
  assert.deepEqual(r.listen, db.listen, 'the tree is the one of the database');
  assert.equal(r.listen.length, 1);
  assert.equal(r.listen[0].tracks.length, 6);
});

test('cues are counted from the .DAT: every count equals the PCPT entries of the raw bytes, the cue track holds eight hot cues and more', () => {
  const r = liesStick(MIT_CUES);
  const roh = (t) => {
    const b = fs.readFileSync(path.join(MIT_CUES, t.anlz));
    let n = 0;
    for (let i = b.indexOf('PCPT', 0, 'latin1'); i >= 0; i = b.indexOf('PCPT', i + 4, 'latin1')) n++;
    return n;
  };
  for (const t of r.tracks) {
    assert.equal(t.cues, roh(t), `track ${t.id}`);
    assert.deepEqual(t.gesund, { audio: true, anlz: true });
  }
  const meiste = r.tracks.reduce((m, t) => (t.cues > m.cues ? t : m));
  assert.ok(meiste.cues >= 8 + 3, `hot 8 + memory >= 3, got ${meiste.cues}`);
  assert.equal(r.tracks.filter((t) => t.cues === meiste.cues).length, 1, 'only the first track carries the eight hot cues');
});

test('reading changes nothing on the stick', () => {
  const k = kopie();
  const vorher = abbild(k);
  liesStick(k);
  assert.deepEqual(abbild(k), vorher);
});

// ---------------------------------------------------------------- health and orphans

test('deleting one ANLZ folder marks exactly that row anlz:false and lists no orphan; the audio stays healthy', () => {
  const k = kopie();
  const vorher = liesStick(k);
  const opfer = vorher.tracks[2];
  fs.rmSync(path.join(k, ordnerVon(opfer)), { recursive: true });
  const r = liesStick(k);
  assert.equal(r.tracks.length, 6, 'not an error');
  for (const t of r.tracks) {
    if (t.id === opfer.id) {
      assert.deepEqual(t.gesund, { audio: true, anlz: false });
      assert.equal(t.raster, false);
      assert.equal(t.welle, false);
      assert.equal(t.cues, 0);
    } else assert.deepEqual(t.gesund, { audio: true, anlz: true }, `track ${t.id}`);
  }
  assert.deepEqual(r.waisen, { anlz: [], audio: [] });
});

test('a stray ANLZ folder is an orphan, a stray audio file too; both leave all rows healthy', () => {
  const k = kopie();
  const stray = path.join(k, 'PIONEER', 'USBANLZ', 'P07F', 'DEADBEEF');
  fs.mkdirSync(stray, { recursive: true });
  fs.writeFileSync(path.join(stray, 'ANLZ0000.DAT'), 'x');
  fs.mkdirSync(path.join(k, 'Contents', 'Nobody', 'Nothing'), { recursive: true });
  fs.writeFileSync(path.join(k, 'Contents', 'Nobody', 'Nothing', 'lost.mp3'), 'x');
  const r = liesStick(k);
  assert.deepEqual(r.waisen, { anlz: ['/PIONEER/USBANLZ/P07F/DEADBEEF'], audio: ['/Contents/Nobody/Nothing/lost.mp3'] });
  for (const t of r.tracks) assert.deepEqual(t.gesund, { audio: true, anlz: true });
});

test('a missing audio file, a file of another size and a link in place of the file are audio:false, the ANLZ stays healthy', () => {
  const k = kopie();
  const r0 = liesStick(k);
  const [a, b, c] = r0.tracks;
  fs.rmSync(path.join(k, a.pfad));
  fs.appendFileSync(path.join(k, b.pfad), Buffer.from('extra'));
  const ziel = path.join(tmp, 'fremdes-ziel.bin');
  fs.writeFileSync(ziel, fs.readFileSync(path.join(k, c.pfad)));
  fs.rmSync(path.join(k, c.pfad));
  fs.symlinkSync(ziel, path.join(k, c.pfad));
  const r = liesStick(k);
  const nach = new Map(r.tracks.map((t) => [t.id, t]));
  for (const t of [a, b, c]) assert.deepEqual(nach.get(t.id).gesund, { audio: false, anlz: true }, `track ${t.id}`);
  for (const t of r0.tracks.slice(3)) assert.deepEqual(nach.get(t.id).gesund, { audio: true, anlz: true });
});

test('a symlinked Contents folder is never followed: every audio is false and nothing outside the stick is listed', () => {
  const k = kopie();
  const aussen = path.join(tmp, 'aussen-contents');
  fs.renameSync(path.join(k, 'Contents'), aussen);
  fs.writeFileSync(path.join(aussen, 'outsider.mp3'), 'x');
  fs.symlinkSync(aussen, path.join(k, 'Contents'));
  const r = liesStick(k);
  assert.equal(r.tracks.length, 6);
  for (const t of r.tracks) assert.equal(t.gesund.audio, false, `track ${t.id}`);
  assert.deepEqual(r.waisen.audio, [], 'the link is not walked');
});

test('a damaged .DAT (cut short, or a section that does not add up) is anlz:false; a damaged .EXT is too', () => {
  const k = kopie();
  const r0 = liesStick(k);
  const [a, b] = r0.tracks;
  const dat = path.join(k, a.anlz);
  fs.writeFileSync(dat, fs.readFileSync(dat).subarray(0, 40));
  const ext = path.join(k, path.posix.dirname(b.anlz), 'ANLZ0000.EXT');
  const e = fs.readFileSync(ext);
  e.writeUInt32BE(e.length + 100, 8);                       // the file size field of PMAI no longer matches
  fs.writeFileSync(ext, e);
  const nach = new Map(liesStick(k).tracks.map((t) => [t.id, t]));
  assert.equal(nach.get(a.id).gesund.anlz, false);
  assert.equal(nach.get(b.id).gesund.anlz, false);
  for (const t of r0.tracks.slice(2)) assert.equal(nach.get(t.id).gesund.anlz, true);
});

test('a folder in place of an audio file is not healthy', () => {
  const k = kopie();
  const t = liesStick(k).tracks[0];
  fs.rmSync(path.join(k, t.pfad));
  fs.mkdirSync(path.join(k, t.pfad));
  assert.equal(liesStick(k).tracks.find((x) => x.id === t.id).gesund.audio, false);
});

test('a database row whose path climbs out of the stick is not healthy: the file outside is never looked at', async () => {
  const wurzel = neuerOrdner('hostil/stick');
  const aussen = path.join(path.dirname(wurzel), 'outside.mp3');
  const sha = fixtur.tracks[0].sha;
  const t = await baueSatz(fixtur, sha, { id: 1, belegtePfade: new Set(), belegteOrdner: new Map(), rasterLos: 'auslassen' }, { welleRechnen: false });
  assert.ok(!('grund' in t));
  fs.copyFileSync(fixtur.tracks[0].pfad, aussen);
  t.stick_pfad = '/Contents/../../outside.mp3';
  const baum = [{ id: 1, name: 'x', eltern: 0, ordner: false, sort: 0, tracks: [1] }];
  fs.mkdirSync(path.join(wurzel, 'PIONEER', 'rekordbox'), { recursive: true });
  fs.writeFileSync(pdbPfad(wurzel), schreibeExportPdb([t], baum, { datum: '2026-01-02' }));
  const r = liesStick(wurzel);
  assert.equal(r.tracks.length, 1);
  assert.equal(r.tracks[0].gesund.audio, false, 'the size matches, the place does not');
  assert.equal(fs.statSync(aussen).size, t.groesse);
});

// ---------------------------------------------------------------- foreign, empty and broken

test('a stick with a database and no marker of ours is fremd, and is still read', () => {
  const k = kopie();
  fs.rmSync(path.join(k, 'PIONEER', 'cdj-stick.json'));
  assert.equal(liesMarke(k), null);
  const r = liesStick(k);
  assert.equal(r.fremd, true);
  assert.equal(r.tracks.length, 6);
});

test('a stick with our marker (named or not) is not fremd', () => {
  const k = kopie();
  schreibeMarke(k, { tool: 'cypher-dj-cdj', format: 1, id: 'abc123', name: 'Left', tool_version: null, plan_hash: null });
  assert.equal(liesStick(k).fremd, false);
});

test('an empty stick, and a stick with PIONEER but no database, read as empty and not fremd', () => {
  const leer = neuerOrdner('leer');
  assert.deepEqual(liesStick(leer), { tracks: [], listen: [], waisen: { anlz: [], audio: [] }, fremd: false });
  const nurMarke = neuerOrdner('nur-marke');
  schreibeMarke(nurMarke, { tool: 'cypher-dj-cdj', format: 1, id: null, name: null, tool_version: null, plan_hash: null });
  const r = liesStick(nurMarke);
  assert.deepEqual(r.tracks, []);
  assert.equal(r.fremd, false);
});

test('a folder with a stray tree and no database lists everything under Contents and USBANLZ as orphans', () => {
  const k = neuerOrdner('waisen-ohne-db');
  fs.mkdirSync(path.join(k, 'Contents', 'A'), { recursive: true });
  fs.writeFileSync(path.join(k, 'Contents', 'A', 'x.wav'), 'x');
  fs.mkdirSync(path.join(k, 'PIONEER', 'USBANLZ', 'P001', '00000001'), { recursive: true });
  const r = liesStick(k);
  assert.deepEqual(r.waisen, { anlz: ['/PIONEER/USBANLZ/P001/00000001'], audio: ['/Contents/A/x.wav'] });
});

test('a damaged export.pdb is a stick_unlesbar error with a detail, never plausible rows', () => {
  const k = kopie();
  const b = fs.readFileSync(pdbPfad(k));
  fs.writeFileSync(pdbPfad(k), b.subarray(0, b.length - 100));
  assert.throws(() => liesStick(k), (e) => e instanceof CdjFehler && e.code === 'stick_unlesbar' && typeof e.detail === 'string' && e.detail.length > 0);
  fs.writeFileSync(pdbPfad(k), Buffer.from('not a database at all'));
  assert.throws(() => liesStick(k), (e) => e instanceof CdjFehler && e.code === 'stick_unlesbar');
  assert.match(GRUND_TEXT.stick_unlesbar, /database/);
});

test('an export.pdb that is a link is refused, not followed', () => {
  const k = kopie();
  const ziel = path.join(tmp, 'echte-db.pdb');
  fs.copyFileSync(pdbPfad(k), ziel);
  fs.rmSync(pdbPfad(k));
  fs.symlinkSync(ziel, pdbPfad(k));
  assert.throws(() => liesStick(k), (e) => e instanceof CdjFehler && e.code === 'stick_unlesbar');
});

// ---------------------------------------------------------------- the reference stick

const ref = process.env.CYPHERDJ_CDJ_REFERENZ;
const refWurzel = ref ? [path.dirname(ref), ref].find((p) => fs.existsSync(path.join(p, 'PIONEER', 'rekordbox', 'export.pdb'))) : undefined;
test('reference: the counts of tracks and playlists equal the oracle\'s, and the stick is fremd', { skip: refWurzel === undefined }, () => {
  const doc = JSON.parse(execFileSync('python3', ['-I', path.join(HIER, 'orakel', 'pdb_orakel.py'), path.join(refWurzel, 'PIONEER', 'rekordbox', 'export.pdb')],
    { maxBuffer: 256 << 20, encoding: 'utf8' }));
  const r = liesStick(refWurzel);
  assert.equal(r.fremd, true);
  assert.equal(r.tracks.length, doc.tracks.length);
  assert.equal(r.listen.length, doc.listen.length);
  assert.equal(r.listen.filter((l) => !l.ordner).length, doc.listen.filter((l) => !l.ordner).length);
  assert.deepEqual(r.listen.map((l) => l.tracks.length), doc.listen.map((l) => l.tracks.length));
});
