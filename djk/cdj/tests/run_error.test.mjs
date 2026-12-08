// Faults and refusals of the run (plan task 20, spec 4.10 and 8.1 items 11 and 13): the fault-injecting file layer at every change of a small run,
// a broken database, strays and links in our tree, the checks of the stick before the first write, a stick that disappears.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { baueFixtur } from './fixtur.ts';
import { echteDateien, stoerDateien, Stoerung, Gehalten } from '../files.ts';
import { fuehreAus, pruefeStickVorSchreiben } from '../run.ts';
import { liesStick } from '../read.ts';
import { liesExport } from '../pdb/leser.ts';
import { schreibeExportPdb } from '../pdb/writer.ts';
import { CdjFehler } from '../reasons.ts';
import { STICK, werkstatt, neuerStick, plane, kontext, keinAbbruch, baum, gleicheBaeume } from './run_helpers.mjs';

const w = werkstatt('cdj-lauf-fehler-');
test.after(() => w.raeume());
const fixtur = await baueFixtur(w.neuerOrdner('quelle'), { cover: ['mp3_cbr', 'm4a', 'flac'] });
const [S1, S2, S3, S4] = fixtur.tracks.map((t) => t.sha);
const DB = '/PIONEER/rekordbox/export.pdb';
const nichts = () => {};
const tot = () => false;
const dbBytes = (st) => fs.readFileSync(path.join(st.wurzel, DB));

// ---------------------------------------------------------------- the fault layer itself

test('the fault layer lets n changes through, then fails every change after it; reads are never failed', () => {
  const ordner = w.neuerOrdner('stoer');
  const d = stoerDateien(echteDateien(ordner), 2, 'wirft');
  d.schreibe('/a.bin', Buffer.from('1'));
  d.schreibe('/b.bin', Buffer.from('2'));
  assert.throws(() => d.schreibe('/c.bin', Buffer.from('3')), Stoerung);
  assert.throws(() => d.loesche('/a.bin'), Stoerung);
  assert.equal(d.zaehler, 2);
  assert.equal(d.existiert('/b.bin'), true);
  assert.equal(d.groesse('/b.bin'), 1);
  assert.deepEqual(d.liste('/').map((e) => e.name).sort(), ['a.bin', 'b.bin']);
  assert.throws(() => stoerDateien(echteDateien(ordner), 0, 'haelt').sync(), Gehalten);
});

test('the real file layer: temporary name, re-read check before the rename, nothing outside the root, no link followed', () => {
  const ordner = w.neuerOrdner('echt');
  const aussen = w.neuerOrdner('aussen');
  const d = echteDateien(ordner);
  d.schreibe('/x/y/z.bin', Buffer.from('abc'));
  assert.equal(d.groesse('/x/y/z.bin'), 3);
  assert.throws(() => d.schreibe('/x/y/z.bin', Buffer.from('neu'), () => { throw new CdjFehler('pdb_pruefung'); }), (e) => e.code === 'pdb_pruefung');
  assert.equal(d.lies('/x/y/z.bin').toString(), 'abc', 'the old file stays');
  assert.deepEqual(d.liste('/x/y').map((e) => e.name), ['z.bin'], 'the temporary file is gone');
  for (const boese of ['/../aussen/x', '/x/../../aussen/x', '/a\\b', 'relativ', '/a/\0b']) {
    assert.throws(() => d.schreibe(boese, Buffer.from('x')), (e) => e instanceof CdjFehler && e.code === 'name_unzulaessig', boese);
  }
  fs.symlinkSync(aussen, path.join(ordner, 'link'));
  assert.throws(() => d.schreibe('/link/datei.bin', Buffer.from('x')), (e) => e instanceof CdjFehler && e.code === 'ziel_belegt');
  assert.deepEqual(fs.readdirSync(aussen), [], 'nothing written through the link');
  fs.symlinkSync(path.join(aussen, 'ziel'), path.join(ordner, 'x', 'dat.bin'));
  assert.throws(() => d.schreibe('/x/dat.bin', Buffer.from('x')), (e) => e instanceof CdjFehler && e.code === 'ziel_belegt');
  assert.equal(d.existiert('/link/datei.bin'), false);
  d.loesche('/x/dat.bin');
  assert.ok(fs.lstatSync(path.join(ordner, 'x', 'dat.bin')).isSymbolicLink(), 'a link is never removed through the layer');
  d.loesche('/x/y');
  assert.ok(fs.existsSync(path.join(ordner, 'x', 'y')), 'a folder that is not empty stays');
  d.loesche('/x/y/z.bin');
  d.loesche('/x/y');
  d.loesche('/gibt/es/nicht');
  assert.ok(!fs.existsSync(path.join(ordner, 'x', 'y')));
});

