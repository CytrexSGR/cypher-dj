// t_9f6d310c: the working stock in /dev/shm must not only grow. raeumeFassungen drops versions no deck holds that are not among the
// most recently loaded ones (byte cap); it never touches held or recent versions. The method of the page server (restart path) is run
// against a stand-in `this`.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { raeumeFassungen, fassungsSchluessel, fassungsOrdner, inArbeitsbestand } from '../working_inventory.ts';
import { raeumeFassungen as methode } from '../areas/server/lebenslauf.ts';
import { baueBestand } from './support/inventory.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-raeum-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const frisch = () => path.join(tmp, `ab${++n}`);
// a version folder of `kb` KB whose fassung.json carries the mtime `alter` seconds ago
function lege(ab, mid, bpm, fassung, kb, alter) {
  const ordner = fassungsOrdner(ab, mid, bpm, fassung);
  fs.mkdirSync(ordner, { recursive: true });
  fs.writeFileSync(path.join(ordner, 'basis.f32'), Buffer.alloc(kb * 1024));
  fs.writeFileSync(path.join(ordner, 'fassung.json'), '{}');
  const t = new Date(Date.now() - alter * 1000);
  fs.utimesSync(path.join(ordner, 'fassung.json'), t, t);
  return ordner;
}
const da = (ab, mid, bpm, fassung) => fs.existsSync(fassungsOrdner(ab, mid, bpm, fassung));

test('keeps held versions whatever their age, keeps the newest within the cap, drops the rest', () => {
  const ab = frisch();
  lege(ab, 'm1', 128, 1, 100, 5000);   // held, oldest
  lege(ab, 'm2', 128, 1, 100, 400);    // old, unheld
  lege(ab, 'm3', 128, 1, 100, 30);     // recent
  lege(ab, 'm4', 128, 1, 100, 10);     // most recent
  const r = raeumeFassungen(ab, new Set([fassungsSchluessel('m1', 128, 1)]), 310 * 1024);
  assert.ok(da(ab, 'm1', 128, 1), 'held stays');
  assert.ok(da(ab, 'm4', 128, 1) && da(ab, 'm3', 128, 1), 'the two newest fit next to the held one');
  assert.ok(!da(ab, 'm2', 128, 1), 'old and unheld goes');
  assert.deepEqual(r.geloescht, ['m2/128000_r1']);
  assert.ok(r.bytes >= 100 * 1024);
  assert.ok(!fs.existsSync(path.join(ab, 'm2')), 'the empty material folder goes with it');
});

test('a held version eats the budget first; with a cap below it nothing else stays', () => {
  const ab = frisch();
  lege(ab, 'a', 120, 1, 200, 9000);
  lege(ab, 'b', 120, 1, 50, 1);
  raeumeFassungen(ab, new Set([fassungsSchluessel('a', 120, 1)]), 100 * 1024);
  assert.ok(da(ab, 'a', 120, 1));
  assert.ok(!da(ab, 'b', 120, 1));
});

test('another version of a material survives next to the dropped one; .kopie folders are not touched', () => {
  const ab = frisch();
  lege(ab, 'm', 128, 1, 10, 9000);
  lege(ab, 'm', 130, 2, 10, 1);
  fs.mkdirSync(path.join(ab, '.kopie-1-1'));
  raeumeFassungen(ab, new Set(), 10 * 1024 + 100);
  assert.ok(!da(ab, 'm', 128, 1));
  assert.ok(da(ab, 'm', 130, 2));
  assert.ok(fs.existsSync(path.join(ab, '.kopie-1-1')));
});

test('a missing stock is no error; a folder without fassung.json is left alone', () => {
  assert.deepEqual(raeumeFassungen(path.join(tmp, 'gibt-es-nicht'), new Set()), { geloescht: [], bytes: 0, behalten: 0 });
  const ab = frisch();
  fs.mkdirSync(path.join(ab, 'x', 'fassungen', '128000_r1'), { recursive: true });
  assert.deepEqual(raeumeFassungen(ab, new Set(), 0).geloescht, []);
});

