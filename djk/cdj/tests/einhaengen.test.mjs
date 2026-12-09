// Real mounts (plan task 25, optional runner job): disk images are loop-mounted as FAT32, FAT16 and HFS+ and the export runs on them. Detection by
// `statfs`, the file system verdict, the real free space in the plan, names written by the kernel driver (an emoji is a surrogate pair there, which
// mtools cannot write), a read-only remount (`stick_nur_lesen`) and a lazy unmount in the middle of a run (`stick_weg`, the previous database stays
// readable). Active only with CYPHERDJ_CDJ_EINHAENGEN=1, because mounting needs rights the test image does not have. Either of these must hold:
//   sudo:   passwordless `sudo -n` for losetup, mount and umount (mounts go below a temporary folder, nothing under /media is touched);
//   udisks: `udisksctl loop-setup` and `udisksctl mount` allowed without a password for the user (polkit); the mounts appear under /run/media.
// With the variable set and neither available the first test fails and says so; nothing is mounted, no password is asked for, no rule is changed.
// HFS+ needs `mkfs.hfsplus` (hfsprogs) and the kernel driver and runs on the sudo variant only (udisks mounts HFS+ without the user's ownership).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { baueFixtur } from './fixtur.ts';
import { echteDateien } from '../files.ts';
import { findeSticks, schreibeMarke } from '../stick.ts';
import { fuehreAus, pruefeStickVorSchreiben } from '../run.ts';
import { planen } from '../plan.ts';
import { liesStick } from '../read.ts';
import { liesExport } from '../pdb/leser.ts';
import { liesManifest } from '../manifest.ts';
import { Register, VORGABE_OPTIONEN } from '../assignment.ts';
import { CdjFehler } from '../reasons.ts';
import { STICK, GIB, werkstatt, kontext, keinAbbruch, baum } from './run_helpers.mjs';

const AKTIV = process.env.CYPHERDJ_CDJ_EINHAENGEN === '1';
const AUS = !AKTIV && 'optional job: set CYPHERDJ_CDJ_EINHAENGEN=1 on a machine that may mount (see the header)';
const MIB = 1024 * 1024;
const nichts = () => {};
const DB = '/PIONEER/rekordbox/export.pdb';

const lauf = (programm, args, o = {}) => spawnSync(programm, args, { encoding: 'utf8', timeout: 120_000, ...o });
const bericht = (r) => `${r.error ? r.error.message : `exit ${r.status}`}: ${(r.stderr || r.stdout || '').trim().split('\n')[0]}`;

const w = werkstatt('cdj-einhaengen-');
const offen = [];                                     // handles that are still mounted: the last resort of test.after
test.after(() => {
  for (const h of offen.splice(0)) { try { h.loesen(); } catch { /* the mount may be gone already */ } }
  w.raeume();
});

// ---------------------------------------------------------------- rights

/** 'sudo', 'udisks' or null: the first way of mounting that works without a password right now (probed with a throw-away image). */
function rechteErmitteln() {
  if (!AKTIV) return null;
  if (['losetup', 'mount', 'umount'].every((p) => lauf('sudo', ['-n', p, '--version']).status === 0)) return 'sudo';
  const probe = path.join(w.neuerOrdner('probe'), 'probe.img');
  fs.writeFileSync(probe, '');
  fs.truncateSync(probe, 4 * MIB);
  const r = lauf('udisksctl', ['loop-setup', '-f', probe, '--no-user-interaction']);
  if (r.status !== 0) return null;
  const dev = /(\/dev\/loop\d+)/.exec(r.stdout)?.[1];
  if (dev) lauf('udisksctl', ['loop-delete', '-b', dev, '--no-user-interaction']);
  return 'udisks';
}
const RECHT = rechteErmitteln();
const OHNE_RECHT = AKTIV && RECHT === null;
const hatMkfs = (name) => lauf('which', [name]).status === 0;
const hfsDa = hatMkfs('mkfs.hfsplus') && (fs.readFileSync('/proc/filesystems', 'utf8').includes('hfsplus')
  || fs.existsSync(`/lib/modules/${lauf('uname', ['-r']).stdout.trim()}/kernel/fs/hfsplus`));
