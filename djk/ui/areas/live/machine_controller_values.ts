// What a controller asks of a machine track (S4 of the controller focus): the sounding value of a knob and a hand write like a housing knob.
// Split out of machine.ts (MaschinenBereich builds it with its own state as the host).
import type { Projekt, Spur } from '../../project/model.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import { maschineAm } from './machine_am.ts';
import type { PlatzNr } from './machine_arg.ts';
import { pultPlaceNumbers } from '../../../contract/pult.ts';
import type { Spiegel } from './machine_run.ts';
import { klingenderWert, type MaschinenWerte, type WerteKarte } from './machine_values.ts';
import { startwerteVon } from '../../graph_startwerte.ts';

type Quelle = 'andreas' | 'cypher';
const PLAETZE = pultPlaceNumbers;

export interface MaschinenWerteHost {
  projekt(): Projekt | undefined;                 // the open project
  bereich(): string;                              // the key of the knob map (slug of the open project)
  werte: WerteKarte;
  spiegel(id: string): Spiegel | undefined;
  live(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort>;   // the same route as POST /maschine/live
  log(o: Record<string, unknown>): void;
  zeige(platz: PlatzNr, nr: number, s: Spur, werte: Record<string, number>): void;   // the event {platz, spur, werte} of the knob display
  startwerte?(graph: string): number[] | null;    // absent = graph_startwerte.ts
  gehoert(platz: PlatzNr, nr: number, s: Spur, werte: Record<string, number>): void;   // a grip that sounds through its core row (set journal)
  beiHand?(platz: PlatzNr, nr: number, key: string, wert: number): void;   // a knob write that is not an automation track's own (machine.ts)
}

// the machine of the open project that holds the track: its place, its 1-based unit number, the track
function maschinenSpur(h: MaschinenWerteHost, spurId: string): { platz: PlatzNr; nr: number; s: Spur; e: NonNullable<ReturnType<typeof maschineAm>> } | null {
  const p = h.projekt();
  if (!p) return null;
  for (const platz of PLAETZE) {
    const e = maschineAm(p, platz);
    const i = e ? e.spuren.findIndex((s) => s.id === spurId) : -1;
    if (e && i >= 0) return { platz, nr: i + 1, s: e.spuren[i], e };
  }
  return null;
}

// where the graph of a bk track starts a knob (panel default, else the graph's own value, else 0.5); undefined for an rb track or an unknown graph
function startwert(h: MaschinenWerteHost, s: Spur, key: string): number | undefined {
  const m = /^k([1-9][0-9]?)$/.exec(key);
  const g = s.geraet;
  if (!m || !g || g.art !== 'intern' || g.name !== 'bk' || typeof g.graph !== 'string') return undefined;
  return (h.startwerte ?? startwerteVon)(g.graph)?.[Number(m[1]) - 1];
}

export function maschinenWerteFuer(h: MaschinenWerteHost): MaschinenWerte {
  return {
    istMaschinenSpur: (id) => maschinenSpur(h, id) !== null,
    klingenderWert: (id, key, ohneHand = false) => {
      const x = maschinenSpur(h, id);
      if (!x) return undefined;
      const w = klingenderWert(h.werte, h.bereich(), x.s, key, h.spiegel(id)?.zelle ?? 0, x.e.m.perform, ohneHand);
      return w ?? startwert(h, x.s, key);   // nothing sounds from a hand, a kit or the device: the knob stands where its graph starts (as the housing draws it)
    },
    zeigeHand: (id, key, wert) => {
      const x = maschinenSpur(h, id);
      if (!x) return;
      h.werte.setzeHand(h.bereich(), x.s, key, wert);
      h.zeige(x.platz, x.nr, x.s, { [key]: wert });
      h.gehoert(x.platz, x.nr, x.s, { [key]: wert });
    },
    griff: (id, key, wert) => {
      const x = maschinenSpur(h, id);
      if (!x) return;
      h.werte.rampe(h.bereich(), x.s, key, undefined);   // counts the knob on: the steps of a running ramp are refused from here
      h.beiHand?.(x.platz, x.nr, key, wert);
    },
    vergissHand: (id, key) => {
      const x = maschinenSpur(h, id);
      if (!x || h.werte.handWert(h.bereich(), x.s, key) === undefined) return;
      h.werte.loescheHand(h.bereich(), x.s, key);
      const w = klingenderWert(h.werte, h.bereich(), x.s, key, h.spiegel(id)?.zelle ?? 0, x.e.m.perform);
      if (w !== undefined) h.zeige(x.platz, x.nr, x.s, { [key]: w });   // the display goes back to what sounds
    },
    bearbeiteteZelle: (id) => {
      if (!maschinenSpur(h, id)) return undefined;
      const sp = h.spiegel(id);
      return sp && sp.wartend > 0 ? sp.wartend : sp && sp.zelle > 0 ? sp.zelle : 0;
    },
    // a hand value on a machine knob, as a housing knob sends it (the core value, the live map, the event); no project write
    schreibeHand: async (id, key, wert, quelle = 'andreas') => {
      const x = maschinenSpur(h, id);
      if (!x) return false;
      try { await h.live({ platz: x.platz, spur: x.nr, param: key, wert }, quelle); return true; } catch (e) {
        if (!(e instanceof ProjFehler)) throw e;
        h.log({ typ: 'controller_hand_abgelehnt', spur: id, param: key, grund: e.fehler });
        return false;
      }
    },
  };
}
