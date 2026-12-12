// A new kit from a folder of sound files (browser plan 5, B15), built on the kit writer of the sampler (legeKitAusAudio): kick first, at most 16 pads,
// everything else is listed. Only the folder's own audio files are read (no recursion). The folder must lie inside the roots the page may read.
import fs from 'node:fs';
import path from 'node:path';
import { KIT_NAME } from '../project/model.ts';
import { erlaubteWurzeln, type Wurzel } from '../importe.ts';
import { KitFehler, kitsOrdnerVon, pruefeKitOrdner } from '../project/kit_storage.ts';
import { dekodiereDateiAsync } from './file.ts';
import { SchnittFehler } from './schnitt.ts';
import { kitSchreibGrund } from './bk_schutz.ts';
import { BANK, KLANG_MAX_FRAMES, bankAusText, baender, bankVorschlag, legeKitAusAudio } from './kit.ts';

export const KIT_PADS_MAX = 16;
export const DEKODIER_VERSUCHE_MAX = 32;
const AUDIO_ENDUNGEN = new Set(['wav', 'aif', 'aiff', 'flac', 'ogg', 'mp3', 'm4a', 'opus']);
const KLASSEN = ['bd', 'sd', 'cp', 'hh', 'perc', null] as const;
type Klasse = typeof KLASSEN[number];

// file-name words (tokens split at anything that is not a letter or digit; a trailing number is allowed: kick01)
const WORTE: Record<'bd' | 'sd' | 'cp' | 'hh' | 'perc', RegExp> = {
  bd: /^(kick|kik|bd|bassdrum)\d*$/,
  sd: /^(snare|snr|sd)\d*$/,
  cp: /^(clap|clp|cp)\d*$/,
  hh: /^(hat|hats|hh|hihat|hihats|ch|oh|openhat|closedhat)\d*$/,
  perc: /^(perc|percussion|tom|toms|rim|rimshot|shaker|conga|bongo|cowbell|clave|tambourine|tamb)\d*$/,
};

/** The class a file name hints at (first word that matches, class order bd, sd, cp, hh, perc), null when it names none. */
export function klasseAusName(datei: string): Klasse {
  const stamm = path.basename(datei, path.extname(datei)).toLowerCase();
  const worte = stamm.split(/[^a-z0-9]+/).filter(Boolean);
  for (const k of ['bd', 'sd', 'cp', 'hh', 'perc'] as const) if (worte.some((w) => WORTE[k].test(w))) return k;
  return null;
}

const drin = (wurzel: string, p: string): boolean => p === wurzel || p.startsWith(wurzel.endsWith(path.sep) ? wurzel : wurzel + path.sep);

export type AusOrdnerOpt = {
  kitsOrdner?: string;
  erlaubt?: () => Wurzel[];                                       // default erlaubteWurzeln()
  dekodiere?: (pfad: string) => Promise<Float32Array>;            // default: ffmpeg through the sampler decoder, at most 60.5 s (KLANG_MAX_FRAMES plus a margin, kit.ts)
};

/** A test instance without a kit folder of its own is refused before any file is decoded (legeKitAusAudio checks again at the write). */
const pruefeKitSchreibenFrueh = (wurzel: string): void => {
  const g = kitSchreibGrund(wurzel);
  if (g !== null) throw new KitFehler(409, 'kit_ordner_fehlt', g);
};

/** The realpath of `pfad`, inside an allowed root; 403 pfad_verboten otherwise. */
export function innerhalb(pfad: unknown, wurzeln: Wurzel[]): string {
  if (typeof pfad !== 'string' || pfad === '' || pfad.includes('\0') || !path.isAbsolute(pfad)) throw new KitFehler(400, 'argument_ungueltig');
  let real: string;
  try { real = fs.realpathSync(path.resolve(pfad)); } catch (e) {
    const c = (e as NodeJS.ErrnoException).code;
    if ((c === 'ENOENT' || c === 'ENOTDIR') && wurzeln.some((w) => drin(w.pfad, path.resolve(pfad)))) throw new KitFehler(404, 'pfad_fehlt');
    throw new KitFehler(403, 'pfad_verboten');
  }
  if (!wurzeln.some((w) => drin(w.pfad, real))) throw new KitFehler(403, 'pfad_verboten');
  return real;
}

type Geladen = { name: string; klasse: Klasse; daten: Float32Array; frames: number };

