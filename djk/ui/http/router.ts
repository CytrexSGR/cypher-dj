// Router der Oberfläche mit Bereich-Schnittstelle (Plan 2026-10-15-d1-s1, Task 9; Spec D1 2.10, Erhebung u4 „Variante A“ Schritt 3).
// Ein Bereich meldet seine Routen (Methode, Pfad, Schutzart, Handler). Der Router sucht in Melde-Reihenfolge, erster Treffer gewinnt
// (wie die frühere if-Kette); was keine Route trifft, beantwortet server.ts wie zuvor (GET → statische Datei, sonst 405).
// Bereiche bekommen nur den BereichKontext, nie die Oberflaeche selbst (kein Zugriff auf stand, angefasst, vomKern); der Haken ereignis
// bekommt eine tief eingefrorene Kopie der Felder, denn vomKern legt dieselben Felder in stand.* ab und verteilt sie an /strom.
import type http from 'node:http';
import type { Projekt } from '../project/model.ts';
import type { MaschinenWerte } from '../areas/live/machine_values.ts';

export type Methode = 'GET' | 'POST' | '*';
export type Schutz = 'offen' | 'fremdePost';   // fremdePost: bei POST 415 nur_json / 403 fremde_herkunft vor dem Handler (http/transport.ts)
export type Handler = (q: http.IncomingMessage, a: http.ServerResponse, url: URL) => void | Promise<void>;
export interface Route {
  methode: Methode;
  pfad: string | readonly string[] | ((pfad: string) => boolean);
  schutz: Schutz;
  handler: Handler;
  offenErlaubt?: true;   // nur für eine POST-/*-Route, die bewusst ohne fremdePost-Prüfung bleibt (heute keine)
  // "Art: Grund" (Art = Diagnose | Lesedoppel | Altpfad | Brücke | Absicht, Grund mindestens 20 Zeichen): the page has no caller for this route on purpose.
  // Read by tests/ui_aufrufer_pflicht.test.mjs (the guard: every route needs a caller in ui/public, this mark or a line in tools/ui_luecken.txt).
  // Set it at the registration (`{ ...post('/x', h), nurAgent: 'Diagnose: ...' }`), never inside a shared helper.
  // On a registration with a path list (`['/deck/start', '/deck/stopp']`) it covers the paths of the list that have no caller.
  nurAgent?: string;
}
// ereignis (Spec D1 2.10): optionaler Haken. Der Server ruft ihn am Ende von vomKern für jedes Kern-Ereignis auf (nach der Zustands-
// führung, vor dem Durchreichen an /strom, auch für Adressen, die nicht durchgereicht werden). So empfängt proj /e/regler und /zustand/arr.
export interface Bereich { name: string; routen(): Route[]; ereignis?(adresse: string, felder: Record<string, unknown>): void }

// Spec D1 2.10: was ein Bereich vom Server braucht. sende vergibt die id aus dem gemeinsamen Zähler der Oberfläche und zählt
// `gesendet` mit; quelle gilt für die laufende Anfrage (x-djk-quelle), außerhalb einer Anfrage andreas (gemessen: auch im Haken ereignis,
// selbst wenn die auslösende Anfrage cypher war). sende wirft, wenn felder eine id tragen, und setzt quelle: quelle(), wenn felder keine
// tragen; eine ausdrücklich mitgegebene quelle bleibt.
// S17: what the proj Bereich may do with Baukasten graphs: the same checks as POST /graph, without the HTTP response
export interface BkBruecke {
  geladen(): Record<string, string>;
  // `zeilen`: control rows written once the graph is in place (the answer then carries `zeilen` {gesendet, abgelehnt})
  setzeGraph(kanal: string, name: string, quelle: 'andreas' | 'cypher', opt?: { vorgaben?: boolean; zeilen?: { pfad: string; wert: number }[] }): Promise<{ code: number; j: Record<string, unknown> }>;
  // samples of latency of a graph file (absent counts as 0): the order in which the slots of one effect chain are loaded
  latenz?(name: string): number;
  autoAus(kanal: string): boolean;
  graphHash(name: string): string | null;
  // the channels whose graph was taken off on purpose, with no load since (absent: every empty slot counts as taken off)
  entleert?(): Set<string>;
  // the server's map of loaded graphs as it was before the last core restart cleared it
  vorNeustart?(): Readonly<Record<string, string>>;
  // S17: false while the page server has no kern (KernAnbindung.zustand 'suche'); absent counts as true
  kernDa?(): boolean;
}
// Host learn: what the hostlernen Bereich may do with the instrument hosts (wirt sockets) and the control rows. art = the `art` of wirt-<gruppe>.json
// ('lv2' Surge, 'vst3:rb338', 'vst3:baukasten', 'sfz:grand'), null without a host; ruf = one command over the wirt socket (like POST /klang);
// setzeRegler = the path of POST /regler (set at once), true when the kern took it.
export interface HostBruecke {
  art(gruppe: string): string | null;
  ruf(gruppe: string, befehl: Record<string, unknown>): Promise<{ ok: boolean; fehler?: string; [k: string]: unknown }>;
  setzeRegler(pfad: string, nach: number): Promise<boolean>;
}
// Learn page targets: the deck functions of POST /deck/hotcue, /deck/loop, /deck/sprung without HTTP (same checks, same answers)
export interface DeckBruecke {
  hotcue(d: Record<string, unknown>): Promise<{ code: number; j: unknown }>;
  loop(d: Record<string, unknown>): Promise<{ code: number; j: unknown }>;
  sprung(d: Record<string, unknown>): Promise<{ code: number; j: unknown }>;
  hotcueBelegt(deck: number, nr: number): boolean;   // hotcuesErbeVon(st.f).hotcues has nr; false without a deck state
  loopLaeuft(deck: number): boolean;                 // Oberflaeche.loopScharf(st.z) of deckStand(deck); false without one
}
export interface BereichKontext {
  sende(adresse: string, felder: Record<string, unknown>): number;
  // bisEnde (slice 3, P11): wait for the END status (3 fertig, 5 verspaetet ausgefuehrt, 4/6/7/8 refused or ended), not only for the first status other than 1;
  // a Teil occupies a stellwerk slot until then
  // maxMs (1.8 S4b.1a): a longer wait for the receipt of a count-in or running start (the receipt arrives at the entry); the cap is then max(4000, maxMs) ms
  // ersteGenuegt: the first receipt of any status is the answer (a status 1 included); maxMs is then the bound for no receipt at all
  warteQuittung(id: number, abBeat?: number, bisEnde?: boolean, maxMs?: number, ersteGenuegt?: boolean): Promise<{ status: number; grund: string } | null>;
  quelle(): 'andreas' | 'cypher';
  kiGestoppt(): boolean;
  abbruchZahl?(): number;   // how often Cypher's abort (/abbruch, Stop Cypher) has run; optional: absent in a test context
  verteile(ereignis: { a: string; f: unknown }): void;
  log(zeile: Record<string, unknown>): void;
  host?: HostBruecke;   // host learn: only the server provides it
  deck?: DeckBruecke;   // learn page targets: only the server provides it
  baukasten?: BkBruecke;   // S17: optional, only the server and test contexts that need graphs provide it
  projekt?(): Projekt | null;   // the open project (read-only view of the live state), null without one; optional like baukasten
  // S4 (controller focus): the sounding value, the edited cell and the hand write of a groove machine track, answered by the machine area (areas/live/machine.ts);
  // optional like baukasten, absent in a test context. A track that is no machine track answers undefined / false.
  maschine?: MaschinenWerte;
}

