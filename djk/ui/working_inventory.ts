// Arbeitsbestand <arbeitsbestand>/<material_id>/fassungen/<bpm·1000>_r<n>/ (INTERFACES §6.4, ADR 015), 60m-Nachtrag.
// Form von Plan 36 F2 / Task 5 (docs/superpowers/plans/2026-09-23-djk-36-kiste-laden-vorhoeren.md:164, :1336 ff.) und
// Plan 31 N4, damit 36 den Schritt unverändert in den Leitstand übernehmen kann: kopiert fassung.json und die
// Audiodateien, die der Kern lädt (basis.f32, oder die vier Stems, wenn analyse_quelle = stems, §4.4), in
// <arbeitsbestand>/.kopie-<pid>-<n>; jede Audiodatei wird beim Kopieren gegen Größe (frames · 2 · 4) und sha256 aus
// fassung.json geprüft (§13.2); sichtbar wird die Fassung erst per rename des ganzen Ordners. Bei jedem Fehler wird der
// .kopie-Ordner entfernt: es bleibt keine halbe Kopie liegen. Fertige Fassungen löscht nur raeumeFassungen (see the end of the file):
// versions that no deck holds and that are not among the most recently loaded ones up to a byte cap.
// Pad shots (spec 3.7): the cutter adds schuesse/<nr>.f32 and a list entry to a version of the store at any time. They are copied
// with the version, each checked against size and sha256 of its entry; a shot that is new to a version already in the working
// stock is copied alone (shot file first, then the list, each by rename), and the copy of fassung.json follows the store's.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { isDeepStrictEqual } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { storeLock } from '../conductor/src/store_lock.ts';

export type KopieCode = 'material_fehlt' | 'pruefung';

export class KopieFehler extends Error {
  readonly code: KopieCode;
  constructor(code: KopieCode, text: string) { super(text); this.code = code; }
}

// kopiert: the version was copied now; schuesse_neu: shots copied in this call (also into a version that was already there)
export interface KopieErgebnis { ordner: string; kopiert: boolean; bytes: number; dauer_ms: number; mit_stems: 0 | 1; schuesse_neu: number }

interface Datei { rel: string; sha256: string; frames: number }
interface FassungKopf {
  material_id: string; basis_bpm: number; fassung: number; datei: string; frames: number; sha256: string;
  analyse_quelle: string; stems: Record<string, { datei: string; sha256: string; frames: number }>;
  schuesse?: { nr: number; datei: string; sha256: string; frames: number }[];
}

const STEMS = ['drums', 'bass', 'vocals', 'other'] as const;
const PRAEFIX = '.kopie-';
let zaehler = 0;
// Marks a version as loaded just now: the mtime of its fassung.json is the recency the clean-up goes by (best effort).
function touch(ziel: string): void {
  try { const t = new Date(); fs.utimesSync(path.join(ziel, 'fassung.json'), t, t); } catch { /* read-only or gone: the clean-up sees the old mtime */ }
}
const laufend = new Map<string, Promise<KopieErgebnis>>();

// Wie Plan 36 bestand_index.ts: 128000_r1
export function fassungsName(basis_bpm: number, fassung: number): string {
  return `${Math.round(basis_bpm * 1000)}_r${fassung}`;
}
export function fassungsOrdner(wurzel: string, material_id: string, basis_bpm: number, fassung: number): string {
  return path.join(wurzel, material_id, 'fassungen', fassungsName(basis_bpm, fassung));
}

// Vorgabe wie kern.toml (§2.1) mit Prüfinstanz (Z2, kern.toml:5 „schreibt /cypherdj/ in Pfaden zu /cypherdj-<i>/ um“)
export { arbeitsbestandVorgabe } from './paths.ts';   // Plan d1-s1 Task 7: Vorgabe lebt in paths.ts

