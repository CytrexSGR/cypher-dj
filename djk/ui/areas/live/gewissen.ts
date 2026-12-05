// The counter per voice (wave 26, lane GEWISSEN): how long has each playing stream held the same MATERIAL? The agent that played three live sessions
// kept this by hand; the page server keeps it next to the book of wave 22 (bewegung.ts) and reads the same events.
// Material age (W1): the absolute bar at which the material of a stream last changed. A change of material is
//   muster   a pattern write whose evaluated content differs from what played before (the events of 16 bars, pattern_inhalt.mjs; a rewrite of the same
//            music, in other words or with the very same text, is NOT a change), or, without an evaluation, a normalised text that differs
//   graph    another instrument graph on the channel (the kern reports /e/graph, see BewegungsBuch.hoere)
//   klang    another sound patch (POST /klang aktion lade)
// NOT a change: a fader ride, a send, an EQ move, a scene save or load, a knob nudge. A stream that falls silent leaves the count; when it comes back its
// age starts at 0. A stream whose fader is merely lowered still counts: lowering is not resting.
// nie_aus: true while the stream has not been silent for NIE_AUS_TAKTE bars since the piece began. The piece begins when the first stream plays after
// all were silent (stille writes silence to every stream, so it ends the piece the same way).
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { ALLE_STROEME } from '../../../contract/streams.ts';

export const NIE_AUS_TAKTE = 8;

export type MaterialQuelle = 'muster' | 'graph' | 'klang' | 'seit_start' | 'gelobt';
export interface GewissenOptionen { takt(): number | null; zaehlt?(strom: number): boolean }
export interface MaterialZeile { strom: number; spielt: boolean; seit_takt: number | null; nie_aus: boolean; quelle: MaterialQuelle }

interface Strom {
  spielt: boolean;
  text: string;                    // normalised text of the pattern last seen
  inhalt: string | null;           // fingerprint of its events, when the evaluation gave one
  seit: number | null;             // bar of the last change of material (null: playing, the clock was not known yet)
  quelle: MaterialQuelle;
  stillSeit: number | null;        // bar since which the stream is silent (null: never seen silent before it played)
  ausGewesen: boolean;             // silent for NIE_AUS_TAKTE bars or more at some point of this piece
  mindestens: number | null;       // a floor of the counter (zu_viel), cleared by the next change of material
}

const normal = (t: string): string => t.replace(/\s+/g, ' ').trim();
const istStill = (text: string): boolean => { const n = normal(text); return n === '' || n === 'silence'; };

export class GewissenBuch {
  protected readonly o: GewissenOptionen;
  protected readonly stroeme = new Map<number, Strom>();
  protected stueckLaeuft = false;
  protected stueckBeginn: number | null = null;
  protected zuletzt: number | null = null;
  /** The bar at which this book began to count (the page server started): everything older is a lower bound. */
  protected beginnTakt: number | null = null;
  constructor(o: GewissenOptionen) { this.o = o; }

  /** The clock of this moment; a clock that went back (the studio restarted) restarts every count at the new bar. */
  protected jetzt(): number | null {
    const t = this.o.takt();
    if (t === null || !Number.isFinite(t)) return null;
    if (this.zuletzt !== null && t < this.zuletzt) {
      for (const s of this.stroeme.values()) { if (s.seit !== null) s.seit = t; if (s.stillSeit !== null) s.stillSeit = t; s.mindestens = null; }
      if (this.stueckBeginn !== null) this.stueckBeginn = t;
      this.beginnTakt = t;
    }
    this.zuletzt = t;
    if (this.beginnTakt === null) this.beginnTakt = t;
    for (const s of this.stroeme.values()) if (s.spielt && s.seit === null) s.seit = t;
    if (this.stueckLaeuft && this.stueckBeginn === null) this.stueckBeginn = t;
    return t;
  }
  protected neu(): Strom {
    // before its first sight a stream counts as silent since the piece began
    return { spielt: false, text: '', inhalt: null, seit: null, quelle: 'seit_start', stillSeit: this.stueckLaeuft ? this.stueckBeginn : null, ausGewesen: false, mindestens: null };
  }
  protected keinerSpielt(): boolean { for (const s of this.stroeme.values()) if (s.spielt) return false; return true; }

  /** A stream starts to play (after being silent or unknown): the first one after silence everywhere begins a new piece. */
  protected beginnSpielen(s: Strom, t: number | null, quelle: MaterialQuelle): void {
    if (this.keinerSpielt()) {   // a new piece: nothing has been away yet, the others are silent since this bar
      this.stueckLaeuft = true;
      this.stueckBeginn = t;
      for (const x of this.stroeme.values()) { x.ausGewesen = false; if (!x.spielt) x.stillSeit = t; }
      s.ausGewesen = false;
    } else if (s.stillSeit !== null && t !== null && t - s.stillSeit >= NIE_AUS_TAKTE) s.ausGewesen = true;
    s.spielt = true;
    s.seit = t;
    s.quelle = quelle;
    s.stillSeit = null;
    s.mindestens = null;
  }

