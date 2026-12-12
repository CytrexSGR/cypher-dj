// Library preparation (library plan task 13): the area /vorbereitung. It shows what the runner (python -m vorbereitung lauf) does, starts and stops it,
// puts tracks into its queue and writes the one fact the runner cannot know: whether the studio sounds.
//   GET  /vorbereitung/stand   -> { ok, laeuft, verwaist?, lauf (stand.json or null),
//                                   auftrag {offen, laeuft, fertig, fehler, ohne_datei, ausgeschlossen, ohne_takt, gesamt},   // ohne_takt: no beat found, not an error
//                                   pause, ruhe {klingt, seit, grund?} | null, timer {geplant, naechster (ISO or null)}, bereit? }       open
//        `?sha=<sha or 16 character id>[,...]` (also repeated, up to 200) adds `bereit`: per asked track that the queue or the readiness index knows,
//        { stufen {name: version}, vollstaendig, kaputt, zustand (queue state or null) }, keyed by what was asked. The library browser filters
//        "prepared" (vollstaendig) and "needs attention" (kaputt, or zustand fehler) with it. The index is the table `bereit` of the queue file.
//   POST /vorbereitung/start   {jetzt?: bool, jobs?: 1..3} -> { ok, gestartet, laeuft, beigetreten?, pause_grund?, hinweis? }            page
//        starts the unit `cypherdj-vorbereitung-jetzt[-<i>]` at once. A start while a run is active joins it (200, nothing is started twice). While music plays
//        the answer is 200 with pause_grund 'musik': the runner starts and waits at its own gate (silence for 10 minutes).
//        With the pause file set nothing starts
//        (pause_grund 'pause'). `jetzt: false` only arms the night timer.
//   POST /vorbereitung/stopp   -> { ok, gestoppt }  (a stop of a stopped run is 200)                                                       page
//   POST /vorbereitung/pause   {an: bool} -> { ok, pause, gestoppt }  sets or removes the pause file; `an` also stops a running run         page
//   POST /vorbereitung/auftrag {material_ids: string[], prioritaet?, neu?} -> the answer of the queue command (default priority `jetzt`;
//                                    neu: true also puts failed rows back with fresh attempts)                                         page
//   GET  /vorbereitung/fehler?max= -> { ok, fehler: [{material_id, grund, stufe, versuche, titel, geaendert}], gesamt }                  open
//   GET  /vorbereitung/pflege?max= -> { ok, tracks, zahlen {class: count}, <class>: {...lists cut to max (1..200, default 50)},
//        ausgeblendet: [material id] }   open
//        the library care report (python -m vorbereitung pflege bericht --json --kurz): duplicates, versions, broken files, missing details, unreachable and
//        excluded tracks. Paths are shortened to the root name, no folder above a root leaves the machine. It reads the whole library (about 2 s),
//        so the answer
//        is kept for a minute and two reads at once share one run; `ausblenden` is always read fresh. Library not readable: 503 vorbereitung_pflege_fehler.
//        Every extra copy of a same-audio group also carries `wirkt` (from the catalog, added to each answer): true when hiding the group takes it out
//        of the track list, false when it sits in the catalog row (the same work) of the kept file, where the row stays and hiding does nothing.
//   POST /vorbereitung/ausblenden {material_ids: string[], an: bool} -> { ok, an, geaendert, ausgeblendet }                               page
//        HIDE (`an`) or SHOW tracks in the library browser: a list of material ids in `ausgeblendet.json` of the state folder. No file and no library
//        row is touched; a catalog row (a work) goes only when every one of its files is hidden (djk/ui/ausgeblendet.ts, catalog.ts).
// ruhe.json (state folder, written every 5 s, also on a test instance): { klingt, seit, stand, grund? }, epoch seconds. `klingt` is the union of decision 4 of
// the plan: an open deck plays, a studio stream has an open fader, the arrangement plays or counts in, or the master peak was above -70 dBFS within the last
// 10 s. The master level also covers the streams without an open fader test, jam tracks, the groove machine, loop decks and previews. A master level that
// cannot be read (no record, or the ring stopped advancing) counts as music: fail closed. `seit` is the time `klingt` last changed; the runner wants it
// quiet for 10 minutes (djk/vorbereitung/quiet.py).
// The night timer is a transient systemd timer that does not survive a reboot: the area arms it at start and checks every 10 minutes (python -m
// vorbereitung.unit planen, idempotent). Only the live studio does that by default; a test instance never arms a timer unless the caller says so.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { fehlerKoerper } from '../../http/error_form.ts';
import { grundText } from '../../http/reasons.ts';
import { leseAusgeblendet, aendereAusgeblendet } from '../../ausgeblendet.ts';

