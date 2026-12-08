// Wave 26 V3: what a pattern write says about the step map. One check child evaluates the new pattern next to what plays (schritte_route.ts, the pattern is a
// candidate that is already written or about to be) and the findings of V2 that the new pattern takes part in come back as hints, most urgent first. Never a
// refusal and never a failure of the write: when the map cannot be taken the write simply carries no wave-26 hint.
import { Oberflaeche } from '../../server.ts';
import { schritteKarte, stromIstKit } from './schritte_route.ts';
import { taubHinweise, felderHinweise, type MusterFakten } from './strudel_hints.ts';
import { leseFelder } from './fields.ts';
import { befundeVon, befundHinweise } from './schritte_befunde.ts';
import type { Karte } from './schritte.ts';
// @ts-expect-error pure .mjs without types (djk/generator)
import { pruefeFelder, rolleVon } from '../../../generator/src/fields_table.mjs';

/** At most this many hints of wave 26 in one answer; the hints of wave 25 and the Strudel warnings come before them and are not counted. */
export const MAX_HINWEISE_W26 = 3;
export const istStilleText = (text: string): boolean => text.trim() === '' || text.trim() === 'silence';

/** A name of the role namespace of fields_table.mjs (role, alias, k<n>, surge.<param>): the table can say something about it, so it is not simply deaf. */
const imRollenRaum = (f: string): boolean => rolleVon(f) !== null || /^k\d+$/.test(f) || f.startsWith('surge.');

/**
 * The hints on fields that do nothing on a stream (V5, spec regler-ueberall §6) for the kind of stream the pattern goes to. The check child does not know the
 * instrument of the stream; the page server does (felder.json of the stream folder). On an instrument stream the names of the role namespace go through
 * pruefeFelder against that table: a field the table answers is no hint (the generator carries it), one it does not gets its own sentence (no such knob, with the
 * roles the instrument has and the closest name; or a hint that the knob was measured inaudible, which is no refusal). Other names are deaf as before.
 * A kit stream: role controls only an instrument has say so (nur_instrument). Without a felder.json the table is built in memory from the instrument of the stream; with no instrument known (keins) every unknown name is deaf.
 */
export function taubHinweiseVon(this: Oberflaeche, strom: number, fakten: MusterFakten | null | undefined): string[] {
  const kit = stromIstKit.call(this, strom);
  const namen = fakten?.taub?.[kit ? 'kit' : 'midi'] ?? [];
  // no felder.json yet (the folder never held a pattern): the table the write would publish first, built in memory from the same instrument source
  const tabelle = kit ? null : (leseFelder(this.musterOrdner(strom)) ?? this.felderDatei.tabelleFuer(strom));
  const art = tabelle?.instrument.art;
  if (!kit && art !== 'graph' && art !== 'surge') return namen.length > 0 ? taubHinweise(namen).slice(0, MAX_HINWEISE_W26) : [];
  const befunde = pruefeFelder(kit ? namen : namen.filter(imRollenRaum), tabelle, kit ? 'kit' : art) as Parameters<typeof felderHinweise>[0];
  const benannt = new Set(kit ? befunde.map((b) => b.feld) : namen.filter(imRollenRaum));   // the table has said what it has to say about these
  const rest = namen.filter((f) => !benannt.has(f));
  return [...felderHinweise(befunde), ...taubHinweise(rest)].slice(0, MAX_HINWEISE_W26);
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
