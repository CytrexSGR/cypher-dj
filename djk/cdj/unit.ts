// The plan and export units and the music gate (plan task 21, spec 4.5.3). A plan or a run is a node child in its own transient user unit with
// hard caps, so it can never take memory or CPU from a studio that plays; it is refused while music plays and stopped when music begins.
// The seam to systemd is injected: tests hand a fake, the page server the real one (`systemdNaht`, systemd-run / systemctl --user).
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdjFehler } from './reasons.ts';
import { pruefeStickId } from './manifest.ts';

/** The caps shared by both units. The user manager has no io controller, so the IO priority is a scheduling class, not a weight. */
export const EINHEIT_EIGENSCHAFTEN: readonly string[] = ['MemoryMax=1G', 'MemorySwapMax=0', 'CPUWeight=20', 'Nice=15', 'IOSchedulingClass=idle'];

export type EinheitArt = 'plan' | 'lauf';

/** The hard time cap in seconds: a plan reads no audio and is quick, a run may decode and write a whole library. */
export function laufzeitMax(art: EinheitArt): number {
  if (art === 'plan') return 1800;
  if (art === 'lauf') return 14400;
  throw new RangeError('the kind of unit is plan or lauf');
}

/** The Node heap of the child, below the unit cap (the rest is for ffmpeg children and buffers). */
const HEAP_MB = 768;

const EINTRITT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'export_main.ts');
const PLAN_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** The seam to systemd. `start` returns once the unit is queued; `eigenschaften` are `Name=Wert` strings for `-p`. */
export interface SystemdNaht {
  start(unit: string, programm: string, args: string[], eigenschaften: string[], umgebung: Record<string, string>, logDatei: string | null): Promise<void>;
  aktiv(unit: string): Promise<boolean>;
  stopp(unit: string): Promise<void>;
}

const lauf = (cmd: string, args: string[]): Promise<{ code: number; fehl: string }> => new Promise((ok) => {
  execFile(cmd, args, { timeout: 15000 }, (e, _aus, fehl) => {
    const c = (e as { code?: unknown } | null)?.code;
    ok({ code: e ? (typeof c === 'number' ? c : 1) : 0, fehl: String(fehl) });
  });
});

/** The real seam: `systemd-run --user` and `systemctl --user`. */
export function systemdNaht(): SystemdNaht {
  return {
    async start(unit, programm, args, eigenschaften, umgebung, logDatei) {
      await lauf('systemctl', ['--user', 'reset-failed', unit]);   // a failed earlier unit of the same name would block the new one
      const env = Object.entries(umgebung).map(([k, v]) => `--setenv=${k}=${v}`);
      const eig = [...eigenschaften, ...(logDatei === null ? [] : [`StandardError=append:${logDatei}`])].flatMap((p) => ['-p', p]);
      const r = await lauf('systemd-run', ['--user', '--quiet', '--collect', `--unit=${unit}`, ...env, ...eig, programm, ...args]);
      if (r.code !== 0) throw new Error(r.fehl.trim().split('\n').pop() || 'systemd-run failed');
    },
    async aktiv(unit) { return (await lauf('systemctl', ['--user', 'is-active', '--quiet', unit])).code === 0; },
    async stopp(unit) { await lauf('systemctl', ['--user', 'stop', unit]); },
  };
}

export interface WacheOptionen {
  intervallMs?: number;
  /** While it answers false the unit has ended by itself and the watch ends. Without it the watch runs until it is cancelled or stops the unit. */
  aktiv?: () => Promise<boolean> | boolean;
  /** Called once after the unit was stopped because of music (the caller turns this into the report ending `unterbrochen_musik`). */
  beiMusik?: (unit: string) => void;
}

/**
 * Watches the music state while `unit` runs. When music begins it stops the unit through `stoppe` and calls `beiMusik`; a question that cannot be answered
 * counts as music (the studio comes first, the manifest makes the rerun cheap). A stop that fails is tried again at the next tick. Returns a function
 * that cancels the watch.
 */
