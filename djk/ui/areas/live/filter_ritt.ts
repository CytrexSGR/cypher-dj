// Wave 31 G4: a ride nobody hears. A filter or tone control that is ridden (a ramp, a fade of a Surge parameter, an arc move) on a stream that plays a sub is
// felt, not heard: the answer says so once per stream and session and names what to do. The counter is not touched (the ride still restarts a bass voice).
// What counts as a filter or tone control is decided by NAME, because that is all a graph or a Surge parameter says: the knob names of a Baukasten graph (the
// file's regler_namen) and the Surge parameter names (a_filter1_cutoff). What the names do not say stays unclassified and gets no hint (see FILTER_KNOPF).
// What counts as a sub stream: its counter role is `bass`, or every voice of it on the step map is low (a kick, a low tom, a pitched note below c3).
import type { Oberflaeche } from '../../server.ts';
import { kanalVonStrom } from '../../../contract/streams.ts';
import { schritteKarte } from './schritte_route.ts';
import { findeGraph } from '../../graphs.ts';
import { WIRT_ZIEL, type Fahrt } from '../../track.ts';

/** A knob that opens or colours the sound: cutoff, a low-pass or high-pass, tone, brightness, damping, colour, resonance, or the knob called just Filter. */
const FILTER_KNOPF = /cutoff|\bcut\b|\b(?:lp|hp)\b|low[- ]?pass|high[- ]?pass|\btone\b|bright|\bdamp|colou?r|^filter$|resonance|\breso\b/i;
/** ... unless the name says it is the time, the type, the lock, the key follow or the depth of something else (the envelope times of a filter, its type, an LFO or chaos amount). */
const KEIN_KNOPF = /attack|decay|sustain|release|\btype\b|\block\b|\bkey\b|\bkill\b|chaos|lfo|\bmod\b|\benv/i;
/** Surge parameters (hosts/carla/surge_bereiche.json): a_filter1_cutoff, a_filter2_resonance, a_lowcut ... */
const FILTER_SURGE = /filter|lowcut|highcut/i;

export const istFilterKnopf = (name: string): boolean => FILTER_KNOPF.test(name) && !KEIN_KNOPF.test(name);
export const istFilterSurge = (name: string): boolean => FILTER_SURGE.test(name);

/** The hint, or null. `wie`: the name is a knob of the graph on the stream (knopf) or a Surge parameter (surge). Asking marks the stream as told. */
export async function filterRittHinweis(this: Oberflaeche, strom: number, name: string, wie: 'knopf' | 'surge'): Promise<string | null> {
  if (!(wie === 'knopf' ? istFilterKnopf(name) : istFilterSurge(name))) return null;
  if (this.gewissen.rittSchonGesagt(strom)) return null;
  let grund: string | null = this.gewissen.rolleVon(strom, this.gewissenRolle) === 'bass' ? 'its counter role is bass' : null;
  if (grund === null) {
    const k = await schritteKarte.call(this, { takte: 4 }).catch(() => null);
    const v = k !== null && 'karte' in k ? k.karte.stimmen.filter((x) => x.strom === strom) : [];
    if (v.length > 0 && v.every((x) => x.nur_tief)) grund = 'every voice of it on the step map is low';
  }
  if (grund === null) return null;
  this.gewissen.rittVermerken(strom);
  return `${name} rides on stream ${strom} (${grund}): a filter ride on a sub is felt, not heard. Put the audible ride on a part with harmonics (a pad, a chord part) or change the figure of the bass.`;
}

/** The knob name of `erz/<n>/bk/<k>` (or strom/<n>/bk/<k>) on the graph that stream n plays, with the stream: null for another path or a graph without that name. */
export function knopfVonPfad(this: Oberflaeche, pfad: string): { strom: number; name: string } | null {
  const m = /^(?:erz|strom)\/(\d+)\/bk\/(\d+)$/.exec(pfad);
  if (!m) return null;
  const strom = Number(m[1]);
  const kanal = kanalVonStrom(strom);
  const graph = kanal ? this.stand.graphen_geladen[kanal] : undefined;
  const namen = graph ? findeGraph(graph)?.regler_namen : undefined;
  const name = namen?.[m[2]!];
  return typeof name === 'string' && name !== '' ? { strom, name } : null;
}

/** A ride target as the one stream and name it moves: a graph knob (erz/<n>/bk/<k>) or a Surge parameter (wirt:bass|melodie/<parameter>: bass is stream 2, melodie stream 3). */
export function ritteZiel(this: Oberflaeche, ziel: string): { strom: number; name: string; wie: 'knopf' | 'surge' } | null {
  const w = WIRT_ZIEL.exec(ziel);
  if (w) return { strom: w[1] === 'bass' ? 2 : 3, name: w[2]!, wie: 'surge' };
  const k = knopfVonPfad.call(this, ziel);
  return k ? { ...k, wie: 'knopf' } : null;
}

/** The hints (at most one per stream, each stream once per session) for the rides among the moves of an arc or a track: a move to a number that takes time. */
export async function filterRittFahrten(this: Oberflaeche, fahrten: readonly Fahrt[]): Promise<string[]> {
  const aus: string[] = [];
  for (const f of fahrten) {
    if (f.muster !== undefined || typeof f.nach !== 'number' || !((f.takte ?? 0) > 0)) continue;
    const z = ritteZiel.call(this, f.ziel);
    const h = z ? await filterRittHinweis.call(this, z.strom, z.name, z.wie) : null;
    if (h) aus.push(h);
  }
  return aus;
}