const ohne = (grund) => ({ skip: AUS || (OHNE_RECHT && 'no mount rights (see the first test)') || grund || false });

// built before the first test is registered: the runner starts tests during an await, and test.after would remove the folder under the build
const fixtur = RECHT !== null ? await baueFixtur(w.neuerOrdner('quelle'), { cover: ['mp3_cbr', 'm4a', 'flac'] }) : null;
const ALLE = () => fixtur.tracks.map((t) => t.sha);

test('mount rights: passwordless sudo for losetup, mount and umount, or udisksctl for the loop device', { skip: AUS }, () => {
  assert.ok(RECHT !== null,
    'this machine may not mount without a password: grant it (sudoers for losetup, mount, umount, or a polkit rule for udisks) or run the job elsewhere');
});

// ---------------------------------------------------------------- images and mounts

const ART = {
  fat32: { typ: 'vfat', mib: 256, mkfs: ['mkfs.vfat', '-F', '32', '-s', '1', '-n', 'CDJTEST32'], erwartet: 'fat32' },
  fat16: { typ: 'vfat', mib: 200, mkfs: ['mkfs.vfat', '-F', '16', '-s', '8', '-n', 'CDJTEST16'], erwartet: 'fat16' },
  klein: { typ: 'vfat', mib: 8, mkfs: ['mkfs.vfat', '-F', '16', '-s', '1', '-n', 'CDJKLEIN'], erwartet: 'fat16' },
  hfsplus: { typ: 'hfsplus', mib: 128, mkfs: ['mkfs.hfsplus', '-v', 'CDJHFS'], erwartet: 'hfsplus' },
};

function bildMachen(art) {
  const a = ART[art];
  const bild = path.join(w.neuerOrdner('bild'), `${art}.img`);
  fs.writeFileSync(bild, '');
  fs.truncateSync(bild, a.mib * MIB);
  const r = lauf(a.mkfs[0], [...a.mkfs.slice(1), bild]);
  assert.equal(r.status, 0, `${a.mkfs[0]}: ${bericht(r)}`);
  return bild;
}

/**
 * Mounts an image and returns a handle: `mount` (the current mount folder), `wurzeln` (what `findeSticks` needs to see it), `nurLesen()` (a read-only
 * remount; the udisks variant unmounts and mounts again with `ro`), `schreibbar()`, `lazyWeg()` (a lazy unmount, the mount folder removed as the
 * desktop does when a stick is pulled), `loesen()`.
 */