// Ein Dateipfad aus fassung.json bestimmt, wo gelesen und geschrieben wird: nur relativ, ohne '..', ohne leere oder
// '.'-Glieder, ohne Backslash und NUL, damit er unter dem Fassungsordner bleibt (Befund 1 der adversarialen Prüfung).
export function pruefePfad(rel: unknown, feld: string): string {
  if (typeof rel !== 'string' || rel === '' || rel.includes('\\') || rel.includes('\0') || path.isAbsolute(rel)
    || rel.split('/').some((g) => g === '' || g === '.' || g === '..')) {
    throw new KopieFehler('pruefung', `fassung.json: Pfad ${feld} = ${JSON.stringify(rel)} ist nicht relativ unter dem Fassungsordner`);
  }
  return rel;
}

function audioDateien(fj: FassungKopf): { mit_stems: 0 | 1; dateien: Datei[] } {
  if (fj.analyse_quelle === 'stems') {
    return {
      mit_stems: 1,
      dateien: STEMS.map((n) => {
        const s = fj.stems?.[n];
        if (!s) throw new KopieFehler('pruefung', `fassung.json: Stem ${n} fehlt, obwohl analyse_quelle = stems`);
        return { rel: pruefePfad(s.datei, `stems.${n}.datei`), sha256: s.sha256, frames: s.frames };
      }),
    };
  }
  return { mit_stems: 0, dateien: [{ rel: pruefePfad(fj.datei, 'datei'), sha256: fj.sha256, frames: fj.frames }] };
}

// The shots of a version: files below schuesse/ only, so that an entry can never point at basis.f32 or outside the folder.
function schussDateien(fj: FassungKopf): Datei[] {
  if (fj.schuesse === undefined) return [];
  if (!Array.isArray(fj.schuesse)) throw new KopieFehler('pruefung', 'fassung.json: schuesse ist keine Liste');
  return fj.schuesse.map((e, i) => {
    const rel = pruefePfad(e?.datei, `schuesse[${i}].datei`);
    if (!/^schuesse\/[0-9]+\.f32$/.test(rel)) {
      throw new KopieFehler('pruefung', `fassung.json: Pfad schuesse[${i}].datei = ${JSON.stringify(rel)} liegt nicht unter schuesse/<nr>.f32`);
    }
    return { rel, sha256: e.sha256, frames: e.frames };
  });
}

async function kopiereDatei(von: string, nach: string, soll: Datei): Promise<number> {
  const h = crypto.createHash('sha256');
  let n = 0;
  const zaehle = new Transform({
    transform(stueck: Buffer, _kodierung, weiter) { h.update(stueck); n += stueck.length; weiter(null, stueck); },
  });
  fs.mkdirSync(path.dirname(nach), { recursive: true });
  try {
    await pipeline(fs.createReadStream(von, { highWaterMark: 1 << 20 }), zaehle, fs.createWriteStream(nach));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'material_fehlt' : 'pruefung';
    throw new KopieFehler(code, `${von}: ${(e as Error).message}`);
  }
  if (n !== soll.frames * 8) throw new KopieFehler('pruefung', `${soll.rel}: ${n} Bytes statt ${soll.frames * 8} (frames · 2 · 4)`);
  const ist = h.digest('hex');
  if (ist !== soll.sha256) throw new KopieFehler('pruefung', `${soll.rel}: sha256 ${ist.slice(0, 12)}… statt ${String(soll.sha256).slice(0, 12)}…`);
  return n;
}

