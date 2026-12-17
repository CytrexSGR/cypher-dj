// The check djk/tools/ci/ui_gaps_nur_weniger.py (called from sieb.sh): the frozen UI gap list may only shrink against the merge base.
// Each case builds a throw-away git repository with the list at two commits, so the real repository is never touched.
// Reads: djk/tools/ui_luecken.txt (the file the check guards; the cases use a copy of its shape).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SKRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'tools', 'ci', 'ui_gaps_nur_weniger.py');
const DATEI = 'djk/tools/ui_luecken.txt';
const git = (dir, ...a) => { const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };

/** a repository whose commits hold the given list texts in order (null = the file is absent in that commit); returns the check's { status, out } */
function pruefe(staende) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ul-nw-'));
  try {
    git(dir, 'init', '-q');
    fs.mkdirSync(path.join(dir, 'djk/tools'), { recursive: true });
    staende.forEach((text, i) => {
      fs.writeFileSync(path.join(dir, 'x.txt'), `${i}`);   // every commit changes something, also when the list text repeats
      if (text !== null) fs.writeFileSync(path.join(dir, DATEI), text);
      git(dir, 'add', '-A');
      git(dir, 'commit', '-q', '-m', `c${i}`);
    });
    const r = spawnSync('python3', [SKRIPT, '--repo', dir], { encoding: 'utf8' });
    return { status: r.status, out: r.stdout + r.stderr };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const kopf = '# header\n';
const zeile = (m, p) => `${m} ${p} # NUTZER # a reason\n`;

test('the gap list grows by one route: red, the new route is named', () => {
  const r = pruefe([kopf + zeile('GET', '/a'), kopf + zeile('GET', '/a') + zeile('POST', '/neu/weg')]);
  assert.equal(r.status, 1);
  assert.match(r.out, /POST \/neu\/weg is new/);
  assert.doesNotMatch(r.out, /GET \/a is new/);
});

test('the gap list shrinks or stays: green; a changed category or reason is not a new route', () => {
  assert.equal(pruefe([kopf + zeile('GET', '/a') + zeile('GET', '/b'), kopf + zeile('GET', '/a')]).status, 0);
  assert.equal(pruefe([kopf + zeile('GET', '/a'), kopf + zeile('GET', '/a')]).status, 0);
  assert.equal(pruefe([kopf + zeile('GET', '/a'), kopf + 'GET /a # ERGEBNIS # another reason\n']).status, 0);
});

test('the commit that creates the list is exempt, and so is a repository without the file', () => {
  const erst = pruefe([null, kopf + zeile('GET', '/a') + zeile('GET', '/b')]);
  assert.equal(erst.status, 0);
  assert.match(erst.out, /first commit of the list, exempt/);
  assert.equal(pruefe([null, null]).status, 0);
});
