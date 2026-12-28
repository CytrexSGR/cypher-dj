// Memory of the instrument graphs on the streams (and their knob rows) across a deliberate studio stop (kanban t_383b9499, finding 5).
//
// Not "a deliberate stop is a fresh start" any more for these channels: test instances (/dev/shm/cypherdj-<i>/hotcues) and a PC reboot (production: ~/.config/cypherdj/hotcues) bring them back too.
// djk-stop clears the core state and neustart_stand.json on purpose ("the next start is fresh"): a new kern life has no graph and every knob row at its
// default, and the restore plan after a kern restart (neustart_stand.json) is gone with it. For the streams that left the live set silent: Pluck, Juno,
// chords and drone on streams 5 to 9 had to be rebuilt by hand. This file is NOT removed by djk-stop. It keeps, per instrument channel, the graph, who
// loaded it and the knob rows it was playing with; the first kern after a page server start that has no such graph gets rows and graph again.
//
// Only an explicit removal (POST /graph with name "") forgets a channel: a kern that reports an empty slot (a fresh kern life) never does.
import fs from 'node:fs';
import path from 'node:path';
import { stromVonKanal } from '../contract/streams.ts';
import { schreibeAtomar } from './atomar.ts';
import { anfangKnoepfe } from './graph_startwerte.ts';

export const GEDAECHTNIS_DATEI = 'graphen_gedaechtnis.json';
const KNOEPFE = 64;

/** `anfang`: the rows of the graph's `anfang` knobs (Velocity), saved as theirs; a memory from before such a knob has none, and what stands in `regler`
 *  at its number is what an earlier graph left there. */
export interface GedaechtnisEintrag { name: string; besitzer: string; regler: Record<string, number>; anfang?: Record<string, number> }
export type GedaechtnisKarte = Record<string, GedaechtnisEintrag>;

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** The memory of the file text, or an empty one for anything that is not exactly the file this server writes. */
export function leseGedaechtnis(text: string | null, kanaele: readonly string[]): GedaechtnisKarte {
  if (text === null) return {};
  let j: unknown;
  try { j = JSON.parse(text); } catch { return {}; }
  if (!istObjekt(j) || j.v !== 1 || !istObjekt(j.kanaele)) return {};
  const aus: GedaechtnisKarte = {};
  for (const [kanal, e] of Object.entries(j.kanaele)) {
    if (!kanaele.includes(kanal) || !istObjekt(e) || typeof e.name !== 'string' || e.name === '' || typeof e.besitzer !== 'string') continue;
    const anfang = zeilenAus(e.anfang);
    aus[kanal] = { name: e.name, besitzer: e.besitzer, regler: zeilenAus(e.regler), ...(Object.keys(anfang).length ? { anfang } : {}) };
  }
  return aus;
}

/** {knob number: value} of a stored object; what is not a row is left out. */
function zeilenAus(x: unknown): Record<string, number> {
  const aus: Record<string, number> = {};
  if (istObjekt(x)) for (const [n, w] of Object.entries(x)) if (/^([1-9]|[1-5][0-9]|6[0-4])$/.test(n) && typeof w === 'number' && Number.isFinite(w)) aus[n] = w;
  return aus;
}

/** The kern path of knob row `nr` of the instrument graph on `kanal`: a stream's rows are strom/<n>/bk/<nr> (container core M9). */
export const zeilenPfad = (kanal: string, nr: number | string): string => `${stromVonKanal(kanal) !== null ? `strom/${stromVonKanal(kanal)}` : kanal}/bk/${nr}`;
/** A row of an instrument stream (what the page server sees as /e/regler): the event is worth a save. */
export const ISTZEILE = /^strom\/[1-9][0-9]?\/bk\/\d+$/;

/** What the memory needs from the page server (a narrow door, so the class stays testable and server.ts stays small). */
export interface GedaechtnisKontext {
  datei(): string;
  kanaele: readonly string[];                         // the channels that carry an instrument graph
  geladen(): Record<string, string>;                  // graphen_geladen
  regler(): Record<string, number>;                   // the knob values the page server mirrors
  besitzer(kanal: string): string | undefined;        // source of the last load on that channel
  kernAntwort(): boolean;                             // the kern has answered the graph question at least once
  projektBereit(): Promise<void>;                     // the reopen of the remembered project is over
  projektKanaele(): string[];                         // channels of the open project's sound snapshot (the project restore loads these)
  angefasst(kanal: string): boolean;                  // loaded again since the page server started
  kiGestoppt(): boolean;
  setzeRegler(liste: { pfad: string; wert: number }[]): Promise<unknown>;
  graphSetzen(kanal: string, name: string, besitzer: string): Promise<{ code: number; j: Record<string, unknown> }>;
  log(z: Record<string, unknown>): void;
}

