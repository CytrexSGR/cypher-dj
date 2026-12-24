// Learn page targets, live recorder (plan 2026-12-16-live-einspielen, S6): the page-server part of `aufnahme/<aktion>`.
// The kern reports the press of a learned key as /e/seitenziel (the loader takes six names, K3); here a press runs the same routes as the controls of the
// housings (POST /maschine/aufnahme, /aufnahme_quant, /aufnahme_zurueck), as Andreas' hand, against ONE unit: the unit the keys follow (or the one that holds
// an open take, see MaschinenBereich.aufnahmeEinheit). Nothing here owns state: what REC, the raster, the start mode and the click are now is read from the
// machine area at every press, so a press on the key and a click on the screen cannot disagree.
//
//   rec           the unit in front holds a take: end it (that unit only); else arm it (mode overdub, the start mode of the setting)
//   rec_alle      any unit of the machine holds a take: end all; else arm all (a TAKT-16 machine or a free box; any other machine: the route refuses)
//   undo          UNDO PASS of the unit
//   quant_weiter  the next raster of ZELLE, OFF, 1/4, 1/8, 1/8T, 1/16, 1/16T, 1/32 that the playing cell can carry (a raster that is too fine is skipped)
//   start_weiter  the next start mode of SOFORT, LOOP, VORZ that is possible now (LOOP and VORZ need a playing cell; they are skipped while nothing plays on the unit).
//                 While a take is open it does nothing: a new start mode would move the start gate of the take in flight and could drop what is being played.
//   klick         the continuous click on or off
// The presses are carried out one after the other (one chain), so a double press toggles twice and never reads a state that is still changing.
import { RASTER_IDS } from '../../project/einspiel.ts';
import type { PlatzNr } from '../live/machine_arg.ts';

export type AufnahmeAktion = 'rec' | 'rec_alle' | 'undo' | 'quant_weiter' | 'start_weiter' | 'klick';
export const START_FOLGE: readonly string[] = ['sofort', 'loop', 'vorz'];

/** What the machine area says about the unit a press acts on. */
export interface AufnahmeEinheit {
  platz: PlatzNr; nr: number; spur_id: string;
  typ: string;                       // the machine type (takt16, frei, rb338, lowline, rawline ...)
  offen: boolean;                    // this unit holds an open take
  spielt: boolean;                   // a cell of this unit plays now
  maschineOffen: boolean;            // any unit of its machine holds an open take
  einspiel: { quant: { raster: string }; start: string; klick: boolean };
}
export type Rueckgabe = { code: number; j: unknown };
/** The machine area as this module needs it (MaschinenBereich implements it). The routes throw a ProjFehler for a refusal or answer a code >= 400; both are handled. */
export interface AufnahmeZugang {
  aufnahmeEinheit(): AufnahmeEinheit | null;
  aufnahme(d: Record<string, unknown>, quelle: 'andreas'): Promise<Rueckgabe>;
  aufnahmeQuant(d: Record<string, unknown>, quelle: 'andreas'): Promise<Rueckgabe>;
  aufnahmeZurueck(d: Record<string, unknown>, quelle: 'andreas'): Promise<Rueckgabe>;
}
export type Ergebnis =
  | { stand: 'ausgefuehrt' }
  | { stand: 'ohne_wirkung'; grund: string }
  | { stand: 'abgelehnt'; code: number; fehler: string };

/** A refusal as a result: an answer with code >= 400, or a thrown ProjFehler (a number `code` and a text `fehler`). Anything else is a real error and goes on throwing. */
async function ruf(f: () => Promise<Rueckgabe>): Promise<Exclude<Ergebnis, { stand: 'ohne_wirkung' }>> {
  try {
    const r = await f();
    if (r.code < 400) return { stand: 'ausgefuehrt' };
    return { stand: 'abgelehnt', code: r.code, fehler: String((r.j as { fehler?: unknown } | null)?.fehler ?? 'unbekannt') };
  } catch (e) {
    const x = e as { code?: unknown; fehler?: unknown };
    if (typeof x?.code === 'number' && typeof x.fehler === 'string') return { stand: 'abgelehnt', code: x.code, fehler: x.fehler };
    throw e;
  }
}

