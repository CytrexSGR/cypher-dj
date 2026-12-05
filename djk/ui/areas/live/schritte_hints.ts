// Wave 26 V3: what a pattern write says about the step map. One check child evaluates the new pattern next to what plays (schritte_route.ts, the pattern is a
// candidate that is already written or about to be) and the findings of V2 that the new pattern takes part in come back as hints, most urgent first. Never a
// refusal and never a failure of the write: when the map cannot be taken the write simply carries no wave-26 hint.
import { Oberflaeche } from '../../server.ts';
import { schritteKarte, stromIstKit } from './schritte_route.ts';
import { taubHinweise, type MusterFakten } from './strudel_hints.ts';
import { befundeVon, befundHinweise } from './schritte_befunde.ts';
import type { Karte } from './schritte.ts';

/** At most this many hints of wave 26 in one answer; the hints of wave 25 and the Strudel warnings come before them and are not counted. */
export const MAX_HINWEISE_W26 = 3;
export const istStilleText = (text: string): boolean => text.trim() === '' || text.trim() === 'silence';

/** The hints on deaf fields (V5) for the kind of stream the pattern goes to: the fields the check found, for an instrument stream or for a kit stream. */
export function taubHinweiseVon(this: Oberflaeche, strom: number, fakten: MusterFakten | null | undefined): string[] {
  const felder = fakten?.taub?.[stromIstKit.call(this, strom) ? 'kit' : 'midi'] ?? [];
  return felder.length > 0 ? taubHinweise(felder).slice(0, MAX_HINWEISE_W26) : [];
}

/** The wave-26 hints of one stream for a map: the findings its pattern takes part in, after the `vorab` hints (deaf fields); all together at most `max`. */
export function hinweiseFuerStrom(karte: Karte, strom: number, vorab: string[] = [], max: number = MAX_HINWEISE_W26): string[] {
  return [...vorab, ...befundHinweise(befundeVon(karte, { strom }), max - vorab.length)].slice(0, max);
}

/**
 * The hints of the patterns `kandidaten` (stream, text) for the step map taken with all of them in place, per stream. A stream that plays silence, and a stream
 * in `ausgelassen` (wave 25 already says it cannot sound the pattern), gets none. When nothing is left to ask, no child is spawned.
 */
export async function schreibHinweise(this: Oberflaeche, kandidaten: { strom: number; text: string; fakten?: MusterFakten | null }[], ausgelassen: ReadonlySet<number> = new Set()): Promise<Map<number, string[]>> {
  const aus = new Map<number, string[]>();
  const fragen = kandidaten.filter((k) => !istStilleText(k.text) && !ausgelassen.has(k.strom));
  if (fragen.length === 0) return aus;
  const vorab = new Map(fragen.map((k) => [k.strom, taubHinweiseVon.call(this, k.strom, k.fakten)]));
  for (const k of fragen) aus.set(k.strom, vorab.get(k.strom)!);   // what is known without the map stays when the map cannot be taken
  try {
    const r = await schritteKarte.call(this, { takte: 1, kandidaten });
    if ('code' in r) return aus;
    for (const k of fragen) aus.set(k.strom, hinweiseFuerStrom(r.karte, k.strom, vorab.get(k.strom)));
  } catch { /* the write has happened: a failing map is no reason to fail it */ }
  return aus;
}
