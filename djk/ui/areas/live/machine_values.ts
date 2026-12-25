// Knob read-back of machine tracks (groove machines, plan groovebox-housing-1 task 3). The core never reports a live knob value, so the page server keeps
// what it sent: a live map per track (accepted /maschine/live writes, launched kits). The stand answers `werte` per track: live value, else device value,
// else the RB-338 default. Pure parts and one small throttle for the events; machine.ts only calls them.
import { RB_PARAMETER, type Spur } from '../../project/model.ts';
import { RB_VORGABE_NORM7 } from '../../project/rb_mapping.ts';

export const WERTE_EVENT_MS = 50;

/** What a controller (areas/controller, areas/learn) may ask of the machine area, reached through `BereichKontext.maschine` (S4 of the controller focus).
 *  All of it is keyed by the track id of the open project; a track that is no machine track answers undefined / false. */
export interface MaschinenWerte {
  /** True when the track belongs to a groove machine of the open project (a track of a machine group with cells). */
  istMaschinenSpur(spurId: string): boolean;
  /** The value that sounds now: live value, else the kit of the running cell, else the device value, else where the graph of the track starts the knob (panel default, as the housing
   *  draws it); undefined for a track that is no machine track or whose graph is unknown. */
  klingenderWert(spurId: string, key: string, ohneHand?: boolean): number | undefined;   // ohneHand: not the value a moving grip shows (see zeigeHand)
  /** A controller grip moves the knob: show `wert` at once (stand `werte`, event, klingenderWert) without touching the core or the live map; the grip's own write
   *  at rest (schreibeHand) makes it sound for good. No machine track: nothing. */
  zeigeHand(spurId: string, key: string, wert: number): void;
  /** A controller grip has the knob, from its first move: a running ramp of the hand tool and a move of an automation track lose it. No value is sent. */
  griff(spurId: string, key: string, wert: number): void;
  /** The grip's write is done or given up: the knob shows what sounds again (the live value, the kit). */
  vergissHand(spurId: string, key: string): void;
  /** The cell a controller grip edits: the one the track waits for, else the one it plays (1..16); 0 when it plays nothing, undefined for a track that is no machine track. */
  bearbeiteteZelle(spurId: string): number | undefined;
  /** A hand value like a housing knob: /k/arr/geraet_wert plus the live map and the event (no project write). false: refused or no machine track. */
  schreibeHand(spurId: string, key: string, wert: number, quelle?: 'andreas' | 'cypher'): Promise<boolean>;
}
export type WerteEintrag = { wert: number; geraet: number | undefined };   // `geraet` = the device value when the live value was written

export const geraetWerte = (s: Spur): Record<string, number> => {
  const g = s.geraet as { parameter?: Record<string, unknown> } | undefined;
  const aus: Record<string, number> = {};
  for (const [k, v] of Object.entries(g?.parameter ?? {})) if (typeof v === 'number' && Number.isFinite(v)) aus[k] = v;
  return aus;
};

// The live container and every workbench module name their tracks alike (s1, s2, ...): the map is keyed by the slug of the open project and the track id.
export const LIVE_BEREICH = 'live';
const schluessel = (bereich: string, spurId: string): string => `${bereich}\u0000${spurId}`;

export class WerteKarte {
  private readonly karte = new Map<string, Map<string, WerteEintrag>>();

  // a live value of one key; remembers the device value of that moment
  setze(bereich: string, s: Spur, key: string, wert: number): void {
    const k = schluessel(bereich, s.id);
    let m = this.karte.get(k);
    if (!m) { m = new Map(); this.karte.set(k, m); }
    m.set(key, { wert, geraet: geraetWerte(s)[key] });
  }

  loesche(): void { this.karte.clear(); this.hand.clear(); }

  // The hand tool ramps a knob with stepped writes (POST /maschine/live `rampe`): the first step sends 0 and is told a number, each later step sends that number
  // back. Every other write of the knob (the human, a controller, a move of a track, a new ramp) counts on: null = the ramp has lost the knob.
  private readonly griffe = new Map<string, number>();
  rampe(bereich: string, s: Spur, key: string, stand: unknown): number | null {
    const k = `${schluessel(bereich, s.id)}\u0000${key}`, jetzt = this.griffe.get(k) ?? 0;
    if (typeof stand === 'number' && stand > 0) return stand === jetzt ? jetzt : null;
    this.griffe.set(k, jetzt + 1);
    return jetzt + 1;
  }

  // The value a controller grip shows while it moves (the core already sounds it through its row; the live map only learns it when the grip rests). Display only:
  // klingenderWert and lies show it, the live map and the core are not touched. Dropped when the rest write is done or given up.
  private readonly hand = new Map<string, Map<string, number>>();
  setzeHand(bereich: string, s: Spur, key: string, wert: number): void {
    const k = schluessel(bereich, s.id);
    let m = this.hand.get(k);
    if (!m) { m = new Map(); this.hand.set(k, m); }
    m.set(key, wert);
  }
  loescheHand(bereich: string, s: Spur, key: string): void { this.hand.get(schluessel(bereich, s.id))?.delete(key); }
  handWert(bereich: string, s: Spur, key: string): number | undefined { return this.hand.get(schluessel(bereich, s.id))?.get(key); }

