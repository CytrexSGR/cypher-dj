// The low-priority child that recomputes the sections of one material (track structure task 7): started after FIX appended a bar one correction.
// One run per material and at most one child at a time; a request that arrives while the material runs is remembered and runs once after it.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type AbschnittLaufOptionen = { python: string; cwd: string; bestand: string; modul?: string; log?: (z: Record<string, unknown>) => void };

function imPfad(prog: string): boolean {
  return (process.env.PATH ?? '').split(path.delimiter).some((d) => d !== '' && fs.existsSync(path.join(d, prog)));
}

export class AbschnittLauf {
  private readonly ionice = imPfad('ionice');
  private readonly o: AbschnittLaufOptionen;
  private kind: ChildProcess | null = null;
  private laeuft: string | null = null;
  private readonly warten: string[] = [];   // materials asked for while a child runs (each once, in order)
  private gestoppt = false;
  constructor(o: AbschnittLaufOptionen) { this.o = o; }

  starte(mid: string): void {
    if (this.gestoppt) return;
    if (this.warten.includes(mid)) return;   // already remembered
    // a request for the material that runs is remembered too: the run in progress may have read the old correction line
    if (this.kind) { this.warten.push(mid); return; }
    this.lauf(mid);
  }

  private lauf(mid: string): void {
    const args = ['-n', '19', ...(this.ionice ? ['ionice', '-c3'] : []), this.o.python, '-m', this.o.modul ?? 'werkstatt.run_abschnitte',
      '--material', mid, '--bestand', this.o.bestand];
    let fertig = false;
    const ende = (status: string, rc?: number | null): void => {
      if (fertig) return;
      fertig = true;
      this.kind = null; this.laeuft = null;
      if (status !== 'ok') this.o.log?.({ typ: 'abschnitte_neu', material_id: mid, status, ...(rc !== undefined ? { rc } : {}) });
      const n = this.warten.shift();
      if (n !== undefined && !this.gestoppt) this.lauf(n);
    };
    let k: ChildProcess;
    try { k = spawn('nice', args, { cwd: this.o.cwd, stdio: ['ignore', 'ignore', 'ignore'] }); } catch { this.kind = null; return ende('fehler'); }
    this.kind = k; this.laeuft = mid;
    k.once('error', () => ende('fehler'));
    k.once('close', (rc) => ende(rc === 0 ? 'ok' : 'fehler', rc));
  }

  stoppe(): void { this.gestoppt = true; this.warten.length = 0; this.kind?.kill('SIGKILL'); }
}
