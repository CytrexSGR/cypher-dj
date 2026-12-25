// The low-priority child that recomputes the sections of one material (track structure task 7): started after FIX appended a bar one correction.
// One run per material and at most one child at a time; a request that arrives while the material runs is remembered and runs once after it.
// The same queue, with another module, takes a bar one correction on into the content store.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { STEMS_CPUS, stemsBefehl } from './areas/proj/stems_run.ts';

export type AbschnittLaufOptionen = { python: string; cwd: string; bestand: string; modul?: string; args?: () => string[]; typ?: string; log?: (z: Record<string, unknown>) => void };

function imPfad(prog: string): boolean {
  return (process.env.PATH ?? '').split(path.delimiter).some((d) => d !== '' && fs.existsSync(path.join(d, prog)));
}

export class AbschnittLauf {
  private readonly ionice = imPfad('ionice');
  private readonly o: AbschnittLaufOptionen;
  private kind: ChildProcess | null = null;
  private laeuft: string | null = null;
  private readonly warten: { mid: string; bestand: string }[] = [];   // materials asked for while a child runs (each once, in order)
  private gestoppt = false;
  constructor(o: AbschnittLaufOptionen) { this.o = o; }

  starte(mid: string, bestand: string = this.o.bestand): void {
    if (this.gestoppt) return;
    if (this.warten.some((w) => w.mid === mid && w.bestand === bestand)) return;   // already remembered
    // a request for the material that runs is remembered too: the run in progress may have read the old correction line
    if (this.kind) { this.warten.push({ mid, bestand }); return; }
    this.lauf(mid, bestand);
  }

  private lauf(mid: string, bestand: string): void {
    const befehl = ['nice', '-n', '19', ...(this.ionice ? ['ionice', '-c3'] : []), this.o.python, '-m', this.o.modul ?? 'werkstatt.run_abschnitte',
      '--material', mid, '--bestand', bestand, ...(this.o.args?.() ?? [])];
    const { cmd, args } = stemsBefehl(STEMS_CPUS, befehl);
    let fertig = false;
    const ende = (status: string, rc?: number | null): void => {
      if (fertig) return;
      fertig = true;
      this.kind = null; this.laeuft = null;
      if (status !== 'ok') this.o.log?.({ typ: this.o.typ ?? 'abschnitte_neu', material_id: mid, status, ...(rc !== undefined ? { rc } : {}) });
      const n = this.warten.shift();
      if (n !== undefined && !this.gestoppt) this.lauf(n.mid, n.bestand);
    };
    let k: ChildProcess;
    try { k = spawn(cmd, args, { cwd: this.o.cwd, stdio: ['ignore', 'ignore', 'ignore'] }); } catch { this.kind = null; return ende('fehler'); }
    this.kind = k; this.laeuft = mid;
    k.once('error', () => ende('fehler'));
    k.once('close', (rc) => ende(rc === 0 ? 'ok' : 'fehler', rc));
  }

  stoppe(): void { this.gestoppt = true; this.warten.length = 0; this.kind?.kill('SIGKILL'); }
}