const GAIN_MAX_DB = 24;
const normierDb = (v: unknown): number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < -24 || v > 0) throw new KitFehler(400, 'argument_ungueltig', 'normieren_db must be a number from -24 to 0');
  return v;
};

/** Peak normalisation of the loaded sounds in place: gain = 10^(db/20) / peak over both channels, at most +24 dB. Returns the gain per sound in dB
 *  and the indices of the sounds that hit the cap. */
function normiere(geladen: Geladen[], db: number): { gain_db: number[]; begrenzt: number[] } {
  const ziel = 10 ** (db / 20), kappe = 10 ** (GAIN_MAX_DB / 20);
  const gain_db: number[] = [], begrenzt: number[] = [];
  geladen.forEach((g, i) => {
    let spitze = 0;
    for (let j = 0; j < g.daten.length; j++) { const v = Math.abs(g.daten[j]); if (v > spitze) spitze = v; }
    let f = ziel / spitze;
    if (f > kappe) { f = kappe; begrenzt.push(i); }
    for (let j = 0; j < g.daten.length; j++) g.daten[j] *= f;
    gain_db.push(Math.round(20 * Math.log10(f) * 100) / 100);
  });
  return { gain_db, begrenzt };
}

/** Writes the kit: the sounds in the order `reihe`, banks per sound, optional normalisation first. Validates the result like the core does. */
async function schreibeKit(a: { name: string; quelle: string; geladen: Geladen[]; banken: string[]; reihe: number[]; normieren_db?: number }, kitsWurzel: string): Promise<{ name: string; pads: number; gain_db?: number[]; begrenzt?: string[] }> {
  const { geladen, reihe } = a;
  const norm = a.normieren_db === undefined ? null : normiere(geladen, a.normieren_db);
  const gesamt = reihe.reduce((s, j) => s + geladen[j].frames, 0);
  const daten = new Float32Array(gesamt * 2);
  const scheiben: { von: number; bis: number }[] = [];
  let pos = 0;
  for (const j of reihe) { daten.set(geladen[j].daten, pos * 2); scheiben.push({ von: pos, bis: pos + geladen[j].frames }); pos += geladen[j].frames; }
  let r: ReturnType<typeof legeKitAusAudio>;
  try {
    r = legeKitAusAudio({ name: a.name, kit: a.name, daten, scheiben, quelle: a.quelle, banken: reihe.map((j) => a.banken[j]) }, { kits: kitsWurzel });
  } catch (e) {
    if (e instanceof SchnittFehler) throw new KitFehler(e.code, e.grund, e.text);
    throw e;
  }
  const p = await pruefeKitOrdner(path.join(kitsWurzel, r.kit));
  if (!p.ok) { fs.rmSync(path.join(kitsWurzel, r.kit), { recursive: true, force: true }); throw new KitFehler(400, p.grund, p.text); }
  return { name: r.kit, pads: p.pads, ...(norm ? { gain_db: reihe.map((j) => norm.gain_db[j]), begrenzt: norm.begrenzt.filter((j) => reihe.includes(j)).map((j) => geladen[j].name) } : {}) };
}

/** Pad names of a folder or file kit (Befund 18): absent = the file-name class, else the band proposal (today's behaviour); `'dateiname'` = one bank per
 *  file from its stem (`bankAusText(stem, 'perc')`); an array = one bank per file, each matching BANK. Checked before anything is decoded. */
export type PadNamen = string[] | 'dateiname';
export function pruefeNamen(namen: unknown, anzahl: number | null): PadNamen | undefined {
  if (namen === undefined || namen === null) return undefined;
  if (namen === 'dateiname') return 'dateiname';
  if (!Array.isArray(namen)) throw new KitFehler(400, 'argument_ungueltig', "namen must be 'dateiname' or a list of bank names, one per file");
  if (anzahl === null) throw new KitFehler(400, 'argument_ungueltig', "namen: a folder takes 'dateiname' only (its order is chosen by the server)");
  if (namen.length !== anzahl) throw new KitFehler(400, 'argument_ungueltig', `namen: ${namen.length} names for ${anzahl} files; give one per file`);
  for (const n of namen) {
    if (typeof n === 'string' && n.includes(':')) throw new KitFehler(400, 'argument_ungueltig', 'namen: give the bank only, the number is counted in pad order');
    if (typeof n !== 'string' || !BANK.test(n)) {
      throw new KitFehler(400, 'argument_ungueltig', `namen: ${JSON.stringify(n)} is not a bank name (a-z, 0-9 and _, starting with a letter, at most 16 characters)`);
    }
  }
  return namen as string[];
}
const stammVon = (datei: string): string => path.basename(datei, path.extname(datei));

