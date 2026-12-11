import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zaehle, vergleiche } from '../types.mjs';

const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'types.mjs');

const AUSGABE = [
  "a/x.ts(3,5): error TS2339: Property 'q' does not exist on type 'T'.",
  "  The continuation line of a message is not an error line.",
  "a/x.ts(9,1): error TS2339: Property 'r' does not exist on type 'T'.",
  "a/x.ts(12,7): error TS2345: Argument of type 'A' is not assignable to parameter of type 'B'.",
  "b/y.ts(1,1): error TS1117: An object literal cannot have multiple properties with the same name.",
].join('\n');

test('zaehle: counts per file and code, line numbers do not matter', () => {
  assert.deepEqual(zaehle(AUSGABE), { 'a/x.ts': { TS2339: 2, TS2345: 1 }, 'b/y.ts': { TS1117: 1 } });
  assert.deepEqual(zaehle(''), {});
});

test('vergleiche: a new or risen count is a failure, a fallen one a hint', () => {
  const basis = { 'a/x.ts': { TS2339: 2, TS2345: 1 }, 'b/y.ts': { TS1117: 1 } };
  assert.deepEqual(vergleiche(basis, basis), { neu: [], weniger: [] });
  const ist = { 'a/x.ts': { TS2339: 3, TS2345: 1 }, 'c/z.ts': { TS2322: 1 } };
  const v = vergleiche(basis, ist);
  assert.deepEqual(v.neu, ['a/x.ts TS2339: 2 -> 3', 'c/z.ts TS2322: 0 -> 1']);
  assert.deepEqual(v.weniger, ['b/y.ts TS1117: 1 -> 0']);
});

test('the command: --schreiben writes the base, a second run is green, a worse run exits 1', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'typen-'));
  const fake = path.join(d, 'tsc.mjs');
  const basis = path.join(d, 'basis.json');
  fs.writeFileSync(fake, `process.stdout.write(${JSON.stringify(AUSGABE)} + (process.env.MEHR ? "\\na/x.ts(1,1): error TS2339: x\\n" : "\\n"));`);
  const lauf = (extra, env = {}) => spawnSync('node', [TOOL, '--tsc', fake, '--basis', basis, ...extra], { encoding: 'utf8', env: { ...process.env, ...env } });
  assert.equal(lauf(['--schreiben']).status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(basis, 'utf8')), { 'a/x.ts': { TS2339: 2, TS2345: 1 }, 'b/y.ts': { TS1117: 1 } });
  assert.equal(lauf([]).status, 0);
  const schlecht = lauf([], { MEHR: '1' });
  assert.equal(schlecht.status, 1);
  assert.match(schlecht.stdout, /a\/x\.ts TS2339: 2 -> 3/);
});

test('the command: file names are relative to the project folder, whatever the working directory is', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'typen-'));
  fs.mkdirSync(path.join(d, 'proj'));
  fs.writeFileSync(path.join(d, 'proj', 'tsconfig.json'), '{}');
  const fake = path.join(d, 'tsc.mjs');
  const basis = path.join(d, 'basis.json');
  fs.writeFileSync(fake, "process.stdout.write(process.cwd().split('/').pop() + '/x.ts(1,1): error TS2339: x\\n');");
  const r = spawnSync('node', [TOOL, '--tsc', fake, '--basis', basis, '--projekt', path.join(d, 'proj', 'tsconfig.json'), '--schreiben'], { encoding: 'utf8', cwd: os.tmpdir() });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(basis, 'utf8')), { 'proj/x.ts': { TS2339: 1 } });
});
