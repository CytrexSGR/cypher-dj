// The settings service of the page server (settings plan task 7, spec section 5): reads every registry entry from the files it lives in,
// judges precedence (caller environment > file > default), writes one entry at a time (validated, line based, atomic, one queue) and
// performs the restart the pending changes need. No HTTP here: areas/einstellungen/area.ts maps it to routes.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eintragVon, type Eintrag } from './register.ts';
import { liesEnv, setzeEnv, WertFehler } from './lines_env.ts';
import { liesToml, setzeToml } from './lines_toml.ts';
import { pruefeWert, schreibeAtomar, tomlWert, type Umwelt } from './pruefen.ts';

type UnitStand = { an: boolean | null; fehler: string | null };

export type Ausstehend = 'neustart_seite' | 'neustart_studio';
export interface EinstellungSicht extends Eintrag {
  wert: string | null;
  quelle: 'vorgabe' | 'datei' | 'umgebung';
  gesperrt: string | null;
  ausstehend: Ausstehend | null;
  fehler: string | null;
  /** `vorgabe` with {HOME}, {KONFIG}, {HEIM} resolved for this instance (what the page shows as the default); `vorgabe` itself stays raw */
  vorgabe_anzeige: Eintrag['vorgabe'];
}
/** What the unit of the last studio restart left in anwenden.ergebnis: exit codes of djk-stop and djk-start (null: not run), time, last output lines. */
export interface LetztesAnwenden { stop: number | null; start: number | null; zeit: string; ausgabe: string[] }
export type AusfuehrErgebnis = { code: number; aus: string };
export type Ausfuehren = (cmd: string[], env: Record<string, string>) => Promise<AusfuehrErgebnis>;
export interface DienstOptionen {
  register: Eintrag[];
  umgebungsDatei: string;
  kernToml: string;
  leitstandToml: string;
  /** werkstatt.toml of the workshop tools; without it the file lies next to kern.toml */
  werkstattToml?: string;
  startEnv: string;
  beiStart: string;
  seitenUmwelt: NodeJS.ProcessEnv;
  kernProgramm: string;
  fuehreAus: Ausfuehren;
  klingt: () => boolean;
  instanz: string;
  djk: string;
  home?: string;
  /** names of the real audio outputs `audio.master` may name (the silent sink is always allowed) */
  senken?: () => string[] | Promise<string[]>;
  /** The values `audio.cue` accepts beside "off" (sink names and `<sink>:rear`). */
  headphones?: () => string[] | Promise<string[]>;
}

/** `code` is the HTTP status, `grund` the reason of the answer (http/reasons.ts), `detail` the specific cause. */
export class EinstellungFehler extends Error {
  code: number;
  grund: string;
  detail?: string;
  constructor(code: number, grund: string, detail?: string) {
    super(detail ? `${grund}: ${detail}` : grund);
    this.code = code;
    this.grund = grund;
    this.detail = detail;
  }
}

/** Runs a program and gathers stdout and stderr. The unit started by systemd-run gets nothing of this process: `env` is only what the client
 *  itself needs to find the user manager plus the names it is given. */