export function wacheMusik(unit: string, musikLaeuft: () => boolean, stoppe: (unit: string) => Promise<void> | void, o: WacheOptionen = {}): () => void {
  let aus = false;
  let imTick = false;
  const timer = setInterval(() => { void tick(); }, o.intervallMs ?? 2000);
  timer.unref();
  const beende = (): void => { aus = true; clearInterval(timer); };
  async function tick(): Promise<void> {
    if (aus || imTick) return;
    imTick = true;
    try {
      if (o.aktiv && !(await o.aktiv())) { beende(); return; }
      let musik: boolean;
      try { musik = musikLaeuft(); } catch { musik = true; }
      if (!musik) return;
      try { await stoppe(unit); } catch { return; }
      beende();
      o.beiMusik?.(unit);
    } catch { /* a failing liveness check is asked again at the next tick */ } finally { imTick = false; }
  }
  return beende;
}

export interface EinheitStart {
  art: EinheitArt;
  stickId: string;
  /** Required for a run: the id of the plan file it carries out. */
  planId?: string;
  register: string;
  ordner: string;
  cache?: string | null;
  musikLaeuft: () => boolean;
  /** The owner's explicit flag from the page: start although music plays, and do not watch. */
  erzwingen: boolean;
  systemd: SystemdNaht;
  /** Environment for the child (the instance, music root and storage places the server resolved). */
  umgebung?: Record<string, string>;
  logDatei?: string | null;
  beiMusik?: (unit: string) => void;
  intervallMs?: number;
  /** Test seam: another program than the process entry (a stub that sleeps). */
  programm?: { programm: string; args: string[] };
}

const einheitName = (art: EinheitArt, stickId: string): string => `cypherdj-cdj-${art}-${stickId}`;

/**
 * Starts the plan or run unit of one stick. Refused before anything starts: an unusable stick id (`kein_stick`), a run without a usable plan id
 * (`plan_fehlt`), music (`musik_laeuft`, unless `erzwingen`), another plan or run unit of the same stick still active (`export_laeuft`).
 */
export async function starteEinheit(o: EinheitStart): Promise<{ unit: string }> {
  const eigenschaften = [...EINHEIT_EIGENSCHAFTEN, `RuntimeMaxSec=${laufzeitMax(o.art)}`];
  pruefeStickId(o.stickId);
  if (o.art === 'lauf' && (typeof o.planId !== 'string' || !PLAN_ID.test(o.planId))) throw new CdjFehler('plan_fehlt');
  if (!o.erzwingen && o.musikLaeuft()) throw new CdjFehler('musik_laeuft');
  const unit = einheitName(o.art, o.stickId);
  for (const art of ['plan', 'lauf'] as const) {
    if (await o.systemd.aktiv(einheitName(art, o.stickId))) throw new CdjFehler('export_laeuft', `unit ${einheitName(art, o.stickId)}`);
  }
  const rest = o.art === 'plan'
    ? ['--plan', '--stick', o.stickId]
    : ['--lauf', '--stick', o.stickId, '--plan', o.planId as string];
  const args = [...rest, '--register', o.register, '--ordner', o.ordner, ...(o.cache ? ['--cache', o.cache] : []),
    ...(o.art === 'lauf' ? ['--unit', unit] : [])];
  const kind = o.programm ?? { programm: process.execPath, args: [`--max-old-space-size=${HEAP_MB}`, EINTRITT, ...args] };
  await o.systemd.start(unit, kind.programm, kind.args, eigenschaften, o.umgebung ?? {}, o.logDatei ?? null);
  if (!o.erzwingen) {
    wacheMusik(unit, o.musikLaeuft, (u) => o.systemd.stopp(u),
      { intervallMs: o.intervallMs, aktiv: () => o.systemd.aktiv(unit), ...(o.beiMusik ? { beiMusik: o.beiMusik } : {}) });
  }
  return { unit };
}
