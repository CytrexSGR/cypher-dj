// The child processes of the word pipeline (plan P3-vox, task 2): ONE transcript run (`python -m werkstatt.worte`, GPU, like a stem run: nice 19, ionice -c3,
// the stems CPU mask, CUDA_VISIBLE_DEVICES=0, detached so that `toete()` kills the whole group) and the short loop build (`python -m werkstatt.vox_loop`).
// Both answer with one JSON line on stdout; the transcript run also writes @@fortschritt lines on stderr. `programm` replaces `[python, '-m', modul]`
// (tests inject a small script that writes a fixed transcript); the arguments of the contract are appended in both cases.
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { stemsBefehl, STEMS_CPUS } from '../areas/proj/stems_run.ts';
import { liesFortschrittsZeichen } from '../media_library.ts';

export interface TranskriptOptionen { python: string; cwd: string; programm?: string[]; killMs?: number; cpus?: string }
export interface TranskriptAuftrag { quelle: string; aus: string; sprache?: string }
export interface LaufErgebnis { rc: number | null; signal: string | null; zeile: Record<string, unknown> | null; fehl: string }

/** The longest a transcript run may take: max(120 s, 0.6 x the duration), at most 240 s (the synchronous call stays under the 300 s fetch limit); 240 s when the duration is unknown. */
export const transkriptFristMs = (dauerS: number | null): number => dauerS === null || !(dauerS > 0) ? 240_000 : Math.min(240_000, Math.max(120_000, Math.round(dauerS * 0.6 * 1000)));

/** The duration in seconds of a PCM or float WAV file by its header, null for anything else (or a damaged header). Reads the header only. */
export function wavDauerS(pfad: string): number | null {
  let fd = -1;
  try {
    fd = fs.openSync(pfad, 'r');
    const k = Buffer.alloc(4096);
    const n = fs.readSync(fd, k, 0, k.length, 0);
    if (n < 44 || k.toString('ascii', 0, 4) !== 'RIFF' || k.toString('ascii', 8, 12) !== 'WAVE') return null;
    let rate = 0, block = 0;
    for (let o = 12; o + 8 <= n;) {
      const id = k.toString('ascii', o, o + 4), len = k.readUInt32LE(o + 4);
      if (id === 'fmt ' && o + 8 + 16 <= n) { rate = k.readUInt32LE(o + 12); block = k.readUInt16LE(o + 20); }
      if (id === 'data') return rate > 0 && block > 0 ? Math.round(len / block / rate * 1000) / 1000 : null;
      o += 8 + len + (len & 1);
    }
    return null;
  } catch { return null; } finally { if (fd >= 0) fs.closeSync(fd); }
}

export class TranskriptLauf {
  private readonly kind: ChildProcess;
  private killUhr: NodeJS.Timeout | null = null;
  readonly fertig: Promise<LaufErgebnis>;
  constructor(o: TranskriptOptionen, a: TranskriptAuftrag, melde: (stufe: string, prozent: number | null) => void = () => {}) {
    const programm = o.programm ?? [o.python, '-m', 'werkstatt.worte'];
    const befehl = ['nice', '-n', '19', 'ionice', '-c3', ...programm, '--quelle', a.quelle, '--aus', a.aus, ...(a.sprache ? ['--sprache', a.sprache] : [])];
    const { cmd, args } = stemsBefehl(o.cpus ?? STEMS_CPUS, befehl);
    this.kind = spawn(cmd, args, { cwd: o.cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, CUDA_VISIBLE_DEVICES: '0' } });
    let aus = '', fehl = '', rest = '';
    this.kind.stdout!.on('data', (d: Buffer) => { aus += d; if (aus.length > 65536) aus = aus.slice(-32768); });
    this.kind.stderr!.on('data', (d: Buffer) => {
      fehl += d; if (fehl.length > 65536) fehl = fehl.slice(-32768);
      const zeilen = (rest + d.toString('utf8')).split('\n'); rest = zeilen.pop() ?? '';
      for (const z of zeilen) for (const f of liesFortschrittsZeichen(z)) melde(f.name, f.prozent);
    });
    this.fertig = new Promise((ok) => {
      this.kind.on('error', (e) => ok({ rc: null, signal: null, zeile: null, fehl: String(e) }));
      this.kind.on('close', (rc, signal) => {
        if (this.killUhr) clearTimeout(this.killUhr);
        ok({ rc, signal, zeile: letzteZeile(aus), fehl: fehl.slice(-2000) });
      });
    });
  }
  /** Server stop: SIGKILL to the whole process group at once. */
  toete(): void {
    if (this.kind.exitCode !== null || this.kind.signalCode !== null || !this.kind.pid) return;
    try { process.kill(-this.kind.pid, 'SIGKILL'); } catch { this.kind.kill('SIGKILL'); }
  }
  /** Time limit or cancel: SIGTERM, SIGKILL after `killMs`. */
  abbrechen(killMs: number): void {
    if (this.kind.exitCode !== null || this.kind.signalCode !== null) return;
    this.kind.kill('SIGTERM');
    this.killUhr = setTimeout(() => this.kind.kill('SIGKILL'), killMs);
  }
}

function letzteZeile(aus: string): Record<string, unknown> | null {
  try { const j = JSON.parse(aus.trim().split('\n').pop() ?? ''); return j && typeof j === 'object' ? j : null; } catch { return null; }
}

export interface VoxLoopAuftrag { quelle: string; worte: string; loops: string; name: string; beats: number; takes: string[]; spitzeDb?: number }

/** `werkstatt.vox_loop` once (CPU, a few seconds; rubberband only when a take is stretched). Resolves with the JSON line or null (crash, timeout). */
export function baueVoxLoop(o: { python: string; cwd: string; programm?: string[]; zeitMs?: number }, a: VoxLoopAuftrag): Promise<LaufErgebnis> {
  const programm = o.programm ?? [o.python, '-m', 'werkstatt.vox_loop'];
  const args = [...programm.slice(1), '--quelle', a.quelle, '--worte', a.worte, '--loops', a.loops, '--name', a.name, '--beats', String(a.beats),
    ...a.takes.flatMap((t) => ['--take', t]), ...(a.spitzeDb !== undefined ? ['--spitze-db', String(a.spitzeDb)] : [])];
  return new Promise((ok) => {
    execFile(programm[0], args, { cwd: o.cwd, timeout: o.zeitMs ?? 120_000, maxBuffer: 1 << 20, killSignal: 'SIGKILL' }, (e, stdout, stderr) => {
      const rc = e ? ((e as { code?: number }).code ?? null) : 0;
      ok({ rc: typeof rc === 'number' ? rc : null, signal: (e as { signal?: string } | null)?.signal ?? null, zeile: letzteZeile(String(stdout)), fehl: String(stderr).slice(-2000) });
    });
  });
}
