// Incident file: where the recorder writes, the rotated file itself, and the tail of the hand log. No import from ui/:
// the state folder rule is repeated here and pinned to the ui rule by a test.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const HAND_TAIL_BYTES = 64 * 1024;
const UNIT_CGROUP = /\/cypherdj-leitstand(?:-[a-i])?\.service$/m;

// Same rule as ui/server_kopf.ts handLogOrdnerVon(undefined, instance): the live studio keeps its state in the home folder,
// a test instance (a..i) in /dev/shm.
export function stateFolderFor(instance: string): string {
  return instance === '' ? path.join(os.homedir(), '.local', 'state', 'cypherdj') : `/dev/shm/cypherdj-${instance}`;
}

// CYPHERDJ_INCIDENT_FILE wins ('off' -> null); else the instance path, but only inside the leitstand's own systemd unit,
// so no test or hand run ever writes the owner's file. cgroup defaults to the text of /proc/self/cgroup.
export function incidentFilePath(instance: string, env: NodeJS.ProcessEnv = process.env, cgroup?: string): string | null {
  const named = env.CYPHERDJ_INCIDENT_FILE;
  if (named !== undefined && named !== '') return named === 'off' ? null : named;
  let text = cgroup;
  if (text === undefined) {
    try { text = fs.readFileSync('/proc/self/cgroup', 'utf8'); } catch { text = ''; }   // once at start, not in the loop
  }
  return UNIT_CGROUP.test(text) ? path.join(stateFolderFor(instance), 'incidents.jsonl') : null;
}

export class IncidentFile {
  private readonly file: string;
  private readonly maxBytes: number;
  private readonly keep: number;
  private failing = false;

  constructor(file: string, o: { maxBytes?: number; keep?: number } = {}) {
    this.file = file;
    this.maxBytes = o.maxBytes ?? 8 * 1024 * 1024;
    this.keep = o.keep ?? 3;
  }

  // Sync fs on purpose: one small append per second at most, measured cost below a millisecond. A failure is one stderr
  // line until an append succeeded again; it never throws into the leitstand.
  append(line: object): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      let size = 0;
      try { size = fs.statSync(this.file).size; } catch { /* not there yet */ }
      if (size > this.maxBytes) this.rotate();
      fs.appendFileSync(this.file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
      this.failing = false;
    } catch (e) {
      if (!this.failing) process.stderr.write(`incident_file: write failed: ${(e as Error).message}\n`);
      this.failing = true;
    }
  }

  private rotate(): void {
    if (this.keep < 1) { fs.rmSync(this.file, { force: true }); return; }
    fs.rmSync(`${this.file}.${this.keep}`, { force: true });
    for (let k = this.keep - 1; k >= 1; k--) {
      try { fs.renameSync(`${this.file}.${k}`, `${this.file}.${k + 1}`); } catch { /* that one does not exist yet */ }
    }
    fs.renameSync(this.file, `${this.file}.1`);
  }
}

// The last n parsed lines of <folder>/hand.jsonl, oldest first; reads at most the last 64 KiB. [] when the file is absent
// or unreadable; torn lines (and the line cut by the 64 KiB window) are skipped.
export async function readHandLogTail(folder: string, n: number): Promise<unknown[]> {
  if (n <= 0) return [];
  let fh: fsp.FileHandle | undefined;
  try {
    fh = await fsp.open(path.join(folder, 'hand.jsonl'), 'r');
    const { size } = await fh.stat();
    const start = Math.max(0, size - HAND_TAIL_BYTES);
    const buf = Buffer.alloc(size - start);
    const { bytesRead } = await fh.read(buf, 0, buf.length, start);
    let lines = buf.subarray(0, bytesRead).toString('utf8').split('\n');
    if (start > 0) lines = lines.slice(1);   // the first line starts before the window
    const out: unknown[] = [];
    for (const l of lines) {
      if (l === '') continue;
      try { out.push(JSON.parse(l)); } catch { /* torn line */ }
    }
    return out.slice(-n);
  } catch {
    return [];
  } finally {
    await fh?.close().catch(() => undefined);
  }
}

export function bootId(): string {
  try { return fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); } catch { return ''; }
}
