// The building blocks (settings plan task 15, spec section 8): which blocks run, what they cost, and switching a block with djk/start/djk-baustein.
// The registry is djk/config/bausteine.json. The page process only ever acts on its own instance: it passes it to djk-baustein explicitly.
import fs from 'node:fs';
import path from 'node:path';
import { EinstellungFehler, type Ausfuehren } from './dienst.ts';

export interface Baustein {
  id: string; titel: string; hilfe: string; units: string[]; art: 'schaltbar' | 'fest' | 'bei_bedarf';
  braucht: string[]; autostart: string | null;
}
export interface BausteinSicht {
  id: string; titel: string; hilfe: string; art: Baustein['art']; braucht: string[]; autostart: string | null;
  gesperrt: string | null; zustand: 'an' | 'aus'; ram_bytes: number | null; cpu_prozent: number | null;
}
export interface UnitStand { aktiv: boolean; MemoryCurrent: number | null; CPUUsageNSec: number | null }
export interface BausteinOptionen {
  bausteine: Baustein[];
  fuehreAus: Ausfuehren;
  klingt: () => boolean;
  instanz: string;
  djk: string;
  /** replaces the `systemctl --user show` of one unit (tests, or a different reader) */
  zeigeUnit?: (name: string) => Promise<UnitStand>;
  /** the wait of the CPU measurement; the default really waits */
  schlafe?: (ms: number) => Promise<void>;
  fensterMs?: number;
}

export function ladeBausteine(datei: string): Baustein[] {
  const roh = JSON.parse(fs.readFileSync(datei, 'utf8')) as Record<string, unknown>[];
  return roh.map((b) => ({
    id: String(b.id), titel: String(b.titel), hilfe: String(b.hilfe ?? ''), units: (b.units as string[]) ?? [], art: b.art as Baustein['art'],
    braucht: (b.braucht as string[]) ?? [], autostart: typeof b.autostart === 'string' ? b.autostart : null,
  }));
}

// ---- unit name → block ---------------------------------------------------------------------------------------------------------------------------

const VARIABEL = '[*]';          // a part the start scripts build at run time: matches one or more characters
const INSTANZ = '[a-i*]';        // the instance suffix letter
const maske = (muster: string): RegExp => {
  let r = '';
  for (let i = 0; i < muster.length;) {
    if (muster.startsWith(VARIABEL, i)) { r += '.+'; i += VARIABEL.length; } else if (muster.startsWith(INSTANZ, i)) { r += '[a-i]'; i += INSTANZ.length; } else { r += muster[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); i++; }
  }
  return new RegExp(`^${r}$`);
};
const literalPraefix = (muster: string): number => { const k = muster.indexOf('['); return k < 0 ? muster.length : k; };
// a pattern whose literal part is just the common prefix (cypherdj-[*][*]) would make the block a catch-all for every unit: it is no resolver pattern
const BASIS = 'cypherdj-';

/** The block a unit belongs to, or null (not ours, or another instance's). Several matching patterns: the longest literal prefix wins. */
export function loeseUnitAuf(einheit: string, bausteine: Baustein[], instanz: string): string | null {
  const name = einheit.replace(/\.service$/, '');
  const suffix = /-([a-i])$/.exec(name);
  if (instanz === '' ? suffix !== null : suffix?.[1] !== instanz) return null;
  let bester: string | null = null, laenge = -1;
  for (const b of bausteine) for (const m of b.units) {
    const l = literalPraefix(m);
    if (l <= BASIS.length || l <= laenge || !maske(m).test(name)) continue;
    bester = b.id; laenge = l;
  }
  return bester;
}

/** Why a block cannot be switched on this instance, or null: a block with no instance pattern (no `[a-i*]`) exists for the main studio only. */
export function sperreGrund(b: Baustein, instanz: string): string | null {
  return instanz !== '' && !b.units.some((m) => m.includes(INSTANZ)) ? 'this block belongs to the main studio: a test instance shows it read-only' : null;
}

// ---- the service -------------------------------------------------------------------------------------------------------------------------------

const zahl = (t: string | undefined): number | null => (t !== undefined && /^\d+$/.test(t.trim()) ? Number(t.trim()) : null);
const SYSTEMCTL = ['systemctl', '--user'];

export class BausteinDienst {
  private o: BausteinOptionen;
  private reihe: Promise<unknown> = Promise.resolve();
  constructor(o: BausteinOptionen) { this.o = o; }

  private async zeige(name: string): Promise<UnitStand> {
    if (this.o.zeigeUnit) return this.o.zeigeUnit(name);
    const r = await this.o.fuehreAus([...SYSTEMCTL, 'show', '-p', 'ActiveState', '-p', 'MemoryCurrent', '-p', 'CPUUsageNSec', `${name}.service`], {});
    const w = Object.fromEntries(r.aus.split('\n').map((z) => { const k = z.indexOf('='); return k < 0 ? ['', ''] : [z.slice(0, k), z.slice(k + 1)]; }));
    return { aktiv: w.ActiveState === 'active' || w.ActiveState === 'activating', MemoryCurrent: zahl(w.MemoryCurrent), CPUUsageNSec: zahl(w.CPUUsageNSec) };
  }

