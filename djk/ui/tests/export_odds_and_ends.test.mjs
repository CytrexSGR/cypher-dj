// Export odds and ends (task t_13b61714, 13b6 item 2): one test per small item.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { raeumeExporteAuf } from '../project/exporte.ts';
import { abgabeArgumente, AbgabeFehler, wandle } from '../project/abgabe.ts';
import { messeLautheit, rund1, pruefeZiel } from '../project/loudness.ts';
import { dialogVorgabe, eigeneNach, metaBefehl, metaPruefung, startErlaubt } from '../public/production/export_dialog.js';

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-klein-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const ls = (p) => (fs.existsSync(p) ? fs.readdirSync(p).sort() : []);
const gruppe = (t, namen) => {
  const d = tmp(t), ex = path.join(d, 'proj', 'export'), bin = path.join(d, '.papierkorb', 'exporte', 'proj');
  fs.mkdirSync(ex, { recursive: true });
  for (const n of namen) fs.writeFileSync(path.join(ex, n), n);
  return { d, ex, bin };
};
const FUENF = ['p-20261001-100000.wav', 'p-20261001-100000.16bit-44k.wav', 'p-20261001-100000.320kbps-44k.mp3', 'p-20261002-100000.wav', 'p-20261003-100000.wav',
  'p-20261004-100000.wav'];

test('a rename that fails inside a group puts the master and the companions back together', (t) => {
  const a = gruppe(t, FUENF), log = [];
  let n = 0;
  const umbenenne = (von, nach) => { if (++n === 2) throw new Error('EIO'); fs.renameSync(von, nach); };   // the master moves, the first companion fails
  const r = raeumeExporteAuf({ exportOrdner: a.ex, papierkorb: a.bin, umbenenne, log: (z) => log.push(z) });
  assert.deepEqual(r.verschoben, []);
  assert.equal(r.exporte, 0);
  assert.deepEqual(ls(a.ex), [...FUENF].sort(), 'nothing is missing from the export folder');
  assert.deepEqual(ls(a.bin), [], 'and nothing is left in the bin');
  assert.deepEqual(log.map((z) => z.typ), ['export_aufraeumen_fehler']);
});

test('exporte counts the exports that moved, companions not (also in a dry run)', (t) => {
  const a = gruppe(t, FUENF);
  const trocken = raeumeExporteAuf({ exportOrdner: a.ex, papierkorb: a.bin, trocken: true });
  assert.equal(trocken.verschoben.length, 3);
  assert.equal(trocken.exporte, 1);
  const echt = raeumeExporteAuf({ exportOrdner: a.ex, papierkorb: a.bin });
  assert.equal(echt.verschoben.length, 3);
  assert.equal(echt.exporte, 1);
});

test('the CLI names the exports under moved, not the companions', (t) => {
  const d = tmp(t), wurzel = path.join(d, 'projekte'), ex = path.join(wurzel, 'eins', 'export');
  fs.mkdirSync(ex, { recursive: true });
  for (const n of FUENF) fs.writeFileSync(path.join(ex, n), n);
  const cli = path.join(import.meta.dirname, '..', 'project', 'exporte_cli.ts');
  const r = spawnSync(process.execPath, [cli, '--wurzel', wurzel], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: d, CYPHERDJ_HEIM: path.join(d, 'heim') } });
  assert.equal(r.status, 0, r.stderr);
  const z = r.stdout.split('\n').find((x) => /^eins\s/.test(x)).trim().split(/\s+/);
  assert.deepEqual(z, ['eins', '3', '1']);
});

