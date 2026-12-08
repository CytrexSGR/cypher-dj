// Route area `cdj` (plan task 22, spec 7.1): the page and hand routes of the CDJ stick export. Every answer is JSON, every refusal carries `fehler` (a code of
// djk/cdj/reasons.ts) and `text` (its English text). Heavy work never runs here: a plan and a run are node children in capped transient user units
// (djk/cdj/unit.ts) that this area only starts, waits for and reads the result of. The server process itself reads no audio file; it looks at the
// registry, the catalog and the collections (light lookups), the marker and the database of a stick (cached by the stat of its database).
//   GET  /cdj/sticks                      the mounted sticks and the registered ones that are absent, each with its state
//   GET  /cdj/stick/<id>                  one stick with what it holds (null for an absent stick)
//   POST /cdj/stick/<id>/benennen         { name, rev? } names an unnamed stick (marker plus registry entry) or renames a named one
//   GET  /cdj/stick/<id>/zuordnung        the assignment, the offer of collections and the named tracks
//   POST /cdj/stick/<id>/zuordnung        { saetze, listen, shas, optionen, rev } stores the assignment
//   POST /cdj/plan                        { stick } starts the plan unit, waits for it and answers the plan
//   GET  /cdj/stick/<id>/plan             the stored plan (computes nothing)
//   POST /cdj/stick/<id>/export           { plan, bestaetigt?, erzwingen? } starts the run unit and answers 202 with the run id
//   POST /cdj/stick/<id>/leeren           { bestaetigt: true } removes everything this tool wrote, through an empty mirrored plan on the run unit
//   GET  /cdj/bericht/<run id>            { laeuft: true } while the unit is active, then the report
// An id segment never holds a dot: /cdj/<name>.js are the page's own modules, served statically. Every POST has the schutz fremdePost.
// The id of an unnamed or foreign stick is `m-<12 hex>` over its mount path; the id of a named stick is the id in its marker.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { CdjFehler, textVon } from '../../../cdj/reasons.ts';
import { starteEinheit, systemdNaht } from '../../../cdj/unit.ts';
import type { SystemdNaht } from '../../../cdj/unit.ts';
import { findeSticks, liesMarke, neueStickId, schreibeMarke } from '../../../cdj/stick.ts';
import type { StickFund } from '../../../cdj/stick.ts';
import { liesStick } from '../../../cdj/read.ts';
import type { StickInhalt } from '../../../cdj/read.ts';
import { liesPlan, planen, schreibePlan } from '../../../cdj/plan.ts';
import type { Plan } from '../../../cdj/plan.ts';
import { liesManifest } from '../../../cdj/manifest.ts';
import { Register, VORGABE_OPTIONEN } from '../../../cdj/assignment.ts';
import type { StickEintrag } from '../../../cdj/assignment.ts';
import type { QuellenZugang } from '../../../cdj/source.ts';

export interface CdjOptionen {
  /** The registry folder (assignments, plans, reports). */
  register: string;
  musikLaeuft: () => boolean;
  /** The seam to the studio data; only light lookups and the wipe plan go through it, never an audio file. */
  quellen: () => QuellenZugang | Promise<QuellenZugang>;
  /** The seam to systemd (default: the real one). */
  systemd?: SystemdNaht;
  /** The mounted sticks (default: `findeSticks`). */
  sticks?: () => StickFund[];
  /** The reader of a stick's content (default: `liesStick`). */
  lies?: (mount: string) => StickInhalt;
  /** The environment handed to the units (default: every `CYPHERDJ_*` variable of this process: paths and names, no secrets). */
  umgebung?: () => Record<string, string>;
  /** The export-owned waveform folder the units compute into (default: `<register>/welle`). */
  cache?: string;
  /** The tick of the music watch of a unit, and the poll of a waiting plan request, in milliseconds. */
  intervallMs?: number;
  planPollMs?: number;
  planMaxMs?: number;
}

interface Antwort { code: number; j: Record<string, unknown> }
type Zustand = 'unbenannt' | 'da' | 'fremd' | 'abwesend';
interface Ansicht { id: string; zustand: Zustand; fund: StickFund | null; eintrag: StickEintrag | null }
interface Start { lauf: string; stick: string; plan: string; unit: string; leeren: boolean; gestartet: string }

