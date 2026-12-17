// The guided first start (settings plan task 12, spec section 7): when the guide shows, the closing run (djk-starter, then djk-doctor) and the marker.
// The marker `erststart.json` lies next to the umgebung.env in use. It is written when the guide ends, is skipped, or silently when the install already holds
// a music source. This file runs no process of its own choice: the runner is injected (tests use a stub; the real one is `echterErststartLauf`).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type Fuehrung = 'zeigen' | 'still_markieren' | 'nein';
export type Schritt = 'starter' | 'doctor';
export type ErststartGrund = 'abschluss' | 'uebersprungen' | 'vorhanden';
export type LaufErgebnis = { code: number; aus: string; zeit?: boolean };
/** Runs one command; `frist` is the time cap in ms. */
export type ErststartLauf = (cmd: string[], env: Record<string, string>, frist: number) => Promise<LaufErgebnis>;
export type Ereignis = { schritt: Schritt; art: 'beginn' | 'zeile' | 'ende'; zeile: string; code?: number };

export const STARTER_FRIST_MS = 300_000;
export const DOCTOR_FRIST_MS = 90_000;
const KEIN_START = 127;
const ZEIT_UM = 124;

/** The umgebung.env in use: the page's `CYPHERDJ_UMGEBUNG`, else the instance's own file, else the owner's (the rule djk-start uses; a page started by hand
 *  or by an old unit without the variable lands on the owner's file, which is the right one for the main instance). */
export function umgebungsDateiVorgabe(a: { umgebung?: string | undefined; instanz: string; konfigWurzel: string }): string {
  if (a.umgebung) return a.umgebung;
  return a.instanz ? path.join(a.konfigWurzel, 'cypherdj', `instanz-${a.instanz}`, 'umgebung.env') : path.join(a.konfigWurzel, 'cypherdj', 'umgebung.env');
}
/** The marker lies next to the umgebung.env in use. */
export const erststartDateiFuer = (umgebungsDatei: string): string => path.join(path.dirname(umgebungsDatei), 'erststart.json');

export function brauchtFuehrung(a: { erststartDatei: string; quellenHatMusik: boolean }): Fuehrung {
  if (fs.existsSync(a.erststartDatei)) return 'nein';
  return a.quellenHatMusik ? 'still_markieren' : 'zeigen';
}