  /** A pattern was written (single or group write). `spielt`: the evaluation found events (null: unknown, the text decides). */
  muster(strom: number, e: { text: string; inhalt: string | null; spielt: boolean | null }): void {
    const t = this.jetzt();
    const s = this.stroeme.get(strom) ?? this.neu();
    this.stroeme.set(strom, s);
    const spielt = e.spielt ?? !istStill(e.text);
    const text = normal(e.text);
    const gleicherText = text === s.text;
    if (!spielt) {
      if (s.spielt) { s.spielt = false; s.stillSeit = t; s.seit = null; s.mindestens = null; }
      s.text = text; s.inhalt = e.inhalt;
      if (this.keinerSpielt()) this.stueckLaeuft = false;
      return;
    }
    if (!s.spielt) this.beginnSpielen(s, t, 'muster');
    else if (!(gleicherText || (e.inhalt !== null && s.inhalt !== null && e.inhalt === s.inhalt))) { s.seit = t; s.quelle = 'muster'; s.mindestens = null; }
    s.text = text;
    s.inhalt = e.inhalt ?? (gleicherText ? s.inhalt : null);
  }

  /** The kern reported another instrument graph (graph) or a sound patch was loaded (klang) on the channel of a stream. */
  material(strom: number, quelle: 'graph' | 'klang'): void;
  /** Every stream with its material age: the state of the book as of the clock now. */
  material(): MaterialZeile[];
  material(strom?: number, quelle?: 'graph' | 'klang'): MaterialZeile[] | void {
    const t = this.jetzt();
    if (strom === undefined) {
      return [...this.stroeme.entries()].sort(([a], [b]) => a - b).map(([n, s]) => ({
        strom: n, spielt: s.spielt, seit_takt: s.spielt ? s.seit : null, nie_aus: s.spielt && !s.ausGewesen, quelle: s.quelle }));
    }
    const s = this.stroeme.get(strom);
    if (!s || !s.spielt || quelle === undefined) return;   // a silent stream starts at 0 when it plays again
    s.seit = t; s.quelle = quelle; s.mindestens = null;
  }

  /** The patterns on disk as the page server sees them now: a stream met for the first time counts from this bar (quelle seit_start); a text that
   *  differs from the last one seen was written behind the back of the book and counts as a change. */
  beobachte(liste: { strom: number; text: string }[]): void {
    this.jetzt();
    for (const { strom, text } of liste) {
      const s = this.stroeme.get(strom);
      if (s === undefined) {
        const t = this.zuletzt;
        const n = this.neu();
        this.stroeme.set(strom, n);
        n.text = normal(text);
        if (!istStill(text)) this.beginnSpielen(n, t, 'seit_start');
        else n.stillSeit = this.stueckLaeuft ? this.stueckBeginn : t;
      } else if (normal(text) !== s.text) this.muster(strom, { text, inhalt: null, spielt: null });
    }
  }
}

// ---------- the counter (W2) ----------
// gewissen = takte_alt x gewicht x (1.5 when nie_aus) x faktor. The weights are starting values (the table of the agent that kept the counter by hand):
// a lead may not stand as long as a shaker.
export const GEWICHT = { geruest: 0.4, textur: 0.6, perkussion: 0.8, bass: 1.0, figur: 1.5, lead: 3.0 } as const;
export type Rolle = keyof typeof GEWICHT;
export const ROLLEN = Object.keys(GEWICHT) as Rolle[];
export const SCHWELLEN = { faellig: 24, ruhen: 48, ueberfaellig: 72 } as const;
export const NIE_AUS_FAKTOR = 1.5;
export const FAKTOR_MIN = 0.25;
export const FAKTOR_MAX = 4;
export type Urteil = 'frisch' | 'faellig' | 'ruhen' | 'ueberfaellig';
export const urteilVon = (g: number): Urteil => (g >= SCHWELLEN.ueberfaellig ? 'ueberfaellig' : g >= SCHWELLEN.ruhen ? 'ruhen' : g >= SCHWELLEN.faellig ? 'faellig' : 'frisch');
const URTEIL_WORT: Record<Urteil, string> = { frisch: 'fresh', faellig: 'due', ruhen: 'time to rest', ueberfaellig: 'overdue' };