const trifft = (r: Route, pfad: string): boolean =>
  typeof r.pfad === 'string' ? r.pfad === pfad : typeof r.pfad === 'function' ? r.pfad(pfad) : r.pfad.includes(pfad);

const tiefEingefroren = <T>(x: T): T => {
  if (x !== null && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); for (const v of Object.values(x)) tiefEingefroren(v); }
  return x;
};

export class Router {
  private readonly eintraege: { bereich: string; route: Route }[] = [];
  private readonly namen = new Set<string>();
  private readonly haken: { name: string; ereignis: NonNullable<Bereich['ereignis']> }[] = [];
  melde(b: Bereich): void {
    if (this.namen.has(b.name)) throw new Error(`Bereich ${b.name} ist schon gemeldet`);
    const routen = b.routen();
    for (const r of routen) {   // erst prüfen, dann eintragen: eine abgelehnte Meldung hinterlässt nichts
      if (r.methode !== 'GET' && r.schutz === 'offen' && !r.offenErlaubt) {
        throw new Error(`Bereich ${b.name}: Route ${r.methode} ${typeof r.pfad === 'string' ? r.pfad : '(mehrere/muster)'} ist schutz offen; schreibende Wege brauchen fremdePost oder ausdrücklich offenErlaubt: true`);
      }
    }
    this.namen.add(b.name);
    if (b.ereignis) this.haken.push({ name: b.name, ereignis: b.ereignis.bind(b) });
    for (const route of routen) this.eintraege.push({ bereich: b.name, route });
  }
  // Kern-Ereignis an alle Haken in Melde-Reihenfolge; ein werfender Haken hält weder die übrigen noch den Kern auf (Rückruf meldet ihn).
  // Die Kopie entsteht nur, wenn mindestens ein Bereich einen Haken hat (ohne Haken keine Kosten) und wird von allen Haken geteilt.
  ereignis(adresse: string, felder: Record<string, unknown>, fehler?: (bereich: string, e: Error) => void): void {
    if (this.haken.length === 0) return;
    const kopie = tiefEingefroren(structuredClone(felder));
    for (const h of this.haken) {
      try { h.ereignis(adresse, kopie); } catch (e) { fehler?.(h.name, e instanceof Error ? e : new Error(String(e))); }
    }
  }
  finde(methode: string, pfad: string): Route | null {
    for (const { route } of this.eintraege) if ((route.methode === '*' || route.methode === methode) && trifft(route, pfad)) return route;
    return null;
  }
  // The whole table incl. the route objects (pattern functions, nurAgent) for the guard test tests/ui_aufrufer_pflicht.test.mjs; liste() stays the pinned shape.
  tabelle(): readonly { bereich: string; route: Route }[] { return this.eintraege; }
  liste(): { bereich: string; methode: Methode; pfad: string; schutz: Schutz }[] {
    return this.eintraege.map(({ bereich, route: r }) => ({ bereich, methode: r.methode, schutz: r.schutz,
      pfad: typeof r.pfad === 'string' ? r.pfad : typeof r.pfad === 'function' ? '(muster)' : r.pfad.join('|') }));
  }
}
