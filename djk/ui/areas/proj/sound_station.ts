// FIND SOUND, part 2: the station round (reached through KlangRunde.starte with the field `station`). A station is one decision with up to three
// alternatives; each is a change of the STRUCTURE of the track's sound: graph operations (project/graph_umbau.ts), knob values, project commands.
// One round per server: it builds one candidate project per alternative through the reducer (ProjZugang.probe), renders the track of each candidate
// offline (Ausgabe.rendereKlangVarianten, variant `{projekt}`), measures them as the knob round does, merges the allowed ones into ONE union model
// (project/mix_union.ts) and listens through it: the union is loaded once (never stored), a place switches by mute rows, COMPARE by scheduled rows on
// the bar line, as FIND MIX does it. Candidate graphs sit in the graph folder under the hidden names kr-<12 hex> (project/sound_graphs.ts) while the
// round lives; the round deletes exactly the files it wrote. A pick writes the graph as a device `<base>-<6 hex>` with a panel and answers the plan.
// Contract: project/klang_runde_vertrag.ts. Nothing thrown in the background run escapes; the state carries it as zustand 'fehler'.
import fs from 'node:fs';
import path from 'node:path';
import { AusgabeFehler, alsAntwort, brauchtEchtzeit } from './output.ts';
import { mitEinzelheit } from './output_controls.ts';
import type { KlangRundeAbhaengig } from './sound_runde.ts';
import type { TaktZugang } from './sound_bar.ts';
import { analysiereImWerk } from './sound_analysis.ts';
import { graphenOrdner } from '../../graphs.ts';
import { FADER_MAX, FADER_MIN, sucheSpur, type Insert, type Projekt, type Spur } from '../../project/model.ts';
import type { ReglerAenderung } from '../../project/commands_helpers.ts';
import type { Quelle } from '../../project/history.ts';
import { STILLE_DB } from '../../project/sound_contract.ts';
import type { Teilmessung } from '../../project/sound_measurement.ts';
import { wendeAn, type BkGraph } from '../../project/graph_umbau.ts';
import { bauwegPasst, brauchtFehlt, ladeBauwegPruefend, pruefeStation, setzeEin, type Alternative, type Bauweg, type Station } from '../../project/bauweg.ts';
import { geraetName, loescheRundenGraphen, schreibeGeraet, schreibeRundenGraph } from '../../project/sound_graphs.ts';
import {
  VERGLEICH_PLAN, VERGLEICH_TOTMANN_MS, MAX_BEATS, PLAETZE, istPlatz, type Messung, type Platz, type PlatzName, type RundeLage, type RundePlan,
  type RundeZustand, type StationLage,
} from '../../project/sound_runde_contract.ts';
import {
  ausgleichDb, baumGilt, bildVon, gewaehlteStationen, hoerDiff, leiserRestDb, merkmale, platzA, stationImDeckel, stammbaumNachStation,
  einsatzZurueck, stammbaumZurueck, wirkung, wortFrei, wortMoeglich, wegVon, zielZurueck, zurueckBefehle,
} from '../../project/sound_runde.ts';
import { baueUnion, platzZeilen, type KandidatRoh } from '../../project/mix_union.ts';
import { LEERLAUF_MS, BESCHAEFTIGT_VERSUCHE, BESCHAEFTIGT_MS } from './sound_runde.ts';

// text of the render_fehler that the analysis of a rendered file raises (a failure of the moment, unlike a graph the translator refuses)
const ANALYSE_FEHLT = 'the analysis failed';   // the text of the one refusal that is temporary (thrown below as a literal: the text rule of proj_gruende_text)

const SIDECAR = '.klang-uebersprungen.json';

// --- the round --------------------------------------------------------------------------------------------------------------------------------
type Teil = { still: boolean; m: Messung };
type Befehle = Record<string, unknown>[];
/** One alternative while the round builds it. */
interface Eintrag {
  alt: Alternative; graph: BkGraph | null; kr: string | null; befehle: Befehle; p: Projekt | null; abgelehnt: { grund: string; text: string } | null;
}

interface Runde {
  nr: number; slug: string; spurId: string; spurName: string; graph: string; rev: number; von: number; bis: number; station: Station;
  /** The build path this station belongs to (null for an inline station), the station's place in it, and the kick track of the request. */
  weg: { name: string; nr: number; anzahl: number } | null; kick?: string;
  /** The project as the round started; place A. */
  a: Projekt;
  /** The hidden graph files this round wrote (and no others): what `ende` deletes. */
  kr: Set<string>;
  zustand: RundeZustand; vorlaeufig: Set<string>; grund?: string; text?: string; abgelehnt: StationLage['abgelehnt']; gemessen: number; angeboten: number;
  /** The station ended in station_leer on a path: it counts as skipped. */
  uebersprungen: boolean;
  plaetze: Platz[]; aktiv: PlatzName;
  /** Place models by place index (A first) and what a pick of each writes; filled when the union is built. */
  modelle: (Projekt | null)[]; eintraege: (Eintrag | null)[];
  u: Projekt | null; strukturNeu: boolean;
  /** The model the core rows hold right now (null = unknown after a partly written switch), and the level match gain added to the master fader row. */
  aktivModell: Projekt | null; gain: number;
  geladen: boolean; wiedergabeRev: number | null;
  lauf: Promise<void>;
  vergleich: { an: boolean; platz: PlatzName | null; abBeat: number | null; marke: number; letztesAb: number; quelle: Quelle };
}

const ABBRUCH = Symbol('round dropped');
const STILL_T = { stumm: true } as Teilmessung;
const STILL: Messung = { m: merkmale(STILL_T), bild: bildVon(STILL_T) };
const fehl = (grund: string, text: string, detail = ''): never => { throw new AusgabeFehler(grund, text, detail); };
const objekt = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const faderDb = (p: Projekt): number => p.master?.fader_db ?? 0;
const istBk = (s: Spur | undefined): s is Spur => s?.geraet?.art === 'intern' && s.geraet.name === 'bk';

/** The insert chain change of a pick for the tree node: the ids of the stages that are new and the earlier values of the ones whose values changed. */
function einsaetzeVon(vor: readonly Insert[], nach: readonly Insert[]): { neu?: string[]; vorher?: Record<string, Record<string, number>> } | undefined {
  const neu = nach.filter((i) => !vor.some((v) => v.id === i.id)).map((i) => i.id), vorher: Record<string, Record<string, number>> = {};
  for (const i of nach) {
    const v = vor.find((x) => x.id === i.id);
    if (!v) continue;
    const alt: Record<string, number> = {};
    for (const [k, w] of Object.entries(v.werte)) if (i.werte[k] !== w) alt[k] = w;
    if (Object.keys(alt).length) vorher[i.id] = alt;
  }
  if (!neu.length && !Object.keys(vorher).length) return undefined;
  return { ...(neu.length ? { neu } : {}), ...(Object.keys(vorher).length ? { vorher } : {}) };
}