/** A new kit from an ordered list of files (1..16 absolute paths inside the allowed roots): the first file becomes pad 36, whatever it is called.
 *  Banks: `namen` (see PadNamen), else the file-name class, else the proposal from the band balance. A file that cannot be decoded, is silent or too long is
 *  refused (nothing is skipped). */
export async function legeKitAusDateien(a: { dateien: unknown; name: string; normieren_db?: unknown; namen?: unknown }, o: AusOrdnerOpt = {}):
  Promise<{ name: string; pads: number; gain_db?: number[]; begrenzt?: string[] }> {
  if (typeof a.name !== 'string' || !KIT_NAME.test(a.name)) throw new KitFehler(400, 'kit_name_ungueltig');
  if (!Array.isArray(a.dateien) || a.dateien.length < 1 || a.dateien.length > KIT_PADS_MAX) {
    throw new KitFehler(400, 'argument_ungueltig', `dateien must be a list of 1 to ${KIT_PADS_MAX} absolute paths`);
  }
  const namen = pruefeNamen(a.namen, a.dateien.length);
  const db = normierDb(a.normieren_db);
  const wurzeln = (o.erlaubt ?? erlaubteWurzeln)();
  const echte = (a.dateien as unknown[]).map((p) => innerhalb(p, wurzeln));
  if (new Set(echte).size !== echte.length) throw new KitFehler(400, 'argument_ungueltig', 'dateien names the same file twice');
  const kitsWurzel = kitsOrdnerVon(o);
  pruefeKitSchreibenFrueh(kitsWurzel);
  try { fs.lstatSync(path.join(kitsWurzel, a.name)); throw new KitFehler(409, 'kit_vorhanden'); } catch (e) { if (e instanceof KitFehler) throw e; }
  const dekodiere = o.dekodiere ?? ((p: string) => dekodiereDateiAsync(p, (KLANG_MAX_FRAMES + 24000) / 48000));
  const geladen: Geladen[] = [];
  for (const real of echte) {
    const n = path.basename(real);
    if (!AUDIO_ENDUNGEN.has(path.extname(n).slice(1).toLowerCase()) || !fs.statSync(real).isFile()) throw new KitFehler(400, 'argument_ungueltig', `${n} is not an audio file`);
    let daten: Float32Array;
    try { daten = await dekodiere(real); } catch { throw new KitFehler(400, 'argument_ungueltig', `${n} cannot be decoded`); }
    const frames = daten.length >> 1;
    let spitze = 0;
    for (let j = 0; j < daten.length; j++) { const v = Math.abs(daten[j]); if (v > spitze) spitze = v; }
    if (frames === 0 || frames > KLANG_MAX_FRAMES || spitze === 0 || !Number.isFinite(spitze)) throw new KitFehler(400, 'argument_ungueltig', `${n} is empty, silent or too long for a kit sound`);
    geladen.push({ name: n, klasse: klasseAusName(n), daten, frames });
  }
  const banken = namen === 'dateiname' ? geladen.map((g) => bankAusText(stammVon(g.name), 'perc'))
    : namen ?? geladen.map((g) => g.klasse ?? bankVorschlag(baender(g.daten, 0, g.frames)));
  return schreibeKit({ name: a.name, quelle: 'dateien', geladen, banken, reihe: geladen.map((_, j) => j), ...(db !== undefined ? { normieren_db: db } : {}) }, kitsWurzel);
}

/** A new kit from the folder's own audio files (kick first, at most 16 pads). `namen: 'dateiname'` names every pad after its file stem (Befund 18); the kick
 *  still goes first. */
