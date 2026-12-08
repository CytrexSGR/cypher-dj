import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Decision 13 of the plan: the container suite of this feature needs no test-instance letter and binds no fixed port.
// Test files may neither name the test-instance variable nor call listen() with a literal port; port 0 is the only legal literal.
const HIER = path.dirname(fileURLToPath(import.meta.url));
const NAME = ['CYPHERDJ', 'TEST', 'INSTANZ'].join('_');   // assembled, so this file does not trigger itself

function dateien(ordner) {
  const aus = [];
  for (const e of fs.readdirSync(ordner, { withFileTypes: true })) {
    const p = path.join(ordner, e.name);
    if (e.isDirectory()) aus.push(...dateien(p));
    else if (/\.(mjs|ts|js)$/.test(e.name)) aus.push(p);
  }
  return aus;
}

const TESTS = dateien(HIER);

test('the guard sees the test files of the suite', () => {
  assert.ok(TESTS.length >= 3, `found ${TESTS.length} files`);
});

test('no file of the suite mentions the test-instance variable', () => {
  const treffer = TESTS.filter((p) => fs.readFileSync(p, 'utf8').includes(NAME)).map((p) => path.relative(HIER, p));
  assert.deepEqual(treffer, []);
});

test('no file of the suite calls listen() with a literal port other than 0', () => {
  const rx = /\.listen\(\s*(\d+)\b/g;
  const treffer = [];
  for (const p of TESTS) {
    const text = fs.readFileSync(p, 'utf8');
    for (const m of text.matchAll(rx)) if (m[1] !== '0') treffer.push(`${path.relative(HIER, p)}: listen(${m[1]}`);
  }
  assert.deepEqual(treffer, []);
});

test('the pattern catches what it claims to catch', () => {
  const rx = /\.listen\(\s*(\d+)\b/g;
  const L = 's.listen(';   // assembled, so this file does not trigger itself
  assert.deepEqual([...`${L}8000, "127.0.0.1")`.matchAll(rx)].map((m) => m[1]), ['8000']);
  assert.deepEqual([...`${L} 0 )`.matchAll(rx)].map((m) => m[1]), ['0']);
  assert.deepEqual([...`${L}port)`.matchAll(rx)], []);
});
