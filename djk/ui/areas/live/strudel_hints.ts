// Wave 25 S1: a pattern write says, at the moment of the call, that the stream cannot sound the pattern and what to do. A stream sounds through its own
// instrument: streams 5, 6, 7, 9 and 10 only through a Baukasten graph (nothing without one), stream 2 and 3 through their Surge or Cypher synth or a graph
// (notes), stream 1 through its kit (s(...)). The facts of the pattern come from the evaluation (generator/src/pattern_fakten.mjs), never from the text.
import { istBkStrom, kanalVonStrom } from '../../../contract/streams.ts';
import { tonhoeheVonDatei, type TonhoeheAntwort } from '../../graphs_tonhoehe.ts';
import { graphTitel } from '../../graphs.ts';

/** taub (wave 26 V5): the fields of the pattern that do nothing on a stream, for an instrument stream (midi) and for a kit stream; a kind is only there when it has some. */
/** toene (wave 28 G2): the number of different pitches, only from two on. */
export type MusterFakten = { ereignisse: number; mit_ton: number; toene?: number; klaenge: string[]; taub?: { midi?: string[]; kit?: string[] } };
/** instrument: the instrument graph on the stream's channel; effekt: the effect graph (bk insert) of its strom track; noten: status.json `noten` of the erzeuger. */
export type StromZustand = { instrument: string | null; effekt: string | null; noten: string | null; regler?: ReadonlyMap<number, number> };   // regler: the running knob positions of the instrument graph (bk/<nr>)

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
  return { ereignisse: f.ereignisse as number, mit_ton: f.mit_ton as number, ...(Number.isInteger(f.toene) && (f.toene as number) >= 2 ? { toene: f.toene as number } : {}), klaenge: f.klaenge.filter((x): x is string => typeof x === 'string'), ...(taub.midi || taub.kit ? { taub } : {}) };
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

/** One finding of `pruefeFelder` (generator/src/fields_table.mjs): the field, why it does not reach a knob, the ready sentence, the closest names and what the instrument has. */
export type FeldBefund = { feld: string; grund: 'kein_knopf' | 'wirkt_nicht' | 'ueberzaehlig' | 'nur_kit' | 'nur_instrument' | 'nur_strom_fx'; text: string; naechste: string[]; hat: unknown[] };

/**
 * Spec regler-ueberall §6, write time: one hint per finding of pruefeFelder, in its order. The sentence names the missing role, the roles the instrument has and the
 * closest name (kein_knopf), or says that the knob exists but was measured inaudible (wirkt_nicht: a hint, the field still goes out). Nothing for no finding.
 */
export function felderHinweise(befunde: readonly FeldBefund[]): string[] {
  return befunde.map((b) => b.text);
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
    return [`stream ${strom} carries the instrument graph ${graphTitel(z.instrument)}: it is played by note(...), ${was}. Write the pattern with note(...), or n(...) with a scale.`];
  }
  if (istBkStrom(strom)) {
    if (z.effekt) {
      return [`stream ${strom} carries the effect graph ${graphTitel(z.effekt)} and no instrument: nothing will sound. Take the effect off with graph {kanal: "${kanal}", name: ""}, then load an instrument graph.`];
    }
    return [`stream ${strom} has no instrument: nothing will sound. Load one with graph {kanal: "${kanal}", name}.`];
  }
  if (z.noten === 'midi' && ohneTon && f.klaenge.length > 0) {
    return [`stream ${strom} plays an instrument, not a kit: s(...) triggers nothing here. Write the pattern with note(...), or n(...) with a scale.`];
  }
  return [];
}

/**
 * Wave 28 G2: ONE hint when the pattern writes several pitches to an instrument graph that plays one pitch until a key follow knob is opened (read from the graph file,
 * graphs_tonhoehe.ts). Not for a kit stream (its notes are kit indices), a stream without a graph, one pitch or silence. `lese` is the graph lookup (a stub in tests).
 */
export function tonhoeheHinweise(strom: number, f: MusterFakten | null, z: StromZustand, lese: (graph: string, stand?: ReadonlyMap<number, number>) => TonhoeheAntwort | null = (g, st) => tonhoeheVonDatei(g, undefined, st)): string[] {
  if (!f || f.ereignisse === 0 || !z.instrument || z.noten === 'kit' || (f.toene ?? 0) < 2) return [];
  const t = lese(z.instrument, z.regler);
  if (!t) return [];
  const kanal = kanalVonStrom(strom) ?? `erz/${strom}`;
  const wo = `stream ${strom} carries the graph ${graphTitel(z.instrument)}, which plays every note at one pitch`;
  const zahl = `this pattern writes ${f.toene} different pitches`;
  if (t.knopf) return [`${wo} until knob ${t.knopf.nr} ${t.knopf.name} is opened: ${zahl}. Open the knob with regler ${kanal}/bk/${t.knopf.nr} 1, or write one pitch.`];
  return [`${wo} and has no knob that changes it: ${zahl}. Write one pitch, or load a graph that follows the keys for a melody.`];
}

/**
 * Wave 28 S1: the write replaces a part that is playing. `takte_alt` is how long the counter has seen the old material; a count that starts at the first sight of the stream
 * (quelle seit_start) is only a lower bound. The hint says what to do instead: stack a voice, or prepare the change for 8 to 16 bars.
 */
export function ersetztHinweis(strom: number, e: { takte_alt: number; quelle: string }): string {
  const lage = e.quelle === 'seit_start'
    ? (e.takte_alt >= 1 ? `played this material for at least ${e.takte_alt} bars` : 'was playing another pattern')
    : `played this material for ${e.takte_alt} ${e.takte_alt === 1 ? 'bar' : 'bars'}`;
  return `stream ${strom} ${lage}: the write replaces it at the next bar. To add a voice keep the old line and stack the new one; `
    + 'replace a running part only when the human asked for it or after preparing it for 8 to 16 bars.';
}

/** Wave 31 G3: the agent rewrote one stream three times or more within a few bars: prepare one variation with the dry run and write once. */
export function umschreibHinweis(strom: number, u: { n: number; takte: number }): string {
  return `stream ${strom}: ${u.n} writes in ${u.takte} ${u.takte === 1 ? 'bar' : 'bars'}. `
    + 'Try the next one with pruefen: true (it evaluates and writes nothing) and write once, when it is the one you want.';
}