  /** the active units of this instance, by block */
  private async laufend(): Promise<Map<string, string[]>> {
    const r = await this.o.fuehreAus([...SYSTEMCTL, 'list-units', '--type=service', '--state=active,activating,reloading', '--plain', '--no-legend', '--no-pager', 'cypherdj-*'], {});
    if (r.code !== 0) throw new EinstellungFehler(503, 'bausteine_nicht_lesbar', r.aus.trim().slice(0, 300));
    const aus = new Map<string, string[]>();
    for (const z of r.aus.split('\n')) {
      const n = z.trim().split(/\s+/)[0];
      if (!n || !n.startsWith('cypherdj-')) continue;
      const id = loeseUnitAuf(n, this.o.bausteine, this.o.instanz);
      if (id) aus.set(id, [...(aus.get(id) ?? []), n.replace(/\.service$/, '')]);
    }
    return aus;
  }

  async liste(): Promise<{ bausteine: BausteinSicht[]; summe: { ram_bytes: number; cpu_prozent: number } }> {
    const lauf = await this.laufend();
    const namen = [...lauf.values()].flat();
    const eins = new Map(await Promise.all(namen.map(async (n) => [n, await this.zeige(n)] as const)));
    await (this.o.schlafe ?? ((ms) => new Promise<void>((f) => setTimeout(f, ms))))(this.o.fensterMs ?? 2000);
    const zwei = new Map(await Promise.all(namen.map(async (n) => [n, await this.zeige(n)] as const)));
    const fenster = (this.o.fensterMs ?? 2000) * 1e6;   // ns
    const sicht = this.o.bausteine.map((b): BausteinSicht => {
      const units = lauf.get(b.id) ?? [];
      let ram: number | null = null, cpuNs: number | null = null;
      for (const n of units) {
        const a = eins.get(n), z = zwei.get(n);
        if (z?.MemoryCurrent != null) ram = (ram ?? 0) + z.MemoryCurrent;
        if (a?.CPUUsageNSec != null && z?.CPUUsageNSec != null && z.CPUUsageNSec >= a.CPUUsageNSec) cpuNs = (cpuNs ?? 0) + (z.CPUUsageNSec - a.CPUUsageNSec);
      }
      const an = units.length > 0;
      return {
        id: b.id, titel: b.titel, hilfe: b.hilfe, art: b.art, braucht: b.braucht, autostart: b.autostart, gesperrt: sperreGrund(b, this.o.instanz), zustand: an ? 'an' : 'aus',
        ram_bytes: an ? ram : 0, cpu_prozent: an ? (cpuNs === null ? null : Math.round((cpuNs / fenster) * 1000) / 10) : 0,
      };
    });
    const summe = { ram_bytes: sicht.reduce((s, b) => s + (b.ram_bytes ?? 0), 0), cpu_prozent: Math.round(sicht.reduce((s, b) => s + (b.cpu_prozent ?? 0), 0) * 10) / 10 };
    return { bausteine: sicht, summe };
  }

  /** Switch one block. Writes never overlap. */
  schalte(id: string, an: unknown): Promise<{ ok: true; id: string; an: boolean }> {
    const lauf = this.reihe.then(() => this.schalteEinzeln(id, an));
    this.reihe = lauf.catch(() => undefined);
    return lauf;
  }

  private async schalteEinzeln(id: string, an: unknown): Promise<{ ok: true; id: string; an: boolean }> {
    const b = this.o.bausteine.find((x) => x.id === id);
    if (!b) throw new EinstellungFehler(404, 'unbekannt', id);
    if (b.art !== 'schaltbar') throw new EinstellungFehler(409, 'nicht_schaltbar', id);
    const sperre = sperreGrund(b, this.o.instanz);
    if (sperre) throw new EinstellungFehler(409, 'nicht_schaltbar', sperre);
    if (typeof an !== 'boolean') throw new EinstellungFehler(400, 'ungueltig', 'the body needs "an": true or false');
    const lauf = await this.laufend();
    if (an) {
      const fehlt = b.braucht.find((n) => !lauf.has(n));
      if (fehlt) throw new EinstellungFehler(409, 'braucht', fehlt);
    } else {
      if (this.o.klingt()) throw new EinstellungFehler(409, 'musik_laeuft');
      const abhaengig = this.o.bausteine.find((x) => x.braucht.includes(id) && lauf.has(x.id));
      if (abhaengig) throw new EinstellungFehler(409, 'braucht', abhaengig.id);
    }
    const r = await this.o.fuehreAus([path.join(this.o.djk, 'start', 'djk-baustein'), '--instanz', this.o.instanz, id, an ? 'an' : 'aus'], { CYPHERDJ_INSTANZ: this.o.instanz });
    const text = r.aus.trim().split('\n').pop()?.trim() || undefined;
    if (r.code === 0) return { ok: true, id, an };
    if (r.code === 2) throw new EinstellungFehler(409, 'baustein_abgelehnt', text);
    throw new EinstellungFehler(502, 'baustein_fehlgeschlagen', text);
  }
}
