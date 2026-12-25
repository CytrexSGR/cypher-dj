// The file layer of a run (plan task 20, spec 4.10): everything the run changes on a stick goes through this interface, so a test can put a fault in
// front of the n-th change. Paths are stick paths with a leading slash (`/Contents/A/B.mp3`); the real layer resolves them below one root, refuses
// `..`, NUL and backslash, never follows a link (every component is checked with lstat) and never writes outside the root. Every write goes to a temporary
// name in the same folder (`<name>.cdj-tmp-<run>`), is flushed, optionally re-read and checked, and only then renamed.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CdjFehler } from './reasons.ts';

export interface Dateien {
  /** Writes `daten` to `pfad` through a temporary name; `pruefe` gets the bytes read back from the temporary file and may throw (nothing is renamed then). */
  schreibe(pfad: string, daten: Buffer, pruefe?: (gelesen: Buffer) => void): void;
  /** Copies the source file `von` (an absolute path outside the stick) to the stick path `nach`, through a temporary name. */
  kopiere(von: string, nach: string): void;
  benenne(von: string, nach: string): void;
  /** Removes a file or an empty folder; a path that is not there is no error, a folder that is not empty stays. */
  loesche(pfad: string): void;
  /** Flushes the file system of the stick. */
  sync(): void;
  existiert(pfad: string): boolean;
  /** Size of a plain file, -1 when there is none (a link counts as none). */
  groesse(pfad: string): number;
  /** The entries of a folder (none when it is missing); a link is listed as neither folder nor file. */
  liste(pfad: string): { name: string; ordner: boolean }[];
  lies(pfad: string): Buffer;
}

/** The temporary names of this tool: `<name>.cdj-tmp-<hex>`. Only names of this form are ever deleted as strays. */
export const TMP_MUSTER = /\.cdj-tmp-[0-9a-f]{8,32}$/;

/** Components of a stick path below the root; `..`, `.`, NUL and backslash are refused. */
function teileVon(rel: string): string[] {
  if (typeof rel !== 'string' || !rel.startsWith('/')) throw new CdjFehler('name_unzulaessig', 'a stick path starts with a slash');
  const teile = rel.split('/').filter((t) => t !== '');
  for (const t of teile) {
    if (t === '.' || t === '..' || t.includes('\0') || t.includes('\\')) throw new CdjFehler('name_unzulaessig', 'path component not allowed');
  }
  return teile;
}

function lstatOderNull(p: string): fs.Stats | null {
  try { return fs.lstatSync(p); } catch { return null; }
}

