// Library health (library plan task 21): the list of hidden tracks, a small file in the state folder of the preparation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { leseAusgeblendet, aendereAusgeblendet, AUSGEBLENDET_DATEI } from '../ausgeblendet.ts';
import { tmpOrdner } from './support/kit_build.mjs';

const MID = (n) => n.toString(16).padStart(16, 'b');

test('no file, an empty folder name or a damaged file read as an empty list', (t) => {
  const d = tmpOrdner(t, 'ausgeblendet-');
  assert.deepEqual(leseAusgeblendet(path.join(d, 'gibtsnicht')), []);
  assert.deepEqual(leseAusgeblendet(''), []);
  fs.writeFileSync(path.join(d, AUSGEBLENDET_DATEI), '{ not json');
  assert.deepEqual(leseAusgeblendet(d), []);
  fs.writeFileSync(path.join(d, AUSGEBLENDET_DATEI), JSON.stringify({ ausgeblendet: [MID(1), 'zz', 7, MID(2).toUpperCase(), MID(1)] }));
  assert.deepEqual(leseAusgeblendet(d), [MID(1)], 'only distinct 16 character hex ids count');
});

test('hiding adds ids, showing removes them, the answer says how many changed', (t) => {
  const d = tmpOrdner(t, 'ausgeblendet-');
  const ordner = path.join(d, 'neu');   // the folder is made on the first write
  assert.deepEqual(aendereAusgeblendet(ordner, [MID(2), MID(1), MID(2)], true), { ausgeblendet: [MID(1), MID(2)], geaendert: 2 });
  assert.deepEqual(aendereAusgeblendet(ordner, [MID(1), MID(3)], true), { ausgeblendet: [MID(1), MID(2), MID(3)], geaendert: 1 });
  assert.deepEqual(aendereAusgeblendet(ordner, [MID(2), MID(9)], false), { ausgeblendet: [MID(1), MID(3)], geaendert: 1 });
  assert.deepEqual(leseAusgeblendet(ordner), [MID(1), MID(3)]);
  assert.deepEqual(aendereAusgeblendet(ordner, [MID(1)], true), { ausgeblendet: [MID(1), MID(3)], geaendert: 0 });
});

test('the file is written whole (temp name and rename) and leaves no temp file behind', (t) => {
  const d = tmpOrdner(t, 'ausgeblendet-');
  aendereAusgeblendet(d, [MID(1)], true);
  assert.deepEqual(fs.readdirSync(d), [AUSGEBLENDET_DATEI]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, AUSGEBLENDET_DATEI), 'utf8')), { ausgeblendet: [MID(1)] });
});

test('a change by another process is seen at the next read (the reader keeps no stale copy)', (t) => {
  const d = tmpOrdner(t, 'ausgeblendet-');
  aendereAusgeblendet(d, [MID(1)], true);
  assert.deepEqual(leseAusgeblendet(d), [MID(1)]);
  fs.writeFileSync(path.join(d, AUSGEBLENDET_DATEI), JSON.stringify({ ausgeblendet: [MID(1), MID(2)] }));
  assert.deepEqual(leseAusgeblendet(d), [MID(1), MID(2)]);
});
