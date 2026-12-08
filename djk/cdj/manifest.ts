// The manifest of a stick (spec 4.10): what this tool has written, per track. The authoritative copy lives in the registry folder (keyed by stick id), a
// second copy on the stick (`PIONEER/cdj-manifest.json`) lets a moved stick resume. Without both, the manifest is rebuilt from the stick's own database:
// then no sha is known (the entry has the empty sha and no parts), so the plan matches such entries by their analysis folder and size and rewrites
// them. Names, ids and artwork ids in the manifest are the ones the plan keeps for good. Every path read from a manifest is checked before it is used:
// the run deletes by these names.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CdjFehler } from './reasons.ts';
import { liesStick } from './read.ts';
import { liesExport } from './pdb/leser.ts';

/** The parts of a track whose change makes the track's files stale. */
export const TEILE = ['tags', 'cues', 'raster', 'cover', 'welle'] as const;
export type Teil = typeof TEILE[number];

export interface ManifestEintrag {
  /** The catalog sha, or '' for an entry read back from a stick whose manifest is gone (state uncertain). */
  sha: string;
  id: number;
  /** 0 when the track has no cover. */
  artwork_id: number;
  stick_pfad: string;
  anlz_ordner: string;
  /** Size of the audio file on the stick. */
  groesse: number;
  sha_praefix: string;
  /** Shown in the plan for a track that leaves; not used for any decision. */
  titel: string;
  kuenstler: string | null;
  teile: Record<Teil, string>;
  /** Hash over `teile` and the options that shape the files. */
  inhalt_hash: string;
}

export interface Manifest {
  version: 1;
  stick: string;
  /** Where it was read from: the registry copy, the stick copy, rebuilt from the stick's database, or nothing known. Not stored. */
  herkunft: 'register' | 'stick' | 'aufgebaut' | 'leer';
  tracks: ManifestEintrag[];
}

const STICK_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SHA = /^[0-9a-f]{64}$/;
const REGISTER_UNTER = 'manifeste';
const STICK_REL = ['PIONEER', 'cdj-manifest.json'];
const DATEI_MAX = 256 * 1024 * 1024;

