// The focus on disk (S3): the last valid input of POST /controller/fokus survives a restart of the page server. File `fokus.json` in the controller folder
// (next to lernen.json; register.ts does not list it as a device): `{version:1, eingabe:{kanal|spur_id|ziel}, seite:string|null, projekt:string|null}`. `projekt` is
// the slug of the project that was open when the page told the focus: a track id or a stage in front only means something in that project (sequences.ts keeps such an
// input dormant until that project is open). An empty POST (no synth in front) deletes the file: the one way back to no focus. Written atomically (temp + rename).
// A damaged or foreign file is reported to `melde` and ignored; the next accepted POST replaces it.
// The program of each place (Page up/down on the device, POST /controller/programm) is stored too, as the optional `programme: {"<platz>": <0-based index>}`
// (left out while no place has stepped away from the start); it belongs to the input like the page and comes back with it. An index the preset no longer has
// is caught when the place applies it (programmVon takes the first program of the page then); a damaged `programme` is dropped, the focus still comes back.
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar } from '../../atomar.ts';
import { parseZiel } from '../../public/dock/target.js';
import { SEITE } from './preset_store.ts';
import { SLUG } from '../../collection.ts';

export type FokusEingabe = { kanal: string } | { spur_id: string } | { ziel: string };
export interface FokusStand { eingabe: FokusEingabe; seite: string | null; projekt: string | null; programme?: Record<string, number> }

export const FOKUS_DATEI = 'fokus.json';
export const KANAL = /^[a-z]{1,8}\/[1-9][0-9]{0,2}$/;
export const SPUR_ID = /^[A-Za-z0-9_-]{1,32}$/;

/** A card in front that is no synth: an effect stage, group, return or the master (the page's ziel strings). */
export const zielGueltig = (z: unknown): z is string => typeof z === 'string' && z.length <= 64 && ['ins', 'grp', 'ret', 'master'].includes(parseZiel(z)?.art ?? '');
export const kanalGueltig = (k: unknown): k is string => typeof k === 'string' && (KANAL.test(k) || k === 'master');

/** Whether the input only means something inside one project: a track id, or a stage, group or return (not the master). */
export const projektGebunden = (e: FokusEingabe): boolean => 'spur_id' in e || ('ziel' in e && parseZiel(e.ziel)?.art !== 'master');

/** The input of a parsed object, or null when it is not exactly one valid input. */
function eingabeVon(o: unknown): FokusEingabe | null {
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  const keys = Object.keys(r);
  if (keys.length !== 1) return null;
  if (keys[0] === 'kanal' && kanalGueltig(r.kanal)) return { kanal: r.kanal };
  if (keys[0] === 'spur_id' && typeof r.spur_id === 'string' && SPUR_ID.test(r.spur_id)) return { spur_id: r.spur_id };
  if (keys[0] === 'ziel' && zielGueltig(r.ziel)) return { ziel: r.ziel };
  return null;
}

/** The stored programs of a parsed value: {"<platz 1..99>": 0-based index 0..999}; anything else (or an empty object) is none. */
function programmeVon(o: unknown): Record<string, number> | null {
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return null;
  const aus: Record<string, number> = {};
  for (const [k, v] of Object.entries(o)) if (/^[1-9][0-9]?$/.test(k) && Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 999) aus[k] = v as number;
  return Object.keys(aus).length > 0 ? aus : null;
}

/** Reads the file; a missing file is no focus (null), a damaged or foreign one is reported and ignored (null). */
export function liesFokus(datei: string, melde: (text: string) => void = () => {}): FokusStand | null {
  let text: string;
  try { text = fs.readFileSync(datei, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') melde(`focus file not readable: ${(e as Error).message}`); return null; }
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    if (typeof j !== 'object' || j === null || j.version !== 1) throw new Error('not a focus file of version 1');
    const eingabe = eingabeVon(j.eingabe);
    if (eingabe === null) throw new Error('bad input');
    if (j.seite !== null && (typeof j.seite !== 'string' || !SEITE.test(j.seite))) throw new Error('bad page');
    if (j.projekt !== null && (typeof j.projekt !== 'string' || !SLUG.test(j.projekt))) throw new Error('bad project');
    const programme = programmeVon(j.programme);
    return { eingabe, seite: j.seite as string | null, projekt: j.projekt as string | null, ...(programme ? { programme } : {}) };
  } catch (e) { melde(`focus file ignored: ${(e as Error).message}`); return null; }
}

/** Writes the focus atomically; null deletes the file (no synth in front). */
export function schreibFokus(datei: string, stand: FokusStand | null): void {
  if (stand === null) { fs.rmSync(datei, { force: true }); return; }
  schreibeAtomar(datei, JSON.stringify({ version: 1, eingabe: stand.eingabe, seite: stand.seite, projekt: stand.projekt, ...(stand.programme && Object.keys(stand.programme).length > 0 ? { programme: stand.programme } : {}) }) + '\n', { aufraeumen: true });
}

export const fokusDatei = (ordner: string): string => path.join(ordner, FOKUS_DATEI);
