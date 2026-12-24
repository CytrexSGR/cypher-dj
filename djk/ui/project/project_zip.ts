// A project as one zip (browser plan 5, B13): export of the open project and import into a new slug. Pure folder work around zipwerk.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { alleAudioClips } from './commands.ts';
import { alleZellen, KIT_NAME, pruefeProjekt, type Projekt } from './model.ts';
import { KitFehler, braucheFreienPlatz, installiereKitOrdner, kitsOrdnerVon, pruefeKitOrdner } from './kit_storage.ts';
import { kitNamenImProjekt, schreibeKitBezuegeKarte } from './kit_bezug.ts';
import { findeKopie } from './source_path.ts';
import { installSounds, packSounds, SOUNDS_IN_ZIP } from '../sampler/bar_carry.ts';
import type { KlangOrdner } from '../sampler/bar_sound.ts';
import { AblageFehler, type Projekte } from './storage.ts';
import { VERSIONEN_ORDNER } from './versionen.ts';
import { ZipFehler, entpacke, packe, zipGroesse, type ZipBericht } from './zipwerk.ts';

const drin = (wurzel: string, p: string): boolean => p === wurzel || p.startsWith(wurzel.endsWith(path.sep) ? wurzel : wurzel + path.sep);
const echt = (p: string): string => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/** The resolved paths of the project's audio sources (clips, then loop cells, each sha once) that are NOT collected: no copy in `<project>/audio/` and the
 *  resolved path lies outside the project folder. A source that does not resolve at all is not outside (it cannot be exported, it does not block). */
export function projektAusserhalb(a: { projekt: unknown; projektOrdner: string; quellPfad: (sha: string, hinweis: string) => string | null }): string[] {
  const p = a.projekt as Projekt;
  const wurzel = echt(a.projektOrdner);
  const quellen = [...alleAudioClips(p)].map((c) => ({ sha: c.quelle.sha256, hinweis: c.quelle.pfad_hinweis }))
    .concat([...alleZellen(p)].map((z) => ({ sha: z.sha256, hinweis: z.pfad_hinweis ?? '' })));
  const gesehen = new Set<string>(), aus: string[] = [];
  for (const { sha, hinweis } of quellen) {
    if (gesehen.has(sha)) continue;
    gesehen.add(sha);
    if (findeKopie(a.projektOrdner, sha) !== null) continue;
    const pfad = a.quellPfad(sha, hinweis);
    if (pfad === null || drin(wurzel, echt(pfad))) continue;
    aus.push(pfad);
  }
  return aus;
}

export const EXPORT_OHNE: string[] = [`${VERSIONEN_ORDNER}/`, '.papierkorb/', 'aufnahmen/.laufend-*.json', 'kits/.alt-*', 'kits/.einspielen-*', '.lauf',
  '.sperre', '*.teil', '.klang-uebersprungen.json'];   // skipped marks of the sound round: working state of this studio, not handed over

function ordnerBytes(ordner: string): number {
  let n = 0;
  for (const e of fs.readdirSync(ordner, { withFileTypes: true })) {
    const p = path.join(ordner, e.name);
    if (e.name === VERSIONEN_ORDNER || e.name === '.papierkorb') continue;
    try {
      if (e.isDirectory()) n += ordnerBytes(p);
      else n += fs.statSync(p).size;
    } catch { /* vanished or a dead link */ }
  }
  return n;
}

type Quelle = { sha: string; setze: (h: string) => void; hinweis: string };
/** The audio references of a project (clips of all tracks and takes, their edit originals, then loop cells): the objects themselves, so a caller can
 *  rewrite the hint in place. A loop cell never gets an empty hint (the model check refuses it): the field goes. */
const audioQuellen = (p: Projekt): Quelle[] => [
  ...[...alleAudioClips(p)].flatMap((c) => [c.quelle, ...(c.bearbeitung ? [c.bearbeitung.original] : [])])
    .map((q) => ({ sha: q.sha256, hinweis: q.pfad_hinweis, setze: (h: string) => { q.pfad_hinweis = h; } })),
  ...[...alleZellen(p)].map((z) => ({ sha: z.sha256, hinweis: z.pfad_hinweis ?? '',
    setze: (h: string) => { if (h === '') delete z.pfad_hinweis; else z.pfad_hinweis = h; } })),
];

