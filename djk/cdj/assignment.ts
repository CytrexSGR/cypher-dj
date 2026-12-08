// Registry of known sticks and their assignments (spec 5.3): one JSON file, schema version 1, written through a temporary name and a rename.
// Every call reads the file anew, so a second process (page server, hand, command line) never works on a stale copy; an edit carries the
// revision it was based on and a stale one is refused with `zuordnung_veraltet`.
import fs from 'node:fs';
import path from 'node:path';
import { CdjFehler } from './reasons.ts';
import { ablageOrdner } from '../ui/paths.ts';

export interface StickEintrag { id: string; name: string; zuletzt: string | null; plan_hash: string | null; rev: number }
export interface Optionen { memoryAbleiten: boolean; rasterLos: 'auslassen' | 'ohne_raster'; spiegeln: boolean }
export interface Zuordnung { saetze: string[]; listen: string[]; shas: string[]; optionen: Optionen; rev: number }

/** Defaults from the questions section of the plan: memory cues on, tracks without a grid skipped, mirror on. */
export const VORGABE_OPTIONEN: Readonly<Optionen> = Object.freeze({ memoryAbleiten: true, rasterLos: 'auslassen', spiegeln: true });
const DATEI = 'register.json';
const SCHEMA = 1;
const NAME_MAX = 64;

interface Inhalt { schema: number; sticks: Record<string, StickEintrag>; zuordnungen: Record<string, Zuordnung> }

/** The registry folder: CYPHERDJ_CDJ if set, a test instance's own shared-memory folder, else <home>/werke/cdj (storage kind `cdj`). */
export function registerOrdner(): string { return ablageOrdner('cdj'); }

const leer = (): Inhalt => ({ schema: SCHEMA, sticks: {}, zuordnungen: {} });
const einfach = (o: unknown): o is Record<string, unknown> => typeof o === 'object' && o !== null && !Array.isArray(o);
const textListe = (x: unknown): x is string[] => Array.isArray(x) && x.every((t) => typeof t === 'string');

function pruefeId(id: string): void {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new CdjFehler('kein_stick', 'the stick id has an invalid form');
}

function bereinigeName(roh: string): string {
  const n = typeof roh === 'string' ? roh.trim() : '';
  if (n === '' || [...n].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(n)) throw new CdjFehler('stick_name_unzulaessig');
  return n;
}
const nameSchluessel = (n: string): string => n.normalize('NFC').toLowerCase();

function bereinigeZuordnung(z: unknown): Omit<Zuordnung, 'rev'> {
  const nein = (): never => { throw new CdjFehler('zuordnung_ungueltig'); };
  if (!einfach(z)) return nein();
  const { saetze, listen, shas, optionen } = z;
  if (!textListe(saetze) || !textListe(listen) || !textListe(shas) || !einfach(optionen)) return nein();
  const { memoryAbleiten, rasterLos, spiegeln } = optionen;
  if (typeof memoryAbleiten !== 'boolean' || typeof spiegeln !== 'boolean' || (rasterLos !== 'auslassen' && rasterLos !== 'ohne_raster')) return nein();
  const eindeutig = (l: string[]): string[] => [...new Set(l)];
  return { saetze: eindeutig(saetze), listen: eindeutig(listen), shas: eindeutig(shas), optionen: { memoryAbleiten, rasterLos, spiegeln } };
}

export class Register {
  private readonly ordner: string;
  private readonly datei: string;
  constructor(ordner: string) { this.ordner = ordner; this.datei = path.join(ordner, DATEI); }

  private lies(): Inhalt {
    let roh: string;
    try { roh = fs.readFileSync(this.datei, 'utf8'); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return leer();
      throw new CdjFehler('register_unlesbar', String((e as Error).message));
    }
    let j: unknown;
    try { j = JSON.parse(roh); } catch { throw new CdjFehler('register_unlesbar', 'not JSON'); }
    if (!einfach(j) || j.schema !== SCHEMA || !einfach(j.sticks) || !einfach(j.zuordnungen)) {
      throw new CdjFehler('register_unlesbar', 'unknown layout or version');
    }
    return j as unknown as Inhalt;
  }

