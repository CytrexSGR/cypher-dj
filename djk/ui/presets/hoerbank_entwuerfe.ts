// Drafts of the listening bench: sounds that are built on request (a graph plus knob values and a description) and queued for the ear before
// they exist in the library. A draft lives in <user presets folder>/.entwuerfe/<device>/<slug>.preset.json, a store of its own that no list,
// search or apply route reads; its register-like id is "entwurf:baukasten/<slug>". Only the verdict "behalten" promotes it to a user preset
// (hoerbank.ts); "ueberarbeiten" and "verwerfen" leave it where it is, with its verdict.
//
// Intake is strict, the same checks as saving a preset (model.ts pruefeEingabe: vocabulary, ranges, device) plus two that only a draft needs:
// every knob must belong to a `regler` of the named graph, and the preview service must be able to render it (pruefe). A sound that is already in
// the library (same graph, same values) is not queued again but reported as `doppelt`. Nothing here plays or renders.
import fs from 'node:fs';
import path from 'node:path';
import { reglerVonGraph } from '../graphs.ts';
import { PresetFehler, pruefeName, slugVon, type Eintrag } from './model.ts';
import { PresetSpeicher } from './store.ts';
import { klangHash } from './hoerbank_urteile.ts';
import { PresetVorhoerFehler } from './prelisten.ts';

export const ENTWURF_MAX = 24;   // drafts accepted in one call: a sound round, not a flood
export interface EntwurfEingabe { name?: unknown; graph?: unknown; werte?: unknown; beschreibung?: unknown; tags?: unknown; notiz?: unknown; stifte?: unknown; modulation?: unknown }
export interface EntwurfAufnahme {
  angelegt: { id: string; name: string }[];
  doppelt: { name: string; id: string }[];   // id of the library preset that already sounds like it
  abgelehnt: { name: string; grund: string; text: string }[];
}
export interface EntwurfOptionen {
  speicher: PresetSpeicher; graphenOrdner?: string;
  pruefe?: (id: string) => void;   // the preview service's refusal before a render (BankRenderer.pruefe)
}

const knopfNr = (name: string): number | null => { const m = /^knob(\d+)$/.exec(name); return m ? Number(m[1]) : null; };

export class EntwurfLager {
  /** The hidden store: the same class as the library, rooted in <user presets>/.entwuerfe (werk and vocabulary are shared). */
  readonly speicher: PresetSpeicher;
  private readonly o: EntwurfOptionen;
  constructor(o: EntwurfOptionen) {
    this.o = o;
    this.speicher = new PresetSpeicher({ werk: o.speicher.werk, nutzer: path.join(o.speicher.nutzer, '.entwuerfe'), vok: o.speicher.vok });
  }

  /** Validates every draft and stores the good ones; a bad one never stops the others. */
  nimmAuf(eingaben: unknown): EntwurfAufnahme {
    const aus: EntwurfAufnahme = { angelegt: [], doppelt: [], abgelehnt: [] };
    if (!Array.isArray(eingaben) || eingaben.length === 0 || eingaben.length > ENTWURF_MAX) {
      throw new PresetFehler(400, 'entwuerfe_ungueltig', `entwuerfe must be a list of 1 to ${ENTWURF_MAX} drafts`);
    }
    const bekannt = this.bibliothek();
    for (const roh of eingaben) {
      const e = (roh !== null && typeof roh === 'object' && !Array.isArray(roh) ? roh : {}) as EntwurfEingabe;
      const name = typeof e.name === 'string' ? e.name : '?';
      try { this.eine(e, bekannt, aus); } catch (x) {
        if (x instanceof PresetFehler) aus.abgelehnt.push({ name, grund: x.fehler, text: x.text });
        else if (x instanceof PresetVorhoerFehler) aus.abgelehnt.push({ name, grund: x.grund, text: x.text });
        else throw x;
      }
    }
    return aus;
  }

  // the sound hash of every library preset of the Baukasten (discarded ones included: a discarded sound is not offered again as new)
  private bibliothek(): Map<string, string> {
    const m = new Map<string, string>();
    for (const e of this.o.speicher.liste({ geraet: 'baukasten', verworfene: true })) {
      if (e.fehler !== undefined) continue;
      try { const k = klangHash(this.o.speicher.lies(e.herkunft, e.geraet, e.slug)); if (!m.has(k)) m.set(k, `${e.herkunft}:${e.geraet}/${e.slug}`); } catch { /* a damaged file has no sound to compare */ }
    }
    for (const e of this.liste()) {   // drafts that are already here (also those rated "rework" or "discard"): the same sound is not offered twice
      if (e.fehler !== undefined) continue;
      try { const k = klangHash(this.speicher.lies('nutzer', e.geraet, e.slug)); if (!m.has(k)) m.set(k, `entwurf:${e.geraet}/${e.slug}`); } catch { /* damaged */ }
    }
    return m;
  }

  private eine(e: EntwurfEingabe, bekannt: Map<string, string>, aus: EntwurfAufnahme): void {
    const graph = typeof e.graph === 'string' ? e.graph : '';
    const regler = reglerVonGraph(graph, this.o.graphenOrdner);
    if (regler === null) throw new PresetFehler(404, 'graph_unbekannt', `the graph '${graph.slice(0, 40)}' is not installed`);
    const werte = e.werte;
    if (werte !== null && typeof werte === 'object' && !Array.isArray(werte)) {
      for (const k of Object.keys(werte as object)) {
        const nr = knopfNr(k);
        if (nr !== null && !(String(nr) in regler)) throw new PresetFehler(400, 'knopf_ohne_regler', `the graph '${graph}' has no knob ${nr}`);
      }
    }
    const eingabe = { name: e.name, geraet: 'baukasten', graph, werte, beschreibung: e.beschreibung, tags: e.tags, notiz: e.notiz, stifte: e.stifte, modulation: e.modulation };
    // saved first (the store's strict check is the one check of a preset), then judged: the library comparison needs the stored shape
    const name = this.freierName(pruefeName(e.name));
    const r = this.speicher.speichere({ ...eingabe, name }, { quelle: 'cypher' });
    const id = `entwurf:baukasten/${r.slug}`;
    const hash = klangHash(r.preset);
    const dort = bekannt.get(hash);
    if (dort !== undefined) { this.weg(r.slug); aus.doppelt.push({ name: r.preset.name, id: dort }); return; }
    try { this.o.pruefe?.(id); } catch (x) { this.weg(r.slug); throw x; }
    bekannt.set(hash, id);   // two equal drafts in one call: the second is a duplicate of the first
    aus.angelegt.push({ id, name: r.preset.name });
  }

  // a name that is taken in the draft store gets " 2", " 3", ... (a new round of the same idea is a new draft, not an overwrite)
  private freierName(name: string): string {
    const frei = (n: string): boolean => { try { this.speicher.lies('nutzer', 'baukasten', slugVon(n)); return false; } catch (x) { return x instanceof PresetFehler && x.code === 404; } };
    if (frei(name)) return name;
    for (let i = 2; i < 100; i++) { const n = `${name} ${i}`; if (frei(n)) return n; }
    return `${name} ${Date.now()}`;
  }
  private weg(slug: string): void { try { fs.rmSync(this.speicher.pfad('nutzer', 'baukasten', slug), { force: true }); } catch { /* best effort: a refused draft leaves no file */ } }

  /** The drafts on disk, newest first. */
  liste(): Eintrag[] {
    return this.speicher.liste({ geraet: 'baukasten', herkunft: 'nutzer' }).sort((a, b) => ((b.geaendert ?? '') < (a.geaendert ?? '') ? -1 : 1));
  }
}
