// The desk map with the strudel streams resolved (container core, ADR 043 point 6). pult.json and apc20.json name the faders and PFL keys of the strudel
// streams as erz/<n>/<suffix>; the core has no such rows (it skips the entries since 24e83456d), the page server resolves them onto the strom tracks of the
// strudel module (stream_alias.ts loeseAlias). HTTP /regler did that already; the hand MIDI of the APC20 strips 5..7 never passed the page server.
//   - a strudel module sits in a container: the page server writes the map with every erz/<n>/<suffix> replaced by spur/<nr>/<suffix> next to the plain
//     one (<device>.aufgeloest.json) and loads it into the core (/k/mapping with that name)
//   - the module or its strom tracks move (every project change), or the core restarts: the map is resolved and loaded again, when it differs from the loaded one
//   - no module placed: the plain map is loaded again (the entries stay skipped, the strips do nothing)
//   - a desk map that does not have the practice key yet is given to the core with it, through the same copy (below)
// The learn tables (lernen.json, lernen-2..8.json) are resolved the same way: a table with erz/<n> entries gets a copy <name>.aufgeloest.json, which the core
// takes for the slot of its table (net.cpp lern_slot accepts the suffix); a table without a resolvable entry, or without a module, is left alone.
import fs from 'node:fs';
import path from 'node:path';
import type { BereichKontext } from '../../http/router.ts';
import type { Projekt } from '../../project/model.ts';
import { platzVonGruppe, strudelGruppe } from '../../project/model.ts';
import { loeseAlias } from '../../stream_alias.ts';
import { schreibeAtomar } from '../../atomar.ts';

/** The suffix of the device name of the resolved copy: pult -> pult.aufgeloest (file pult.aufgeloest.json). */
export const AUFGELOEST = '.aufgeloest';

type Eintrag = Record<string, unknown>;
export interface Karte { eintraege: Eintrag[]; [feld: string]: unknown }
export interface Aufgeloest { karte: Karte; aufgeloest: number; verworfen: number }
const ERZ = /^erz\/\d+\//;

/** Resolves every erz/<n>/<suffix> target of a map file. An entry that resolves onto a plain core row keeps all its fields with the new target; one that
 *  does not (no module, no strom track yet, an insert value) is left out. Pure. */
export function loeseKarte(quelle: unknown, p: Projekt | null, graphKind: (kanal: string) => 'instrument' | 'effekt' | null, hostSlot?: (erzPfad: string) => boolean): Aufgeloest {
  const k = quelle as Karte;
  const eintraege: Eintrag[] = [];
  let aufgeloest = 0, verworfen = 0;
  for (const e of Array.isArray(k.eintraege) ? k.eintraege : []) {
    const ziel = typeof e?.ziel === 'string' ? e.ziel : '';
    if (!ERZ.test(ziel)) { eintraege.push(e); continue; }
    const a = loeseAlias(p, ziel, graphKind, hostSlot);
    if (a.art === 'zeile') { eintraege.push({ ...e, ziel: a.pfad }); aufgeloest++; } else verworfen++;
  }
  return { karte: { ...k, eintraege }, aufgeloest, verworfen };
}

const LERN_TABELLEN = ['lernen', ...[2, 3, 4, 5, 6, 7, 8].map((k) => `lernen-${k}`)];

// The practice key (areas/practice) came after the desk map had been copied into his controller folder, and an update never writes that file. So the row
// goes into what the core is given, on the APC20 desk only and only while the key does nothing there, in the map or learned (lernen.json is that port).
const PRACTICE_ZIEL = 'modul/practice/key';
const PRACTICE_KEY: Eintrag = { nachricht: { typ: 'note', kanal: 1, nr: 86 }, ziel: PRACTICE_ZIEL, art: 'taste' };
const aufDerTaste = (e: Eintrag): boolean => {
  const n = e?.nachricht as { typ?: string; kanal?: number; nr?: number } | undefined;
  return e?.ziel === PRACTICE_ZIEL || (n?.typ === 'note' && n.kanal === 1 && n.nr === 86);
};
function mitPractice(k: Karte, gelernt: Eintrag[]): Karte | null {
  if (!String(k.quelle_port ?? '').includes('cypherdj-pult') || !Array.isArray(k.eintraege)) return null;
  return [...k.eintraege, ...gelernt].some(aufDerTaste) ? null : { ...k, eintraege: [...k.eintraege, PRACTICE_KEY] };
}

const modulPlatziert = (p: Projekt | null): boolean => !!p && !!p.live && (() => { const g = strudelGruppe(p); return !!g && platzVonGruppe(p, g.id) !== null; })();

export interface PultKarteOptionen {
  ordner: string;                                                       // the controller folder of the core (the core reads <ordner>/<device>.json)
  pult: () => string | null;                                            // the device of kern.toml controller_geraet
  graphArt: (kanal: string) => 'instrument' | 'effekt' | null;
  hostSlot?: (erzPfad: string) => boolean;                              // the slot has a host mapping (host learn): resolves without a graph
}

