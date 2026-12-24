// Learn page targets, riser sampler (plan 2026-12-19-riser-sampler, task 7): the page-server part of
//   modul/<A-D>/riser/pad/<1-16>   a pad of a riser block of the loop player (art taste): the press plays it (POST /riser/spielen), the release is ignored
//   modul/<A-D>/riser/<key>        one of the seven settings of the riser (art absolut): the CC value 0..127 sets it
// The core knows both as page targets of the prefix `modul/` (mapping.cpp, section 7.2): it runs nothing and reports the press or CC as /e/seitenziel.
// The letter once named the place that held the riser deck. The loop player sits on no such place, so the riser area maps the letter to a block of tracks
// (RiserBereich.blockFor: the takeover of the stored targets, whose text does not change). No block with riser pads is a target without effect.
// A knob value is a step of one gesture: the values of a run (less than RUHE_MS apart) are ONE settings change at rest, with the last value, so a turn does
// not write the sidecar and queue renders for every step. Nothing here throws out of the event hook: a refusal is a result.
import { RISER_ARTEN, RISER_CHARAKTERE, RISER_GEFUEHLE, RISER_RASTER } from '../../riser/model.ts';
import type { Ergebnis, Rueckgabe } from './recording.ts';

export const RISER_RUHE_MS = 600;   // a gesture ends after this long without a value

/** The seven settings and how a CC value 0..127 becomes the value: a continuous one is cc/127,
 *  a stepped one round(cc/127 * (steps - 1)) of its list, the switch is on from 64. */
const LISTEN: Record<string, readonly string[]> = { art: RISER_ARTEN, charakter: RISER_CHARAKTERE, raster: RISER_RASTER, gefuehl: RISER_GEFUEHLE };
export const RISER_REGLER: readonly string[] = ['menge', 'art', 'charakter', 'bewegung', 'raster', 'gefuehl', 'mix'];
export const RISER_PADS = 16;

/** Anything under `modul/<A-D>/riser/`: the forwarder gives it to this module (an unknown key is then a target without effect, logged once a minute). */
export const RISER_PRAEFIX = /^modul\/[A-D]\/riser\//;
const FORM = /^modul\/([A-D])\/riser\/(?:pad\/([1-9]|1[0-6])|(menge|art|charakter|bewegung|raster|gefuehl|mix))$/;

export interface RiserLernziel { slot: 'A' | 'B' | 'C' | 'D'; pad: number | null; schluessel: string | null }

/** The place and the pad or setting of a riser learn target, or null for any other path (a pad outside 1..16, an unknown key). */
export function riserLernziel(p: unknown): RiserLernziel | null {
  if (typeof p !== 'string') return null;
  const m = FORM.exec(p);
  if (!m) return null;
  return { slot: m[1] as RiserLernziel['slot'], pad: m[2] === undefined ? null : Number(m[2]), schluessel: m[3] ?? null };
}

const WORT: Record<string, string> = { menge: 'Amount', art: 'Kind', charakter: 'Character', bewegung: 'Motion', raster: 'Grid', gefuehl: 'Feel', mix: 'Mix' };
/** What a person reads for a riser target ("Riser pad 3, module A", "Riser Amount, module A"), or null for any other path. */
export function riserName(p: unknown): string | null {
  const z = riserLernziel(p);
  if (!z) return null;
  return `Riser ${z.pad !== null ? `pad ${z.pad}` : WORT[z.schluessel!]}, module ${z.slot}`;
}

/** The value of a setting for a CC value (0..127). */
export function riserWert(schluessel: string, cc: number): number | boolean | string {
  const w = Math.min(127, Math.max(0, Math.round(cc)));
  if (schluessel === 'menge' || schluessel === 'mix') return w / 127;
  if (schluessel === 'bewegung') return w >= 64;
  const liste = LISTEN[schluessel]!;
  return liste[Math.round(w / 127 * (liste.length - 1))]!;
}