test('wandle: the time limit kills ffmpeg, says so and leaves no .teil and no target', async (t) => {
  const d = tmp(t), ziel = path.join(d, 'z.wav'), falsch = path.join(d, 'langsam.sh');
  fs.writeFileSync(falsch, '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
  const t0 = Date.now();
  await assert.rejects(wandle({ quelle: 'x.wav', ziel, abgabe: { format: 'wav', bits: 16, rate_hz: 44100, dither: 'aus' }, ffmpeg: [falsch], zeitlimitMs: 150 }),
    (e) => e instanceof AbgabeFehler && /timed out after 150 ms/.test(e.message));
  assert.ok(Date.now() - t0 < 10_000);
  assert.deepEqual(ls(d).filter((n) => n !== 'langsam.sh'), []);
});

test('rund1 rounds exact halves away from zero, both signs', () => {
  assert.deepEqual([0.25, -0.25, 0.35, -0.35, 1.15, -1.15, 0.05, -0.05].map(rund1), [0.3, -0.3, 0.4, -0.4, 1.2, -1.2, 0.1, -0.1]);
  assert.equal(Object.is(rund1(-0.04), 0), true, '-0 is 0');
  assert.equal(rund1(-14.04), -14);
  assert.equal(pruefeZiel({ lufs_i: -13.75, true_peak_dbtp: null }, { lufs_i: -14 }).lufs_abstand, 0.3);
  assert.equal(pruefeZiel({ lufs_i: -14.25, true_peak_dbtp: null }, { lufs_i: -14 }).lufs_abstand, -0.3);
});

test('a WAV with a title only gets no bext chunk; the ISRC fields still do', () => {
  const o = { format: 'wav', bits: 24, rate_hz: 48000 };
  assert.ok(!abgabeArgumente(o, 'a', 'b', { title: 'T' }).includes('-write_bext'));
  assert.ok(!abgabeArgumente(o, 'a', 'b', { title: 'T', artist: 'A', genre: 'G' }).includes('-write_bext'));
  assert.ok(abgabeArgumente(o, 'a', 'b', { title: 'T', originator: 'cypher-dj', originator_reference: 'DEXXX2600001' }).includes('-write_bext'));
});

test('messeLautheit: an aborted signal ends the measurement at once, before and during the run', async (t) => {
  const d = tmp(t), falsch = path.join(d, 'langsam.sh');
  fs.writeFileSync(falsch, '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
  const vorab = new AbortController(); vorab.abort();
  assert.equal((await messeLautheit('x.wav', [falsch], undefined, { abbruch: vorab.signal })).loudness_fehler, 'abgebrochen');
  const ac = new AbortController(), t0 = Date.now();
  const p = messeLautheit('x.wav', [falsch], 60_000, { abbruch: ac.signal });
  setTimeout(() => ac.abort(), 100);
  const l = await p;
  assert.equal(l.loudness_fehler, 'abgebrochen');
  assert.equal(l.lufs_i, null);
  assert.ok(Date.now() - t0 < 10_000, 'killed, not waited for');
});

const projekt = (meta) => ({ name: 'P', loop: { an: false }, taktart: [4, 4], abgabe_meta: meta });
test('dialog: a tab inside a text field is refused before the dialog closes', () => {
  const z = { ...dialogVorgabe(projekt(undefined), null) };
  z.meta = { ...z.meta, titel: 'Night\tDrive' };
  assert.equal(metaPruefung(z.meta).titel, false);
  assert.equal(startErlaubt(z, null), false);
  z.meta.titel = '  Night Drive\t';   // the ends are trimmed before sending: valid
  assert.equal(startErlaubt(z, null), true);
  z.meta.genre = 'a\nb';
  assert.equal(metaPruefung(z.meta).genre, false);
});

test('dialog: the remembered artist alone is not written into the project while the tags are off', () => {
  const g = { v: 1, vorgabe: 'master', ziel: 'aus', ausklang_beats: 0, mit_meta: false, kuenstler: 'Cytrex' };
  const z = dialogVorgabe(projekt(undefined), g);
  assert.equal(z.meta.kuenstler, 'Cytrex');
  assert.equal(metaBefehl(projekt(undefined), z), null, 'tags off: nothing is written silently');
  z.meta.kuenstler = 'Other';
  assert.deepEqual(metaBefehl(projekt(undefined), z), { befehl: 'abgabe_meta_setzen', kuenstler: 'Other' }, 'an edit still goes');
  const an = dialogVorgabe(projekt(undefined), { ...g, mit_meta: true });
  assert.deepEqual(metaBefehl(projekt(undefined), an), { befehl: 'abgabe_meta_setzen', kuenstler: 'Cytrex' }, 'tags on: as before');
});

test('dialog: the set never overwrites the custom rows of the mix', () => {
  const mix = [{ format: 'wav', bits: 24, rate_hz: 48000 }, { format: 'mp3', kbps: 320, rate_hz: 44100 }];
  const eine = [{ format: 'flac', bits: 24, rate_hz: 44100 }];
  assert.deepEqual(eigeneNach({ modus: 'spuren', zeilen: eine }, mix), mix);
  assert.deepEqual(eigeneNach({ modus: 'mix', zeilen: eine }, mix), eine);
});
