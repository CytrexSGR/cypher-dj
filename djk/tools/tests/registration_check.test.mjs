// registration_check.mjs against small trees: the shapes it must turn red on, with file and line, and the shapes it must leave alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CHECK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'registration_check.mjs');
const HEAD = "import test from 'node:test';\n";

/** Runs the check over a fresh repository holding these files (name -> lines). */
function check(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'registration-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
  for (const [name, lines] of Object.entries(files)) fs.writeFileSync(path.join(root, name), HEAD + lines.join('\n') + '\n');
  return spawnSync(process.execPath, [CHECK, '--root', root], { encoding: 'utf8' });
}

const RED = {
  'import_between.test.mjs': [["test('a', () => {});", "const x = await import('node:fs');", "test('b', () => {});"], 3],
  'awaited_test.test.mjs': [["await test('a', () => {});", "test('b', () => {});"], 2],
  'in_loop.test.mjs': [['for (const n of [1, 2]) {', '  const v = await Promise.resolve(n);', "  test(`t${v}`, () => {});", '}'], 3],
  'helper.test.mjs': [["const one = (n) => test(n, () => {});", "one('a');", 'await Promise.resolve();', "one('b');"], 4],
  'callback.test.mjs': [["['a'].forEach((n) => test(n, () => {}));", 'await Promise.resolve();'], 3],
};

test('an await behind a registered test is red and named with file and line', (t) => {
  for (const [name, [lines, line]] of Object.entries(RED)) {
    const r = check(t, { [name]: lines });
    assert.equal(r.status, 1, `${name}: ${r.stdout}${r.stderr}`);
    assert.ok(r.stdout.includes(`${name}:${line}: top-level await`), `${name}: ${r.stdout}`);
  }
});

test('set-up before the first test, hooks, awaits inside functions and text in a string stay green', (t) => {
  const r = check(t, {
    'clean.test.mjs': ['test.after(() => {});', "const x = await import('node:fs');", "test('a', async () => { await x; });",
      'async function later() { await x; }', "const child = `await import('y');`;", "test('b', () => /await/.test(child));"],
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok \(1 test files\)/);
});