const RE_STICKS = /^\/cdj\/sticks$/;
const RE_STICK = /^\/cdj\/stick\/([^/.]+)$/;
const RE_BERICHT = /^\/cdj\/bericht\/([^/.]+)$/;
const reUnter = (art: string): RegExp => new RegExp(`^/cdj/stick/([^/.]+)/${art}$`);
const RE_BENENNEN = reUnter('benennen');
const RE_ZUORDNUNG = reUnter('zuordnung');
const RE_PLAN = reUnter('plan');
const RE_EXPORT = reUnter('export');
const RE_LEEREN = reUnter('leeren');
const ist = (re: RegExp) => (p: string): boolean => re.test(p);
const teil = (re: RegExp, pfad: string): string => { const m = re.exec(pfad); try { return decodeURIComponent(m?.[1] ?? ''); } catch { return ''; } };

/** The status of a refusal; every code not listed is a conflict with the state of the stick or the studio. */
const STATUS: Record<string, number> = {
  anfrage_ungueltig: 400, zuordnung_ungueltig: 400, stick_name_unzulaessig: 400,
  kein_stick: 404, bericht_fehlt: 404,
  stick_unlesbar: 422,
  register_unlesbar: 500, intern: 500,
  plan_misslungen: 502,
};
const SCHLUESSEL = /^[0-9a-f]{16}$/;
const NAMEN_MAX = 50;
const PLAN_WARTE_MAX_MS = 1_830_000;

const pause = (ms: number): Promise<void> => new Promise((ok) => { setTimeout(ok, ms); });
const regulaer = (p: string): fs.Stats | null => { try { const s = fs.lstatSync(p); return s.isFile() ? s : null; } catch { return null; } };
const einfach = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const handleVon = (mount: string): string => `m-${createHash('sha1').update(mount).digest('hex').slice(0, 12)}`;
// the names of the two units of a stick (djk/cdj/unit.ts): only needed to see that none runs before a plan file is replaced
const einheitName = (art: 'plan' | 'lauf', stick: string): string => `cypherdj-cdj-${art}-${stick}`;

function fehlerAntwort(code: string, detail?: string, mehr: Record<string, unknown> = {}): Antwort {
  return { code: STATUS[code] ?? 409, j: { fehler: code, text: textVon(code), ...(detail ? { detail } : {}), ...mehr } };
}

/** The unit prints `{ fehler: { grund, text } }` for a refusal, where text is the reason text and, after a colon, the detail. */
function ausAusgabe(x: unknown): CdjFehler | null {
  if (!einfach(x) || !einfach(x.fehler) || typeof x.fehler.grund !== 'string') return null;
  const text = typeof x.fehler.text === 'string' ? x.fehler.text : '';
  const kopf = `${textVon(x.fehler.grund)}: `;
  return new CdjFehler(x.fehler.grund, text.startsWith(kopf) ? text.slice(kopf.length) : undefined);
}

/** What a unit printed on its standard output: one JSON document (pretty printed or not), or null when there is none. */
function liesAusgabe(datei: string): unknown {
  let text: string;
  try { text = fs.readFileSync(datei, 'utf8'); } catch { return null; }
  const i = text.indexOf('{');
  if (i < 0) return null;
  try { return JSON.parse(text.slice(i)); } catch { return null; }
}