export class KlangStation {
  private readonly a: KlangRundeAbhaengig;
  private readonly naechsteNummer: () => number;
  private r: Runde | null = null;
  private leerlauf: unknown = null;
  private totmannTimer: unknown = null;
  private kette: Promise<void> = Promise.resolve();
  /** Stations of a path that could not be offered (station_leer), per `<slug>|<track>|<path>`: the next start without `station` goes on past them.
   *  A pick or a start of that station by its id clears the mark. Picked stations are not kept here: they are read from the track's family tree. */
  private readonly uebersprungen = new Map<string, Set<string>>();
  /** The project slugs whose sidecar was read into the map (read once per slug).
   *  The sidecar is `.klang-uebersprungen.json` in the project folder, not in project.json. */
  private readonly geladen = new Set<string>();
  /** The word each alternative carried in the last round of its station, per `<slug>|<track>|<station>|<alternative>`: kept from round to round. */
  private readonly worte = new Map<string, string>();
  private static readonly WORTE_MAX = 500;   // the word memory is cut at this size (oldest entries first)
  private wortSchluessel = (r: Runde, e: Eintrag): string => `${r.slug}|${r.spurId}|${r.station.id}|${e.alt.id}`;

  constructor(a: KlangRundeAbhaengig, naechsteNummer: () => number) {
    this.a = a; this.naechsteNummer = naechsteNummer;
    // a project that closes or is replaced ends the round: COMPARE aborted, the hidden graphs deleted (the core rows go with the playback of the next project)
    a.zugang.beiSchliessen?.(() => {
      const r = this.r;
      this.worte.clear();   // the words belong to the project that closed
      this.r = null; this.stoppeLeerlauf(); this.stoppeTotmann();
      if (!r) return;
      this.loescheGraphen(r);
      if (r.vergleich.an) { r.vergleich.marke++; r.vergleich.an = false; void this.bricheAb(); }
    });
  }

  /** True while a station round exists (any state). */
  laeuft(): boolean { return this.r !== null; }
  /** Resolves when the background run of the current round has ended. */
  async warteFertig(): Promise<void> { await this.r?.lauf; }

