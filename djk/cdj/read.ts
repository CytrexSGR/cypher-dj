// Stick reader for display, diff and health (spec 4.10, 5.3): what a stick holds right now, read from its own database and its files. Read only:
// nothing is written, no link is followed, no path of a database row is trusted to stay inside the stick. A track is healthy when its audio file is a
// plain file of the size the row states and its analysis files parse; a damaged or missing file is a flag on the row, never an error. Files and
// folders that no row names are listed as orphans. Only a database that cannot be read at all is an error (`stick_unlesbar`).
import fs from 'node:fs';
import path from 'node:path';
import type { ListenBaum } from './model.ts';
import { CdjFehler } from './reasons.ts';
import { anlzDatei, falte } from './names.ts';
import { liesMarke } from './stick.ts';
import { liesExport } from './pdb/leser.ts';
import { liesAnlz } from './anlz/leser.ts';
import type { AnlzAbschnitt } from './anlz/leser.ts';

export interface StickTrack {
  id: number;
  titel: string;
  kuenstler: string | null;
  bpm: number | null;
  tonart: string | null;
  /** Cue entries (hot and memory) of the `.DAT`; 0 when it cannot be read. */
  cues: number;
  /** The `.DAT` holds a beat grid with at least one beat. */
  raster: boolean;
  /** The `.DAT` holds a preview waveform. */
  welle: boolean;
  /** Stick path of the audio file as the database states it. */
  pfad: string;
  /** Stick path of the `.DAT` file of the track. */
  anlz: string;
  gesund: { audio: boolean; anlz: boolean };
}
export interface StickInhalt {
  tracks: StickTrack[];
  listen: ListenBaum;
  waisen: { anlz: string[]; audio: string[] };
  /** A database and no marker of ours: written by rekordbox or another tool, shown read-only. */
  fremd: boolean;
}

const DB_REL = ['PIONEER', 'rekordbox', 'export.pdb'];
const DB_MAX_BYTES = 256 * 1024 * 1024;
const ANLZ_MAX_BYTES = 64 * 1024 * 1024;
const PCPT_STATUS_AUS = 0;

/** The stat of a plain file at `rel` below `wurzel`, or null: every component is checked with lstat, a link or a `..` anywhere gives null. */
function regulaer(wurzel: string, rel: string): fs.Stats | null {
  if (typeof rel !== 'string' || rel === '' || rel.includes('\0')) return null;
  const teile = rel.split('/').filter((t) => t !== '');
  if (teile.length === 0 || teile.some((t) => t === '.' || t === '..')) return null;
  let p = wurzel;
  let st: fs.Stats | null = null;
  try {
    for (const t of teile) {
      p = path.join(p, t);
      st = fs.lstatSync(p);
      if (st.isSymbolicLink()) return null;
    }
  } catch { return null; }
  return st !== null && st.isFile() ? st : null;
}

/** The sections of an ANLZ file, or null when it is missing, too large or does not parse. */
function liesAnlzDatei(wurzel: string, rel: string): AnlzAbschnitt[] | null {
  const st = regulaer(wurzel, rel);
  if (st === null || st.size > ANLZ_MAX_BYTES) return null;
  try { return liesAnlz(fs.readFileSync(path.join(wurzel, ...rel.split('/')))); } catch { return null; }
}

/** PCOB entries that are not switched off, and the tag-wise counts of the grid and the preview. */
function dateiInhalt(abschnitte: AnlzAbschnitt[]): { cues: number; raster: boolean; welle: boolean } {
  let cues = 0;
  for (const s of abschnitte.filter((a) => a.tag === 'PCOB')) {
    for (let off = 0; off + 12 <= s.nutz.length; ) {
      const laenge = s.nutz.readUInt32BE(off + 8);
      if (laenge < 12 || off + laenge > s.nutz.length) break;
      if (s.nutz.toString('latin1', off, off + 4) === 'PCPT' && (laenge < 20 || s.nutz.readUInt32BE(off + 16) !== PCPT_STATUS_AUS)) cues++;
      off += laenge;
    }
  }
  const takt = abschnitte.find((a) => a.tag === 'PQTZ');
  const raster = takt !== undefined && takt.kopf.length >= 12 && takt.kopf.readUInt32BE(8) > 0;
  const welle = abschnitte.some((a) => a.tag === 'PWAV' && a.nutz.length > 0);
  return { cues, raster, welle };
}