export class GraphenGedaechtnis {
  static WARTE_MS = 250;           // poll step while waiting for the kern's answer
  static WARTE_MAX_MS = 8000;      // how long the kern may take to answer the graph question
  static VERDRAENGT_MS = 1500;     // after the last empty report of the erzeuger announcements (and after the restore plan of a kern restart, 500 ms)
  static VERDRAENGT_MAX = 3;       // restores of one channel per minute after it was emptied again
  static SPEICHER_MS = 1500;       // coalescing of the writes (a knob drag reports many rows a second)
  karte: GedaechtnisKarte = {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private zu = false;
  private readonly verdraengt = new Set<string>();
  private verdraengtTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly verdraengtAm = new Map<string, number[]>();
  private readonly k: GedaechtnisKontext;
  constructor(k: GedaechtnisKontext) { this.k = k; }

  /** At page server start: read the file. Returns how many channels it remembers. */
  lade(): number {
    let text: string | null = null;
    try { text = fs.readFileSync(this.k.datei(), 'utf8'); } catch { /* no file yet */ }
    this.karte = leseGedaechtnis(text, this.k.kanaele);
    return Object.keys(this.karte).length;
  }

  /** A load or a removal through the page (POST /graph) that the kern accepted. A removal forgets the channel; a load remembers graph and owner. */
  graphGesetzt(kanal: string, name: string, besitzer: string): void {
    if (!this.k.kanaele.includes(kanal)) return;
    if (name === '') delete this.karte[kanal];
    else this.karte[kanal] = this.karte[kanal]?.name === name ? { ...this.karte[kanal], besitzer } : { name, besitzer, regler: {} };
    this.plane();
  }

  /** The kern's own word about a slot (/e/graph): a graph it names is remembered, an empty slot says nothing (a fresh kern life reports all slots empty). */
  graphVomKern(kanal: string, name: string): void {
    if (!this.k.kanaele.includes(kanal) || name === '' || this.karte[kanal]?.name === name) return;
    this.karte[kanal] = { name, besitzer: this.k.besitzer(kanal) ?? 'andreas', regler: {} };
    this.plane();
  }

  /** A knob row of an instrument stream moved. */
  zeileGesehen(pfad: string): void { if (ISTZEILE.test(pfad)) this.plane(); }

  private plane(): void {
    if (this.zu || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.sichere(); }, GraphenGedaechtnis.SPEICHER_MS);
    this.timer.unref?.();
  }

  /** The rows of every remembered channel whose graph sounds now are refreshed from the mirror; a channel whose graph is not loaded keeps its old rows. */
  private auffrischen(): void {
    const geladen = this.k.geladen(), regler = this.k.regler();
    for (const [kanal, e] of Object.entries(this.karte)) {
      if (geladen[kanal] !== e.name) continue;
      const b = this.k.besitzer(kanal);
      if (b !== undefined) e.besitzer = b;
      const zeilen: Record<string, number> = {};
      for (let n = 1; n <= KNOEPFE; n++) { const w = regler[zeilenPfad(kanal, n)]; if (typeof w === 'number' && Number.isFinite(w)) zeilen[String(n)] = w; }
      if (Object.keys(zeilen).length > 0) e.regler = zeilen;
      const eigene = Object.fromEntries(anfangKnoepfe(e.name).flatMap(([n]) => (zeilen[String(n)] === undefined ? [] : [[String(n), zeilen[String(n)]]])));
      if (Object.keys(eigene).length > 0) e.anfang = eigene;
    }
  }

  sichere(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    try {
      this.auffrischen();
      schreibeAtomar(this.k.datei(), JSON.stringify({ v: 1, geschrieben: Date.now(), kanaele: this.karte }), { endung: 'neu' });
    } catch (err) { this.k.log({ typ: 'graphen_gedaechtnis_nicht_gesichert', text: (err as Error).message }); }
  }

  /** At the end of the page server: write what is pending and take no more changes. */
  schliesse(): void {
    if (this.zu) return;
    if (this.timer) this.sichere();
    this.zu = true;
    if (this.verdraengtTimer) { clearTimeout(this.verdraengtTimer); this.verdraengtTimer = null; }
  }

