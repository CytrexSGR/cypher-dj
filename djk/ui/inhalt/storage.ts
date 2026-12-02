// The content store (C2): one folder per source sha, atomic file writes, a per-source lock shared with djk/inhalt/ablage.py.
// Layout: <inhalt>/<sha[0:2]>/<sha>/{quelle.json, <art>.json, <art>.korrektur.json, .sperre}. The folder comes from the storage table (kind "inhalt").
// Writes: `<file>.<pid>.<8 hex>.tmp`, write, fsync, rename, fsync of the folder; a reader never locks and sees the old or the new file.
// Lock: `.sperre` created with O_CREAT|O_EXCL holding {pid, host, zeit, token}. A lock whose pid is dead on this host, or whose file is older than 60 s,
// is taken over; waiting polls every 20 ms with a real timer and gives up after 5 s with `sperre_belegt`. The Python twin follows exactly the same
// rules; djk/inhalt/tests/test_lock_gemischt.py runs them against each other.
// Residual race: taking over moves the stale file aside and checks that it is the file that was judged (inode and mtime); a lock that a live holder
// created in that instant is put back. Two takers of the same stale lock cannot both win, a double fault (the put-back target is taken again) is the
// one case that is not covered.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { inhaltOrdnerVorgabe } from '../paths.ts';
import { pruefeAbgeleitet } from './envelope.ts';
import type { Abgeleitet } from './envelope.ts';

const SHA_RE = /^[0-9a-f]{64}$/;
const PRAEFIX_RE = /^[0-9a-f]{16,64}$/;
const NAME_RE = /^[a-z]+(\.korrektur)?\.json$|^quelle\.json$/;
const SPERRE = '.sperre';
const POLL_MS = 20;
const WARTEN_MS = 5000;
const SPERRE_ALT_MS = 60_000;
const TMP_ALT_MS = 10 * 60_000;

export type InhaltFehlerCode = 'sha_ungueltig' | 'name_ungueltig' | 'inhalt_unbekannt' | 'sha_mehrdeutig' | 'sperre_belegt' | 'inhalt_defekt' | 'abgeleitet_von' | 'abgeleitet_kette';
export class InhaltFehler extends Error {
  code: InhaltFehlerCode;
  constructor(code: InhaltFehlerCode, text = '') { super(text ? `${code}: ${text}` : code); this.code = code; this.name = 'InhaltFehler'; }
}

export interface InhaltAblageOptionen { ordner?: string; sperreWartenMs?: number; sperreAltMs?: number }

const schlaf = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const hex = (n: number): string => crypto.randomBytes(n).toString('hex');
const fehlt = (e: unknown): boolean => (e as NodeJS.ErrnoException)?.code === 'ENOENT';

