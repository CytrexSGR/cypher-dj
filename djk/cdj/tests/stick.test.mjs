// Stick detection, marker and lock (plan task 17, spec 4.7, 4.10 and 5.3). Mount tables are text fixtures, statvfs is a fake, mount points are
// temporary folders: nothing is mounted and no studio path is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { findeSticks, liesMarke, schreibeMarke, sperre, neueStickId } from '../stick.ts';
import { laufe } from '../export_main.ts';
import { baueFixtur } from './fixtur.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-stick-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let zaehler = 0;
const neuerOrdner = (name = 'm') => { const p = path.join(tmp, `${name}-${++zaehler}`); fs.mkdirSync(p, { recursive: true }); return p; };
const fehler = (code) => (e) => e?.name === 'CdjFehler' && e.code === code;
const MARKE = (m) => path.join(m, 'PIONEER', 'cdj-stick.json');
const NEU = { tool: 'cypher-dj-cdj', format: 1, id: null, name: null, tool_version: null, plan_hash: null };

/** One mountinfo line: id parent maj:min root mount options [optional...] - fstype source superoptions. */
const zeile = (mount, fstype, quelle, opt = 'rw,nosuid,nodev,relatime', super_ = 'rw') =>
  `${100 + zaehler++} 29 8:17 / ${mount} ${opt} shared:1 - ${fstype} ${quelle} ${super_}`;
const SYSTEM = [
  '22 1 8:2 / / rw,relatime shared:1 - ext4 /dev/sda2 rw',
  '30 22 8:1 / /boot/efi rw,relatime shared:2 - vfat /dev/sda1 rw,fmask=0077',
  '31 22 8:3 / /home rw,relatime shared:3 - ext4 /dev/sda3 rw',
  '32 22 0:25 / /sys rw,nosuid shared:4 - sysfs sysfs rw',
  '33 22 8:33 / /mnt/data rw,relatime shared:5 - ext4 /dev/sdc1 rw',
].join('\n');
const statvfs = (bloecke, frei = 10, groesse = 4096) => () => ({ bloecke, frei, groesse });

// ---------------------------------------------------------------- detection

test('removable vfat under /media/<user>/<label> and /run/media/... is listed, system mounts are ignored', () => {
  const text = [SYSTEM, zeile('/media/dj/CLUB', 'vfat', '/dev/sdb1'), zeile('/run/media/dj/GIG', 'vfat', '/dev/sdd1')].join('\n');
  const f = findeSticks({ mountinfo: text, statvfs: statvfs(1_000_000) });
  assert.deepEqual(f.map((s) => s.mount), ['/media/dj/CLUB', '/run/media/dj/GIG']);
  assert.deepEqual(f.map((s) => s.geraet), ['/dev/sdb1', '/dev/sdd1']);
  assert.ok(f.every((s) => s.typ === 'vfat' && s.nurLesen === false && s.fs.art === 'fat32' && s.marke === null && s.rekordbox === false));
});

test('an empty or system-only mount table lists nothing', () => {
  assert.deepEqual(findeSticks({ mountinfo: '', statvfs: statvfs(1) }), []);
  assert.deepEqual(findeSticks({ mountinfo: SYSTEM, statvfs: statvfs(1_000_000) }), []);
});

test('escaped characters in a mount point are decoded; a bind line without the separator is skipped', () => {
  const text = [zeile('/media/dj/MY\\040STICK', 'vfat', '/dev/sdb1'), '12 34 8:1 / /media/dj/BAD rw shared:1 vfat /dev/sdb2 rw'].join('\n');
  assert.deepEqual(findeSticks({ mountinfo: text, statvfs: statvfs(1_000_000) }).map((s) => s.mount), ['/media/dj/MY STICK']);
});

test('a read-only mount is nurLesen and its file system verdict is stick_nur_lesen', () => {
  const text = [zeile('/media/dj/A', 'vfat', '/dev/sdb1', 'ro,nosuid,relatime'), zeile('/media/dj/B', 'vfat', '/dev/sdb2', 'rw,relatime', 'ro')].join('\n');
  const f = findeSticks({ mountinfo: text, statvfs: statvfs(1_000_000) });
  assert.deepEqual(f.map((s) => s.nurLesen), [true, true]);
  assert.deepEqual(f.map((s) => s.fs), [{ grund: 'stick_nur_lesen' }, { grund: 'stick_nur_lesen' }]);
});

