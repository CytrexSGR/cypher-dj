// Command line of the CDJ export.
//   node djk/cdj/export_main.ts --ordner <target> (--sha <sha> ...)|(--liste <slug> ...) [--ohne-raster] [--cache <folder>] [--datum YYYY-MM-DD]
//                               [--memory-cues]                                                             (folder mode, stage 1)
//   node djk/cdj/export_main.ts --plan --stick <id> --register <folder> --ordner <mount> [--cache <folder>]      (plan mode, task 19)
//   node djk/cdj/export_main.ts --lauf --stick <id> --plan <id> --register <folder> --ordner <mount> [--cache <folder>] [--unit <name>]
//                                                                                                              (run mode, task 20)
// Folder mode resolves the wish, plans it in memory against an empty manifest and runs that plan through `run.ts`, like a stick run: per track the
// audio, then its .DAT, .EXT and .2EX, then its cover files (a<id>.jpg and a<id>_m.jpg; artwork ids count up in processing order and a track without
// a cover takes none), then exportExt.pdb and last export.pdb (checked by a re-read first), every file under a temporary name in its own folder,
// flushed, then renamed. It keeps no manifest and takes no lock: a repeat run into a target that carries our marker rewrites the same names and leaves
// older files of a former run where they are.
// Run mode reads the plan file of the registry (`plan_fehlt` when there is none, `plan_veraltet` when its id is another), takes the lock, writes the
// stick to the plan's state with its manifest and reports on stdout as JSON; progress goes to stderr, one line per track. SIGTERM or SIGINT stop the run
// between two tracks (`abgebrochen`); the databases stay as they were then.
// Source files (audio, catalog, collections, content model) are only read; a missing waveform is computed into the export-owned `--cache` folder.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aufloesen, echterZugang } from './source.ts';
import type { QuellenZugang } from './source.ts';
import { CdjFehler, textVon } from './reasons.ts';
import { findeSticks, liesMarke, schreibeMarke } from './stick.ts';
import type { Marke } from './stick.ts';
import { liesPlan, planen, schreibePlan } from './plan.ts';
import { liesManifest, pruefeStickId } from './manifest.ts';
import { echteDateien } from './files.ts';
import type { Dateien } from './files.ts';
import { fuehreAus, pruefeExport, pruefeStickVorSchreiben } from './run.ts';
import type { LaufBericht, LaufKontext } from './run.ts';
import { Register, VORGABE_OPTIONEN } from './assignment.ts';

/** The marker of a fresh target: an unnamed stick (the page names it later); an existing marker, named or not, is left as it is. */
const NEUE_MARKE: Marke = { tool: 'cypher-dj-cdj', format: 1, id: null, name: null, tool_version: null, plan_hash: null };
const AUFRUF = 'usage: export_main.ts --ordner <target> (--sha <sha> ...)|(--liste <slug> ...) [--ohne-raster] [--cache <folder>] [--datum YYYY-MM-DD]'
  + ' [--memory-cues]';

export class AufrufFehler extends Error {
  constructor(text: string) { super(text); this.name = 'AufrufFehler'; }
}

export interface Argumente {
  ordner: string;
  shas: string[];
  listen: string[];
  ohneRaster: boolean;
  /** The export-owned waveform folder, or null for the default of the process entry. */
  cache: string | null;
  /** `YYYY-MM-DD` for "date added" and "analyze date" of the rows. */
  datum: string;
  /** Derive memory cues (bar one, drop, break and outro boundaries); off by default, the plan stage turns it on by default. */
  memoryCues: boolean;
}

