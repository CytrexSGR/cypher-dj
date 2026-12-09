// Library health (library plan task 21): the catalog reader drops hidden tracks. A row is a work, which may hold several files (`shas`): it goes only
// when every one of its files is hidden, so hiding the extra copy of a work never hides the copy that stays.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Katalog } from '../catalog.ts';
import { baueKatalog, ksha } from './support/catalog.mjs';

const mid = (n) => ksha(n).slice(0, 16);
function bau(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-ausgeblendet-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const zeilen = [
    { n: 1, typ: 'track', werk_id: 1, titel: 'Alone' },
    { n: 2, typ: 'track', werk_id: 2, titel: 'Twins', shas: `${ksha(2)} ${ksha(3)}` },
    { n: 4, typ: 'track', werk_id: 3, titel: 'Copy A', mix: 'same audio' },
    { n: 5, typ: 'track', werk_id: 4, titel: 'Copy B', mix: 'same audio' },
    { n: 6, typ: 'oneshot', name: 'kick', instrument: 'kick' },
    { n: 7, typ: 'track', werk_id: 5, titel: 'Same Work', shas: `${ksha(7)} ${ksha(8)}`, pfad: '/musik/sw-7.mp3' },
    { n: 9, typ: 'track', werk_id: 6, titel: 'Other Work', shas: `${ksha(9)} ${ksha(10)}`, pfad: '/musik/ow-9.mp3' },
  ];
  return new Katalog(baueKatalog(dir, zeilen));
}
const titel = (k, f) => k.seite('track', f, 'titel', false, 0, 100).zeilen.map((z) => z.titel);

test('seite: a hidden track is gone from the page and from the count, and comes back when the list is empty', (t) => {
  const k = bau(t);
  assert.deepEqual(titel(k, {}), ['Alone', 'Copy A', 'Copy B', 'Other Work', 'Same Work', 'Twins']);
  const r = k.seite('track', { ausgeblendet: [mid(5)] }, 'titel', false, 0, 100);
  assert.deepEqual(r.zeilen.map((z) => z.titel), ['Alone', 'Copy A', 'Other Work', 'Same Work', 'Twins']);
  assert.equal(r.gesamt, 5);
  assert.deepEqual(titel(k, { ausgeblendet: [] }), ['Alone', 'Copy A', 'Copy B', 'Other Work', 'Same Work', 'Twins'], 'an empty list is no filter');
  assert.equal(k.seite('track', {}, 'titel', false, 0, 100).gesamt, 6, 'the count without the list is not remembered from the one with it');
});

test('seite: a work with two files stays while one of them is shown, and goes when both are hidden', (t) => {
  const k = bau(t);
  assert.ok(titel(k, { ausgeblendet: [mid(3)] }).includes('Twins'), 'the second file hidden: the work stays');
  assert.ok(titel(k, { ausgeblendet: [mid(2)] }).includes('Twins'), 'the first file hidden: the work stays too');
  assert.ok(!titel(k, { ausgeblendet: [mid(2), mid(3)] }).includes('Twins'));
});

test('seite: ids the catalog does not know are ignored, other types are not touched, and it combines with other filters', (t) => {
  const k = bau(t);
  assert.deepEqual(titel(k, { ausgeblendet: ['0123456789abcdef'] }), ['Alone', 'Copy A', 'Copy B', 'Other Work', 'Same Work', 'Twins']);
  assert.equal(k.seite('oneshot', {}, 'name', false, 0, 100).gesamt, 1);
  assert.deepEqual(titel(k, { ausgeblendet: [mid(4)], text: 'copy' }), ['Copy B']);
});

test('seite: a long list (2000 ids) is one query and still answers', (t) => {
  const k = bau(t);
  const viele = Array.from({ length: 2000 }, (_, i) => `${i.toString(16).padStart(16, '0')}`);
  assert.deepEqual(titel(k, { ausgeblendet: [...viele, mid(1)] }), ['Copy A', 'Copy B', 'Other Work', 'Same Work', 'Twins']);
});

// A copy that lives in the same catalog row (the same work) as the file that stays cannot be taken out of the list: the row keeps its shown file.
// `ausblendbar` tells which of the given copies really leave the list when all of them are hidden.
test('ausblendbar: a copy in its own row can go, a copy in the row of the kept file cannot', (t) => {
  const k = bau(t);
  assert.deepEqual(k.ausblendbar([mid(5)], []), [mid(5)], 'Copy B has its own row');
  assert.deepEqual(k.ausblendbar([mid(8)], []), [], 'the second file of Same Work sits in the row of the kept file');
});

test('ausblendbar: a row goes when all its files are copies of the group or hidden already', (t) => {
  const k = bau(t);
  assert.deepEqual(k.ausblendbar([mid(2), mid(3)], []).sort(), [mid(2), mid(3)].sort(), 'both files of Twins together');
  assert.deepEqual(k.ausblendbar([mid(9)], []), [], 'one file of a two-file row alone does not remove the row');
  assert.deepEqual(k.ausblendbar([mid(9)], [mid(10)]), [mid(9)], 'the other file was hidden before');
});

test('ausblendbar: unknown ids and other types are never effective,', (t) => {
  const k = bau(t);
  assert.deepEqual(k.ausblendbar(['0123456789abcdef', mid(6)], []), []);
  assert.deepEqual(k.ausblendbar([], []), []);
});
