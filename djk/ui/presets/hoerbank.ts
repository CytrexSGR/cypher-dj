// Hoerbank: the listening bench. The server owns one queue of presets (set by ids, by a search filter or "unheard only"), plays the current one
// as a looping genre phrase on the chosen output, renders the next ones ahead of time and stores the verdicts (hoerbank_urteile.ts).
// Everything the page does goes through this class, so the page, the HTTP routes and the hand tool see the same state.
// An effect preset plays as one of two sides of its preview (effect_preview.ts): through the effect, or dry; dry() switches the running loop.
//
// Rendering is serialised here (one job at a time, by priority: the current preset, then the following ones, then the previous one) on a
// preview service of its own, so a click in the library never replaces a Hoerbank render and the reverse (the library service keeps only one
// waiting request).
import type { Element } from '../prelisten.ts';
import { VorhoerFehler } from '../prelisten.ts';
import type { Ausgang, AusgangName } from '../hoerbank_output.ts';
import { PresetFehler, type Filter, type Herkunft } from './model.ts';
import type { EntwurfLager } from './hoerbank_entwuerfe.ts';
import type { OutputMemory } from './bench_output.ts';
import type { PresetSpeicher } from './store.ts';
import { PresetVorhoerFehler, type VorhoerErgebnis } from './prelisten.ts';
import { regionOf } from './effect_preview.ts';
import { geraetVon } from './devices.ts';
import { graphTitel } from '../graphs.ts';
import { shortTitle } from '../public/device_names.js';
import { klangHash, istUrteil, type HoerbankUrteile, type Urteil } from './hoerbank_urteile.ts';

export class HoerbankFehler extends Error {
  readonly code: number; readonly grund: string; readonly text: string;
  constructor(code: number, grund: string, text: string) { super(grund); this.code = code; this.grund = grund; this.text = text; }
}
export const HOERBANK_TEXTE: Readonly<Record<string, string>> = {
  master_belegt: 'the studio master is carrying a live set: switch to headphones or stop the set first',
  kein_ausgang: 'no output is available: for headphones choose them under SETTINGS, Audio, Headphones, then restart the studio; the speakers need a studio started through djk-start',
  kein_kopfhoerer: 'no headphones are connected; choose them under SETTINGS, Audio, Headphones, then restart the studio',
  kein_lautsprecher: 'this studio has no master output known to the listening bench (it was not started by djk-start)',
  ausgang_unbekannt: 'output must be kopfhoerer or lautsprecher',
  keine_sitzung: 'the listening bench is not running: start it first',
  leere_liste: 'no preset matches: nothing to listen to',
  ids_ungueltig: 'ids must be a list of preset ids <werk|nutzer|entwurf>:<device>/<slug>',
  urteil_ungueltig: 'urteil must be behalten, ueberarbeiten or verwerfen',
  preset_gewechselt: 'the bench moved to another preset meanwhile: the verdict was not stored, rate the one that is showing now',
  preset_geaendert: 'this preset changed since you heard it: the verdict was not stored, listen to the new sound and rate that',
  index_ungueltig: 'index is outside the queue',
  no_effect: 'this preset has no dry side: dry and wet exist for effects only',
};

export interface BankRenderer {
  vorhoer(id: string, opt: { bank: boolean }): Promise<VorhoerErgebnis>;
  pruefe(id: string): void;
  audible?(device: string): boolean;     // false: no preset of this device can be heard on its own, so a queue leaves them out
}
export interface HoerbankOptionen {
  speicher: PresetSpeicher; urteile: HoerbankUrteile; renderer: BankRenderer;
  entwuerfe?: EntwurfLager;              // drafts that can be queued before they are kept (hoerbank_entwuerfe.ts); absent = the bench knows only the library
  kopfhoerer: Ausgang; lautsprecher: Ausgang | null;
  klingt: () => boolean;                 // the master carries a live set (musikKlingt of the wirt)
  voraus?: number;                       // previews rendered ahead of the current one (default 3)
  wache_ms?: number;                     // how often a running speaker preview checks for a live set (default 500)
  memory?: OutputMemory;                 // the output chosen last (bench_output.ts); absent = every session starts automatic
  log?: (z: Record<string, unknown>) => void;
}
export interface StartAuftrag { ids?: string[]; filter?: Filter; nur_ungehoert?: boolean; ausgang?: string }