export async function legeKitAusOrdner(a: { pfad: string; name: string; normieren_db?: unknown; namen?: unknown }, o: AusOrdnerOpt = {}): Promise<{ name: string; pads: number; uebrig: string[]; gain_db?: number[]; begrenzt?: string[] }> {
  if (typeof a.name !== 'string' || !KIT_NAME.test(a.name)) throw new KitFehler(400, 'kit_name_ungueltig');
  const namen = pruefeNamen(a.namen, null);
  const db = normierDb(a.normieren_db);
  const wurzeln = (o.erlaubt ?? erlaubteWurzeln)();
  const ordner = innerhalb(a.pfad, wurzeln);
  let st: fs.Stats;
  try { st = fs.statSync(ordner); } catch { throw new KitFehler(403, 'pfad_verboten'); }
  if (!st.isDirectory()) throw new KitFehler(400, 'kein_ordner');
  const kitsWurzel = kitsOrdnerVon(o);
  pruefeKitSchreibenFrueh(kitsWurzel);
  try { fs.lstatSync(path.join(kitsWurzel, a.name)); throw new KitFehler(409, 'kit_vorhanden'); } catch (e) { if (e instanceof KitFehler) throw e; }

  // candidates: the folder's own audio files, as readable as the roots allow (a link that leaves them is not read)
  const uebrig: string[] = [];
  const kandidaten: { name: string; pfad: string; klasse: Klasse }[] = [];
  let eintraege: string[];
  try { eintraege = fs.readdirSync(ordner); } catch { throw new KitFehler(403, 'pfad_verboten'); }
  for (const n of eintraege.sort()) {
    if (n.startsWith('.')) continue;
    if (!AUDIO_ENDUNGEN.has(path.extname(n).slice(1).toLowerCase())) continue;
    let real: string;
    try { real = fs.realpathSync(path.join(ordner, n)); if (!fs.statSync(real).isFile()) continue; } catch { uebrig.push(n); continue; }
    if (!wurzeln.some((w) => drin(w.pfad, real))) { uebrig.push(n); continue; }
    kandidaten.push({ name: n, pfad: real, klasse: klasseAusName(n) });
  }
  const rang = (k: Klasse): number => KLASSEN.indexOf(k);
  kandidaten.sort((x, y) => rang(x.klasse) - rang(y.klasse) || (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));

  // decode in that order until there are 16 pads or 32 tries; a failure, a silent or too long file goes to `uebrig`
  const dekodiere = o.dekodiere ?? ((p: string) => dekodiereDateiAsync(p, (KLANG_MAX_FRAMES + 24000) / 48000));
  const geladen: Geladen[] = [];
  let versuche = 0, i = 0;
  for (; i < kandidaten.length && geladen.length < KIT_PADS_MAX && versuche < DEKODIER_VERSUCHE_MAX; i++, versuche++) {
    const k = kandidaten[i];
    try {
      const daten = await dekodiere(k.pfad);
      const frames = daten.length >> 1;
      let spitze = 0;
      for (let j = 0; j < daten.length; j++) { const v = Math.abs(daten[j]); if (v > spitze) spitze = v; }
      if (frames === 0 || frames > KLANG_MAX_FRAMES || spitze === 0 || !Number.isFinite(spitze)) { uebrig.push(k.name); continue; }
      geladen.push({ name: k.name, klasse: k.klasse, daten, frames });
    } catch (e) {
      if (e instanceof SchnittFehler || e instanceof Error) { uebrig.push(k.name); continue; }
      throw e;
    }
  }
  for (; i < kandidaten.length; i++) uebrig.push(kandidaten[i].name);
  if (geladen.length === 0) throw new KitFehler(400, 'ordner_leer');

  // banks: the name's class, else the proposal from the band balance; the first pad is a kick (the deepest file when no name said kick)
  const banken = geladen.map((g) => g.klasse ?? bankVorschlag(baender(g.daten, 0, g.frames)));
  let kick = banken.indexOf('bd');
  if (kick < 0) {
    let tiefste = -1, wert = -1;
    geladen.forEach((g, j) => { const t = baender(g.daten, 0, g.frames).tief; if (t > wert) { wert = t; tiefste = j; } });
    banken[tiefste] = 'bd';
    kick = tiefste;
  }
  const reihe = geladen.map((_, j) => j);
  reihe.splice(reihe.indexOf(kick), 1);
  reihe.unshift(kick);
  if (namen === 'dateiname') geladen.forEach((g, j) => { banken[j] = bankAusText(stammVon(g.name), 'perc'); });   // the order stays kick first

  const e = await schreibeKit({ name: a.name, quelle: `ordner:${path.basename(ordner)}`, geladen, banken, reihe, ...(db !== undefined ? { normieren_db: db } : {}) }, kitsWurzel);
  return { ...e, uebrig };
}