  // the live value of one key that is still valid (written against the device value the track has now), else undefined
  live(bereich: string, s: Spur, key: string): number | undefined {
    const e = this.karte.get(schluessel(bereich, s.id))?.get(key);
    return e && e.geraet === geraetWerte(s)[key] ? e.wert : undefined;
  }

  // the live values of one track that are still valid (written against the device value it has now); what SAVE BOX writes into the box
  nurLive(bereich: string, s: Spur): Record<string, number> {
    const geraet = geraetWerte(s), aus: Record<string, number> = {};
    for (const [key, e] of this.karte.get(schluessel(bereich, s.id)) ?? []) if (e.geraet === geraet[key]) aus[key] = e.wert;
    return aus;
  }

  // drop every live value whose device value differs from the one it was written against (called on each project write)
  pruefe(bereich: string, p: { spuren: Spur[] }): void {
    for (const s of p.spuren) {
      const m = this.karte.get(schluessel(bereich, s.id));
      if (!m) continue;
      const geraet = geraetWerte(s);
      for (const [key, e] of [...m]) if (e.geraet !== geraet[key]) m.delete(key);
    }
  }

  // forget the tracks of one project that are not in `ids` any more (a cleared or replaced machine); other projects are not touched
  behalte(bereich: string, ids: Set<string>): void {
    const vor = `${bereich}\u0000`;
    for (const k of [...this.karte.keys()]) if (k.startsWith(vor) && !ids.has(k.slice(vor.length))) this.karte.delete(k);
  }

  // The values of one track. A live value is dropped as soon as the device value of its key differs from the one it was written against (the core resets
  // a live value when a new snapshot carries a different device value, so the stand follows the core).
  lies(bereich: string, s: Spur, rb: boolean): Record<string, number> {
    const geraet = geraetWerte(s), live = this.karte.get(schluessel(bereich, s.id));
    const gueltig = (key: string): number | undefined => {
      const e = live?.get(key);
      return e && e.geraet === geraet[key] ? e.wert : undefined;
    };
    const aus: Record<string, number> = {};
    if (rb) {
      for (const key of RB_PARAMETER) aus[key] = gueltig(key) ?? geraet[key] ?? RB_VORGABE_NORM7[key];
      return aus;
    }
    for (const key of Object.keys(geraet)) aus[key] = geraet[key];
    for (const key of live?.keys() ?? []) { const w = gueltig(key); if (w !== undefined) aus[key] = w; }
    for (const [key, w] of this.hand.get(schluessel(bereich, s.id)) ?? []) aus[key] = w;   // a controller grip that has not rested yet shows at once
    return aus;
  }
}

/** The value of one knob that sounds on a machine track: the live value, else the kit of the cell that runs (`zelle` 1..16, 0 or a perform machine: none), else the device value.
 *  undefined when none of them knows the key (the caller takes the default of the knob). */
export function klingenderWert(karte: WerteKarte, bereich: string, s: Spur, key: string, zelle: number, perform = false, ohneHand = false): number | undefined {
  const hand = ohneHand ? undefined : karte.handWert(bereich, s, key);
  if (hand !== undefined) return hand;
  const live = karte.live(bereich, s, key);
  if (live !== undefined) return live;
  const kit = !perform && zelle > 0 ? s.mzellen?.[zelle - 1]?.regler?.[key] : undefined;
  if (typeof kit === 'number' && Number.isFinite(kit)) return kit;
  return geraetWerte(s)[key];
}

type WerteFeld = { platz: number; spur: number; werte: Record<string, number> };

// At most one event per track per WERTE_EVENT_MS; values that come in between are merged and the last one always goes out (a timer, unref'd).
export class WerteEreignisse {
  private readonly zuletzt = new Map<string, number>();
  private readonly offen = new Map<string, { platz: number; spur: number; werte: Record<string, number>; timer: NodeJS.Timeout }>();
  private readonly sende: (f: WerteFeld) => void;
  private readonly jetzt: () => number;
  constructor(sende: (f: WerteFeld) => void, jetzt: () => number) { this.sende = sende; this.jetzt = jetzt; }

  melde(spurId: string, platz: number, spur: number, werte: Record<string, number>): void {
    const o = this.offen.get(spurId);
    if (o) { Object.assign(o.werte, werte); return; }
    const rest = WERTE_EVENT_MS - (this.jetzt() - (this.zuletzt.get(spurId) ?? -Infinity));
    if (rest <= 0) { this.zuletzt.set(spurId, this.jetzt()); this.sende({ platz, spur, werte: { ...werte } }); return; }
    const neu = { platz, spur, werte: { ...werte }, timer: setTimeout(() => {
      this.offen.delete(spurId); this.zuletzt.set(spurId, this.jetzt()); this.sende({ platz, spur, werte: neu.werte });
    }, rest) };
    neu.timer.unref();
    this.offen.set(spurId, neu);
  }

  // a new core generation: nothing pending is true any more
  vergiss(): void { for (const o of this.offen.values()) clearTimeout(o.timer); this.offen.clear(); this.zuletzt.clear(); }
}