function liesKopf(ordner: string, material_id: string, basis_bpm: number, fassung: number): { roh: Buffer; fj: FassungKopf } {
  const datei = path.join(ordner, 'fassung.json');
  let roh: Buffer;
  try {
    roh = fs.readFileSync(datei);
  } catch {
    throw new KopieFehler('material_fehlt', `${datei} fehlt`);
  }
  let fj: FassungKopf;
  try {
    fj = JSON.parse(roh.toString('utf8')) as FassungKopf;
  } catch (e) {
    throw new KopieFehler('pruefung', `${datei}: ${(e as Error).message}`);
  }
  if (fj.material_id !== material_id || Math.abs(fj.basis_bpm - basis_bpm) > 1e-9 || fj.fassung !== fassung) {
    throw new KopieFehler('pruefung', `${datei} gehört zu ${fj.material_id}/${fassungsName(fj.basis_bpm, fj.fassung)}`);
  }
  return { roh, fj };
}

const groesseOk = (ziel: string, d: Datei): boolean => {
  try { return fs.statSync(path.join(ziel, d.rel)).size === d.frames * 8; } catch { return false; }
};
function ohneSchuesse(roh: Buffer): Record<string, unknown> {
  const { schuesse: _liste, ...rest } = JSON.parse(roh.toString('utf8')) as Record<string, unknown>;
  return rest;
}

// Is the version already in the working stock? 'da': fassung.json byte-identical, every audio file and shot at full size.
// 'schuesse': same version, but the shot list or shot files lag behind the store. Otherwise 'anders'.
function stand(ziel: string, roh: Buffer, dateien: Datei[], schuesse: Datei[]): 'da' | 'schuesse' | 'anders' {
  try {
    const alt = fs.readFileSync(path.join(ziel, 'fassung.json'));
    const gleich = alt.equals(roh);
    if (!gleich && !isDeepStrictEqual(ohneSchuesse(alt), ohneSchuesse(roh))) return 'anders';
    if (!dateien.every((d) => groesseOk(ziel, d))) return 'anders';
    return gleich && schuesse.every((d) => groesseOk(ziel, d)) ? 'da' : 'schuesse';
  } catch {
    return 'anders';
  }
}