test('FAT16 and FAT32 are told apart by the cluster count; other file systems and unreadable data are refused', () => {
  const t = (typ, q) => findeSticks({ mountinfo: zeile('/media/dj/X', typ, '/dev/sdb1'), statvfs: q })[0];
  assert.equal(t('vfat', statvfs(3000)).fs.grund, 'stick_dateisystem', 'FAT12');
  assert.equal(t('vfat', statvfs(60000)).fs.art, 'fat16');
  assert.equal(t('vfat', statvfs(65525)).fs.art, 'fat32');
  assert.equal(t('hfsplus', statvfs(500000)).fs.art, 'hfsplus');
  assert.equal(t('exfat', statvfs(500000)).fs.grund, 'stick_dateisystem');
  assert.equal(t('ntfs3', statvfs(500000)).fs.grund, 'stick_dateisystem');
  const weg = t('vfat', () => { throw new Error('ENOENT'); });
  assert.equal(weg.fs.grund, 'stick_dateisystem', 'the stick vanished between the table and statvfs');
  assert.equal(weg.kapazitaet, 0);
  assert.equal(weg.frei, 0);
});

test('capacity and free space are bytes: blocks times block size', () => {
  const s = findeSticks({ mountinfo: zeile('/media/dj/X', 'vfat', '/dev/sdb1'), statvfs: statvfs(100000, 25000, 8192) })[0];
  assert.equal(s.kapazitaet, 100000 * 8192);
  assert.equal(s.frei, 25000 * 8192);
});

test('a stick with a rekordbox database and no marker is foreign; with our marker it is not', () => {
  const rb = neuerOrdner('rb');
  fs.mkdirSync(path.join(rb, 'PIONEER', 'rekordbox'), { recursive: true });
  fs.writeFileSync(path.join(rb, 'PIONEER', 'rekordbox', 'export.pdb'), 'x');
  const unser = neuerOrdner('unser');
  fs.mkdirSync(path.join(unser, 'PIONEER', 'rekordbox'), { recursive: true });
  fs.writeFileSync(path.join(unser, 'PIONEER', 'rekordbox', 'export.pdb'), 'x');
  schreibeMarke(unser, { ...NEU, id: neueStickId(), name: 'Club' });
  const leer = neuerOrdner('leer');
  // the fixture mounts are the temporary folders themselves; only the prefix rule needs real-looking paths, so the prefix is passed in
  const text = [rb, unser, leer].map((m, i) => zeile(m, 'vfat', `/dev/sdb${i}`)).join('\n');
  const f = findeSticks({ mountinfo: text, statvfs: statvfs(1_000_000), wurzeln: [tmp] });
  assert.deepEqual(f.map((s) => [s.rekordbox, s.marke?.name ?? null]), [[true, null], [false, 'Club'], [false, null]]);
});

// ---------------------------------------------------------------- marker

test('the marker round trip: only the listed fields, schema fixed, written atomically', () => {
  const m = neuerOrdner();
  const id = neueStickId();
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.notEqual(neueStickId(), id);
  const rename = fs.renameSync;
  const aufrufe = [];
  fs.renameSync = (von, nach) => { aufrufe.push([von, nach]); return rename(von, nach); };
  try { schreibeMarke(m, { ...NEU, id, name: 'Club A', tool_version: '0.1.0', plan_hash: 'abc123' }); } finally { fs.renameSync = rename; }
  assert.equal(aufrufe.length, 1);
  assert.equal(path.dirname(aufrufe[0][0]), path.join(m, 'PIONEER'));
  assert.equal(aufrufe[0][1], MARKE(m));
  assert.deepEqual(fs.readdirSync(path.join(m, 'PIONEER')), ['cdj-stick.json']);
  assert.deepEqual(liesMarke(m), { tool: 'cypher-dj-cdj', format: 1, id, name: 'Club A', tool_version: '0.1.0', plan_hash: 'abc123' });
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(MARKE(m), 'utf8'))).sort(), ['format', 'id', 'name', 'plan_hash', 'tool', 'tool_version']);
  schreibeMarke(m, { ...NEU, id, name: 'Club B' });
  assert.equal(liesMarke(m).name, 'Club B');
});