function haengeEin(bild, art) {
  const typ = ART[art].typ;
  const h = { mount: '', wurzeln: undefined, dev: '', nurLesen: null, schreibbar: null, lazyWeg: null, loesen: null };
  if (RECHT === 'sudo') {
    const wurzel = fs.realpathSync(w.neuerOrdner('mnt'));
    const eigen = [`uid=${process.getuid()}`, `gid=${process.getgid()}`];
    const opt = ['loop', ...eigen, ...(typ === 'vfat' ? ['iocharset=utf8', 'shortname=mixed'] : [])].join(',');
    const ziel = path.join(wurzel, art);
    fs.mkdirSync(ziel);
    const r = lauf('sudo', ['-n', 'mount', '-t', typ, '-o', opt, bild, ziel]);
    assert.equal(r.status, 0, `mount ${art}: ${bericht(r)}`);
    h.mount = ziel;
    h.wurzeln = [`${wurzel}/`];
    h.nurLesen = () => { const x = lauf('sudo', ['-n', 'mount', '-o', 'remount,ro', ziel]); assert.equal(x.status, 0, `remount ro: ${bericht(x)}`); };
    h.schreibbar = () => { const x = lauf('sudo', ['-n', 'mount', '-o', 'remount,rw', ziel]); assert.equal(x.status, 0, `remount rw: ${bericht(x)}`); };
    h.lazyWeg = () => {
      const x = lauf('sudo', ['-n', 'umount', '-l', ziel]);
      assert.equal(x.status, 0, `umount -l: ${bericht(x)}`);
      fs.rmdirSync(ziel);
    };
    h.loesen = () => {
      if (lauf('sudo', ['-n', 'umount', ziel]).status !== 0) lauf('sudo', ['-n', 'umount', '-l', ziel]);
      fs.rmSync(ziel, { recursive: true, force: true });
    };
  } else {
    const ls = lauf('udisksctl', ['loop-setup', '-f', bild, '--no-user-interaction']);
    assert.equal(ls.status, 0, `loop-setup: ${bericht(ls)}`);
    h.dev = /(\/dev\/loop\d+)/.exec(ls.stdout)?.[1] ?? '';
    assert.ok(h.dev, `no loop device in: ${ls.stdout}`);
    const hinein = (ro) => {
      const m = lauf('udisksctl', ['mount', '-b', h.dev, '--no-user-interaction', ...(ro ? ['-o', 'ro'] : [])]);
      assert.equal(m.status, 0, `mount: ${bericht(m)}`);
      h.mount = /at (.+?)\.?\s*$/m.exec(m.stdout)?.[1] ?? '';
      assert.ok(h.mount, `no mount folder in: ${m.stdout}`);
    };
    hinein(false);
    const weg = (kraft) => lauf('udisksctl', ['unmount', '-b', h.dev, '--no-user-interaction', ...(kraft ? ['--force'] : [])]);
    h.nurLesen = () => { assert.equal(weg(false).status, 0, 'unmount before the ro mount'); hinein(true); };
    h.schreibbar = () => { assert.equal(weg(false).status, 0, 'unmount before the rw mount'); hinein(false); };
    h.lazyWeg = () => { const x = weg(true); assert.equal(x.status, 0, `unmount --force: ${bericht(x)}`); };
    h.loesen = () => { weg(true); lauf('udisksctl', ['loop-delete', '-b', h.dev, '--no-user-interaction']); };
  }
  offen.push(h);
  return h;
}

/** A named, registered stick on a mount: our marker and a registry that knows the id. */
function benenneStick(h) {
  const reg = w.neuerOrdner('reg');
  new Register(reg).benenne(STICK, 'Mount test stick', 0);
  schreibeMarke(h.mount, { tool: 'cypher-dj-cdj', format: 1, id: STICK, name: 'Mount test stick', tool_version: null, plan_hash: null });
  return reg;
}
const fundVon = (h) => {
  const echt = fs.realpathSync(h.mount);
  const f = findeSticks({ wurzeln: h.wurzeln }).find((x) => x.mount === echt);
  assert.ok(f, `findeSticks does not list ${echt}`);
  return f;
};
const pruefeStick = (h) => () => pruefeStickVorSchreiben(h.mount, { wurzeln: h.wurzeln });
/** The plan for `shas` as the page makes it: the free space and the size limit come from the detected mount. */
function plane(z, h, reg, shas) {
  const f = fundVon(h);
  assert.ok(!('grund' in f.fs), `the stick is refused: ${JSON.stringify(f.fs)}`);
  return planen({ stickId: STICK, wurzel: h.mount, z, manifest: liesManifest(reg, STICK, h.mount),
    wunsch: { saetze: [], listen: [], shas, optionen: { ...VORGABE_OPTIONEN }, rev: 0 }, stick: { frei: f.frei, grenze_bytes: f.fs.grenze_bytes } });
}
const entfernen = (h) => { offen.splice(offen.indexOf(h), 1); h.loesen(); };

// ---------------------------------------------------------------- detection and the export on each file system