/** The project-relative form of a hint that names a file inside the project folder (a take, a stem, a bounce, a loop cell file), else null. Dot folders
 *  and `.teil` files do not travel in the zip. */
function imProjekt(ordner: string, hinweis: string): string | null {
  if (hinweis === '' || hinweis.split(/[\\/]/).includes('..')) return null;
  const wurzel = echt(ordner), p = path.isAbsolute(hinweis) ? hinweis : path.join(wurzel, hinweis);
  let datei: string;
  try { if (!fs.statSync(p).isFile()) return null; datei = fs.realpathSync(p); } catch { return null; }
  if (!drin(wurzel, datei)) return null;
  const rel = path.relative(wurzel, datei).split(path.sep).join('/');
  return rel.split('/').some((t) => t.startsWith('.')) || rel.endsWith('.teil') ? null : rel;
}

/** Sets every hint to the project-local copy by sha (`audio/<file>`), else to what `eigen` says (the relative path of an own file), else drops it: an
 *  absolute path of this machine never travels, and a foreign zip cannot point a clip at any file of the importing machine.
 *  Returns whether anything changed. */
export function schreibeHinweiseNeu(projekt: Projekt, kopien: ReadonlyMap<string, string>, eigen: (sha: string, hinweis: string) => string | null): boolean {
  let geaendert = false;
  for (const q of audioQuellen(projekt)) {
    const neu = kopien.get(q.sha) ?? eigen(q.sha, q.hinweis) ?? '';
    if (neu !== q.hinweis) { q.setze(neu); geaendert = true; }
  }
  return geaendert;
}

async function dateiSha(p: string): Promise<string> {
  const h = crypto.createHash('sha256');
  for await (const stueck of fs.createReadStream(p)) h.update(stueck as Buffer);
  return h.digest('hex');
}

/** Every file in `<ordner>/audio/` that would be found for a sha the project names (name ends in `-<sha8>.<ext>`) must really hash to that sha
 *  (streamed, async). A mislabeled file is refused: the decode cache is keyed by sha, a wrong file would poison other projects. */
async function pruefeAudioSha(projekt: Projekt, ordner: string): Promise<void> {
  const audio = path.join(ordner, 'audio');
  let namen: string[];
  try { namen = fs.readdirSync(audio); } catch { return; }
  const geprueft = new Set<string>();
  for (const { sha } of audioQuellen(projekt)) {
    if (!/^[0-9a-f]{8}/.test(sha)) continue;
    const ende = new RegExp(`-${sha.slice(0, 8)}\\.[^./]+$`);
    for (const n of namen.filter((x) => ende.test(x)).sort()) {
      const key = `${sha}/${n}`;
      if (geprueft.has(key)) continue;
      geprueft.add(key);
      const f = path.join(audio, n);
      if (!fs.statSync(f).isFile()) continue;
      if ((await dateiSha(f)) !== sha) throw new KitFehler(409, 'audio_sha_falsch',
        `the audio file audio/${n} does not match the sha256 the project names for it`, `audio/${n}`);
    }
  }
}

/** The relative hints of an unpacked zip that may stay: an own file with exactly the named content (the decode cache is keyed by sha). Keys `<sha> <hint>`. */
async function eigeneDateien(projekt: Projekt, ordner: string): Promise<Set<string>> {
  const gut = new Set<string>(), shas = new Map<string, string>();
  for (const { sha, hinweis } of audioQuellen(projekt)) {
    if (path.isAbsolute(hinweis) || imProjekt(ordner, hinweis) !== hinweis) continue;
    let ist = shas.get(hinweis);
    if (ist === undefined) shas.set(hinweis, ist = await dateiSha(path.join(ordner, hinweis)));
    if (ist === sha) gut.add(`${sha} ${hinweis}`);
  }
  return gut;
}

