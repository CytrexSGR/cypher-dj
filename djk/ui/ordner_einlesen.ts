// Scan job for one root of quellen.toml (library plan task 2). `OrdnerEinlesen` runs the media library scan of that root through the
// `KatalogJob` child (`scanneWurzel`), reads the reachable track shas under the root before and after (media library, read-only), and hands the new
// ones to the preparation queue with priority `ordner`. The media library is only ever written by the cypher-mediathek command line, never here.
// Without a media library checkout (a package install) the studio's own builder is the library (`eigen`): it builds the catalogue of all source
// folders, and the tracks of the root are read from that catalogue.
// One scan at a time per instance: the same root joins the running one, another root is refused (409 `ordner_scan_laeuft`).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import type { FremdBau, KatalogJob } from './catalog_job.ts';

export type EinlesePhase = 'ruht' | 'scan' | 'katalog' | 'fertig' | 'fehler';
export interface EinleseStand {
  phase: EinlesePhase; name: string;
  /** Reachable tracks under the root that the scan added (not there before), `gesamt` the reachable tracks under the root now. */
  neu: number; gesamt: number;
  /** Tracks of the root known to the library but without a reachable file now (drive pulled, file gone). */
  ohne_datei: number;
  /** A short reason for `fehler`, or a note next to `fertig` (queue or catalogue step failed after a good scan). At most 160 characters. */
  grund?: string;
  /** New tracks, but preparing is not set up yet: the sentence that names the command (`cypher-dj workshop`). */
  hinweis?: string;
  /** How many tracks the queue took (0: none new, or the hand-off failed). Excluded and unreachable ones are rows too: they are counted here. */
  auftrag: number;
  /** Of those, the tracks that will never run: under a root's `ohne` list, an unknown ending, shorter than 90 s or longer than 20 min. */
  ausgeschlossen: number;
}

/** What the queue seam answers: the count it took, or that and the count of excluded rows (the command line prints both). */
export type AuftragErgebnis = number | { auftrag: number; ausgeschlossen: number };

/** A refusal with the HTTP code and reason the route answers with. `text` is English and never carries foreign text. */
export class OrdnerFehler extends Error {
  readonly code: number; readonly grund: string; readonly text: string;
  constructor(code: number, grund: string, text: string) { super(grund); this.code = code; this.grund = grund; this.text = text; }
}

export interface OrdnerEinlesenOptionen {
  /** The source list (the page's `Quellen`): the root's name is turned into the path quellen.toml names, which `scan --nur` takes. */
  quellen: { zeige(): Promise<{ wurzeln: { name: string; pfad: string | null }[] }> };
  job: Pick<KatalogJob, 'scanneWurzel'>;
  /** The media library file; opened read-only, only for the two reads. */
  db: () => string;
  /** The host name the library stores for this machine's files (default: this machine). */
  host?: () => string;
  /** Set when there is no media library checkout: the studio's own build (`KatalogJob.baue`) and the catalogue it writes. `db` is not read then. */
  eigen?: { bauen: () => Promise<{ rc: number; grund?: string }>; katalog: () => string };
  /** The queue seam: takes the new shas (priority `ordner`), answers how many it queued. */
  auftrag: (shas: string[]) => Promise<AuftragErgebnis>;
  /** The sentence to add while preparing is not set up, else null (workshop.ts). The tracks are listed and queued as before. */
  hint?: () => Promise<string | null>;
  /** Wall-clock limit of each of the two mediathek commands (default 15 min). */
  fristMs?: number;
  log?: (e: object) => void;
}

const kurz = (s: string): string => (s.length > 160 ? `${s.slice(0, 157)}...` : s);
const leer = (): EinleseStand => ({ phase: 'ruht', name: '', neu: 0, gesamt: 0, ohne_datei: 0, auftrag: 0, ausgeschlossen: 0 });

export class OrdnerEinlesen {
  private readonly o: OrdnerEinlesenOptionen;
  private s: EinleseStand = leer();
  private aktiv: string | null = null;   // the root name while a scan runs (set before the name is resolved, so two starts cannot both pass)

  constructor(o: OrdnerEinlesenOptionen) { this.o = o; }

  stand(): EinleseStand { return { ...this.s }; }

