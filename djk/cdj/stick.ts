// Stick detection, marker file and run lock (spec 4.7, 4.10, 5.3). Detection reads `/proc/self/mountinfo` and `statfs`; nothing is mounted,
// unmounted or guessed: an unreadable mount gives a `stick_dateisystem` verdict, never a default. A stick that holds a rekordbox database and
// no marker of ours is `rekordbox: true` (shown read-only, never written). The marker `PIONEER/cdj-stick.json` carries no personal data.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CdjFehler } from './reasons.ts';
import { dateisystem } from './fat_rules.ts';

export interface Marke {
  tool: 'cypher-dj-cdj';
  format: 1;
  id: string | null;
  name: string | null;
  tool_version: string | null;
  plan_hash: string | null;
}

export interface StickFund {
  mount: string;
  geraet: string;
  typ: string;
  nurLesen: boolean;
  /** Capacity and free space in bytes (0 when the mount could not be read). */
  kapazitaet: number;
  frei: number;
  fs: ReturnType<typeof dateisystem>;
  marke: Marke | null;
  /** Written by rekordbox or another tool: a database under `PIONEER/rekordbox` and no marker of ours. */
  rekordbox: boolean;
}

/** `bloecke` is `f_blocks` (clusters on vfat), `frei` is `f_bavail` in blocks, `groesse` is the block size in bytes. */
export type Statvfs = (p: string) => { bloecke: number; frei: number; groesse: number };

const TOOL = 'cypher-dj-cdj';
const MARKE_REL = ['PIONEER', 'cdj-stick.json'];
const SPERRE_REL = ['PIONEER', 'cdj-lock'];
const MARKE_MAX_BYTES = 4096;
const NAME_MAX = 64;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,31}$/;
const HASH = /^[0-9A-Za-z._:-]{1,128}$/;
const EINHAENGEPUNKTE = ['/media/', '/run/media/'];

// ---- detection -----------------------------------------------------------------------------------------------------------------------

/** mountinfo escapes space, tab, newline and backslash as three octal digits. */
const entschluesseln = (s: string): string => s.replace(/\\([0-7]{3})/g, (_m, o: string) => String.fromCharCode(parseInt(o, 8)));

const echtesStatvfs: Statvfs = (p) => {
  const s = fs.statfsSync(p);
  return { bloecke: Number(s.blocks), frei: Number(s.bavail), groesse: Number(s.bsize) };
};

function mountinfoLesen(): string {
  try { return fs.readFileSync('/proc/self/mountinfo', 'utf8'); } catch { return ''; }
}

/** Lists the mounts under `/media/...` and `/run/media/...` (the places desktops mount removable media at), each with its file system verdict. */
export function findeSticks(q: { mountinfo?: string; statvfs?: Statvfs; wurzeln?: string[] } = {}): StickFund[] {
  const text = q.mountinfo ?? mountinfoLesen();
  const stat = q.statvfs ?? echtesStatvfs;
  const wurzeln = q.wurzeln ?? EINHAENGEPUNKTE;
  const aus: StickFund[] = [];
  for (const zeile of text.split('\n')) {
    const f = zeile.trim().split(' ');
    const trenn = f.indexOf('-');
    if (trenn < 6 || f.length < trenn + 3) continue;
    const mount = entschluesseln(f[4]);
    if (!wurzeln.some((w) => mount.startsWith(w) && mount.length > w.length)) continue;
    const typ = f[trenn + 1];
    const geraet = entschluesseln(f[trenn + 2]);
    const optionen = f[5].split(',');
    const superOptionen = (f[trenn + 3] ?? '').split(',');
    const nurLesen = optionen.includes('ro') || superOptionen.includes('ro');
    let bloecke = 0;
    let freiBloecke = 0;
    let groesse = 0;
    try {
      const s = stat(mount);
      bloecke = s.bloecke; freiBloecke = s.frei; groesse = s.groesse;
    } catch { /* unreadable: the verdict below is stick_dateisystem */ }
    const marke = liesMarke(mount);
    aus.push({
      mount, geraet, typ, nurLesen, kapazitaet: bloecke * groesse, frei: freiBloecke * groesse,
      fs: dateisystem({ typ, bloecke, nurLesen }), marke, rekordbox: marke === null && hatRekordboxDatenbank(mount),
    });
  }
  return aus;
}

