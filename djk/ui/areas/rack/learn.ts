// The MIDI learn of the drum rack (plan 2026-12-16 W1-F): the page-server side of the targets of lernziel.ts. The core reports a CC on `strom/<n>/rack/<key>` as
// /e/seitenziel (art absolut, the value 0..127); areas/lernziele hands it here as Andreas' hand.
//   - The SELECTED pad of a stream lives here (the rack view posts it, POST /rack/auswahl; the pad target of a knob moves it). Without one the lowest pad plays that role.
//     A pad HIT of a controller selects too, but not while a learned knob of the stream moved in the last HALTE_MS: whoever turns a knob and drums along keeps
//     changing the pad the movement began on. A click of the player always selects at once. The view may also pick an empty cell: then no pad is selected and the
//     knobs write nothing.
//   - A knob value becomes a pad edit (the same function as POST /rack/pad_einstellen). Edits are throttled (one write per THROTTLE_MS, the latest value always lands
//     after it) and a gesture, a run of values with less than RUHE_MS between them on one pad and key, is ONE undo step: the first write keeps its step (the state
//     before the gesture), every later write of the gesture leaves no step of its own.
// Edits run one after the other (a promise chain), a refused write is logged and never thrown out of the event hook.
import { einstellKoerper, knopfDef } from '../../public/rack/rack_model.js';
import { RACK_PAD, rackLernziel } from './lernziel.ts';

export const THROTTLE_MS = 250;   // at most one kit.json write per gesture and this long
export const RUHE_MS = 600;       // a gesture ends after this long without a value
export const HALTE_MS = 1500;     // a pad hit does not move the selection this long after a learned knob moved

export interface LernUhr { jetzt(): number; setzen(f: () => void, ms: number): unknown; loeschen(h: unknown): void }
export interface RackLernOptionen {
  /** The occupied notes of the stream's kit, ascending; null or empty without a kit. */
  noten: (strom: number) => readonly number[] | null;
  /** One pad edit: the body of POST /rack/pad_einstellen (key, null removes it); `ohneSchritt`: it leaves no undo step of its own. */
  stelle: (strom: number, note: number, koerper: Record<string, unknown>, ohneSchritt: boolean) => Promise<unknown>;
  log: (zeile: Record<string, unknown>) => void;
  uhr?: LernUhr;
}

interface Griff { zuletzt: number; gesendet: number; letzter: number | null; wartend: number | null; timer: unknown; ersterOk: boolean }

const echteUhr: LernUhr = { jetzt: () => Date.now(), setzen: (f, ms) => setTimeout(f, ms), loeschen: (h) => clearTimeout(h as NodeJS.Timeout) };

export class RackLernen {
  private readonly o: RackLernOptionen;
  private readonly uhr: LernUhr;
  private readonly gewaehlt = new Map<number, number>();
  private readonly aufLeer = new Set<number>();   // streams whose pick was an empty cell: `gewaehlt` holds its note
  private readonly griffe = new Map<string, Griff>();
  private readonly bewegt = new Map<number, number>();   // when a learned knob of the stream moved last
  private kette: Promise<void> = Promise.resolve();
  constructor(o: RackLernOptionen) { this.o = o; this.uhr = o.uhr ?? echteUhr; }

  /** The pad the rack view or a pad knob selected on the stream, null when none was picked (or the kit lost it). */
  auswahl(strom: number): number | null {
    const n = this.gewaehlt.get(strom);
    return n !== undefined && (this.o.noten(strom) ?? []).includes(n) ? n : null;
  }

  /** The empty cell that is picked on the stream, null when the pick is a pad (or the cell got a sound since). */
  private leereZelle(strom: number): number | null {
    const n = this.gewaehlt.get(strom);
    return n !== undefined && this.aufLeer.has(strom) && !(this.o.noten(strom) ?? []).includes(n) ? n : null;
  }

