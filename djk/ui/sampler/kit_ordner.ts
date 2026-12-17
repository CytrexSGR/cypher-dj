// A new kit from a folder of sound files (browser plan 5, B15), built on the kit writer of the sampler (legeKitAusAudio): kick first, up to 128 pads
// (notes 36..127, then 0..35), everything else is listed. The folder's own audio files are read; `rekursiv` reads the sub folders too (the folder name
// stands in for a class a plain file name lacks). Banks with several variants (`bd:0..n`) get a round-robin group. The folder must lie inside the roots
// the page may read. The pieces (collect, decode, banks) are shared with the append to a running kit (project/kit_anhaengen.ts).
import fs from 'node:fs';
import path from 'node:path';
import { KIT_NAME } from '../project/model.ts';
import { erlaubteWurzeln, type Wurzel } from '../importe.ts';
import { KitFehler, kitsOrdnerVon, pruefeKitOrdner } from '../project/kit_storage.ts';
import { dekodiereDateiAsync } from './file.ts';
import { SchnittFehler } from './schnitt.ts';
import { kitSchreibGrund } from './bk_schutz.ts';
import { BANK, KLANG_MAX_FRAMES, bankAusText, baender, bankVorschlag, freieNotenReihe, legeKitAusAudio } from './kit.ts';

export const KIT_PADS_MAX = 128;
export const DEKODIER_VERSUCHE_MAX = 512;
const ORDNER_TIEFE_MAX = 6;          // sub folder levels read with `rekursiv`
const KANDIDATEN_MAX = 2000;         // audio files looked at in one folder tree
const KIT_BYTES_MAX = 256 * 1024 * 1024;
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

/** The class a folder name hints at (`kicks`, `Snare`, `hats 2`): as `klasseAusName`, and a trailing plural s is ignored. */
export function klasseAusOrdnerName(ordner: string): Klasse {
  const worte = ordner.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (const k of ['bd', 'sd', 'cp', 'hh', 'perc'] as const) if (worte.some((w) => WORTE[k].test(w) || WORTE[k].test(w.replace(/s(\d*)$/, '$1')))) return k;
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

export type Geladen = { name: string; klasse: Klasse; daten: Float32Array; frames: number };
export type Kandidat = { name: string; pfad: string; klasse: Klasse };

const GAIN_MAX_DB = 24;
export const normierDb = (v: unknown): number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < -24 || v > 0) throw new KitFehler(400, 'argument_ungueltig', 'normieren_db must be a number from -24 to 0');
  return v;
};

/** Peak normalisation of the loaded sounds in place: gain = 10^(db/20) / peak over both channels, at most +24 dB. Returns the gain per sound in dB
 *  and the indices of the sounds that hit the cap. */
