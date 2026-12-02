// The child process of one content analysis (content model slice 1, task 9; spec C9). Pattern of areas/proj/stems_run.ts and notes_run.ts:
// `nice -n 19 ionice -c3 <python> -m inhalt.run --sha .. --pfad .. [--arten ..] [--analyse ..]`, cwd `djk`, own process group (detached, so a kill takes the
// grandchildren of the workshop chain with it), behind the CPU mask of djk-start when there is one. The contract of the command line and of its stdout
// lines is djk/contract/inhalt.md, "Python CLI": JSON lines `{art, status, grund?}` and the end line `{ende: true, ok}`; every line is handed to `bei`.
import { spawn as echtSpawn, type ChildProcess } from 'node:child_process';
import { STEMS_CPUS, stemsBefehl } from '../areas/proj/stems_run.ts';

/** One stdout line of the CLI that is not the end line */
export interface LaufZeile { art: string; status: string; grund?: string }
export interface LaufErgebnis { rc: number | null; signal: string | null; ende: { ok: boolean } | null; fehl: string }
export interface InhaltLaufOptionen {
  programm: string[];                           // the interpreter and module, e.g. [python, '-m', 'inhalt.run']; a test hands a stand-in
  cwd: string;                                  // djk
  env?: Record<string, string | undefined>;     // extra variables on top of the server's (a test steers its stand-in with them)
  cpus?: string;                                // CPU mask; default CYPHERDJ_STEMS_CPUS as read at server start
  spawn?: typeof echtSpawn;                     // test: look at the command line instead of running it
}
export interface InhaltAuftrag { sha: string; pfad: string; arten: string[]; analyse?: string | null }

/** The time limit of a job: like `stemsZeitlimitMs`, scaled by the source length, at least 10 minutes */
export const inhaltZeitlimitMs = (frames: number): number => Math.max(10 * 60_000, Math.round(frames / 48000 * 3 * 1000) + 120_000);

/** The command line of a run: the CLI behind `taskset -c <mask> nice -n 19 ionice -c3` (no taskset without a mask) */
export function inhaltBefehl(o: Pick<InhaltLaufOptionen, 'programm' | 'cpus'>, a: InhaltAuftrag): { cmd: string; args: string[] } {
  return stemsBefehl(o.cpus ?? STEMS_CPUS, ['nice', '-n', '19', 'ionice', '-c3', ...o.programm, '--sha', a.sha, '--pfad', a.pfad,
    ...(a.arten.length ? ['--arten', a.arten.join(',')] : []), ...(a.analyse ? ['--analyse', a.analyse] : [])]);
}

export class InhaltLauf {
  private readonly kind: ChildProcess;
  private killUhr: NodeJS.Timeout | null = null;
  readonly fertig: Promise<LaufErgebnis>;
  constructor(o: InhaltLaufOptionen, a: InhaltAuftrag, bei: (z: LaufZeile) => void) {
    const { cmd, args } = inhaltBefehl(o, a);
    this.kind = (o.spawn ?? echtSpawn)(cmd, args, { cwd: o.cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
      env: { ...process.env, ...(o.env ?? {}), OMP_NUM_THREADS: '2' } });
    let fehl = '', rest = '';
    let ende: { ok: boolean } | null = null;
    const zeile = (z: string): void => {
      let j: unknown;
      try { j = JSON.parse(z); } catch { return; }   // not a result line (a library's noise on stdout)
      if (!j || typeof j !== 'object') return;
      const x = j as Record<string, unknown>;
      if (x.ende === true) { ende = { ok: x.ok === true }; return; }
      if (typeof x.art === 'string' && typeof x.status === 'string') bei({ art: x.art, status: x.status, ...(typeof x.grund === 'string' ? { grund: x.grund } : {}) });
    };
    this.kind.stdout!.on('data', (d: Buffer) => {
      const zeilen = (rest + d.toString('utf8')).split('\n'); rest = zeilen.pop() ?? '';
      for (const z of zeilen) if (z.trim()) zeile(z);
    });
    this.kind.stderr!.on('data', (d: Buffer) => { fehl += d; if (fehl.length > 65536) fehl = fehl.slice(-32768); });
    this.fertig = new Promise((ok) => {
      this.kind.on('error', (e) => ok({ rc: null, signal: null, ende: null, fehl: String(e) }));
      this.kind.on('close', (rc, signal) => {
        if (this.killUhr) clearTimeout(this.killUhr);
        if (rest.trim()) zeile(rest);
        ok({ rc, signal, ende, fehl: fehl.slice(-2000) });
      });
    });
  }
  get pid(): number | undefined { return this.kind.pid; }
  private gruppe(signal: NodeJS.Signals): void {
    if (this.kind.exitCode !== null || this.kind.signalCode !== null || !this.kind.pid) return;
    try { process.kill(-this.kind.pid, signal); } catch { try { this.kind.kill(signal); } catch { /* gone */ } }
  }
  /** Server stop: SIGKILL to the whole process group at once (no timer that would not fire when the server exits) */
  toete(): void { this.gruppe('SIGKILL'); }
  /** SIGTERM to the process group, SIGKILL after `killMs` when it is still there */
  abbrechen(killMs: number): void {
    if (this.kind.exitCode !== null || this.kind.signalCode !== null) return;
    this.gruppe('SIGTERM');
    this.killUhr = setTimeout(() => this.gruppe('SIGKILL'), killMs);
  }
}