const TON_DATEI = /\.(wav|flac|aiff?|mp3|ogg|opus|m4a|f32)$/i;
/** The audio files of the project's own folders, relative: no dot entries, not the kits, not the collected copies. */
function tonDateien(ordner: string, rel = ''): string[] {
  return fs.readdirSync(path.join(ordner, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((e) => {
    if (e.name.startsWith('.') || (rel === '' && (e.name === 'kits' || e.name === 'audio'))) return [];
    const r = rel === '' ? e.name : `${rel}/${e.name}`;
    return e.isDirectory() ? tonDateien(ordner, r) : e.isFile() && TON_DATEI.test(e.name) ? [r] : [];
  });
}

/** Zips exported before 2026-12-23 carry no hint for any own file although the file is inside: it is found again by its content. sha -> relative path. */
async function nachInhalt(projekt: Projekt, ordner: string): Promise<Map<string, string>> {
  const gesucht = new Set(audioQuellen(projekt).filter((q) => q.hinweis === '' && findeKopie(ordner, q.sha) === null).map((q) => q.sha));
  const gefunden = new Map<string, string>();
  for (const rel of gesucht.size > 0 ? tonDateien(ordner) : []) {
    const sha = await dateiSha(path.join(ordner, rel));
    if (gesucht.has(sha)) gefunden.set(sha, rel);
    if (gefunden.size === gesucht.size) break;
  }
  return gefunden;
}

/** `audio/<file>` of the collected copy of every sha the project names (those without a copy are absent from the map). */
function kopienVon(projekt: Projekt, ordner: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const { sha } of audioQuellen(projekt)) {
    const k = findeKopie(ordner, sha);
    if (k !== null) m.set(sha, `audio/${path.basename(k)}`);
  }
  return m;
}

const zipText = (grund: string, was: 'export' | 'import'): string => (grund === 'zu_gross_entpackt'
  ? (was === 'export' ? 'the project is larger than 4 GiB and cannot be exported as one zip' : 'the zip unpacks to more than 4 GiB')
  : grund === 'zu_viele_eintraege' ? `the ${was === 'export' ? 'project holds' : 'zip holds'} too many files for one zip`
    : `the zip was refused: ${grund}`);

/** Zips the project folder (new file `zip`). Every kit the project names travels: the project's own `kits/<name>/` first, else the one of the kit folder
 *  (409 kit_fehlt naming the kits found nowhere). In the zip's project.json the audio hints become `audio/<copy>` or the relative path of an own file.
 *  The drum sounds its tracks play travel as `drum-sounds/` (sampler/bar_carry.ts). */
export async function exportiereProjekt(a: { ordner: string; zip: string; kitsOrdner?: string; sounds?: KlangOrdner; frei?: (o: string) => number }):
Promise<ZipBericht> {
  const ordner = fs.realpathSync(a.ordner);
  let projekt: Projekt;
  try { projekt = JSON.parse(fs.readFileSync(path.join(ordner, 'project.json'), 'utf8')) as Projekt; }
  catch { throw new KitFehler(409, 'projekt_ungueltig', 'project.json is not readable JSON'); }
  const kitOpt = a.kitsOrdner !== undefined ? { kitsOrdner: a.kitsOrdner } : undefined;
  const dazu: [string, string][] = [], fehlt: string[] = [];
  let kitBytes = 0;
  for (const name of kitNamenImProjekt(projekt)) {
    const eigen = path.join(ordner, 'kits', name), global = path.join(kitsOrdnerVon(kitOpt), name);
    const quelle = !KIT_NAME.test(name) ? null : fs.existsSync(path.join(eigen, 'kit.json')) ? eigen : fs.existsSync(path.join(global,
      'kit.json')) ? global : null;
    if (quelle === null) { fehlt.push(name); continue; }
    const p = await pruefeKitOrdner(quelle);
    if (!p.ok) throw new KitFehler(409, 'kit_ungueltig', `kit ${name}: ${p.text}`);
    if (quelle === global) { dazu.push([`kits/${name}`, global]); kitBytes += p.bytes; }
  }
  if (fehlt.length > 0) throw new KitFehler(409, 'kit_fehlt',
    `the project uses ${fehlt.length === 1 ? 'a kit' : 'kits'} that cannot be found: ${fehlt.join(', ')}`, fehlt.join(','));
  braucheFreienPlatz(path.dirname(a.zip), ordnerBytes(ordner) + kitBytes, a.frei);
  const ersatz = path.join(path.dirname(a.zip), `.projekt-${crypto.randomBytes(5).toString('hex')}.json`);
  const klaenge = path.join(path.dirname(a.zip), `.projekt-${crypto.randomBytes(5).toString('hex')}.sounds`);
  try {
    if (packSounds(JSON.stringify(projekt), klaenge, a.sounds) > 0) dazu.push([SOUNDS_IN_ZIP, klaenge]);
    const ersetze: Record<string, string> = {};
    if (schreibeHinweiseNeu(projekt, kopienVon(projekt, ordner), (_sha, h) => imProjekt(ordner, h))) {
      fs.writeFileSync(ersatz, JSON.stringify(projekt, null, 1) + '\n');
      ersetze['project.json'] = ersatz;
    }
    return await packe(a.ordner, a.zip, { ohne: EXPORT_OHNE, dazu, ersetze });
  } catch (e) {
    if (e instanceof ZipFehler) {
      if (e.grund === 'platte_voll') throw new KitFehler(507, 'platte_voll');
      throw new KitFehler(e.grund === 'zu_gross_entpackt' || e.grund === 'zu_viele_eintraege' ? 413 : 500, 'zip_abgelehnt', zipText(e.grund, 'export'),
        e.grund);
    }
    throw e;
  } finally { fs.rmSync(ersatz, { force: true }); fs.rmSync(klaenge, { recursive: true, force: true }); }
}

/** English text for a failure of the project check (its messages are German in model.ts); the original stays in `detail`. */
function projektFehlerText(f: string): { text: string; detail?: string } {
  const e = f.replace(/unbekanntes Feld/g, 'unknown field');
  return /[äöüÄÖÜß]|\b(erwartet|muss|fehlt|ungültig|ungueltig|zu viele|nicht)\b/.test(e) ? { text: 'project.json did not pass the project checks',
    detail: f } : { text: e, ...(e !== f ? { detail: f } : {}) };
}

/** Zips exported before 2026-12-23 carry `pfad_hinweis: ""` in loop cells, which the model check refuses: the empty field goes. */
function ohneLeereZellHinweise(datei: string, roh: unknown): void {
  type Spuren = { spuren?: ({ zellen?: ({ pfad_hinweis?: unknown } | null)[] } | null)[] };
  const spuren = (roh as Spuren | null)?.spuren;
  let geaendert = false;
  for (const s of Array.isArray(spuren) ? spuren : []) {
    for (const z of Array.isArray(s?.zellen) ? s.zellen : []) if (z && z.pfad_hinweis === '') { delete z.pfad_hinweis; geaendert = true; }
  }
  if (geaendert) fs.writeFileSync(datei, JSON.stringify(roh, null, 1) + '\n');   // nimmAuf reads the file again
}

/** Removes the leftovers of a crashed export or import (`.import-*`, `.einspielen-*`, `.export-*`) older than `maxAlterMs` under the projects root. */
export function raeumeProjektReste(wurzel: string, maxAlterMs = 10 * 60_000): number {
  let n = 0;
  let namen: string[];
  try { namen = fs.readdirSync(wurzel); } catch { return 0; }
  for (const name of namen) {
    if (!/^\.(import|einspielen|export)-/.test(name)) continue;
    const p = path.join(wurzel, name);
    try {
      const st = fs.lstatSync(p);
      if (Date.now() - st.mtimeMs < maxAlterMs) continue;
      fs.rmSync(p, { recursive: true, force: true }); n++;
    } catch { /* best effort */ }
  }
  return n;
}

const zufall = (): string => crypto.randomBytes(5).toString('hex');

export type ImportBericht = { slug: string; kits_umbenannt: { alt: string; neu: string }[] };

/** Imports a project zip as a new project (never opens it). Every refusal before the kits are installed writes nothing. */
export async function importiereProjektZip(zip: string, o: { projekte: Projekte; kitsOrdner?: string; sounds?: KlangOrdner; frei?: (o: string) => number }):
Promise<ImportBericht> {
  const wurzel = o.projekte.wurzelPfad;
  const kitOpt = o.kitsOrdner !== undefined ? { kitsOrdner: o.kitsOrdner } : undefined;
  const ent = path.join(wurzel, `.import-${zufall()}`);
  try {
    // (1) the room for the unpacked project
    const g = await zipGroesse(zip).catch((e: unknown) => { throw e instanceof ZipFehler ? new KitFehler(400, 'zip_abgelehnt',
      `the zip was refused: ${e.grund}`) : e; });
    braucheFreienPlatz(wurzel, g.bytes, o.frei);
    // (2) unpack into a dot folder
    try { await entpacke(zip, ent); } catch (e) {
      if (e instanceof ZipFehler) throw new KitFehler(400, 'zip_abgelehnt', `the zip was refused: ${e.grund}`);
      throw e;
    }
    // (3) project.json must exist and pass the checks of opening
    const pj = path.join(ent, 'project.json');
    if (!fs.existsSync(pj)) throw new KitFehler(400, 'projekt_json_fehlt');
    let roh: unknown;
    try { roh = JSON.parse(fs.readFileSync(pj, 'utf8')); } catch { throw new KitFehler(409, 'projekt_ungueltig', 'project.json is not readable JSON'); }
    ohneLeereZellHinweise(pj, roh);
    const pr = pruefeProjekt(roh);
    if ('fehler' in pr) { const f = projektFehlerText(pr.fehler); throw new KitFehler(409, 'projekt_ungueltig', f.text, f.detail); }
    await pruefeAudioSha(pr.projekt, ent);
    const kopien = kopienVon(pr.projekt, ent);
    const eigene = await eigeneDateien(pr.projekt, ent);
    const wiedergefunden = await nachInhalt(pr.projekt, ent);
    // (4) the project's own kits: every valid-named folder must be a good kit; folders with other names (.alt-*, Bad Name) are never installed
    const kitsDir = path.join(ent, 'kits');
    const kits: string[] = [];
    let summe = 0;
    const benannt = new Set(kitNamenImProjekt(pr.projekt));   // kits the project does not name are never installed
    if (fs.existsSync(kitsDir)) {
      if (!fs.lstatSync(kitsDir).isDirectory()) throw new KitFehler(400, 'kit_ungueltig', 'kits in the zip must be a folder, not a file');
      for (const e of fs.readdirSync(kitsDir, { withFileTypes: true })) {
        if (!e.isDirectory() || !KIT_NAME.test(e.name) || !benannt.has(e.name)) continue;
        const p = await pruefeKitOrdner(path.join(kitsDir, e.name));
        if (!p.ok) throw new KitFehler(400, 'kit_ungueltig', `kit ${e.name}: ${p.text}`);
        summe += p.bytes; kits.push(e.name);
      }
    }
    if (kits.length > 0) braucheFreienPlatz(kitsOrdnerVon(kitOpt), summe, o.frei);
    // (5) install the kits; all renames are known before any reference or folder moves
    const umbenannt: { alt: string; neu: string }[] = [];
    try {
      for (const name of kits) {
        const r = await installiereKitOrdner(path.join(kitsDir, name), name, kitOpt);
        if (r.umbenannt) umbenannt.push(r.umbenannt);
      }
      const karte = new Map(umbenannt.map((u) => [u.alt, u.neu] as const));
      // the project's own kit folders follow in two phases (a chain x to x-h and x-h to x-h-h2 must not collide)
      const zwischen = umbenannt.map((u) => ({ ...u, tmp: path.join(kitsDir, `.umbenennen-${zufall()}`) }));
      for (const u of zwischen) fs.renameSync(path.join(kitsDir, u.alt), u.tmp);
      for (const u of zwischen) {
        if (fs.existsSync(path.join(kitsDir, u.neu))) fs.rmSync(u.tmp, { recursive: true, force: true });   // the same kit is already there
        else fs.renameSync(u.tmp, path.join(kitsDir, u.neu));
      }
      // the drum sounds go into this computer's folders, not into the project
      installSounds(path.join(ent, SOUNDS_IN_ZIP), o.sounds);
      fs.rmSync(path.join(ent, SOUNDS_IN_ZIP), { recursive: true, force: true });
      // (6) take the project in under a new slug, references rewritten in one pass, audio hints point at the local copies, frozen files (cache) do not travel
      const r = o.projekte.nimmAuf(ent, (p) => {
        schreibeKitBezuegeKarte(p, karte);
        schreibeHinweiseNeu(p, kopien, (sha, h) => (h === '' ? wiedergefunden.get(sha) ?? null : eigene.has(`${sha} ${h}`) ? h : null));
        for (const s of p.spuren) if (s.freeze !== undefined && s.freeze !== null && typeof s.freeze === 'object') s.freeze = null;
        return p;
      });
      return { slug: r.slug, kits_umbenannt: umbenannt };
    } catch (e) {
      if (e instanceof AblageFehler) throw new KitFehler(e.code, e.fehler, e.message);
      if (e instanceof KitFehler) throw e;
      const t = e as Error;
      throw new KitFehler(500, 'kit_fehler', `the import failed (${t.message}); kits that were already installed stay, they are harmless`);
    }
  } finally { fs.rmSync(ent, { recursive: true, force: true }); }
}
