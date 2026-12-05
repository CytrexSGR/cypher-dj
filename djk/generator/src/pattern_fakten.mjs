// What a stream write needs to know about a pattern to say whether its stream can sound it (wave 25 S1): the number of events in the first
// bars, how many of them carry a pitch (the same rule as the stream erzeuger: midiNote of the event value) and which sounds s(...) names.
// The facts come from the evaluation (musterZuEreignissen), not from the text. null when the pattern does not evaluate: the caller says nothing then.
import { musterZuEreignissen } from './pattern_ereignisse.mjs';
import { taubeFelder } from './fields_bekannt.mjs';

export const FAKTEN_TAKTE = 8;   // bars asked: a pitch that only appears in a later bar of a long cycle still counts
const MAX_KLAENGE = 8;
const MAX_TAUB = 6;

export function musterFakten(text) {
  try {
    const r = musterZuEreignissen({ code: String(text ?? ''), takte: FAKTEN_TAKTE });
    if (!r.ok) return null;
    const klaenge = new Set(), felder = new Set();
    let mitTon = 0;
    for (const e of r.ereignisse) {
      if (e.ton !== null) mitTon++;
      if (typeof e.werte?.s === 'string') klaenge.add(e.werte.s);
      for (const f of Object.keys(e.werte ?? {})) felder.add(f);
    }
    // wave 26 V5: the fields that do nothing on a stream, by the kind of stream (instrument = midi, or kit); only present when there are some, as status.taub says it later
    const taub = { midi: taubeFelder(felder, true).slice(0, MAX_TAUB), kit: taubeFelder(felder, false).slice(0, MAX_TAUB) };
    if (taub.midi.length === 0) delete taub.midi;
    if (taub.kit.length === 0) delete taub.kit;
    return { ereignisse: r.ereignisse.length, mit_ton: mitTon, klaenge: [...klaenge].sort().slice(0, MAX_KLAENGE), ...(taub.midi || taub.kit ? { taub } : {}) };
  } catch { return null; }
}