  /** Temporary name in the same folder, flush, rename. A failure removes the temporary file and leaves the old one. */
  private schreibe(inhalt: Inhalt): void {
    fs.mkdirSync(this.ordner, { recursive: true });
    const tmp = path.join(this.ordner, `.${DATEI}.${process.pid}.${Date.now().toString(36)}.tmp`);
    const fd = fs.openSync(tmp, 'wx', 0o644);
    try {
      try { fs.writeSync(fd, `${JSON.stringify(inhalt, null, 2)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, this.datei);
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* the original error is the one to report */ }
      throw e;
    }
  }

  sticks(): StickEintrag[] { return Object.values(this.lies().sticks).map((e) => ({ ...e })); }

  stick(id: string): StickEintrag | null {
    try { pruefeId(id); } catch { return null; }
    const e = this.lies().sticks[id];
    return e ? { ...e } : null;
  }

  /** Names a stick; a stick the registry does not know yet is created (revision 0 expected, 1 after). */
  benenne(id: string, name: string, rev: number): StickEintrag {
    pruefeId(id);
    const n = bereinigeName(name);
    const inhalt = this.lies();
    const e = inhalt.sticks[id];
    if ((e?.rev ?? 0) !== rev) throw new CdjFehler('zuordnung_veraltet');
    const schluessel = nameSchluessel(n);
    for (const a of Object.values(inhalt.sticks)) if (a.id !== id && nameSchluessel(a.name) === schluessel) throw new CdjFehler('stick_name_vergeben');
    const neu: StickEintrag = { id, name: n, zuletzt: e?.zuletzt ?? null, plan_hash: e?.plan_hash ?? null, rev: rev + 1 };
    inhalt.sticks[id] = neu;
    this.schreibe(inhalt);
    return { ...neu };
  }

  /** Notes the last run on the entry. Not an owner edit, so the revision stays; the run code calls it after a finished run. */
  vermerkeLauf(id: string, zuletzt: string, planHash: string): StickEintrag {
    pruefeId(id);
    const inhalt = this.lies();
    const e = inhalt.sticks[id];
    if (!e) throw new CdjFehler('stick_unbenannt');
    const neu: StickEintrag = { ...e, zuletzt, plan_hash: planHash };
    inhalt.sticks[id] = neu;
    this.schreibe(inhalt);
    return { ...neu };
  }

  /** What goes to the stick; a named stick without a stored assignment has the defaults at revision 0. */
  zuordnung(id: string): Zuordnung {
    pruefeId(id);
    const inhalt = this.lies();
    if (!inhalt.sticks[id]) throw new CdjFehler('stick_unbenannt');
    const z = inhalt.zuordnungen[id];
    return z ? { ...z, saetze: [...z.saetze], listen: [...z.listen], shas: [...z.shas], optionen: { ...z.optionen } }
      : { saetze: [], listen: [], shas: [], optionen: { ...VORGABE_OPTIONEN }, rev: 0 };
  }

  setzeZuordnung(id: string, z: Omit<Zuordnung, 'rev'> | Zuordnung, rev: number): Zuordnung {
    pruefeId(id);
    const inhalt = this.lies();
    if (!inhalt.sticks[id]) throw new CdjFehler('stick_unbenannt');
    const sauber = bereinigeZuordnung(z);
    if ((inhalt.zuordnungen[id]?.rev ?? 0) !== rev) throw new CdjFehler('zuordnung_veraltet');
    const neu: Zuordnung = { ...sauber, rev: rev + 1 };
    inhalt.zuordnungen[id] = neu;
    this.schreibe(inhalt);
    return { ...neu };
  }
}