/** What its turn means, by role: the kick frame and the bass are not taken out (M18: move the sound, not the level), a lead and a texture rest. */
const ZUG: Record<Rolle, { lang: string; kurz: string }> = {
  geruest: { lang: 'its turn means a change of its filter, figure or role; the beat frame is not taken out', kurz: 'the beat frame is not taken out, change its filter, figure or role' },
  bass: { lang: 'its turn means a change of its filter, figure or role; a bass is not taken out', kurz: 'a bass is not taken out, change its filter, figure or role' },
  textur: { lang: 'its turn means it rests: take it out completely for a block', kurz: 'a texture rests, take it out for a block' },
  lead: { lang: 'its turn means it rests: take it out completely for a block', kurz: 'a lead rests, take it out for a block' },
  perkussion: { lang: 'its turn means a new figure, not the same text again, or a block out', kurz: 'play a new figure, not the same text again, or take it out for a block' },
  figur: { lang: 'its turn means a new figure, not the same text again, or a block out', kurz: 'play a new figure, not the same text again, or take it out for a block' },
};

/** The role a stream has until the agent sets one: from what ueberblick knows of its kind (ziel is the heartbeat target, graph the instrument graph). */
export function standardRolle(e: { strom: number; ziel: string | null; graph: string | null }): Rolle {
  if (e.ziel?.startsWith('kit:')) return 'geruest';
  if (e.graph) {
    const g = e.graph.toLowerCase();
    if (/kick/.test(g)) return 'geruest';
    if (/^(percussion|drums)-/.test(g)) return 'perkussion';
    if (/^pad-/.test(g)) return 'textur';
    if (/^lead-/.test(g)) return 'lead';
    if (/^bass-/.test(g)) return 'bass';
    return 'figur';
  }
  return e.strom === 1 ? 'geruest' : e.strom === 2 ? 'bass' : 'figur';
}

export class GewissenFehler extends Error {
  readonly code: number;
  readonly fehler: string;
  readonly text: string;
  constructor(code: number, fehler: string, text: string) { super(text); this.code = code; this.fehler = fehler; this.text = text; }
}
export interface GewissenZeile { strom: number; rolle: Rolle; rolle_quelle: 'vermutet' | 'gesetzt'; gewicht: number; material_seit_takt: number; takte_alt: number; nie_aus: boolean; quelle: MaterialQuelle; gewissen: number; urteil: Urteil }
export interface GewissenStand {
  takt: number | null; quelle: 'seit_start'; zaehlt_seit_takt: number | null; faktor: number;
  schwellen: typeof SCHWELLEN; stand: GewissenZeile[]; zeile: string | null; grenzen: string;
}

export class Gewissen extends GewissenBuch {
  private readonly rollen = new Map<number, Rolle>();
  private faktorWert = 1;
  /** Stream numbers the counter may speak about: the stream plays and its generator lives. */
  private sichtbar(n: number): boolean { return this.o.zaehlt === undefined || this.o.zaehlt(n); }

  rolle(strom: number, rolle: unknown): void {
    if (typeof rolle !== 'string' || !(ROLLEN as string[]).includes(rolle)) throw new GewissenFehler(400, 'rolle', `rolle: one of ${ROLLEN.join(', ')}`);
    this.rollen.set(strom, rolle as Rolle);
  }
  /** The human praised what plays: every counter to 0 (the age restarts now; nie_aus stays as it is). */
  gelobt(): void {
    const t = this.jetzt();
    for (const s of this.stroeme.values()) if (s.spielt) { s.seit = t; s.quelle = 'gelobt'; s.mindestens = null; }
  }
  /** The human said it is too much: this stream is at 72 at once (it grows on from there; the next change of material clears it). */
  zuViel(strom: number): void {
    this.jetzt();
    const s = this.stroeme.get(strom);
    if (!s || !s.spielt) throw new GewissenFehler(409, 'strom_still', `stream ${strom} is silent: there is nothing to count`);
    s.mindestens = SCHWELLEN.ueberfaellig;
  }
  faktor(wert: unknown): void {
    if (typeof wert !== 'number' || !Number.isFinite(wert) || wert < FAKTOR_MIN || wert > FAKTOR_MAX) throw new GewissenFehler(400, 'faktor', `wert: a number from ${FAKTOR_MIN} to ${FAKTOR_MAX}`);
    this.faktorWert = wert;
  }