/** Every entry below `rel` that is not a folder, as stick paths; links are listed and never followed. */
function dateienUnter(wurzel: string, rel: string): string[] {
  const aus: string[] = [];
  const geh = (r: string): void => {
    let namen: fs.Dirent[];
    try { namen = fs.readdirSync(path.join(wurzel, ...r.split('/').filter(Boolean)), { withFileTypes: true }); } catch { return; }
    for (const e of namen) {
      const k = `${r}/${e.name}`;
      if (e.isDirectory()) geh(k); else aus.push(k);
    }
  };
  const st = lstatOder(path.join(wurzel, ...rel.split('/').filter(Boolean)));
  if (st !== null && st.isDirectory()) geh(rel);
  return aus.sort();
}

const lstatOder = (p: string): fs.Stats | null => { try { return fs.lstatSync(p); } catch { return null; } };

/** The analysis folders `/PIONEER/USBANLZ/<group>/<folder>`, links and files in the group level left out. */
function anlzOrdnerAufStick(wurzel: string): string[] {
  const aus: string[] = [];
  const basis = path.join(wurzel, 'PIONEER', 'USBANLZ');
  const unterOrdner = (p: string): string[] => {
    const st = lstatOder(p);
    if (st === null || !st.isDirectory()) return [];
    try { return fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch { return []; }
  };
  for (const g of unterOrdner(basis)) for (const o of unterOrdner(path.join(basis, g))) aus.push(`/PIONEER/USBANLZ/${g}/${o}`);
  return aus;
}

function liesDatenbank(wurzel: string): Buffer | null {
  const rel = `/${DB_REL.join('/')}`;
  const st = lstatOder(path.join(wurzel, ...DB_REL));
  if (st === null) return null;
  if (!st.isFile() || st.size > DB_MAX_BYTES) throw new CdjFehler('stick_unlesbar', `${rel} is not a plain file of a usable size`);
  try { return fs.readFileSync(path.join(wurzel, ...DB_REL)); } catch (e) {
    throw new CdjFehler('stick_unlesbar', `${rel} could not be read: ${(e as Error).message}`);
  }
}

/**
 * What the stick at `wurzel` holds. Without `PIONEER/rekordbox/export.pdb` the stick counts as empty (its stray files are still listed as orphans);
 * a database that does not read strictly is `stick_unlesbar` with the reader's message as detail.
 */
export function liesStick(wurzel: string): StickInhalt {
  const bytes = liesDatenbank(wurzel);
  const marke = liesMarke(wurzel);
  const fremd = bytes !== null && marke === null;
  const aus: StickInhalt = { tracks: [], listen: [], waisen: { anlz: [], audio: [] }, fremd };
  const benutztAudio = new Set<string>();
  const benutztAnlz = new Set<string>();
  if (bytes !== null) {
    let db: ReturnType<typeof liesExport>;
    try { db = liesExport(bytes); } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      throw new CdjFehler('stick_unlesbar', e.message);
    }
    aus.listen = db.listen;
    for (const t of db.tracks) {
      const ordner = t.analyse_pfad === '' ? '' : path.posix.dirname(t.analyse_pfad);
      const dat = ordner === '' ? '' : anlzDatei(ordner, 'DAT');
      if (t.stick_pfad !== '') benutztAudio.add(falte(t.stick_pfad));
      if (ordner !== '') benutztAnlz.add(falte(ordner));
      const audioSt = regulaer(wurzel, t.stick_pfad);
      const abschnitte = dat === '' ? null : liesAnlzDatei(wurzel, dat);
      // the extension files are optional; one that is present must parse too
      const ext = ordner === '' ? [] : (['EXT', '2EX'] as const).map((e) => anlzDatei(ordner, e)).filter((p) => regulaer(wurzel, p) !== null);
      const extGut = ext.every((p) => liesAnlzDatei(wurzel, p) !== null);
      const inhalt = abschnitte === null ? { cues: 0, raster: false, welle: false } : dateiInhalt(abschnitte);
      aus.tracks.push({
        id: t.id, titel: t.titel, kuenstler: t.kuenstler, bpm: t.bpm_x100 > 0 ? t.bpm_x100 / 100 : null, tonart: t.tonart,
        cues: inhalt.cues, raster: inhalt.raster, welle: inhalt.welle, pfad: t.stick_pfad, anlz: dat,
        gesund: { audio: audioSt !== null && audioSt.size === t.groesse, anlz: abschnitte !== null && extGut },
      });
    }
  }
  aus.waisen.audio = dateienUnter(wurzel, '/Contents').filter((p) => !benutztAudio.has(falte(p)));
  aus.waisen.anlz = anlzOrdnerAufStick(wurzel).filter((p) => !benutztAnlz.has(falte(p)));
  return aus;
}
