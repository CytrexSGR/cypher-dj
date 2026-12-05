// Wave 25 S1: a pattern write says, at the moment of the call, that the stream cannot sound the pattern and what to do. A stream sounds through its own
// instrument: streams 5, 6, 7, 9 and 10 only through a Baukasten graph (nothing without one), stream 2 and 3 through their Surge or Cypher synth or a graph
// (notes), stream 1 through its kit (s(...)). The facts of the pattern come from the evaluation (generator/src/pattern_fakten.mjs), never from the text.
import { istBkStrom, kanalVonStrom } from '../../../contract/streams.ts';

/** taub (wave 26 V5): the fields of the pattern that do nothing on a stream, for an instrument stream (midi) and for a kit stream; a kind is only there when it has some. */
export type MusterFakten = { ereignisse: number; mit_ton: number; klaenge: string[]; taub?: { midi?: string[]; kit?: string[] } };
/** instrument: the instrument graph on the stream's channel; effekt: the effect graph (bk insert) of its strom track; noten: status.json `noten` of the erzeuger. */
export type StromZustand = { instrument: string | null; effekt: string | null; noten: string | null };

/** The facts line `djk-muster: fakten: {json}` of the check child's stdout, or null (no line, no JSON, wrong shape). */
export function faktenAusAusgabe(aus: string): MusterFakten | null {
  const m = /^djk-muster: fakten: (.*)$/m.exec(aus);
  if (!m) return null;
  try { return faktenForm(JSON.parse(m[1])); } catch { return null; }
}
/** The fingerprint line `djk-muster: inhalt: <hex>` of the check child (what the pattern plays, pattern_inhalt.mjs), or null. */
export function inhaltAusAusgabe(aus: string): string | null {
  const m = /^djk-muster: inhalt: ([0-9a-f]{8,64})$/m.exec(aus);
  return m ? m[1] : null;
}
export function faktenForm(j: unknown): MusterFakten | null {
  const f = j as Partial<MusterFakten> | null;
  if (!f || typeof f !== 'object' || !Number.isInteger(f.ereignisse) || !Number.isInteger(f.mit_ton) || !Array.isArray(f.klaenge)) return null;
  const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string') : []);
  const t = f.taub as { midi?: unknown; kit?: unknown } | undefined;
  const taub = t && typeof t === 'object' ? { ...(strings(t.midi).length > 0 ? { midi: strings(t.midi) } : {}), ...(strings(t.kit).length > 0 ? { kit: strings(t.kit) } : {}) } : {};
  return { ereignisse: f.ereignisse as number, mit_ton: f.mit_ton as number, klaenge: f.klaenge.filter((x): x is string => typeof x === 'string'), ...(taub.midi || taub.kit ? { taub } : {}) };
}

/**
 * Wave 26 V5: the hints for fields that do nothing on a stream (the same rule that fills status.taub, but said at the write, before the first bar has played).
 * The note length fields get their own sentence (they were the case of the session); every other field one sentence together. At most two hints.
 */
export function taubHinweise(felder: readonly string[]): string[] {
  const laenge = felder.filter((f) => f === 'clip' || f === 'legato');
  const rest = felder.filter((f) => f !== 'clip' && f !== 'legato');
  const aus: string[] = [];
  if (laenge.length > 0) aus.push(`${laenge.join(', ')} ${laenge.length === 1 ? 'has' : 'have'} no effect on a stream: short notes come from the grid, write 16ths with rests.`);
  if (rest.length > 0) {
    const sie = rest.length === 1 ? 'it' : 'them';
    aus.push(`${rest.slice(0, 4).join(', ')}${rest.length > 4 ? ', ...' : ''} ${rest.length === 1 ? 'has' : 'have'} no effect on a stream: the stream generator does not carry ${sie} into the core `
      + `(studio lists ${sie} under taub). Put filters and reverb on the instrument graph or an effect insert instead.`);
  }
  return aus;
}

/** The hints of one write: [] when the stream can sound the pattern, when the pattern has no events (silence) or when the facts are unknown. */
export function stromHinweise(strom: number, f: MusterFakten | null, z: StromZustand): string[] {
  if (!f || f.ereignisse === 0) return [];
  const kanal = kanalVonStrom(strom) ?? `erz/${strom}`;
  const ohneTon = f.mit_ton === 0;
  if (z.instrument) {
    // in kit mode the erzeuger sends kit indices (a graph load there is warned about elsewhere): whether a pitch is missing is not known
    if (!ohneTon || z.noten === 'kit') return [];
    const was = f.klaenge.length > 0 ? 's(...) triggers nothing here' : 'this pattern has no pitch, so nothing will sound';
    return [`stream ${strom} carries the instrument graph ${z.instrument}: it is played by note(...), ${was}. Write the pattern with note(...), or n(...) with a scale.`];
  }
  if (istBkStrom(strom)) {
    if (z.effekt) {
      return [`stream ${strom} carries the effect graph ${z.effekt} and no instrument: nothing will sound. Take the effect off with graph {kanal: "${kanal}", name: ""}, then load an instrument graph.`];
    }
    return [`stream ${strom} has no instrument: nothing will sound. Load one with graph {kanal: "${kanal}", name}.`];
  }
  if (z.noten === 'midi' && ohneTon && f.klaenge.length > 0) {
    return [`stream ${strom} plays an instrument, not a kit: s(...) triggers nothing here. Write the pattern with note(...), or n(...) with a scale.`];
  }
  return [];
}