for (const art of ['fat32', 'fat16', 'hfsplus']) {
  const skip = art === 'hfsplus' && ((!hfsDa && 'mkfs.hfsplus or the hfsplus driver is missing') || (RECHT === 'udisks' && 'HFS+ needs the sudo variant'));
  test(`${art}: detection by statfs, the verdict, a full export and a clean read back from the mount`, ohne(skip), async () => {
    const h = haengeEin(bildMachen(art), art);
    try {
      const reg = benenneStick(h);
      const f = fundVon(h);
      assert.equal(f.typ, ART[art].typ);
      assert.equal(f.nurLesen, false);
      assert.equal(f.fs.art, ART[art].erwartet, JSON.stringify(f.fs));
      assert.ok(f.kapazitaet > 0.9 * ART[art].mib * MIB && f.kapazitaet <= ART[art].mib * MIB, `capacity ${f.kapazitaet} of ${ART[art].mib} MiB`);
      assert.ok(f.frei > 0.85 * f.kapazitaet && f.frei <= f.kapazitaet, `free ${f.frei} of ${f.kapazitaet}`);
      if (art === 'fat16') assert.equal(f.fs.grenze_bytes, 2 * GIB - 1);
      if (art === 'fat32') assert.equal(f.fs.grenze_bytes, 4 * GIB - 1);

      const plan = await plane(fixtur, h, reg, ALLE());
      const b = await fuehreAus(plan, kontext(fixtur, { wurzel: h.mount, reg }, { pruefeStick: pruefeStick(h) }), echteDateien(h.mount), nichts, keinAbbruch());
      assert.equal(b.ende, 'fertig');
      assert.equal(b.zaehler.geschrieben, fixtur.tracks.length);
      assert.ok(fundVon(h).frei < f.frei, 'the free space reported by statfs shrank');

      const r = liesExport(fs.readFileSync(path.join(h.mount, DB)));
      assert.deepEqual(r.hinweise, []);
      assert.equal(r.tracks.length, fixtur.tracks.length);
      const inhalt = liesStick(h.mount);
      assert.equal(inhalt.tracks.length, fixtur.tracks.length);
      assert.ok(inhalt.tracks.every((t) => t.gesund.audio && t.gesund.anlz), 'every file the database names is there with the stated size');
      assert.deepEqual(inhalt.waisen, { anlz: [], audio: [] });
      // the kernel wrote the names (umlauts, an emoji as a surrogate pair, the cut long name): each comes back from readdir exactly as stored in the database
      for (const t of inhalt.tracks) {
        const liste = fs.readdirSync(path.join(h.mount, path.posix.dirname(t.pfad))).map((n) => n.normalize('NFC'));
        assert.ok(liste.includes(path.posix.basename(t.pfad).normalize('NFC')), `${t.pfad} is not in its folder listing`);
      }
      assert.ok(inhalt.tracks.some((t) => /[\ud800-\udbff][\udc00-\udfff]/.test(t.pfad)), 'a name with an emoji was written and found');
      assert.ok(inhalt.tracks.some((t) => /[äöüÄÖÜß]/.test(t.pfad)), 'a name with umlauts was written and found');

      // the second plan against the real stick has nothing to do
      const nochmal = await plane(fixtur, h, reg, ALLE());
      assert.equal(nochmal.neu.length + nochmal.geaendert.length + nochmal.entfernt.length, 0);
    } finally { entfernen(h); }
  });
}

test('a tiny stick: the free space of statfs makes the plan refuse with stick_voll before anything is written', ohne(), async () => {
  const h = haengeEin(bildMachen('klein'), 'klein');
  try {
    const reg = benenneStick(h);
    const vorher = baum(h.mount);
    await assert.rejects(plane(fixtur, h, reg, ALLE()), (e) => e instanceof CdjFehler && e.code === 'stick_voll');
    assert.deepEqual([...baum(h.mount).keys()], [...vorher.keys()]);
  } finally { entfernen(h); }
});

// ---------------------------------------------------------------- read-only