/** The values after `jetzt` in the cycle `folge`, starting with the next one and ending with `jetzt` itself (an unknown `jetzt` starts at the first). */
export function folgend(folge: readonly string[], jetzt: string): string[] {
  const i = folge.indexOf(jetzt);
  return [...folge.slice(i + 1), ...folge.slice(0, i + 1)];
}

export class AufnahmeAktionen {
  private readonly zugang: () => AufnahmeZugang | undefined;
  private kette: Promise<unknown> = Promise.resolve();
  constructor(zugang: () => AufnahmeZugang | undefined) { this.zugang = zugang; }

  /** True when the name is one of the six actions. */
  static kennt(a: string): a is AufnahmeAktion { return ['rec', 'rec_alle', 'undo', 'quant_weiter', 'start_weiter', 'klick'].includes(a); }

  /** Runs one press after the earlier ones; resolves with what came of it. Rejects only on a real error (a throw that is no refusal). */
  fuehreAus(aktion: string): Promise<Ergebnis | null> {
    const z = this.zugang();
    if (!z || !AufnahmeAktionen.kennt(aktion)) return Promise.resolve(null);
    const dran = this.kette.then(() => this.lauf(z, aktion));
    this.kette = dran.catch(() => undefined);
    return dran;
  }

  private async lauf(z: AufnahmeZugang, aktion: AufnahmeAktion): Promise<Ergebnis> {
    const e = z.aufnahmeEinheit();
    if (!e) return { stand: 'ohne_wirkung', grund: 'no machine unit in front' };
    const ziel = { platz: e.platz, spur: e.nr };
    switch (aktion) {
      case 'rec': return ruf(() => z.aufnahme({ ...ziel, an: !e.offen }, 'andreas'));
      case 'rec_alle': return ruf(() => z.aufnahme({ ...ziel, an: !e.maschineOffen, alle: true }, 'andreas'));
      case 'undo': return ruf(() => z.aufnahmeZurueck(ziel, 'andreas'));
      case 'klick': return ruf(() => z.aufnahmeQuant({ ...ziel, klick: !e.einspiel.klick }, 'andreas'));
      case 'quant_weiter': return this.naechste(z, e, RASTER_IDS, e.einspiel.quant.raster, 'raster', 'raster_nicht_tragbar');
      case 'start_weiter': return e.offen ? { stand: 'ohne_wirkung', grund: 'a take is open: the start mode changes when it ends' }
        : this.naechste(z, e, e.spielt ? START_FOLGE : START_FOLGE.slice(0, 1), e.einspiel.start, 'start', 'kein_muster_laeuft');
    }
  }

  // The next value of a cycle that the machine area accepts: a value it refuses with `uebersprungen` (a raster the cell cannot carry, a start mode with nothing
  // playing) is passed over, any other refusal ends the press. When only the current value is left there is nothing to step to.
  private async naechste(z: AufnahmeZugang, e: AufnahmeEinheit, folge: readonly string[], jetzt: string, feld: 'raster' | 'start', uebersprungen: string): Promise<Ergebnis> {
    const kandidaten = folgend(folge, jetzt);
    for (const k of kandidaten) {
      if (k === jetzt) return { stand: 'ohne_wirkung', grund: `no other ${feld} possible now` };
      const r = await ruf(() => z.aufnahmeQuant({ platz: e.platz, spur: e.nr, [feld]: k }, 'andreas'));
      if (r.stand === 'ausgefuehrt' || r.fehler !== uebersprungen) return r;
    }
    return { stand: 'ohne_wirkung', grund: `no other ${feld} possible now` };
  }
}