interface Posten { id: string; herkunft: Herkunft | 'entwurf'; geraet: string; slug: string }
type Fertig = ({ ok: VorhoerErgebnis } | { fehler: string }) & { klang: string | null };   // klang: the sound this render was made of
const WARTESCHLANGE_VOR = 3, WARTESCHLANGE_FENSTER = 15;   // places listed before the current one, and in all
const ID = /^(werk|nutzer|entwurf):([a-z0-9-]+)\/(.+)$/;
const postenVon = (id: string): Posten | null => { const m = ID.exec(id); return m ? { id, herkunft: m[1] as Posten['herkunft'], geraet: m[2], slug: m[3] } : null; };

export class Hoerbank {
  private readonly o: HoerbankOptionen;
  private liste: Posten[] = [];
  private index = 0;
  private aktiv = false;
  private wunsch = false;                         // the listener wants sound (start, play); stop sets it false
  private spielt = false;
  private gewaehlt: AusgangName | null = null;   // chosen in this session; null: automatic (see automatic())
  private auf: AusgangName | null = null;         // the output that carries the current preview
  private grund: string | null = null;            // why nothing plays although it is wanted (master_belegt, kein_ausgang, ...)
  private uebersprungen: { id: string; grund: string }[] = [];
  private fertigeListe = false;
  private nr = 0;                                 // newest play request; an older one that returns late does nothing
  private fertig = new Map<string, Fertig>();
  private warten = new Map<string, ((f: Fertig | null) => void)[]>();   // null: a newer request took over
  private rendert: string | null = null;
  private wache: NodeJS.Timeout | null = null;
  private dryId: string | null = null;            // the effect preset the listener hears dry; any other preset starts through its effect
  private playingId: string | null = null;        // the preset whose preview the output carries (the old one keeps looping while the next renders)
  private gehoert = new Map<string, string | null>();   // preset id -> the sound it was last heard with: a verdict counts only for that one

  constructor(o: HoerbankOptionen) { this.o = o; }

  private log(z: Record<string, unknown>): void { try { this.o.log?.({ typ: 'hoerbank', ...z }); } catch { /* a logger never breaks the bench */ } }

  // ---- queue ---------------------------------------------------------------------------------------------------------------------

  // a draft is read from the draft store, everything else from the library
  private lies(p: Posten): ReturnType<PresetSpeicher['lies']> {
    if (p.herkunft !== 'entwurf') return this.o.speicher.lies(p.herkunft, p.geraet, p.slug);
    if (!this.o.entwuerfe) throw new PresetFehler(404, 'unbekannt');
    return this.o.entwuerfe.speicher.lies('nutzer', p.geraet, p.slug);
  }
  private klang(p: Posten): string | null {
    try { return klangHash(this.lies(p)); } catch { return null; }
  }

  /** What a person reads of a place: the preset's name and its device (the graph's title for a graph preset), not the slug and the device id. */
  private names(p: Posten): { name: string; titel: string; graph?: string } {
    const device = geraetVon(p.geraet)?.titel ?? p.geraet;
    try {
      const g = this.lies(p);
      return { name: g.name, titel: shortTitle(g.graph ? graphTitel(g.graph) : device), ...(g.graph ? { graph: g.graph } : {}) };
    } catch { return { name: p.slug, titel: shortTitle(device) }; }
  }

  /** The ids a start would queue, in list order. Unknown ids are returned apart, never silently dropped. */
  private auswahl(a: StartAuftrag): { postenListe: Posten[]; unbekannt: string[]; rated: number; silent: number } {
    let ids: string[];
    if (a.ids !== undefined) {
      if (!Array.isArray(a.ids) || a.ids.some((x) => typeof x !== 'string' || postenVon(x) === null)) throw new HoerbankFehler(400, 'ids_ungueltig', HOERBANK_TEXTE.ids_ungueltig);
      ids = [...new Set(a.ids)];
    } else {
      // the filter lists only what is not discarded: a discarded preset is heard again only when asked for by id (or via verworfene)
      ids = this.o.speicher.liste(a.filter ?? {}).filter((e) => e.fehler === undefined).map((e) => `${e.herkunft}:${e.geraet}/${e.slug}`);
    }
    const postenListe: Posten[] = [], unbekannt: string[] = [];
    let rated = 0, silent = 0;
    for (const id of ids) {
      const p = postenVon(id) as Posten;
      const k = this.klang(p);
      if (k === null) { unbekannt.push(id); continue; }
      if (a.nur_ungehoert === true && this.o.urteile.aktuell(id, k) !== null) { rated++; continue; }
      if (this.o.renderer.audible?.(p.geraet) === false) { silent++; continue; }
      postenListe.push(p);
    }
    return { postenListe, unbekannt, rated, silent };
  }