export const RUHE_TAKT_MS = 5000;
export const PLAN_TAKT_MS = 10 * 60 * 1000;
export const MASTER_GRENZE_DB = -70;
const MASTER_FENSTER = 10_000;      // records of the envelope ring at 1 kHz: the last 10 s
const MASTER_STILL_MS = 3000;       // a ring without a new record for this long is not written to
const RUHE_ALT_S = 60;              // a quiet flag older than this says nothing about the gap since
const PRIORITAETEN = ['jetzt', 'ordner', 'set', 'zuletzt', 'bestand'];
const MID = /^[0-9a-f]{16}$/;
const SHA64 = /^[0-9a-f]{64}$/;
const BEREIT_MAX = 200;
const AUFTRAG_MAX = 2000;
const FEHLER_STANDARD = 100, FEHLER_MAX = 1000;
const PFLEGE_STANDARD = 50, PFLEGE_MAX = 200;
const PFLEGE_CACHE_MS = 60_000;
const INSTANZ = /^[a-z][a-z0-9]{0,7}$/;
const ZUSTAENDE = ['offen', 'laeuft', 'fertig', 'fehler', 'ohne_datei', 'ausgeschlossen', 'ohne_takt'] as const;

export interface LaufErgebnis { code: number; aus: string; fehl: string }
/** One command without a shell. The seam of the real seams below: tests hand in a function. */
export type Laufer = (cmd: string, args: string[], env?: NodeJS.ProcessEnv, fristMs?: number, cwd?: string) => Promise<LaufErgebnis>;

export const standardLaufer: Laufer = (cmd, args, env, fristMs = 30_000, cwd) => new Promise((ok) => {
  execFile(cmd, args, { timeout: fristMs, env, cwd, maxBuffer: 1 << 20, encoding: 'utf8' }, (e, aus, fehl) => {
    const c = e ? (typeof (e as { code?: unknown }).code === 'number' ? (e as { code: number }).code : 1) : 0;
    ok({ code: c, aus: String(aus), fehl: String(fehl) });
  });
});

export interface PlanAntwort { zustand: string; grund?: string; [k: string]: unknown }
/** The seam to systemd and to the unit helper of the Python package. `einheit` is the service name without ".service". */
export interface VorbereitungEinheiten {
  aktiv(einheit: string): Promise<boolean>;
  stopp(einheit: string): Promise<void>;
  timerAktiv(): Promise<boolean>;
  naechster(): Promise<string | null>;
  planen(): Promise<PlanAntwort>;
  jetzt(jobs?: number): Promise<PlanAntwort>;
}

const suffix = (instanz: string): string => {
  if (instanz === '') return '';
  if (!INSTANZ.test(instanz)) throw new Error(`bad instance name: ${instanz}`);
  return `-${instanz}`;
};
export const laeuferEinheit = (art: 'nacht' | 'jetzt', instanz: string): string => `cypherdj-vorbereitung-${art}${suffix(instanz)}`;

function letzteJsonZeile(aus: string): Record<string, unknown> | null {
  const z = aus.split('\n').map((x) => x.trim()).filter(Boolean).pop();
  if (!z) return null;
  try {
    const j = JSON.parse(z) as unknown;
    return j && typeof j === 'object' && !Array.isArray(j) ? j as Record<string, unknown> : null;
  } catch { return null; }
}
const letzteTextZeile = (t: string): string => (t.split('\n').map((x) => x.trim()).filter(Boolean).pop() ?? '').slice(0, 160);

