// Hoerbank: the listening bench. The server owns one queue of presets (set by ids, by a search filter or "unheard only"), plays the current one
// as a looping genre phrase on the chosen output, renders the next ones ahead of time and stores the verdicts (hoerbank_urteile.ts).
// Everything the page does goes through this class, so the page, the HTTP routes and the hand tool see the same state.
//
// Rendering is serialised here (one job at a time, by priority: the current preset, then the following ones, then the previous one) on a
// preview service of its own, so a click in the library never replaces a Hoerbank render and the reverse (the library service keeps only one
// waiting request).
import type { Element } from '../prelisten.ts';
import { VorhoerFehler } from '../prelisten.ts';
import type { Ausgang, AusgangName } from '../hoerbank_output.ts';
import { PresetFehler, type Filter, type Herkunft } from './model.ts';
import type { PresetSpeicher } from './store.ts';
import { PresetVorhoerFehler, type VorhoerErgebnis } from './prelisten.ts';
import { klangHash, istUrteil, type HoerbankUrteile, type Urteil, type UrteilEintrag } from './hoerbank_urteile.ts';

export class HoerbankFehler extends Error {
  readonly code: number; readonly grund: string; readonly text: string;
  constructor(code: number, grund: string, text: string) { super(grund); this.code = code; this.grund = grund; this.text = text; }
}
export const HOERBANK_TEXTE: Readonly<Record<string, string>> = {
  master_belegt: 'the studio master is carrying a live set: switch to headphones or stop the set first',
  kein_ausgang: 'no output is available: connect headphones, or start the studio through djk-start for the speakers',
  kein_kopfhoerer: 'no headphones are connected to the preview output; connect them and try again',
  kein_lautsprecher: 'this studio has no master output known to the listening bench (it was not started by djk-start)',
  ausgang_unbekannt: 'output must be kopfhoerer or lautsprecher',
  keine_sitzung: 'the listening bench is not running: start it first',
  leere_liste: 'no preset matches: nothing to listen to',
  ids_ungueltig: 'ids must be a list of preset ids <werk|nutzer>:<device>/<slug>',
  urteil_ungueltig: 'urteil must be behalten, ueberarbeiten or verwerfen',
  preset_gewechselt: 'the bench moved to another preset meanwhile: the verdict was not stored, rate the one that is showing now',
  index_ungueltig: 'index is outside the queue',
};

export interface BankRenderer {
  vorhoer(id: string, opt: { bank: boolean }): Promise<VorhoerErgebnis>;
  pruefe(id: string): void;
}
export interface HoerbankOptionen {
  speicher: PresetSpeicher; urteile: HoerbankUrteile; renderer: BankRenderer;
  kopfhoerer: Ausgang; lautsprecher: Ausgang | null;
  klingt: () => boolean;                 // the master carries a live set (musikKlingt of the wirt)
  voraus?: number;                       // previews rendered ahead of the current one (default 3)
  wache_ms?: number;                     // how often a running speaker preview checks for a live set (default 500)
  log?: (z: Record<string, unknown>) => void;
}
export interface StartAuftrag { ids?: string[]; filter?: Filter; nur_ungehoert?: boolean; ausgang?: string }

interface Posten { id: string; herkunft: Herkunft; geraet: string; slug: string }
type Fertig = { ok: VorhoerErgebnis } | { fehler: string };
const WARTESCHLANGE_VOR = 3, WARTESCHLANGE_FENSTER = 15;   // places listed before the current one, and in all
const ID = /^(werk|nutzer):([a-z0-9-]+)\/(.+)$/;
const postenVon = (id: string): Posten | null => { const m = ID.exec(id); return m ? { id, herkunft: m[1] as Herkunft, geraet: m[2], slug: m[3] } : null; };