function flush(datei: string): void {
  const fd = fs.openSync(datei, 'r');   // fsync needs no write access, and a copy of a read-only source is read-only too
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function schreibFehler(e: unknown): unknown {
  return (e as NodeJS.ErrnoException)?.code === 'EROFS' ? new CdjFehler('stick_nur_lesen') : e;
}

/** The real file layer below `wurzel`. `lauf` names the temporary files of this run (default: random). */
export function echteDateien(wurzel: string, lauf: string = randomBytes(6).toString('hex')): Dateien {
  const wz = path.resolve(wurzel);
  const endung = `.cdj-tmp-${lauf}`;

  /** The folder of `teile` below the root: created one by one when `anlegen`, a link or a file where a folder belongs is `ziel_belegt`. */
  const ordner = (teile: string[], anlegen: boolean): string | null => {
    let p = wz;
    for (const t of teile) {
      p = path.join(p, t);
      const st = lstatOderNull(p);
      if (st === null) {
        if (!anlegen) return null;
        try { fs.mkdirSync(p); } catch (e) { throw schreibFehler(e); }
      } else if (st.isSymbolicLink() || !st.isDirectory()) throw new CdjFehler('ziel_belegt', `${t} is not a plain folder`);
    }
    return p;
  };
  /** The final path of a file below the root, its folders created; the existing target may only be a plain file. */
  const ziel = (rel: string): { ziel: string; tmp: string } => {
    const teile = teileVon(rel);
    const name = teile.pop();
    if (name === undefined) throw new CdjFehler('name_unzulaessig', 'empty path');
    const o = ordner(teile, true) as string;
    const z = path.join(o, name);
    const st = lstatOderNull(z);
    if (st !== null && (st.isSymbolicLink() || !st.isFile())) throw new CdjFehler('ziel_belegt', `${name} is not a plain file`);
    return { ziel: z, tmp: `${z}${endung}` };
  };
  /** An existing path (no link in any component), or null. */
  const bestehend = (rel: string): { pfad: string; st: fs.Stats } | null => {
    const teile = teileVon(rel);
    let p = wz;
    let st: fs.Stats | null = lstatOderNull(wz);
    for (const t of teile) {
      p = path.join(p, t);
      st = lstatOderNull(p);
      if (st === null || st.isSymbolicLink()) return null;
    }
    return st === null ? null : { pfad: p, st };
  };
  const umhuellt = (tmp: string, z: string, tun: () => void, pruefe?: (b: Buffer) => void): void => {
    try {
      tun();
      flush(tmp);
      if (pruefe) pruefe(fs.readFileSync(tmp));
      fs.renameSync(tmp, z);
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* the original error is the one to report */ }
      throw schreibFehler(e);
    }
  };

  return {
    schreibe(pfad, daten, pruefe) {
      const z = ziel(pfad);
      umhuellt(z.tmp, z.ziel, () => fs.writeFileSync(z.tmp, daten, { flag: 'wx' }), pruefe);
    },
    kopiere(von, nach) {
      const z = ziel(nach);
      umhuellt(z.tmp, z.ziel, () => fs.copyFileSync(von, z.tmp, fs.constants.COPYFILE_EXCL));
    },
    benenne(von, nach) {
      const a = bestehend(von);
      if (a === null || !a.st.isFile()) throw new CdjFehler('ziel_belegt', 'the file to rename is not a plain file');
      const z = ziel(nach);
      try { fs.renameSync(a.pfad, z.ziel); } catch (e) { throw schreibFehler(e); }
    },
    loesche(pfad) {
      const teile = teileVon(pfad);
      if (teile.length === 0) throw new CdjFehler('name_unzulaessig', 'the root is not removed');
      const b = bestehend(pfad);
      if (b === null) return;                  // missing, or a link: a link is never followed and never removed
      try {
        if (b.st.isDirectory()) fs.rmdirSync(b.pfad); else fs.unlinkSync(b.pfad);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOTEMPTY' || code === 'EEXIST') return;
        if (code === 'ENOENT') return;
        throw schreibFehler(e);
      }
    },
    sync() {
      try {
        const fd = fs.openSync(wz, 'r');
        try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      } catch { /* a folder that cannot be flushed this way is covered by sync -f below */ }
      spawnSync('sync', ['-f', wz], { timeout: 120000 });
    },
    existiert(pfad) { return bestehend(pfad) !== null; },
    groesse(pfad) {
      const b = bestehend(pfad);
      return b !== null && b.st.isFile() ? b.st.size : -1;
    },
    liste(pfad) {
      const b = bestehend(pfad);
      if (b === null || !b.st.isDirectory()) return [];
      return fs.readdirSync(b.pfad, { withFileTypes: true }).map((e) => ({ name: e.name, ordner: e.isDirectory() && !e.isSymbolicLink() }));
    },
    lies(pfad) {
      const b = bestehend(pfad);
      if (b === null || !b.st.isFile()) throw new CdjFehler('track_ohne_datei', 'the file is not there');
      return fs.readFileSync(b.pfad);
    },
  };
}

// ---- the fault layer for tests -------------------------------------------------------------------------------------------------------------

/** The error of a planted fault that the run may handle like any failed write. */
export class Stoerung extends Error {
  constructor(n: number) { super(`planted fault at change ${n}`); this.name = 'Stoerung'; }
}
/** A planted stop: the run is gone as if killed. The run's own handlers never see it as an ordinary error and clean up nothing. */
export class Gehalten extends Error {
  constructor(n: number) { super(`planted stop at change ${n}`); this.name = 'Gehalten'; }
}

/**
 * Lets `nachN` changes (schreibe, kopiere, benenne, loesche, sync) through, then fails the next one and every one after it: `wirft` throws a
 * `Stoerung`, `haelt` throws a `Gehalten`. Reads pass through. `zaehler` counts the changes made so far (also those that passed).
 */
export function stoerDateien(inner: Dateien, nachN: number, art: 'wirft' | 'haelt'): Dateien & { zaehler: number; bei: string[] } {
  const aus: Dateien & { zaehler: number; bei: string[] } = {
    zaehler: 0, bei: [],
    schreibe: (p, d, f) => { tor(`schreibe ${p}`); inner.schreibe(p, d, f); },
    kopiere: (v, n) => { tor(`kopiere ${n}`); inner.kopiere(v, n); },
    benenne: (v, n) => { tor(`benenne ${n}`); inner.benenne(v, n); },
    loesche: (p) => { tor(`loesche ${p}`); inner.loesche(p); },
    sync: () => { tor('sync'); inner.sync(); },
    existiert: (p) => inner.existiert(p), groesse: (p) => inner.groesse(p), liste: (p) => inner.liste(p), lies: (p) => inner.lies(p),
  };
  function tor(was: string): void {
    if (aus.zaehler >= nachN) throw art === 'haelt' ? new Gehalten(aus.zaehler + 1) : new Stoerung(aus.zaehler + 1);
    aus.zaehler++;
    aus.bei.push(was);
  }
  return aus;
}
