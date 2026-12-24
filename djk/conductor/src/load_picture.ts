// Load picture of the studio CPUs from /proc: which processes used the studio CPUs over a short sample, and the load
// average. Async fs only, so the leitstand loop stays free; every read of a vanished process is skipped, never thrown.
import fs from 'node:fs/promises';
import path from 'node:path';

export interface TopProcess { pid: number; comm: string; cpu_pct: number }   // share of one CPU over the sample, summed over its threads on studio CPUs

export const DEFAULT_STUDIO_CPUS = '0-3,8-11';
const CLOCK_TICKS_PER_S = 100;   // fixed on purpose: no getconf call

// "0-3,8-11" or "0-3 8-11" (the blank form KERN_CPUS may take) -> [0,1,2,3,8,9,10,11]; empty or junk throws.
export function parseCpuList(text: string): number[] {
  const trimmed = text.trim();
  if (trimmed === '') throw new Error('empty CPU list');
  const cpus = new Set<number>();
  for (const token of trimmed.split(/\s*,\s*|\s+/)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(token);
    if (!m) throw new Error(`bad CPU list entry: ${JSON.stringify(token)}`);
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : Number(m[2]);
    if (to < from) throw new Error(`bad CPU range: ${JSON.stringify(token)}`);
    for (let c = from; c <= to; c++) cpus.add(c);
  }
  return [...cpus].sort((a, b) => a - b);
}

export async function loadAverage(o: { procRoot?: string } = {}): Promise<[number, number, number]> {
  const text = await fs.readFile(path.join(o.procRoot ?? '/proc', 'loadavg'), 'utf8');
  const n = text.trim().split(/\s+/).slice(0, 3).map(Number);
  if (n.length < 3 || n.some((v) => !Number.isFinite(v))) throw new Error('malformed loadavg');
  return [n[0], n[1], n[2]];
}

interface ThreadStat { name: string; ticks: number; cpu: number }

// stat is "<tid> (<name>) <state> ...": the name may hold spaces and parentheses, so split at the LAST ')'.
// 1-based field numbers count the name as field 2, so field N is rest[N - 3]: utime 14, stime 15, processor 39.
function parseStat(text: string): ThreadStat | null {
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const rest = text.slice(close + 1).trim().split(/\s+/);
  const utime = Number(rest[11]);
  const stime = Number(rest[12]);
  const cpu = Number(rest[36]);
  if (![utime, stime, cpu].every(Number.isFinite)) return null;
  return { name: text.slice(open + 1, close), ticks: utime + stime, cpu };
}

type Snapshot = Map<number, Map<number, ThreadStat>>;   // pid -> tid -> stat

async function readdirSafe(dir: string): Promise<string[]> {
  try { return await fs.readdir(dir); } catch { return []; }
}

async function snapshot(procRoot: string): Promise<Snapshot> {
  const snap: Snapshot = new Map();
  const pids = (await readdirSafe(procRoot)).filter((e) => /^\d+$/.test(e));
  await Promise.all(pids.map(async (pidText) => {
    const tids = (await readdirSafe(path.join(procRoot, pidText, 'task'))).filter((e) => /^\d+$/.test(e));
    const threads = new Map<number, ThreadStat>();
    await Promise.all(tids.map(async (tidText) => {
      try {
        const st = parseStat(await fs.readFile(path.join(procRoot, pidText, 'task', tidText, 'stat'), 'utf8'));
        if (st) threads.set(Number(tidText), st);
      } catch { /* the thread ended between readdir and read */ }
    }));
    if (threads.size > 0) snap.set(Number(pidText), threads);
  }));
  return snap;
}

async function commOf(procRoot: string, pid: number, fallback: string): Promise<string> {
  try {
    const c = (await fs.readFile(path.join(procRoot, String(pid), 'comm'), 'utf8')).trim();
    return c === '' ? fallback : c;
  } catch { return fallback; }
}

// Top processes by CPU time spent on the given CPUs over sampleMs. A thread counts when it last ran on one of the
// CPUs at the second snapshot and existed at the first; idle processes are not listed.
export async function topStudioProcesses(
  cpus: number[], o: { procRoot?: string; sampleMs?: number; n?: number } = {},
): Promise<TopProcess[]> {
  const procRoot = o.procRoot ?? '/proc';
  const sampleMs = o.sampleMs ?? 200;
  const n = o.n ?? 3;
  const studio = new Set(cpus);
  const before = await snapshot(procRoot);
  await new Promise<void>((resolve) => setTimeout(resolve, sampleMs));
  const after = await snapshot(procRoot);
  const rows: { pid: number; fallback: string; ticks: number }[] = [];
  for (const [pid, threads] of after) {
    const old = before.get(pid);
    if (!old) continue;
    let ticks = 0;
    for (const [tid, t] of threads) {
      const was = old.get(tid);
      if (was && studio.has(t.cpu)) ticks += Math.max(0, t.ticks - was.ticks);
    }
    if (ticks > 0) rows.push({ pid, fallback: (threads.get(pid) ?? threads.values().next().value)?.name ?? '?', ticks });
  }
  rows.sort((a, b) => b.ticks - a.ticks || a.pid - b.pid);
  const perTick = 100 * 1000 / (CLOCK_TICKS_PER_S * sampleMs);   // percent of one CPU per clock tick of the sample
  return Promise.all(rows.slice(0, n).map(async (r) => ({
    pid: r.pid, comm: await commOf(procRoot, r.pid, r.fallback), cpu_pct: Math.round(r.ticks * perTick * 10) / 10,
  })));
}