  async start(a: StartAuftrag): Promise<Record<string, unknown>> {
    const ziel = this.waehleAusgangsname(a.ausgang);   // validates the name and the guard before anything changes
    const { postenListe, unbekannt, rated, silent } = this.auswahl(a);
    if (postenListe.length === 0) {
      const why = [rated ? 'nothing new to hear: every sound of this list has your verdict' : '', silent ? `${silent} of this list cannot be heard on their own (Cypher Hall)` : ''].filter(Boolean).join('; ');
      throw new HoerbankFehler(404, 'leere_liste', why || HOERBANK_TEXTE.leere_liste);
    }
    await this.stoppeAusgaenge();
    this.ueberhole();
    this.liste = postenListe; this.index = 0; this.aktiv = true; this.fertigeListe = false;
    this.uebersprungen = unbekannt.map((id) => ({ id, grund: 'preset_unbekannt' }));
    this.fertig.clear(); this.gehoert.clear(); this.grund = null; this.dryId = null;
    this.gewaehlt = ziel.explizit ? ziel.name : null;
    this.wunsch = true;
    this.log({ aktion: 'start', anzahl: postenListe.length, ausgang: this.gewaehlt ?? 'auto' });
    this.pumpe();
    await this.spieleAktuell();
    return this.stand();
  }

  private waehleAusgangsname(name: string | undefined): { name: AusgangName | null; explizit: boolean } {
    if (name === undefined || name === 'auto') return { name: null, explizit: false };
    if (name !== 'kopfhoerer' && name !== 'lautsprecher') throw new HoerbankFehler(400, 'ausgang_unbekannt', HOERBANK_TEXTE.ausgang_unbekannt);
    if (name === 'lautsprecher' && this.o.lautsprecher === null) throw new HoerbankFehler(409, 'kein_lautsprecher', HOERBANK_TEXTE.kein_lautsprecher);
    return { name, explizit: true };
  }

  // ---- outputs -------------------------------------------------------------------------------------------------------------------

  private ausgang(n: AusgangName): Ausgang { return (n === 'kopfhoerer' ? this.o.kopfhoerer : this.o.lautsprecher) as Ausgang; }
  private async kopfhoererDa(): Promise<boolean> { try { return (await this.o.kopfhoerer.stand()).kopfhoerer; } catch { return false; } }

  /** The output a preview goes to now: the chosen one, else the automatic one. */
  private async ermittle(): Promise<AusgangName | null> { return this.gewaehlt ?? this.automatic(await this.kopfhoererDa()); }

  /** Without a choice in this session: the speakers when they were chosen last (unless a live set runs through them and headphones are there), else
   *  headphones when connected, else speakers. "Connected" only means that the interface has a cue pair, not that somebody wears headphones. */
  private automatic(headphones: boolean): AusgangName | null {
    const speakers = this.o.lautsprecher !== null;
    if (speakers && this.o.memory?.read() === 'lautsprecher' && !(headphones && this.o.klingt())) return 'lautsprecher';
    return headphones ? 'kopfhoerer' : speakers ? 'lautsprecher' : null;
  }

  private async stoppeAusgaenge(): Promise<void> {
    this.spielt = false; this.auf = null; this.stopWache();
    try { this.o.kopfhoerer.stoppe(); } catch { /* not started */ }
    try { this.o.lautsprecher?.stoppe(); } catch { /* not started */ }
  }

  private startWache(): void {
    if (this.wache) return;
    this.wache = setInterval(() => { void this.pruefeMaster(); }, this.o.wache_ms ?? 500);
    this.wache.unref?.();
  }
  private stopWache(): void { if (this.wache) { clearInterval(this.wache); this.wache = null; } }

