// Studio jam stage 3, PD-B1: one resolver for the controls of a Strudel text. `wendeMusterAn` asks it before the mapping table, for every field, in the jam,
// in PRODUCTION and in the draft, so one text gives the same notes and envelopes everywhere. S1: cutoff and resonance on the filter knobs of a modular
// (bk) graph, and the reason when a track has no filter. S3: room and delay on the sends of the track.
import type { Projekt, Spur } from './model.ts';
import type { Zuordnung, MusterZiele } from './pattern_clip.ts';
import type { ReglerBereiche } from '../graphs.ts';

export type { MusterZiele };
/** What the resolver needs of a bk graph: the labels of its knobs and their ranges (`Kontext.bkRegler`). */
export type BkRegler = (graph: string) => { namen: Record<string, string>; bereiche: ReglerBereiche } | null;

const kein = (grund: 'kein_filter' | 'kein_send', text: string) => ({ grund, text });

// the lowest knob number whose label is one of `namen` (trimmed, no case)
function knopfMit(namen: Record<string, string>, gesucht: readonly string[]): string | null {
  const nrn = Object.keys(namen).sort((a, b) => Number(a) - Number(b));
  return nrn.find((nr) => gesucht.includes(namen[nr].trim().toLowerCase())) ?? null;
}

// an untouched knob (no value in the project) starts at the graph's own start position, not at 0.5 (PD-A7)
const startVon = (parameter: Record<string, number>, nr: string, vorgabe: number | undefined) =>
  parameter[`k${nr}`] === undefined && typeof vorgabe === 'number' ? { basis_start: vorgabe } : {};

function filter(spur: Spur, feld: 'cutoff' | 'resonance', bkRegler?: BkRegler): Zuordnung | { grund: 'kein_filter'; text: string } | undefined {
  const g = spur.geraet;
  if (g === undefined) return undefined;   // a track without a device: the table row, as before
  if (g.art === 'intern' && g.name === 'rb338') return undefined;   // RB-338 keeps its rows
  const wo = g.art === 'intern' && g.name === 'bk' ? `graph ${g.graph}` : `track ${spur.id} (${g.art === 'intern' ? g.name : g.art})`;
  const knopf = feld === 'cutoff' ? 'Cutoff' : 'Resonance';
  const ohne = (was: string) => kein('kein_filter', `${feld} has no target: ${wo} has ${was}; use an RB-338 track or a modular graph with a ${knopf} knob`);
  if (g.art !== 'intern' || g.name !== 'bk') {   // kit, Surge, plugin: the wording of the table path stays (RB-338 tracks only)
    const ziel = feld === 'cutoff' ? 'geraet.cutoff' : 'geraet.resonanz';
    return kein('kein_filter', `${feld} has the target ${ziel}, which ${wo} does not have (RB-338 tracks only; a modular graph with a `
      + `${feld === 'cutoff' ? 'Cutoff' : 'Resonance'} knob works too)`);
  }
  const r = bkRegler?.(g.graph);
  if (!r) return ohne('no known knobs');
  if (feld === 'cutoff') {
    const nr = knopfMit(r.namen, ['cutoff']);
    if (nr === null) return ohne('no knob named Cutoff');
    const b = r.bereiche[nr];
    if (!b || !b.log || !(b.min > 0)) return ohne(`a Cutoff knob (${nr}) that is not a logarithmic range in Hz`);
    return { ziel: `geraet.k${nr}`, umrechnung: { art: 'log', min: b.min, max: b.max }, basis: 'spur', ...startVon(g.parameter, nr, b.vorgabe) };
  }
  const nr = knopfMit(r.namen, ['resonance', 'reso']);
  if (nr === null || !r.bereiche[nr]) return ohne('no knob named Resonance');
  return { ziel: `geraet.k${nr}`, umrechnung: { art: 'linear', von: [0, 40], nach: [0, 1] }, basis: 'spur',
    ...startVon(g.parameter, nr, r.bereiche[nr].vorgabe) };
}

const DELAY_GRAPHEN = /^fx-(delay|echo)|^fx-bandecho$/;
const WET: Zuordnung['umrechnung'] = { art: 'gain_db', min_db: -200 };

// room and delay: the send of the track into its hall return (the lowest-numbered return with the hall on) or its delay return (hall off and a first
// stage that is a bk delay graph), wet amount 0..1 as a send level, absolute (PD-B3). No such send: a refusal with the next step (PD-B4).
function send(p: Projekt | null, spur: Spur, feld: 'room' | 'delay'): Zuordnung | { grund: 'kein_send'; text: string } {
  const eigene = new Set((spur.sends ?? []).map((x) => x.id));
  const returns = [...(p?.returns ?? [])].sort((a, b) => a.nr - b.nr);
  const hat = (r: NonNullable<Projekt['returns']>[number]): boolean => (feld === 'room' ? r.hall.an === true
    : r.hall.an === false && r.inserts?.[0]?.art === 'bk' && DELAY_GRAPHEN.test(r.inserts[0].graph ?? ''));
  const gibt = returns.filter(hat);
  const ziel = gibt.find((r) => eigene.has(r.id));
  if (ziel) return { ziel: `send.${ziel.id}`, umrechnung: WET };
  const art = feld === 'room' ? 'hall' : 'delay';
  const was = gibt.length ? `track ${spur.id} has no send to the ${art} return ${gibt[0].name}` : `the project has no ${art} return`;
  return kein('kein_send', `${feld} has no target: ${was}; give the track a send to a ${art} return in the mixer, then write the pattern again`);
}

/** The resolver of one track: a field it decides gets a target or a refusal with a reason; undefined = the table row as today. */
export function musterZiele(p: Projekt | null, spur: Spur, bkRegler?: BkRegler): MusterZiele {
  return (feld) => (feld === 'cutoff' || feld === 'resonance' ? filter(spur, feld, bkRegler)
    : feld === 'room' || feld === 'delay' ? send(p, spur, feld) : undefined);
}
