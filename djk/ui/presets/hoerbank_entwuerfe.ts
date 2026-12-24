// Drafts of the listening bench: sounds that are built on request (a graph plus knob values and a description) and queued for the ear before
// they exist in the library. A draft lives in <user presets folder>/.entwuerfe/<device>/<slug>.preset.json, a store of its own that no list,
// search or apply route reads; its register-like id is "entwurf:baukasten/<slug>". Only the verdict "behalten" promotes it to a user preset
// (hoerbank.ts); "ueberarbeiten" and "verwerfen" leave it where it is, with its verdict.
//
// Intake is strict, the same checks as saving a preset (model.ts pruefeEingabe: vocabulary, ranges, device) plus two that only a draft needs:
// every knob must belong to a `regler` of the named graph, and the preview service must be able to render it (pruefe). A sound that is already in
// the library (same graph, same values) is not queued again but reported as `doppelt`. Nothing here plays.
//
// A draft of a plugin effect (geraet "eq", "komp" or "saett") names no graph; its values are the parameters of the plugin (numbers, choices,
// switches), and its id is "entwurf:<device>/<slug>". Effect graph drafts are graph drafts like any other.
//
// Surge drafts (D30, geraet "surge") name a patch instead: `datei` (a .fxp file) or `patch` (a name of the Surge library). The patch is levelled
// INTO its state before it is stored (surge_render.ts), so the bench plays exactly what "behalten" keeps; a patch already in the library or
// among the drafts at any level is `doppelt`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { reglerVonGraph } from '../graphs.ts';
import { surgePatchDatei } from '../areas/proj/surge_patches.ts';
import { PresetFehler, pruefeEingabe, pruefeName, slugVon, type Eintrag, type Preset } from './model.ts';
import { PresetSpeicher } from './store.ts';
import { klangHash } from './hoerbank_urteile.ts';
import { EFFEKT_GERAETE, PresetVorhoerFehler } from './prelisten.ts';
import { LOOPS_DATEI, surgePhrase, surgeRenderer, SURGE_SPITZE_DBFS, SURGE_ZIEL_LUFS, type SurgeRenderer } from './surge_render.ts';
import { istSurgeFxp, klangOhnePegel, SURGE_GERAET, ZUSTAND_MAX } from './surge_state.ts';
import type { LoopsDatei } from './prelisten_source.ts';

export const ENTWURF_MAX = 24;   // drafts accepted in one call: a sound round, not a flood
export interface EntwurfEingabe { name?: unknown; graph?: unknown; werte?: unknown; beschreibung?: unknown; tags?: unknown; notiz?: unknown; stifte?: unknown; modulation?: unknown; geraet?: unknown; datei?: unknown; patch?: unknown }
export interface EntwurfAufnahme {
  angelegt: { id: string; name: string; volume?: number; lufs?: number | null; spitze_db?: number }[];
  doppelt: { name: string; id: string }[];   // id of the library preset that already sounds like it
  abgelehnt: { name: string; grund: string; text: string }[];
}
export interface EntwurfOptionen {
  speicher: PresetSpeicher; graphenOrdner?: string;
  pruefe?: (id: string) => void;   // the preview service's refusal before a render (BankRenderer.pruefe)
  surge?: SurgeRenderer;           // levels a Surge patch (tests replace it)
  loopsDatei?: string;             // starter loops, the phrase of a Surge drum, percussion or fx draft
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

  private liesEingaben(eingaben: unknown): { e: EntwurfEingabe; name: string }[] {
    if (!Array.isArray(eingaben) || eingaben.length === 0 || eingaben.length > ENTWURF_MAX) {
      throw new PresetFehler(400, 'entwuerfe_ungueltig', `entwuerfe must be a list of 1 to ${ENTWURF_MAX} drafts`);
    }
    return eingaben.map((roh) => {
      const e = (roh !== null && typeof roh === 'object' && !Array.isArray(roh) ? roh : {}) as EntwurfEingabe;
      return { e, name: typeof e.name === 'string' ? e.name : '?' };
    });
  }
  private abgelehnt(aus: EntwurfAufnahme, name: string, x: unknown): void {
    if (x instanceof PresetFehler) aus.abgelehnt.push({ name, grund: x.fehler, text: x.text });
    else if (x instanceof PresetVorhoerFehler) aus.abgelehnt.push({ name, grund: x.grund, text: x.text });
    else throw x;
  }