function hatRekordboxDatenbank(mount: string): boolean {
  return ['export.pdb', 'exportExt.pdb'].some((n) => {
    try { return fs.lstatSync(path.join(mount, 'PIONEER', 'rekordbox', n)).isFile(); } catch { return false; }
  });
}

// ---- the marker ----------------------------------------------------------------------------------------------------------------------

const textOder = (x: unknown, ok: (s: string) => boolean): string | null => (typeof x === 'string' && ok(x) ? x : null);
const nameOk = (s: string): boolean => s.trim() !== '' && [...s].length <= NAME_MAX && !/[\u0000-\u001f\u007f]/.test(s);

/** A random 128 bit stick id as 32 lower-case hex digits. */
export function neueStickId(): string { return randomBytes(16).toString('hex'); }

/**
 * Reads the marker of a mount: null when there is none, when it is not ours (another tool, another format), damaged, too large, or not a plain file
 * (a link is never followed). A field of the wrong type or form reads as null and the rest stays, so the stage-1 marker `{ tool, format }` is a valid
 * marker of an unnamed stick.
 */
export function liesMarke(mount: string): Marke | null {
  const datei = path.join(mount, ...MARKE_REL);
  let roh: unknown;
  try {
    const st = fs.lstatSync(datei);
    if (!st.isFile() || st.size > MARKE_MAX_BYTES) return null;
    roh = JSON.parse(fs.readFileSync(datei, 'utf8'));
  } catch { return null; }
  if (typeof roh !== 'object' || roh === null || Array.isArray(roh)) return null;
  const o = roh as Record<string, unknown>;
  if (o.tool !== TOOL || o.format !== 1) return null;
  return {
    tool: TOOL, format: 1,
    id: textOder(o.id, (s) => ID.test(s)), name: textOder(o.name, nameOk),
    tool_version: textOder(o.tool_version, (s) => VERSION.test(s)), plan_hash: textOder(o.plan_hash, (s) => HASH.test(s)),
  };
}

function pruefeFeld(wert: string | null | undefined, ok: (s: string) => boolean, was: string): string | null {
  if (wert === null || wert === undefined) return null;
  if (typeof wert !== 'string' || !ok(wert)) throw new RangeError(`marker field ${was} is not usable`);
  return wert;
}

/** The `PIONEER` folder of a mount; created when missing, refused (`ziel_belegt`) when it is a link or a file. */
function pioneerOrdner(mount: string): string {
  const ordner = path.join(mount, 'PIONEER');
  let st: fs.Stats | null = null;
  try { st = fs.lstatSync(ordner); } catch { st = null; }
  if (st === null) {
    try { fs.mkdirSync(ordner); } catch (e) { throw schreibFehler(e); }
  } else if (st.isSymbolicLink() || !st.isDirectory()) throw new CdjFehler('ziel_belegt', 'PIONEER is not a plain folder');
  return ordner;
}

function schreibFehler(e: unknown): unknown {
  return (e as NodeJS.ErrnoException)?.code === 'EROFS' ? new CdjFehler('stick_nur_lesen') : e;
}

/** Temporary name in the same folder, flush, rename. Never replaces anything but a plain file. */
function schreibeAtomar(datei: string, bytes: Buffer): void {
  let st: fs.Stats | null = null;
  try { st = fs.lstatSync(datei); } catch { st = null; }
  if (st !== null && (st.isSymbolicLink() || !st.isFile())) throw new CdjFehler('ziel_belegt', `${path.basename(datei)} is not a plain file`);
  const tmp = `${datei}.tmp-${process.pid}`;
  try {
    const fd = fs.openSync(tmp, 'wx');
    try { fs.writeSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, datei);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* the original error is the one to report */ }
    throw schreibFehler(e);
  }
}