  /** Selects a pad; false when the kit has no such note. `leer`: the view picked an empty cell, which any note of a stream with a kit may be. */
  waehle(strom: number, note: number, leer = false): boolean {
    const noten = this.o.noten(strom) ?? [];
    if (!noten.includes(note) && !(leer && noten.length > 0)) return false;
    if (this.gewaehlt.get(strom) !== note) this.beendeGriffe(strom);
    this.gewaehlt.set(strom, note);
    if (leer) this.aufLeer.add(strom); else this.aufLeer.delete(strom);
    return true;
  }

  /** A pad hit of a controller. Selects the pad unless a learned knob moved just now; the answer is the pad (or empty cell) that is selected then, null when the kit
   *  has no such note. */
  schlage(strom: number, note: number): number | null {
    const noten = this.o.noten(strom) ?? [];
    if (!noten.includes(note)) return null;
    if (this.uhr.jetzt() - (this.bewegt.get(strom) ?? Number.NEGATIVE_INFINITY) < HALTE_MS) return this.leereZelle(strom) ?? this.auswahl(strom) ?? noten[0]!;
    this.waehle(strom, note);
    return note;
  }

  /** A CC value (0..127) on a rack target. false: not a rack target, no kit or pad, or a value that is no number. */
  greife(ziel: string, wert: number): boolean {
    const z = rackLernziel(ziel);
    if (!z || !Number.isFinite(wert)) return false;
    const w = Math.min(127, Math.max(0, Math.round(wert)));
    const noten = this.o.noten(z.strom) ?? [];
    if (noten.length === 0) return false;
    this.bewegt.set(z.strom, this.uhr.jetzt());
    if (z.schluessel === RACK_PAD) return this.waehle(z.strom, noten[Math.round(w / 127 * (noten.length - 1))]!);
    if (this.leereZelle(z.strom) !== null) return false;   // the view shows an empty cell: no other pad gets the value
    const note = this.auswahl(z.strom) ?? noten[0]!;
    const def = knopfDef(z.schluessel);
    if (!def) return false;
    const schluessel = `${z.strom}/${note}/${z.schluessel}`;
    const jetzt = this.uhr.jetzt();
    let g = this.griffe.get(schluessel);
    if (!g || jetzt - g.zuletzt >= RUHE_MS) {
      if (g?.timer !== undefined) this.uhr.loeschen(g.timer);
      g = { zuletzt: jetzt, gesendet: Number.NEGATIVE_INFINITY, letzter: null, wartend: null, timer: undefined, ersterOk: false };
      this.griffe.set(schluessel, g);
    }
    g.zuletzt = jetzt;
    if (w === (g.wartend ?? g.letzter)) return true;   // the same value again: nothing to write
    const warte = THROTTLE_MS - (jetzt - g.gesendet);
    if (warte <= 0) { this.sende(z.strom, note, def, w, g); return true; }
    g.wartend = w;
    if (g.timer === undefined) {
      g.timer = this.uhr.setzen(() => {
        g!.timer = undefined;
        const v = g!.wartend;
        g!.wartend = null;
        if (v !== null) this.sende(z.strom, note, def, v, g!);
      }, warte);
    }
    return true;
  }

  /** Resolves when every write queued so far has run (tests, shutdown). */
  leer(): Promise<void> { return this.kette; }

  private beendeGriffe(strom: number): void {
    for (const k of [...this.griffe.keys()]) if (k.startsWith(`${strom}/`)) this.griffe.delete(k);   // a write still waiting for its timer lands on its own pad all the same
  }

  private sende(strom: number, note: number, def: unknown, w: number, g: Griff): void {
    g.gesendet = this.uhr.jetzt();
    g.letzter = w;
    const koerper = einstellKoerper(def, strom, note, w / 127) as Record<string, unknown>;
    delete koerper.strom;
    delete koerper.note;
    this.kette = this.kette.then(async () => {
      try {
        await this.o.stelle(strom, note, koerper, g.ersterOk);
        g.ersterOk = true;
      } catch (e) {
        this.o.log({ typ: 'rack_lernen_fehler', strom, note, fehler: (e as Error)?.message ?? String(e) });
      }
    });
  }
}