  /** Speakers never carry a preview while a live set runs through the master: it stops at once and says why. */
  private async pruefeMaster(): Promise<void> {
    if (this.auf !== 'lautsprecher' || !this.spielt) return;
    if (!this.o.klingt()) return;
    this.ueberhole();
    this.grund = 'master_belegt'; this.wunsch = false;
    await this.stoppeAusgaenge();
    this.log({ aktion: 'stopp', grund: 'master_belegt' });
  }

  // ---- rendering -----------------------------------------------------------------------------------------------------------------

  // the render of a preset, unless its sound changed since (overwritten while the bench is open)
  private gerendert(p: Posten, klang: string | null = this.klang(p)): Fertig | undefined {
    const f = this.fertig.get(p.id);
    return f !== undefined && f.klang === klang ? f : undefined;
  }

  // Every new request (and a stop or end) takes over: whoever still waits for a render is answered now. The page holds no more than a few open
  // requests, so none may stay unanswered.
  private ueberhole(): number {
    for (const liste of this.warten.values()) for (const w of liste) w(null);
    this.warten.clear();
    return ++this.nr;
  }

  // what to render next: the current preset, the following ones, then the previous one; skips what is done or already refused
  private naechsterRender(): Posten | null {
    if (!this.aktiv) return null;
    const voraus = this.o.voraus ?? 3;
    const kandidaten: number[] = [];
    for (let k = 0; k <= voraus; k++) kandidaten.push(this.index + k);
    kandidaten.push(this.index - 1);
    for (const i of kandidaten) {
      const p = this.liste[i];
      if (p && !this.gerendert(p)) return p;
    }
    return null;
  }

  private pumpe(): void {
    if (this.rendert !== null) return;
    const p = this.naechsterRender();
    if (p === null) return;
    const id = p.id, klang = this.klang(p);
    this.rendert = id;
    const erledigt = (r: { ok: VorhoerErgebnis } | { fehler: string }): void => {
      const f: Fertig = { ...r, klang };
      this.rendert = null;
      if (this.klang(p) === klang) {   // overwritten while it rendered: those waiting get the render that follows, never the old sound
        this.fertig.set(id, f);
        for (const w of this.warten.get(id) ?? []) w(f);
        this.warten.delete(id);
      }
      this.pumpe();
    };
    try { this.o.renderer.pruefe(id); } catch (e) { return erledigt({ fehler: e instanceof PresetVorhoerFehler ? e.grund : 'preset_unlesbar' }); }
    this.o.renderer.vorhoer(id, { bank: true }).then((r) => erledigt({ ok: r }), (e) => {
      const grund = e instanceof PresetVorhoerFehler ? e.grund : e instanceof PresetFehler ? e.fehler : 'render_fehlgeschlagen';
      this.log({ aktion: 'render_fehler', id, grund });
      erledigt({ fehler: grund });
    });
  }

  private bereit(p: Posten): Promise<Fertig | null> {
    const f = this.gerendert(p);
    if (f) return Promise.resolve(f);
    return new Promise((ok) => { const w = this.warten.get(p.id) ?? []; w.push(ok); this.warten.set(p.id, w); this.pumpe(); });
  }

  // ---- playing -------------------------------------------------------------------------------------------------------------------

  private aktuellPosten(): Posten | null { return this.aktiv ? (this.liste[this.index] ?? null) : null; }

