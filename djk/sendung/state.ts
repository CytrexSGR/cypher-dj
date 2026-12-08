// State file of the live-streaming sender: one small JSON file in the shared-memory folder, written by the sender about once a second and read by the
// page server and the hand tools. It holds no secret: target names, states, counters and reason codes only.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type ZielZustand = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'failed' | 'waiting_for_studio';

/** The states in which a target holds a connection or works on getting one. `idle` and `failed` are the only states that are not active. */
export const AKTIVE_ZUSTAENDE: readonly ZielZustand[] = ['connecting', 'live', 'reconnecting', 'waiting_for_studio'];

/** Whether a target in this state still takes part in the run (the sender and its encoder stay up for it). */
export const istAktiv = (zustand: ZielZustand): boolean => AKTIVE_ZUSTAENDE.includes(zustand);

export interface ZielStand {
  zustand: ZielZustand;
  seit?: string;
  kbit_s?: number;
  hoerer?: number | null;
  abbrueche: number;
  abbruch_zeiten: string[];
  /** The last title the target accepted. */
  titel?: string;
  /** True after the first accepted title update, false until then and after a refusal (and always for Ogg Opus until live titles exist). */
  titel_moeglich: boolean;
  /** Non-fatal note, like `abgriff.hinweis`: the server refused every account for a title update. Never changes `zustand`; removed when an update works. */
  titel_hinweis?: { grund: 'quelle_titel_nicht_moeglich'; detail?: string };
  fehler?: { grund: string; detail?: string };
}

export interface SendungStand {
  version: 1;
  laeuft: boolean;
  seit?: string;
  aktualisiert_ms: number;
  abgriff: {
    zustand: 'liest' | 'warte';
    luecken: number;
    spruenge: number;
    spitze_db?: number;
    /** Non-fatal note, set when the tap lost part of the master (reason `abgriff_luecke`). */
    hinweis?: { grund: string; detail?: string };
  };
  pegel_db?: number;
  encoder: { profil: string; zustand: 'laeuft' | 'ende' }[];
  ziele: Record<string, ZielStand>;
  beendet?: { grund: string; detail?: string; um: string };
}

/** Write the state through a tmp file and a rename, so a reader never sees half a file. Creates the folder when missing. */
export function schreibeStand(datei: string, s: SendungStand): void {
  fs.mkdirSync(path.dirname(datei), { recursive: true, mode: 0o700 });
  const tmp = `${datei}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(s)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, datei);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* nothing left to remove */ }
    throw e;
  }
}

/** Read the state file. Missing, empty, damaged or of another version: null (no broadcast known), never a throw. */
export function liesStand(datei: string): SendungStand | null {
  let roh: unknown;
  try { roh = JSON.parse(fs.readFileSync(datei, 'utf8')); } catch { return null; }
  const o = roh as Partial<SendungStand> | null;
  if (o === null || typeof o !== 'object' || o.version !== 1 || typeof o.laeuft !== 'boolean') return null;
  if (typeof o.ziele !== 'object' || o.ziele === null || typeof o.abgriff !== 'object' || o.abgriff === null) return null;
  return o as SendungStand;
}