// A shot new to a copy that is already there: shot files verified in a .kopie folder first, then renamed into schuesse/, then the
// list. Any error removes the .kopie folder; the copy in the stock stays as it was (a shot file renamed before a later failure is
// complete and checked, and the old list does not mention it).
async function ergaenze(quelle: string, ziel: string, arbeitsbestand: string, roh: Buffer, fehlen: Datei[]): Promise<number> {
  const tmp = path.join(arbeitsbestand, `${PRAEFIX}${process.pid}-${++zaehler}`);
  fs.mkdirSync(tmp, { recursive: true });
  let bytes = 0;
  try {
    for (const d of fehlen) bytes += await kopiereDatei(path.join(quelle, d.rel), path.join(tmp, path.basename(d.rel)), d);
    fs.writeFileSync(path.join(tmp, 'fassung.json'), roh);
    fs.mkdirSync(path.join(ziel, 'schuesse'), { recursive: true });
    for (const d of fehlen) fs.renameSync(path.join(tmp, path.basename(d.rel)), path.join(ziel, d.rel));
    fs.renameSync(path.join(tmp, 'fassung.json'), path.join(ziel, 'fassung.json'));
  } catch (e) {
    if (e instanceof KopieFehler) throw e;
    throw new KopieFehler('pruefung', `Schüsse nach ${ziel}: ${(e as Error).message}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return bytes;
}

async function kopiere(bestand: string, arbeitsbestand: string, material_id: string, basis_bpm: number,
  fassung: number): Promise<KopieErgebnis> {
  const t0 = process.hrtime.bigint();
  const quelle = fassungsOrdner(bestand, material_id, basis_bpm, fassung);
  const ziel = fassungsOrdner(arbeitsbestand, material_id, basis_bpm, fassung);
  const { roh, fj } = liesKopf(quelle, material_id, basis_bpm, fassung);
  const { mit_stems, dateien } = audioDateien(fj);
  const schuesse = schussDateien(fj);
  const ms = () => Number((process.hrtime.bigint() - t0) / 1000000n);
  if (fs.existsSync(ziel)) {
    const st = stand(ziel, roh, dateien, schuesse);
    if (st === 'da') {
      touch(ziel);   // a load of a version that is already there makes it the most recently loaded one
      return { ordner: ziel, kopiert: false, bytes: 0, dauer_ms: ms(), mit_stems, schuesse_neu: 0 };
    }
    if (st === 'anders') throw new KopieFehler('pruefung', `${ziel} liegt schon da, aber anders als ${quelle}`);
    const fehlen = schuesse.filter((d) => !groesseOk(ziel, d));
    const bytes = await ergaenze(quelle, ziel, arbeitsbestand, roh, fehlen);
    return { ordner: ziel, kopiert: false, bytes, dauer_ms: ms(), mit_stems, schuesse_neu: fehlen.length };
  }
  fs.mkdirSync(arbeitsbestand, { recursive: true });
  const tmp = path.join(arbeitsbestand, `${PRAEFIX}${process.pid}-${++zaehler}`);
  fs.mkdirSync(tmp);
  let bytes = 0;
  try {
    fs.writeFileSync(path.join(tmp, 'fassung.json'), roh);
    for (const d of [...dateien, ...schuesse]) bytes += await kopiereDatei(path.join(quelle, d.rel), path.join(tmp, d.rel), d);
    fs.mkdirSync(path.dirname(ziel), { recursive: true });
    fs.renameSync(tmp, ziel);
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    if (e instanceof KopieFehler) throw e;
    if (fs.existsSync(ziel) && stand(ziel, roh, dateien, schuesse) === 'da') {
      return { ordner: ziel, kopiert: false, bytes: 0, dauer_ms: ms(), mit_stems, schuesse_neu: 0 };
    }
    throw new KopieFehler('pruefung', `Kopie nach ${ziel}: ${(e as Error).message}`);
  }
  return { ordner: ziel, kopiert: true, bytes, dauer_ms: ms(), mit_stems, schuesse_neu: schuesse.length };
}

// Eine Fassung in den Arbeitsbestand bringen; zwei gleichzeitige Aufrufe für dieselbe Fassung teilen sich eine Kopie.
export function inArbeitsbestand(bestand: string, arbeitsbestand: string, material_id: string, basis_bpm: number,
  fassung: number): Promise<KopieErgebnis> {
  const schluessel = `${arbeitsbestand}|${material_id}/${fassungsName(basis_bpm, fassung)}`;
  const da = laufend.get(schluessel);
  if (da) return da;
  // the track's files stay in the store while they are read: the eviction of the store skips a locked track
  const p = storeLock(material_id).then((release) => kopiere(bestand, arbeitsbestand, material_id, basis_bpm, fassung).finally(release))
    .finally(() => laufend.delete(schluessel));
  laufend.set(schluessel, p);
  return p;
}

// Reste abgebrochener Kopien (.kopie-<pid>-<n>) eines Prozesses, der nicht mehr lebt; gibt ihre Zahl zurück.
export function raeumeAuf(arbeitsbestand: string): number {
  let n = 0;
  let namen: string[] = [];
  try { namen = fs.readdirSync(arbeitsbestand); } catch { return 0; }
  for (const name of namen) {
    const m = /^\.kopie-(\d+)-\d+$/.exec(name);
    if (!m) continue;
    const pid = Number(m[1]);
    let lebt = pid === process.pid;
    if (!lebt) {
      try { process.kill(pid, 0); lebt = true; } catch (e) { lebt = (e as NodeJS.ErrnoException).code === 'EPERM'; }
    }
    if (lebt) continue;
    fs.rmSync(path.join(arbeitsbestand, name), { recursive: true, force: true });
    n++;
  }
  return n;
}

export const FASSUNGEN_DECKEL = 1_000_000_000;   // bytes of unheld versions the stock keeps (the most recently loaded first)
export const fassungsSchluessel = (material_id: string, basis_bpm: number, fassung: number): string =>
  `${material_id}|${fassungsName(basis_bpm, fassung)}`;

function ordnerBytes(ordner: string): number {
  let n = 0;
  for (const e of fs.readdirSync(ordner, { withFileTypes: true })) {
    const p = path.join(ordner, e.name);
    try { n += e.isDirectory() ? ordnerBytes(p) : fs.statSync(p).size; } catch { /* vanished: counts nothing */ }
  }
  return n;
}

export interface RaeumErgebnis { geloescht: string[]; bytes: number; behalten: number }

// Drops finished versions that no deck holds (`haltend`: keys of fassungsSchluessel) and that are not among the most recently loaded ones.
// Held versions always stay (a version that carries pad shots counts as held: shots are fired without a deck). Of the others the newest (mtime of fassung.json, touched by every load) stay while held + recent fit `deckel`
// bytes; the rest goes. A version that is being copied right now is never touched, nor one copied or loaded within the last `schonMs`
// (counts as held). Material folders left empty go too.
export function raeumeFassungen(arbeitsbestand: string, haltend: ReadonlySet<string>, deckel: number = FASSUNGEN_DECKEL, schonMs = 0): RaeumErgebnis {
  interface V { mid: string; name: string; ordner: string; bytes: number; mtime: number; gehalten: boolean }
  const alle: V[] = [];
  let ids: string[] = [];
  try { ids = fs.readdirSync(arbeitsbestand); } catch { return { geloescht: [], bytes: 0, behalten: 0 }; }
  for (const mid of ids) {
    if (mid.startsWith('.')) continue;   // .kopie-* are the business of raeumeAuf
    let namen: string[] = [];
    try { namen = fs.readdirSync(path.join(arbeitsbestand, mid, 'fassungen')); } catch { continue; }
    for (const name of namen) {
      if (!/^\d+_r\d+$/.test(name)) continue;
      const ordner = path.join(arbeitsbestand, mid, 'fassungen', name);
      let mtime: number;
      try { mtime = fs.statSync(path.join(ordner, 'fassung.json')).mtimeMs; } catch { continue; }   // no fassung.json: not ours to judge
      const imFlug = [...laufend.keys()].some((k) => k === `${arbeitsbestand}|${mid}/${name}`);
      // a pad shot is fired without a deck and the core reads schuesse/<nr>.f32 at fire time: a version carrying shots counts as held
      const mitSchuessen = (() => { try { return fs.readdirSync(path.join(ordner, 'schuesse')).some((f) => f.endsWith('.f32')); } catch { return false; } })();
      const eben = schonMs > 0 && Date.now() - mtime < schonMs;
      alle.push({ mid, name, ordner, bytes: ordnerBytes(ordner), mtime, gehalten: imFlug || eben || mitSchuessen || haltend.has(`${mid}|${name}`) });
    }
  }
  let frei = deckel - alle.filter((v) => v.gehalten).reduce((s, v) => s + v.bytes, 0);
  const behalten = new Set<V>(alle.filter((v) => v.gehalten));
  for (const v of alle.filter((x) => !x.gehalten).sort((a, b) => b.mtime - a.mtime)) {
    if (v.bytes > frei) break;   // the recent ones stay contiguous: no older version slips in behind a big newer one
    frei -= v.bytes;
    behalten.add(v);
  }
  const erg: RaeumErgebnis = { geloescht: [], bytes: 0, behalten: behalten.size };
  for (const v of alle) {
    if (behalten.has(v)) continue;
    fs.rmSync(v.ordner, { recursive: true, force: true });
    erg.geloescht.push(`${v.mid}/${v.name}`);
    erg.bytes += v.bytes;
    for (const leer of [path.join(arbeitsbestand, v.mid, 'fassungen'), path.join(arbeitsbestand, v.mid)]) {
      try { fs.rmdirSync(leer); } catch { /* not empty: stays */ }
    }
  }
  return erg;
}