  /** Plays the current preset (skipping those that cannot be rendered). Never throws for a refusal of the output: the reason goes into the state. */
  private async spieleAktuell(): Promise<void> {
    const nr = this.ueberhole();
    this.pumpe();
    if (!this.wunsch) { await this.stoppeAusgaenge(); return; }
    for (;;) {
      const p = this.aktuellPosten();
      if (p && p.id !== this.dryId) this.dryId = null;
      if (!p) { await this.stoppeAusgaenge(); return; }
      const ziel = await this.ermittle();
      if (nr !== this.nr) return;
      if (ziel === null) { this.grund = 'kein_ausgang'; this.wunsch = false; await this.stoppeAusgaenge(); return; }
      if (ziel === 'lautsprecher' && this.o.klingt()) { this.grund = 'master_belegt'; this.wunsch = false; await this.stoppeAusgaenge(); this.log({ aktion: 'verweigert', grund: 'master_belegt' }); return; }
      const aus = this.ausgang(ziel);
      const klick = aus.neuerKlick();
      const f = await this.bereit(p);
      if (f === null || nr !== this.nr) return;
      if ('fehler' in f) {
        this.uebersprungen.push({ id: p.id, grund: f.fehler });
        if (this.index >= this.liste.length - 1) { this.index = this.liste.length; this.fertigeListe = true; this.aktiv = true; await this.stoppeAusgaenge(); return; }
        this.index++; this.pumpe();
        continue;
      }
      // the other output falls silent first: one preview at a time
      const andere: AusgangName = ziel === 'kopfhoerer' ? 'lautsprecher' : 'kopfhoerer';
      try { this.o.lautsprecher && this.ausgang(andere).stoppe(); } catch { /* not started */ }
      const fx = f.ok.effect, dry = this.dryId === p.id;
      const e: Element = { pfad: f.ok.datei, typ: 'loop', sha: f.ok.schluessel, bpm: f.ok.bpm ?? null, ...(fx ? { section: regionOf(fx, dry) } : {}) };
      try {
        await aus.spiele(e, klick);
        this.gehoert.set(p.id, f.klang);
        if (nr !== this.nr) return;
        this.auf = ziel; this.spielt = true; this.grund = null; this.playingId = p.id;
        if (fx && dry !== (this.dryId === p.id)) aus.switchSection(regionOf(fx, this.dryId === p.id));   // the side was switched while this one loaded
        if (ziel === 'lautsprecher') this.startWache(); else this.stopWache();
      } catch (x) {
        if (x instanceof VorhoerFehler && x.fehler === 'ueberholt') return;
        const g = x instanceof VorhoerFehler ? x.fehler : 'wiedergabe_fehlgeschlagen';
        if (nr !== this.nr) return;
        this.grund = g; this.wunsch = false; this.spielt = false; this.auf = null;
        this.log({ aktion: 'wiedergabe_fehler', grund: g });
      }
      return;
    }
  }

  async spiele(): Promise<Record<string, unknown>> {
    this.verlangeSitzung();
    if (this.fertigeListe) throw new HoerbankFehler(409, 'leere_liste', 'the end of the queue is reached: start again or go back');
    this.wunsch = true; this.grund = null;
    await this.spieleAktuell();
    return this.stand();
  }
  async stopp(): Promise<Record<string, unknown>> {
    this.verlangeSitzung();
    this.ueberhole(); this.wunsch = false;
    await this.stoppeAusgaenge();
    return this.stand();
  }
  /** Space: play when silent, stop when playing. */
  async umschalten(): Promise<Record<string, unknown>> { return this.spielt ? this.stopp() : this.spiele(); }

  /** Effects only: hear the current preset dry or through the effect (no argument: the other side). A running loop switches in place, at the same
   *  spot and level; while the preview is still rendering nothing happens. */
  async dry(dry?: boolean): Promise<Record<string, unknown>> {
    this.verlangeSitzung();
    const p = this.aktuellPosten();
    if (!p) throw new HoerbankFehler(409, 'leere_liste', 'there is no current preset: the end of the queue is reached');
    const f = this.gerendert(p);
    if (!f) return this.stand();
    const fx = 'ok' in f ? f.ok.effect : undefined;
    if (!fx) throw new HoerbankFehler(409, 'no_effect', HOERBANK_TEXTE.no_effect);
    const next = dry ?? this.dryId !== p.id;
    this.dryId = next ? p.id : null;
    if (this.spielt && this.auf && this.playingId === p.id) this.ausgang(this.auf).switchSection(regionOf(fx, next));
    return this.stand();
  }

  async gehe(index: number, spielen?: boolean): Promise<Record<string, unknown>> {
    this.verlangeSitzung();
    if (!Number.isInteger(index) || index < 0 || index >= this.liste.length) throw new HoerbankFehler(400, 'index_ungueltig', HOERBANK_TEXTE.index_ungueltig);
    this.index = index; this.fertigeListe = false;
    if (spielen !== undefined) this.wunsch = spielen;
    if (this.wunsch) this.grund = null;
    await this.spieleAktuell();
    return this.stand();
  }
  async weiter(): Promise<Record<string, unknown>> {
    this.verlangeSitzung();
    if (this.index >= this.liste.length - 1) { this.ueberhole(); this.index = this.liste.length; this.fertigeListe = true; await this.stoppeAusgaenge(); return this.stand(); }
    return this.gehe(this.index + 1);
  }
  async zurueck(): Promise<Record<string, unknown>> {
    this.verlangeSitzung();
    return this.gehe(this.fertigeListe ? this.liste.length - 1 : Math.max(0, this.index - 1));
  }

