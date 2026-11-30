// The desk map with the strudel streams resolved (container core, ADR 043 point 6). pult.json and apc20.json name the faders and PFL keys of the strudel
// streams as erz/<n>/<suffix>; the core has no such rows (it skips the entries since 24e83456d), the page server resolves them onto the strom tracks of the
// strudel module (stream_alias.ts loeseAlias). HTTP /regler did that already; the hand MIDI of the APC20 strips 5..7 never passed the page server.
//   - a strudel module sits in a container: the page server writes the map with every erz/<n>/<suffix> replaced by spur/<nr>/<suffix> next to the plain
//     one (<device>.aufgeloest.json) and loads it into the core (/k/mapping with that name)
//   - the module or its strom tracks move (every project change), or the core restarts: the map is resolved and loaded again, when it differs from the loaded one
//   - no module placed: the plain map is loaded again (the entries stay skipped, the strips do nothing)
// The learn tables (lernen.json, lernen-<k>.json) are NOT resolved here: the core derives the slot of a table from the exact file name (net.cpp lern_slot),
// so a resolved copy needs a name the core does not know yet.
import fs from 'node:fs';
import path from 'node:path';
import type { BereichKontext } from '../../http/router.ts';
import type { Projekt } from '../../project/model.ts';
import { platzVonGruppe, strudelGruppe } from '../../project/model.ts';
import { loeseAlias } from '../../stream_alias.ts';
import { schreibeAtomar } from '../devices/edges.ts';

/** The suffix of the device name of the resolved copy: pult -> pult.aufgeloest (file pult.aufgeloest.json). */
export const AUFGELOEST = '.aufgeloest';

type Eintrag = Record<string, unknown>;
export interface Karte { eintraege: Eintrag[]; [feld: string]: unknown }
export interface Aufgeloest { karte: Karte; aufgeloest: number; verworfen: number }
const ERZ = /^erz\/\d+\//;

/** Resolves every erz/<n>/<suffix> target of a map file. An entry that resolves onto a plain core row keeps all its fields with the new target; one that
 *  does not (no module, no strom track yet, an insert value) is left out. Pure. */
export function loeseKarte(quelle: unknown, p: Projekt | null, graphKind: (kanal: string) => 'instrument' | 'effekt' | null): Aufgeloest {
  const k = quelle as Karte;
  const eintraege: Eintrag[] = [];
  let aufgeloest = 0, verworfen = 0;
  for (const e of Array.isArray(k.eintraege) ? k.eintraege : []) {
    const ziel = typeof e?.ziel === 'string' ? e.ziel : '';
    if (!ERZ.test(ziel)) { eintraege.push(e); continue; }
    const a = loeseAlias(p, ziel, graphKind);
    if (a.art === 'zeile') { eintraege.push({ ...e, ziel: a.pfad }); aufgeloest++; } else verworfen++;
  }
  return { karte: { ...k, eintraege }, aufgeloest, verworfen };
}

const modulPlatziert = (p: Projekt | null): boolean => !!p && !!p.live && (() => { const g = strudelGruppe(p); return !!g && platzVonGruppe(p, g.id) !== null; })();

export interface PultKarteOptionen {
  ordner: string;                                                       // the controller folder of the core (the core reads <ordner>/<device>.json)
  pult: () => string | null;                                            // the device of kern.toml controller_geraet
  graphArt: (kanal: string) => 'instrument' | 'effekt' | null;
}

export class PultKarte {
  private geladen = 'einfach';   // what the core holds: 'einfach' (the plain map, as at its start) or the text of the resolved map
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

  /** The core restarted: it holds the plain map again. */
  ereignis(adresse: string, _f: Record<string, unknown>): void {
    if (adresse !== '/e/neustart') return;
    this.geladen = 'einfach';
    void this.abgleich();
  }

  private async gleiche(erzwingen: boolean): Promise<{ status: number; grund: string } | null> {
    const geraet = this.opt.pult();
    if (!geraet) return null;
    let text = 'einfach', name = geraet;
    let quelle: unknown = null;
    if (modulPlatziert(this.ctx.projekt?.() ?? null)) {
      try { quelle = JSON.parse(fs.readFileSync(path.join(this.opt.ordner, `${geraet}.json`), 'utf8')); } catch (e) { this.ctx.log({ typ: 'pult_karte', geraet, fehler: (e as Error).message }); return null; }
      const r = loeseKarte(quelle, this.ctx.projekt?.() ?? null, this.opt.graphArt);
      if (r.aufgeloest > 0) { text = JSON.stringify(r.karte); name = geraet + AUFGELOEST; }
    }
    if (!erzwingen && text === this.geladen) return null;
    if (name !== geraet) schreibeAtomar(path.join(this.opt.ordner, `${name}.json`), text);
    const q = await this.ctx.warteQuittung(this.ctx.sende('/k/mapping', { geraet: name }));
    if (q && (q.status === 3 || q.status === 5)) this.geladen = text;   // a refusal or silence: tried again at the next change
    return q;
  }
}