test('a field the type does not list never reaches the file', () => {
  const m = neuerOrdner();
  schreibeMarke(m, { ...NEU, id: neueStickId(), titel: 'a track', pfad: '/home/x' });
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(MARKE(m), 'utf8'))).sort(), ['format', 'id', 'name', 'plan_hash', 'tool', 'tool_version']);
});

test('the old two-field marker of stage 1 reads with everything else null', () => {
  const m = neuerOrdner();
  fs.mkdirSync(path.join(m, 'PIONEER'));
  fs.writeFileSync(MARKE(m), `${JSON.stringify({ tool: 'cypher-dj-cdj', format: 1 })}\n`);
  assert.deepEqual(liesMarke(m), NEU);
});

test('no marker, a foreign marker, damaged JSON, another format, a link or a folder in its place: null', () => {
  const m = neuerOrdner();
  assert.equal(liesMarke(m), null);
  fs.mkdirSync(path.join(m, 'PIONEER'));
  const setze = (inhalt) => { fs.rmSync(MARKE(m), { recursive: true, force: true }); fs.writeFileSync(MARKE(m), inhalt); };
  setze('{"tool":"other","format":1}');
  assert.equal(liesMarke(m), null);
  setze('{"tool":"cypher-dj-cdj"');
  assert.equal(liesMarke(m), null);
  setze('{"tool":"cypher-dj-cdj","format":2}');
  assert.equal(liesMarke(m), null);
  setze('[1,2]');
  assert.equal(liesMarke(m), null);
  fs.rmSync(MARKE(m));
  const echt = path.join(neuerOrdner(), 'echt.json');
  fs.writeFileSync(echt, JSON.stringify(NEU));
  fs.symlinkSync(echt, MARKE(m));
  assert.equal(liesMarke(m), null, 'a link is never followed');
  fs.rmSync(MARKE(m));
  fs.mkdirSync(MARKE(m));
  assert.equal(liesMarke(m), null);
});

test('a field of the wrong type or an unusable id reads as null, the rest stays', () => {
  const m = neuerOrdner();
  fs.mkdirSync(path.join(m, 'PIONEER'));
  fs.writeFileSync(MARKE(m), JSON.stringify({ tool: 'cypher-dj-cdj', format: 1, id: '../../x', name: 7, tool_version: '0.1.0', plan_hash: ['a'] }));
  assert.deepEqual(liesMarke(m), { ...NEU, tool_version: '0.1.0' });
});

test('schreibeMarke refuses another tool, another format, a bad id; PIONEER as a link or a file; and writes nothing then', () => {
  const m = neuerOrdner();
  assert.throws(() => schreibeMarke(m, { ...NEU, tool: 'x' }), RangeError);
  assert.throws(() => schreibeMarke(m, { ...NEU, format: 2 }), RangeError);
  assert.throws(() => schreibeMarke(m, { ...NEU, id: '../x' }), RangeError);
  assert.throws(() => schreibeMarke(m, { ...NEU, name: 'x'.repeat(65) }), RangeError);
  assert.deepEqual(fs.readdirSync(m), []);
  const aussen = neuerOrdner('aussen');
  fs.symlinkSync(aussen, path.join(m, 'PIONEER'));
  assert.throws(() => schreibeMarke(m, NEU), fehler('ziel_belegt'));
  assert.deepEqual(fs.readdirSync(aussen), [], 'nothing written through the link');
  const d = neuerOrdner();
  fs.writeFileSync(path.join(d, 'PIONEER'), 'x');
  assert.throws(() => schreibeMarke(d, NEU), fehler('ziel_belegt'));
});

test('export_main accepts a folder with the new marker, keeps its name and id, and writes the stage-1 marker into a fresh folder', async () => {
  const fixtur = await baueFixtur(neuerOrdner('quelle'));
  const lauf = (ziel) => laufe(['--ordner', ziel, '--cache', path.join(tmp, 'cache'), '--datum', '2026-01-02', '--sha', fixtur.tracks[0].sha], fixtur);
  const frisch = neuerOrdner('frisch');
  assert.equal((await lauf(frisch)).tracks, 1);
  assert.deepEqual(liesMarke(frisch), NEU, 'the stage-1 marker is a valid marker with all fields null');
  const benannt = neuerOrdner('benannt');
  const id = neueStickId();
  schreibeMarke(benannt, { ...NEU, id, name: 'Club', plan_hash: 'h1' });
  assert.equal((await lauf(benannt)).tracks, 1);
  assert.equal((await lauf(benannt)).tracks, 1);
  assert.deepEqual(liesMarke(benannt), { ...NEU, id, name: 'Club', plan_hash: 'h1' }, 'a run never resets a named stick');
});