  async ausgangWechseln(name: string): Promise<Record<string, unknown>> {
    this.verlangeSitzung();
    const z = this.waehleAusgangsname(name);
    this.gewaehlt = z.explizit ? z.name : null;
    try { this.o.memory?.write(this.gewaehlt); } catch (e) { this.log({ aktion: 'output_not_remembered', grund: (e as Error).message }); }
    this.grund = null;
    this.wunsch = true;   // choosing an output is a wish to hear the preview there
    await this.stoppeAusgaenge();
    await this.spieleAktuell();
    return this.stand();
  }

  /** A verdict for the current preset; the next one starts at once. notiz may be empty. */
  async urteil(urteil: string, notiz = '', id?: string): Promise<Record<string, unknown>> {
    this.verlangeSitzung();
    if (!istUrteil(urteil)) throw new HoerbankFehler(400, 'urteil_ungueltig', HOERBANK_TEXTE.urteil_ungueltig);
    const p = this.aktuellPosten();
    if (!p) throw new HoerbankFehler(409, 'leere_liste', 'there is no current preset: the end of the queue is reached');
    if (id !== undefined && id !== p.id) throw new HoerbankFehler(409, 'preset_gewechselt', HOERBANK_TEXTE.preset_gewechselt);   // the page rated a card that is already one key behind
    const k = this.klang(p);
    if (k === null) throw new HoerbankFehler(404, 'preset_unbekannt', 'the preset is gone');
    const gehoert = this.gehoert.get(p.id);
    if (gehoert !== undefined && gehoert !== k) {   // overwritten since it was heard: play the new sound instead of rating it unheard
      this.wunsch = true; this.grund = null;
      await this.spieleAktuell();
      throw new HoerbankFehler(409, 'preset_geaendert', HOERBANK_TEXTE.preset_geaendert);
    }
    this.o.urteile.setze(p.id, k, urteil as Urteil, notiz);
    this.log({ aktion: 'urteil', id: p.id, urteil, notiz: notiz !== '' });
    this.wunsch = true; this.grund = null;
    const befoerdert = p.herkunft === 'entwurf' && urteil === 'behalten' ? this.befoerdere(p, k, notiz) : null;
    const stand = await this.weiterNachUrteil();
    return befoerdert ? { ...stand, befoerdert } : stand;
  }

  /** A kept draft becomes a user preset (autor cypher, a taken name gets " 2", " 3", ...): its verdict moves to the new id, the draft goes to the
   *  draft store's trash, and the place in the queue now names the library preset. Ratings of other drafts and the render cache are untouched
   *  (the cache key follows the sound, so the kept preset plays from the same render). */
  private befoerdere(p: Posten, klang: string, notiz: string): { von: string; nach: string } | null {
    const lager = this.o.entwuerfe;
    if (!lager) return null;
    const g = lager.speicher.lies('nutzer', p.geraet, p.slug);
    const eingabe = { geraet: g.geraet, graph: g.graph, werte: g.werte, stifte: g.stifte, modulation: g.modulation, zustand: g.zustand, beschreibung: g.beschreibung, tags: g.tags, notiz: g.notiz };
    const daten = g.zustand ? lager.speicher.zustandVon('nutzer', g) : undefined;   // D30: the state that was heard moves with the preset
    let r: ReturnType<PresetSpeicher['speichere']> | null = null;
    for (let i = 1; r === null; i++) {
      try { r = this.o.speicher.speichere({ ...eingabe, name: i === 1 ? g.name : `${g.name} ${i}` }, { quelle: 'cypher', daten }); }
      catch (e) { if (!(e instanceof PresetFehler) || e.fehler !== 'name_vergeben' || i >= 50) throw e; }
    }
    const nach = `nutzer:${p.geraet}/${r.slug}`;
    this.o.urteile.setze(nach, klang, 'behalten', notiz);
    // moved by the listener's own verdict, so the author mark of the file does not matter; a draft that stayed would be offered again
    try { lager.speicher.loesche(p.geraet, p.slug); } catch (e) { this.log({ aktion: 'draft_not_removed', id: p.id, grund: (e as Error).message }); }
    this.o.urteile.loesche(p.id);
    const f = this.fertig.get(p.id);
    if (f) { this.fertig.set(nach, f); this.fertig.delete(p.id); }
    this.gehoert.set(nach, klang); this.gehoert.delete(p.id);
    const i = this.liste.findIndex((x) => x.id === p.id);
    if (i >= 0) this.liste[i] = { id: nach, herkunft: 'nutzer', geraet: p.geraet, slug: r.slug };
    this.log({ aktion: 'befoerdert', von: p.id, nach });
    return { von: p.id, nach };
  }