/** Writes the marker: temp file in the same folder, then rename. */
export function markiere(erststartDatei: string, grund: ErststartGrund = 'abschluss'): void {
  const ordner = path.dirname(erststartDatei);
  fs.mkdirSync(ordner, { recursive: true });
  const tmp = path.join(ordner, `.erststart.json.${process.pid}.tmp`);
  fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, zeit: new Date().toISOString(), grund })}\n`);
  fs.renameSync(tmp, erststartDatei);
}

export const echterErststartLauf: ErststartLauf = (cmd, env, frist) => new Promise((ok) => {
  const basis: Record<string, string> = {};
  for (const n of ['PATH', 'HOME', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']) { const v = process.env[n]; if (v !== undefined) basis[n] = v; }
  execFile(cmd[0], cmd.slice(1), { env: { ...basis, ...env }, timeout: frist, killSignal: 'SIGKILL', maxBuffer: 4 << 20 }, (err, aus, fehlerAus) => {
    const gekillt = Boolean(err && (err as { killed?: boolean }).killed);
    const roh = (err as { code?: unknown } | null)?.code;
    ok({ code: !err ? 0 : gekillt ? ZEIT_UM : typeof roh === 'number' ? roh : KEIN_START, aus: `${aus}${fehlerAus}`, ...(gekillt ? { zeit: true } : {}) });
  });
});

/** Starter first (never overwrites), then the doctor. Events: beginn, one `zeile` per output line, ende with the exit code. */
export async function* fuehreAbschluss(lauf: ErststartLauf, instanz: string, o: { djk: string; umgebung: string; umwelt?: Record<string, string> }): AsyncGenerator<Ereignis> {
  // The tools get the environment of the instance the page resolved (o.umwelt: its own folders for the catalogue, the sources and the home), the instance
  // letter and the settings file. Without it djk-starter would fall back to the owner's places (acceptance run 2026-12-14, F3).
  const env: Record<string, string> = { ...(o.umwelt ?? {}), ...(instanz ? { CYPHERDJ_INSTANZ: instanz } : {}), CYPHERDJ_UMGEBUNG: o.umgebung };
  const plan: [Schritt, string, number][] = [['starter', 'djk-starter', STARTER_FRIST_MS], ['doctor', 'djk-doctor', DOCTOR_FRIST_MS]];
  for (const [schritt, programm, frist] of plan) {
    yield { schritt, art: 'beginn', zeile: '' };
    const cmd = [path.join(o.djk, 'start', programm), ...(instanz ? ['--instanz', instanz] : [])];
    let r: LaufErgebnis;
    try { r = await lauf(cmd, env, frist); }
    catch (e) { r = { code: KEIN_START, aus: `${programm} could not run: ${(e as Error)?.message ?? String(e)}\n` }; }
    for (const zeile of r.aus.split('\n').map((z) => z.trimEnd()).filter((z) => z !== '')) yield { schritt, art: 'zeile', zeile };
    if (r.zeit) yield { schritt, art: 'zeile', zeile: `${programm} did not finish within ${Math.round(frist / 1000)} s` };
    yield { schritt, art: 'ende', zeile: '', code: r.code };
  }
}

export interface ErststartStand {
  phase: 'leer' | 'laeuft' | 'fertig'; schritt: Schritt | null; zeilen: { schritt: Schritt; zeile: string }[]; probleme: string[]; fertig: boolean;
  codes: Partial<Record<Schritt, number>>;
}
export interface ErststartOptionen {
  erststartDatei: string; umgebung: string; instanz: string; djk: string;
  quellen: () => Promise<{ wurzeln: { art: string }[] }>;
  lauf: ErststartLauf;
  /** the resolved home folder the guide shows */
  heim: () => string;
  /** the environment of the instance for the tools (empty for the owner's instance) */
  umwelt?: () => Record<string, string>;
  /** a test instance's own home folder, created (mode 0700, with the home marker) when the guide shows; null for the owner's instance */
  instanzHeim?: string | null;
}
/** The home folder the guide shows: an instance's own folder, else the settings value, else the default with its placeholders resolved (`vorgabe_anzeige`,
 *  as GET /einstellungen gives it). */
export function heimAnzeige(eintrag: { wert?: string | null; vorgabe_anzeige?: unknown } | undefined, instanzHeim: string | null | undefined): string {
  if (instanzHeim) return instanzHeim;
  return String(eintrag?.wert ?? eintrag?.vorgabe_anzeige ?? '');
}

/** The environment a tool of the guide gets: the page's CYPHERDJ_* variables, for an instance on top of that its own folders (`instanzUmwelt`, the home always the instance's). */
export function werkzeugUmwelt(seite: NodeJS.ProcessEnv, instanzUmwelt: Record<string, string> | undefined): Record<string, string> {
  const aus: Record<string, string> = { ...(instanzUmwelt ?? {}) };
  for (const [k, v] of Object.entries(seite)) if (k.startsWith('CYPHERDJ_') && v !== undefined && !(k === 'CYPHERDJ_HEIM' && instanzUmwelt?.CYPHERDJ_HEIM)) aus[k] = v;
  return aus;
}

/** Creates a test instance's home folder with the marker the home guard asks for (djk-umzug MARKER), mode 0700. Never called for the owner's instance. */
export function legeInstanzHeimAn(ordner: string): void {
  fs.mkdirSync(ordner, { recursive: true, mode: 0o700 });
  const marke = path.join(ordner, '.cypherdj-heim');
  if (!fs.existsSync(marke)) fs.writeFileSync(marke, 'cypherdj home, written by the first start guide\n', { mode: 0o600 });
}

export class ErststartFehler extends Error {
  code: number; grund: string;
  constructor(code: number, grund: string, text: string) { super(text); this.code = code; this.grund = grund; }
}

export class ErststartDienst {
  private readonly o: ErststartOptionen;
  private s: ErststartStand = { phase: 'leer', schritt: null, zeilen: [], probleme: [], fertig: false, codes: {} };
  constructor(o: ErststartOptionen) { this.o = o; }

  /** What GET /einstellungen/erststart answers. A read has no side effect: a music source with no marker means no guide, and no marker is written
   *  (the marker is written when the guide ends or is skipped). Unreadable sources: no guide. */
  async pruefe(): Promise<{ zeigen: boolean; testinstanz: boolean; heim: string }> {
    let hat: boolean;
    try { hat = (await this.o.quellen()).wurzeln.some((w) => w.art === 'track'); }
    catch { return { zeigen: false, testinstanz: this.o.instanz !== '', heim: this.o.heim() }; }
    const f = brauchtFuehrung({ erststartDatei: this.o.erststartDatei, quellenHatMusik: hat });
    // /quellen/dazu of step 1 needs the instance's home before the closing run starts: F1
    if (f === 'zeigen' && this.o.instanz !== '' && this.o.instanzHeim) legeInstanzHeimAn(this.o.instanzHeim);
    return { zeigen: f === 'zeigen', testinstanz: this.o.instanz !== '', heim: this.o.heim() };
  }

  ueberspringen(): void { markiere(this.o.erststartDatei, 'uebersprungen'); }

  stand(): ErststartStand { return { ...this.s, zeilen: [...this.s.zeilen], probleme: [...this.s.probleme], codes: { ...this.s.codes } }; }

  /** Starts the closing run in the background; the page polls `stand()`. */
  starte(): void {
    if (this.s.phase === 'laeuft') throw new ErststartFehler(409, 'erststart_laeuft', 'the closing run is already going');
    this.s = { phase: 'laeuft', schritt: 'starter', zeilen: [], probleme: [], fertig: false, codes: {} };
    void this.fahre();
  }

  private async fahre(): Promise<void> {
    try {
      for await (const e of fuehreAbschluss(this.o.lauf, this.o.instanz, { djk: this.o.djk, umgebung: this.o.umgebung, umwelt: this.o.umwelt?.() })) {
        if (e.art === 'beginn') this.s.schritt = e.schritt;
        else if (e.art === 'zeile') {
          this.s.zeilen.push({ schritt: e.schritt, zeile: e.zeile });
          if (e.schritt === 'doctor' && e.zeile.startsWith('[PROBLEM]')) this.s.probleme.push(e.zeile);
          else if (/could not run|did not finish/.test(e.zeile)) this.s.probleme.push(e.zeile);
        } else {
          this.s.codes[e.schritt] = e.code ?? 0;
          // the starter's exit 4 means "done with skipped steps" (named in its output), not a failure
          if (e.schritt === 'starter' && e.code !== 0 && e.code !== 4 && !this.s.probleme.length) this.s.probleme.push(`djk-starter failed (exit ${e.code})`);
        }
      }
    } finally {
      try { markiere(this.o.erststartDatei, 'abschluss'); } catch (err) { this.s.probleme.push(`the marker could not be written: ${(err as Error).message}`); }
      this.s.phase = 'fertig'; this.s.schritt = null; this.s.fertig = true;
    }
  }
}