export class Hoerbank {
  private readonly o: HoerbankOptionen;
  private liste: Posten[] = [];
  private index = 0;
  private aktiv = false;
  private wunsch = false;                         // the listener wants sound (start, play); stop sets it false
  private spielt = false;
  private gewaehlt: AusgangName | null = null;   // null: automatic (headphones when connected, else speakers)
  private auf: AusgangName | null = null;         // the output that carries the current preview
  private grund: string | null = null;            // why nothing plays although it is wanted (master_belegt, kein_ausgang, ...)
  private uebersprungen: { id: string; grund: string }[] = [];
  private fertigeListe = false;
  private nr = 0;                                 // newest play request; an older one that returns late does nothing
  private fertig = new Map<string, Fertig>();
  private warten = new Map<string, ((f: Fertig) => void)[]>();
  private rendert: string | null = null;
  private wache: NodeJS.Timeout | null = null;

  constructor(o: HoerbankOptionen) { this.o = o; }

  private log(z: Record<string, unknown>): void { try { this.o.log?.({ typ: 'hoerbank', ...z }); } catch { /* a logger never breaks the bench */ } }

  // ---- queue ---------------------------------------------------------------------------------------------------------------------

  private klang(p: Posten): string | null {
    try { return klangHash(this.o.speicher.lies(p.herkunft, p.geraet, p.slug)); } catch { return null; }
  }
  private aktuellesUrteil(p: Posten): UrteilEintrag | null { const k = this.klang(p); return k === null ? null : this.o.urteile.aktuell(p.id, k); }

  /** The ids a start would queue, in list order. Unknown ids are returned apart, never silently dropped. */
  private auswahl(a: StartAuftrag): { postenListe: Posten[]; unbekannt: string[] } {
    let ids: string[];
    if (a.ids !== undefined) {
      if (!Array.isArray(a.ids) || a.ids.some((x) => typeof x !== 'string' || postenVon(x) === null)) throw new HoerbankFehler(400, 'ids_ungueltig', HOERBANK_TEXTE.ids_ungueltig);
      ids = [...new Set(a.ids)];
    } else {
      // the filter lists only what is not discarded: a discarded preset is heard again only when asked for by id (or via verworfene)
      ids = this.o.speicher.liste(a.filter ?? {}).filter((e) => e.fehler === undefined).map((e) => `${e.herkunft}:${e.geraet}/${e.slug}`);
    }
    const postenListe: Posten[] = [], unbekannt: string[] = [];
    for (const id of ids) {
      const p = postenVon(id) as Posten;
      const k = this.klang(p);
      if (k === null) { unbekannt.push(id); continue; }
      if (a.nur_ungehoert === true && this.o.urteile.aktuell(id, k) !== null) continue;
      postenListe.push(p);
    }
    return { postenListe, unbekannt };
  }