  /** Puts drafts (ids "entwurf:<device>/<slug>") at the end of the queue. A bench that is not running starts with them; a running one keeps its
   *  place and keeps playing, and a bench that had reached the end of its queue moves on to the first new place. Ids already queued are not added twice. */
  async entwurfEinreihen(ids: string[], ausgang?: string): Promise<Record<string, unknown>> {
    if (!this.o.entwuerfe) throw new HoerbankFehler(404, 'keine_entwuerfe', 'this bench holds no drafts');
    if (!Array.isArray(ids) || ids.length === 0 || ids.some((x) => typeof x !== 'string' || !x.startsWith('entwurf:') || postenVon(x) === null)) {
      throw new HoerbankFehler(400, 'ids_ungueltig', 'ids must be a list of draft ids entwurf:<device>/<slug>');
    }
    if (!this.aktiv) return this.start({ ids, ...(ausgang !== undefined ? { ausgang } : {}) });
    const da = new Set(this.liste.map((x) => x.id));
    const neu: Posten[] = [];
    for (const id of new Set(ids)) {
      const x = postenVon(id) as Posten;
      if (da.has(id)) continue;
      if (this.klang(x) === null) { this.uebersprungen.push({ id, grund: 'preset_unbekannt' }); continue; }
      neu.push(x);
    }
    if (neu.length === 0) return this.stand();
    const amEnde = this.fertigeListe;
    this.liste.push(...neu);
    if (amEnde) { this.index = this.liste.length - neu.length; this.fertigeListe = false; }
    this.log({ aktion: 'entwurf_eingereiht', anzahl: neu.length });
    if (amEnde) { this.wunsch = true; this.grund = null; await this.spieleAktuell(); } else this.pumpe();
    return this.stand();
  }
  private async weiterNachUrteil(): Promise<Record<string, unknown>> {
    if (this.index >= this.liste.length - 1) { this.ueberhole(); this.index = this.liste.length; this.fertigeListe = true; await this.stoppeAusgaenge(); return this.stand(); }
    this.index++; this.fertigeListe = false;
    await this.spieleAktuell();
    return this.stand();
  }

  /** Updates only the note of the current preset's existing verdict (a note typed after the key). */
  async notiz(notiz: string): Promise<Record<string, unknown>> {
    this.verlangeSitzung();
    const p = this.aktuellPosten();
    if (!p) throw new HoerbankFehler(409, 'leere_liste', 'there is no current preset');
    const k = this.klang(p);
    const alt = k === null ? null : this.o.urteile.aktuell(p.id, k);
    if (k === null || alt === null) throw new HoerbankFehler(409, 'kein_urteil', 'this preset has no verdict yet: rate it with a note instead');
    this.o.urteile.setze(p.id, k, alt.urteil, notiz);
    return this.stand();
  }

  async ende(): Promise<Record<string, unknown>> {
    this.ueberhole(); this.aktiv = false; this.wunsch = false; this.liste = []; this.index = 0; this.fertig.clear(); this.gehoert.clear(); this.fertigeListe = false;
    await this.stoppeAusgaenge();
    try { await this.o.kopfhoerer.ende(); } catch { /* not started */ }
    return this.stand();
  }

  private verlangeSitzung(): void { if (!this.aktiv) throw new HoerbankFehler(409, 'keine_sitzung', HOERBANK_TEXTE.keine_sitzung); }

