// The shared temp-file-then-rename writer (atomar.ts): content, replacement, leftovers, folder creation, cleanup on failure, temp-name schemes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { schreibeAtomar, tempName } from '../atomar.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'djk-atomar-'));
const mitRenameFehler = (fn) => {
  const echt = fs.renameSync, namen = [];
  fs.renameSync = (a, b) => { namen.push(a); throw new Error('boom'); };
  try { fn(); } catch (e) { return { fehler: e.message, namen }; } finally { fs.renameSync = echt; }
  return { fehler: null, namen };
};

test('content arrives, a second write replaces it, no temp leftovers', () => {
  const d = tmp(), p = path.join(d, 'x', 'datei');
  schreibeAtomar(p, 'eins\n');
  schreibeAtomar(p, 'zwei\n');
  assert.equal(fs.readFileSync(p, 'utf8'), 'zwei\n');
  assert.deepEqual(fs.readdirSync(path.dirname(p)), ['datei']);
  fs.rmSync(d, { recursive: true, force: true });
});

test('a Buffer is written byte for byte', () => {
  const d = tmp(), p = path.join(d, 'b.f32');
  schreibeAtomar(p, Buffer.from([0, 1, 255]), { mkdir: false });
  assert.deepEqual([...fs.readFileSync(p)], [0, 1, 255]);
  fs.rmSync(d, { recursive: true, force: true });
});

test('mkdir: on by default, off leaves a missing folder to the caller', () => {
  const d = tmp();
  schreibeAtomar(path.join(d, 'a', 'b', 'x'), 'x');
  assert.ok(fs.existsSync(path.join(d, 'a', 'b', 'x')));
  assert.throws(() => schreibeAtomar(path.join(d, 'fehlt', 'x'), 'x', { mkdir: false }), { code: 'ENOENT' });
  assert.equal(fs.existsSync(path.join(d, 'fehlt')), false);
  fs.rmSync(d, { recursive: true, force: true });
});

test('temp name per option: suffix and scheme', () => {
  const pid = process.pid;
  assert.equal(tempName('/z/x', 'teil', 'pid-endung'), `/z/x.${pid}.teil`);
  assert.equal(tempName('/z/x', 'neu', 'pid-endung'), `/z/x.${pid}.neu`);
  assert.equal(tempName('/z/x', 'tmp', 'endung-pid'), `/z/x.tmp-${pid}`);
  assert.match(tempName('/z/x', 'tmp', 'pid-zufall'), new RegExp(`^/z/x\\.${pid}\\.[0-9a-f]{6}\\.tmp$`));
  assert.match(tempName('/z/x', 'tmp', 'zufall'), /^\/z\/x\.[0-9a-f]{10}\.tmp$/);
  assert.notEqual(tempName('/z/x', 'tmp', 'zufall'), tempName('/z/x', 'tmp', 'zufall'));
});

test('the temp file is written under the chosen name and renamed onto the target', () => {
  const d = tmp(), p = path.join(d, 'x.json');
  const r = mitRenameFehler(() => schreibeAtomar(p, '{}', { endung: 'neu' }));
  assert.deepEqual(r.namen, [`${p}.${process.pid}.neu`]);
  fs.rmSync(d, { recursive: true, force: true });
});

test('failing rename: the temp file stays by default, aufraeumen removes it and rethrows the original error', () => {
  const d = tmp(), p = path.join(d, 'x');
  let r = mitRenameFehler(() => schreibeAtomar(p, 'a', { endung: 'tmp' }));
  assert.equal(r.fehler, 'boom');
  assert.deepEqual(fs.readdirSync(d), [`x.${process.pid}.tmp`]);
  fs.rmSync(path.join(d, `x.${process.pid}.tmp`));
  r = mitRenameFehler(() => schreibeAtomar(p, 'a', { endung: 'tmp', aufraeumen: true }));
  assert.equal(r.fehler, 'boom');
  assert.deepEqual(fs.readdirSync(d), []);
  fs.rmSync(d, { recursive: true, force: true });
});

test('failing rename keeps the old target untouched', () => {
  const d = tmp(), p = path.join(d, 'x');
  schreibeAtomar(p, 'alt');
  mitRenameFehler(() => schreibeAtomar(p, 'neu', { aufraeumen: true }));
  assert.equal(fs.readFileSync(p, 'utf8'), 'alt');
  fs.rmSync(d, { recursive: true, force: true });
});