// ---------------------------------------------------------------- recovery at every change

test('a fault at every change of a run that adds, keeps and removes: the old database still reads, a clean repeat ends in the same tree', async () => {
  // state A: tracks 1 and 2 on the stick; run B: track 2 stays, tracks 3 and 4 come, track 1 leaves
  const basis = neuerStick(w);
  const a = await plane(fixtur, basis, [S1, S2]);
  await fuehreAus(a, kontext(fixtur, basis), echteDateien(basis.wurzel), nichts, keinAbbruch());
  const b = await plane(fixtur, basis, [S2, S3, S4]);
  assert.deepEqual([b.neu.length, b.entfernt.length, b.gleich], [2, 1, 1]);
  const dbA = dbBytes(basis);
  const kopie = () => {
    const st = { wurzel: w.neuerOrdner('stick'), reg: w.neuerOrdner('reg') };
    fs.cpSync(basis.wurzel, st.wurzel, { recursive: true });
    fs.cpSync(basis.reg, st.reg, { recursive: true });
    return st;
  };
  // the uninterrupted run gives the reference tree and the number of changes
  const ref = kopie();
  const zaehlend = stoerDateien(echteDateien(ref.wurzel), Number.MAX_SAFE_INTEGER, 'wirft');
  await fuehreAus(b, kontext(fixtur, ref), zaehlend, nichts, keinAbbruch());
  const N = zaehlend.zaehler;
  assert.ok(N >= 14, `the run has ${N} changes`);
  const refBaum = baum(ref.wurzel);
  assert.equal(liesExport(refBaum.get(path.join('PIONEER', 'rekordbox', 'export.pdb'))).tracks.length, 3);

  for (let n = 0; n < N; n++) {
    const st = kopie();
    const art = n % 2 === 0 ? 'wirft' : 'haelt';
    const ctx = kontext(fixtur, st, { unit: 'lauf-einheit', lebt: tot });
    await assert.rejects(fuehreAus(b, ctx, stoerDateien(echteDateien(st.wurzel), n, art), nichts, keinAbbruch()),
      art === 'wirft' ? Stoerung : Gehalten, `fault ${n}`);
    const roh = dbBytes(st);
    const gelesen = liesExport(roh);
    assert.deepEqual(gelesen.hinweise, [], `database after fault ${n} reads`);
    assert.ok(gelesen.tracks.length === 2 || gelesen.tracks.length === 3, `track rows after fault ${n}`);
    if (gelesen.tracks.length === 2) assert.ok(roh.equals(dbA), `the old database is untouched after fault ${n}`);
    // never a row without its files while the old database is in place: A's tracks are still complete unless the removal started
    if (gelesen.tracks.length === 2) {
      assert.ok(liesStick(st.wurzel).tracks.every((t) => t.gesund.audio && t.gesund.anlz), `files of the old rows after fault ${n}`);
    }
    await fuehreAus(b, ctx, echteDateien(st.wurzel), nichts, keinAbbruch());
    gleicheBaeume(assert, baum(st.wurzel), refBaum, `repeat after fault ${n}`);
    assert.ok(!fs.existsSync(path.join(st.wurzel, 'PIONEER', 'cdj-lock')));
  }
});

test('removal order: a stop right after the new database leaves only orphans, never a row without files; the next run deletes them', async () => {
  const st = neuerStick(w);
  const a = await plane(fixtur, st, [S1, S2]);
  await fuehreAus(a, kontext(fixtur, st), echteDateien(st.wurzel), nichts, keinAbbruch());
  const b = await plane(fixtur, st, [S2]);
  // find the change number of the database write by recording a copy run
  const kopie = { wurzel: w.neuerOrdner('stick'), reg: w.neuerOrdner('reg') };
  fs.cpSync(st.wurzel, kopie.wurzel, { recursive: true });
  fs.cpSync(st.reg, kopie.reg, { recursive: true });
  const probe = stoerDateien(echteDateien(kopie.wurzel), Number.MAX_SAFE_INTEGER, 'wirft');
  await fuehreAus(b, kontext(fixtur, kopie), probe, nichts, keinAbbruch());
  const nachDb = probe.bei.indexOf(`schreibe ${DB}`) + 1;
  assert.ok(nachDb > 0 && probe.bei[nachDb].startsWith('sync'), 'the flush follows the database');
  await assert.rejects(fuehreAus(b, kontext(fixtur, st), stoerDateien(echteDateien(st.wurzel), nachDb + 1, 'wirft'), nichts, keinAbbruch()), Stoerung);
  const inhalt = liesStick(st.wurzel);
  assert.deepEqual(inhalt.tracks.map((t) => t.id), [b.satz[0].id], 'the database has no row for the leaving track');
  assert.ok(inhalt.tracks.every((t) => t.gesund.audio && t.gesund.anlz), 'every row has its files');
  assert.ok(inhalt.waisen.audio.length + inhalt.waisen.anlz.length > 0, 'the files of the leaving track are orphans');
  await fuehreAus(b, kontext(fixtur, st), echteDateien(st.wurzel), nichts, keinAbbruch());
  assert.deepEqual(liesStick(st.wurzel).waisen, { anlz: [], audio: [] });
});