  // ---- state ---------------------------------------------------------------------------------------------------------------------

  async stand(): Promise<Record<string, unknown>> {
    await this.pruefeMaster();
    const kopfhoerer = await this.kopfhoererDa();
    if (this.auf === 'kopfhoerer' && this.spielt && !kopfhoerer) { this.spielt = false; this.auf = null; this.wunsch = false; this.grund = 'kein_kopfhoerer'; }   // the previewer stopped itself when the headphones went
    const lautsprecher = this.o.lautsprecher !== null;
    const basis = { aktiv: this.aktiv, spielt: this.spielt, ausgang: this.auf ?? this.gewaehlt ?? this.automatic(kopfhoerer), ausgang_gewaehlt: this.gewaehlt, kopfhoerer_da: kopfhoerer, lautsprecher_da: lautsprecher,
      master_belegt: lautsprecher ? this.o.klingt() : false, grund: this.grund };
    if (!this.aktiv) return basis;
    const p = this.aktuellPosten();
    let bewertet = 0;
    const zaehl: Record<string, number> = { behalten: 0, ueberarbeiten: 0, verwerfen: 0 };
    const urteilVon: (string | null)[] = [];   // the verdict of each place (null: none or an old one), in queue order
    let vorrat = 0;   // rendered previews ahead of the current place
    for (const [i, x] of this.liste.entries()) {
      const k = this.klang(x), u = k === null ? null : this.o.urteile.aktuell(x.id, k);
      urteilVon.push(u ? u.urteil : null); if (u) { bewertet++; zaehl[u.urteil]++; }
      const f = i > this.index ? this.gerendert(x, k) : undefined;
      if (f && 'ok' in f) vorrat++;
    }
    let aktuell: Record<string, unknown> | null = null;
    if (p) {
      try {
        const g = this.lies(p);
        const b = g.beschreibung, k = klangHash(g);
        const u = this.o.urteile.roh(p.id);
        const f = this.gerendert(p, k);
        aktuell = { id: p.id, ...this.names(p), geraet: p.geraet, herkunft: p.herkunft, art: b.art, unterart: b.unterart, genre: [...b.genre], charakter: [...b.charakter], text: b.text,
          urteil: u === null ? null : { urteil: u.urteil, notiz: u.notiz, wann: u.wann, aktuell: u.klang_hash === k },
          bereit: f !== undefined && 'ok' in f, ...(f && 'ok' in f ? { bpm: f.ok.bpm ?? null, takte: f.ok.takte ?? null, phrase_genre: f.ok.genre ?? null, lufs_i: f.ok.lufs_i ?? null, true_peak_dbtp: f.ok.true_peak_dbtp ?? null } : {}),
          ...(f && 'ok' in f && f.ok.effect ? { effect: { dry: this.dryId === p.id, material: f.ok.effect.title, vs_dry_lu: f.ok.effect.vs_dry_lu, vs_dry_peak_db: f.ok.effect.vs_dry_peak_db } } : {}) };
      } catch { aktuell = { id: p.id, name: p.slug, fehler: 'preset_unlesbar' }; }
    }
    // a window of the queue around the current place for the page's jump list (a click sends `gehe`): a few places before, the rest ahead
    const von = Math.max(0, Math.min(this.index, this.liste.length - 1) - WARTESCHLANGE_VOR), bis = Math.min(this.liste.length, von + WARTESCHLANGE_FENSTER);
    const warteschlange = this.liste.slice(von, bis).map((x, i) => ({ index: von + i, id: x.id, ...this.names(x), urteil: urteilVon[von + i] }));
    const uebersprungen = this.uebersprungen.slice(-20).map((u) => { const x = postenVon(u.id); return x && u.grund !== 'preset_unbekannt' ? { ...u, name: this.names(x).name } : u; });
    return { ...basis, index: Math.min(this.index, this.liste.length), anzahl: this.liste.length, fertig: this.fertigeListe, bewertet, zaehlung: zaehl, aktuell,
      vorrat, rendert: this.rendert, uebersprungen, warteschlange };
  }

  /** The ids of the queue (for the page's list view and for tests). */
  warteschlange(): string[] { return this.liste.map((p) => p.id); }
}
