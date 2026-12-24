// Hoerbank ratings: <user presets folder>/hoerbank.json, one entry per preset id:
//   { urteil: 'behalten' | 'ueberarbeiten' | 'verwerfen', notiz, wann, klang_hash }
// klang_hash is the sound hash of the preset at the time of the rating. A preset whose sound changed since then counts as unheard again
// (the rating stays on disk for reference, but it is no longer "current"). Discarding never deletes a preset: a discarded preset is only
// hidden from the normal lists (hidden() feeds PresetSpeicher.liste), and a new rating (or clear()) brings it back. Factory presets can be
// rated too; the file lives next to the user presets and never touches a factory file.
// Read-change-write is one synchronous section within the process; a lock file guards it against a second process (lock.ts).
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar } from '../atomar.ts';
import { nimmSperre, SperreBelegt } from '../lock.ts';
import { PresetFehler, type Preset } from './model.ts';
import { BANK_ID } from './preset_id.ts';
import { klangVon } from './vocabulary.ts';

export const URTEILE = ['behalten', 'ueberarbeiten', 'verwerfen'] as const;
export type Urteil = typeof URTEILE[number];
export interface UrteilEintrag { urteil: Urteil; notiz: string; wann: string; klang_hash: string }
export type UrteilDatei = Record<string, UrteilEintrag>;
export const NOTIZ_MAX = 500;
export const istUrteil = (x: unknown): x is Urteil => typeof x === 'string' && (URTEILE as readonly string[]).includes(x);

export interface UrteilFilter { seit?: string; urteil?: Urteil; mit_notiz?: boolean; nur_aktuelle?: boolean }
export interface UrteilZeile extends UrteilEintrag { id: string; aktuell: boolean }

/** The sound hash a rating is tied to: the register's `klang` recipe (register.ts), so it also follows the modulation. */
export const klangHash = (p: Pick<Preset, 'geraet' | 'werte' | 'graph' | 'stifte' | 'modulation' | 'zustand'>): string => klangVon(p);

export class HoerbankUrteile {
  readonly pfad: string;
  private readonly jetzt: () => Date;
  private zwischen: { stempel: string; inhalt: UrteilDatei } | null = null;
  constructor(ordner: string, o: { jetzt?: () => Date } = {}) {
    this.pfad = path.join(ordner, 'hoerbank.json');
    this.jetzt = o.jetzt ?? (() => new Date());
  }

  // cached on the file's mtime and size: the lists call hidden() once per preset
  private lade(): UrteilDatei {
    let st: fs.Stats;
    try { st = fs.statSync(this.pfad); } catch { this.zwischen = null; return {}; }
    const stempel = `${st.mtimeMs}:${st.size}`;
    if (this.zwischen?.stempel === stempel) return this.zwischen.inhalt;
    let j: unknown;
    try { j = JSON.parse(fs.readFileSync(this.pfad, 'utf8')); } catch { throw new PresetFehler(409, 'hoerbank_kaputt'); }
    const inhalt: UrteilDatei = {};
    if (j !== null && typeof j === 'object' && !Array.isArray(j)) {
      for (const [id, e] of Object.entries(j as Record<string, unknown>)) {
        const z = e as Partial<UrteilEintrag> | null;
        if (!BANK_ID.test(id) || z === null || typeof z !== 'object' || !istUrteil(z.urteil)) continue;   // a foreign or damaged entry is skipped, never repaired
        inhalt[id] = { urteil: z.urteil, notiz: typeof z.notiz === 'string' ? z.notiz : '', wann: typeof z.wann === 'string' ? z.wann : '', klang_hash: typeof z.klang_hash === 'string' ? z.klang_hash : '' };
      }
    }
    this.zwischen = { stempel, inhalt };
    return inhalt;
  }

  private aendere<T>(f: (d: UrteilDatei) => T): T {
    fs.mkdirSync(path.dirname(this.pfad), { recursive: true });
    let frei: () => void;
    try { frei = nimmSperre(`${this.pfad}.sperre`); }
    catch (e) { if (e instanceof SperreBelegt) throw new PresetFehler(409, 'preset_busy'); throw e; }
    try {
      const d = structuredClone(this.lade());
      const r = f(d);
      schreibeAtomar(this.pfad, JSON.stringify(d, null, 1) + '\n', { aufraeumen: true });
      this.zwischen = null;
      return r;
    } finally { frei(); }
  }

  /** The current rating of a preset: null when it was never rated or its sound changed since. */
  aktuell(id: string, klang: string): UrteilEintrag | null {
    const e = this.lade()[id];
    return e !== undefined && e.klang_hash === klang ? e : null;
  }

  /** The stored rating whatever the sound did (for display: "rated earlier, sound changed"). */
  roh(id: string): UrteilEintrag | null { return this.lade()[id] ?? null; }

  setze(id: string, klang: string, urteil: Urteil, notiz: string): UrteilEintrag {
    if (!BANK_ID.test(id)) throw new PresetFehler(400, 'preset_id_ungueltig');
    if (!istUrteil(urteil)) throw new PresetFehler(400, 'urteil_ungueltig');
    if (typeof notiz !== 'string' || notiz.length > NOTIZ_MAX) throw new PresetFehler(400, 'notiz_ungueltig');
    const e: UrteilEintrag = { urteil, notiz: notiz.trim(), wann: this.jetzt().toISOString(), klang_hash: klang };
    return this.aendere((d) => { d[id] = e; return e; });
  }

  /** Removes a rating (a discarded preset is visible again). Returns whether there was one. */
  loesche(id: string): boolean {
    if (!(id in this.lade())) return false;
    return this.aendere((d) => delete d[id]);
  }

  /** A renamed preset keeps its rating: the entry moves to the new id. */
  benenne(alt: string, neu: string): void {
    if (alt === neu || !(alt in this.lade()) || !BANK_ID.test(neu)) return;
    this.aendere((d) => { d[neu] = d[alt]; delete d[alt]; });
  }

  /** A discarded preset with an up to date rating is hidden from the normal lists. Never throws: a damaged ratings file hides nothing
   *  (the lists must not turn into "damaged" rows because of a side file); the bench itself still reports hoerbank_kaputt. */
  verborgen = (id: string, klang: string): boolean => { try { return this.aktuell(id, klang)?.urteil === 'verwerfen'; } catch { return false; } };

  alle(f: UrteilFilter = {}, klangVon?: (id: string) => string | null): UrteilZeile[] {
    const zeilen: UrteilZeile[] = [];
    for (const [id, e] of Object.entries(this.lade())) {
      const k = klangVon ? klangVon(id) : null;
      const aktuell = klangVon ? k === e.klang_hash : true;
      if (f.nur_aktuelle && !aktuell) continue;
      if (f.seit !== undefined && e.wann < f.seit) continue;
      if (f.urteil !== undefined && e.urteil !== f.urteil) continue;
      if (f.mit_notiz === true && e.notiz === '') continue;
      if (f.mit_notiz === false && e.notiz !== '') continue;
      zeilen.push({ id, ...e, aktuell });
    }
    return zeilen.sort((a, b) => (a.wann < b.wann ? -1 : a.wann > b.wann ? 1 : a.id < b.id ? -1 : 1));
  }
}