export function normiere(geladen: Geladen[], db: number): { gain_db: number[]; begrenzt: number[] } {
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

/** Writes the kit: the sounds in the order `reihe`, banks per sound, optional normalisation first. The notes run 36..127, then 0..35 (freieNotenReihe);
 *  a bank with several variants gets a round-robin group. Validates the result like the core does. */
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
    r = legeKitAusAudio({ name: a.name, kit: a.name, daten, scheiben, quelle: a.quelle, banken: reihe.map((j) => a.banken[j]), noten: freieNotenReihe(new Set(), reihe.length), gruppen: true }, { kits: kitsWurzel });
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
export const standardDekodierer = (): ((p: string) => Promise<Float32Array>) => (p: string) => dekodiereDateiAsync(p, (KLANG_MAX_FRAMES + 24000) / 48000);

/** Decodes one file and checks it is a usable kit sound (not empty, not silent, not longer than 60 s); 400 argument_ungueltig otherwise. */
export async function dekodiereStreng(real: string, dekodiere: (p: string) => Promise<Float32Array>): Promise<Geladen> {
  const n = path.basename(real);
  if (!AUDIO_ENDUNGEN.has(path.extname(n).slice(1).toLowerCase()) || !fs.statSync(real).isFile()) throw new KitFehler(400, 'argument_ungueltig', `${n} is not an audio file`);
  let daten: Float32Array;
  try { daten = await dekodiere(real); } catch { throw new KitFehler(400, 'argument_ungueltig', `${n} cannot be decoded`); }
  const frames = daten.length >> 1;
  let spitze = 0;
  for (let j = 0; j < daten.length; j++) { const v = Math.abs(daten[j]); if (v > spitze) spitze = v; }
  if (frames === 0 || frames > KLANG_MAX_FRAMES || spitze === 0 || !Number.isFinite(spitze)) throw new KitFehler(400, 'argument_ungueltig', `${n} is empty, silent or too long for a kit sound`);
  return { name: n, klasse: klasseAusName(n), daten, frames };
}

/** Decodes the candidates one by one with `dekodiereStreng` and stops at the first one that would take the sum past `bytes` (4 bytes x 2 channels per frame),
 *  before the next file is decoded: the error is `ueber`, so the memory held never exceeds the kit limit by more than one file. */
export async function dekodiereListe(kandidaten: Kandidat[], dekodiere: (p: string) => Promise<Float32Array>, bytes: number, ueber: (mib: number) => KitFehler): Promise<Geladen[]> {
  const geladen: Geladen[] = [];
  let summe = 0;
  for (const k of kandidaten) {
    const g = await dekodiereStreng(k.pfad, dekodiere);
    summe += g.frames * 8;
    if (summe > bytes) throw ueber(Math.ceil(summe / 1048576));
    geladen.push(g);
  }
  return geladen;
}

/** The absolute paths of `dateien` (1..128, no duplicates) as candidates; each must lie inside the roots. */
export function kandidatenAusDateien(dateien: unknown, wurzeln: Wurzel[]): Kandidat[] {
  if (!Array.isArray(dateien) || dateien.length < 1 || dateien.length > KIT_PADS_MAX) {
    throw new KitFehler(400, 'argument_ungueltig', `dateien must be a list of 1 to ${KIT_PADS_MAX} absolute paths`);
  }
  const echte = (dateien as unknown[]).map((p) => innerhalb(p, wurzeln));
  if (new Set(echte).size !== echte.length) throw new KitFehler(400, 'argument_ungueltig', 'dateien names the same file twice');
  return echte.map((pfad) => ({ name: path.basename(pfad), pfad, klasse: klasseAusName(pfad) }));
}

/** The audio files of a folder as candidates, sorted by class (bd, sd, cp, hh, perc, other), then by name; `rekursiv` reads the sub folders too (at most
 *  6 levels, 2000 files, no dot entries; a link that leaves the roots is not followed). A file whose name says no class takes the class of the nearest folder
 *  below `ordner` that does. `uebrig` lists what could not be read. */
export function sammleOrdner(ordner: string, wurzeln: Wurzel[], rekursiv: boolean): { kandidaten: Kandidat[]; uebrig: string[] } {
  const uebrig: string[] = [], kandidaten: Kandidat[] = [];
  const besucht = new Set<string>();
  const geh = (dir: string, rel: string[], tiefe: number): void => {
    let real: string;
    try { real = fs.realpathSync(dir); } catch { return; }
    if (besucht.has(real) || !wurzeln.some((w) => drin(w.pfad, real))) return;
    besucht.add(real);
    let eintraege: string[];
    try { eintraege = fs.readdirSync(dir).sort(); } catch { if (tiefe === 0) throw new KitFehler(403, 'pfad_verboten'); return; }
    for (const n of eintraege) {
      if (n.startsWith('.') || kandidaten.length >= KANDIDATEN_MAX) continue;
      const voll = path.join(dir, n);
      let st: fs.Stats;
      try { st = fs.statSync(voll); } catch { if (AUDIO_ENDUNGEN.has(path.extname(n).slice(1).toLowerCase())) uebrig.push([...rel, n].join('/')); continue; }
      if (st.isDirectory()) { if (rekursiv && tiefe < ORDNER_TIEFE_MAX) geh(voll, [...rel, n], tiefe + 1); continue; }
      if (!AUDIO_ENDUNGEN.has(path.extname(n).slice(1).toLowerCase()) || !st.isFile()) continue;
      let echt: string;
      try { echt = fs.realpathSync(voll); } catch { uebrig.push([...rel, n].join('/')); continue; }
      if (!wurzeln.some((w) => drin(w.pfad, echt))) { uebrig.push([...rel, n].join('/')); continue; }
      let klasse = klasseAusName(n);
      for (let k = rel.length - 1; klasse === null && k >= 0; k--) klasse = klasseAusOrdnerName(rel[k]);
      kandidaten.push({ name: [...rel, n].join('/'), pfad: echt, klasse });
    }
  };
  geh(ordner, [], 0);
  const rang = (k: Klasse): number => KLASSEN.indexOf(k);
  kandidaten.sort((x, y) => rang(x.klasse) - rang(y.klasse) || (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
  return { kandidaten, uebrig };
}

/** Decodes the candidates in order until `max` sounds are in, `DEKODIER_VERSUCHE_MAX` tries are used or `bytes` would be passed; a failure, a silent
 *  or too long file goes to `uebrig`, and so does everything not tried. */
export async function ladeKandidaten(kandidaten: Kandidat[], o: { max: number; bytes?: number; dekodiere?: (p: string) => Promise<Float32Array> }):
  Promise<{ geladen: Geladen[]; uebrig: string[] }> {
  const dekodiere = o.dekodiere ?? standardDekodierer();
  const geladen: Geladen[] = [], uebrig: string[] = [];
  let versuche = 0, bytes = 0, i = 0;
  for (; i < kandidaten.length && geladen.length < o.max && versuche < DEKODIER_VERSUCHE_MAX; i++, versuche++) {
    const k = kandidaten[i];
    try {
      const daten = await dekodiere(k.pfad);
      const frames = daten.length >> 1;
      let spitze = 0;
      for (let j = 0; j < daten.length; j++) { const v = Math.abs(daten[j]); if (v > spitze) spitze = v; }
      if (frames === 0 || frames > KLANG_MAX_FRAMES || spitze === 0 || !Number.isFinite(spitze)) { uebrig.push(k.name); continue; }
      if (bytes + frames * 8 > (o.bytes ?? KIT_BYTES_MAX)) { uebrig.push(k.name); continue; }   // the kit holds 256 MiB: a smaller file may still fit
      bytes += frames * 8;
      geladen.push({ name: k.name, klasse: k.klasse, daten, frames });
    } catch (e) {
      if (e instanceof SchnittFehler || e instanceof Error) { uebrig.push(k.name); continue; }
      throw e;
    }
  }
  for (; i < kandidaten.length; i++) uebrig.push(kandidaten[i].name);
  return { geladen, uebrig };
}

/** The bank of every sound: `namen` ('dateiname' or one per sound), else the name's class, else the proposal from the band balance. */
export function bankenVon(geladen: Geladen[], namen: PadNamen | undefined): string[] {
  return namen === 'dateiname' ? geladen.map((g) => bankAusText(stammVon(g.name), 'perc'))
    : namen ?? geladen.map((g) => g.klasse ?? bankVorschlag(baender(g.daten, 0, g.frames)));
}

/** A new kit from an ordered list of files (1..128 absolute paths inside the allowed roots): the first file becomes pad 36, whatever it is called.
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
  const kandidaten = kandidatenAusDateien(a.dateien, wurzeln);
  const kitsWurzel = kitsOrdnerVon(o);
  pruefeKitSchreibenFrueh(kitsWurzel);
  try { fs.lstatSync(path.join(kitsWurzel, a.name)); throw new KitFehler(409, 'kit_vorhanden'); } catch (e) { if (e instanceof KitFehler) throw e; }
  const dekodiere = o.dekodiere ?? standardDekodierer();
  const geladen = await dekodiereListe(kandidaten, dekodiere, KIT_BYTES_MAX, (mib) => new KitFehler(400, 'argument_ungueltig', `the sounds are more than ${mib} MiB, a kit holds at most 256 MiB`));
  return schreibeKit({ name: a.name, quelle: 'dateien', geladen, banken: bankenVon(geladen, namen), reihe: geladen.map((_, j) => j), ...(db !== undefined ? { normieren_db: db } : {}) }, kitsWurzel);
}

/** The first pad is a kick: the bank `bd` when a file name said kick, else the deepest sound is called `bd` and comes first. Returns the pad order (indices). */
export function kickZuerst(geladen: Geladen[], banken: string[]): number[] {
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
  return reihe;
}

/** The checks every folder import makes before it reads a file: a folder inside the roots, the name free, the kit folder writable. */
export function pruefeOrdnerQuelle(pfad: unknown, o: AusOrdnerOpt): string {
  const wurzeln = (o.erlaubt ?? erlaubteWurzeln)();
  const ordner = innerhalb(pfad, wurzeln);
  let st: fs.Stats;
  try { st = fs.statSync(ordner); } catch { throw new KitFehler(403, 'pfad_verboten'); }
  if (!st.isDirectory()) throw new KitFehler(400, 'kein_ordner');
  return ordner;
}

/** A new kit from the folder's own audio files (kick first, up to 128 pads); `rekursiv` reads the sub folders too. `namen: 'dateiname'` names every pad after
 *  its file stem (Befund 18); the kick still goes first. */
export async function legeKitAusOrdner(a: { pfad: string; name: string; normieren_db?: unknown; namen?: unknown; rekursiv?: unknown }, o: AusOrdnerOpt = {}):
  Promise<{ name: string; pads: number; uebrig: string[]; gain_db?: number[]; begrenzt?: string[] }> {
  if (typeof a.name !== 'string' || !KIT_NAME.test(a.name)) throw new KitFehler(400, 'kit_name_ungueltig');
  const namen = pruefeNamen(a.namen, null);
  const db = normierDb(a.normieren_db);
  if (a.rekursiv !== undefined && a.rekursiv !== null && typeof a.rekursiv !== 'boolean') throw new KitFehler(400, 'argument_ungueltig', 'rekursiv must be true or false');
  const wurzeln = (o.erlaubt ?? erlaubteWurzeln)();
  const ordner = pruefeOrdnerQuelle(a.pfad, o);
  const kitsWurzel = kitsOrdnerVon(o);
  pruefeKitSchreibenFrueh(kitsWurzel);
  try { fs.lstatSync(path.join(kitsWurzel, a.name)); throw new KitFehler(409, 'kit_vorhanden'); } catch (e) { if (e instanceof KitFehler) throw e; }

  const { kandidaten, uebrig } = sammleOrdner(ordner, wurzeln, a.rekursiv === true);
  const g = await ladeKandidaten(kandidaten, { max: KIT_PADS_MAX, ...(o.dekodiere ? { dekodiere: o.dekodiere } : {}) });
  uebrig.push(...g.uebrig);
  const geladen = g.geladen;
  if (geladen.length === 0) throw new KitFehler(400, 'ordner_leer');

  // banks: the name's class, else the proposal from the band balance; the first pad is a kick (the deepest file when no name said kick)
  const banken = geladen.map((x) => x.klasse ?? bankVorschlag(baender(x.daten, 0, x.frames)));
  const reihe = kickZuerst(geladen, banken);
  if (namen === 'dateiname') geladen.forEach((x, j) => { banken[j] = bankAusText(stammVon(x.name), 'perc'); });   // the order stays kick first

  const e = await schreibeKit({ name: a.name, quelle: `ordner:${path.basename(ordner)}`, geladen, banken, reihe, ...(db !== undefined ? { normieren_db: db } : {}) }, kitsWurzel);
  return { ...e, uebrig };
}
