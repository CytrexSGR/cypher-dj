// node --test tests/arr_machine.test.mjs: machine tracks in the stand-in (INTERFACES 4.11 "Machine tracks in the playback", 5.13; groove machines, task 0).
// The playback file <arr_ordner>/wiedergabe-1.json is the valid part of the shared fixture maschine_strom_beispiel.json (without `faelle`).
// zelle_start on a machine track: zelle 1..16 up to the length of mzellen, versatz_beats 0, zelle_leer for a null entry; /zustand/zelle with versatz 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { neuerKern } from '../module.mjs';
import { kodiere } from '../osc.mjs';
import { arbeitsbestand } from './help.mjs';

const fixture = JSON.parse(fs.readFileSync(new URL('../../maschine_strom_beispiel.json', import.meta.url), 'utf8'));
function kern() {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'attrappe-arr-'));
  const { faelle, ...datei } = fixture;
  fs.writeFileSync(path.join(ordner, 'wiedergabe-1.json'), JSON.stringify(datei));
  const log = [];
  const K = neuerKern({ cfg: { arbeitsbestand: arbeitsbestand(), arr_ordner: ordner }, mutationen: [], sende: (m) => { if (m.ports.includes(1)) log.push(m); } });
  K.empfange(kodiere('/k/hallo', 'sii', ['t', 1, 1]), { port: 1 });
  const bis = (s) => { while (K.jetzt <= s) K.block(); };
  const cmd = (adr, typen, werte) => K.empfange(kodiere(adr, typen, werte), { port: 1 });
  const start = (id, spur, zelle, ab, versatz = 0) => cmd('/k/arr/zelle_start', 'hssidd', [BigInt(id), 'andreas', spur, zelle, ab, versatz]);
  cmd('/k/arr/laden', 'hsi', [90n, 'andreas', 1]);
  bis(2000);
  return { K, log, bis, start, ordner };
}
const grund = (log, id) => log.filter((m) => m.adresse === '/q' && m.werte[0] === BigInt(id)).map((m) => `${m.werte[2]}${m.werte[5] ? '/' + m.werte[5] : ''}`);
const letzter = (log, spur) => log.filter((m) => m.adresse === '/zustand/zelle' && m.werte[0] === spur).map((m) => m.werte).at(-1);

test('arr_maschine: cell 3 of a machine track starts: 1 then 3, /zustand/zelle zelle 3, versatz 0', () => {
  const { K, log, bis, start, ordner } = kern();
  const ab = K.uhr.beat(K.jetzt) + 8;
  start(1, 'm1', 3, ab);
  bis(Math.ceil(K.uhr.sample(ab)) + 2000);
  assert.deepEqual(grund(log, 1), ['1', '3']);
  const z = letzter(log, 'm1');
  assert.deepEqual([z[1], z[3], z[4], z[5]], [3, ab, 0, -1]);   // zelle, ab_beat, versatz_beats, wartend
  fs.rmSync(ordner, { recursive: true, force: true });
});

test('arr_maschine: an empty slot is zelle_leer, a cell above the length and a versatz are ausserhalb_bereich', () => {
  const { K, log, bis, start, ordner } = kern();
  const ab = K.uhr.beat(K.jetzt) + 8;
  start(2, 'm1', 2, ab);          // null entry
  start(3, 'm1', 4, ab);          // mzellen has 3 entries
  start(4, 'm1', 1, ab, 0.5);     // versatz_beats on a machine track
  start(5, 'm2', 2, ab);          // the bk machine track has 1 entry
  bis(2000 + 100);
  assert.deepEqual(grund(log, 2), ['6/zelle_leer']);
  assert.deepEqual(grund(log, 3), ['6/ausserhalb_bereich']);
  assert.deepEqual(grund(log, 4), ['6/ausserhalb_bereich']);
  assert.deepEqual(grund(log, 5), ['6/ausserhalb_bereich']);
  assert.equal(K.arr.zellenWarten.size, 0);
  fs.rmSync(ordner, { recursive: true, force: true });
});

test('arr_maschine: loop deck behaviour stays: an unknown id takes cells 1..8 only, never zelle_leer', () => {
  const { K, log, bis, start, ordner } = kern();
  const ab = K.uhr.beat(K.jetzt) + 8;
  start(6, 'loop/1', 9, ab);
  start(7, 'loop/1', 8, ab, 1.5);
  bis(2000 + 100);
  assert.deepEqual(grund(log, 6), ['6/ausserhalb_bereich']);
  assert.deepEqual(grund(log, 7), ['1']);
  fs.rmSync(ordner, { recursive: true, force: true });
});

test('arr_maschine: geraet_wert on a machine track is accepted with receipt 1 only and kept; refusals spur_bereich and ausserhalb_bereich', () => {
  const { K, log, bis, ordner } = kern();
  const wert = (id, spur, param, w) => K.empfange(kodiere('/k/arr/geraet_wert', 'hssif', [BigInt(id), 'andreas', spur, param, w]), { port: 1 });
  wert(10, 'm1', 2, 0.25);
  wert(11, 'loop/1', 2, 0.25);    // not a machine track
  wert(12, 'm1', 64, 0.25);       // param outside 0..63
  wert(13, 'm1', 0, 1.5);         // wert outside 0..1
  bis(2000 + 100);
  assert.deepEqual(grund(log, 10), ['1']);
  assert.equal(K.arr.geraetWerte.get('m1/2'), 0.25);
  assert.deepEqual(grund(log, 11), ['6/spur_bereich']);
  assert.deepEqual(grund(log, 12), ['6/ausserhalb_bereich']);
  assert.deepEqual(grund(log, 13), ['6/ausserhalb_bereich']);
  assert.equal(K.arr.geraetWerte.size, 1);
  fs.rmSync(ordner, { recursive: true, force: true });
});
