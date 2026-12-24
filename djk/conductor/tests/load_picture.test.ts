// Tests of the load picture: CPU list parsing, top processes on the studio CPUs, load average. A fake proc tree in a
// temp folder stands in for /proc: <root>/<pid>/comm, <root>/<pid>/task/<tid>/stat, <root>/loadavg.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DEFAULT_STUDIO_CPUS, loadAverage, parseCpuList, topStudioProcesses } from '../src/load_picture.ts';

let tmp: string;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'load-picture-')); });
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

let seq = 0;
const newRoot = (): string => { const r = path.join(tmp, `proc${seq++}`); fs.mkdirSync(r); return r; };

// Realistic /proc/<pid>/task/<tid>/stat: field 14 utime, 15 stime, 39 processor (1-based).
function statText(tid: number, name: string, utime: number, stime: number, cpu: number): string {
  const f: (string | number)[] = new Array(52).fill(0);
  f[0] = tid; f[1] = `(${name})`; f[2] = 'S'; f[13] = utime; f[14] = stime; f[38] = cpu;
  return f.join(' ') + '\n';
}
function putThread(root: string, pid: number, tid: number, o: { name?: string; utime: number; stime: number; cpu: number }): void {
  const dir = path.join(root, String(pid), 'task', String(tid));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'stat'), statText(tid, o.name ?? 'x', o.utime, o.stime, o.cpu));
}
const putComm = (root: string, pid: number, comm: string): void => {
  fs.mkdirSync(path.join(root, String(pid)), { recursive: true });
  fs.writeFileSync(path.join(root, String(pid), 'comm'), comm + '\n');
};

// The second snapshot happens sampleMs after the first; rewrite in between (60 ms into a 100 ms sample).
const SAMPLE_MS = 100;
const midSample = (fn: () => void): void => { setTimeout(fn, 60); };
// 100 clock ticks per second: delta ticks over SAMPLE_MS -> percent of one CPU.
const pct = (ticks: number): number => ticks * (1000 / SAMPLE_MS);

test('parseCpuList reads ranges, lists and blank separated lists', () => {
  assert.deepEqual(parseCpuList('0-3,8-11'), [0, 1, 2, 3, 8, 9, 10, 11]);
  assert.deepEqual(parseCpuList('1,2,3'), [1, 2, 3]);
  assert.deepEqual(parseCpuList('0-3 8-11'), parseCpuList('0-3,8-11'));
  assert.deepEqual(parseCpuList(' 4-5\n'), [4, 5]);
  assert.equal(DEFAULT_STUDIO_CPUS, '0-3,8-11');
});

test('parseCpuList throws on empty and junk input', () => {
  assert.throws(() => parseCpuList(''));
  assert.throws(() => parseCpuList('   '));
  assert.throws(() => parseCpuList('a-b'));
  assert.throws(() => parseCpuList('3-1'));
  assert.throws(() => parseCpuList('1,,2'));
});

test('top 3 by CPU time on studio CPUs, a process on another CPU is excluded', async () => {
  const root = newRoot();
  // pid 10: two threads on studio CPUs (1 and 9), pid 20: one thread, pid 30: one thread, pid 40: on CPU 5 (not studio)
  putComm(root, 10, 'alpha'); putThread(root, 10, 10, { utime: 100, stime: 50, cpu: 1 }); putThread(root, 10, 11, { utime: 10, stime: 0, cpu: 9 });
  putComm(root, 20, 'beta'); putThread(root, 20, 20, { utime: 200, stime: 0, cpu: 2 });
  putComm(root, 30, 'gamma'); putThread(root, 30, 30, { utime: 5, stime: 5, cpu: 0 });
  putComm(root, 40, 'offcpu'); putThread(root, 40, 40, { utime: 1000, stime: 0, cpu: 5 });
  midSample(() => {
    putThread(root, 10, 10, { utime: 110, stime: 52, cpu: 1 });   // +12
    putThread(root, 10, 11, { utime: 13, stime: 0, cpu: 9 });     // +3 -> alpha 15
    putThread(root, 20, 20, { utime: 204, stime: 0, cpu: 2 });    // +4
    putThread(root, 30, 30, { utime: 5, stime: 6, cpu: 0 });      // +1
    putThread(root, 40, 40, { utime: 1090, stime: 0, cpu: 5 });   // +90, but on CPU 5
  });
  const top = await topStudioProcesses([0, 1, 2, 3, 8, 9, 10, 11], { procRoot: root, sampleMs: SAMPLE_MS, n: 3 });
  assert.deepEqual(top, [
    { pid: 10, comm: 'alpha', cpu_pct: pct(15) },
    { pid: 20, comm: 'beta', cpu_pct: pct(4) },
    { pid: 30, comm: 'gamma', cpu_pct: pct(1) },
  ]);
});