// ---------------------------------------------------------------- the database check

test('a database that fails its own re-read check is never moved into place: the old one reads, the finished tracks stay', async () => {
  const st = neuerStick(w);
  const a = await plane(fixtur, st, [S1]);
  await fuehreAus(a, kontext(fixtur, st), echteDateien(st.wurzel), nichts, keinAbbruch());
  const alt = dbBytes(st);
  const b = await plane(fixtur, st, [S1, S2]);
  // a writer that loses a row: the file is well formed but does not hold what was asked for, so only the count of the re-read check can see it
  const nurEiner = (tracks, baum) => baum.map((k) => ({ ...k, tracks: k.tracks.filter((id) => id === tracks[0].id) }));
  const kaputt = (tracks, baum, opt) => schreibeExportPdb(tracks.slice(0, 1), nurEiner(tracks, baum), opt);
  await assert.rejects(fuehreAus(b, kontext(fixtur, st, { schreibeExport: kaputt }), echteDateien(st.wurzel), nichts, keinAbbruch()),
    (e) => e instanceof CdjFehler && e.code === 'pdb_pruefung');
  assert.ok(dbBytes(st).equals(alt), 'the old database is in place');
  assert.deepEqual([...baum(st.wurzel).keys()].filter((n) => /cdj-tmp/.test(n)), [], 'no temporary file is left');
  assert.deepEqual(liesStick(st.wurzel).tracks.length, 1);
});

// ---------------------------------------------------------------- our tree: strays and links

test('stray temporary names of this tool are deleted at the start, names of any other form stay', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, [S1]);
  const stray = ['Contents/x.mp3.cdj-tmp-00ff00ff', 'PIONEER/rekordbox/export.pdb.cdj-tmp-0123456789ab',
    `${plan.satz[0].anlz_ordner.slice(1)}/ANLZ0000.DAT.cdj-tmp-deadbeef01`];
  const fremd = ['Contents/mein.tmp', 'PIONEER/rekordbox/export.pdb.tmp-1234', 'PIONEER/notiz.cdj-tmp-xyz'];
  for (const r of [...stray, ...fremd]) {
    fs.mkdirSync(path.dirname(path.join(st.wurzel, r)), { recursive: true });
    fs.writeFileSync(path.join(st.wurzel, r), 'x');
  }
  await fuehreAus(plan, kontext(fixtur, st), echteDateien(st.wurzel), nichts, keinAbbruch());
  for (const r of stray) assert.ok(!fs.existsSync(path.join(st.wurzel, r)), `${r} is deleted`);
  for (const r of fremd) assert.ok(fs.existsSync(path.join(st.wurzel, r)), `${r} stays`);
});

test('a planted link in Contents is refused for that track; nothing is written through it, the other tracks are written', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, [S1, S2, S3]);
  const aussen = w.neuerOrdner('aussen');
  const ersterOrdner = plan.satz[0].stick_pfad.split('/')[2];                   // /Contents/<artist>/...
  fs.mkdirSync(path.join(st.wurzel, 'Contents'), { recursive: true });
  fs.symlinkSync(aussen, path.join(st.wurzel, 'Contents', ersterOrdner));
  const b = await fuehreAus(plan, kontext(fixtur, st), echteDateien(st.wurzel), nichts, keinAbbruch());
  assert.deepEqual(fs.readdirSync(aussen), [], 'nothing was written through the link');
  assert.ok(b.abgelehnt.length >= 1 && b.abgelehnt.every((x) => x.grund === 'ziel_belegt'));
  const geschrieben = new Set(liesExport(dbBytes(st)).tracks.map((t) => t.id));
  for (const x of b.abgelehnt) assert.ok(!geschrieben.has(plan.satz.find((e) => e.sha === x.sha).id));
  assert.equal(geschrieben.size + b.abgelehnt.length, 3);
});