// ---------------------------------------------------------------- lock

test('a second lock on the same stick throws export_laeuft while the first unit lives; the release frees it', () => {
  const m = neuerOrdner();
  const lebt = () => true;
  const frei = sperre(m, 'cdj-export-a.service', lebt);
  assert.equal(typeof frei, 'function');
  assert.throws(() => sperre(m, 'cdj-export-b.service', lebt), fehler('export_laeuft'));
  assert.ok(fs.existsSync(path.join(m, 'PIONEER', 'cdj-lock')));
  frei();
  frei();
  assert.equal(fs.existsSync(path.join(m, 'PIONEER', 'cdj-lock')), false);
  sperre(m, 'cdj-export-b.service', lebt)();
});

test('a lock that names a unit that no longer exists is removed and the run proceeds', () => {
  const m = neuerOrdner();
  sperre(m, 'cdj-export-alt.service', () => true);
  const gefragt = [];
  const frei = sperre(m, 'cdj-export-neu.service', (u) => { gefragt.push(u); return false; });
  assert.deepEqual(gefragt, ['cdj-export-alt.service']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(m, 'PIONEER', 'cdj-lock'), 'utf8')).unit, 'cdj-export-neu.service');
  frei();
});

test('a stale release never removes the lock of a later run', () => {
  const m = neuerOrdner();
  const frei1 = sperre(m, 'cdj-export-a.service', () => true);
  fs.rmSync(path.join(m, 'PIONEER', 'cdj-lock'));
  const frei2 = sperre(m, 'cdj-export-b.service', () => true);
  frei1();
  assert.ok(fs.existsSync(path.join(m, 'PIONEER', 'cdj-lock')), 'the lock of b is untouched');
  frei2();
  assert.equal(fs.existsSync(path.join(m, 'PIONEER', 'cdj-lock')), false);
});

test('an unreadable lock file counts as held, not as stale; a unit name that is no unit name is refused; a read-only stick is named', () => {
  const m = neuerOrdner();
  fs.mkdirSync(path.join(m, 'PIONEER'));
  fs.writeFileSync(path.join(m, 'PIONEER', 'cdj-lock'), 'garbage');
  assert.throws(() => sperre(m, 'cdj-export-a.service', () => false), fehler('export_laeuft'));
  assert.throws(() => sperre(neuerOrdner(), '--help', () => false), RangeError);
  assert.throws(() => sperre(neuerOrdner(), '', () => false), RangeError);
  const aussen = neuerOrdner('aussen');
  const d = neuerOrdner();
  fs.symlinkSync(aussen, path.join(d, 'PIONEER'));
  assert.throws(() => sperre(d, 'cdj-export-a.service', () => false), fehler('ziel_belegt'));
  assert.deepEqual(fs.readdirSync(aussen), []);
});

test('the default liveness check knows pid units: our own pid lives, a dead pid is stale', () => {
  const m = neuerOrdner();
  const frei = sperre(m, `pid:${process.pid}`);
  assert.throws(() => sperre(m, 'pid:1234567'), fehler('export_laeuft'));
  frei();
  fs.mkdirSync(path.join(m, 'PIONEER'), { recursive: true });
  const tot = spawnSync('true').pid;
  fs.writeFileSync(path.join(m, 'PIONEER', 'cdj-lock'), JSON.stringify({ unit: `pid:${tot}` }));
  sperre(m, `pid:${process.pid}`)();
});

test('a leftover lock that names the own unit is stale: systemd runs one instance per unit name', () => {
  const m = neuerOrdner();
  const unit = 'cypherdj-cdj-lauf-stick-a';
  sperre(m, unit, () => true);                       // never released: the stick was pulled
  const frei = sperre(m, unit, () => true);           // the next run has the same unit name, and that unit is alive (it is us)
  assert.equal(JSON.parse(fs.readFileSync(path.join(m, 'PIONEER', 'cdj-lock'), 'utf8')).unit, unit);
  frei();
  assert.equal(fs.existsSync(path.join(m, 'PIONEER', 'cdj-lock')), false);
});