export class PultKarte {
  private geladen = new Map<string, string>();   // per map name, what the core holds: 'einfach' (the plain map, as at its start; also when absent) or the text of the resolved map
  private kette: Promise<unknown> = Promise.resolve();
  private readonly ctx: Pick<BereichKontext, 'sende' | 'warteQuittung' | 'log' | 'projekt'>;
  private readonly opt: PultKarteOptionen;
  constructor(ctx: Pick<BereichKontext, 'sende' | 'warteQuittung' | 'log' | 'projekt'>, opt: PultKarteOptionen) { this.ctx = ctx; this.opt = opt; }

  /** Brings the core's map in line with the open project; sends nothing when it is. Calls queue up. */
  abgleich(): Promise<void> {
    const lauf = this.kette.then(() => this.gleiche(false));
    this.kette = lauf.catch(() => undefined);
    return lauf.then(() => undefined);
  }

  /** Loads the current map again whatever the core holds (POST /controller/pult/laden); the receipt of the core or null. */
  laden(): Promise<{ status: number; grund: string } | null> {
    const lauf = this.kette.then(() => this.gleiche(true));
    this.kette = lauf.catch(() => undefined);
    return lauf;
  }

  /** The name the learn flow sends to the core for one learn table (lernen, lernen-2..8): the table is resolved fresh from its file on every call (a learn
   *  write has just made it newer than any copy), the copy <name>.aufgeloest.json is written and its name returned; the plain name when no module is placed,
   *  no entry resolves, or the file is unreadable. */
  lernName(name: string): string {
    const p = this.ctx.projekt?.() ?? null;
    if (!modulPlatziert(p)) return name;
    try {
      const r = loeseKarte(JSON.parse(fs.readFileSync(path.join(this.opt.ordner, `${name}.json`), 'utf8')), p, this.opt.graphArt, this.opt.hostSlot);
      if (r.aufgeloest === 0) return name;
      schreibeAtomar(path.join(this.opt.ordner, `${name}${AUFGELOEST}.json`), JSON.stringify(r.karte));
      return name + AUFGELOEST;
    } catch (e) { this.ctx.log({ typ: 'pult_karte', geraet: name, fehler: (e as Error).message }); return name; }
  }

  /** The core restarted: it holds the plain map again. */
  ereignis(adresse: string, _f: Record<string, unknown>): void {
    if (adresse !== '/e/neustart') return;
    this.geladen.clear();
    void this.abgleich();
  }

  private async gleiche(erzwingen: boolean): Promise<{ status: number; grund: string } | null> {
    const geraet = this.opt.pult();
    if (!geraet) return null;
    const q = await this.gleicheKarte(geraet, erzwingen, true);
    for (const name of LERN_TABELLEN) {
      if (!fs.existsSync(path.join(this.opt.ordner, `${name}.json`))) continue;
      await this.gleicheKarte(name, erzwingen, false);
    }
    return q;
  }

  private gelernt(): Eintrag[] {
    try { const k = JSON.parse(fs.readFileSync(path.join(this.opt.ordner, 'lernen.json'), 'utf8')) as Karte; return Array.isArray(k.eintraege) ? k.eintraege : []; }
    catch { return []; }
  }

  /** One map file: the plain name or its resolved copy is loaded, when it differs from what the core holds. `basis` is the desk map: it may get the
   *  practice key, and a missing or unreadable file is a logged refusal while a module is placed; a learn table without a resolvable entry loads nothing
   *  (the learn flow loads the plain one itself). */
  private async gleicheKarte(geraet: string, erzwingen: boolean, basis: boolean): Promise<{ status: number; grund: string } | null> {
    const bisher = this.geladen.get(geraet) ?? 'einfach';
    let text = 'einfach', name = geraet;
    const projekt = this.ctx.projekt?.() ?? null, platziert = modulPlatziert(projekt);
    if (basis || platziert) {
      let karte: Karte | null = null, geaendert = false;
      try { karte = JSON.parse(fs.readFileSync(path.join(this.opt.ordner, `${geraet}.json`), 'utf8')) as Karte; }
      catch (e) { if (platziert) { this.ctx.log({ typ: 'pult_karte', geraet, fehler: (e as Error).message }); return null; } }
      if (karte && platziert) {
        const r = loeseKarte(karte, projekt, this.opt.graphArt, this.opt.hostSlot);
        if (r.aufgeloest > 0) { karte = r.karte; geaendert = true; }
      }
      const mit = karte && basis ? mitPractice(karte, this.gelernt()) : null;
      if (mit) { karte = mit; geaendert = true; }
      if (geaendert) { text = JSON.stringify(karte); name = geraet + AUFGELOEST; }
    }
    if (!basis && text === 'einfach' && bisher === 'einfach') return null;
    if (!erzwingen && text === bisher) return null;
    if (name !== geraet) schreibeAtomar(path.join(this.opt.ordner, `${name}.json`), text);
    const q = await this.ctx.warteQuittung(this.ctx.sende('/k/mapping', { geraet: name }));
    if (q && (q.status === 3 || q.status === 5)) this.geladen.set(geraet, text);   // a refusal or silence: tried again at the next change
    return q;
  }
}