  /** Starts the scan of the named root, or joins the running scan of that root. Throws `OrdnerFehler`: 409 another root is being scanned, 404 unknown name,
   *  409 `ordner_unerreichbar` for a root with no path on this machine. */
  async starte(name: string): Promise<{ laeuft: true }> {
    if (this.aktiv !== null) {
      if (this.aktiv === name) return { laeuft: true };
      throw new OrdnerFehler(409, 'ordner_scan_laeuft', 'another source folder is being read right now');
    }
    this.aktiv = name;
    let pfad: string;
    try { pfad = await this.wurzelPfad(name); } catch (e) { this.aktiv = null; throw e; }
    this.s = { ...leer(), phase: 'scan', name };
    void this.lauf(pfad).catch((e: unknown) => { this.fehler(`unexpected: ${(e as Error).message ?? e}`); }).finally(() => { this.aktiv = null; });
    return { laeuft: true };
  }

  private async wurzelPfad(name: string): Promise<string> {
    const w = (await this.o.quellen.zeige()).wurzeln.find((x) => x.name === name);
    if (!w) throw new OrdnerFehler(404, 'unbekannt', 'no source folder has that name');
    if (w.pfad === null) throw new OrdnerFehler(409, 'ordner_unerreichbar', 'this source folder has no path on this machine');
    return w.pfad;
  }

  private fehler(grund: string): void { this.s = { ...this.s, phase: 'fehler', grund: kurz(grund) }; }

  private async lauf(pfad: string): Promise<void> {
    const eigen = this.o.eigen;
    const lies = (leerOk: boolean) => (eigen ? this.liesKatalog(eigen.katalog(), pfad, leerOk) : this.lies(pfad, leerOk));
    const vorher = lies(true);
    const r: { rc: number; grund?: string; hinweis?: string; ausgabe?: string } = eigen
      ? await eigen.bauen()
      : await this.o.job.scanneWurzel(pfad, this.o.fristMs, (p) => { this.s = { ...this.s, phase: p }; });
    if (r.rc !== 0) return this.fehler(r.grund ?? 'the scan failed');
    let nachher: { da: Set<string>; weg: Set<string> };
    try { nachher = lies(false); } catch (e) { return this.fehler(`the ${eigen ? 'catalogue' : 'media library'} cannot be read: ${(e as Error).message}`); }
    const neu = [...nachher.da].filter((x) => !vorher.da.has(x));
    const offline = !eigen && this.offline(r.ausgabe ?? '', pfad);
    if (offline) { this.s = { ...this.s, phase: 'fehler', grund: 'root_offline', neu: 0, gesamt: nachher.da.size, ohne_datei: nachher.weg.size }; return; }
    let auftrag = 0, ausgeschlossen = 0;
    let grund = r.hinweis ? `catalogue: ${r.hinweis}` : undefined;
    if (neu.length > 0) {
      try {
        const a = await this.o.auftrag(neu);
        if (typeof a === 'number') auftrag = a; else { auftrag = a.auftrag; ausgeschlossen = a.ausgeschlossen; }
      } catch (e) {
        grund = `queue: ${(e as Error).message}`;
        try { this.o.log?.({ typ: 'ordner_einlesen_auftrag_fehler', name: this.s.name, neu: neu.length, grund }); } catch { /* a log is a courtesy */ }
      }
    }
    const hinweis = neu.length > 0 ? await this.o.hint?.() : null;
    this.s = { ...this.s, phase: 'fertig', neu: neu.length, gesamt: nachher.da.size, ohne_datei: nachher.weg.size, auftrag, ausgeschlossen,
      ...(grund ? { grund: kurz(grund) } : {}), ...(hinweis ? { hinweis } : {}) };
  }

  /** Whether the scan's summary line (JSON, last line of stdout) names this root as offline. */
  private offline(ausgabe: string, pfad: string): boolean {
    try {
      const liste = (JSON.parse(ausgabe) as { offline_wurzeln?: unknown[] }).offline_wurzeln;
      return Array.isArray(liste) && liste.includes(pfad);
    } catch { return false; }
  }