  /** Validates every draft and stores the good ones; a bad one never stops the others. Graph drafts only: a Surge draft takes `nimm`. */
  nimmAuf(eingaben: unknown): EntwurfAufnahme {
    const liste = this.liesEingaben(eingaben);
    const aus: EntwurfAufnahme = { angelegt: [], doppelt: [], abgelehnt: [] };
    const bekannt = this.bibliothek();
    for (const { e, name } of liste) {
      try { this.eine(e, bekannt, aus); } catch (x) { this.abgelehnt(aus, name, x); }
    }
    return aus;
  }

  /** nimmAuf for every kind of draft: a Surge draft is levelled first (some seconds each). */
  async nimm(eingaben: unknown, o: { levelled?: boolean } = {}): Promise<EntwurfAufnahme> {   // levelled: the states are stored as they are (BREED)
    const liste = this.liesEingaben(eingaben);
    const aus: EntwurfAufnahme = { angelegt: [], doppelt: [], abgelehnt: [] };
    const bekannt = this.bibliothek(), surge = this.surgeBekannt();
    for (const { e, name } of liste) {
      try { if (e.geraet === SURGE_GERAET) await this.eineSurge(e, surge, aus, o.levelled === true); else this.eine(e, bekannt, aus); } catch (x) { this.abgelehnt(aus, name, x); }
    }
    return aus;
  }

  // every Surge sound of the library and the drafts, whatever its level
  private surgeBekannt(): Map<string, string> {
    const m = new Map<string, string>();
    for (const [speicher, vor] of [[this.o.speicher, ''], [this.speicher, 'entwurf']] as const) {
      for (const e of speicher.liste({ geraet: SURGE_GERAET, verworfene: true })) {
        if (e.fehler !== undefined) continue;
        try {
          const k = klangOhnePegel(speicher.zustandVon(e.herkunft, speicher.lies(e.herkunft, e.geraet, e.slug)));
          if (!m.has(k)) m.set(k, `${vor || e.herkunft}:${e.geraet}/${e.slug}`);
        } catch { /* a damaged state has no sound to compare */ }
      }
    }
    return m;
  }

  private quelle(e: EntwurfEingabe): Buffer {
    const datei = typeof e.datei === 'string' && path.isAbsolute(e.datei) && e.datei.endsWith('.fxp') ? e.datei
      : typeof e.patch === 'string' ? surgePatchDatei(e.patch) : null;
    let daten: Buffer;
    try {
      if (!datei || fs.statSync(datei).size > ZUSTAND_MAX) throw new Error('no file');
      daten = fs.readFileSync(datei);
    } catch { throw new PresetFehler(400, 'zustand_fehlt', 'a Surge draft needs datei (an absolute path to a .fxp file) or patch (a name of the Surge library) that exists'); }
    if (!istSurgeFxp(daten)) throw new PresetFehler(400, 'zustand_ungueltig');
    return daten;
  }

  private async eineSurge(e: EntwurfEingabe, bekannt: Map<string, string>, aus: EntwurfAufnahme, levelled: boolean): Promise<void> {
    const daten = this.quelle(e);
    const eingabe = { name: e.name, geraet: SURGE_GERAET, werte: e.werte ?? {}, beschreibung: e.beschreibung, tags: e.tags, notiz: e.notiz };
    // the whole description is checked before the (slow) rendering
    const geprueft = pruefeEingabe({ ...eingabe, zustand: { sha256: '0'.repeat(64) } }, this.speicher.vok) as Preset;
    const dort = bekannt.get(klangOhnePegel(daten));
    if (dort !== undefined) { aus.doppelt.push({ name: geprueft.name, id: dort }); return; }
    const name = this.freierName(SURGE_GERAET, pruefeName(e.name));
    if (levelled) { this.lege({ ...eingabe, name }, daten, klangOhnePegel(daten), bekannt, aus); return; }
    let phrase: ReturnType<typeof surgePhrase>;
    try { phrase = surgePhrase(geprueft, () => JSON.parse(fs.readFileSync(this.o.loopsDatei ?? LOOPS_DATEI, 'utf8')) as LoopsDatei); }
    catch { throw new PresetFehler(409, 'starter_fehlt', 'the starter material for previews is missing'); }
    const arbeit = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-surge-pegel-'));
    try {
      const ein = path.join(arbeit, 'in.fxp'), raus = path.join(arbeit, 'out.fxp');
      fs.writeFileSync(ein, daten);
      const r = await (this.o.surge ?? surgeRenderer)({ cmd: 'level', fxp: ein, out: raus, name, bpm: phrase.phrase.bpm, beats: phrase.phrase.beats, noten: phrase.noten,
        halte: phrase.halte, ziel_lufs: SURGE_ZIEL_LUFS, spitze_dbfs: SURGE_SPITZE_DBFS }, path.join(arbeit, 'home'));
      if (!r.ok) throw new PresetFehler(422, r.grund, r.text);
      this.lege({ ...eingabe, name }, fs.readFileSync(raus), klangOhnePegel(daten), bekannt, aus,
        r.volume !== undefined ? { volume: r.volume, lufs: r.lufs ?? null, spitze_db: r.spitze_db } : {});
    } finally { fs.rmSync(arbeit, { recursive: true, force: true }); }
  }

