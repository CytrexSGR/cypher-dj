// W28 B3: the "highest fader" hint: a stream fader that ends 3 dB or more above every other stream fader while at least two other streams play. Uses the fader
// values the page server knows (stand.regler); no level read. For a regler ramp and for the last fader target per stream of an arc or track. Never a refusal.
// Plain functions bound to the Oberflaeche with `this`.
import type { Oberflaeche } from '../../server.ts';
import type { Fahrt } from '../../track.ts';
import { ALLE_STROEME, STROM_KANAL, istBkStrom } from '../../../contract/streams.ts';
import { leseMusterStand } from '../../../generator/src/pattern_state.mjs';
import { istStilleText } from './schritte_hints.ts';
import { gleichPfad, rund } from './path_hints.ts';

/** A stream fader must end this far above the next one to be named. */
export const HOECHSTER_ABSTAND_DB = 3;
/** Streams that must play besides the named one. */
export const MIN_ANDERE_SPIELEN = 2;
const MAX_HINWEISE = 3;

/** The fader of a stream as the page server last saw it (dB), or undefined. */
export function faderStand(this: Oberflaeche, strom: number): number | undefined {
  const kanal = STROM_KANAL[strom as keyof typeof STROM_KANAL];
  if (!kanal) return undefined;
  const pfad = `${kanal}/fader`, kern = this.kernPfadVon(pfad);
  const w = this.stand.regler[pfad] ?? (kern !== null ? this.stand.regler[kern] : undefined);
  return typeof w === 'number' && Number.isFinite(w) ? w : undefined;
}

/** The streams whose pattern file holds music now (a stream with a generator that does not live is left out, as in the counter of material age). */
export function spielendeStroeme(this: Oberflaeche): Set<number> {
  return new Set(ALLE_STROEME.filter((st) => (!istBkStrom(st) || this.erzeugerLebt(st)) && !istStilleText(leseMusterStand(this.musterOrdner(st)).text)));
}

/** The stream whose fader this path is (the alias erz/<n>/fader or the row it resolves to), or null. */
export function faderStromVon(this: Oberflaeche, pfad: string): number | null {
  if (!/\/fader$/.test(pfad)) return null;
  const st = this.stromVonZielOffen(pfad);
  return st !== null && STROM_KANAL[st as keyof typeof STROM_KANAL] && gleichPfad(this, pfad, `${STROM_KANAL[st as keyof typeof STROM_KANAL]}/fader`) ? st : null;
}

/**
 * B3: `ziele` = the fader value each named stream ends at (dB); `spielt` = the streams that play then. A stream is named when its end value is at least 3 dB
 * above every other stream fader (the value in `ziele` for a stream named there, else the value the page server knows; unknown ones are left out) and at least two
 * other streams play. At most three hints.
 */
export function hoechsterFaderHinweise(this: Oberflaeche, ziele: ReadonlyMap<number, number>, spielt: ReadonlySet<number>): string[] {
  const aus: string[] = [];
  for (const [strom, ziel] of [...ziele].sort((a, b) => a[0] - b[0])) {
    const andere = [...spielt].filter((n) => n !== strom);
    if (andere.length < MIN_ANDERE_SPIELEN) continue;
    const werte = andere.flatMap((n) => { const w = ziele.get(n) ?? faderStand.call(this, n); return w === undefined ? [] : [{ n, w }]; });
    if (werte.length === 0) continue;
    const naechster = werte.reduce((m, x) => (x.w > m.w ? x : m));
    const abstand = ziel - naechster.w;
    if (abstand < HOECHSTER_ABSTAND_DB - 1e-9) continue;
    aus.push(`stream ${strom} ends as the highest fader at ${rund(ziel)} dB, ${rund(abstand)} dB above the next (stream ${naechster.n} at ${rund(naechster.w)} dB)`);
    if (aus.length >= MAX_HINWEISE) break;
  }
  return aus;
}

/** B3 for an arc or track: the last fader target per stream, and the streams that play when it is over (now, changed by the last pattern move of the arc). */
export function bogenHoechsterHinweise(this: Oberflaeche, fahrten: readonly Fahrt[]): string[] {
  const ziele = new Map<number, number>();
  const geordnet = fahrten.map((f, i) => ({ f, i })).sort((a, b) => a.f.ab_takt - b.f.ab_takt || a.i - b.i);
  for (const { f } of geordnet) {
    if (f.muster !== undefined || typeof f.nach !== 'number') continue;
    const st = faderStromVon.call(this, f.ziel);
    if (st !== null) ziele.set(st, f.nach);
  }
  if (ziele.size === 0) return [];
  const spielt = spielendeStroeme.call(this);
  const letzt = new Map<number, string>();
  for (const { f } of geordnet) {
    const m = /^strom:(\d+)$/.exec(f.ziel);
    if (m && typeof f.muster === 'string') letzt.set(Number(m[1]), f.muster);
  }
  for (const [st, text] of letzt) { if (istStilleText(text)) spielt.delete(st); else spielt.add(st); }
  return hoechsterFaderHinweise.call(this, ziele, spielt);
}