test('n limits the list and idle processes are not listed', async () => {
  const root = newRoot();
  putComm(root, 1, 'busy'); putThread(root, 1, 1, { utime: 0, stime: 0, cpu: 0 });
  putComm(root, 2, 'idle'); putThread(root, 2, 2, { utime: 7, stime: 7, cpu: 0 });
  putComm(root, 3, 'less'); putThread(root, 3, 3, { utime: 0, stime: 0, cpu: 1 });
  midSample(() => { putThread(root, 1, 1, { utime: 9, stime: 0, cpu: 0 }); putThread(root, 3, 3, { utime: 2, stime: 0, cpu: 1 }); });
  const top = await topStudioProcesses([0, 1], { procRoot: root, sampleMs: SAMPLE_MS, n: 1 });
  assert.deepEqual(top, [{ pid: 1, comm: 'busy', cpu_pct: pct(9) }]);
  midSample(() => { putThread(root, 1, 1, { utime: 18, stime: 0, cpu: 0 }); putThread(root, 3, 3, { utime: 4, stime: 0, cpu: 1 }); });
  const all = await topStudioProcesses([0, 1], { procRoot: root, sampleMs: SAMPLE_MS, n: 5 });
  assert.deepEqual(all.map((p) => p.pid), [1, 3]);   // pid 2 never moved
});

test('a process vanishing between snapshots is skipped, not thrown', async () => {
  const root = newRoot();
  putComm(root, 10, 'stays'); putThread(root, 10, 10, { utime: 0, stime: 0, cpu: 0 });
  putComm(root, 11, 'gone'); putThread(root, 11, 11, { utime: 0, stime: 0, cpu: 0 });
  putComm(root, 12, 'halfgone'); putThread(root, 12, 12, { utime: 0, stime: 0, cpu: 0 }); putThread(root, 12, 13, { utime: 0, stime: 0, cpu: 0 });
  midSample(() => {
    putThread(root, 10, 10, { utime: 3, stime: 0, cpu: 0 });
    fs.rmSync(path.join(root, '11'), { recursive: true, force: true });
    fs.rmSync(path.join(root, '12', 'task', '13'), { recursive: true, force: true });
    putThread(root, 12, 12, { utime: 2, stime: 0, cpu: 0 });
  });
  const top = await topStudioProcesses([0], { procRoot: root, sampleMs: SAMPLE_MS });
  assert.deepEqual(top, [{ pid: 10, comm: 'stays', cpu_pct: pct(3) }, { pid: 12, comm: 'halfgone', cpu_pct: pct(2) }]);
});

test('an unreadable or missing proc root gives an empty list, not a throw', async () => {
  const top = await topStudioProcesses([0], { procRoot: path.join(tmp, 'does-not-exist'), sampleMs: 5 });
  assert.deepEqual(top, []);
});

test('comm with spaces and parentheses is parsed (split at the last closing parenthesis)', async () => {
  const root = newRoot();
  putComm(root, 7, 'odd (name) x');
  putThread(root, 7, 7, { name: 'odd (name) x', utime: 0, stime: 0, cpu: 3 });
  // the main thread stat also names it; a process without a comm file falls back to the stat name
  putThread(root, 8, 8, { name: 'a b) c', utime: 0, stime: 0, cpu: 3 });
  midSample(() => {
    putThread(root, 7, 7, { name: 'odd (name) x', utime: 5, stime: 0, cpu: 3 });
    putThread(root, 8, 8, { name: 'a b) c', utime: 2, stime: 0, cpu: 3 });
  });
  const top = await topStudioProcesses([3], { procRoot: root, sampleMs: SAMPLE_MS });
  assert.deepEqual(top, [{ pid: 7, comm: 'odd (name) x', cpu_pct: pct(5) }, { pid: 8, comm: 'a b) c', cpu_pct: pct(2) }]);
});

test('loadAverage reads the first three numbers of <root>/loadavg', async () => {
  const root = newRoot();
  fs.writeFileSync(path.join(root, 'loadavg'), '1.25 0.80 0.50 3/812 12345\n');
  assert.deepEqual(await loadAverage({ procRoot: root }), [1.25, 0.8, 0.5]);
});

test('loadAverage rejects on a missing or malformed file', async () => {
  const root = newRoot();
  await assert.rejects(loadAverage({ procRoot: root }));
  fs.writeFileSync(path.join(root, 'loadavg'), 'junk\n');
  await assert.rejects(loadAverage({ procRoot: root }));
});