export const echteAusfuehrung: Ausfuehren = (cmd, env) => new Promise((ok) => {
  const basis: Record<string, string> = {};
  for (const n of ['PATH', 'HOME', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']) { const v = process.env[n]; if (v !== undefined) basis[n] = v; }
  execFile(cmd[0], cmd.slice(1), { env: { ...basis, ...env }, timeout: 30000, maxBuffer: 1 << 20 }, (err, aus, fehlerAus) => {
    const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0;
    ok({ code, aus: `${aus}${fehlerAus}${err && code === 1 && !aus && !fehlerAus ? err.message : ''}` });
  });
});

const lesen = (p: string): string => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const vorgabeText = (v: Eintrag['vorgabe']): string | null => (v === null ? null : typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;
const unquote = (s: string): string => s.replace(/'\\''/g, "'");
const NUR_MENSCH_TYPEN = ['programm', 'geheim', 'senke', 'headphones'];

/** Raw words of a `printf %q` argument list (what start.env keeps in ARGS=( ... )): split at unescaped blanks outside quotes, text kept as it is. */
export function rohWoerter(text: string): string[] {
  const aus: string[] = [];
  let akt = '', offen = false, i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\' && i + 1 < text.length) { akt += c + text[i + 1]; offen = true; i += 2; continue; }
    if (c === "'" || (c === '$' && text[i + 1] === "'")) {
      const von = c === '$' ? i + 2 : i + 1;
      let j = von;
      while (j < text.length && text[j] !== "'") j += c === '$' && text[j] === '\\' ? 2 : 1;
      akt += text.slice(i, j + 1); offen = true; i = j + 1; continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      akt += text.slice(i, j + 1); offen = true; i = j + 1; continue;
    }
    if (c === ' ' || c === '\t' || c === '\n') { if (offen) { aus.push(akt); akt = ''; offen = false; } i++; continue; }
    akt += c; offen = true; i++;
  }
  if (offen) aus.push(akt);
  return aus;
}

export class EinstellungenDienst {
  private readonly o: DienstOptionen;
  private kette: Promise<unknown> = Promise.resolve();
  /** The umgebung.env as it was when this page process started: what its EnvironmentFile gave it. "Pending" for a page reader and the
   *  lock of a page that djk-start did not start are judged against this, never against a later state of the file or of bei_start. */
  private readonly seitenStart: Map<string, string>;
  /** `systemctl --user is-enabled` answers by unit, filled by aktualisiere() (the question is asynchronous, liste() is not). Unknown before the first call. */
  private readonly units = new Map<string, UnitStand>();
  constructor(opt: DienstOptionen) { this.o = opt; this.seitenStart = liesEnv(lesen(opt.umgebungsDatei)); }

  private seriell<T>(f: () => Promise<T>): Promise<T> {
    const p = this.kette.then(f);
    this.kette = p.catch(() => undefined);
    return p;
  }

  private sfx(): string { return this.o.instanz ? `-${this.o.instanz}` : ''; }
  private home(): string { return this.o.home ?? os.homedir(); }

  private startText(): string { return lesen(this.o.startEnv); }
  private startNamen(text: string, zeile: string): Set<string> {
    const m = new RegExp(`^${zeile}='([^']*)'`, 'm').exec(text);
    return new Set((m?.[1] ?? '').split(/\s+/).filter(Boolean));
  }
  /** One `NAME='value'` line of start.env (single quotes closed as '\''), undefined when absent. */
  private startZeile(text: string, name: string): string | undefined {
    const m = new RegExp(`^${name}='((?:[^']|'\\\\'')*)'$`, 'm').exec(text);
    return m ? unquote(m[1]) : undefined;
  }
  /** The files this start read (djk-start records $KK and $LK); the defaults of the options when the start did not say. */
  private kernDatei(text = this.startText()): string { return this.startZeile(text, 'KERN_KONFIG') || this.o.kernToml; }
  private werkDatei(): string { return this.o.werkstattToml ?? path.join(path.dirname(this.o.kernToml), 'werkstatt.toml'); }
  private leitDatei(text = this.startText()): string { return this.startZeile(text, 'LEITSTAND_KONFIG') || this.o.leitstandToml; }
  /** Caller values djk-start kept (`ENV_<name>='...'`: the CYPHERDJ_* names the caller set, and its PATH); the restart hands them to the unit. */
  private startUmwelt(text: string): Record<string, string> {
    const aus: Record<string, string> = {};
    for (const m of text.matchAll(/^ENV_([A-Za-z_][A-Za-z0-9_]*)='((?:[^']|'\\'')*)'$/gm)) aus[m[1]] = unquote(m[2]);
    return aus;
  }
  private ergebnisDatei(): string { return path.join(path.dirname(this.o.startEnv), 'anwenden.ergebnis'); }

  /** The outcome the transient unit of the last studio restart wrote, or null (no restart yet, or the file is unreadable). */
  letztesAnwenden(): LetztesAnwenden | null {
    const t = lesen(this.ergebnisDatei());
    if (!t) return null;
    const [kopf, ...rest] = t.split('\n---\n');
    const f = (n: string): string | undefined => new RegExp(`^${n}=(.*)$`, 'm').exec(kopf)?.[1];
    const zahl = (v: string | undefined): number | null => (v !== undefined && /^\d+$/.test(v) ? Number(v) : null);
    return { stop: zahl(f('stop')), start: zahl(f('start')), zeit: f('zeit') ?? '', ausgabe: rest.join('\n---\n').split('\n').filter((z) => z !== '') };
  }

  private umwelt(env: Map<string, string>, senken: string[], headphones: string[] = []): Umwelt {
    const home = this.home();
    const heim = this.o.seitenUmwelt.CYPHERDJ_HEIM ?? env.get('CYPHERDJ_HEIM') ?? path.join(home, 'cypherdj');
    return { home, heim, konfig: path.dirname(this.o.umgebungsDatei), senken, headphones };
  }

  private sichtVon(e: Eintrag, z: Zustand): EinstellungSicht {
    const s = e.speicher;
    let unitFehler: string | null = null;
    let datei: string | undefined, gesperrt: string | null = null, ausstehend: Ausstehend | null = null, umgebungsWert: string | undefined;
    if (s.art === 'env') {
      datei = z.env.get(s.name);
      const pv = this.o.seitenUmwelt[s.name];
      // Locked is what a caller put above the file. With a start.env (the page was started by djk-start) that is exactly GESPERRT: the page env
      // alone proves nothing (it holds the file's own value after a restart, and the names the unit template injects). Without one, a page env
      // value counts when the file did not hold the same value at page startup.
      const fremd = !z.startDa && pv !== undefined && pv !== this.seitenStart.get(s.name);
      if (z.start.has(s.name) || fremd) { gesperrt = 'set by the environment the studio or the page was started from; remove it there to change it here'; umgebungsWert = pv ?? z.startUmwelt[s.name]; }
      // The unit template writes `Environment=NAME=..` before `EnvironmentFile=`; systemd lets the file win over Environment= (settings from
      // the file override those made with Environment=), so a file line beats the injected value: never locked, the injected value is what applies
      // while the file has no line.
      if (!gesperrt && datei === undefined && z.eingespeist.has(s.name) && pv !== undefined) umgebungsWert = pv;
      if (!gesperrt && e.wirkung !== 'sofort') {
        if (e.leser.includes('start') || e.leser.includes('kern')) { if (z.bei.da && datei !== z.bei.env.get(s.name)) ausstehend = e.wirkung; }
        else if (datei !== this.seitenStart.get(s.name)) ausstehend = e.wirkung;
      }
    } else if (s.art === 'toml') {
      const f = s.datei === 'kern.toml' ? z.kern : s.datei === 'werkstatt.toml' ? z.werk : z.leit;
      datei = f.get(s.schluessel);
      if (e.typ === 'schalter' && datei !== undefined) datei = datei === 'true' ? '1' : datei === 'false' ? '0' : datei;
      const b = s.datei === 'kern.toml' ? z.bei.kern : z.bei.leit;
      const bw = b.get(s.schluessel);
      // werkstatt.toml is read by the workshop tools when they run: no restart of the studio is ever pending for it
      if (s.datei !== 'werkstatt.toml' && z.bei.da && e.wirkung !== 'sofort' && f.get(s.schluessel) !== bw) ausstehend = e.wirkung;
    }
    else if (s.art === 'systemd_enable') {
      const u = this.units.get(s.unit);
      if (u?.an != null) datei = u.an ? '1' : '0';
      if (u?.fehler) unitFehler = u.fehler;
      // a test instance has no unit of its own: the value is the owner studio's, shown read-only
      if (this.o.instanz) gesperrt = 'the unit belongs to the main studio: a test instance shows it read-only';
    }
    const quelle: EinstellungSicht['quelle'] = s.art === 'systemd_enable' ? (datei === '1' ? 'datei' : 'vorgabe') : gesperrt ? 'umgebung' : datei !== undefined ? 'datei' : 'vorgabe';
    const wert = s.art === 'systemd_enable' ? (datei ?? null) : gesperrt ? (umgebungsWert ?? datei ?? vorgabeText(e.vorgabe)) : (datei ?? umgebungsWert ?? vorgabeText(e.vorgabe));
    let fehler: string | null = unitFehler;
    if (wert !== null && wert !== undefined && e.typ !== 'senke' && e.typ !== 'headphones' && e.typ !== 'geheim' && (s.art === 'env' || s.art === 'toml')) {
      const r = pruefeWert(e, wert, this.umwelt(z.env, []));
      if (r.ok === false) fehler = r.detail;
    }
    return { ...e, wert: e.typ === 'geheim' && wert !== null && wert !== undefined ? '(set)' : (wert ?? null), quelle, gesperrt, ausstehend, fehler,
      vorgabe_anzeige: typeof e.vorgabe === 'string' ? this.loese(e.vorgabe, z.heim) : e.vorgabe };
  }

  private zustand(): Zustand {
    const da = fs.existsSync(this.o.beiStart), st = this.startText();
    const z: Zustand = {
      env: liesEnv(lesen(this.o.umgebungsDatei)), kern: liesToml(lesen(this.kernDatei(st))), leit: liesToml(lesen(this.leitDatei(st))), werk: liesToml(lesen(this.werkDatei())),
      startDa: st !== '', start: this.startNamen(st, 'GESPERRT'), eingespeist: this.startNamen(st, 'EINGESPEIST'), startUmwelt: this.startUmwelt(st), heim: '',
      bei: { da, env: liesEnv(lesen(path.join(this.o.beiStart, 'umgebung.env'))), kern: liesToml(lesen(path.join(this.o.beiStart, 'kern.toml'))), leit: liesToml(lesen(path.join(this.o.beiStart, 'leitstand.toml'))) },
    };
    z.heim = this.heimWert(z);
    return z;
  }

  private loese(s: string, heim: string): string {
    return s.replaceAll('{HOME}', this.home()).replaceAll('{KONFIG}', path.dirname(this.o.umgebungsDatei)).replaceAll('{HEIM}', heim);
  }
  /** The effective home folder (orte.heim): caller value, else the file, else the default, placeholders resolved. */
  private heimWert(z: Zustand): string {
    const e = eintragVon(this.o.register, 'orte.heim');
    const name = e?.speicher.art === 'env' ? e.speicher.name : 'CYPHERDJ_HEIM';
    const roh = (z.start.has(name) || (!z.startDa && this.o.seitenUmwelt[name] !== undefined && this.o.seitenUmwelt[name] !== this.seitenStart.get(name)) ? this.o.seitenUmwelt[name] : undefined)
      ?? z.env.get(name) ?? (typeof e?.vorgabe === 'string' ? e.vorgabe : '{HOME}/cypherdj');
    return roh.replaceAll('{HOME}', this.home()).replaceAll('{KONFIG}', path.dirname(this.o.umgebungsDatei));
  }

  /** Asks systemd for every unit a `systemd_enable` entry names (through the injected runner). */
  async aktualisiere(): Promise<void> {
    const namen = new Set<string>();
    for (const e of this.o.register) if (e.speicher.art === 'systemd_enable') namen.add(e.speicher.unit);
    for (const u of namen) this.units.set(u, await this.unitFrage(u));
  }
  private async unitFrage(unit: string): Promise<UnitStand> {
    let r: AusfuehrErgebnis;
    try { r = await this.o.fuehreAus(['systemctl', '--user', 'is-enabled', unit], {}); } catch (err) { return { an: null, fehler: (err as Error).message }; }
    const wort = r.aus.trim().split('\n')[0].trim();
    if (['enabled', 'enabled-runtime'].includes(wort)) return { an: true, fehler: null };
    // not enabled: disabled, static (no [Install]), masked, or no such unit file (the words differ by systemd version; the exit code is not enough)
    if (['disabled', 'static', 'indirect', 'generated', 'masked', 'masked-runtime', 'not-found', 'linked', 'linked-runtime', 'alias'].includes(wort) || /No such file|not found|does not exist/i.test(r.aus)) return { an: false, fehler: null };
    return { an: null, fehler: r.aus.trim() || `systemctl answered with exit ${r.code}` };
  }

  /** Every entry that is not `intern`, with its current value and state. */
  liste(): EinstellungSicht[] {
    const z = this.zustand();
    return this.o.register.filter((e) => e.sicht !== 'intern').map((e) => this.sichtVon(e, z));
  }

  setze(id: string, roh: unknown, wer: string): Promise<EinstellungSicht> {
    return this.seriell(() => this.setzeEinzeln(id, roh, wer));
  }

  private async setzeEinzeln(id: string, roh: unknown, wer: string): Promise<EinstellungSicht> {
    const e = eintragVon(this.o.register, id);
    if (!e || e.sicht === 'intern') throw new EinstellungFehler(404, 'unbekannt');
    if (wer !== 'andreas' && (e.sicht !== 'nutzer' || NUR_MENSCH_TYPEN.includes(e.typ) || e.gruppe === 'zugriff')) throw new EinstellungFehler(403, 'nur_mensch');
    const s = e.speicher;
    if (s.art !== 'env' && s.art !== 'toml' && s.art !== 'systemd_enable') throw new EinstellungFehler(400, 'ungueltig', `${id} is not stored in a settings file`);
    const z = this.zustand();
    if (s.art === 'env') {
      const g = this.sichtVon(e, z).gesperrt;
      if (g) throw new EinstellungFehler(409, 'gesperrt', `${s.name}: ${g}`);
    }
    if (s.art === 'systemd_enable') {
      if (this.o.instanz) throw new EinstellungFehler(409, 'gesperrt', `${s.unit}: the unit belongs to the main studio: a test instance shows it read-only`);
    }
    let wert: string | null = null;
    if (roh !== null) {
      const senken = e.typ === 'senke' && this.o.senken ? await this.o.senken() : [];
      const headphones = e.typ === 'headphones' && this.o.headphones ? await this.o.headphones() : [];
      const r = pruefeWert(e, roh, this.umwelt(z.env, senken, headphones));
      if (r.ok === false) throw new EinstellungFehler(400, r.grund, r.detail);
      wert = r.wert;
    }
    if (s.art === 'systemd_enable') {
      // no --now: the unit starts or stays down at the next login, nothing running is touched. A reset is the default: not enabled.
      const r = await this.o.fuehreAus(['systemctl', '--user', wert === '1' ? 'enable' : 'disable', s.unit], {});
      if (r.code !== 0) throw new EinstellungFehler(500, 'systemd_fehlgeschlagen', r.aus.trim());
      this.units.set(s.unit, await this.unitFrage(s.unit));
      return this.sichtVon(e, this.zustand());
    }
    if (s.art === 'env' && s.name === 'CYPHERDJ_HEIM' && wert !== null && !this.o.instanz) await this.heimVorbereiten(wert);
    try {
      if (s.art === 'env') {
        this.ordnerAnlegen(this.o.umgebungsDatei);
        await schreibeAtomar(this.o.umgebungsDatei, setzeEnv(lesen(this.o.umgebungsDatei), s.name, wert));
      } else {
        const ziel = s.datei === 'kern.toml' ? this.kernDatei() : s.datei === 'werkstatt.toml' ? this.werkDatei() : this.leitDatei();
        const neu = setzeToml(lesen(ziel), s.schluessel, wert === null ? null : tomlWert(e, wert));
        if (s.datei === 'kern.toml') await this.kernPruefen(neu);
        this.ordnerAnlegen(ziel);
        await schreibeAtomar(ziel, neu);
      }
    } catch (err) {
      if (err instanceof WertFehler) throw new EinstellungFehler(400, err.grund, err.message);
      throw err;
    }
    return this.sichtVon(e, this.zustand());
  }

  /** A new home of the main studio: djk-umzug writes its marker (and refuses an unmounted disk), without which the next start refuses the folder. The
   *  source list goes along when the new home has none: step 1 of the first-start guide wrote it into the home this page runs with. */
  private async heimVorbereiten(neu: string): Promise<void> {
    const r = await this.o.fuehreAus([path.join(this.o.djk, 'start', 'djk-umzug'), 'heim-anlegen'], { CYPHERDJ_HEIM: neu });
    if (r.code !== 0) {
      let text = r.aus.trim();
      try { text = String((JSON.parse(text) as { grund?: unknown }).grund ?? text); } catch { /* not its report: the output as it is */ }
      throw new EinstellungFehler(400, 'ungueltig', text);
    }
    const alt = this.o.seitenUmwelt.CYPHERDJ_HEIM || path.join(this.home(), 'cypherdj');
    const von = path.join(alt, 'quellen.toml'), nach = path.join(neu, 'quellen.toml');
    if (fs.existsSync(von) && !fs.existsSync(nach)) fs.copyFileSync(von, nach);
  }

  /** A folder of a test instance's settings that does not exist yet is made private (0700), like djk-start makes it; schreibeAtomar only makes folders. */
  private ordnerAnlegen(datei: string): void {
    const d = path.dirname(datei);
    if (!this.o.instanz || fs.existsSync(d)) return;
    fs.mkdirSync(path.dirname(d), { recursive: true });
    fs.mkdirSync(d, { mode: 0o700 });
  }

  /** The core judges the whole candidate file (cross-field rules); the real file stays as it is until this passes. */
  private async kernPruefen(text: string): Promise<void> {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kern-konfig-'));
    try {
      const kand = path.join(tmp, 'kern.toml');
      fs.writeFileSync(kand, text, { mode: 0o600 });
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(this.o.seitenUmwelt)) if (v !== undefined && k !== 'CYPHERDJ_INSTANZ') env[k] = v;
      let r: AusfuehrErgebnis;
      try { r = await this.o.fuehreAus([this.o.kernProgramm, '--konfig-pruefen', kand], env); }
      catch (err) { throw new EinstellungFehler(400, 'kern_konfig_abgelehnt', `the core could not be asked: ${(err as Error).message}`); }
      if (r.code !== 0) throw new EinstellungFehler(400, 'kern_konfig_abgelehnt', r.aus.trim() || `the core refused the file (exit ${r.code})`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  /** Pending restarts by kind (what GET /einstellungen reports next to the entries). */
  ausstehend(): { neustart_seite: string[]; neustart_studio: string[] } {
    const a = { neustart_seite: [] as string[], neustart_studio: [] as string[] };
    for (const x of this.liste()) if (x.ausstehend) a[x.ausstehend].push(x.id);
    return a;
  }

  anwenden(): Promise<{ seite: boolean; studio: boolean; unit?: string }> {
    return this.seriell(() => this.anwendenEinzeln());
  }

  private async anwendenEinzeln(): Promise<{ seite: boolean; studio: boolean; unit?: string }> {
    const a = this.ausstehend();
    const studio = a.neustart_studio.length > 0, seite = a.neustart_seite.length > 0;
    if (!studio && !seite) return { seite: false, studio: false };
    if (this.o.klingt()) throw new EinstellungFehler(409, 'musik_laeuft');
    if (!studio) {
      const r = await this.o.fuehreAus(['systemctl', '--user', '--no-block', 'restart', `cypherdj-oberflaeche${this.sfx()}.service`], {});
      if (r.code !== 0) throw new EinstellungFehler(500, 'anwenden_fehlgeschlagen', r.aus.trim());
      return { seite: true, studio: false };
    }
    const st = this.startText();
    const m = /^ARGS=\((.*)\)\s*$/m.exec(st);   // one line: printf %q escapes line breaks
    if (!m) throw new EinstellungFehler(409, 'start_stand_fehlt');
    let woerter = rohWoerter(m[1]);
    const master = a.neustart_studio.includes('audio.master');
    if (master) {
      const neu: string[] = [];
      for (let i = 0; i < woerter.length; i++) {
        if (woerter[i] === '--master') { i++; continue; }
        if (woerter[i].startsWith('--master=')) continue;
        neu.push(woerter[i]);
      }
      woerter = neu;
      // Choosing a real output on the page is the explicit consent djk-start asks for (spec section 6); without it djk-start refuses with 3.
      const gewaehlt = this.liste().find((x) => x.id === 'audio.master')?.wert;
      if (gewaehlt && gewaehlt !== 'cypher_stumm' && !woerter.includes('--ton-frei')) woerter.push('--ton-frei');
    }
    if (a.neustart_studio.includes('audio.cue')) {
      // the headphones chosen on the page replace what the arguments said: --cue-auto reads the setting (or takes the automatic)
      const neu: string[] = [];
      for (let i = 0; i < woerter.length; i++) {
        if (woerter[i] === '--cue') { i++; continue; }
        if (woerter[i].startsWith('--cue=') || woerter[i] === '--ohne-cue' || woerter[i] === '--cue-auto') continue;
        neu.push(woerter[i]);
      }
      woerter = [...neu, '--cue-auto'];
      const gewaehlt = this.liste().find((x) => x.id === 'audio.cue')?.wert;
      if (gewaehlt && gewaehlt !== 'off' && !woerter.includes('--ton-frei')) woerter.push('--ton-frei');   // a real output, as for audio.master
    }
    // the start may have chosen its instance through the environment only: the arguments alone would restart the main studio
    if (this.o.instanz && !woerter.some((w) => w === '--instanz' || w.startsWith('--instanz='))) woerter.push('--instanz', this.o.instanz);
    const k = path.join(this.o.djk, 'start');
    const unit = `cypherdj-anwenden${this.sfx()}`;
    const e = quote(this.ergebnisDatei());
    // djk-stop, then djk-start only when it worked; both outputs go to a temp file whose tail and the exit codes are left in anwenden.ergebnis
    // (the unit has no terminal, the page reports the outcome after the restart). The exit of the unit is the failure of either.
    const skript = [
      `E=${e}; mkdir -p "$(dirname "$E")"; rm -f "$E"; L=$(mktemp)`,
      `${quote(path.join(k, 'djk-stop'))}${this.o.instanz ? ` --instanz ${this.o.instanz}` : ''} >"$L" 2>&1; s=$?`,
      `t=-; if [ "$s" = 0 ]; then ${quote(path.join(k, 'djk-start'))}${woerter.length ? ` ${woerter.join(' ')}` : ''} >>"$L" 2>&1; t=$?; fi`,
      `{ printf 'stop=%s\nstart=%s\nzeit=%s\n---\n' "$s" "$t" "$(date -Is)"; tail -n 8 "$L"; } >"$E.neu" && mv -f "$E.neu" "$E"`,
      `rm -f "$L"; [ "$s" = 0 ] && [ "$t" = 0 ]`,
    ].join('\n');
    // what the caller of djk-start put into its environment (names and PATH, kept in start.env) goes to the unit too: it is a fresh process of the user manager
    const umw = this.startUmwelt(st);
    const setenv = Object.entries(umw).filter(([n]) => n !== 'CYPHERDJ_UMGEBUNG').map(([n, v]) => `--setenv=${n}=${v}`);
    const r = await this.o.fuehreAus(['systemd-run', '--user', '--collect', `--unit=${unit}`, `--setenv=CYPHERDJ_UMGEBUNG=${this.o.umgebungsDatei}`, ...setenv, '/bin/bash', '-c', skript],
      { CYPHERDJ_UMGEBUNG: this.o.umgebungsDatei });
    if (r.code !== 0) throw new EinstellungFehler(500, 'anwenden_fehlgeschlagen', r.aus.trim());
    return { seite: false, studio: true, unit };
  }
}

interface Zustand {
  env: Map<string, string>; kern: Map<string, string>; leit: Map<string, string>; werk: Map<string, string>;
  startDa: boolean; start: Set<string>; eingespeist: Set<string>; startUmwelt: Record<string, string>; heim: string;
  bei: { da: boolean; env: Map<string, string>; kern: Map<string, string>; leit: Map<string, string> };
}
