// Freeze of a kit version (drum rack, ADR 024 amendment 2026-12): a saved project that names a kit must keep sounding the way it was saved while the
// kit itself is edited in place. Before the FIRST edit of a version a saved project names, the version is frozen as a hidden global kit
// `<name>-f<sha6>` (sha6 = the first six hex digits of kitInhaltHash: kit.json and every sound file), the sound files hard-linked, kit.json carrying
// `"fassung_von": "<name>"`; every saved project that named the kit (a kit device or a `strom_kits` entry) is repointed to the frozen name, and the
// edit then lands on the original. A later edit finds no project that names the original any more, so it freezes nothing. Frozen kits are hidden from
// GET /kits and the pickers (listeKits, listeKitsAlle) but stay playable by name.
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar } from '../atomar.ts';
import { KitFehler, kitBenutzer, kitInhaltHash, type VerwaltungsOpt } from './kit_storage.ts';
import { schreibeKitBezuege } from './kit_bezug.ts';
import { Versionen } from './versionen.ts';

/** How the freeze reaches the saved projects. The page server brings one that knows the open project; without one the project files are read and written. */
export interface ProjektZugriff {
  /** Reads the stored versions in slices, so the synchronous calls below do not stall the page server. */
  readAhead?(): Promise<void>;
  /** The slugs of the saved projects that name the kit, in the project or in one of its versions. */
  benutzer(name: string): string[];
  /** Repoints every reference to `alt` to `neu` in each of those projects and saves them; their versions play `neu` when restored; returns the slugs. */
  zeigeUm(alt: string, neu: string): string[];
  /** Records the base kit a stream plays in the open project (`strom_kits`); absent when there is no project to record in. */
  merkeStrom?(strom: number, kit: string): void;
  /** The kit the open project recorded for the stream (`strom_kits`), null when none. */
  stromKit?(strom: number): string | null;
}

/** The project files below `projekteWurzel`, read and written directly (tests, and a server without an open project). */
export function dateiZugriff(projekteWurzel: string): ProjektZugriff {
  const versionen = new Versionen(projekteWurzel);
  const ordner = (): string[] => {
    try { return fs.readdirSync(projekteWurzel, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name); }
    catch { return []; }
  };
  const benutzer = (name: string): string[] => {
    const jetzt = new Set(kitBenutzer(name, projekteWurzel));
    return ordner().filter((s) => jetzt.has(s) || versionen.nenntKit(s, name)).sort();
  };
  return {
    async readAhead() { for (const s of ordner()) await versionen.readAhead(s); },
    benutzer,
    zeigeUm(alt, neu) {
      const getroffen = benutzer(alt);
      for (const slug of kitBenutzer(alt, projekteWurzel)) {
        const datei = path.join(projekteWurzel, slug, 'project.json');
        const p = JSON.parse(fs.readFileSync(datei, 'utf8')) as unknown;
        schreibeKitBezuege(p, alt, neu);
        schreibeAtomar(datei, JSON.stringify(p, null, 1) + '\n', { endung: 'tmp', schema: 'zufall', mkdir: false, aufraeumen: true });
      }
      for (const slug of getroffen) versionen.friereKit(slug, alt, neu);
      return getroffen;
    },
  };
}

/** The access the options name, else the one on the project folder, else none (no project folder: nothing to protect). */
export const zugriffVon = (o: VerwaltungsOpt): ProjektZugriff | null => o.zugriff ?? (o.projekteWurzel ? dateiZugriff(o.projekteWurzel) : null);

/** The kit a frozen version was frozen from (kit.json `fassung_von`), null for an ordinary kit or an unreadable one. */
export function fassungVon(ordner: string): string | null {
  try {
    const v = (JSON.parse(fs.readFileSync(path.join(ordner, 'kit.json'), 'utf8')) as { fassung_von?: unknown }).fassung_von;
    return typeof v === 'string' ? v : null;
  } catch { return null; }
}

/** `<name>-f<sha6>` within the 32 characters of a kit name: the original part is cut (to 24), never the suffix. */
export const fassungsName = (name: string, sha6: string): string => `${name.slice(0, 24)}-f${sha6}`;

/** A kit that may be edited: refuses (409 `kit_eingefroren`) a frozen version, which a saved project plays and which therefore never changes. */
export function brauchtKeineFassung(ordner: string, name: string): void {
  const von = fassungVon(ordner);
  if (von !== null) throw new KitFehler(409, 'kit_eingefroren', `${name} is the frozen version of ${von} that a saved project plays; edit ${von} instead`);
}

/** Freezes the kit version in `fund` when a saved project names it and returns the frozen name; null when none does (nothing is made). The kit must be
 *  stable while this runs: the caller holds no lock, but the freeze only reads and links files. Repointing comes last, so a failure leaves the
 *  projects on the original (a frozen kit nobody names is harmless and found again by its hash). */
export async function friereEin(name: string, fund: { ordner: string; wurzel: string }, o: VerwaltungsOpt): Promise<string | null> {
  const zugriff = zugriffVon(o);
  if (zugriff === null) return null;
  await zugriff.readAhead?.();
  if (zugriff.benutzer(name).length === 0) return null;
  const fassung = fassungsName(name, (await kitInhaltHash(fund.ordner)).slice(0, 6));
  const ziel = path.join(fund.wurzel, fassung);
  if (!fs.existsSync(ziel)) {
    const stage = path.join(fund.wurzel, `.fassung-${process.pid}-${Date.now().toString(36)}`);
    try {
      fs.mkdirSync(stage);
      for (const n of fs.readdirSync(fund.ordner)) {
        const von = path.join(fund.ordner, n);
        if (n.startsWith('.') || n === 'kit.json' || !fs.statSync(von).isFile()) continue;
        try { fs.linkSync(von, path.join(stage, n)); } catch { fs.copyFileSync(von, path.join(stage, n)); }   // another disk: a copy
      }
      const j = JSON.parse(fs.readFileSync(path.join(fund.ordner, 'kit.json'), 'utf8')) as Record<string, unknown>;
      j.name = fassung; j.fassung_von = name;
      schreibeAtomar(path.join(stage, 'kit.json'), JSON.stringify(j, null, 1), { endung: 'tmp', schema: 'zufall', mkdir: false, aufraeumen: true });
      fs.renameSync(stage, ziel);
    } catch (e) {
      fs.rmSync(stage, { recursive: true, force: true });
      if (!fs.existsSync(ziel)) throw e;   // a parallel freeze of the same version made it: fine
    }
  }
  zugriff.zeigeUm(name, fassung);
  return fassung;
}