test('a link where Contents or PIONEER belongs ends the run before any change: ziel_belegt, nothing written through it', async () => {
  for (const ordner of ['Contents', 'PIONEER']) {
    const st = neuerStick(w);
    const plan = await plane(fixtur, st, [S1]);
    const aussen = w.neuerOrdner('aussen');
    fs.rmSync(path.join(st.wurzel, ordner), { recursive: true, force: true });
    fs.symlinkSync(aussen, path.join(st.wurzel, ordner));
    const d = stoerDateien(echteDateien(st.wurzel), Number.MAX_SAFE_INTEGER, 'wirft');
    await assert.rejects(fuehreAus(plan, kontext(fixtur, st), d, nichts, keinAbbruch()), (e) => e instanceof CdjFehler && e.code === 'ziel_belegt');
    assert.equal(d.zaehler, 0, `${ordner}: no change`);
    assert.deepEqual(fs.readdirSync(aussen), [], `${ordner}: nothing written through the link`);
  }
});

// ---------------------------------------------------------------- the stick before the first write

test('the checks of the stick run before the first change; a refusal leaves the stick untouched and the lock released', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, [S1]);
  const vorher = baum(st.wurzel);
  for (const grund of ['kein_stick', 'stick_nur_lesen', 'stick_dateisystem']) {
    const inner = echteDateien(st.wurzel);
    const d = stoerDateien(inner, Number.MAX_SAFE_INTEGER, 'wirft');
    const pruefeStick = () => { throw new CdjFehler(grund); };
    await assert.rejects(fuehreAus(plan, kontext(fixtur, st, { unit: 'lauf-einheit', lebt: tot, pruefeStick }), d, nichts, keinAbbruch()),
      (e) => e instanceof CdjFehler && e.code === grund);
    assert.equal(d.zaehler, 0, `${grund}: no change`);
  }
  gleicheBaeume(assert, baum(st.wurzel), vorher, 'the stick after the refusals');
});

/** One mountinfo line for a mount point in the scratch area. */
const mountzeile = (mount, typ, opt = 'rw,relatime', superOpt = 'rw') => `501 29 8:17 / ${mount} ${opt} shared:1 - ${typ} /dev/sdz1 ${superOpt}`;
const STAT = () => ({ bloecke: 1_000_000, frei: 500_000, groesse: 4096 });

test('pruefeStickVorSchreiben: a pulled stick, a stick remounted read-only and an exFAT stick are refused with their codes', () => {
  const ordner = w.neuerOrdner('mount');
  const q = (text) => ({ mountinfo: text, statvfs: STAT, wurzeln: [`${path.dirname(ordner)}/`] });
  assert.doesNotThrow(() => pruefeStickVorSchreiben(ordner, q(mountzeile(ordner, 'vfat'))));
  assert.throws(() => pruefeStickVorSchreiben(ordner, q(mountzeile(ordner, 'vfat', 'ro,relatime', 'ro'))), (e) => e.code === 'stick_nur_lesen');
  assert.throws(() => pruefeStickVorSchreiben(ordner, q(mountzeile(ordner, 'exfat'))), (e) => e.code === 'stick_dateisystem');
  assert.throws(() => pruefeStickVorSchreiben(path.join(ordner, 'weg'), q('')), (e) => e.code === 'kein_stick');
  assert.doesNotThrow(() => pruefeStickVorSchreiben(ordner, q('')), 'a plain folder that is not a detected stick is allowed (folder mode and tests)');
});

// ---------------------------------------------------------------- a stick that disappears

test('the stick disappears mid-run: stick_weg, finished tracks are kept in the registry, the previous database reads once it is back', async () => {
  const st = neuerStick(w);
  const a = await plane(fixtur, st, [S1]);
  await fuehreAus(a, kontext(fixtur, st), echteDateien(st.wurzel), nichts, keinAbbruch());
  const alt = dbBytes(st);
  const b = await plane(fixtur, st, [S1, S2, S3]);
  const inner = echteDateien(st.wurzel);
  const weg = `${st.wurzel}.weg`;
  let n = 0;
  const ziehen = { ...inner, kopiere: (v, nach) => {
    if (++n === 2) { fs.renameSync(st.wurzel, weg); throw Object.assign(new Error('ENODEV: the stick is gone'), { code: 'ENODEV' }); }
    inner.kopiere(v, nach);
  } };
  const bericht = await fuehreAus(b, kontext(fixtur, st), ziehen, nichts, keinAbbruch());
  assert.equal(bericht.ende, 'stick_weg');
  fs.renameSync(weg, st.wurzel);
  assert.ok(dbBytes(st).equals(alt), 'the previous database is intact');
  assert.deepEqual(liesExport(dbBytes(st)).hinweise, []);
  const c = await fuehreAus(b, kontext(fixtur, st), echteDateien(st.wurzel), nichts, keinAbbruch());
  assert.equal(c.ende, 'fertig');
  assert.equal(liesExport(dbBytes(st)).tracks.length, 3);
});