/**
 * Writes the marker exactly as given (an `id` of null stays null: the stage-1 command line writes an unnamed stick; the page names it with
 * `neueStickId()`). Only the listed fields reach the file. A field that does not fit is a RangeError and nothing is written.
 */
export function schreibeMarke(mount: string, m: Marke): void {
  if (m.tool !== TOOL || m.format !== 1) throw new RangeError('the marker is not ours');
  const inhalt: Marke = {
    tool: TOOL, format: 1,
    id: pruefeFeld(m.id, (s) => ID.test(s), 'id'), name: pruefeFeld(m.name, nameOk, 'name'),
    tool_version: pruefeFeld(m.tool_version, (s) => VERSION.test(s), 'tool_version'), plan_hash: pruefeFeld(m.plan_hash, (s) => HASH.test(s), 'plan_hash'),
  };
  const ordner = pioneerOrdner(mount);
  schreibeAtomar(path.join(ordner, MARKE_REL[1]), Buffer.from(`${JSON.stringify(inhalt)}\n`));
}

// ---- the lock ------------------------------------------------------------------------------------------------------------------------

const UNIT = /^[A-Za-z0-9][A-Za-z0-9:_.@-]{0,199}$/;

/**
 * Does the unit of a lock still run? `pid:<n>` names a plain process (a run from the command line), anything else a systemd user unit. When the
 * answer cannot be had (no systemctl, no user bus) the unit counts as alive: a lock is never broken on a guess.
 */
function einheitLebt(unit: string): boolean {
  const pid = /^pid:([0-9]{1,9})$/.exec(unit);
  if (pid) {
    try { process.kill(Number(pid[1]), 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
  }
  const r = spawnSync('systemctl', ['--user', 'show', '-p', 'ActiveState', '--value', unit], { encoding: 'utf8', timeout: 5000 });
  if (r.error || r.status !== 0) return true;
  return !['inactive', 'failed', ''].includes(r.stdout.trim());
}

/**
 * Takes the run lock of a stick (`PIONEER/cdj-lock`, which names the unit): one run at a time, else `export_laeuft`. A lock whose unit no longer
 * exists, or which names the caller's own unit (systemd runs one instance per unit name), is removed first; a lock that cannot be read counts as held. Returns the release function (safe to call twice; it removes only the lock it
 * took). `lebt` is the liveness check (default: systemd user unit or `pid:<n>`).
 */
export function sperre(mount: string, unit: string, lebt: (unit: string) => boolean = einheitLebt): () => void {
  if (typeof unit !== 'string' || !UNIT.test(unit)) throw new RangeError('the unit name is not usable');
  const ordner = pioneerOrdner(mount);
  const datei = path.join(ordner, SPERRE_REL[1]);
  const token = randomBytes(8).toString('hex');
  const inhalt = Buffer.from(`${JSON.stringify({ unit, token })}\n`);
  const nimm = (): boolean => {
    try {
      const fd = fs.openSync(datei, 'wx');
      try { fs.writeSync(fd, inhalt); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw schreibFehler(e);
    }
  };
  if (!nimm()) {
    let alt: string | null = null;
    try {
      const st = fs.lstatSync(datei);
      if (st.isFile() && st.size <= 1024) {
        const j = JSON.parse(fs.readFileSync(datei, 'utf8')) as { unit?: unknown };
        if (typeof j.unit === 'string' && UNIT.test(j.unit)) alt = j.unit;
      }
    } catch { alt = null; }
    if (alt === null) throw new CdjFehler('export_laeuft', 'the lock file cannot be read; remove PIONEER/cdj-lock when no run is active');
    if (alt !== unit && lebt(alt)) throw new CdjFehler('export_laeuft', `unit ${alt}`);
    fs.rmSync(datei, { force: true });
    if (!nimm()) throw new CdjFehler('export_laeuft', 'another run took the lock first');
  }
  let frei = false;
  return () => {
    if (frei) return;
    frei = true;
    try {
      const j = JSON.parse(fs.readFileSync(datei, 'utf8')) as { token?: unknown };
      if (j.token === token) fs.rmSync(datei, { force: true });
    } catch { /* gone or replaced: nothing of ours left to remove */ }
  };
}
