// graphen {name} (wave 31 G5): does the graph bring low content of its own? A pad graph with a `Sub` knob adds a sub oscillator under the notes it is given,
// which the kick and the bass of a mix already own. Read from the graph file alone: the knobs whose NAME says they are the level of a sub oscillator
// ("Sub", "Sub level", "Sub 1", "Clean sub"). A knob that only shapes or tunes the sub (Sub Shape, Sub Octave, Sub wave) adds none and is not listed; an
// effect graph (it has an input block) is not an instrument and is left out. The names are all there is to classify by: a graph whose sub level hides
// behind a knob with another name is not found (see the report).
import fs from 'node:fs';
import path from 'node:path';
import { GRAPH_NAME, graphenOrdner, reglerBereiche } from './graphs.ts';
import { knopfRef } from './graphs_eingebaut.ts';
import { anzeigeWert } from './devices_parameter.ts';

type Zeile = Record<string, unknown>;
const istZeile = (x: unknown): x is Zeile => x !== null && typeof x === 'object' && !Array.isArray(x);

export type TiefRegler = { nr: number; name: string; wert: number };
/** The knob with its default as a 0..1 position (`norm`), the unit of `regler`, and the parameter that turns a position into the display value. */
export type TiefKnopf = TiefRegler & { norm: number; anzeige: (norm: number) => number };

const SUB_PEGEL = /\bsub\b/i;
const SUB_FORM = /shape|octave|\boct\b|wave|tune|pitch|type|form|fine|phase|detune|glide/i;

export const istTiefKnopf = (name: string): boolean => SUB_PEGEL.test(name) && !SUB_FORM.test(name);

export function tiefKnoepfe(graph: unknown): TiefKnopf[] {
  try {
    if (!istZeile(graph) || !Array.isArray(graph.knoten)) return [];
    const knoten = graph.knoten.filter(istZeile).filter((k) => typeof k.id === 'string');
    if (knoten.some((k) => k.art === 'eingang')) return [];
    const namen = istZeile(graph.regler_namen) ? graph.regler_namen : {};
    const bereiche = reglerBereiche({ knoten });
    const aus: TiefKnopf[] = [];
    for (const k of knoten) {
      const r = knopfRef(k, namen, false);
      if (!r || !istTiefKnopf(r.ref.name) || aus.some((x) => x.nr === r.ref.nr)) continue;
      const b = bereiche[String(r.ref.nr)];
      if (!b) continue;
      aus.push({ nr: r.ref.nr, name: r.ref.name, wert: r.ref.vorgabe, norm: b.vorgabe, anzeige: (n) => Number(anzeigeWert(r.param, n).toPrecision(6)) });
    }
    return aus.sort((a, b) => a.nr - b.nr);
  } catch { return []; }
}
export function tiefKnoepfeVonDatei(name: string, ordner: string = graphenOrdner()): TiefKnopf[] {
  if (!GRAPH_NAME.test(name)) return [];
  try { return tiefKnoepfe(JSON.parse(fs.readFileSync(path.join(ordner, `${name}.json`), 'utf8'))); } catch { return []; }
}

/** The key of the panel answer: `{tief_regler: [{nr, name, wert}]}` or `{}` (only present when the graph has a sub level knob). */
export function tiefFeld(name: string, ordner?: string): { tief_regler?: TiefRegler[] } {
  const k = tiefKnoepfeVonDatei(name, ordner);
  return k.length > 0 ? { tief_regler: k.map(({ nr, name: n, wert }) => ({ nr, name: n, wert })) } : {};
}