  /** The counter of every playing stream, highest first. `vorschlag` is the role a stream has when nobody set one. */
  stand(vorschlag: (strom: number) => Rolle): GewissenStand {
    const t = this.jetzt();
    const zeilen: GewissenZeile[] = [];
    if (t !== null) {
      for (const [strom, s] of this.stroeme) {
        if (!s.spielt || s.seit === null || !this.sichtbar(strom)) continue;
        const gesetzt = this.rollen.get(strom);
        const rolle = gesetzt ?? vorschlag(strom);
        const takteAlt = Math.max(0, t - s.seit);
        const roh = takteAlt * GEWICHT[rolle] * (s.ausGewesen ? 1 : NIE_AUS_FAKTOR) * this.faktorWert;
        const g = Math.round(Math.max(roh, s.mindestens ?? 0));
        zeilen.push({ strom, rolle, rolle_quelle: gesetzt ? 'gesetzt' : 'vermutet', gewicht: GEWICHT[rolle], material_seit_takt: s.seit, takte_alt: takteAlt,
          nie_aus: !s.ausGewesen, quelle: s.quelle, gewissen: g, urteil: urteilVon(g) });
      }
      zeilen.sort((a, b) => b.gewissen - a.gewissen || a.strom - b.strom);
    }
    return { takt: t, quelle: 'seit_start', zaehlt_seit_takt: this.beginnTakt, faktor: this.faktorWert, schwellen: SCHWELLEN, stand: zeilen, zeile: zeileVon(zeilen),
      grenzen: 'Counts bars of the live clock from the last change of material the page server saw (a pattern whose events differ, another graph or sound patch); a fader ride, a send, an EQ move or a rewrite of the same music does not reset it. It is lost when the page server restarts and counts from then (quelle seit_start).' };
  }

  /** The hint of a stream write: the one OTHER stream that is overdue, the highest only; null when none is. */
  hinweis(ausser: number | null, vorschlag: (strom: number) => Rolle): string | null {
    const z = this.stand(vorschlag).stand.find((x) => x.strom !== ausser && x.urteil === 'ueberfaellig');
    return z ? `stream ${z.strom} (${z.rolle}) has played the same material for ${z.takte_alt} bars (${z.gewissen}): its turn before a new colour; ${ZUG[z.rolle].kurz}` : null;
  }
}

function zeileVon(z: GewissenZeile[]): string | null {
  const h = z[0];
  if (!h) return null;
  if (h.urteil === 'frisch') return `Nothing is due: the highest counter is stream ${h.strom} (${h.rolle}) at ${h.gewissen} of ${SCHWELLEN.faellig}.`;
  return `Stream ${h.strom} (${h.rolle}) is next: ${h.takte_alt} bars on the same material, counter ${h.gewissen} (${URTEIL_WORT[h.urteil]}); ${ZUG[h.rolle].lang}.`;
}

// ---------- the routes ----------
export interface GewissenRoutenOptionen {
  buch: Gewissen;
  vorschlag(strom: number): Rolle;
  /** Reads the streams' pattern files into the book before it answers (first sight and changes made behind its back). */
  sehen(): void;
}
const AKTIONEN = ['rolle', 'gelobt', 'zu_viel', 'faktor'] as const;

/** GET /gewissen: the counter per stream. POST /gewissen {aktion: rolle {strom, rolle} | gelobt | zu_viel {strom} | faktor {wert}}: the human's words that move it. */
export function gewissenBereich(ctx: BereichKontext, o: GewissenRoutenOptionen): Bereich {
  const antwort = (): GewissenStand => { o.sehen(); return o.buch.stand(o.vorschlag); };
  const strom = (x: unknown): number => {
    if (typeof x !== 'number' || !(ALLE_STROEME as readonly number[]).includes(x)) throw new GewissenFehler(400, 'strom', `strom: one of ${ALLE_STROEME.join(', ')}`);
    return x;
  };
  const routen = (): Route[] => [
    { methode: 'GET', pfad: '/gewissen', schutz: 'offen', handler: (_q, a) => json(a, 200, antwort()) },
    { methode: 'POST', pfad: '/gewissen', schutz: 'fremdePost', handler: async (q, a) => {
      let d: Record<string, unknown>;
      try { d = await koerper(q); } catch { return json(a, 400, { fehler: 'koerper', text: 'the body is not a JSON object' }); }
      const kopf = q.headers['x-djk-aktion'];
      if (typeof kopf === 'string' && kopf !== d.aktion) return json(a, 403, { fehler: 'aktion_passt_nicht', kopf, aktion: typeof d.aktion === 'string' ? d.aktion : null, text: 'the aktion header and the body differ' });
      try {
        o.sehen();
        if (d.aktion === 'rolle') o.buch.rolle(strom(d.strom), d.rolle);
        else if (d.aktion === 'gelobt') o.buch.gelobt();
        else if (d.aktion === 'zu_viel') o.buch.zuViel(strom(d.strom));
        else if (d.aktion === 'faktor') o.buch.faktor(d.wert);
        else throw new GewissenFehler(400, 'aktion', `aktion: one of ${AKTIONEN.join(', ')} (stand is the GET)`);
        ctx.log({ typ: 'gewissen', aktion: d.aktion, von: ctx.quelle() });
        json(a, 200, { ok: true, aktion: d.aktion, ...o.buch.stand(o.vorschlag) });
      } catch (e) {
        if (e instanceof GewissenFehler) return json(a, e.code, { fehler: e.fehler, text: e.text });
        throw e;
      }
    } },
  ];
  return { name: 'gewissen', routen };
}
