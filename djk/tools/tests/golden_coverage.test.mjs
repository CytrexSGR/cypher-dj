// golden_coverage: key-path coverage of the golden folders against a frozen key-path list, and the writer of that list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DYNAMIC, keyPaths, loadProjects, readKeyPaths, coverage, writeKeyPaths, leaks,
} from '../golden_coverage.mjs';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.resolve(HIER, '..', 'golden_coverage.mjs');
const F4 = 'cypherdj-projekt/4';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'golden-cov-'));
const putProject = (dir, name, doc) => {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  fs.writeFileSync(path.join(dir, name, 'project.json'), JSON.stringify(doc));
};

test('keyPaths: objects, arrays and nesting', () => {
  assert.deepEqual(
    keyPaths({ a: { b: 1 }, l: [{ x: 1 }, { y: 2 }] }),
    new Set(['.a', '.a.b', '.l', '.l[].x', '.l[].y']),
  );
});

test('keyPaths: ids, user names and numbers collapse to .*', () => {
  assert.deepEqual(keyPaths({ m: { 'Kick 1': 1, '3f': 2 } }), new Set(['.m', '.m.*']));
});

test('DYNAMIC matches the map-valued keys', () => {
  for (const k of ['werte', 'parameter', 'regler', 'naechste_id', 'strom_kits']) {
    assert.ok(DYNAMIC.test(`.x.${k}.y.`), k);
  }
  assert.ok(!DYNAMIC.test('.x.werte_alt.'));
});

test('coverage leaves out a path under .werte.', () => {
  const docs = [{ format: F4, a: 1 }];
  const r = coverage(docs, ['.a', '.format', '.werte', '.werte.x', '.l[].werte.y']);
  assert.equal(r.total, 2);
  assert.equal(r.covered, 2);
  assert.equal(r.ratio, 1);
  assert.deepEqual(r.missing, []);
});

test('coverage: a /2 golden document does not count', () => {
  const r = coverage([{ format: 'cypherdj-projekt/2', a: 1 }], ['.a', '.format']);
  assert.equal(r.covered, 0);
  assert.equal(r.total, 2);
  assert.deepEqual(r.missing, ['.a', '.format']);
});

test('coverage: one golden document against four paths', () => {
  const docs = [{ format: F4, a: { b: 1 } }];
  const r = coverage(docs, ['.z', '.a.b', '.format', '.c']);
  assert.equal(r.covered, 2);
  assert.equal(r.total, 4);
  assert.equal(r.ratio, 0.5);
  assert.deepEqual(r.missing, ['.c', '.z']);
});

test('loadProjects skips a symlinked folder and a dot folder, sorted by name', () => {
  const d = tmp();
  putProject(d, 'b-one', { format: F4 });
  putProject(d, 'a-one', { format: F4 });
  putProject(d, '.hidden', { format: F4 });
  fs.symlinkSync(path.join(d, 'a-one'), path.join(d, 'linked'));
  fs.mkdirSync(path.join(d, 'empty'));
  const got = loadProjects(d);
  assert.deepEqual(got.map((p) => p.name), ['a-one', 'b-one']);
  assert.equal(got[0].doc.format, F4);
});

test('readKeyPaths ignores comments and empty lines', () => {
  const d = tmp();
  const f = path.join(d, 'k.txt');
  fs.writeFileSync(f, '# header\n\n.a\n.a.b\n# x\n');
  assert.deepEqual(readKeyPaths(f), ['.a', '.a.b']);
});