function lebt(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

async function fsyncOrdner(o: string): Promise<void> {
  let fh: fs.promises.FileHandle | null = null;
  try { fh = await fs.promises.open(o, 'r'); await fh.sync(); } catch { /* a folder cannot always be synced */ } finally { await fh?.close().catch(() => {}); }
}

async function schreibeTmp(tmp: string, daten: string): Promise<void> {
  const fh = await fs.promises.open(tmp, 'wx', 0o644);
  try { await fh.writeFile(daten, 'utf8'); await fh.sync(); } finally { await fh.close(); }
}

export class InhaltAblage {
  private readonly ordner: string | null;
  private readonly wartenMs: number;
  private readonly altMs: number;

  constructor(o: InhaltAblageOptionen = {}) {
    this.ordner = o.ordner ?? null;
    this.wartenMs = o.sperreWartenMs ?? WARTEN_MS;
    this.altMs = o.sperreAltMs ?? SPERRE_ALT_MS;
  }

  private wurzel(): string { return this.ordner ?? inhaltOrdnerVorgabe(); }

  ordnerVon(sha: string): string {
    if (typeof sha !== 'string' || !SHA_RE.test(sha)) throw new InhaltFehler('sha_ungueltig', 'a source is named by its full lower-case sha256 (64 hex characters)');
    return path.join(this.wurzel(), sha.slice(0, 2), sha);
  }

  private pruefeName(name: string): string {
    if (typeof name !== 'string' || !NAME_RE.test(name)) throw new InhaltFehler('name_ungueltig', `${JSON.stringify(name)} is not a content file name`);
    return name;
  }

  /** The parsed file, or null when it does not exist. Never locks. */
  async liesDatei(sha: string, name: string): Promise<unknown | null> {
    this.pruefeName(name);
    let roh: string;
    try { roh = await fs.promises.readFile(path.join(this.ordnerVon(sha), name), 'utf8'); } catch (e) { if (fehlt(e)) return null; throw e; }
    try { return JSON.parse(roh); } catch (e) { throw new InhaltFehler('inhalt_defekt', `${name} of ${sha.slice(0, 16)} is not valid JSON: ${(e as Error).message}`); }
  }

  /** Synchronous twin of `liesDatei` (same name check, same errors). Writes are atomic renames, so an unlocked read never sees half a file. */
  liesDateiSync(sha: string, name: string): unknown | null {
    this.pruefeName(name);
    let roh: string;
    try { roh = fs.readFileSync(path.join(this.ordnerVon(sha), name), 'utf8'); } catch (e) { if (fehlt(e)) return null; throw e; }
    try { return JSON.parse(roh); } catch (e) { throw new InhaltFehler('inhalt_defekt', `${name} of ${sha.slice(0, 16)} is not valid JSON: ${(e as Error).message}`); }
  }

  private async raeumeAlteTmp(o: string): Promise<void> {
    const grenze = Date.now() - TMP_ALT_MS;
    let namen: string[];
    try { namen = await fs.promises.readdir(o); } catch { return; }
    for (const n of namen) {
      if (!n.endsWith('.tmp')) continue;
      try { const p = path.join(o, n); if ((await fs.promises.lstat(p)).mtimeMs < grenze) await fs.promises.unlink(p); } catch { /* gone or not ours */ }
    }
  }

  /** Atomic: temp file, fsync, rename, fsync of the folder. Does not lock; read-modify-write belongs inside mitSperre. */
  async schreibeDatei(sha: string, name: string, x: unknown): Promise<void> {
    this.pruefeName(name);
    const o = this.ordnerVon(sha);
    await fs.promises.mkdir(o, { recursive: true });
    await this.raeumeAlteTmp(o);
    const tmp = path.join(o, `${name}.${process.pid}.${hex(4)}.tmp`);
    try {
      await schreibeTmp(tmp, JSON.stringify(x) + '\n');
      await fs.promises.rename(tmp, path.join(o, name));
    } catch (e) { await fs.promises.unlink(tmp).catch(() => {}); throw e; }
    await fsyncOrdner(o);
  }

  async dateien(sha: string): Promise<string[]> {
    try { return (await fs.promises.readdir(this.ordnerVon(sha))).filter((n) => NAME_RE.test(n)).sort(); } catch (e) { if (fehlt(e)) return []; throw e; }
  }

  private async versucheSperre(pfad: string, inhalt: string): Promise<boolean> {
    let fh: fs.promises.FileHandle;
    try { fh = await fs.promises.open(pfad, 'wx', 0o644); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false; throw e; }
    try { await fh.writeFile(inhalt, 'utf8'); } finally { await fh.close(); }
    return true;
  }

  /** True when the lock is gone (taken over or vanished), so the caller may try again at once; false when a live holder has it. */
  private async uebernimmVerwaiste(pfad: string): Promise<boolean> {
    let fh: fs.promises.FileHandle;
    try { fh = await fs.promises.open(pfad, 'r'); } catch (e) { if (fehlt(e)) return true; throw e; }
    let st: fs.Stats; let roh: string;
    try { st = await fh.stat(); roh = (await fh.readFile({ encoding: 'utf8' })).slice(0, 4096); } finally { await fh.close(); }
    let verwaist = Date.now() - st.mtimeMs > this.altMs;
    if (!verwaist) {
      let pid = 0; let host: unknown = null;
      try { const i = JSON.parse(roh) as { pid?: unknown; host?: unknown }; pid = Number(i.pid); host = i.host; } catch { pid = 0; }
      verwaist = Number.isInteger(pid) && pid > 0 && host === os.hostname() && !lebt(pid);
    }
    if (!verwaist) return false;
    const weg = `${pfad}.${process.pid}.${hex(4)}.weg`;
    try { await fs.promises.rename(pfad, weg); } catch (e) { if (fehlt(e)) return true; throw e; }
    let dasselbe = false;
    try {
      const st2 = await fs.promises.stat(weg);
      dasselbe = st2.ino === st.ino && st2.dev === st.dev && st2.mtimeMs === st.mtimeMs;
      if (!dasselbe) await fs.promises.link(weg, pfad).catch(() => {});   // a live holder created a new lock in the instant between judging and moving: put it back
    } finally { await fs.promises.unlink(weg).catch(() => {}); }
    return dasselbe;
  }

  /** Remove the lock only when it is still ours (a stale holder that was taken over must not remove the new holder's lock). */
  private async gibFrei(pfad: string, token: string): Promise<void> {
    try { if ((JSON.parse(await fs.promises.readFile(pfad, 'utf8')) as { token?: string }).token !== token) return; } catch { return; }
    await fs.promises.unlink(pfad).catch(() => {});
  }

  /** Hold the per-source lock while `f` runs. Waits (20 ms timer poll) up to 5 s, then throws sperre_belegt. */
  async mitSperre<T>(sha: string, f: () => Promise<T>): Promise<T> {
    const o = this.ordnerVon(sha);
    await fs.promises.mkdir(o, { recursive: true });
    const pfad = path.join(o, SPERRE);
    const token = hex(8);
    const inhalt = JSON.stringify({ pid: process.pid, host: os.hostname(), zeit: new Date().toISOString(), token });
    const frist = Date.now() + this.wartenMs;
    while (!(await this.versucheSperre(pfad, inhalt))) {
      if (await this.uebernimmVerwaiste(pfad)) continue;
      if (Date.now() >= frist) throw new InhaltFehler('sperre_belegt', `the lock of ${sha.slice(0, 16)} is held by a live writer`);
      await schlaf(POLL_MS);
    }
    try { return await f(); } finally { await this.gibFrei(pfad, token); }
  }

  /** The full sha of a prefix of 16 to 64 hex characters. inhalt_unbekannt (also for a malformed prefix) or sha_mehrdeutig. */
  async loese(prefix: string): Promise<string> {
    if (typeof prefix !== 'string' || !PRAEFIX_RE.test(prefix)) throw new InhaltFehler('inhalt_unbekannt', 'a prefix is 16 to 64 lower-case hex characters');
    const w = this.wurzel();
    let namen: string[] = [];
    try { namen = (await fs.promises.readdir(path.join(w, prefix.slice(0, 2)))).sort(); } catch (e) { if (!fehlt(e) && (e as NodeJS.ErrnoException).code !== 'ENOTDIR') throw e; }
    const treffer = namen.filter((n) => {
      if (!SHA_RE.test(n) || !n.startsWith(prefix)) return false;
      try { return fs.statSync(path.join(w, prefix.slice(0, 2), n)).isDirectory(); } catch { return false; }
    });
    if (treffer.length === 0) throw new InhaltFehler('inhalt_unbekannt', `no source starts with ${prefix}`);
    if (treffer.length > 1) throw new InhaltFehler('sha_mehrdeutig', `${treffer.length} sources start with ${prefix}`);
    return treffer[0];
  }

  /** Synchronous twin of `loese` (same rules, same errors); for the readers that run in synchronous chains. */
  loeseSync(prefix: string): string {
    if (typeof prefix !== 'string' || !PRAEFIX_RE.test(prefix)) throw new InhaltFehler('inhalt_unbekannt', 'a prefix is 16 to 64 lower-case hex characters');
    const w = this.wurzel();
    let namen: string[] = [];
    try { namen = fs.readdirSync(path.join(w, prefix.slice(0, 2))).sort(); } catch (e) { if (!fehlt(e) && (e as NodeJS.ErrnoException).code !== 'ENOTDIR') throw e; }
    const treffer = namen.filter((n) => {
      if (!SHA_RE.test(n) || !n.startsWith(prefix)) return false;
      try { return fs.statSync(path.join(w, prefix.slice(0, 2), n)).isDirectory(); } catch { return false; }
    });
    if (treffer.length === 0) throw new InhaltFehler('inhalt_unbekannt', `no source starts with ${prefix}`);
    if (treffer.length > 1) throw new InhaltFehler('sha_mehrdeutig', `${treffer.length} sources start with ${prefix}`);
    return treffer[0];
  }

  /** A link may only point at another source, and never at a stem itself (no chains in slice 2): abgeleitet_von or abgeleitet_kette. */
  private async pruefeAbgeleitet(sha: string, av: unknown): Promise<Abgeleitet> {
    const f = pruefeAbgeleitet(av);
    if (f || av === null) throw new InhaltFehler('abgeleitet_von', f ? f.replace(/^abgeleitet_von: /, '') : 'abgeleitet_von must be an object {sha, art, name?}');
    const link = av as Abgeleitet;
    if (link.sha === sha) throw new InhaltFehler('abgeleitet_von', 'a source cannot be derived from itself');
    const eltern = await this.liesDatei(link.sha, 'quelle.json') as { abgeleitet_von?: unknown } | null;
    if (eltern && eltern.abgeleitet_von != null) throw new InhaltFehler('abgeleitet_kette', `${link.sha.slice(0, 16)} is itself derived; a stem links to its mix, not to another stem`);
    return { sha: link.sha, art: link.art, ...(link.name !== undefined ? { name: link.name } : {}) };
  }

  /** Add the link to an existing record that has none (under the lock); an existing link stays. */
  private async linkNachtragen(sha: string, link: Abgeleitet): Promise<void> {
    await this.mitSperre(sha, async () => {
      const x = await this.liesDatei(sha, 'quelle.json') as Record<string, unknown> | null;
      if (x && x.abgeleitet_von == null) await this.schreibeDatei(sha, 'quelle.json', { ...x, abgeleitet_von: link });
    });
  }

  /**
   * Write quelle.json once; an existing one stays (erster_pfad is the first path seen). Create-once through link(), no lock needed.
   * `abgeleitetVon` ({ sha, art: 'stem', name? }, C8) is written into a new record; an existing record gains it only when it has none.
   */
  async quelleMerken(sha: string, q: { frames: number; sr: number; kanaele: number; pfad: string }, abgeleitetVon?: Abgeleitet | null): Promise<void> {
    const o = this.ordnerVon(sha);
    const av = abgeleitetVon == null ? null : await this.pruefeAbgeleitet(sha, abgeleitetVon);
    const ziel = path.join(o, 'quelle.json');
    if (fs.existsSync(ziel)) { if (av) await this.linkNachtragen(sha, av); return; }
    await fs.promises.mkdir(o, { recursive: true });
    await this.raeumeAlteTmp(o);
    const satz = { format: 'cypherdj-quelle/1', sha, frames: q.frames, sr: q.sr, kanaele: q.kanaele, erster_pfad: String(q.pfad),
      gesehen: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), abgeleitet_von: av };
    const tmp = path.join(o, `quelle.json.${process.pid}.${hex(4)}.tmp`);
    try {
      await schreibeTmp(tmp, JSON.stringify(satz) + '\n');
      try { await fs.promises.link(tmp, ziel); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') { if (av) await this.linkNachtragen(sha, av); return; } throw e; }
      await fsyncOrdner(o);
    } finally { await fs.promises.unlink(tmp).catch(() => {}); }
  }
}