function schreibeAtomar(datei: string, text: string): void {
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  const tmp = `${datei}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, datei);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* the first error is the one to report */ }
    throw e;
  }
}

const leererBericht = (lauf: string, stick: string, ende: string): Record<string, unknown> => ({
  lauf, stick, zaehler: {}, abgelehnt: [], hinweise: [], ungeprueft_zeitbasis: [], quelle_cues: {}, listen: [], dauer_ms: 0, ende,
});

export function cdjBereich(ctx: BereichKontext, opt: CdjOptionen): Bereich {
  const register = opt.register;
  const berichte = path.join(register, 'berichte');
  const naht = opt.systemd ?? systemdNaht();
  const lies = opt.lies ?? liesStick;
  const cache = opt.cache ?? path.join(register, 'welle');
  const reg = (): Register => new Register(register);
  const umgebung = (): Record<string, string> => opt.umgebung?.() ?? Object.fromEntries(
    Object.entries(process.env).filter((e): e is [string, string] => e[0].startsWith('CYPHERDJ_') && typeof e[1] === 'string'));
  const musik = (): boolean => { try { return opt.musikLaeuft(); } catch { return true; } };
  const gestoppt = (): boolean => ctx.quelle() === 'cypher' && ctx.kiGestoppt();
  const bericht = (schluessel: string, ende: string): string => path.join(berichte, `${schluessel}.${ende}`);
  const letzter = (stick: string): string => path.join(berichte, `letzter-${stick}`);
  const metaDatei = (stick: string): string => path.join(register, 'plaene', `${stick}.meta.json`);

  // ---- the sticks ------------------------------------------------------------------------------------------------------------------------

  /** Every mounted stick and every registered stick that is absent. A named stick is told by the id in its marker, which the registry must know. */
  function ansicht(): Ansicht[] {
    const eintraege = reg().sticks();
    const nachId = new Map(eintraege.map((e) => [e.id, e]));
    const belegt = new Set<string>();
    const aus: Ansicht[] = [];
    for (const fund of (opt.sticks ?? findeSticks)()) {
      const mid = fund.marke?.id ?? null;
      const eintrag = !fund.rekordbox && mid !== null && !belegt.has(mid) ? nachId.get(mid) ?? null : null;
      if (fund.rekordbox) aus.push({ id: handleVon(fund.mount), zustand: 'fremd', fund, eintrag: null });
      else if (eintrag !== null && mid !== null) { belegt.add(mid); aus.push({ id: mid, zustand: 'da', fund, eintrag }); }
      else aus.push({ id: handleVon(fund.mount), zustand: 'unbenannt', fund, eintrag: null });
    }
    for (const e of eintraege) if (!belegt.has(e.id)) aus.push({ id: e.id, zustand: 'abwesend', fund: null, eintrag: e });
    return aus;
  }

  /** The verdict that keeps a stick from being written, or null: the file system verdict of detection, else a foreign stick. */
  function schreibGrund(a: Ansicht): string | null {
    if (a.zustand === 'fremd') return 'stick_fremd';
    if (a.fund === null) return null;
    return 'grund' in a.fund.fs ? a.fund.fs.grund : null;
  }

  function sicht(a: Ansicht): Record<string, unknown> {
    const f = a.fund;
    const grund = a.zustand === 'abwesend' ? null : schreibGrund(a);
    const lauf = regulaer(letzter(a.id)) ? fs.readFileSync(letzter(a.id), 'utf8').trim() : null;
    return {
      id: a.id, name: a.eintrag?.name ?? null, zustand: a.zustand, da: f !== null, mount: f?.mount ?? null,
      dateisystem: f !== null && 'art' in f.fs ? f.fs.art : null, kapazitaet: f?.kapazitaet ?? null, frei: f?.frei ?? null,
      schreibbar: f !== null && grund === null, fremd: a.zustand === 'fremd',
      ...(grund ? { grund, text: textVon(grund) } : {}),
      rev: a.eintrag?.rev ?? 0, zuletzt: a.eintrag?.zuletzt ?? null, plan_hash: a.eintrag?.plan_hash ?? null, lauf: lauf && SCHLUESSEL.test(lauf) ? lauf : null,
    };
  }

  interface Anforderung { anwesend?: boolean; schreibbar?: boolean; benannt?: boolean }
  /** The stick of an id, or the refusal in the order: unknown, foreign, absent, not writable, unnamed. */
  function waehle(id: string, was: Anforderung = {}): Ansicht {
    const a = ansicht().find((x) => x.id === id);
    if (a === undefined) throw new CdjFehler('kein_stick');
    if (a.zustand === 'fremd') throw new CdjFehler('stick_fremd');
    if (was.anwesend && a.fund === null) throw new CdjFehler('kein_stick');
    const grund = was.schreibbar ? schreibGrund(a) : null;
    if (grund !== null) throw new CdjFehler(grund);
    if (was.benannt && a.zustand === 'unbenannt') throw new CdjFehler('stick_unbenannt');
    return a;
  }

  // the content of a stick, kept while the database and the manifest keep their size and time (a polling page costs two stats, not a parse)
  const inhalte = new Map<string, { sig: string; inhalt: StickInhalt }>();
  function unterschrift(mount: string): string | null {
    const db = regulaer(path.join(mount, 'PIONEER', 'rekordbox', 'export.pdb'));
    if (db === null) return null;
    const m = regulaer(path.join(mount, 'PIONEER', 'cdj-manifest.json'));
    return `${db.size}:${db.mtimeMs}:${m ? `${m.size}:${m.mtimeMs}` : '-'}`;
  }
  function inhaltVon(mount: string): StickInhalt {
    const sig = unterschrift(mount);
    const alt = inhalte.get(mount);
    if (sig !== null && alt?.sig === sig) return alt.inhalt;
    const inhalt = lies(mount);
    if (sig !== null) inhalte.set(mount, { sig, inhalt }); else inhalte.delete(mount);
    return inhalt;
  }

  // ---- bodies and answers ----------------------------------------------------------------------------------------------------------------

  async function leseKoerper(q: http.IncomingMessage): Promise<Record<string, unknown>> {
    try { return await koerper(q); } catch { throw new CdjFehler('anfrage_ungueltig'); }
  }
  const revAus = (x: unknown, vorgabe: number | null): number => {
    if (x === undefined && vorgabe !== null) return vorgabe;
    if (typeof x !== 'number' || !Number.isSafeInteger(x) || x < 0) throw new CdjFehler('anfrage_ungueltig', 'rev is a whole number from 0');
    return x;
  };
  const schreibend = (): void => { if (gestoppt()) throw new CdjFehler('ki_gestoppt'); };

  async function antworte(a: http.ServerResponse, f: () => Antwort | Promise<Antwort>): Promise<void> {
    let r: Antwort;
    try { r = await f(); } catch (e) {
      if (e instanceof CdjFehler) r = fehlerAntwort(e.code, e.detail);
      else {
        ctx.log({ typ: 'cdj_fehler', fehler: (e as Error)?.message ?? String(e) });
        r = fehlerAntwort('intern', (e as Error)?.message ?? String(e));
      }
    }
    json(a, r.code, r.j);
  }

  // ---- naming and assignment -------------------------------------------------------------------------------------------------------------

  function benenne(id: string, d: Record<string, unknown>): Antwort {
    const a = waehle(id, { anwesend: true, schreibbar: true });
    const mount = (a.fund as StickFund).mount;
    const marke = a.fund?.marke ?? null;
    let neueId = a.id;
    if (a.zustand === 'unbenannt') {
      // a marker id the registry does not know is adopted (its manifest stays valid); a clone of a known stick gets a new one
      neueId = marke?.id && !reg().stick(marke.id) ? marke.id : neueStickId();
    }
    const rev = a.zustand === 'unbenannt' ? 0 : revAus(d.rev, a.eintrag?.rev ?? 0);
    const e = reg().benenne(neueId, d.name as string, rev);
    schreibeMarke(mount, {
      tool: 'cypher-dj-cdj', format: 1, id: neueId, name: e.name, tool_version: marke?.tool_version ?? null, plan_hash: marke?.plan_hash ?? null,
    });
    const neu = ansicht().find((x) => x.id === neueId);
    return { code: 200, j: { stick: sicht(neu ?? { id: neueId, zustand: 'da', fund: a.fund, eintrag: e }), vorher: a.id } };
  }

  async function zuordnungLesen(id: string): Promise<Antwort> {
    waehle(id, { benannt: true });
    const zuordnung = reg().zuordnung(id);
    let z: QuellenZugang | null = null;
    try { z = await opt.quellen(); } catch { z = null; }
    let sammlungen: { slug: string; name: string; art: string }[] = [];
    try { sammlungen = z?.sammlungListe() ?? []; } catch { sammlungen = []; }
    const tracks = zuordnung.shas.map((sha) => {
      let zeile: ReturnType<QuellenZugang['katalogSha']> = null;
      try { zeile = z?.katalogSha(sha) ?? null; } catch { zeile = null; }
      return { sha, titel: zeile?.titel ?? null, kuenstler: zeile?.kuenstler ?? null, bpm: zeile?.bpm ?? null, dauer_s: zeile?.dauer_s ?? null };
    });
    return { code: 200, j: { zuordnung, angebot: { sammlungen }, tracks } };
  }

  function zuordnungSchreiben(id: string, d: Record<string, unknown>): Antwort {
    waehle(id, { benannt: true });
    const { rev: _rev, ...rest } = d;
    const rev = revAus(d.rev, null);
    return { code: 200, j: { zuordnung: reg().setzeZuordnung(id, rest as never, rev) } };
  }

  // ---- plan and run ----------------------------------------------------------------------------------------------------------------------

  /** The seam with the standard output of the unit going to a file of ours: the unit prints its answer as JSON there. */
  const mitAusgabe = (aus: string): SystemdNaht => ({
    start: (unit, programm, args, eigenschaften, env, logDatei) =>
      naht.start(unit, programm, args, [...eigenschaften, `StandardOutput=append:${aus}`], env, logDatei),
    aktiv: (unit) => naht.aktiv(unit),
    stopp: (unit) => naht.stopp(unit),
  });
  const merke = (datei: string): void => {
    try { fs.writeFileSync(datei, 'music\n'); } catch { /* the report then says only that the unit ended without output */ }
  };

  async function planErstellen(a: Ansicht): Promise<Plan> {
    fs.mkdirSync(berichte, { recursive: true });
    const k = randomBytes(8).toString('hex');
    const aus = bericht(`plan-${k}`, 'out');
    const flag = bericht(`plan-${k}`, 'musik');
    const log = bericht(`plan-${k}`, 'log');
    const rev = reg().zuordnung(a.id).rev;
    try {
      const { unit } = await starteEinheit({
        art: 'plan', stickId: a.id, register, ordner: (a.fund as StickFund).mount, cache, musikLaeuft: opt.musikLaeuft, erzwingen: false,
        systemd: mitAusgabe(aus), umgebung: umgebung(), logDatei: log, beiMusik: () => merke(flag), intervallMs: opt.intervallMs,
      });
      const ende = Date.now() + (opt.planMaxMs ?? PLAN_WARTE_MAX_MS);
      while (await naht.aktiv(unit)) {
        if (Date.now() > ende) throw new CdjFehler('plan_misslungen', 'the plan unit did not end in time');
        await pause(opt.planPollMs ?? 250);
      }
      const ausgabe = liesAusgabe(aus);
      const fehler = ausAusgabe(ausgabe);
      if (fehler !== null) throw fehler;
      if (!einfach(ausgabe) || typeof ausgabe.id !== 'string') {
        throw regulaer(flag) ? new CdjFehler('unterbrochen_musik') : new CdjFehler('plan_misslungen', `unit ${unit} ended without output`);
      }
      const plan = liesPlan(register, a.id);
      if (plan === null || plan.id !== ausgabe.id) throw new CdjFehler('plan_misslungen', 'the plan file is missing or changed');
      schreibeAtomar(metaDatei(a.id), `${JSON.stringify({ plan: plan.id, rev })}\n`);
      try { fs.rmSync(log, { force: true }); } catch { /* a log that stays is harmless */ }
      return plan;
    } finally {
      for (const p of [aus, flag]) { try { fs.rmSync(p, { force: true }); } catch { /* same */ } }
    }
  }

  /** Starts the run unit of a plan and notes the run under a new key; `erzwingen` is the owner's flag and was checked by the caller. */
  async function lauf(a: Ansicht, plan: Plan, o: { erzwingen: boolean; leeren: boolean }): Promise<Antwort> {
    fs.mkdirSync(berichte, { recursive: true });
    const k = randomBytes(8).toString('hex');
    const mount = (a.fund as StickFund).mount;
    const { unit } = await starteEinheit({
      art: 'lauf', stickId: a.id, planId: plan.id, register, ordner: mount, cache, musikLaeuft: opt.musikLaeuft, erzwingen: o.erzwingen,
      systemd: mitAusgabe(bericht(k, 'out')), umgebung: umgebung(), logDatei: bericht(k, 'log'),
      beiMusik: () => merke(bericht(k, 'musik')), intervallMs: opt.intervallMs,
    });
    inhalte.delete(mount);
    const start: Start = { lauf: k, stick: a.id, plan: plan.id, unit, leeren: o.leeren, gestartet: new Date().toISOString() };
    schreibeAtomar(bericht(k, 'start.json'), `${JSON.stringify(start)}\n`);
    schreibeAtomar(letzter(a.id), `${k}\n`);
    return { code: 202, j: { lauf: k, unit, stick: a.id, plan: plan.id, ...(o.leeren ? { leeren: true } : {}) } };
  }

  const erzwungen = (d: Record<string, unknown>): boolean => d.erzwingen === true && ctx.quelle() === 'andreas';

  async function planStarten(d: Record<string, unknown>): Promise<Antwort> {
    schreibend();
    if (typeof d.stick !== 'string') throw new CdjFehler('anfrage_ungueltig', 'stick is the id of a stick');
    const a = waehle(d.stick, { anwesend: true, benannt: true });
    return { code: 200, j: { plan: await planErstellen(a) } };
  }

  const namenVon = (zeilen: Plan['entfernt']): Record<string, unknown> => ({
    anzahl: zeilen.length, namen: zeilen.slice(0, NAMEN_MAX).map((z) => ({ titel: z.titel, kuenstler: z.kuenstler })),
  });

  async function exportStarten(id: string, d: Record<string, unknown>): Promise<Antwort> {
    schreibend();
    if (d.plan !== undefined && typeof d.plan !== 'string') throw new CdjFehler('anfrage_ungueltig', 'plan is the id of a plan');
    const a = waehle(id, { anwesend: true, schreibbar: true, benannt: true });
    const plan = liesPlan(register, id);
    if (plan === null || d.plan === undefined) throw new CdjFehler('plan_fehlt');
    if (plan.id !== d.plan) throw new CdjFehler('plan_veraltet', 'the stored plan is another than the one asked for');
    let meta: unknown = null;
    try { meta = JSON.parse(fs.readFileSync(metaDatei(id), 'utf8')); } catch { meta = null; }
    if (einfach(meta) && meta.plan === plan.id && meta.rev !== reg().zuordnung(id).rev) {
      throw new CdjFehler('plan_veraltet', 'the assignment changed since the plan was made');
    }
    if (plan.entfernt.length > 0 && d.bestaetigt !== true) return fehlerAntwort('bestaetigung_fehlt', undefined, namenVon(plan.entfernt));
    return lauf(a, plan, { erzwingen: erzwungen(d), leeren: false });
  }

  async function leeren(id: string, d: Record<string, unknown>): Promise<Antwort> {
    schreibend();
    const a = waehle(id, { anwesend: true, schreibbar: true, benannt: true });
    const fund = a.fund as StickFund;
    const frei = erzwungen(d);
    if (!frei && musik()) throw new CdjFehler('musik_laeuft');
    for (const art of ['plan', 'lauf'] as const) {
      if (await naht.aktiv(einheitName(art, id))) throw new CdjFehler('export_laeuft', `unit ${einheitName(art, id)}`);
    }
    // the wipe is the empty wish, mirrored: the plan removes every track the manifest names and nothing else
    // (it reads the manifest and the stick's own files only)
    const manifest = liesManifest(register, id, fund.mount);
    const wunsch = { saetze: [], listen: [], shas: [], optionen: { ...VORGABE_OPTIONEN, spiegeln: true }, rev: 0 };
    const grenze = 'art' in fund.fs ? fund.fs.grenze_bytes : 0;
    const plan = await planen({ stickId: id, wurzel: fund.mount, z: await opt.quellen(), wunsch, manifest, stick: { frei: fund.frei, grenze_bytes: grenze } });
    if (d.bestaetigt !== true) return fehlerAntwort('bestaetigung_fehlt', undefined, namenVon(plan.entfernt));
    schreibePlan(register, plan);
    schreibeAtomar(metaDatei(id), `${JSON.stringify({ plan: plan.id, rev: reg().zuordnung(id).rev })}\n`);
    return lauf(a, plan, { erzwingen: frei, leeren: true });
  }

  // ---- the report ------------------------------------------------------------------------------------------------------------------------

  /** The counts of a run on the stick itself (no titles, no paths), so that a stick says what the last run did even without this server. */
  function kurzbericht(stick: string, b: Record<string, unknown>): void {
    const a = ansicht().find((x) => x.id === stick);
    if (a?.fund == null || a.fund.marke?.id !== stick) return;
    const zahl = (x: unknown): number => (Array.isArray(x) ? x.length : 0);
    try {
      schreibeAtomar(path.join(a.fund.mount, 'PIONEER', 'cdj-bericht.json'), `${JSON.stringify({
        lauf: b.lauf, stick, ende: b.ende, zaehler: b.zaehler, abgelehnt: zahl(b.abgelehnt), hinweise: zahl(b.hinweise), dauer_ms: b.dauer_ms,
        zeit: new Date().toISOString(),
      })}\n`);
      inhalte.delete(a.fund.mount);
    } catch { /* the stick may be gone or full; the report in the registry is the record */ }
  }

  async function berichtLesen(k: string): Promise<Antwort> {
    if (!SCHLUESSEL.test(k)) throw new CdjFehler('bericht_fehlt');
    const fertig = regulaer(bericht(k, 'json'));
    if (fertig !== null) {
      try {
        return { code: 200, j: JSON.parse(fs.readFileSync(bericht(k, 'json'), 'utf8')) as Record<string, unknown> };
      } catch {
        throw new CdjFehler('bericht_fehlt');
      }
    }
    let start: Start;
    try { start = JSON.parse(fs.readFileSync(bericht(k, 'start.json'), 'utf8')) as Start; } catch { throw new CdjFehler('bericht_fehlt'); }
    const juengster = regulaer(letzter(start.stick)) ? fs.readFileSync(letzter(start.stick), 'utf8').trim() === k : false;
    if (juengster && await naht.aktiv(start.unit)) return { code: 200, j: { lauf: k, stick: start.stick, laeuft: true } };
    const ausgabe = liesAusgabe(bericht(k, 'out'));
    const musikStopp = regulaer(bericht(k, 'musik')) !== null;
    const fehler = ausAusgabe(ausgabe);
    let b: Record<string, unknown>;
    if (fehler !== null) {
      const text = fehler.detail ? `${fehler.message}: ${fehler.detail}` : fehler.message;
      b = { ...leererBericht(k, start.stick, 'fehler'), fehler: { grund: fehler.code, text } };
    } else if (einfach(ausgabe) && typeof ausgabe.ende === 'string') {
      b = { ...ausgabe, lauf: k, stick: start.stick, ende: ausgabe.ende === 'abgebrochen' && musikStopp ? 'unterbrochen_musik' : ausgabe.ende };
    } else if (musikStopp) {
      b = leererBericht(k, start.stick, 'unterbrochen_musik');
    } else {
      b = { ...leererBericht(k, start.stick, 'fehler'), fehler: { grund: 'lauf_misslungen', text: textVon('lauf_misslungen') } };
    }
    schreibeAtomar(bericht(k, 'json'), `${JSON.stringify(b)}\n`);
    for (const e of ['out', 'musik']) { try { fs.rmSync(bericht(k, e), { force: true }); } catch { /* same */ } }
    kurzbericht(start.stick, b);
    return { code: 200, j: JSON.parse(JSON.stringify(b)) as Record<string, unknown> };
  }

  // ---- the routes ------------------------------------------------------------------------------------------------------------------------

  const get = (re: RegExp, f: (id: string, url: URL) => Antwort | Promise<Antwort>): Route => ({
    methode: 'GET', pfad: ist(re), schutz: 'offen', handler: (_q, a, url) => antworte(a, () => f(teil(re, url.pathname), url)),
  });
  const post = (
    pfad: string | ((p: string) => boolean), re: RegExp | null, f: (id: string, d: Record<string, unknown>) => Antwort | Promise<Antwort>,
  ): Route => ({
    methode: 'POST', pfad, schutz: 'fremdePost',
    handler: (q, a, url) => antworte(a, async () => { schreibend(); const d = await leseKoerper(q); return f(re ? teil(re, url.pathname) : '', d); }),
  });

  const routen: Route[] = [
    get(RE_STICKS, () => ({ code: 200, j: { sticks: ansicht().map(sicht) } })),
    get(RE_STICK, (id) => {
      const a = ansicht().find((x) => x.id === id);
      if (a === undefined) throw new CdjFehler('kein_stick');
      return { code: 200, j: { stick: sicht(a), inhalt: a.fund === null ? null : inhaltVon(a.fund.mount) } };
    }),
    post(ist(RE_BENENNEN), RE_BENENNEN, (id, d) => benenne(id, d)),
    get(RE_ZUORDNUNG, (id) => zuordnungLesen(id)),
    post(ist(RE_ZUORDNUNG), RE_ZUORDNUNG, (id, d) => zuordnungSchreiben(id, d)),
    post('/cdj/plan', null, (_id, d) => planStarten(d)),
    get(RE_PLAN, (id) => {
      waehle(id, { benannt: true });
      const plan = liesPlan(register, id);
      if (plan === null) return { ...fehlerAntwort('plan_fehlt'), code: 404 };   // a read of nothing is not found; the export without a plan is a conflict
      return { code: 200, j: { plan } };
    }),
    post(ist(RE_EXPORT), RE_EXPORT, (id, d) => exportStarten(id, d)),
    post(ist(RE_LEEREN), RE_LEEREN, (id, d) => leeren(id, d)),
    get(RE_BERICHT, (k) => berichtLesen(k)),
  ];
  return { name: 'cdj', routen: () => routen };
}
