// The crate file kiste.json (INTERFACES 6.5, spec 3.8). The page server owns the working stock (ui/working_inventory.ts), so it writes the list of what
// the stock holds, atomically, in the folder next to it, and tells the core with /k/kiste; the core reads the file itself (the controller browser works
// with the page server and the control stand dead, as long as the material is in the stock).
//
// One entry per material folder of the stock with every readable version. Title, key and source tempo come from the media library (read only), the store
// index fills what the library does not know, the material id stands in for a missing title. Lufs, gate verdicts, length and the only-for-Andreas flag
// are those of the highest version of the material (its fassung.json). The schema needs a key (Camelot) on every entry: where none is known the entry
// carries a placeholder and `camelot_unbekannt: true` (the schema allows extra fields), so a reader can tell it from a real key.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { schreibeAtomar } from './atomar.ts';

/** The core takes at most this many entries (box.cpp); the writer cuts the list so that the file is never refused for its size. */
export const KISTE_MAX = 256;
const PLATZHALTER_KEY = '1A';

export interface KisteFassung { basis_bpm: number; fassung: number; stems: boolean }
export interface KisteEintrag {
  material_id: string; titel: string; quelle_bpm: number; fassungen: KisteFassung[]; dauer_beats: number; lufs: number; camelot: string;
  tore_ok: boolean; nur_fuer_andreas: boolean; camelot_unbekannt?: true;
}
export interface KisteDatei { version: 1; geaendert_sample: number; eintraege: KisteEintrag[] }

/** What of the library the crate reads: `Mediathek.felder` (it throws without a readable library). */
export interface Bibliothek {
  felder(mids: string[], bestand: Set<string>):
    Map<string, { titel: string | null; kuenstler: string | null; mix: string | null; bpm: number | null; camelot: string | null }>;
}

export interface KisteEingabe {
  arbeitsbestand: string;
  mediathek: Bibliothek;
  /** The store (index.sqlite), read only; without it only the library and the versions speak. */
  bestand?: string;
  /** Sample of the last /uhr: the stamp `geaendert_sample`. */
  sample: number;
}

/** The file lies next to the working stock (live: /dev/shm/cypherdj/kiste.json beside .../material). */
export function kistePfad(arbeitsbestand: string): string {
  return path.join(path.dirname(path.resolve(arbeitsbestand)), 'kiste.json');
}

interface Version { basis_bpm: number; fassung: number; stems: boolean; lufs: number | null; tore_ok: boolean; nur_fuer_andreas: boolean; beats: number | null }

const KEY = /^(1[0-2]|[1-9])[AB]$/;
// '8a', '08B' and ' 8A ' are the key 8A/8B; anything else is no key
function camelotVon(roh: unknown): string | null {
  if (typeof roh !== 'string') return null;
  const k = roh.trim().toUpperCase().replace(/^0+(?=\d)/, '');
  return KEY.test(k) ? k : null;
}
const positiv = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
const text = (s: unknown): string | null => (typeof s === 'string' && s.trim() !== '' ? s.trim() : null);

// A version folder counts when its fassung.json parses and names the folder it lies in (a half copy never becomes visible: the copy is renamed whole)
function liesVersion(materialOrdner: string, mid: string, name: string): Version | null {
  const m = /^(\d+)_r(\d+)$/.exec(name);
  if (!m) return null;
  let fj: Record<string, unknown>;
  try {
    fj = JSON.parse(fs.readFileSync(path.join(materialOrdner, 'fassungen', name, 'fassung.json'), 'utf8')) as Record<string, unknown>;
  } catch { return null; }
  if (fj === null || typeof fj !== 'object' || fj.material_id !== mid || fj.fassung !== Number(m[2]) || !positiv(fj.basis_bpm)
    || Math.round(fj.basis_bpm * 1000) !== Number(m[1])) return null;
  const lautheit = fj.lautheit as { lufs_integriert?: unknown } | undefined;
  const tore = Object.values((fj.tore ?? {}) as Record<string, { ok?: unknown } | null>);
  return { basis_bpm: fj.basis_bpm, fassung: Number(m[2]), stems: fj.analyse_quelle === 'stems',
    lufs: typeof lautheit?.lufs_integriert === 'number' && Number.isFinite(lautheit.lufs_integriert) ? lautheit.lufs_integriert : null,
    tore_ok: tore.length > 0 && tore.every((t) => t?.ok === true), nur_fuer_andreas: fj.nur_fuer_andreas === true,
    beats: typeof fj.beats === 'number' && fj.beats >= 0 ? fj.beats : null };
}