/** JSON with sorted keys at every level: the same value always gives the same text (for hashes and plan ids). */
export function kanonisch(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(kanonisch).join(',')}]`;
  if (x !== null && typeof x === 'object') {
    const o = x as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${kanonisch(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(x) ?? 'null';
}

export const hashVon = (x: unknown): string => createHash('sha256').update(kanonisch(x), 'utf8').digest('hex');

export function pruefeStickId(id: string): void {
  if (typeof id !== 'string' || !STICK_ID.test(id)) throw new CdjFehler('kein_stick', 'the stick id has an invalid form');
}

/** `/Contents/...` or `/PIONEER/USBANLZ/...`: absolute, no `.` or `..`, no backslash or NUL, at least one component below the root folder. */
function pfadUnter(p: unknown, wurzel: string): boolean {
  if (typeof p !== 'string' || !p.startsWith(`${wurzel}/`) || p.length > 1024) return false;
  return p.split('/').slice(1).every((t) => t !== '' && t !== '.' && t !== '..' && !/[\0\\]/.test(t));
}

const ganz = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;

export function istEintrag(e: unknown): e is ManifestEintrag {
  if (e === null || typeof e !== 'object' || Array.isArray(e)) return false;
  const o = e as Record<string, unknown>;
  const t = o.teile as Record<string, unknown> | null;
  return typeof o.sha === 'string' && (o.sha === '' || SHA.test(o.sha)) && ganz(o.id) && o.id >= 1 && ganz(o.artwork_id) && ganz(o.groesse)
    && pfadUnter(o.stick_pfad, '/Contents') && pfadUnter(o.anlz_ordner, '/PIONEER/USBANLZ')
    && typeof o.sha_praefix === 'string' && typeof o.titel === 'string' && (o.kuenstler === null || typeof o.kuenstler === 'string')
    && typeof o.inhalt_hash === 'string' && t !== null && typeof t === 'object' && TEILE.every((k) => typeof t[k] === 'string');
}

function lesePlatt(datei: string): unknown {
  let st: fs.Stats;
  try { st = fs.lstatSync(datei); } catch { return null; }
  if (!st.isFile() || st.size > DATEI_MAX) return null;
  try { return JSON.parse(fs.readFileSync(datei, 'utf8')); } catch { return null; }
}

/** A manifest file as a Manifest, or null when it is not one of ours, not for this stick, or holds an invalid entry (it is then never partly used). */
function ausDatei(datei: string, stickId: string, herkunft: Manifest['herkunft']): Manifest | null {
  const j = lesePlatt(datei) as { version?: unknown; stick?: unknown; tracks?: unknown } | null;
  if (j === null || typeof j !== 'object' || j.version !== 1 || j.stick !== stickId || !Array.isArray(j.tracks)) return null;
  if (!j.tracks.every(istEintrag)) return null;
  return { version: 1, stick: stickId, herkunft, tracks: j.tracks as ManifestEintrag[] };
}

const registerDatei = (registerOrdner: string, stickId: string): string => path.join(registerOrdner, REGISTER_UNTER, `${stickId}.json`);

/** Rebuilds a manifest from the stick's database: one entry per row, state uncertain (empty sha, no parts), so that the plan rewrites it. */
function aufbauen(stickId: string, wurzel: string): Manifest {
  const inhalt = liesStick(wurzel);
  if (inhalt.fremd) throw new CdjFehler('stick_fremd');
  const db = new Map<number, { groesse: number; artwork_id: number }>();
  const rel = path.join(wurzel, 'PIONEER', 'rekordbox', 'export.pdb');
  if (inhalt.tracks.length > 0) for (const t of liesExport(fs.readFileSync(rel)).tracks) db.set(t.id, { groesse: t.groesse, artwork_id: t.artwork_id });
  const unsicher = { tags: '', cues: '', raster: '', cover: '', welle: '' };
  const tracks: ManifestEintrag[] = [];
  for (const t of inhalt.tracks) {
    const d = db.get(t.id);
    const anlzOrdner = t.anlz === '' ? '' : path.posix.dirname(t.anlz);
    const e = { sha: '', id: t.id, artwork_id: d?.artwork_id ?? 0, stick_pfad: t.pfad, anlz_ordner: anlzOrdner, groesse: d?.groesse ?? 0, sha_praefix: '',
      titel: t.titel, kuenstler: t.kuenstler, teile: { ...unsicher }, inhalt_hash: '' };
    if (t.id >= 1 && istEintrag(e)) tracks.push(e);                      // a row with a path outside our tree is not a track of ours
  }
  return { version: 1, stick: stickId, herkunft: 'aufgebaut', tracks };
}

/**
 * The manifest of a stick: the registry copy first, the stick copy second (only when it names this stick id), else rebuilt from the stick by what it
 * holds, else empty. `wurzel` is the mount or folder of the stick, null when it is not present. A stick written by rekordbox is `stick_fremd`, a
 * database that does not read is `stick_unlesbar`; a damaged copy is skipped, never repaired.
 */
export function liesManifest(registerOrdner: string, stickId: string, wurzel: string | null): Manifest {
  pruefeStickId(stickId);
  const reg = ausDatei(registerDatei(registerOrdner, stickId), stickId, 'register');
  if (reg !== null) return reg;
  if (wurzel === null) return { version: 1, stick: stickId, herkunft: 'leer', tracks: [] };
  const auf = ausDatei(path.join(wurzel, ...STICK_REL), stickId, 'stick');
  if (auf !== null) return auf;
  const gebaut = aufbauen(stickId, wurzel);
  return gebaut.tracks.length > 0 ? gebaut : { version: 1, stick: stickId, herkunft: 'leer', tracks: [] };
}

function schreibeAtomar(ziel: string, text: string): void {
  const tmp = `${ziel}.${process.pid}.${Date.now().toString(36)}.tmp`;
  const fd = fs.openSync(tmp, 'wx', 0o644);
  try {
    try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, ziel);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* the original error is the one to report */ }
    throw e;
  }
}

/**
 * Writes the registry copy, then, when the stick is present, its copy (both through a temporary name and a rename). An entry that is not valid is a
 * RangeError and nothing is written. `PIONEER` on the stick must be a plain folder or absent; a link there is `ziel_belegt`.
 */
export function schreibeManifest(registerOrdner: string, m: Manifest, wurzel: string | null): void {
  pruefeStickId(m.stick);
  if (!m.tracks.every(istEintrag)) throw new RangeError('a manifest entry is not valid');
  const text = `${JSON.stringify({ version: 1, stick: m.stick, tracks: m.tracks }, null, 1)}\n`;
  fs.mkdirSync(path.join(registerOrdner, REGISTER_UNTER), { recursive: true });
  schreibeAtomar(registerDatei(registerOrdner, m.stick), text);
  if (wurzel === null) return;
  const ordner = path.join(wurzel, STICK_REL[0]);
  let st: fs.Stats | null = null;
  try { st = fs.lstatSync(ordner); } catch { st = null; }
  if (st === null) fs.mkdirSync(ordner);
  else if (st.isSymbolicLink() || !st.isDirectory()) throw new CdjFehler('ziel_belegt', 'PIONEER is not a plain folder');
  schreibeAtomar(path.join(wurzel, ...STICK_REL), text);
}