test('a load of a version already in the stock makes it the most recent one (touch)', async () => {
  const B = path.join(tmp, 'bestand');
  const MID = 'f0000000000000c1';
  baueBestand(B, [{ material_id: MID, titel: 'Gamma' }]);
  const ab = frisch();
  await inArbeitsbestand(B, ab, MID, 128, 1);
  const datei = path.join(fassungsOrdner(ab, MID, 128, 1), 'fassung.json');
  const alt = new Date(Date.now() - 86400e3);
  fs.utimesSync(datei, alt, alt);
  await inArbeitsbestand(B, ab, MID, 128, 1);
  assert.ok(Date.now() - fs.statSync(datei).mtimeMs < 60e3, 'mtime is now');
});

// The method of the page server: held = decks with status != 0 and the loaded ones; no deck state heard yet = nothing happens.
const attrappe = (ab, decks, geladen = {}, deckel = 0) => {
  const log = [];
  const t = { fassungsFrist: null, stand: { decks, geladen }, opt: { arbeitsbestand: ab, fassungenDeckel: deckel, log: (z) => log.push(z) }, kiste: { anlass: () => log.push({ typ: 'kiste' }) } };
  return { t, log };
};
const fertig = (t) => new Promise((ok) => { const w = () => (t.fassungsFrist ? setTimeout(w, 5) : ok()); w(); });

test('server method: held decks and loaded versions stay (restart path), the rest goes, the crate file is told', async () => {
  const ab = frisch();
  lege(ab, 'h1', 128, 1, 10, 9000);
  lege(ab, 'h2', 128, 1, 10, 9000);
  lege(ab, 'weg', 128, 1, 10, 9000);
  const { t, log } = attrappe(ab,
    { 1: { status: 2, material_id: 'h1', basis_bpm: 128, fassung: 1 }, 2: { status: 0, material_id: 'weg', basis_bpm: 128, fassung: 1 } },
    { 2: { material_id: 'h2', basis_bpm: 128, fassung: 1 } });
  methode.call(t, 'test', 0);
  await fertig(t);
  assert.ok(da(ab, 'h1', 128, 1) && da(ab, 'h2', 128, 1), 'held and loaded stay');
  assert.ok(!da(ab, 'weg', 128, 1), 'an emptied deck (status 0) holds nothing');
  assert.ok(log.some((z) => z.typ === 'fassungen_aufgeraeumt' && z.anzahl === 1) && log.some((z) => z.typ === 'kiste'));
});

test('server method: without any deck state nothing is removed (the core was not heard)', async () => {
  const ab = frisch();
  lege(ab, 'x', 128, 1, 10, 9000);
  const { t } = attrappe(ab, {});
  methode.call(t, 'start', 0);
  await fertig(t);
  assert.ok(da(ab, 'x', 128, 1));
});

test('server method: calls are debounced into one run', async () => {
  const ab = frisch();
  lege(ab, 'y', 128, 1, 10, 9000);
  const { t, log } = attrappe(ab, { 1: { status: 0, material_id: 'q', basis_bpm: 1, fassung: 1 } });
  methode.call(t, 'a', 20); methode.call(t, 'b', 0);
  await fertig(t);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(log.filter((z) => z.typ === 'fassungen_aufgeraeumt').length, 1);
});

test('a version carrying pad shots stays although no deck holds it and it is old (shots fire without a deck)', () => {
  const ab = frisch();
  const mitSchuss = lege(ab, 'a', 128, 1, 10, 9000);
  fs.mkdirSync(path.join(mitSchuss, 'schuesse'));
  fs.writeFileSync(path.join(mitSchuss, 'schuesse', '1.f32'), Buffer.alloc(16));
  lege(ab, 'b', 128, 1, 10, 8000);   // same age class, no shots
  raeumeFassungen(ab, new Set(), 1);
  assert.ok(da(ab, 'a', 128, 1), 'the version with a shot stays');
  assert.ok(!da(ab, 'b', 128, 1), 'the one without goes');
});
