// Call-trace probe for the temp-file-then-rename writers: records the filesystem calls each public writer makes (names, normalized paths, order) and compares
// them with tests/support/atomar_spur_golden.json. The golden was taken before the writers were moved onto atomar.ts, so a green run after the move
// proves that the same calls happen in the same order, including on a failing rename. Refresh the golden only on purpose: ATOMAR_SPUR_SCHREIBEN=1.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { schreibeHotcues, schreibeRaster } from '../deck_operation.ts';
import { schreibeSzene } from '../szene.ts';
import { merkeZuletzt } from '../project/zuletzt.ts';
import { schreibeRegister } from '../presets/register.ts';
import { schreibeWiedergabe } from '../project/playback.ts';
import { MasterAbMarke } from '../areas/proj/master_ab_marker.ts';
import { GeraeteSpeicher, standard } from '../areas/devices/store.ts';
import { sichereWerksProben } from '../sampler/werksproben.ts';
import { einsFile } from '../sampler/instrument.ts';

const GOLDEN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'support', 'atomar_spur_golden.json');
const WATCH = ['mkdirSync', 'writeFileSync', 'openSync', 'writeSync', 'fsyncSync', 'closeSync', 'renameSync', 'linkSync', 'rmSync', 'copyFileSync'];

// Runs fn with the watched fs functions wrapped; returns the normalized call list. failRename: the rename throws after it was recorded.
function spur(wurzel, fn, failRename = false) {
  const norm = (s) => String(s).split(wurzel).join('<T>').replace(new RegExp(`\\b${process.pid}\\b`, 'g'), '<PID>')
    .replace(/\.[0-9a-f]{6}\.tmp$/, '.<RND>.tmp').replace(/\.[0-9a-f]{10}\.tmp$/, '.<RND>.tmp').replace(/kaputt-\d+/, 'kaputt-<MS>');
  const calls = [], orig = {};
  for (const n of WATCH) {
    orig[n] = fs[n];
    fs[n] = (...a) => {
      const arg = a.map((x) => {
        if (typeof x === 'string') return norm(x);
        if (typeof x === 'number') return 'fd';
        return x instanceof Uint8Array ? `buf${x.length}` : JSON.stringify(x);
      });
      if (n === 'writeFileSync' && typeof a[1] === 'string') arg[1] = `str${Buffer.byteLength(a[1])}`;
      calls.push(`${n}(${arg.join(', ')})`);
      if (failRename && n === 'renameSync') throw new Error('boom');
      return orig[n](...a);
    };
  }
  let ergebnis = 'ok';
  try { fn(); } catch (e) { ergebnis = `throws ${e.message}`; } finally { for (const n of WATCH) fs[n] = orig[n]; }
  const rest = fs.readdirSync(wurzel, { recursive: true }).map(norm).sort();   // what is left on disk, so a missing cleanup shows too
  return [...calls, ergebnis, `rest ${rest.join(' ')}`];
}

const FAELLE = {
  hotcues_neu: (d) => () => schreibeHotcues(path.join(d, 'h', 'x.json'), { a: 1 }),
  hotcues_kaputt: (d) => { fs.writeFileSync(path.join(d, 'x.json'), '{'); return () => schreibeHotcues(path.join(d, 'x.json'), { a: 1 }); },
  raster: (d) => () => schreibeRaster(path.join(d, 'r', 'x.json'), 5),
  szene: (d) => () => schreibeSzene(d, 'eins', { spuren: [] }),
  zuletzt: (d) => () => merkeZuletzt(path.join(d, 'z'), 'a', new Date(0)),
  register: (d) => () => schreibeRegister(path.join(d, 'reg.json'), { format: 1, vokabular: { version: 1, pruefsumme: 'x' }, eintraege: [] }),
  wiedergabe: (d) => () => schreibeWiedergabe(d, { nr: 1 }),
  ab_marke: (d) => () => new MasterAbMarke(path.join(d, 'm', 'master_ab.json')).schreibe('s', ['a']),
  geraete: (d) => () => new GeraeteSpeicher(path.join(d, 'g', 'geraete.json')).schreibe(standard()),
  werksproben: (d) => () => sichereWerksProben(path.join(d, 'w')),
  eins_file: (d) => () => einsFile(path.join(d, 'e', 'x.json'), '{}\n'),
};
// the cases that are also run with a failing rename
const FEHLER = ['zuletzt', 'register', 'wiedergabe', 'ab_marke', 'geraete', 'eins_file', 'hotcues_neu', 'raster', 'szene'];

function alle() {
  const aus = {};
  for (const [name, bau] of Object.entries(FAELLE)) {
    for (const fehler of [false, ...(FEHLER.includes(name) ? [true] : [])]) {
      const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'djk-spur-')));
      try { aus[fehler ? `${name}!rename` : name] = spur(d, bau(d), fehler); } finally { fs.rmSync(d, { recursive: true, force: true }); }
    }
  }
  return aus;
}

test('atomic writers: the call trace equals the golden', () => {
  const ist = alle();
  if (process.env.ATOMAR_SPUR_SCHREIBEN === '1') { fs.writeFileSync(GOLDEN, `${JSON.stringify(ist, null, 1)}\n`); return; }
  assert.deepEqual(ist, JSON.parse(fs.readFileSync(GOLDEN, 'utf8')));
});
