// corpus_check: freeze and check a snapshot of projects through the load and save path of the studio.
// The corpora here are temp copies of synthetic golden folders; no real project is read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.resolve(HIER, '..', 'corpus_check.mjs');
const GOLDEN = path.resolve(HIER, '..', '..', 'ui', 'tests', 'golden', 'projekte');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-check-'));
// A corpus of golden copies, each under a neutral name.
const corpus = (names = { 'taktart-3-4': 'p1', szenen: 'p2', 'loopdeck-scheiben': 'p3' }) => {
  const dir = tmp();
  for (const [from, to] of Object.entries(names)) {
    fs.mkdirSync(path.join(dir, to));
    fs.copyFileSync(path.join(GOLDEN, from, 'project.json'), path.join(dir, to, 'project.json'));
  }
  return dir;
};
const run = (...args) => {
  const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, CYPHERDJ_CORPUS: '' } });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('freeze then check passes with CORPUS n=3 same=3 failed=0', () => {
  const dir = corpus();
  const f = run('--freeze', '--corpus', dir);
  assert.equal(f.code, 0, f.err);
  assert.match(f.out, /^FROZEN n=3$/m);
  for (const n of ['p1', 'p2', 'p3']) assert.ok(fs.existsSync(path.join(dir, n, 'expected.json')));
  const c = run('--corpus', dir);
  assert.equal(c.code, 0, c.out + c.err);
  assert.match(c.out, /^CORPUS p1 cypherdj-projekt\/4 same$/m);
  assert.match(c.out, /^CORPUS p3 \S+ same$/m);
  assert.match(c.out.trimEnd().split('\n').at(-1), /^CORPUS n=3 same=3 failed=0$/);
});

test('SHA256SUMS is in sha256sum format, sorted, with both files of every project', () => {
  const dir = corpus();
  assert.equal(run('--freeze', '--corpus', dir).code, 0);
  const lines = fs.readFileSync(path.join(dir, 'SHA256SUMS'), 'utf8').trimEnd().split('\n');
  assert.deepEqual(lines.map((l) => l.slice(66)), [
    'p1/expected.json', 'p1/project.json', 'p2/expected.json', 'p2/project.json', 'p3/expected.json', 'p3/project.json',
  ]);
  for (const l of lines) {
    assert.match(l, /^[0-9a-f]{64}  \S+$/);
    assert.equal(l.slice(0, 64), sha(path.join(dir, l.slice(66))));
  }
});

test('one byte changed in expected.json: FAILED differs, exit 1', () => {
  const dir = corpus();
  assert.equal(run('--freeze', '--corpus', dir).code, 0);
  const file = path.join(dir, 'p2', 'expected.json');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8') + ' ');
  // keep the sums in step, so the failure is the comparison and not the checksum
  const sums = fs.readFileSync(path.join(dir, 'SHA256SUMS'), 'utf8').replace(/^[0-9a-f]{64}(  p2\/expected\.json)$/m, `${sha(file)}$1`);
  fs.writeFileSync(path.join(dir, 'SHA256SUMS'), sums);
  const c = run('--corpus', dir);
  assert.equal(c.code, 1);
  assert.match(c.out, /^CORPUS p2 \S+ FAILED differs$/m);
  assert.match(c.out.trimEnd().split('\n').at(-1), /^CORPUS n=3 same=2 failed=1$/);
});

test('a project.json with an unknown top-level field fails --freeze with the checker reason and writes nothing', () => {
  const dir = corpus();
  const file = path.join(dir, 'p1', 'project.json');
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  doc.unbekanntes_feld = 1;
  fs.writeFileSync(file, JSON.stringify(doc));
  const f = run('--freeze', '--corpus', dir);
  assert.equal(f.code, 1);
  assert.match(f.err + f.out, /p1/);
  assert.match(f.err + f.out, /unbekanntes_feld/);
  assert.ok(!fs.existsSync(path.join(dir, 'SHA256SUMS')));
  for (const n of ['p1', 'p2', 'p3']) assert.ok(!fs.existsSync(path.join(dir, n, 'expected.json')), `${n} must not be frozen`);
});

test('a project of an older format does not load: --freeze names the format and writes nothing', () => {
  const dir = corpus();
  const file = path.join(dir, 'p2', 'project.json');
  const old = fs.readFileSync(file, 'utf8').replace('cypherdj-projekt/4', 'cypherdj-projekt/3');
  fs.writeFileSync(file, old);
  const f = run('--freeze', '--corpus', dir);
  assert.equal(f.code, 1);
  assert.match(f.err, /^p2: format: "cypherdj-projekt\/3" cannot be opened/m);
  assert.equal(fs.readFileSync(file, 'utf8'), old);
  assert.ok(!fs.existsSync(path.join(dir, 'SHA256SUMS')));
});

test('a project.json changed after the freeze fails sha256', () => {
  const dir = corpus();
  assert.equal(run('--freeze', '--corpus', dir).code, 0);
  const file = path.join(dir, 'p3', 'project.json');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8') + '\n');
  const c = run('--corpus', dir);
  assert.equal(c.code, 1);
  assert.match(c.out, /^CORPUS p3 \S+ FAILED sha256$/m);
  assert.match(c.out.trimEnd().split('\n').at(-1), /^CORPUS n=3 same=2 failed=1$/);
});

test('a missing folder or a missing SHA256SUMS exits 1 with CORPUS missing <path>', () => {
  const gone = path.join(tmp(), 'nope');
  const a = run('--corpus', gone);
  assert.equal(a.code, 1);
  assert.equal(a.out.trim(), `CORPUS missing ${gone}`);
  const dir = corpus();
  const b = run('--corpus', dir);
  assert.equal(b.code, 1);
  assert.equal(b.out.trim(), `CORPUS missing ${dir}`);
});

test('the corpus folder comes from CYPHERDJ_CORPUS when --corpus is absent', () => {
  const dir = corpus();
  assert.equal(run('--freeze', '--corpus', dir).code, 0);
  const r = spawnSync(process.execPath, [TOOL], { encoding: 'utf8', env: { ...process.env, CYPHERDJ_CORPUS: dir } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout.trimEnd().split('\n').at(-1), /^CORPUS n=3 same=3 failed=0$/);
});

test('a symlinked folder is not part of the corpus', () => {
  const dir = corpus();
  fs.symlinkSync(path.join(dir, 'p1'), path.join(dir, 'linked'), 'dir');
  const f = run('--freeze', '--corpus', dir);
  assert.equal(f.code, 0, f.err);
  assert.match(f.out, /^FROZEN n=3$/m);
  assert.ok(!/linked/.test(fs.readFileSync(path.join(dir, 'SHA256SUMS'), 'utf8')));
  const c = run('--corpus', dir);
  assert.match(c.out.trimEnd().split('\n').at(-1), /^CORPUS n=3 same=3 failed=0$/);
  assert.ok(!/linked/.test(c.out));
});