test('a read-only remount: detected, refused as stick_nur_lesen before the first change, a write tried anyway says the same', ohne(), async () => {
  const h = haengeEin(bildMachen('fat32'), 'fat32');
  try {
    const reg = benenneStick(h);
    const plan = await plane(fixtur, h, reg, ALLE());
    h.nurLesen();
    const f = fundVon(h);
    assert.equal(f.nurLesen, true);
    assert.deepEqual(f.fs, { grund: 'stick_nur_lesen' });
    const vorher = baum(h.mount);
    const mitPruefung = kontext(fixtur, { wurzel: h.mount, reg }, { pruefeStick: pruefeStick(h) });
    await assert.rejects(fuehreAus(plan, mitPruefung, echteDateien(h.mount), nichts, keinAbbruch()),
      (e) => e instanceof CdjFehler && e.code === 'stick_nur_lesen');
    // without the check the file layer meets EROFS on the first change and maps it to the same code
    await assert.rejects(fuehreAus(plan, kontext(fixtur, { wurzel: h.mount, reg }), echteDateien(h.mount), nichts, keinAbbruch()),
      (e) => e instanceof CdjFehler && e.code === 'stick_nur_lesen');
    const nachher = baum(h.mount);
    assert.deepEqual([...nachher.keys()].sort(), [...vorher.keys()].sort(), 'nothing was added to a read-only stick');
    assert.doesNotThrow(() => liesStick(h.mount), 'a read-only stick can still be read');
    // writable again: the same plan runs
    h.schreibbar();
    const b = await fuehreAus(plan, kontext(fixtur, { wurzel: h.mount, reg }, { pruefeStick: pruefeStick(h) }), echteDateien(h.mount), nichts, keinAbbruch());
    assert.equal(b.ende, 'fertig');
    assert.equal(liesStick(h.mount).tracks.length, fixtur.tracks.length);
  } finally { entfernen(h); }
});

// ---------------------------------------------------------------- the stick goes away

test('a lazy unmount in the middle of a run: stick_weg, and the previous database reads again once the image is mounted anew', ohne(), async () => {
  const bild = bildMachen('fat32');
  let h = haengeEin(bild, 'fat32');
  try {
    const reg = benenneStick(h);
    const [S1, S2, S3] = ALLE();
    const a = await plane(fixtur, h, reg, [S1]);
    const erster = await fuehreAus(a, kontext(fixtur, { wurzel: h.mount, reg }, { pruefeStick: pruefeStick(h) }), echteDateien(h.mount), nichts, keinAbbruch());
    assert.equal(erster.ende, 'fertig');
    const alt = fs.readFileSync(path.join(h.mount, DB));
    assert.equal(liesExport(alt).tracks.length, 1);

    const b = await plane(fixtur, h, reg, [S1, S2, S3]);
    const inner = echteDateien(h.mount);
    let n = 0;
    const ziehen = { ...inner, kopiere: (von, nach) => {
      if (++n === 2) h.lazyWeg();                          // the stick is pulled while the second new track is being copied
      inner.kopiere(von, nach);
    } };
    const bericht = await fuehreAus(b, kontext(fixtur, { wurzel: h.mount, reg }), ziehen, nichts, keinAbbruch());
    assert.equal(bericht.ende, 'stick_weg');

    entfernen(h);
    h = haengeEin(bild, 'fat32');
    assert.ok(fs.readFileSync(path.join(h.mount, DB)).equals(alt), 'the previous database is intact');
    assert.deepEqual(liesExport(fs.readFileSync(path.join(h.mount, DB))).hinweise, []);
    assert.equal(liesStick(h.mount).tracks.length, 1);
    // the finished run repeats cleanly on the re-mounted stick
    const c = await fuehreAus(b, kontext(fixtur, { wurzel: h.mount, reg }, { pruefeStick: pruefeStick(h) }), echteDateien(h.mount), nichts, keinAbbruch());
    assert.equal(c.ende, 'fertig');
    assert.equal(liesExport(fs.readFileSync(path.join(h.mount, DB))).tracks.length, 3);
  } finally { entfernen(h); }
});