/** The riser area as this module needs it (RiserBereich implements it). The routes answer a code >= 400 for a refusal; a throw is handled as one too. */
export interface RiserZugang {
  /** The first track of the riser block the letter of a target means, null when no block holds riser pads. */
  blockFor(slot: string): number | null;
  spielen(d: Record<string, unknown>, quelle: 'andreas'): Promise<Rueckgabe>;
  einstellen(d: Record<string, unknown>, quelle: 'andreas'): Promise<Rueckgabe>;
}
export interface RiserLernOptionen {
  zugang: () => RiserZugang | undefined;
  /** Called once per press, and once per gesture when it has ended, with what became of it. */
  fertig: (ziel: string, e: Ergebnis) => void;
  ruheMs?: number;
}

interface Griff { wert: number; timer: ReturnType<typeof setTimeout> }

export class RiserLernen {
  private readonly o: RiserLernOptionen;
  private readonly griffe = new Map<string, Griff>();
  private readonly offen = new Set<Promise<void>>();
  constructor(o: RiserLernOptionen) { this.o = o; }

  /** A press or a CC value on a riser target. Without a riser area nothing happens (a bare forwarder). */
  behandle(ziel: string, wert: number): void {
    const z = this.o.zugang();
    if (!z) return;
    const t = riserLernziel(ziel);
    if (!t || !Number.isFinite(wert)) { this.o.fertig(ziel, { stand: 'ohne_wirkung', grund: 'unbekanntes_ziel' }); return; }
    if (t.pad !== null) { if (wert === 1) this.verfolge(this.druck(z, ziel, t)); return; }   // a release (or anything but a press) is ignored
    // the first value of a gesture decides whether there is a riser block; the following values of the same gesture just move it
    const alt = this.griffe.get(ziel);
    if (!alt && z.blockFor(t.slot) === null) { this.o.fertig(ziel, { stand: 'ohne_wirkung', grund: 'kein_riser' }); return; }
    if (alt) clearTimeout(alt.timer);
    const g: Griff = { wert, timer: setTimeout(() => {
      this.griffe.delete(ziel);
      this.verfolge(this.ende(ziel, t, g.wert));
    }, this.o.ruheMs ?? RISER_RUHE_MS) };
    this.griffe.set(ziel, g);
  }

  /** Resolves when every press and every ended gesture so far has run (tests). */
  leer(): Promise<void> { return Promise.all([...this.offen]).then(() => undefined); }

  /** Ends every gesture at once (shutdown, tests): the last value of each is written now. */
  spuele(): void {
    for (const [ziel, g] of [...this.griffe]) {
      clearTimeout(g.timer);
      this.griffe.delete(ziel);
      const t = riserLernziel(ziel);
      if (t) this.verfolge(this.ende(ziel, t, g.wert));
    }
  }

  private verfolge(p: Promise<void>): void { this.offen.add(p); void p.finally(() => this.offen.delete(p)); }

  private async druck(z: RiserZugang, ziel: string, t: RiserLernziel): Promise<void> {
    const track = z.blockFor(t.slot);
    if (track === null) { this.o.fertig(ziel, { stand: 'ohne_wirkung', grund: 'kein_riser' }); return; }
    this.o.fertig(ziel, await ruf(() => z.spielen({ track, pad: t.pad }, 'andreas')));
  }

  private async ende(ziel: string, t: RiserLernziel, cc: number): Promise<void> {
    const z = this.o.zugang();
    if (!z) return;
    const track = z.blockFor(t.slot);
    if (track === null) { this.o.fertig(ziel, { stand: 'ohne_wirkung', grund: 'kein_riser' }); return; }
    this.o.fertig(ziel, await ruf(() => z.einstellen({ track, [t.schluessel!]: riserWert(t.schluessel!, cc) }, 'andreas')));
  }
}

/** A route call as a result: an answer with code >= 400 or a throw is a refusal, anything else was carried out. */
async function ruf(f: () => Promise<Rueckgabe>): Promise<Exclude<Ergebnis, { stand: 'ohne_wirkung' }>> {
  try {
    const r = await f();
    if (r.code < 400) return { stand: 'ausgefuehrt' };
    const j = r.j as { grund?: unknown; fehler?: unknown } | null;
    return { stand: 'abgelehnt', code: r.code, fehler: String(j?.grund ?? j?.fehler ?? 'unbekannt') };
  } catch (e) {
    return { stand: 'abgelehnt', code: 500, fehler: (e as Error)?.message ?? String(e) };
  }
}