test('writeKeyPaths writes the sorted union of the /4 documents with the header', () => {
  const d = tmp();
  putProject(d, 'alpha-song', { format: F4, zed: 1, row: [{ q: 1 }] });
  putProject(d, 'beta', { format: F4, kit: { 'My Kick': 1 } });
  putProject(d, 'old', { format: 'cypherdj-projekt/2', onlyold: 1 });
  const out = path.join(d, 'out', 'key_paths.txt');
  fs.mkdirSync(path.dirname(out));
  const n = writeKeyPaths(d, out);
  const lines = fs.readFileSync(out, 'utf8').split('\n');
  assert.match(lines[0], /^# Key paths of real projects, frozen \d{4}-\d{2}-\d{2}\. Paths only, no values\.$/);
  assert.equal(lines[1], '# Written by djk/tools/golden_coverage.mjs --write; never edited by hand.');
  const paths = lines.slice(2).filter(Boolean);
  assert.deepEqual(paths, ['.format', '.kit', '.kit.*', '.row', '.row[].q', '.zed']);
  assert.equal(n, 6);
  assert.deepEqual(readKeyPaths(out), paths);
});

test('writeKeyPaths drops DYNAMIC paths', () => {
  const d = tmp();
  putProject(d, 'proj', { format: F4, werte: { x: 1 }, sp: [{ regler: { y: 1 } }] });
  const out = path.join(tmp(), 'k.txt');
  writeKeyPaths(d, out);
  assert.deepEqual(readKeyPaths(out), ['.format', '.sp']);
});

test('writeKeyPaths refuses a path that contains a corpus folder name, writes nothing', () => {
  const d = tmp();
  putProject(d, 'alpha_song', { format: F4, alpha_song_x: 1 });
  const out = path.join(tmp(), 'k.txt');
  assert.throws(() => writeKeyPaths(d, out), /alpha_song/);
  assert.equal(fs.existsSync(out), false);
});

test('writeKeyPaths: an allowed folder name that is also a field name does not block the write', () => {
  const d = tmp();
  putProject(d, 'live', { format: F4, live: { on: true } });
  const out = path.join(tmp(), 'k.txt');
  assert.throws(() => writeKeyPaths(d, out), /\.live/);
  assert.equal(writeKeyPaths(d, out, ['LIVE']) > 0, true);
  assert.equal(fs.readFileSync(out, 'utf8').includes('.live'), true);
});

test('leaks: folder name (case-insensitive, length >= 4), home path, address, at sign', () => {
  assert.equal(leaks(['.a.Secretname_x'], ['secretname']).length, 1);
  assert.equal(leaks(['.abc'], ['abc']).length, 0);
  assert.equal(leaks(['.a/' + 'home' + '/x'], []).length, 1);
  assert.equal(leaks(['.a.' + '192' + '.168.0'], []).length, 1);
  assert.equal(leaks(['.a@b'], []).length, 1);
  assert.equal(leaks(['.a.b'], ['zzzz']).length, 0);
});

test('CLI: --min 0.9 on a fixture with ratio 0.5 exits 1 and prints the coverage line', () => {
  const d = tmp();
  const golden = path.join(d, 'golden');
  putProject(golden, 'one', { format: F4 });
  const kp = path.join(d, 'k.txt');
  fs.writeFileSync(kp, '.format\n.zzz\n');
  const r = spawnSync(process.execPath, [TOOL, '--golden', golden, '--keypaths', kp, '--min', '0.9', '--missing'], { encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines[0], 'COVERAGE ratio=0.500 covered=1 paths=2');
  assert.deepEqual(lines.slice(1), ['.zzz']);
});

test('CLI: ratio at or above --min exits 0', () => {
  const d = tmp();
  const golden = path.join(d, 'golden');
  putProject(golden, 'one', { format: F4 });
  const kp = path.join(d, 'k.txt');
  fs.writeFileSync(kp, '.format\n');
  const r = spawnSync(process.execPath, [TOOL, '--golden', golden, '--keypaths', kp, '--min', '0.8'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout.trim(), 'COVERAGE ratio=1.000 covered=1 paths=1');
});

test('CLI: --write --corpus writes the list and prints the summary', () => {
  const d = tmp();
  const corpus = path.join(d, 'corpus');
  putProject(corpus, 'proj-one', { format: F4, a: 1 });
  const kp = path.join(d, 'k.txt');
  const r = spawnSync(process.execPath, [TOOL, '--write', '--corpus', corpus, '--keypaths', kp], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout.trim(), `KEYPATHS written=2 file=${kp}`);
  assert.deepEqual(readKeyPaths(kp), ['.a', '.format']);
});

test('CLI defaults resolve from the repo root, not the working directory', () => {
  const r = spawnSync(process.execPath, [TOOL], { encoding: 'utf8', cwd: os.tmpdir() });
  // key_paths.txt is written by the steering instance later: until then the tool fails with a clear message, never a path error of the cwd.
  if (r.status === 0) assert.match(r.stdout, /^COVERAGE ratio=\d\.\d{3} covered=\d+ paths=\d+/);
  else assert.match(r.stderr, /key_paths\.txt/);
});

const GOLDEN_DIR = path.resolve(HIER, '..', '..', 'ui', 'tests', 'golden', 'projekte');
const KEYPATHS_FILE = path.resolve(HIER, '..', '..', 'ui', 'tests', 'golden', 'key_paths.txt');

test('golden folders cover at least 0.80 of the frozen key-path list', () => {
  const golden = loadProjects(GOLDEN_DIR).map((p) => p.doc);
  const r = coverage(golden, readKeyPaths(KEYPATHS_FILE));
  assert.ok(r.ratio >= 0.8, `coverage ${r.ratio.toFixed(3)} below 0.80, missing:\n${r.missing.join('\n')}`);
});