function versionenVon(arbeitsbestand: string): Map<string, Version[]> {
  const aus = new Map<string, Version[]>();
  let ids: string[] = [];
  try { ids = fs.readdirSync(arbeitsbestand); } catch { return aus; }
  for (const mid of ids) {
    if (!/^[0-9a-f]{16}$/.test(mid)) continue;   // .kopie-<pid>-<n> leftovers and strangers
    const ordner = path.join(arbeitsbestand, mid);
    let namen: string[] = [];
    try { namen = fs.readdirSync(path.join(ordner, 'fassungen')); } catch { continue; }
    const v = namen.map((n) => liesVersion(ordner, mid, n)).filter((x): x is Version => x !== null);
    if (v.length > 0) aus.set(mid, v.sort((a, b) => a.basis_bpm - b.basis_bpm || a.fassung - b.fassung));
  }
  return aus;
}

const sortiere = (a: KisteEintrag, b: KisteEintrag): number =>
  a.titel.localeCompare(b.titel, 'de', { sensitivity: 'base' }) || (a.material_id < b.material_id ? -1 : 1);

interface IndexZeile { titel: string | null; camelot: string | null; quelle_bpm: number | null }

// Title, key and source tempo of the given materials from <store>/index.sqlite (INTERFACES 13.4), read only; an unreadable index gives nothing
function leseIndex(bestand: string, mids: string[]): Map<string, IndexZeile> {
  const aus = new Map<string, IndexZeile>();
  const datei = path.join(bestand, 'index.sqlite');
  if (!fs.existsSync(datei)) return aus;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(datei, { readOnly: true });
    for (let i = 0; i < mids.length; i += 400) {
      const teil = mids.slice(i, i + 400);
      for (const z of db.prepare(`SELECT material_id, titel, camelot, quelle_bpm FROM material WHERE material_id IN (${teil.map(() => '?').join(',')})`)
        .all(...teil) as unknown as ({ material_id: string } & IndexZeile)[]) aus.set(z.material_id, z);
    }
  } catch { /* no readable store index: the library and the ids speak */ } finally { db?.close(); }
  return aus;
}

/** The crate as the file says it (no I/O except reading the stock, the library and the store index). */
export function baueKiste(o: KisteEingabe): KisteDatei {
  const versionen = versionenVon(o.arbeitsbestand);
  const mids = [...versionen.keys()];
  let lib = new Map<string, { titel: string | null; kuenstler: string | null; mix: string | null; bpm: number | null; camelot: string | null }>();
  if (mids.length > 0) { try { lib = o.mediathek.felder(mids, new Set()); } catch { /* no readable library: the store and the ids speak */ } }
  const index = o.bestand !== undefined && mids.length > 0 ? leseIndex(o.bestand, mids) : new Map<string, IndexZeile>();
  const eintraege = mids.map((mid): KisteEintrag => {
    const v = versionen.get(mid)!;
    const hoechste = v.reduce((m, x) => (x.fassung > m.fassung || (x.fassung === m.fassung && x.basis_bpm > m.basis_bpm) ? x : m));
    const l = lib.get(mid), ix = index.get(mid);
    const kopf = l ? [text(l.kuenstler), text(l.titel)].filter((s) => s !== null).join(' - ') : '';
    const titel = (kopf !== '' ? kopf + (text(l?.mix) ? ` - ${text(l?.mix)}` : '') : null) ?? text(ix?.titel) ?? mid;
    const key = camelotVon(l?.camelot) ?? camelotVon(ix?.camelot);
    const dauer = hoechste.beats ?? 0;
    return { material_id: mid, titel, quelle_bpm: positiv(ix?.quelle_bpm) ? ix.quelle_bpm : positiv(l?.bpm) ? l.bpm : hoechste.basis_bpm,
      fassungen: v.map((x) => ({ basis_bpm: x.basis_bpm, fassung: x.fassung, stems: x.stems })), dauer_beats: dauer,
      lufs: hoechste.lufs ?? -70, camelot: key ?? PLATZHALTER_KEY, tore_ok: hoechste.tore_ok, nur_fuer_andreas: hoechste.nur_fuer_andreas,
      ...(key === null ? { camelot_unbekannt: true as const } : {}) };
  }).sort(sortiere).slice(0, KISTE_MAX);
  return { version: 1, geaendert_sample: Number.isFinite(o.sample) ? Math.max(0, Math.floor(o.sample)) : 0, eintraege };
}

