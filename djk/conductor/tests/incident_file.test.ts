// Tests of the incident file: its place per instance, the rotation, the quiet failure and the hand log tail.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { bootId, IncidentFile, incidentFilePath, readHandLogTail, stateFolderFor } from '../src/incident_file.ts';
import { handLogOrdnerVon } from '../../ui/server_kopf.ts';

let tmp: string;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'incident-file-')); });
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

let seq = 0;
const newDir = (): string => { const d = path.join(tmp, `d${seq++}`); fs.mkdirSync(d); return d; };

const UNIT = '0::/user.slice/user-1000.slice/user@1000.service/cypherdj.slice/cypherdj-leitstand.service\n';
const UNIT_H = '0::/user.slice/user-1000.slice/user@1000.service/cypherdj.slice/cypherdj-leitstand-h.service\n';
const SCOPE = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/run-u12.scope\n';

test('stateFolderFor matches handLogOrdnerVon', () => {
  for (const inst of ['', 'h']) assert.equal(stateFolderFor(inst), handLogOrdnerVon(undefined, inst));
});

test('incidentFilePath: the instance path only inside the leitstand unit', () => {
  assert.equal(incidentFilePath('', {}, UNIT), path.join(os.homedir(), '.local', 'state', 'cypherdj', 'incidents.jsonl'));
  assert.equal(incidentFilePath('h', {}, UNIT_H), '/dev/shm/cypherdj-h/incidents.jsonl');
  assert.equal(incidentFilePath('', {}, SCOPE), null);
  assert.equal(incidentFilePath('', {}, ''), null);
});

test('incidentFilePath: CYPHERDJ_INCIDENT_FILE wins, off switches the recorder off', () => {
  assert.equal(incidentFilePath('', { CYPHERDJ_INCIDENT_FILE: '/x/y.jsonl' }, SCOPE), '/x/y.jsonl');
  assert.equal(incidentFilePath('', { CYPHERDJ_INCIDENT_FILE: '/x/y.jsonl' }, UNIT), '/x/y.jsonl');
  assert.equal(incidentFilePath('', { CYPHERDJ_INCIDENT_FILE: 'off' }, UNIT), null);
  assert.equal(incidentFilePath('', { CYPHERDJ_INCIDENT_FILE: '' }, SCOPE), null);   // empty counts as not set
});

test('rotates above maxBytes and keeps at most keep old files', () => {
  const dir = newDir();
  const file = path.join(dir, 'sub', 'incidents.jsonl');
  const f = new IncidentFile(file, { maxBytes: 300, keep: 3 });
  for (let i = 0; i < 60; i++) f.append({ n: i, pad: 'x'.repeat(40) });
  assert.ok(fs.existsSync(file));
  for (const k of [1, 2, 3]) assert.ok(fs.existsSync(`${file}.${k}`), `.${k} exists`);
  assert.ok(!fs.existsSync(`${file}.4`), 'no .4');
  const last = (p: string): number => JSON.parse(fs.readFileSync(p, 'utf8').trim().split('\n').pop()!).n;
  assert.equal(last(file), 59, 'newest line in the base file');
  assert.ok(last(`${file}.1`) < 59 && last(`${file}.2`) < last(`${file}.1`) && last(`${file}.3`) < last(`${file}.2`));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
});

test('append to an unwritable folder writes one stderr line and does not throw', () => {
  const dir = newDir();
  const blocker = path.join(dir, 'blocker');
  fs.writeFileSync(blocker, 'a file where a folder is needed');
  const f = new IncidentFile(path.join(blocker, 'incidents.jsonl'));
  const lines: string[] = [];
  const orig = process.stderr.write;
  process.stderr.write = ((s: string | Uint8Array) => { lines.push(String(s)); return true; }) as typeof process.stderr.write;
  try {
    f.append({ a: 1 });
    f.append({ a: 2 });
  } finally { process.stderr.write = orig; }
  assert.equal(lines.length, 1, 'one stderr line for two failures');
  assert.match(lines[0], /incident/);
});

test('after a successful append a new failure is reported again', () => {
  const dir = newDir();
  const folder = path.join(dir, 'f');
  const f = new IncidentFile(path.join(folder, 'incidents.jsonl'));
  fs.writeFileSync(folder, 'blocked');
  const lines: string[] = [];
  const orig = process.stderr.write;
  process.stderr.write = ((s: string | Uint8Array) => { lines.push(String(s)); return true; }) as typeof process.stderr.write;
  try {
    f.append({ a: 1 });
    fs.rmSync(folder);
    f.append({ a: 2 });   // succeeds, resets the quiet flag
    fs.rmSync(folder, { recursive: true });
    fs.writeFileSync(folder, 'blocked again');
    f.append({ a: 3 });
  } finally { process.stderr.write = orig; }
  assert.equal(lines.length, 2);
});

test('readHandLogTail returns the last n parsed lines, skips torn lines', async () => {
  const dir = newDir();
  const rows = Array.from({ length: 10 }, (_, i) => JSON.stringify({ i }));
  fs.writeFileSync(path.join(dir, 'hand.jsonl'), `${rows.slice(0, 5).join('\n')}\n{"torn":\n${rows.slice(5).join('\n')}\n`);
  assert.deepEqual(await readHandLogTail(dir, 3), [{ i: 7 }, { i: 8 }, { i: 9 }]);
  assert.equal((await readHandLogTail(dir, 100)).length, 10, 'torn line skipped, the rest kept');
  assert.deepEqual(await readHandLogTail(dir, 0), []);
});

test('readHandLogTail is [] when the file is absent', async () => {
  assert.deepEqual(await readHandLogTail(path.join(newDir(), 'nope'), 5), []);
});

test('readHandLogTail reads only the last 64 KiB of a large file', async () => {
  const dir = newDir();
  const line = (i: number): string => JSON.stringify({ i, pad: 'p'.repeat(90) });
  const n = 2000;   // about 200 KiB
  fs.writeFileSync(path.join(dir, 'hand.jsonl'), Array.from({ length: n }, (_, i) => line(i)).join('\n') + '\n');
  assert.ok(fs.statSync(path.join(dir, 'hand.jsonl')).size > 190 * 1024);
  const tail = await readHandLogTail(dir, 5) as { i: number }[];
  assert.deepEqual(tail.map((r) => r.i), [n - 5, n - 4, n - 3, n - 2, n - 1]);
  const many = await readHandLogTail(dir, 100000) as { i: number }[];
  assert.ok(many.length < n && many.length > 500, `only the tail window: ${many.length}`);
  assert.equal(many[many.length - 1].i, n - 1);
  assert.ok(many.every((r) => typeof r.i === 'number'), 'the cut first line is dropped, not half parsed');
});

test('bootId is the kernel boot id or empty', () => {
  const id = bootId();
  assert.ok(id === '' || /^[0-9a-f-]{36}$/.test(id), id);
});