  async start(a: StartAuftrag): Promise<Record<string, unknown>> {
    const ziel = this.waehleAusgangsname(a.ausgang);   // validates the name and the guard before anything changes
    const { postenListe, unbekannt } = this.auswahl(a);
    if (postenListe.length === 0) throw new HoerbankFehler(404, 'leere_liste', HOERBANK_TEXTE.leere_liste);
    await this.stoppeAusgaenge();
    this.nr++;
    this.liste = postenListe; this.index = 0; this.aktiv = true; this.fertigeListe = false;
    this.uebersprungen = unbekannt.map((id) => ({ id, grund: 'preset_unbekannt' }));
    this.fertig.clear(); this.warten.clear(); this.grund = null;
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

  /** The output a preview goes to now: the chosen one, else headphones when connected, else speakers. */
  private async ermittle(): Promise<AusgangName | null> {
    if (this.gewaehlt) return this.gewaehlt;
    if (await this.kopfhoererDa()) return 'kopfhoerer';
    return this.o.lautsprecher ? 'lautsprecher' : null;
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
    this.nr++;
    this.grund = 'master_belegt'; this.wunsch = false;
    await this.stoppeAusgaenge();
    this.log({ aktion: 'stopp', grund: 'master_belegt' });
  }

  // ---- rendering -----------------------------------------------------------------------------------------------------------------

  // what to render next: the current preset, the following ones, then the previous one; skips what is done or already refused
  private naechsterRender(): string | null {
    if (!this.aktiv) return null;
    const voraus = this.o.voraus ?? 3;
    const kandidaten: number[] = [];
    for (let k = 0; k <= voraus; k++) kandidaten.push(this.index + k);
    kandidaten.push(this.index - 1);
    for (const i of kandidaten) {
      const p = this.liste[i];
      if (p && !this.fertig.has(p.id)) return p.id;
    }
    return null;
  }

  private pumpe(): void {
    if (this.rendert !== null) return;
    const id = this.naechsterRender();
    if (id === null) return;
    this.rendert = id;
    const erledigt = (f: Fertig): void => {
      this.fertig.set(id, f);
      this.rendert = null;
      for (const w of this.warten.get(id) ?? []) w(f);
      this.warten.delete(id);
      this.pumpe();
    };
    try { this.o.renderer.pruefe(id); } catch (e) { return erledigt({ fehler: e instanceof PresetVorhoerFehler ? e.grund : 'preset_unlesbar' }); }
    this.o.renderer.vorhoer(id, { bank: true }).then((r) => erledigt({ ok: r }), (e) => {
      const grund = e instanceof PresetVorhoerFehler ? e.grund : e instanceof PresetFehler ? e.fehler : 'render_fehlgeschlagen';
      this.log({ aktion: 'render_fehler', id, grund });
      erledigt({ fehler: grund });
    });
  }

  private bereit(id: string): Promise<Fertig> {
    const f = this.fertig.get(id);
    if (f) return Promise.resolve(f);
    return new Promise((ok) => { const w = this.warten.get(id) ?? []; w.push(ok); this.warten.set(id, w); this.pumpe(); });
  }

  // ---- playing -------------------------------------------------------------------------------------------------------------------

  private aktuellPosten(): Posten | null { return this.aktiv ? (this.liste[this.index] ?? null) : null; }

  /** Plays the current preset (skipping those that cannot be rendered). Never throws for a refusal of the output: the reason goes into the state. */
  private async spieleAktuell(): Promise<void> {
    const nr = ++this.nr;
    this.pumpe();
    if (!this.wunsch) { await this.stoppeAusgaenge(); return; }
    for (;;) {
      const p = this.aktuellPosten();
      if (!p) { await this.stoppeAusgaenge(); return; }
      const ziel = await this.ermittle();
      if (nr !== this.nr) return;
      if (ziel === null) { this.grund = 'kein_ausgang'; this.wunsch = false; await this.stoppeAusgaenge(); return; }
      if (ziel === 'lautsprecher' && this.o.klingt()) { this.grund = 'master_belegt'; this.wunsch = false; await this.stoppeAusgaenge(); this.log({ aktion: 'verweigert', grund: 'master_belegt' }); return; }
      const aus = this.ausgang(ziel);
      const klick = aus.neuerKlick();
      const f = await this.bereit(p.id);
      if (nr !== this.nr) return;
      if ('fehler' in f) {
        this.uebersprungen.push({ id: p.id, grund: f.fehler });
        if (this.index >= this.liste.length - 1) { this.index = this.liste.length; this.fertigeListe = true; this.aktiv = true; await this.stoppeAusgaenge(); return; }
        this.index++; this.pumpe();
        continue;
      }
      // the other output falls silent first: one preview at a time
      const andere: AusgangName = ziel === 'kopfhoerer' ? 'lautsprecher' : 'kopfhoerer';
      try { this.o.lautsprecher && this.ausgang(andere).stoppe(); } catch { /* not started */ }
      const e: Element = { pfad: f.ok.datei, typ: 'loop', sha: f.ok.schluessel, bpm: f.ok.bpm ?? null };
      try {
        await aus.spiele(e, klick);
        if (nr !== this.nr) return;
        this.auf = ziel; this.spielt = true; this.grund = null;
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
    this.nr++; this.wunsch = false;
    await this.stoppeAusgaenge();
    return this.stand();
  }
  /** Space: play when silent, stop when playing. */
  async umschalten(): Promise<Record<string, unknown>> { return this.spielt ? this.stopp() : this.spiele(); }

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
    if (this.index >= this.liste.length - 1) { this.nr++; this.index = this.liste.length; this.fertigeListe = true; await this.stoppeAusgaenge(); return this.stand(); }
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
    this.o.urteile.setze(p.id, k, urteil as Urteil, notiz);
    this.log({ aktion: 'urteil', id: p.id, urteil, notiz: notiz !== '' });
    this.wunsch = true; this.grund = null;
    return this.weiterNachUrteil();
  }
  private async weiterNachUrteil(): Promise<Record<string, unknown>> {
    if (this.index >= this.liste.length - 1) { this.nr++; this.index = this.liste.length; this.fertigeListe = true; await this.stoppeAusgaenge(); return this.stand(); }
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
    this.nr++; this.aktiv = false; this.wunsch = false; this.liste = []; this.index = 0; this.fertig.clear(); this.warten.clear(); this.fertigeListe = false;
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
    const vorgabe: AusgangName | null = kopfhoerer ? 'kopfhoerer' : lautsprecher ? 'lautsprecher' : null;
    const basis = { aktiv: this.aktiv, spielt: this.spielt, ausgang: this.auf ?? this.gewaehlt ?? vorgabe, ausgang_gewaehlt: this.gewaehlt, kopfhoerer_da: kopfhoerer, lautsprecher_da: lautsprecher,
      master_belegt: lautsprecher ? this.o.klingt() : false, grund: this.grund };
    if (!this.aktiv) return basis;
    const p = this.aktuellPosten();
    let bewertet = 0;
    const zaehl: Record<string, number> = { behalten: 0, ueberarbeiten: 0, verwerfen: 0 };
    const urteilVon: (string | null)[] = [];   // the verdict of each place (null: none or an old one), in queue order
    for (const x of this.liste) { const u = this.aktuellesUrteil(x); urteilVon.push(u ? u.urteil : null); if (u) { bewertet++; zaehl[u.urteil]++; } }
    let aktuell: Record<string, unknown> | null = null;
    if (p) {
      try {
        const g = this.o.speicher.lies(p.herkunft, p.geraet, p.slug);
        const b = g.beschreibung, k = klangHash(g);
        const u = this.o.urteile.roh(p.id);
        const f = this.fertig.get(p.id);
        aktuell = { id: p.id, name: g.name, geraet: p.geraet, herkunft: p.herkunft, art: b.art, unterart: b.unterart, genre: [...b.genre], charakter: [...b.charakter], text: b.text,
          urteil: u === null ? null : { urteil: u.urteil, notiz: u.notiz, wann: u.wann, aktuell: u.klang_hash === k },
          bereit: f !== undefined && 'ok' in f, ...(f && 'ok' in f ? { bpm: f.ok.bpm ?? null, takte: f.ok.takte ?? null, phrase_genre: f.ok.genre ?? null, lufs_i: f.ok.lufs_i ?? null, true_peak_dbtp: f.ok.true_peak_dbtp ?? null } : {}) };
      } catch { aktuell = { id: p.id, name: p.slug, fehler: 'preset_unlesbar' }; }
    }
    const vorrat = this.liste.filter((x, i) => i > this.index && this.fertig.get(x.id) && 'ok' in (this.fertig.get(x.id) as Fertig)).length;
    // a window of the queue around the current place for the page's jump list (a click sends `gehe`): a few places before, the rest ahead
    const von = Math.max(0, Math.min(this.index, this.liste.length - 1) - WARTESCHLANGE_VOR), bis = Math.min(this.liste.length, von + WARTESCHLANGE_FENSTER);
    const warteschlange = this.liste.slice(von, bis).map((x, i) => ({ index: von + i, id: x.id, name: x.slug, urteil: urteilVon[von + i] }));
    return { ...basis, index: Math.min(this.index, this.liste.length), anzahl: this.liste.length, fertig: this.fertigeListe, bewertet, zaehlung: zaehl, aktuell,
      vorrat, rendert: this.rendert, uebersprungen: this.uebersprungen.slice(-20), warteschlange };
  }

  /** The ids of the queue (for the page's list view and for tests). */
  warteschlange(): string[] { return this.liste.map((p) => p.id); }
}