/**
 * Writes kiste.json atomically unless the file already holds these entries (the stamp alone is no change). `geschrieben`: the file was written.
 * `geaendert`: the list differs from the one the file held before, where no file counts as an empty list (a core without the file has none either),
 * so an empty stock on a fresh start is written but is not news for the core.
 */
export function schreibeKiste(o: KisteEingabe): { pfad: string; geschrieben: boolean; geaendert: boolean; datei: KisteDatei } {
  const pfad = kistePfad(o.arbeitsbestand);
  const datei = baueKiste(o);
  const neu = JSON.parse(JSON.stringify(datei.eintraege)) as KisteEintrag[];
  let gleich = false, vorher: KisteEintrag[] = [];
  try {
    const alt = JSON.parse(fs.readFileSync(pfad, 'utf8')) as KisteDatei;
    vorher = Array.isArray(alt.eintraege) ? alt.eintraege : [];
    gleich = isDeepStrictEqual(vorher, neu) && alt.version === 1;
  } catch { /* no file, a directory or garbage: written anew */ }
  if (!gleich) schreibeAtomar(pfad, `${JSON.stringify(datei, null, 1)}\n`, { endung: 'tmp', aufraeumen: true });
  return { pfad, geschrieben: !gleich, geaendert: !isDeepStrictEqual(vorher, neu), datei };
}

export interface KisteSchreiberOptionen extends Omit<KisteEingabe, 'sample'> {
  /** Sample of the last /uhr (0 before the first). */
  sample: () => number;
  verbunden: () => boolean;
  /** One /k/kiste to the core. */
  sende: () => void;
  log?: (z: { typ: 'kiste_fehler'; text: string }) => void;
}

/**
 * Keeps the file current and tells the core. `anlass` is called after every change of the working stock (and once at the start): triggers of one tick are
 * one write, and /k/kiste goes out only when the list changed. Without a connection the send waits for `kernDa` (the core said hello). A core that
 * (re)starts reads the file itself, so nothing is sent for a list that did not change.
 */
export class KisteSchreiber {
  private readonly o: KisteSchreiberOptionen;
  private ausstehend = false;
  private timer: NodeJS.Immediate | null = null;
  private tot = false;
  constructor(o: KisteSchreiberOptionen) { this.o = o; }

  anlass(): void {
    if (this.tot || this.timer !== null) return;
    this.timer = setImmediate(() => { this.timer = null; this.lauf(); });
  }

  kernDa(): void {
    if (!this.tot && this.ausstehend) this.lauf();
  }

  stoppe(): void {
    this.tot = true;
    if (this.timer !== null) clearImmediate(this.timer);
    this.timer = null;
  }

  private lauf(): void {
    try {
      const r = schreibeKiste({ arbeitsbestand: this.o.arbeitsbestand, mediathek: this.o.mediathek, bestand: this.o.bestand, sample: this.o.sample() });
      if (r.geaendert) this.ausstehend = true;
    } catch (e) {
      this.ausstehend = true;   // the file may be stale: the next success tells the core
      this.o.log?.({ typ: 'kiste_fehler', text: (e as Error).message });
      return;
    }
    if (!this.ausstehend) return;
    if (this.o.verbunden()) { this.o.sende(); this.ausstehend = false; }
  }
}

/** What the page shows for a `/e/taste kiste_wahl`: the entry of the file at the position the core reported; null for a bad file or index. */
export function kisteAuswahl(arbeitsbestand: string, index: number): { index: number; n: number; titel: string | null; material_id: string } | null {
  try {
    const d = JSON.parse(fs.readFileSync(kistePfad(arbeitsbestand), 'utf8')) as Partial<KisteDatei>;
    if (!Array.isArray(d.eintraege) || !Number.isInteger(index)) return null;
    const e = d.eintraege[index];
    if (!e || typeof e.material_id !== 'string') return null;
    return { index, n: d.eintraege.length, titel: typeof e.titel === 'string' && e.titel !== '' ? e.titel : null, material_id: e.material_id };
  } catch { return null; }
}