function datumOk(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

export function parseArgs(args: string[]): Argumente {
  const a: Argumente = { ordner: '', shas: [], listen: [], ohneRaster: false, cache: null, datum: new Date().toISOString().slice(0, 10),
    memoryCues: false };
  const wert = (i: number, name: string): string => {
    const w = args[i + 1];
    if (w === undefined || w.startsWith('--')) throw new AufrufFehler(`${name} needs a value`);
    return w;
  };
  for (let i = 0; i < args.length; i++) {
    const o = args[i];
    if (o === '--ordner') a.ordner = wert(i++, o);
    else if (o === '--sha') a.shas.push(wert(i++, o));
    else if (o === '--liste') a.listen.push(wert(i++, o));
    else if (o === '--cache') a.cache = wert(i++, o);
    else if (o === '--datum') {
      a.datum = wert(i++, o);
      if (!datumOk(a.datum)) throw new AufrufFehler(`--datum ${a.datum} is not a date (YYYY-MM-DD)`);
    } else if (o === '--ohne-raster') a.ohneRaster = true;
    else if (o === '--memory-cues') a.memoryCues = true;
    else throw new AufrufFehler(`unknown option ${o}`);
  }
  if (a.ordner === '') throw new AufrufFehler('--ordner is required');
  if (a.shas.length === 0 && a.listen.length === 0) throw new AufrufFehler('--sha or --liste is required');
  return a;
}

// ---- the target ----------------------------------------------------------------------------------------------------------------------

/**
 * The target must be new, empty, or carry our marker; anything else is `ziel_belegt` (a stick of rekordbox is never overwritten). The root itself may
 * be a link (a mount alias); it is resolved once and every path below it is checked for links.
 */
function pruefeZiel(ordner: string): string {
  fs.mkdirSync(ordner, { recursive: true });
  const wurzel = fs.realpathSync(ordner);
  if (!fs.statSync(wurzel).isDirectory()) throw new CdjFehler('ziel_belegt', 'the target is not a folder');
  if (fs.readdirSync(wurzel).length === 0) return wurzel;
  if (liesMarke(wurzel) === null) throw new CdjFehler('ziel_belegt');
  return wurzel;
}

// ---- folder mode ---------------------------------------------------------------------------------------------------------------------

export { pruefeExport };
export interface Abgelehnt { sha: string | null; posten: string | null; grund: string; text: string }
export interface Hinweis { sha: string; code: string; text: string }
export interface Bericht {
  tracks: number;
  abgelehnt: Abgelehnt[];
  hinweise: Hinweis[];
  listen: { slug: string; name: string; tracks: number }[];
}

/** The id of the in-memory plan of folder mode; nothing of it is written (no manifest, no registry). */
const ORDNER_STICK = 'ordner';
const FAT32_GRENZE = 4 * 1024 ** 3 - 1;

/** The report of folder mode (pinned by `erster_stick.test.mjs`) from the report of the run. */
function berichtVon(l: LaufBericht, slugs: string[]): Bericht {
  return { tracks: l.zaehler.tracks, abgelehnt: l.abgelehnt.map((x) => ({ ...x, sha: x.sha === '' ? null : x.sha })), hinweise: l.hinweise,
    listen: l.listen.map((k, n) => ({ slug: slugs[n], name: k.name, tracks: k.tracks })) };
}

/** The run behind the command line; `z` is the seam to the studio data (the test hands it the fixture, the process entry the real one). */
export async function laufe(args: string[], z: QuellenZugang): Promise<Bericht> {
  const a = parseArgs(args);
  const wurzel = pruefeZiel(a.ordner);
  const rasterLos = a.ohneRaster ? 'ohne_raster' as const : 'auslassen' as const;
  const optionen = { ...VORGABE_OPTIONEN, memoryAbleiten: a.memoryCues, rasterLos, spiegeln: false };
  const wunsch = { saetze: [], listen: a.listen, shas: a.shas, optionen, rev: 0 };
  const s = fs.statfsSync(wurzel);
  const plan = await planen({ stickId: ORDNER_STICK, wurzel, z, wunsch, manifest: { version: 1, stick: ORDNER_STICK, herkunft: 'leer', tracks: [] },
    stick: { frei: Number(s.bavail) * Number(s.bsize), grenze_bytes: FAT32_GRENZE } });
  if (liesMarke(wurzel) === null) schreibeMarke(wurzel, NEUE_MARKE);
  const ctx: LaufKontext = { z, wurzel, register: null, datum: a.datum };
  const l = await fuehreAus(plan, ctx, echteDateien(wurzel), () => {}, new AbortController().signal);
  if (l.ende === 'stick_weg') throw new CdjFehler('stick_weg');
  return berichtVon(l, aufloesen(z, { saetze: [], listen: a.listen, shas: a.shas }).baum.map((k) => k.slug));
}

// ---- plan mode -----------------------------------------------------------------------------------------------------------------------

export interface PlanArgumente { stick: string; register: string; ordner: string; cache: string | null }
const PLAN_AUFRUF = 'usage: export_main.ts --plan --stick <id> --register <folder> --ordner <mount> [--cache <folder>]';

export function parsePlanArgs(args: string[]): PlanArgumente {
  const a: PlanArgumente = { stick: '', register: '', ordner: '', cache: null };
  for (let i = 0; i < args.length; i++) {
    const o = args[i];
    if (o === '--plan') continue;
    const wert = (): string => {
      const w = args[i + 1];
      if (w === undefined || w.startsWith('--')) throw new AufrufFehler(`${o} needs a value`);
      i++;
      return w;
    };
    if (o === '--stick') a.stick = wert();
    else if (o === '--register') a.register = wert();
    else if (o === '--ordner') a.ordner = wert();
    else if (o === '--cache') a.cache = wert();
    else throw new AufrufFehler(`unknown option ${o}`);
  }
  if (a.stick === '' || a.register === '' || a.ordner === '') throw new AufrufFehler('--stick, --register and --ordner are required');
  return a;
}

/** Free space and the largest writable file of the stick at `wurzel`: the detected stick's own values, for a plain folder its free space and FAT32. */
function echteStickInfo(wurzel: string): { frei: number; grenze_bytes: number } {
  const fund = findeSticks().find((f) => f.mount === wurzel);
  if (fund) {
    if ('grund' in fund.fs) throw new CdjFehler(fund.fs.grund);
    return { frei: fund.frei, grenze_bytes: fund.fs.grenze_bytes };
  }
  const s = fs.statfsSync(wurzel);
  return { frei: Number(s.bavail) * Number(s.bsize), grenze_bytes: 4 * 1024 ** 3 - 1 };
}

/** The folder must be a stick of this id (or an unnamed one of ours) or empty; a rekordbox stick and any other tree are never planned for. */
function pruefePlanZiel(ordner: string, stickId: string): string {
  let wurzel: string;
  try { wurzel = fs.realpathSync(ordner); } catch { throw new CdjFehler('kein_stick', 'the folder does not exist'); }
  if (!fs.statSync(wurzel).isDirectory()) throw new CdjFehler('kein_stick', 'the target is not a folder');
  const marke = liesMarke(wurzel);
  if (marke !== null) {
    if (marke.id !== null && marke.id !== stickId) throw new CdjFehler('kein_stick', 'the folder holds another stick');
    return wurzel;
  }
  if (fs.readdirSync(wurzel).length === 0) return wurzel;
  const rekordbox = ['export.pdb', 'exportExt.pdb'].some((n) => fs.existsSync(path.join(wurzel, 'PIONEER', 'rekordbox', n)));
  throw new CdjFehler(rekordbox ? 'stick_fremd' : 'ziel_belegt');
}

/**
 * Plan mode: reads the stick's assignment from the registry and its manifest, plans, writes the plan file and returns its id. Nothing is written to
 * the stick. `stickInfo` is the seam for free space and file size limit (a test hands a fixed answer).
 */
export async function planeLauf(
  args: string[], z: QuellenZugang, stickInfo: (wurzel: string) => { frei: number; grenze_bytes: number } = echteStickInfo,
): Promise<{ id: string }> {
  const a = parsePlanArgs(args);
  const { Register } = await import('./assignment.ts');
  const wunsch = new Register(a.register).zuordnung(a.stick);
  const wurzel = pruefePlanZiel(a.ordner, a.stick);
  const manifest = liesManifest(a.register, a.stick, wurzel);
  const plan = await planen({ stickId: a.stick, wurzel, z, wunsch, manifest, stick: stickInfo(wurzel) });
  schreibePlan(a.register, plan);
  return { id: plan.id };
}

// ---- run mode ------------------------------------------------------------------------------------------------------------------------

export interface LaufArgumente { stick: string; plan: string; register: string; ordner: string; cache: string | null; unit: string | null }
const LAUF_AUFRUF = 'usage: export_main.ts --lauf --stick <id> --plan <id> --register <folder> --ordner <mount> [--cache <folder>] [--unit <name>]';

export function parseLaufArgs(args: string[]): LaufArgumente {
  const a: LaufArgumente = { stick: '', plan: '', register: '', ordner: '', cache: null, unit: null };
  for (let i = 0; i < args.length; i++) {
    const o = args[i];
    if (o === '--lauf') continue;
    const wert = (): string => {
      const w = args[i + 1];
      if (w === undefined || w.startsWith('--')) throw new AufrufFehler(`${o} needs a value`);
      i++;
      return w;
    };
    if (o === '--stick') a.stick = wert();
    else if (o === '--plan') a.plan = wert();
    else if (o === '--register') a.register = wert();
    else if (o === '--ordner') a.ordner = wert();
    else if (o === '--cache') a.cache = wert();
    else if (o === '--unit') a.unit = wert();
    else throw new AufrufFehler(`unknown option ${o}`);
  }
  if (a.stick === '' || a.plan === '' || a.register === '' || a.ordner === '') throw new AufrufFehler('--stick, --plan, --register and --ordner are required');
  return a;
}

/** The marker of the stick carries its id before the first write: a fresh folder gets one, an unnamed marker is adopted (the registry knows the name). */
function stickMarkeSetzen(wurzel: string, stickId: string, register: string): void {
  const name = new Register(register).stick(stickId)?.name ?? null;
  const marke = liesMarke(wurzel);
  if (marke === null) schreibeMarke(wurzel, { ...NEUE_MARKE, id: stickId, name });
  else if (marke.id === null) schreibeMarke(wurzel, { ...marke, id: stickId, name: marke.name ?? name });
}

export interface LaufOptionen {
  /** Test seams: the file layer, the abort signal and the progress sink; the context overrides (e.g. a liveness check for the lock). */
  dateien?: (wurzel: string) => Dateien;
  abbruch?: AbortSignal;
  fortschritt?: (e: { track: number; von: number; sha: string }) => void;
  kontext?: Partial<LaufKontext>;
}

/**
 * Run mode: loads the plan file of the stick (`plan_fehlt` when there is none, `plan_veraltet` when its id is another than `--plan`), checks the folder
 * like the plan stage did, then writes the stick to the plan's state. The lock is taken under `--unit` (default `pid:<pid>`).
 */
export async function stickLauf(args: string[], z: QuellenZugang, o: LaufOptionen = {}): Promise<LaufBericht> {
  const a = parseLaufArgs(args);
  pruefeStickId(a.stick);
  const plan = liesPlan(a.register, a.stick);
  if (plan === null) throw new CdjFehler('plan_fehlt');
  if (plan.id !== a.plan) throw new CdjFehler('plan_veraltet', 'the plan file is another than the one asked for');
  const wurzel = pruefePlanZiel(a.ordner, a.stick);
  pruefeStickVorSchreiben(wurzel);
  stickMarkeSetzen(wurzel, a.stick, a.register);
  const ctx: LaufKontext = { z, wurzel, register: a.register, datum: new Date().toISOString().slice(0, 10), unit: a.unit ?? `pid:${process.pid}`,
    pruefeStick: () => pruefeStickVorSchreiben(wurzel), ...o.kontext };
  return fuehreAus(plan, ctx, (o.dateien ?? echteDateien)(wurzel), o.fortschritt ?? (() => {}), o.abbruch ?? new AbortController().signal);
}

// ---- the process entry ---------------------------------------------------------------------------------------------------------------

/** The studio classes at their usual places (the same defaults as the page server); loaded only here, so the tests never import them. */
async function echterZugangVonUmgebung(a: { cache: string | null; ordner: string }): Promise<QuellenZugang> {
  const { Katalog, katalogVorgabe } = await import('../ui/catalog.ts');
  const { Sammlungen } = await import('../ui/collection.ts');
  const { InhaltZugang } = await import('../ui/inhalt/access.ts');
  const { mediathekVorgabe } = await import('../ui/media_library.ts');
  const { ablageOrdner, hotcueOrdnerVorgabe, rasterOrdnerVorgabe } = await import('../ui/paths.ts');
  const { VORGABE } = await import('../cues/server.ts');
  return echterZugang({
    katalog: new Katalog(katalogVorgabe(mediathekVorgabe())), sammlungen: new Sammlungen(ablageOrdner('sammlungen')), inhalt: new InhaltZugang(),
    musikWurzel: VORGABE.wurzel, welleCueCache: VORGABE.cache, welleOrdner: a.cache ?? path.join(a.ordner, 'PIONEER', 'cdj-work', 'welle'),
    cueDaten: VORGABE.daten, hotcueOrdner: hotcueOrdnerVorgabe(), bestand: ablageOrdner('bestand'), rasterOrdner: rasterOrdnerVorgabe(),
  });
}

async function haupt(argv: string[]): Promise<number> {
  const modus = argv.includes('--lauf') ? 'lauf' : argv.includes('--plan') ? 'plan' : 'ordner';
  let a: Argumente | PlanArgumente | LaufArgumente;
  try { a = modus === 'lauf' ? parseLaufArgs(argv) : modus === 'plan' ? parsePlanArgs(argv) : parseArgs(argv); } catch (e) {
    if (!(e instanceof AufrufFehler)) throw e;
    process.stderr.write(`${e.message}\n${modus === 'lauf' ? LAUF_AUFRUF : modus === 'plan' ? PLAN_AUFRUF : AUFRUF}\n`);
    return 2;
  }
  try {
    const z = await echterZugangVonUmgebung(a);
    let rc = 0;
    let bericht: unknown;
    if (modus === 'lauf') {
      const ac = new AbortController();
      const stopp = (): void => ac.abort('abgebrochen');
      process.once('SIGTERM', stopp);
      process.once('SIGINT', stopp);
      const l = await stickLauf(argv, z, { abbruch: ac.signal, fortschritt: (e) => process.stderr.write(`track ${e.track}/${e.von} ${e.sha.slice(0, 8)}\n`) });
      if (l.ende !== 'fertig') rc = 3;
      bericht = l;
    } else bericht = modus === 'plan' ? await planeLauf(argv, z) : await laufe(argv, z);
    process.stdout.write(`${JSON.stringify(bericht, null, 2)}\n`);
    return rc;
  } catch (e) {
    if (!(e instanceof CdjFehler)) throw e;
    process.stdout.write(`${JSON.stringify({ fehler: { grund: e.code, text: e.detail ? `${e.message}: ${e.detail}` : e.message } }, null, 2)}\n`);
    return 1;
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  haupt(process.argv.slice(2)).then((rc) => process.exit(rc), (e: Error) => { process.stderr.write(`${e.stack ?? e.message}\n`); process.exit(1); });
}