  /**
   * After the first word of a kern: what the file remembers and the kern does not hold comes back, rows first and the graph after them with its own rows kept
   * (vorgaben false), like the project restore. Skipped per channel: a graph is on it already (the kern kept it, or the restore plan of a kern restart, or the
   * project restore, or a load of Andreas), the channel belongs to the open project's sound snapshot, Stop Cypher holds a Cypher graph back.
   */
  async stelleWieder(): Promise<void> {
    if (Object.keys(this.karte).length === 0) return;
    for (let t = 0; !this.k.kernAntwort() && t < GraphenGedaechtnis.WARTE_MAX_MS; t += GraphenGedaechtnis.WARTE_MS) await new Promise((r) => setTimeout(r, GraphenGedaechtnis.WARTE_MS));
    if (this.zu) return;
    if (!this.k.kernAntwort()) { this.k.log({ typ: 'graph_gedaechtnis_ausgelassen', kanal: '*', name: '', grund: 'kern_ohne_antwort' }); return; }
    await this.k.projektBereit();
    if (this.zu) return;
    const projekt = this.k.projektKanaele();
    for (const [kanal, e] of Object.entries({ ...this.karte })) {
      if (this.zu) return;
      await this.stelleKanalWieder(kanal, e, projekt);
    }
  }

  /** One channel of the restore: the skips and the load, shared by the first contact and by the late restore after an erzeuger announce. */
  private async stelleKanalWieder(kanal: string, e: GedaechtnisEintrag, projekt: string[]): Promise<void> {
    const ausgelassen = (grund: string): void => this.k.log({ typ: 'graph_gedaechtnis_ausgelassen', kanal, name: e.name, grund });
    if ((this.k.geladen()[kanal] ?? '') !== '') return ausgelassen('schon_geladen');
    if (this.k.angefasst(kanal)) return ausgelassen('neu_gesetzt');
    if (projekt.includes(kanal)) return ausgelassen('projekt');
    if (e.besitzer === 'cypher' && this.k.kiGestoppt()) return ausgelassen('ki_gestoppt');
    try {
      // an `anfang` knob takes the value saved as its own, else the start value; its row is always written (the kern's default is not the start value)
      const gemerkt: Record<string, number> = { ...e.regler };
      for (const [n, vorgabe] of anfangKnoepfe(e.name)) gemerkt[String(n)] = e.anfang?.[String(n)] ?? vorgabe;
      const zeilen = Object.entries(gemerkt).map(([n, wert]) => ({ pfad: zeilenPfad(kanal, n), wert }));
      if (zeilen.length > 0) await this.k.setzeRegler(zeilen);
      const r = await this.k.graphSetzen(kanal, e.name, e.besitzer);
      if (r.code !== 200) return ausgelassen(String(r.j.fehler ?? r.code));
      this.k.log({ typ: 'graph_gedaechtnis_wieder', kanal, name: e.name, besitzer: e.besitzer, zeilen: zeilen.length });
    } catch (err) { ausgelassen((err as Error).message); }
  }

  /**
   * The kern says a slot is empty that held the remembered graph (/e/graph with an empty name, `vorher` was the graph). The erzeuger-bk does that: on its first
   * /uhr and after every restart it announces each stream with its midi target (/erz/strom midi:..), and the kern drops the stream's graph for it. At a studio
   * start the restore (first contact) runs BEFORE the erzeuger announces, so the graph has to come back once more after the announcements. The same holds for a
   * restart of the erzeuger alone. A removal through the page (POST /graph) forgets the channel first and is not undone; a channel comes back at most a few
   * times a minute (something else that keeps emptying it is not fought).
   */
  kernLeert(kanal: string, vorher: string): void {
    if (this.zu || !this.k.kanaele.includes(kanal) || this.karte[kanal]?.name !== vorher) return;
    this.verdraengt.add(kanal);
    if (this.verdraengtTimer) return;
    this.verdraengtTimer = setTimeout(() => { this.verdraengtTimer = null; void this.stelleVerdraengteWieder().catch((err: Error) => this.k.log({ typ: 'graph_gedaechtnis_fehler', text: err.message })); }, GraphenGedaechtnis.VERDRAENGT_MS);
    this.verdraengtTimer.unref?.();
  }

  private async stelleVerdraengteWieder(): Promise<void> {
    const kanaele = [...this.verdraengt]; this.verdraengt.clear();
    await this.k.projektBereit();
    const projekt = this.k.projektKanaele(), jetzt = Date.now();
    for (const kanal of kanaele) {
      if (this.zu) return;
      const e = this.karte[kanal];   // forgotten meanwhile (a removal through the page): nothing to restore
      if (!e) continue;
      const frisch = (this.verdraengtAm.get(kanal) ?? []).filter((t) => jetzt - t < 60000);
      if (frisch.length >= GraphenGedaechtnis.VERDRAENGT_MAX) { this.k.log({ typ: 'graph_gedaechtnis_ausgelassen', kanal, name: e.name, grund: 'wird_immer_wieder_geleert' }); continue; }
      this.verdraengtAm.set(kanal, [...frisch, jetzt]);
      await this.stelleKanalWieder(kanal, e, projekt);
    }
  }
}

export const gedaechtnisDatei = (hotcueOrdner: string): string => path.join(hotcueOrdner, GEDAECHTNIS_DATEI);