  // --- the skipped marks outlive a restart: `{ version: 1, wege: { "<track>|<path>": [station ids] } }` in the project folder (when the access names one) ---
  private marken(slug: string, ordner: string | undefined): void {
    if (!ordner || this.geladen.has(slug)) return;
    this.geladen.add(slug);
    try {
      const d = JSON.parse(fs.readFileSync(path.join(ordner, SIDECAR), 'utf8')) as { version?: unknown; wege?: unknown };
      if (d.version !== 1 || typeof d.wege !== 'object' || d.wege === null) return;
      for (const [k, ids] of Object.entries(d.wege as Record<string, unknown>)) {
        if (!Array.isArray(ids)) continue;
        const m = this.uebersprungen.get(`${slug}|${k}`) ?? new Set<string>();
        for (const id of ids) if (typeof id === 'string') m.add(id);
        if (m.size) this.uebersprungen.set(`${slug}|${k}`, m);
      }
    } catch { /* no sidecar yet, or an unreadable one: no marks */ }
  }
  private sichereMarken(slug: string, ordner: string | undefined): void {
    if (!ordner) return;
    const wege: Record<string, string[]> = {};
    for (const [k, ids] of this.uebersprungen) if (k.startsWith(`${slug}|`) && ids.size) wege[k.slice(slug.length + 1)] = [...ids].sort();
    const ziel = path.join(ordner, SIDECAR), tmp = `${ziel}.${process.pid}.tmp`;
    try {
      if (!Object.keys(wege).length) { fs.rmSync(ziel, { force: true }); return; }
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, wege }));
      fs.renameSync(tmp, ziel);
    } catch (e) {   // a mark that cannot be stored still holds in memory
      try { fs.rmSync(tmp, { force: true }); } catch { /* nothing */ }
      this.a.log?.({ typ: 'klang_station', text: `skipped marks not stored: ${e instanceof Error ? e.message : String(e)}` });
    }
  }
  private projOrdner(): string | undefined { return (this.a.zugang.offen() as { ordner?: string } | null)?.ordner; }

  private quelle(): Quelle { return this.a.quelle?.() ?? 'andreas'; }
  private ordner(): string { return this.a.graphOrdner ? this.a.graphOrdner() : graphenOrdner(); }
  private warte(ms: number): Promise<void> { return this.a.warte ? this.a.warte(ms) : new Promise((ok) => { setTimeout(ok, ms); }); }
  private timer(f: () => void, ms: number): unknown {
    const h = this.a.setzeTimer ? this.a.setzeTimer(f, ms) : setTimeout(f, ms);
    if (!this.a.setzeTimer) (h as NodeJS.Timeout).unref();
    return h;
  }
  private loesche(h: unknown): void { (this.a.loescheTimer ?? ((x) => clearTimeout(x as NodeJS.Timeout)))(h); }
  private stoppeLeerlauf(): void { if (this.leerlauf !== null) { this.loesche(this.leerlauf); this.leerlauf = null; } }
  private stoppeTotmann(): void { if (this.totmannTimer !== null) { this.loesche(this.totmannTimer); this.totmannTimer = null; } }
  // every request renews the idle timer: 15 minutes without one end the round as `ende` does
  private beruehre(): void {
    this.stoppeLeerlauf();
    if (!this.r) return;
    // the round's graph files stay as young as its idle time, so the sweep of a later server never takes a running round's files
    const jetzt = new Date();
    for (const n of this.r.kr) { try { fs.utimesSync(path.join(this.ordner(), `${n}.json`), jetzt, jetzt); } catch { /* file gone */ } }
    this.leerlauf = this.timer(() => { this.leerlauf = null; void this.ende(); }, this.a.leerlaufMs ?? LEERLAUF_MS);
    this.totmann();
  }
  // COMPARE needs a page that looks: without a request for VERGLEICH_TOTMANN_MS it ends as `ende` does
  private totmann(): void {
    this.stoppeTotmann();
    const r = this.r;
    if (!r?.vergleich.an) return;
    this.totmannTimer = this.timer(() => {
      this.totmannTimer = null;
      if (this.r === r && r.vergleich.an) void this.beendeVergleich(r, true);
    }, VERGLEICH_TOTMANN_MS);
  }

  // --- checks -------------------------------------------------------------------------------------------------------------------------------
  private lies(d: Record<string, unknown>, erlaubt: readonly string[]): void {
    for (const k of Object.keys(d)) if (!erlaubt.includes(k)) fehl('argument_ungueltig', `unknown field ${k}`);
    if (d.runde !== undefined && !Number.isInteger(d.runde)) fehl('argument_ungueltig', 'runde: a whole number is required');
  }
  private aktuell(d: Record<string, unknown>): Runde {
    const r = this.r ?? fehl('keine_runde', 'no round is running; start one first');
    if (d.runde !== undefined && d.runde !== r.nr) fehl('runde_veraltet', `round ${String(d.runde)} is over; the current round is ${r.nr}`);
    return r;
  }
  // stale: another project is open, or its revision is not the one the round was measured on
  private veraltet(r: Runde): boolean {
    const o = this.a.zugang.offen();
    return !o || o.slug !== r.slug || o.projekt.rev !== r.rev;
  }
  private frisch(r: Runde): void {
    if (r.zustand === 'veraltet' || this.veraltet(r)) fehl('runde_veraltet', 'the project changed since this round was measured; start a new round');
  }
  // One chain for every write to the core: a listen that is still on its way is finished before the next one and before the end of the round.
  private inKette<T>(f: () => Promise<T>): Promise<T> {
    const p = this.kette.then(f, f);
    this.kette = p.then(() => undefined, () => undefined);
    return p;
  }

  // --- the state ----------------------------------------------------------------------------------------------------------------------------
  private baueLage(r: Runde): RundeLage {
    const zustand = r.zustand === 'fehler' ? 'fehler' : r.zustand === 'veraltet' || this.veraltet(r) ? 'veraltet' : r.zustand;
    const st = r.station;
    // the family tree of the track as the knob round shows it: only when it belongs to the track's graph now (a tree of another graph is ignored)
    const o = this.a.zugang.offen(), spur = o && o.slug === r.slug ? sucheSpur(o.projekt, r.spurId) : undefined;
    const geraet = istBk(spur) ? spur.geraet as { graph: string; parameter?: Record<string, number> } : undefined;
    const baum = geraet && baumGilt(spur?.stammbaum, geraet.graph) ? spur?.stammbaum ?? null : null;
    const jetzt = geraet?.parameter ?? {};
    return {
      runde: r.nr, spur_id: r.spurId, spur_name: r.spurName, graph: r.graph, rev: r.rev, zustand, schritt: 'normal', von_beat: r.von, bis_beat: r.bis,
      fortschritt: { gemessen: r.gemessen, hoechstens: r.angeboten }, aktiv: r.aktiv,
      vergleich: { an: r.vergleich.an, platz: r.vergleich.platz, klingt: r.aktiv, ab_beat: r.vergleich.abBeat }, plaetze: r.plaetze,
      stammbaum: baum, weg: baum ? wegVon(baum) : [],
      zurueck_moeglich: baum !== null && stammbaumZurueck({ baum, ziel: zielZurueck(baum, jetzt), basis: jetzt }) !== null,
      station: { bauweg: r.weg?.name ?? null, id: st.id, titel: st.titel, entscheidung: st.entscheidung, nr: r.weg?.nr ?? null, anzahl: r.weg?.anzahl ?? null,
        kick_id: r.kick ?? null, abgelehnt: r.abgelehnt, ...(r.uebersprungen ? { uebersprungen: true as const } : {}) },
      ...(r.grund ? { grund: r.grund, text: r.text } : {}),
    };
  }

  /** The state of the round; keine_runde (404) without one. */
  lage(): RundeLage {
    const r = this.r ?? fehl('keine_runde', 'no round is running; start one first');
    this.beruehre();
    return this.baueLage(r);
  }

  // --- start --------------------------------------------------------------------------------------------------------------------------------
  /** Starts a station round for a Baukasten track and answers its state at once; building, rendering and measuring continue in the background.
   *  `vorher` runs when the request is valid, before a running round of the other mode is replaced. */
  starte(d: Record<string, unknown>, vorher?: () => void): RundeLage {
    this.lies(d, ['spur_id', 'station', 'bauweg', 'kick_id']);
    if (typeof d.spur_id !== 'string' || d.spur_id === '') fehl('argument_ungueltig', 'spur_id: a track id is required');
    if (d.bauweg !== undefined && (typeof d.bauweg !== 'string' || d.bauweg === '')) fehl('argument_ungueltig', 'bauweg: the name of a build path is required');
    if (d.kick_id !== undefined && (typeof d.kick_id !== 'string' || d.kick_id === '')) fehl('argument_ungueltig', 'kick_id: a track id is required');
    if (d.bauweg !== undefined && objekt(d.station)) fehl('argument_ungueltig', 'station: an inline station cannot be combined with bauweg');
    if (d.bauweg === undefined && typeof d.station === 'string') fehl('argument_ungueltig', 'station: a station name needs bauweg');
    if (d.bauweg === undefined && d.station === undefined) fehl('argument_ungueltig', 'station or bauweg is required');
    this.a.pruefeSchreiben?.();
    const o = this.a.zugang.offen() ?? fehl('kein_projekt', 'no project is open');
    const s = sucheSpur(o.projekt, d.spur_id) ?? fehl('spur_unbekannt', `there is no track ${d.spur_id}`);
    if (!istBk(s)) fehl('geraet_falsch', `${s.id} is not a Cypher Modular track`);
    const kick = d.kick_id as string | undefined;
    if (kick !== undefined && !sucheSpur(o.projekt, kick)) fehl('spur_unbekannt', `there is no kick track ${kick}`);
    let station: Station, weg: Runde['weg'] = null, freigeben: (() => void) | null = null;
    if (d.bauweg !== undefined) {
      const w = ladeBauwegPruefend(d.bauweg as string);
      if (!('bauweg' in w)) fehl('bauweg_unbekannt', `there is no usable build path ${String(d.bauweg)}: ${w.fehler.join('; ')}`);
      const pfad = (w as { bauweg: Bauweg }).bauweg, schluessel = `${o.slug}|${s.id}|${pfad.name}`;
      this.marken(o.slug, (o as { ordner?: string }).ordner);
      const bereits = gewaehlteStationen(s.stammbaum, (s.geraet as { graph: string }).graph, pfad.name);
      const uebergangen = this.uebersprungen.get(schluessel) ?? new Set<string>();
      const bereit = (st: Station): boolean => brauchtFehlt(st, { spur: s, kick }) === null;
      let i: number;
      if (typeof d.station === 'string') {
        i = pfad.stationen.findIndex((x) => x.id === d.station);
        if (i < 0) fehl('station_unbekannt', `the path ${pfad.name} has no station ${d.station}`);
        const f = brauchtFehlt(pfad.stationen[i] as Station, { spur: s, kick });
        if (f) fehl('station_braucht', 'this station needs something the track does not have yet', f);
        // a start by id runs the station again; the mark returns only when it fails again
        freigeben = () => { if (uebergangen.delete(d.station as string)) this.sichereMarken(o.slug, (o as { ordner?: string }).ordner); };
      } else {
        i = pfad.stationen.findIndex((x) => !bereits.has(x.id) && !uebergangen.has(x.id) && bereit(x));
        if (i < 0) {
          // every station picked or skipped: the path is done; else each station left needs something the track lacks (the detail names the first one)
          const rest = pfad.stationen.find((x) => !bereits.has(x.id) && !uebergangen.has(x.id));
          if (!rest) {
            // the path is done: the round of this track that is still there (a skipped one) ends as `ende` does, so no poll can adopt it again
            const alt = this.r;
            if (alt && alt.spurId === s.id) { this.r = null; this.stoppeLeerlauf(); void this.beende(alt, true); }
            fehl('bauweg_fertig', 'every station of this build path is picked');
          }
          fehl('station_braucht', 'this station needs something the track does not have yet', brauchtFehlt(rest as Station, { spur: s, kick }) ?? '');
        }
      }
      // before anything is written: every station still to do must be able to apply its graph operations to the graph of this track
      let trackGraph: BkGraph | null = null;
      const gName = (s.geraet as { graph: string }).graph;
      try { trackGraph = JSON.parse(fs.readFileSync(path.join(this.ordner(), `${gName}.json`), 'utf8')) as BkGraph; } catch { /* the check below reports it */ }
      if (trackGraph) {
        const passt = bauwegPasst(pfad, { graph: trackGraph, graphName: gName, spurName: s.name,
          offen: new Set(pfad.stationen.filter((x) => !bereits.has(x.id)).map((x) => x.id)) });
        if (passt) fehl('bauweg_passt_nicht', 'this build path does not fit the graph of this track', passt);
      }
      station = structuredClone(pfad.stationen[i]) as Station;
      weg = { name: pfad.name, nr: i + 1, anzahl: pfad.stationen.length };
    } else {
      const f = pruefeStation(d.station, 'station');
      if (f.length) fehl('argument_ungueltig', 'station: the station is not valid', f[0] as string);
      station = structuredClone(d.station) as Station;
      const b = brauchtFehlt(station, { spur: s, kick });
      if (b) fehl('station_braucht', 'this station needs something the track does not have yet', b);
    }
    // the commands of every alternative resolve their placeholders now: a missing stage or kick refuses the start before anything is written
    for (const alt of station.alternativen) {
      if (!alt.befehle?.length) continue;
      const e = setzeEin(alt.befehle, { spur: s.id, ...(kick ? { kick } : {}), projekt: o.projekt });
      if ('fehler' in e) fehl(e.fehler, e.text);
      alt.befehle = e.befehle;
    }
    if (brauchtEchtzeit(o.projekt)) fehl('host_insert_echtzeit', 'a plugin stage is active; the analysis renders offline and cannot capture it');
    this.a.ausgabe.pruefeOfflineSpielbar?.([], this.ordner());   // a machine place of a module: refused here, not as a render failure later
    if (!this.a.zugang.probe || !this.a.zugang.ladeUnion || !this.a.zugang.hoereZeilen) {
      fehl('kein_kernstand', 'there is no access to the reducer and the core that a station round needs');
    }
    const graph = (s.geraet as { graph: string }).graph;
    try { JSON.parse(fs.readFileSync(path.join(this.ordner(), `${graph}.json`), 'utf8')); } catch {
      fehl('argument_ungueltig', `the graph ${graph} of the track cannot be read from the graph folder`);
    }
    freigeben?.();   // every check passed: only now the skip mark of a start by id goes
    void this.a.andereEnde?.();
    vorher?.();
    const alt = this.r;
    this.r = null;
    if (alt) void this.beende(alt, true);
    const loop = o.projekt.loop;
    const von = loop.an ? loop.von_beat : 0, bis = loop.an ? Math.min(loop.bis_beat, von + MAX_BEATS) : MAX_BEATS;
    const r: Runde = {
      nr: this.naechsteNummer(), slug: o.slug, spurId: s.id, spurName: s.name, graph, rev: o.projekt.rev, von, bis, station,
      weg, ...(kick ? { kick } : {}), a: o.projekt,
      kr: new Set(),
      zustand: 'misst', vorlaeufig: new Set<string>(), abgelehnt: [], uebersprungen: false, gemessen: 0,
      angeboten: station.alternativen.length, plaetze: [], aktiv: 'A',
      modelle: [], eintraege: [], u: null,
      strukturNeu: false, aktivModell: o.projekt, gain: 0, geladen: false, wiedergabeRev: null, lauf: Promise.resolve(),
      vergleich: { an: false, platz: null, abBeat: null, marke: 0, letztesAb: -Infinity, quelle: this.quelle() },
    };
    this.r = r;
    r.lauf = Promise.resolve().then(() => this.lauf(r));
    this.beruehre();
    return this.baueLage(r);
  }

  // --- the background run -------------------------------------------------------------------------------------------------------------------
  private async lauf(r: Runde): Promise<void> {
    try { await this.messe(r); } catch (e) {
      if (e === ABBRUCH || this.r !== r) return;
      const x = alsAntwort(e).body;
      r.zustand = 'fehler'; r.grund = x.fehler; r.text = mitEinzelheit(x);
      this.a.log?.({ typ: 'proj_klang_station_fehler', grund: x.fehler, detail: x.detail });
    }
  }

  private async messeDatei(datei: string, frames: number): Promise<Messung> {
    if (this.a.merkmaleVon) return this.a.merkmaleVon(datei, frames);
    try {
      const t = (await analysiereImWerk({ quelle: datei, frames: [frames] })).quelle;
      return { m: merkmale(t), bild: bildVon(t) };
    } catch (e) {
      if (e instanceof AusgabeFehler) throw e;
      throw new AusgabeFehler('render_fehler', 'the analysis failed', (e as Error)?.message ?? String(e));
    }
  }

  // One render of A and some candidates, reduced to features inside the callback (the WAVs are gone when it returns). A busy lock is retried.
  private async rendere(r: Runde, kandidaten: readonly Projekt[], mitA: boolean): Promise<{ rev: number; slug: string; teile: Teil[] }> {
    const varianten = [...(mitA ? [{}] : []), ...kandidaten.map((projekt) => ({ projekt }))];
    for (let i = 0; ; i++) {
      try {
        return await this.a.ausgabe.rendereKlangVarianten(r.spurId, varianten, r.von, r.bis, async (x) => ({
          rev: x.rev, slug: x.slug,
          teile: await Promise.all(x.teile.map(async (t): Promise<Teil> => ('stumm' in t || t.spitze_db <= STILLE_DB ? { still: true, m: STILL }
            : { still: false, m: await this.messeDatei(t.datei, t.frames) }))),
        }), { env: { CYPHERDJ_BK_ORDNER: this.ordner() } });
      } catch (e) {
        if ((e as { grund?: unknown })?.grund !== 'beschaeftigt' || i >= BESCHAEFTIGT_VERSUCHE) throw e;
        await this.warte(BESCHAEFTIGT_MS);
        if (this.r !== r) throw ABBRUCH;
      }
    }
  }

  // The reducer on the open project: the candidate project, or a refusal in the house form of the mix round.
  private probe(liste: Befehle): { p: Projekt } | { grund: string; text: string } {
    try { return { p: (this.a.zugang.probe as NonNullable<typeof this.a.zugang.probe>)(liste) }; } catch (e) {
      const g = (e as { grund?: unknown })?.grund;
      if (typeof g !== 'string') throw e;
      return { grund: 'befehl_fehler', text: `${g}: ${(e as Error).message}` };
    }
  }

  // Step 2: per alternative the graph, its hidden file, the command list and the candidate project. Synchronous: every file the round writes is noted in
  // `r.kr` at once, so an end of the round that comes at any later point deletes it.
  private baue(r: Runde): Eintrag[] {
    const ordner = this.ordner();
    const basis = JSON.parse(fs.readFileSync(path.join(ordner, `${r.graph}.json`), 'utf8')) as BkGraph;
    const vorher = new Set(fs.readdirSync(ordner));
    const spur = sucheSpur(r.a, r.spurId) as Spur;
    const werteDerSpur = (spur.geraet as { parameter?: Record<string, number> }).parameter ?? {};
    return r.station.alternativen.map((alt): Eintrag => {
      const e: Eintrag = { alt, graph: null, kr: null, befehle: [], p: null, abgelehnt: null };
      const werte = alt.werte ?? {};
      if (alt.ops?.length) {
        const w = wendeAn(basis, alt.ops);
        if ('fehler' in w) { e.abgelehnt = { grund: 'graph_op', text: `operation ${w.op + 1}: ${w.fehler}` }; return e; }
        e.graph = w.graph;
        e.kr = schreibeRundenGraph(w.graph, ordner);
        if (!vorher.has(`${e.kr}.json`)) r.kr.add(e.kr);
        e.befehle.push({ befehl: 'spur_aendern', spur_id: r.spurId,
          geraet: { art: 'intern', name: 'bk', graph: e.kr, parameter: { ...werteDerSpur, ...werte } } });
      } else for (const [param, wert] of Object.entries(werte)) e.befehle.push({ befehl: 'geraet_param_setzen', spur_id: r.spurId, param, wert });
      e.befehle.push(...structuredClone(alt.befehle ?? []));
      const x = this.probe(e.befehle);
      if ('p' in x) e.p = x.p; else e.abgelehnt = x;
      return e;
    });
  }

  private merkeWort(schluessel: string, wort: string): void {
    this.worte.delete(schluessel); this.worte.set(schluessel, wort);
    while (this.worte.size > KlangStation.WORTE_MAX) this.worte.delete(this.worte.keys().next().value as string);
  }

  private ablehnen(r: Runde, e: Eintrag, grund: string, text: string): void {
    e.abgelehnt = { grund, text };
    r.abgelehnt.push({ id: e.alt.id, text: `${e.alt.text}: ${text}`, grund });
  }

  private async messe(r: Runde): Promise<void> {
    const alle = this.baue(r);
    for (const e of alle) if (e.abgelehnt) this.ablehnen(r, e, e.abgelehnt.grund, e.abgelehnt.text);
    let angebot = alle.filter((e) => !e.abgelehnt);
    r.angeboten = angebot.length;
    if (!angebot.length) { this.leer(r); return; }
    // one batch; when it fails, A and every candidate alone, so one graph the translator refuses does not hide the others
    let teile: (Teil | null)[], rev: number, slug: string;
    try {
      const res = await this.rendere(r, angebot.map((e) => e.p as Projekt), true);
      ({ teile, rev, slug } = res);
    } catch (e) {
      if (e === ABBRUCH || this.r !== r) throw ABBRUCH;
      const a1 = await this.rendere(r, [], true);
      teile = [a1.teile[0]]; rev = a1.rev; slug = a1.slug;
      for (const x of angebot) {
        try { teile.push((await this.rendere(r, [x.p as Projekt], false)).teile[0]); } catch (f) {
          if (f === ABBRUCH || this.r !== r) throw ABBRUCH;
          teile.push(null);
          const y = alsAntwort(f).body;
          const benannt = y.fehler === 'probe_datei_fehlt' || y.fehler === 'maschine_nicht_offline';
          // a failed analysis is a failure of the moment; a graph the translator refuses is the station's own fault
          // a file that is missing or a machine that cannot play offline is a state of the moment as well (the file may be installed, the machine removed)
          if (y.text === ANALYSE_FEHLT || benannt) r.vorlaeufig.add(x.alt.id);
          this.ablehnen(r, x, benannt ? y.fehler : 'render_fehler', (benannt ? mitEinzelheit(y) : y.text) || y.fehler);
        }
      }
    }
    if (this.r !== r) return;
    if (slug !== r.slug || rev !== r.rev) { r.zustand = 'veraltet'; return; }
    const a = teile[0] as Teil;
    if (a.still) { r.zustand = 'fehler'; r.grund = 'spur_still'; r.text = 'the track is silent in the measured range'; this.loescheGraphen(r); return; }
    let gemessen = angebot.map((e, i) => ({ e, t: teile[i + 1] })).filter((x): x is { e: Eintrag; t: Teil } => x.t !== null);
    r.gemessen = gemessen.length;
    // the loudness ceiling: only the loud side protects the ears. A candidate that stays louder than A after the level match by more than the allowed rest
    // is not offered; a quieter one is (its place says how much quieter it stays)
    gemessen = gemessen.filter((x) => {
      const diff = x.t.m.m.pegel - a.m.m.pegel;
      if (x.t.still || stationImDeckel(diff, faderDb(r.a))) return true;
      const db = Math.abs(Math.round(diff * 10) / 10);
      this.ablehnen(r, x.e, 'pegel_deckel', `its level is ${db} dB above the current sound, more than the listening can level`);
      return false;
    });
    // a place that does not differ from A is not offered; the others take a word as the knob round does (wortFrei: no word twice in one round,
    // the word an alternative carried in an earlier round is kept while it still fits), and one without a free word is not offered either
    const unterschied = this.a.unterschied ?? ((x: Messung, y: Messung) => hoerDiff(x, y).d);
    const vergeben = new Set<string>(), wortVon = new Map<Eintrag, string>();
    gemessen = gemessen.filter((x) => {
      if (x.t.still || !(unterschied(a.m, x.t.m) > 0)) {
        this.ablehnen(r, x.e, 'kein_unterschied', 'it does not sound different from the current sound');
        return false;
      }
      const w = wortFrei(wirkung(a.m.m, x.t.m.m).e, vergeben, this.worte.get(this.wortSchluessel(r, x.e)));
      if (w === null && !wortMoeglich(wirkung(a.m.m, x.t.m.m).e)) {   // below every word threshold: nothing audible, not a matter of this round
        this.ablehnen(r, x.e, 'kein_unterschied', 'it does not sound different from the current sound');
        return false;
      }
      if (w === null) {
        r.vorlaeufig.add(x.e.alt.id);   // a matter of this round's other places, not of the graph: the station is not marked skipped for it
        this.ablehnen(r, x.e, 'wort_vergeben', 'its difference has no word that another place of the round does not carry already');
        return false;
      }
      vergeben.add(w); wortVon.set(x.e, w);
      return true;
    });
    angebot = gemessen.map((x) => x.e);
    if (!angebot.length) { this.leer(r); return; }
    const un = baueUnion(r.a, angebot.map((e): KandidatRoh => ({ ok: true, p: e.p as Projekt, befehle: e.befehle })),
      (b) => (this.a.zugang.probe as NonNullable<typeof this.a.zugang.probe>)(b));
    const behalten: { e: Eintrag; t: Teil; modell: Projekt }[] = [];
    gemessen.forEach((x, i) => {
      const abl = un.ablehnungen[i];
      if (abl) this.ablehnen(r, x.e, abl.grund, abl.text); else behalten.push({ ...x, modell: un.modelle[i + 1] as Projekt });
    });
    if (!behalten.length) { this.leer(r); return; }
    r.u = un.u; r.strukturNeu = un.strukturNeu;
    r.modelle = [un.modelle[0] as Projekt, ...behalten.map((x) => x.modell)];
    r.eintraege = [null, ...behalten.map((x) => x.e)];
    r.aktivModell = un.modelle[0] as Projekt;
    const leiser = (pegel: number): string => { const n = leiserRestDb(pegel, faderDb(r.a)); return n > 0 ? ` · ${n} dB quieter` : ''; };
    r.plaetze = [platzA(a.m.m), ...behalten.map((x, i) => {
      const wort = wortVon.get(x.e) as string, pegel = Math.round((x.t.m.m.pegel - a.m.m.pegel) * 10) / 10;
      this.merkeWort(this.wortSchluessel(r, x.e), wort);
      return { ...platzA(x.t.m.m), platz: PLAETZE[i + 1], wort, staerke: x.t.still ? 0 : unterschied(a.m, x.t.m), pegel_db: pegel === 0 ? 0 : pegel,
        ausgleich_db: ausgleichDb(pegel, faderDb(r.a)), text: `${x.e.alt.text} · ${wort}${leiser(pegel)}`, alternative: x.e.alt.id };
    })];
    // the places stand only when the union is in the core (a failure ends the round with nicht_geladen)
    if (!(await this.laden(r))) return;
    if (this.r === r && r.zustand === 'misst') r.zustand = 'fertig';
  }

  // every alternative was refused: the round ends in the state fehler, nothing stays in the graph folder
  private leer(r: Runde): void {
    r.zustand = 'fehler'; r.grund = 'station_leer'; r.text = 'every alternative of the station was refused; station.abgelehnt says why';
    // on a path the station counts as skipped for this project, track and path: the next start without `station` goes on
    // (a refusal of the moment, a failed analysis, leaves no mark: the next start offers it again;
    // a graph the translator refuses for good does count, or the station would be offered at every start)
    if (r.weg && this.r === r && !r.abgelehnt.some((x) => r.vorlaeufig.has(x.id))) {
      const k = `${r.slug}|${r.spurId}|${r.weg.name}`;
      this.uebersprungen.set(k, (this.uebersprungen.get(k) ?? new Set<string>()).add(r.station.id));
      r.uebersprungen = true;
      this.sichereMarken(r.slug, this.projOrdner());
    }
    this.loescheGraphen(r);
  }

  // Loads the union into the core once and writes the rows of the new strips (all off) behind it.
  private laden(r: Runde): Promise<boolean> {
    if (!r.strukturNeu) return Promise.resolve(true);
    return this.inKette(async () => {
      if (this.r !== r) return false;
      try {
        const z = this.a.zugang, u = r.u as Projekt;
        const zeilen = platzZeilen(r.a, u);
        await (z.ladeUnion as NonNullable<typeof z.ladeUnion>)(structuredClone(u), 'andreas');
        r.geladen = true; r.wiedergabeRev = z.wiedergabeRev?.() ?? null;
        if (zeilen.length) await (z.hoereZeilen as NonNullable<typeof z.hoereZeilen>)(zeilen, 'andreas');
        return true;
      } catch (e) {
        if (this.r === r) { r.zustand = 'fehler'; r.grund = 'nicht_geladen'; r.text = 'the candidates could not be loaded into the core'; }
        this.a.log?.({ typ: 'proj_klang_station_laden_fehler', fehler: (e as Error).message });
        return false;
      }
    });
  }

  private loescheGraphen(r: Runde): void {
    const namen = [...r.kr];
    r.kr.clear();
    loescheRundenGraphen(namen, this.ordner());
  }

  // --- listen -------------------------------------------------------------------------------------------------------------------------------
  // The rows of a switch from model `von` to `nach` with the level match `gain`, as FIND MIX writes them: the differing rows, then pm/fader when the gain
  // or the fader differs. With `von` null (unknown) every row any place can have left behind is written.
  private zeilenZu(r: Runde, von: Projekt | null, nach: Projekt, gain: number): ReglerAenderung[] {
    const z: ReglerAenderung[] = [];
    if (von) z.push(...platzZeilen(von, nach).filter((x) => x.pfad !== 'pm/fader'));
    else {
      const gesehen = new Set<string>();
      for (const m of [...r.modelle, r.a]) {
        if (!m) continue;
        for (const x of platzZeilen(m, nach)) if (x.pfad !== 'pm/fader' && !gesehen.has(x.pfad)) { gesehen.add(x.pfad); z.push(x); }
      }
    }
    if (!von || gain !== r.gain || faderDb(von) !== faderDb(nach)) {
      z.push({ pfad: 'pm/fader', wert: Math.round(Math.min(FADER_MAX, Math.max(FADER_MIN, faderDb(nach) + gain)) * 1e6) / 1e6 });
    }
    return z;
  }
  private modellVon(r: Runde, platz: PlatzName): Projekt | null { return r.modelle[PLAETZE.indexOf(platz)] ?? null; }

  private async bricheAb(): Promise<void> {
    try { await this.a.takt?.abbruch(VERGLEICH_PLAN, 'andreas'); } catch (e) {
      this.a.log?.({ typ: 'proj_klang_vergleich_abbruch_fehler', fehler: (e as Error).message });
    }
  }
  // Puts the core back to place A. Never throws; nothing when the round is gone (`ende` cleans up).
  private setzeZurueck(r: Runde): Promise<void> {
    return this.inKette(async () => {
      const h = this.a.zugang.hoereZeilen, ziel = r.modelle[0];
      if (this.r !== r) return;
      if (!h || !ziel || (r.aktiv === 'A' && r.gain === 0 && r.aktivModell)) { r.aktiv = 'A'; return; }
      try {
        const z = this.zeilenZu(r, r.aktivModell, ziel, 0);
        if (z.length) await h(z, 'andreas');
        r.aktivModell = ziel; r.gain = 0; r.aktiv = 'A';
      } catch (e) {
        r.aktivModell = null;   // some rows may be written: the next switch writes everything
        this.a.log?.({ typ: 'proj_klang_station_zurueck_fehler', fehler: (e as Error).message });
      }
    });
  }
  // Ends COMPARE: the mark moves on, the scheduled plan is ended in the core first, then, with `zuruecksetzen`, place A sounds again. Never throws.
  private beendeVergleich(r: Runde, zuruecksetzen: boolean): Promise<void> {
    const v = r.vergleich, war = v.an;
    v.marke++; v.an = false; v.platz = null; v.abBeat = null;
    this.stoppeTotmann();
    const danach = (): Promise<void> => (zuruecksetzen ? this.setzeZurueck(r) : Promise.resolve());
    return war ? this.bricheAb().then(danach) : danach();
  }
  // One part per bar: the side that does not sound is scheduled for the next bar line, and when its receipt says it was executed the other side follows.
  private async vergleichLauf(r: Runde, marke: number): Promise<void> {
    const v = r.vergleich, t = this.a.takt as TaktZugang;
    const gilt = (): boolean => this.r === r && v.marke === marke;
    try {
      while (gilt()) {
        if (v.quelle === 'cypher' && this.a.kiGestoppt?.()) break;
        const ziel = t.zielBeat(), platz = r.plaetze.find((p) => p.platz === v.platz);
        if (ziel === null || !platz || this.veraltet(r)) break;
        const seite = r.aktiv === platz.platz ? 'A' : platz.platz, modell = this.modellVon(r, seite);
        if (!modell) break;
        const gain = r.plaetze.find((p) => p.platz === seite)?.ausgleich_db ?? 0, ab = Math.max(ziel, v.letztesAb + t.takt());
        const zeilen = this.zeilenZu(r, r.aktivModell, modell, gain);
        v.abBeat = ab;
        const res = await t.zeilen(VERGLEICH_PLAN, v.quelle, ab, zeilen);
        if (res.ausgefuehrt) { r.aktiv = seite; r.aktivModell = modell; r.gain = gain; v.letztesAb = Math.max(v.letztesAb, ab); }
        if (!gilt()) return;
        if (!res.ausgefuehrt) break;
      }
    } catch (e) {
      if (gilt()) r.aktivModell = null;   // a part may be half written
      this.a.log?.({ typ: 'proj_klang_vergleich_fehler', fehler: (e as Error).message });
    }
    if (gilt()) await this.beendeVergleich(r, true);
  }
  private async starteVergleich(r: Runde, platz: PlatzName, quelle: Quelle): Promise<RundeLage> {
    const v = r.vergleich;
    if (v.an) { v.marke++; await this.bricheAb(); }
    if (this.r !== r) fehl('runde_veraltet', 'the round ended while COMPARE was set up');
    v.an = true; v.platz = platz; v.quelle = quelle; v.abBeat = null;
    const marke = ++v.marke;
    this.totmann();
    void this.vergleichLauf(r, marke);
    return this.baueLage(r);
  }

  /** Transport events from the core: COMPARE ends when the transport stops; a new core forgets the union (nothing is written to it any more). */
  ereignis(adresse: string, f: Record<string, unknown>): void {
    const r = this.r;
    if (!r) return;
    if (adresse === '/e/neustart') {
      r.geladen = false; r.zustand = 'veraltet'; r.aktiv = 'A'; r.aktivModell = r.modelle[0] ?? r.a; r.gain = 0;
      if (r.vergleich.an) void this.beendeVergleich(r, false);
      return;
    }
    if (r.vergleich.an && adresse === '/zustand/arr' && Number(f.status) !== 2) void this.beendeVergleich(r, true);
  }

  /** Switches the playing mix to a place by rows (the project is not written, no load). With `vergleich: true` (places B to D) the server alternates A and the
   *  place on every bar line instead; any other listen ends COMPARE. */
  async hoere(d: Record<string, unknown>): Promise<RundeLage> {
    this.lies(d, ['platz', 'runde', 'vergleich']);
    if (!istPlatz(d.platz)) fehl('argument_ungueltig', 'platz: A, B, C or D is required');
    if (d.vergleich !== undefined && typeof d.vergleich !== 'boolean') fehl('argument_ungueltig', 'vergleich: true or false is required');
    this.a.pruefeSchreiben?.();
    const r = this.aktuell(d);
    this.frisch(r);
    this.beruehre();
    const platz = d.platz, p = r.plaetze.find((x) => x.platz === platz) ?? fehl('platz_leer', `place ${platz} has no sound yet`);
    const modell = this.modellVon(r, platz) ?? fehl('platz_leer', `place ${platz} has no model`);
    const quelle = this.quelle(), vergleich = d.vergleich === true && platz !== 'A';
    if (vergleich && (!this.a.takt || this.a.takt.zielBeat() === null)) fehl('vergleich_steht', 'COMPARE needs a running transport and the clock of the core');
    const h = this.a.zugang.hoereZeilen ?? fehl('kein_kernstand', 'there is no connection to the core that could switch the sound');
    return this.inKette(async () => {
      // checked again when its turn comes: the round may have ended while an earlier write was on its way
      if (this.r !== r || !r.plaetze.includes(p)) fehl('runde_veraltet', 'the round ended while the sound was switched');
      this.frisch(r);
      if (r.grund === 'nicht_geladen') fehl('kein_kernstand', 'the candidates are not loaded into the core');
      if (vergleich) return this.starteVergleich(r, platz, quelle);
      if (r.vergleich.an) await this.beendeVergleich(r, false);   // abort only: the write below sets what sounds
      const gain = p.ausgleich_db, zeilen = this.zeilenZu(r, r.aktivModell, modell, platz === 'A' ? 0 : gain);
      try { if (zeilen.length) await h(zeilen, quelle); } catch (e) {
        r.aktivModell = null;   // packets may be written: the next switch writes all rows
        throw e;
      }
      r.aktivModell = modell; r.gain = platz === 'A' ? 0 : gain; r.aktiv = platz;
      return this.baueLage(r);
    });
  }

  // --- pick, back, end ----------------------------------------------------------------------------------------------------------------------
  /** The plan of a pick (place B to D): the device change (the graph written as a device with a panel, the knob values of the track merged with the
   *  alternative's), its commands and the family tree with the pick as a node (graph, station, the knobs that differ) as one undo step for
   *  POST /proj/aendern. The project is not written here. */
  async waehle(d: Record<string, unknown>): Promise<RundePlan> {
    this.lies(d, ['platz', 'runde']);
    if (!istPlatz(d.platz) || d.platz === 'A') fehl('argument_ungueltig', 'platz: B, C or D is required');
    const r = this.aktuell(d);
    this.frisch(r);
    this.beruehre();
    const e = r.eintraege[PLAETZE.indexOf(d.platz)] ?? fehl('platz_leer', `place ${d.platz} has no sound yet`);
    this.a.pruefeSchreiben?.();   // Stop Cypher: nothing is written to the device folder
    if (r.vergleich.an) await this.beendeVergleich(r, false);   // COMPARE ends with the abort only; the project write follows
    const befehle = structuredClone(e.befehle);
    const spur = sucheSpur(r.a, r.spurId) as Spur;
    const basis = (spur.geraet as { parameter?: Record<string, number> }).parameter ?? {};
    let graph = r.graph, werte: Record<string, number> = { ...basis, ...e.alt.werte };
    let raeume = (): void => {};
    if (e.graph) {
      const geraet = (befehle[0] as { geraet: { graph: string; parameter: Record<string, number> } }).geraet;
      const name = geraetName(r.graph, e.graph);
      // the device is written first (the project resolves the graph by its file); the plan is tried on the project below, and a refusal or a
      // failed write removes what this pick created
      const vorher = this.geraeteDateien(name);
      raeume = (): void => { for (const f of this.geraeteDateien(name)) if (!vorher.includes(f)) fs.rmSync(f, { force: true }); };
      try { geraet.graph = graph = schreibeGeraet(e.graph, r.graph, this.ordner()); } catch (err) { raeume(); throw err; }
      werte = geraet.parameter;
    }
    const text = `${r.station.titel}: ${e.alt.text}`;
    // what the pick does to the insert chain is read off the plan tried on the project: BACK undoes it from the tree node
    const vorProbe = this.probe(befehle);
    if (!('p' in vorProbe)) { raeume(); fehl('befehl_fehler', 'the project refused the plan of this pick', vorProbe.text); }
    const baum = stammbaumNachStation({ baum: spur.stammbaum ?? null, graph: r.graph, basis, neuGraph: graph, werte,
      station: `${r.weg?.name ?? 'inline'}/${r.station.id}`, text,
      inserts: einsaetzeVon(spur.inserts ?? [], sucheSpur(vorProbe.p, r.spurId)?.inserts ?? []) });
    befehle.push({ befehl: 'stammbaum_setzen', spur_id: r.spurId, stammbaum: baum });
    const x = this.probe(befehle);
    if (!('p' in x)) { raeume(); fehl('befehl_fehler', 'the project refused the plan of this pick', x.text); }
    const o = this.a.zugang.offen();
    const label = `Find sound: ${text}`;
    const rev = o?.projekt.rev ?? r.rev;
    if (r.weg && this.uebersprungen.get(`${r.slug}|${r.spurId}|${r.weg.name}`)?.delete(r.station.id)) this.sichereMarken(r.slug, this.projOrdner());
    return { weg: 'proj', rev, label, befehle };
  }
  // The files of a device that exist now (graph and panel).
  private geraeteDateien(name: string): string[] {
    return [path.join(this.ordner(), `${name}.json`), path.join(this.ordner(), 'panels', `${name}.json`)].filter((f) => fs.existsSync(f));
  }

  /** The plan of going back in the track's family tree (to `knoten`, default the parent of the active node; after a hand change the active node
   *  itself), on the project as it is now: a pick of this round may have changed the graph, then the device changes back first. */
  async zurueck(d: Record<string, unknown>): Promise<RundePlan> {
    this.lies(d, ['knoten', 'runde']);
    if (d.knoten !== undefined && (typeof d.knoten !== 'string' || !/^n[1-9][0-9]{0,5}$/.test(d.knoten))) {
      fehl('argument_ungueltig', 'knoten: a node id such as n2 is required');
    }
    const r = this.aktuell(d);
    this.beruehre();
    if (r.vergleich.an) await this.beendeVergleich(r, false);
    const o = this.a.zugang.offen(), spur = o && o.slug === r.slug ? sucheSpur(o.projekt, r.spurId) : undefined;
    if (!o || !istBk(spur)) return fehl('runde_veraltet', 'the track of this round is gone; start a new round');
    const geraet = spur.geraet as { graph: string; parameter?: Record<string, number> }, jetzt = geraet.parameter ?? {};
    const baum = baumGilt(spur.stammbaum, geraet.graph) ? spur.stammbaum : null;
    if (!baum) return fehl('kein_stammbaum', 'this track has no family tree to go back in');
    if (d.knoten !== undefined && !baum.knoten.some((k) => k.id === d.knoten)) {
      fehl('argument_ungueltig', `knoten: ${String(d.knoten)} is not a node of the tree`);
    }
    const z = stammbaumZurueck({ baum, ziel: (d.knoten as string | undefined) ?? zielZurueck(baum, jetzt), basis: jetzt })
      ?? fehl('kein_stammbaum', 'there is nowhere to go back to');
    const ziel = z.baum.knoten.find((k) => k.id === z.baum.aktiv);
    return { weg: 'proj', rev: o.projekt.rev, label: `Find sound: back to ${ziel?.text ?? z.baum.aktiv}`,
      befehle: zurueckBefehle(r.spurId, geraet, z, einsatzZurueck(baum, z.baum.aktiv, spur.inserts ?? [])) };
  }

  // The cleanup of a round that is dropped (this.r is already another round or null): the hidden graphs deleted at once (a new round may write the same
  // name right away), COMPARE aborted, then in the write chain the stored playback again when the round loaded the union and the project did not write
  // a playback since, then the rows back to the open project. Never throws.
  private beende(r: Runde, neuLaden: boolean): Promise<void> {
    const war = r.vergleich.an;
    r.vergleich.marke++; r.vergleich.an = false; r.vergleich.platz = null; r.vergleich.abBeat = null;
    this.stoppeTotmann();
    this.loescheGraphen(r);
    return this.inKette(async () => {
      if (war) await this.bricheAb();
      await this.rueckschreiben(r, neuLaden);
    });
  }
  private async rueckschreiben(r: Runde, neuLaden: boolean): Promise<void> {
    const z = this.a.zugang;
    if (r.geladen && neuLaden && z.ladeUnion && z.wiedergabeRev?.() === r.wiedergabeRev) {
      r.geladen = false;
      try { await z.ladeUnion(null, 'andreas'); } catch (e) { this.a.log?.({ typ: 'proj_klang_station_ende_fehler', fehler: (e as Error).message }); }
    }
    try {
      const o = z.offen();
      if (o && o.slug === r.slug && z.hoereZeilen && r.modelle.length) {
        const zeilen = this.zeilenZu(r, r.aktivModell, o.projekt, 0);
        if (zeilen.length) await z.hoereZeilen(zeilen, 'andreas');
        r.aktivModell = o.projekt; r.gain = 0;
      }
    } catch (e) {
      r.aktivModell = null;
      this.a.log?.({ typ: 'proj_klang_station_ende_fehler', fehler: (e as Error).message });
    }
  }

  /** Ends the round: COMPARE aborted, the mix put back to the project, the hidden graphs deleted, the round dropped. Always answers. */
  async ende(): Promise<{ ok: true }> {
    const r = this.r;
    this.r = null;
    this.stoppeLeerlauf();
    if (r) await this.beende(r, true);
    return { ok: true };
  }
}