  /** The track shas the own catalogue holds below the root (the builder leaves out what is not there, so `weg` stays empty). */
  private liesKatalog(datei: string, pfad: string, leerOk: boolean): { da: Set<string>; weg: Set<string> } {
    const da = new Set<string>(), weg = new Set<string>();
    const wurzel = pfad.replace(/(?<=.)\/+$/, ''), davor = wurzel.endsWith('/') ? wurzel : `${wurzel}/`;
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(datei, { readOnly: true });
      const st = db.prepare(`SELECT sha FROM katalog WHERE typ = 'track' AND (ordner = ? OR substr(ordner, 1, length(?)) = ?)`);
      for (const z of st.all(wurzel, davor, davor) as { sha: string }[]) da.add(z.sha);
    } catch (e) { if (!leerOk) throw e; } finally { db?.close(); }
    return { da, weg };
  }

  /** The track shas of one root: `da` has a reachable file under the root, `weg` only files that are not reachable. Opened read-only; `leerOk`: an absent or
   *  empty library file (before the first scan) is an empty answer instead of an error. */
  private lies(pfad: string, leerOk: boolean): { da: Set<string>; weg: Set<string> } {
    const da = new Set<string>(), weg = new Set<string>();
    let db: DatabaseSync;
    try { db = new DatabaseSync(this.o.db(), { readOnly: true }); } catch (e) { if (leerOk) return { da, weg }; throw e; }
    try {
      const host = (this.o.host ?? os.hostname)();
      const st = db.prepare(`SELECT f.inhalt_sha256 AS sha, MAX(f.erreichbar) AS da FROM fundort f
        JOIN aktuell a ON a.inhalt_sha256 = f.inhalt_sha256 AND a.feld = 'typ' AND a.wert = 'track'
        WHERE f.host = ? AND f.wurzel = ? GROUP BY f.inhalt_sha256`);
      for (const z of st.all(host, pfad) as { sha: string; da: number | null }[]) (z.da === 1 ? da : weg).add(z.sha);
    } catch (e) { if (!leerOk) throw e; } finally { db.close(); }
    return { da, weg };
  }
}

/** The queue seam of the page server: `python -m vorbereitung auftrag --prioritaet ordner --sha-datei <file> [--db <library>] [--quellen <file>]` (one sha
 *  per line in a private temp file). The command checks every track against the exclusion rules and prints the counts as one JSON line: the seam answers
 *  `{auftrag, ausgeschlossen}` from it, or just the number it handed over when the command printed nothing readable. Rejects with the last stderr line when
 *  the command fails (also when the media library or its rules cannot be read: then nothing is queued). */
export function auftragPerCli(o: { python: string; cwd: string; env?: NodeJS.ProcessEnv; fristMs?: number; db?: () => string; quellen?: () => string }):
  (shas: string[]) => Promise<AuftragErgebnis> {
  return async (shas) => {
    const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'vorbereitung-sha-'));   // 0700
    const datei = path.join(ordner, 'sha.txt');
    try {
      fs.writeFileSync(datei, `${shas.join('\n')}\n`, { mode: 0o600 });
      const aus = await new Promise<string>((ok, nein) => {
        const k = spawn(o.python, ['-m', 'vorbereitung', 'auftrag', '--prioritaet', 'ordner', '--sha-datei', datei,
          ...(o.db ? ['--db', o.db()] : []), ...(o.quellen ? ['--quellen', o.quellen()] : [])],
          { cwd: o.cwd, env: { ...process.env, ...(o.env ?? {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
        let fehl = '', ausgabe = '';
        k.stdout.on('data', (d) => { ausgabe += d; });
        const uhr = setTimeout(() => k.kill('SIGKILL'), o.fristMs ?? 60_000);
        k.stderr.on('data', (d) => { fehl += d; });
        k.on('error', (e) => { clearTimeout(uhr); nein(e); });
        k.on('close', (rc) => {
          clearTimeout(uhr);
          if (rc === 0) return ok(ausgabe);
          nein(new Error(fehl.trim().split('\n').pop() || `exit ${rc}`));
        });
      });
      try {
        const z = JSON.parse(aus.trim().split('\n').pop() ?? '') as { angefragt?: unknown; ausgeschlossen?: unknown };
        if (typeof z.angefragt === 'number') return { auftrag: z.angefragt, ausgeschlossen: typeof z.ausgeschlossen === 'number' ? z.ausgeschlossen : 0 };
      } catch { /* an older or silent command: the count we handed over */ }
      return shas.length;
    } finally { fs.rmSync(ordner, { recursive: true, force: true }); }
  };
}

/** The `FremdBau` of the page server: the live studio builds with the checkout when it is there (as before); a test instance only when its library file
 *  lies below its own `/dev/shm/cypherdj-<i>/` folder, so an instance can never scan into the live library. */
export function fremdBauFuer(o: { inst: string; projekt: string; db: string; wurzel: () => string; quellen: () => string }): FremdBau | undefined {
  const python = path.join(o.projekt, '.venv', 'bin', 'python');
  if (!fs.existsSync(python)) return undefined;
  if (o.inst !== '' && !path.resolve(o.db).startsWith(`/dev/shm/cypherdj-${o.inst}/`)) return undefined;
  return { python, cwd: o.projekt, db: o.db, wurzel: o.wurzel, quellen: o.quellen };
}
