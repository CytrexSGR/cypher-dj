// The virtual master source for OBS (spec 8.6): a silent PulseAudio-compatible null sink that the unit `source_main.ts` feeds with the master. OBS adds an
// audio capture on the sink's monitor. The sink never links to a hardware node: the player is bound to it by name and to nothing else.
// The sink is per instance (`cypherdj_master` for the live instance, `cypherdj_master_<letter>` for a test instance), so a test instance never sees,
// removes or replaces the live instance's sink. `pactl` is the only program used here; it is injectable, so the tests run without PipeWire.
// Crash discriminator (`raeumeAuf`): the state file `quelle.json` names the unit's pid. A sink that exists while that pid is alive and its command line
// names `quelle_main` belongs to a running unit; a sink without such a process is the leftover of a crash. Only a module whose `sink_name` is exactly the
// own name is ever unloaded, found by its arguments in `pactl list short modules`, never by an id taken from a file alone.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** The sink name of an instance: '' is the live instance. */
export const senkeName = (instanz: string): string => (instanz === '' ? 'cypherdj_master' : `cypherdj_master_${instanz}`);

/** A failing `pactl` (or a missing one): the reason `quelle_senke_fehlt` with the tool's last line as detail. */
export class SenkeFehler extends Error {
  readonly grund = 'quelle_senke_fehlt';
  readonly detail: string;
  constructor(detail: string) { super('quelle_senke_fehlt'); this.detail = detail; }
}

export interface QuelleZustand { pid: number; sink: string; modul: number; seit: string }

export interface SenkeOptionen {
  instanz: string;                      // '' or a..i
  pactl?: string;                       // default: `pactl` from the path
  zustandsDatei: string;                // quelle.json
  lebt?: (pid: number) => boolean;      // default: the process exists and its command line contains `quelle_main`
}

/** Whether `pid` is a running unit of this feature: alive, and its command line names `quelle_main` (a reused pid of another program is not it). */
export function istQuelleProzess(pid: number): boolean {
  try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'latin1').includes('quelle_main'); } catch { return false; }
}

/** A linear peak in dBFS rounded to 0.1 dB; -200 for silence, as in the sender's state file. */
export const zuDb = (spitze: number): number => (spitze > 0 ? Math.round(20 * Math.log10(spitze) * 10) / 10 : -200);

/**
 * Peak of float32 little-endian PCM (any channel count) in dBFS, -200 for silence and for no data. Bytes that do not fill a whole sample are returned
 * as `rest`: put them in front of the next chunk, so a sample split by the pipe is measured once and whole. `spitze` is the linear peak.
 */
export function spitzeDb(buf: Buffer): { db: number; spitze: number; rest: Buffer } {
  const ganz = buf.length - (buf.length % 4);
  let m = 0;
  for (let o = 0; o < ganz; o += 4) {
    const v = Math.abs(buf.readFloatLE(o));
    if (v > m) m = v;       // NaN never passes the comparison
  }
  return { db: zuDb(m), spitze: m, rest: buf.subarray(ganz) };
}

/** Write a small JSON file through a tmp file and a rename, so a reader never sees half a file. */
export function schreibeJson(datei: string, wert: unknown): void {
  fs.mkdirSync(path.dirname(datei), { recursive: true, mode: 0o700 });
  const tmp = `${datei}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(wert)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, datei);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* nothing left to remove */ }
    throw e;
  }
}

export class MasterSenke {
  readonly name: string;
  readonly monitor: string;
  private readonly pactlProgramm: string;
  private readonly datei: string;
  private readonly lebt: (pid: number) => boolean;

  constructor(o: SenkeOptionen) {
    this.name = senkeName(o.instanz);
    this.monitor = `${this.name}.monitor`;
    this.pactlProgramm = o.pactl ?? 'pactl';
    this.datei = o.zustandsDatei;
    this.lebt = o.lebt ?? istQuelleProzess;
  }

  private pactl(args: string[]): Promise<string> {
    return new Promise((ok, nein) => {
      execFile(this.pactlProgramm, args, { timeout: 10000, env: { ...process.env, LC_ALL: 'C' } }, (e, aus, fehl) => {
        if (!e) return ok(String(aus));
        const zeile = String(fehl).split('\n').map((x) => x.trim()).filter(Boolean).pop();
        nein(new SenkeFehler(zeile ?? (e as NodeJS.ErrnoException).code ?? e.message.slice(0, 120)));
      });
    });
  }

  /** The ids of the modules that make the own sink: `module-null-sink` with exactly `sink_name=<own>` among its arguments. */
  private async eigeneModule(): Promise<number[]> {
    const aus = await this.pactl(['list', 'short', 'modules']);
    const ids: number[] = [];
    for (const zeile of aus.split('\n')) {
      const [id, name, ...args] = zeile.split('\t');
      if (name !== 'module-null-sink') continue;
      if (!args.join(' ').split(/\s+/).includes(`sink_name=${this.name}`)) continue;
      const n = Number(id);
      if (Number.isInteger(n)) ids.push(n);
    }
    return ids;
  }

  /** The state file, or null when missing or damaged. */
  liesZustand(): QuelleZustand | null {
    try {
      const j = JSON.parse(fs.readFileSync(this.datei, 'utf8')) as Partial<QuelleZustand> | null;
      return j !== null && typeof j === 'object' && Number.isInteger(j.pid) && typeof j.sink === 'string' ? j as QuelleZustand : null;
    } catch { return null; }
  }
  private entferneZustand(): void { try { fs.rmSync(this.datei, { force: true }); } catch { /* best effort */ } }

  /** Make sure the sink exists and the state file names `pid` as its owner. Idempotent: a second call loads nothing. */
  async bereite(pid: number): Promise<{ monitor: string; neu: boolean }> {
    const vorhanden = await this.eigeneModule();
    let modul = vorhanden[0];
    let neu = false;
    if (modul === undefined) {
      const aus = await this.pactl([
        'load-module', 'module-null-sink', `sink_name=${this.name}`, 'sink_properties=device.description=CypherDJ-Master',
        'rate=48000', 'channels=2', 'channel_map=front-left,front-right',
      ]);
      modul = Number(aus.trim());
      if (!Number.isInteger(modul)) throw new SenkeFehler(`pactl load-module answered "${aus.trim().slice(0, 60)}"`);
      neu = true;
    }
    const alt = this.liesZustand();
    if (alt === null || alt.pid !== pid || alt.modul !== modul || alt.sink !== this.name) {
      schreibeJson(this.datei, { pid, sink: this.name, modul, seit: new Date().toISOString() } satisfies QuelleZustand);
    }
    return { monitor: this.monitor, neu };
  }

  /** Unload the own module (if it is there) and remove the state file. Harmless when nothing exists. */
  async entferne(): Promise<void> {
    for (const id of await this.eigeneModule()) await this.pactl(['unload-module', String(id)]);
    this.entferneZustand();
  }

  /** Clean up after a crash: see the head of this file. Never touches a sink of another name or a sink of a running unit. */
  async raeumeAuf(): Promise<'nichts' | 'laeuft' | 'verwaist_entfernt'> {
    const module = await this.eigeneModule();
    const z = this.liesZustand();
    const laeuftNoch = z !== null && this.lebt(z.pid);
    if (module.length === 0) {
      if (z !== null && !laeuftNoch) this.entferneZustand();   // a stale file of a unit that is gone
      return 'nichts';
    }
    if (laeuftNoch) return 'laeuft';
    for (const id of module) await this.pactl(['unload-module', String(id)]);
    this.entferneZustand();
    return 'verwaist_entfernt';
  }
}