/** Cuts every absolute path in a text to its file name (a quoted path may hold blanks; a bare one ends at the first blank). */
export function ohneOrdner(text: string): string {
  return text.replace(/(['"])(\/[^'"]*)\1/g, (_m, q: string, p: string) => q + path.basename(p) + q)
    .replace(/(?<=^|[\s(=:])(?:\/[^\s'"]+)+/g, (m) => path.basename(m));
}

/** The real unit seam: `systemctl --user` for the questions, `python -m vorbereitung.unit` for arming and starting (it builds the unit arguments). */
export function systemdEinheiten(o: { instanz: string; python: string; cwd: string; lauf?: Laufer }): VorbereitungEinheiten {
  const lauf = o.lauf ?? standardLaufer;
  const erlaubt = new Set([laeuferEinheit('nacht', o.instanz), laeuferEinheit('jetzt', o.instanz)]);
  const pruefe = (e: string): string => { if (!erlaubt.has(e)) throw new Error(`unit name not allowed here: ${e}`); return `${e}.service`; };
  const timer = `${laeuferEinheit('nacht', o.instanz)}.timer`;
  const python = (args: string[]): Promise<LaufErgebnis> =>
    lauf(o.python, ['-m', 'vorbereitung.unit', ...args], { ...process.env, CYPHERDJ_INSTANZ: o.instanz }, 60_000, o.cwd);
  const antwort = (r: LaufErgebnis): PlanAntwort => {
    const j = letzteJsonZeile(r.aus);
    if (j && typeof j.zustand === 'string') return j as PlanAntwort;
    return { zustand: 'fehler', grund: letzteTextZeile(r.fehl) || `exit ${r.code}` };
  };
  return {
    async aktiv(e) { return (await lauf('systemctl', ['--user', 'is-active', '--quiet', pruefe(e)])).code === 0; },
    async stopp(e) { await lauf('systemctl', ['--user', 'stop', pruefe(e)], undefined, 40_000); },   // the runner takes up to 15 s to end its children
    async timerAktiv() { return (await lauf('systemctl', ['--user', 'is-active', '--quiet', timer])).code === 0; },
    async naechster() {
      const r = await lauf('systemctl', ['--user', 'show', timer, '-p', 'NextElapseUSecRealtime', '--value']);
      const m = r.code === 0 ? /(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)/.exec(r.aus) : null;   // "Wed 2026-12-09 01:00:00 CET", local time
      return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])).toISOString() : null;
    },
    async planen() { return antwort(await python(['planen'])); },
    async jetzt(jobs) { return antwort(await python(['jetzt', ...(jobs !== undefined ? ['--jobs', String(jobs)] : [])])); },
  };
}

export interface AuftragErgebnis { code: number; antwort?: Record<string, unknown>; fehler?: string }
export type AuftragRufer = (mids: string[], prioritaet: string, neu?: boolean) => Promise<AuftragErgebnis>;

/**
 * The real queue seam: `python -m vorbereitung auftrag --prioritaet P --mid ...` with the library and the source list of the instance.
 * Exit 0: one JSON line.
 */
export function auftragPerPython(
  o: { python: string; cwd: string; instanz: string; db?: () => string; quellen?: () => string; sammlungen?: () => string; lauf?: Laufer },
): AuftragRufer {
  const lauf = o.lauf ?? standardLaufer;
  return async (mids, prioritaet, neu) => {
    const args = ['-m', 'vorbereitung', 'auftrag', '--prioritaet', prioritaet, ...(neu === true ? ['--neu'] : []), ...(o.db ? ['--db', o.db()] : []),
      ...(o.quellen ? ['--quellen', o.quellen()] : []), '--mid', ...mids];
    const env = { ...process.env, CYPHERDJ_INSTANZ: o.instanz, ...(o.sammlungen ? { CYPHERDJ_SAMMLUNGEN: o.sammlungen() } : {}) };
    const r = await lauf(o.python, args, env, 90_000, o.cwd);   // `-m vorbereitung` is found from the djk folder only
    return r.code === 0 ? { code: 0, antwort: letzteJsonZeile(r.aus) ?? {} } : { code: r.code, fehler: letzteTextZeile(r.fehl) || `exit ${r.code}` };
  };
}

export interface PflegeErgebnis { code: number; antwort?: Record<string, unknown>; fehler?: string }
/** The care report for the page with every list cut to `max` entries. */
export type PflegeRufer = (max: number) => Promise<PflegeErgebnis>;

/**
 * Marks every extra copy of the duplicate groups with `wirkt`: true when hiding the group's copies takes it out of the track list, false when it
 * sits in the catalog row of the kept file (the same work) and the row stays. The kept report is copied, not changed. A catalog that cannot be
 * read leaves the report as it is.
 */
export function markiereWirkt(
  bericht: Record<string, unknown>, ausgeblendet: readonly string[], ausblendbar?: (kopien: readonly string[], schonAus: readonly string[]) => string[],
): Record<string, unknown> {
  const gk = bericht.gleicher_klang as { liste?: { mitglieder?: { mid?: unknown; behalten?: unknown }[] }[] } | undefined;
  if (!ausblendbar || !gk || !Array.isArray(gk.liste)) return bericht;
  try {
    const liste = gk.liste.map((g) => {
      const mitglieder = Array.isArray(g.mitglieder) ? g.mitglieder : [];
      const kopien = mitglieder.filter((m) => m && m.behalten !== true && typeof m.mid === 'string' && MID.test(m.mid)).map((m) => m.mid as string);
      const gut = new Set(ausblendbar(kopien, ausgeblendet));
      return { ...g, mitglieder: mitglieder.map((m) => (kopien.includes(m.mid as string) ? { ...m, wirkt: gut.has(m.mid as string) } : m)) };
    });
    return { ...bericht, gleicher_klang: { ...gk, liste } };
  } catch { return bericht; }
}

/** The real care seam: `python -m vorbereitung pflege bericht --json --kurz --max N` with the library and the source list of the instance.
 *  Exit 0: one JSON line. */
export function pflegePerPython(
  o: { python: string; cwd: string; instanz: string; db?: () => string; quellen?: () => string; lauf?: Laufer },
): PflegeRufer {
  const lauf = o.lauf ?? standardLaufer;
  return async (max) => {
    const args = ['-m', 'vorbereitung', 'pflege', 'bericht', '--json', '--kurz', '--max', String(max), ...(o.db ? ['--db', o.db()] : []),
      ...(o.quellen ? ['--quellen', o.quellen()] : [])];
    const r = await lauf(o.python, args, { ...process.env, CYPHERDJ_INSTANZ: o.instanz }, 120_000, o.cwd);
    if (r.code !== 0) return { code: r.code, fehler: letzteTextZeile(r.fehl) || `exit ${r.code}` };
    const j = letzteJsonZeile(r.aus);
    return j ? { code: 0, antwort: j } : { code: 1, fehler: 'the report is not readable' };
  };
}

/**
 * The master level of the ear reader as a function: the loudest peak of the last 10 s in dBFS (-200 for silence), or null when it cannot be read: no record,
 * or the newest record did not change for 3 s (the core does not write the ring). `alle` is the held records of the master channel, oldest first.
 */
export function masterMesser(alle: () => ReadonlyArray<{ sample: number; spitze: number }>, jetzt: () => number): () => number | null {
  let letzte: number | undefined;
  let seitMs = 0;
  return () => {
    const a = alle();
    if (a.length === 0) return null;
    const n = a[a.length - 1]!.sample, t = jetzt();
    if (letzte === undefined || n !== letzte) { letzte = n; seitMs = t; } else if (t - seitMs > MASTER_STILL_MS) return null;
    let hoechst = 0;
    for (let i = Math.max(0, a.length - MASTER_FENSTER); i < a.length; i++) { const s = a[i]!.spitze; if (Number.isFinite(s) && s > hoechst) hoechst = s; }
    return hoechst > 0 ? 20 * Math.log10(hoechst) : -200;
  };
}

export interface KlingtQuellen {
  deck: () => boolean;
  strom: () => boolean;
  arrangement: () => boolean;
  /** Loudest master peak of the last 10 s in dBFS; null: cannot be read. */
  master: () => number | null;
}

export interface VorbereitungOptionen {
  /** The state folder of the instance (queue, state file, pause file, ruhe.json). */
  ordner: () => string;
  instanz?: string;
  klingt: KlingtQuellen;
  einheiten: VorbereitungEinheiten;
  auftrag: AuftragRufer;
  /** The care report (library health panel). Without it GET /vorbereitung/pflege answers 503. */
  pflege?: PflegeRufer;
  /** How long a successful report is kept (default 60 s; 0 = ask every time). */
  pflegeCacheMs?: number;
  /** Which copies (material ids) of a duplicate group leave the track list when hidden (Katalog.ausblendbar); without it no `wirkt` marks. */
  ausblendbar?: (kopien: readonly string[], schonAus: readonly string[]) => string[];
  /** Arm the night timer at start and every 10 minutes. Default: only the live studio (instanz ''). */
  planen?: boolean;
  takt?: { ruheMs?: number; planenMs?: number };
  /** How long the answer about the units may be reused (default 0: ask every time). */
  cacheMs?: number;
  jetzt?: () => number;
  pidLebt?: (pid: number) => boolean;
  /** false: the page server is shut down; the timers end themselves. */
  lebt?: () => boolean;
}

export interface VorbereitungBereich extends Bereich {
  start(): Promise<void>;
  stoppe(): void;
  /** One round of the flag writer (the timer calls it every 5 s). */
  tick(): Promise<void>;
  /** One check of the night timer: arm it when it does not exist. */
  pruefePlan(): Promise<PlanAntwort>;
}

const pidVorhanden = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
};
const zeilenZahl = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0);

export function vorbereitungBereich(ctx: Pick<BereichKontext, 'log'>, opt: VorbereitungOptionen): VorbereitungBereich {
  const instanz = opt.instanz ?? '';
  const nacht = laeuferEinheit('nacht', instanz), jetztEinheit = laeuferEinheit('jetzt', instanz);
  const uhr = opt.jetzt ?? ((): number => Date.now());
  const pidLebt = opt.pidLebt ?? pidVorhanden;
  const planenAn = opt.planen ?? instanz === '';
  const ruheMs = opt.takt?.ruheMs ?? RUHE_TAKT_MS, planMs = opt.takt?.planenMs ?? PLAN_TAKT_MS;
  const datei = (n: string): string => path.join(opt.ordner(), n);

  // ---- the flag ------------------------------------------------------------------------------------------------------------------------------
  let klingt: boolean | null = null;
  let seit = 0;
  let grund = '';
  let vorher: { klingt: boolean; seit: number; stand: number } | null | undefined;   // the file of the run before, read once at the first tick

  const liesRuhe = (): { klingt: boolean; seit: number; stand: number } | null => {
    try {
      const j = JSON.parse(fs.readFileSync(datei('ruhe.json'), 'utf8')) as Record<string, unknown>;
      const gueltig = typeof j.klingt === 'boolean' && typeof j.seit === 'number' && typeof j.stand === 'number';
      return gueltig ? { klingt: j.klingt as boolean, seit: j.seit as number, stand: j.stand as number } : null;
    } catch { return null; }
  };
  const frage = (f: () => boolean): boolean => { try { return f(); } catch { return true; } };   // a source that fails counts as music
  const beurteile = (): { an: boolean; grund: string } => {
    const q = opt.klingt;
    if (frage(q.deck)) return { an: true, grund: 'deck' };
    if (frage(q.strom)) return { an: true, grund: 'strom' };
    if (frage(q.arrangement)) return { an: true, grund: 'arrangement' };
    let db: number | null = null;
    try { db = q.master(); } catch { db = null; }
    if (db === null || !Number.isFinite(db)) return { an: true, grund: 'master_unlesbar' };
    return db > MASTER_GRENZE_DB ? { an: true, grund: 'master' } : { an: false, grund: '' };
  };
  const schreibeRuhe = (t: number): void => {
    try {
      const ziel = datei('ruhe.json'), tmp = `${ziel}.${process.pid}.tmp`;
      fs.mkdirSync(path.dirname(ziel), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ klingt, seit, stand: t, ...(grund ? { grund } : {}) }));
      fs.renameSync(tmp, ziel);
    } catch (e) { ctx.log({ typ: 'vorbereitung_ruhe_fehler', fehler: (e as Error).message }); }
  };
  const tick = async (): Promise<void> => {
    const t = uhr() / 1000;
    if (vorher === undefined) vorher = liesRuhe();
    const u = beurteile();
    const frisch = !!vorher && !vorher.klingt && t - vorher.stand >= 0 && t - vorher.stand <= RUHE_ALT_S && vorher.seit <= t;
    if (klingt === null) seit = !u.an && frisch ? (vorher?.seit ?? t) : t;
    else if (u.an !== klingt) seit = t;
    klingt = u.an; grund = u.grund;
    schreibeRuhe(t);
  };

  // ---- units, state file, queue --------------------------------------------------------------------------------------------------------------
  let zwischen: { bis: number; w: { nachtAktiv: boolean; jetztAktiv: boolean; geplant: boolean; naechster: string | null } } | null = null;
  const einheitenStand = async (): Promise<NonNullable<typeof zwischen>['w']> => {
    const t = Date.now();
    if (zwischen && t < zwischen.bis) return zwischen.w;
    const [nachtAktiv, jetztAktiv, geplant, naechster] = await Promise.all([opt.einheiten.aktiv(nacht), opt.einheiten.aktiv(jetztEinheit),
      opt.einheiten.timerAktiv(),
      opt.einheiten.naechster()]);
    const w = { nachtAktiv, jetztAktiv, geplant, naechster };
    if ((opt.cacheMs ?? 0) > 0) zwischen = { bis: t + (opt.cacheMs ?? 0), w };
    return w;
  };
  const vergiss = (): void => { zwischen = null; };

  const liesStand = (): Record<string, unknown> | null => {
    try {
      const j = JSON.parse(fs.readFileSync(datei('stand.json'), 'utf8')) as unknown;
      return j && typeof j === 'object' && !Array.isArray(j) ? j as Record<string, unknown> : null;
    } catch { return null; }
  };
  /** The queue file, read only. null when there is none or it cannot be read (a damaged file must not take the page down). */
  const mitWarteschlange = <T>(f: (db: DatabaseSync) => T): T | null => {
    const pfad = datei('auftrag.sqlite');
    if (!fs.existsSync(pfad)) return null;
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(pfad, { readOnly: true });
      db.exec('PRAGMA busy_timeout=2000');
      return f(db);
    } catch { return null; } finally { try { db?.close(); } catch { /* closed */ } }
  };
  const zaehle = (): Record<string, number> => {
    const z: Record<string, number> = Object.fromEntries(ZUSTAENDE.map((s) => [s, 0]));
    const zeilen = mitWarteschlange((db) =>
      db.prepare('SELECT zustand, COUNT(*) AS n FROM posten GROUP BY zustand').all() as Array<{ zustand: string; n: number }>);
    for (const r of zeilen ?? []) if (r.zustand in z) z[r.zustand] = zeilenZahl(r.n);
    z.gesamt = ZUSTAENDE.reduce((s, k) => s + z[k]!, 0);
    return z;
  };

  interface BereitZeile { stufen: Record<string, string>; vollstaendig: boolean; kaputt: boolean; zustand: string | null }
  /** Readiness of the asked tracks (full sha or 16 character id, hex only): the index row and the queue state. Nothing found, no table or no file: empty. */
  const bereitVon = (gefragt: string[]): Record<string, BereitZeile> => mitWarteschlange((db) => {
    const aus: Record<string, BereitZeile> = {};
    // a full sha is one key, a material id the range of the keys that start with it (hex digits only, so "g" is above all of them)
    const wo = (g: string): [string, string[]] => (SHA64.test(g) ? ['sha = ?', [g]] : ['sha >= ? AND sha < ?', [g, `${g}g`]]);
    // either table may be missing (a queue without the index, an index file without a queue): that part is then simply absent
    const eine = <T>(sql: string, arg: string[]): T | undefined => { try { return db.prepare(sql).get(...arg) as T | undefined; } catch { return undefined; } };
    for (const g of gefragt) {
      const [klausel, arg] = wo(g);
      const zeile = eine<{ zustand: string }>(`SELECT zustand FROM posten WHERE ${klausel} LIMIT 1`, arg);
      const ix = eine<{ stufen: string; kaputt: number; vollstaendig: number | null }>(
        `SELECT stufen, kaputt, vollstaendig FROM bereit WHERE ${klausel} LIMIT 1`, arg);
      if (!zeile && !ix) continue;
      let stufen: Record<string, string> = {};
      try {
        const j = JSON.parse(ix?.stufen ?? '{}') as unknown;
        if (j && typeof j === 'object' && !Array.isArray(j)) stufen = j as Record<string, string>;
      } catch { /* a damaged row says nothing */ }
      aus[g] = { stufen, vollstaendig: !!ix?.vollstaendig, kaputt: !!ix?.kaputt, zustand: zeile?.zustand ?? null };
    }
    return aus;
  }) ?? {};

  const fehler = (a: http.ServerResponse, code: number, g: string, extra: { text?: string; detail?: string } = {}): void => {
    ctx.log({ typ: 'vorbereitung_abgelehnt', grund: g });
    json(a, code, { ...fehlerKoerper(g, extra.text ?? grundText(g)), ...(extra.detail ? { detail: extra.detail } : {}) });
  };
  const body = async (q: http.IncomingMessage, a: http.ServerResponse): Promise<Record<string, unknown> | null> => {
    try { return await koerper(q); } catch { fehler(a, 400, 'json'); return null; }
  };
  let kette: Promise<unknown> = Promise.resolve();   // start, stop and pause run one after the other: two clicks cannot start two units
  const seriell = <T>(f: () => Promise<T>): Promise<T> => { const n = kette.then(f, f); kette = n.catch(() => undefined); return n; };
  const pauseDa = (): boolean => fs.existsSync(datei('pause'));
  const stoppeAlle = async (): Promise<number> => {
    let n = 0;
    for (const e of [nacht, jetztEinheit]) if (await opt.einheiten.aktiv(e)) { await opt.einheiten.stopp(e); n++; }
    vergiss();
    return n;
  };
  const musikJetzt = (): boolean => (klingt === null ? beurteile().an : klingt);

  // ---- routes --------------------------------------------------------------------------------------------------------------------------------
  const standRoute: Route['handler'] = async (_q, a, url) => {
    const gefragt = [...new Set(url.searchParams.getAll('sha').flatMap((x) => x.split(',')).map((x) => x.trim()).filter((x) => x !== ''))];
    if (gefragt.length > BEREIT_MAX) return fehler(a, 400, 'argument_ungueltig', { text: `sha takes at most ${BEREIT_MAX} tracks per request` });
    if (!gefragt.every((x) => MID.test(x) || SHA64.test(x))) return fehler(a, 400, 'mid_ungueltig');
    try {
      const lauf = liesStand();
      const e = await einheitenStand();
      const pid = typeof lauf?.pid === 'number' ? lauf.pid : null;
      const einheitAktiv = e.nachtAktiv || e.jetztAktiv;
      const dateiSagtLaeuft = lauf?.laeuft === true;
      const prozessDa = dateiSagtLaeuft && pid !== null && pidLebt(pid);
      json(a, 200, {
        ok: true, laeuft: einheitAktiv || prozessDa, ...(dateiSagtLaeuft && !einheitAktiv && !prozessDa ? { verwaist: true } : {}),
        einheit: e.jetztAktiv ? jetztEinheit : e.nachtAktiv ? nacht : null, lauf, auftrag: zaehle(), pause: pauseDa(),
        ruhe: klingt === null ? null : { klingt, seit, ...(grund ? { grund } : {}) }, timer: { geplant: e.geplant, naechster: e.naechster },
        ...(gefragt.length > 0 ? { bereit: bereitVon(gefragt) } : {}),
      });
    } catch (x) { fehler(a, 500, 'vorbereitung_fehler', { detail: (x as Error).message }); }
  };

  const startRoute: Route['handler'] = async (q, a) => {
    const b = await body(q, a);
    if (!b) return;
    const jobs = b.jobs;
    if (jobs !== undefined && (typeof jobs !== 'number' || !Number.isInteger(jobs) || jobs < 1 || jobs > 3)) {
      return fehler(a, 400, 'argument_ungueltig', { text: 'jobs is a whole number from 1 to 3' });
    }
    await seriell(async () => {
      try {
        if (b.jetzt === false) {
          const p = await opt.einheiten.planen();
          if (p.zustand === 'fehler') return fehler(a, 500, 'vorbereitung_fehler', { detail: String(p.grund ?? '') });
          return json(a, 200, { ok: true, gestartet: false, geplant: p.zustand });
        }
        const e = { nacht: await opt.einheiten.aktiv(nacht), jetzt: await opt.einheiten.aktiv(jetztEinheit) };
        const musik = musikJetzt();
        const luft = pauseDa() ? { pause_grund: 'pause' } : musik ? { pause_grund: 'musik', hinweis: grundText('vorbereitung_musik') } : {};
        if (e.nacht || e.jetzt) {
          return json(a, 200, { ok: true, gestartet: false, beigetreten: true, laeuft: true, ...luft, hinweis: grundText('vorbereitung_laeuft') });
        }
        if (pauseDa()) return json(a, 200, { ok: true, gestartet: false, laeuft: false, ...luft });
        const r = await opt.einheiten.jetzt(jobs as number | undefined);
        vergiss();
        if (r.zustand !== 'gestartet') return fehler(a, 500, 'vorbereitung_fehler', { detail: String(r.grund ?? r.zustand) });
        ctx.log({ typ: 'vorbereitung_start', jobs: jobs ?? null });
        json(a, 200, { ok: true, gestartet: true, laeuft: true, ...luft });
      } catch (x) { fehler(a, 500, 'vorbereitung_fehler', { detail: (x as Error).message }); }
    });
  };

  const stoppRoute: Route['handler'] = async (_q, a) => {
    await seriell(async () => {
      try {
        const n = await stoppeAlle();
        ctx.log({ typ: 'vorbereitung_stopp', gestoppt: n });
        json(a, 200, { ok: true, gestoppt: n });
      } catch (x) { fehler(a, 500, 'vorbereitung_fehler', { detail: (x as Error).message }); }
    });
  };

  const pauseRoute: Route['handler'] = async (q, a) => {
    const b = await body(q, a);
    if (!b) return;
    if (typeof b.an !== 'boolean') return fehler(a, 400, 'argument_ungueltig', { text: 'an is true or false' });
    const an = b.an;
    await seriell(async () => {
      try {
        let n = 0;
        if (an) {
          fs.mkdirSync(opt.ordner(), { recursive: true });
          fs.writeFileSync(datei('pause'), new Date(uhr()).toISOString());
          n = await stoppeAlle();   // the runner would see the file within 2 s; the stop makes sure
        } else fs.rmSync(datei('pause'), { force: true });
        ctx.log({ typ: 'vorbereitung_pause', an });
        json(a, 200, { ok: true, pause: an, gestoppt: n });
      } catch (x) { fehler(a, 500, 'vorbereitung_fehler', { detail: (x as Error).message }); }
    });
  };

  const auftragRoute: Route['handler'] = async (q, a) => {
    const b = await body(q, a);
    if (!b) return;
    const ids = b.material_ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > AUFTRAG_MAX) {
      return fehler(a, 400, 'argument_ungueltig', { text: `material_ids is a list of 1 to ${AUFTRAG_MAX} entry ids` });
    }
    if (!ids.every((m) => typeof m === 'string' && MID.test(m))) return fehler(a, 400, 'mid_ungueltig');
    const prio = b.prioritaet === undefined ? 'jetzt' : b.prioritaet;
    if (typeof prio !== 'string' || !PRIORITAETEN.includes(prio)) {
      return fehler(a, 400, 'argument_ungueltig', { text: `prioritaet is one of ${PRIORITAETEN.join(', ')}` });
    }
    if (b.neu !== undefined && typeof b.neu !== 'boolean') return fehler(a, 400, 'argument_ungueltig', { text: 'neu is true or false' });
    try {
      const r = await opt.auftrag([...new Set(ids as string[])], prio, ...(b.neu === true ? [true] : []));
      if (r.code === 0) return json(a, 200, { ok: true, ...(r.antwort ?? {}) });
      if (r.code === 4) return fehler(a, 404, 'vorbereitung_unbekannt', { detail: r.fehler });
      fehler(a, 500, 'vorbereitung_fehler', { detail: r.fehler });
    } catch (x) { fehler(a, 500, 'vorbereitung_fehler', { detail: (x as Error).message }); }
  };

  const fehlerRoute: Route['handler'] = async (_q, a, url) => {
    const roh = url.searchParams.get('max');
    let max = FEHLER_STANDARD;
    if (roh !== null) {
      if (!/^\d{1,9}$/.test(roh) || Number(roh) < 1) return fehler(a, 400, 'argument_ungueltig', { text: 'max is a whole number from 1' });
      max = Math.min(Number(roh), FEHLER_MAX);
    }
    const z = mitWarteschlange((db) => ({
      zeilen: db.prepare("SELECT sha, pfad, grund, stufe, versuche, geaendert FROM posten WHERE zustand = 'fehler' "
        + 'ORDER BY geaendert DESC, sha LIMIT ?').all(max) as
        Array<{ sha: string; pfad: string; grund: string | null; stufe: string; versuche: number; geaendert: string }>,
      gesamt: zeilenZahl((db.prepare("SELECT COUNT(*) AS n FROM posten WHERE zustand = 'fehler'").get() as { n: number }).n),
    }));
    // the title is the file name without folder and ending, the reason keeps only file names: a folder is a path of this computer and stays
    // out of an answer a tablet may read
    json(a, 200, { ok: true, gesamt: z?.gesamt ?? 0, fehler: (z?.zeilen ?? []).map((r) => ({
      material_id: String(r.sha).slice(0, 16), grund: ohneOrdner(r.grund ?? ''), stufe: r.stufe, versuche: zeilenZahl(r.versuche),
      titel: path.basename(String(r.pfad), path.extname(String(r.pfad))), geaendert: r.geaendert })) });
  };

  // ---- library health ------------------------------------------------------------------------------------------------------------------------
  const pflegeMs = opt.pflegeCacheMs ?? PFLEGE_CACHE_MS;
  const pflegeFlug = new Map<number, Promise<PflegeErgebnis>>();   // runs in flight by limit: two reads at once are one run
  const pflegeGemerkt = new Map<number, { bis: number; r: PflegeErgebnis }>();
  const holePflege = (max: number): Promise<PflegeErgebnis> => {
    const k = pflegeGemerkt.get(max);
    if (k && uhr() < k.bis) return Promise.resolve(k.r);
    const lauft = pflegeFlug.get(max);
    if (lauft) return lauft;
    const n = (opt.pflege as PflegeRufer)(max).then((r) => {
      if (r.code === 0 && pflegeMs > 0) { pflegeGemerkt.clear(); pflegeGemerkt.set(max, { bis: uhr() + pflegeMs, r }); }
      return r;
    }).finally(() => pflegeFlug.delete(max));
    pflegeFlug.set(max, n);
    return n;
  };
  const pflegeRoute: Route['handler'] = async (_q, a, url) => {
    const roh = url.searchParams.get('max');
    let max = PFLEGE_STANDARD;
    if (roh !== null) {
      if (!/^\d{1,9}$/.test(roh) || Number(roh) < 1 || Number(roh) > PFLEGE_MAX) {
        return fehler(a, 400, 'argument_ungueltig', { text: `max is a whole number from 1 to ${PFLEGE_MAX}` });
      }
      max = Number(roh);
    }
    if (!opt.pflege) return fehler(a, 503, 'vorbereitung_pflege_fehler', { detail: 'no care report is set up' });
    try {
      const r = await holePflege(max);
      if (r.code !== 0 || !r.antwort) return fehler(a, r.code === 3 ? 503 : 500, 'vorbereitung_pflege_fehler', { detail: r.fehler });
      const aus = leseAusgeblendet(opt.ordner());
      json(a, 200, { ok: true, ...markiereWirkt(r.antwort, aus, opt.ausblendbar), ausgeblendet: aus });
    } catch (x) { fehler(a, 500, 'vorbereitung_pflege_fehler', { detail: (x as Error).message }); }
  };

  const ausblendenRoute: Route['handler'] = async (q, a) => {
    const b = await body(q, a);
    if (!b) return;
    const ids = b.material_ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > AUFTRAG_MAX) {
      return fehler(a, 400, 'argument_ungueltig', { text: `material_ids is a list of 1 to ${AUFTRAG_MAX} entry ids` });
    }
    if (!ids.every((m) => typeof m === 'string' && MID.test(m))) return fehler(a, 400, 'mid_ungueltig');
    if (typeof b.an !== 'boolean') return fehler(a, 400, 'argument_ungueltig', { text: 'an is true or false' });
    try {
      const r = aendereAusgeblendet(opt.ordner(), ids as string[], b.an);
      ctx.log({ typ: 'vorbereitung_ausblenden', an: b.an, geaendert: r.geaendert });
      json(a, 200, { ok: true, an: b.an, geaendert: r.geaendert, ausgeblendet: r.ausgeblendet.length });
    } catch (x) { fehler(a, 500, 'vorbereitung_ausblenden_fehler', { detail: (x as Error).message }); }
  };

  // ---- timers --------------------------------------------------------------------------------------------------------------------------------
  const pruefePlan = async (): Promise<PlanAntwort> => {
    if (!planenAn) return { zustand: 'aus' };
    try {
      if (await opt.einheiten.timerAktiv()) return { zustand: 'vorhanden' };
      const p = await opt.einheiten.planen();
      if (p.zustand === 'fehler') ctx.log({ typ: 'vorbereitung_planen_fehler', grund: String(p.grund ?? '') });
      vergiss();
      return p;
    } catch (x) {
      ctx.log({ typ: 'vorbereitung_planen_fehler', grund: (x as Error).message });
      return { zustand: 'fehler', grund: (x as Error).message };
    }
  };
  let ruheTimer: NodeJS.Timeout | null = null, planTimer: NodeJS.Timeout | null = null;
  const stoppe = (): void => {
    if (ruheTimer) { clearInterval(ruheTimer); ruheTimer = null; }
    if (planTimer) { clearInterval(planTimer); planTimer = null; }
  };
  const lebt = (): boolean => { if (opt.lebt && !opt.lebt()) { stoppe(); return false; } return true; };
  const start = async (): Promise<void> => {
    if (ruheTimer) return;
    ruheTimer = setInterval(() => { if (lebt()) void tick(); }, ruheMs);
    ruheTimer.unref();
    await tick();
    if (!planenAn) return;
    planTimer = setInterval(() => { if (lebt()) void pruefePlan(); }, planMs);
    planTimer.unref();
    await pruefePlan();
  };

  const routen = (): Route[] => [
    { methode: 'GET', pfad: '/vorbereitung/stand', schutz: 'offen', handler: standRoute },
    { methode: 'GET', pfad: '/vorbereitung/fehler', schutz: 'offen', handler: fehlerRoute },
    { methode: 'GET', pfad: '/vorbereitung/pflege', schutz: 'offen', handler: pflegeRoute },
    { methode: 'POST', pfad: '/vorbereitung/start', schutz: 'fremdePost', handler: startRoute },
    { methode: 'POST', pfad: '/vorbereitung/stopp', schutz: 'fremdePost', handler: stoppRoute },
    { methode: 'POST', pfad: '/vorbereitung/pause', schutz: 'fremdePost', handler: pauseRoute },
    { methode: 'POST', pfad: '/vorbereitung/auftrag', schutz: 'fremdePost', handler: auftragRoute },
    { methode: 'POST', pfad: '/vorbereitung/ausblenden', schutz: 'fremdePost', handler: ausblendenRoute },
  ];
  return { name: 'vorbereitung', routen, start, stoppe, tick, pruefePlan };
}