  // stores a Surge draft with its state; klang names the source sound, so the same patch is not taken twice
  private lege(eingabe: Parameters<PresetSpeicher['speichere']>[0], daten: Buffer, klang: string, bekannt: Map<string, string>, aus: EntwurfAufnahme,
    bericht: { volume?: number; lufs?: number | null; spitze_db?: number } = {}): void {
    const sp = this.speicher.speichere(eingabe, { quelle: 'cypher', daten });
    const id = `entwurf:${SURGE_GERAET}/${sp.slug}`;
    try { this.o.pruefe?.(id); } catch (x) { this.weg(SURGE_GERAET, sp.slug); throw x; }
    bekannt.set(klang, id);
    aus.angelegt.push({ id, name: sp.preset.name, ...bericht });
  }

  // the sound hash of every library preset of the Baukasten and the plugin effects (discarded ones included: a discarded sound is not offered again as new)
  private bibliothek(): Map<string, string> {
    const m = new Map<string, string>();
    for (const e of ['baukasten', ...EFFEKT_GERAETE].flatMap((geraet) => this.o.speicher.liste({ geraet, verworfene: true }))) {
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
    if (e.geraet === 'hall') throw new PresetVorhoerFehler(422, 'vorhoeren_nicht_moeglich', 'Cypher Hall cannot be heard on the bench');
    if (typeof e.geraet === 'string' && EFFEKT_GERAETE.includes(e.geraet)) {
      this.store(e.geraet, { name: e.name, geraet: e.geraet, graph: e.graph, werte: e.werte, beschreibung: e.beschreibung, tags: e.tags, notiz: e.notiz, stifte: e.stifte, modulation: e.modulation }, bekannt, aus);
      return;
    }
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
    this.store('baukasten', { name: e.name, geraet: 'baukasten', graph, werte, beschreibung: e.beschreibung, tags: e.tags, notiz: e.notiz, stifte: e.stifte, modulation: e.modulation }, bekannt, aus);
  }

  // saved first (the store's strict check is the one check of a preset), then judged: the library comparison needs the stored shape
  private store(geraet: string, eingabe: Parameters<PresetSpeicher['speichere']>[0], bekannt: Map<string, string>, aus: EntwurfAufnahme): void {
    const name = this.freierName(geraet, pruefeName(eingabe.name));
    const r = this.speicher.speichere({ ...eingabe, name }, { quelle: 'cypher' });
    const id = `entwurf:${geraet}/${r.slug}`;
    const hash = klangHash(r.preset);
    const dort = bekannt.get(hash);
    if (dort !== undefined) { this.weg(geraet, r.slug); aus.doppelt.push({ name: r.preset.name, id: dort }); return; }
    try { this.o.pruefe?.(id); } catch (x) { this.weg(geraet, r.slug); throw x; }
    bekannt.set(hash, id);   // two equal drafts in one call: the second is a duplicate of the first
    aus.angelegt.push({ id, name: r.preset.name });
  }

  // a name that is taken in the draft store gets " 2", " 3", ... (a new round of the same idea is a new draft, not an overwrite)
  private freierName(geraet: string, name: string): string {
    const frei = (n: string): boolean => { try { this.speicher.lies('nutzer', geraet, slugVon(n)); return false; } catch (x) { return x instanceof PresetFehler && x.code === 404; } };
    if (frei(name)) return name;
    for (let i = 2; i < 100; i++) { const n = `${name} ${i}`; if (frei(n)) return n; }
    return `${name} ${Date.now()}`;
  }
  private weg(geraet: string, slug: string): void { try { fs.rmSync(this.speicher.pfad('nutzer', geraet, slug), { force: true }); } catch { /* best effort: a refused draft leaves no file */ } }

  /** The drafts on disk, newest first. */
  liste(): Eintrag[] {
    return this.speicher.liste({ herkunft: 'nutzer' }).sort((a, b) => ((b.geaendert ?? '') < (a.geaendert ?? '') ? -1 : 1));
  }
}
