// Studio jam stage 3, PD-B1: one resolver for the controls of a Strudel text. `wendeMusterAn` asks it before the mapping table, for every field, in the jam,
// in PRODUCTION and in the draft, so one text gives the same notes and envelopes everywhere. S1: cutoff and resonance on the filter knobs of a modular
// (bk) graph, and the reason when a track has no filter. S3: room and delay on the sends of the track. Regler-ueberall J: every other role of the field table
// (drive, lpenv, wt, attack, ...) and k<n> on the knob of a bk graph, and the refusal kein_knopf for a name of that namespace the instrument does not have.
import fs from 'node:fs';
import type { Projekt, Spur } from './model.ts';
import type { Zuordnung, MusterZiele } from './pattern_clip.ts';
import type { ReglerBereiche } from '../graphs.ts';
import { felderVon, pruefeFelder, rolleVon } from '../../generator/src/fields_table.mjs';

export type { MusterZiele };
/** What the resolver needs of a bk graph: the labels of its knobs, their ranges and the name a person reads (`Kontext.bkRegler`). */
export type BkRegler = (graph: string) => { namen: Record<string, string>; bereiche: ReglerBereiche; titel?: string } | null;
const called = (graph: string, bkRegler?: BkRegler): string => bkRegler?.(graph)?.titel ?? `graph ${graph}`;

// G stays the literal, so each resolver's declared refusal type fits
const kein = <G extends 'kein_filter' | 'kein_send' | 'kein_knopf'>(grund: G, text: string) => ({ grund, text });
export const LAUFZEIT = 'modular graph tracks and Surge tracks only';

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
  if (istSurge(spur)) return surgeZiel(spur, feld);
  const wo = g.art === 'intern' && g.name === 'bk' ? called(g.graph, bkRegler) : `track ${spur.id} (${g.art === 'intern' ? g.name : g.art})`;
  const knopf = feld === 'cutoff' ? 'Cutoff' : 'Resonance';
  const ohne = (was: string) => kein('kein_filter', `${feld} has no target: ${wo} has ${was}; use an RB-338 track or a modular graph with a ${knopf} knob`);
  if (g.art !== 'intern' || g.name !== 'bk') {   // kit, Surge, plugin: the wording of the table path stays
    const ziel = feld === 'cutoff' ? 'geraet.cutoff' : 'geraet.resonanz';
    return kein('kein_filter', `${feld} has the target ${ziel}, which ${wo} does not have (${LAUFZEIT}; a modular graph with a `
      + `${feld === 'cutoff' ? 'Cutoff' : 'Resonance'} knob works too)`);
  }
  const r = bkRegler?.(g.graph);
  if (!r) return ohne('no known knobs');
  // the knob comes from the field table (felderVon), the one the live stream reads too: the same tiers of regler_rollen.json
  // (cutoff: a knob named Cutoff, else Filter)
  type Zeile = { knopf: number; umrechnung: Zuordnung['umrechnung']; vorgabe?: number };
  const tab = felderVon({ art: 'graph', id: g.graph, namen: r.namen, bereiche: r.bereiche }) as { felder: Record<string, Zeile> };
  const zeile = tab.felder[feld];
  if (zeile) {
    return { ziel: `geraet.k${zeile.knopf}`, umrechnung: zeile.umrechnung, basis: 'spur', ...startVon(g.parameter, String(zeile.knopf), zeile.vorgabe) };
  }
  if (feld === 'cutoff') {   // no row: say why (a knob of the first tier that is no log Hz range, or no such knob)
    const nr = knopfMit(r.namen, ['cutoff']) ?? knopfMit(r.namen, ['filter']);
    return ohne(nr === null ? 'no knob named Cutoff' : `a Cutoff knob (${nr}) that is not a logarithmic range in Hz`);
  }
  return ohne('no knob named Resonance');
}

// Surge tracks (strand F): the CC rows of hosts/carla/surge_cc.json are the targets `geraet.cc<c>`, absolute 0..1 (no base value, no
// `basis`). A role resolves through the
// same field table as the live stream (felderVon over the rows, the conversion of the row), a name outside the table is kein_knopf.
let surgeTabelle: ReturnType<typeof felderVon> | null = null;
function surgeFelder(): ReturnType<typeof felderVon> {
  if (surgeTabelle) return surgeTabelle;
  type SurgeZeile = { zeile: number; cc: number; param: string; rolle?: string | null };
  const datei = fs.readFileSync(new URL('../../hosts/carla/surge_cc.json', import.meta.url), 'utf8');
  const zeilen = (JSON.parse(datei) as { zeilen: SurgeZeile[] }).zeilen;
  surgeTabelle = felderVon({ art: 'surge', zeilen });
  return surgeTabelle;
}
function surgeZiel(spur: Spur, feld: string): Zuordnung | { grund: 'kein_knopf'; text: string } | undefined {
  const tabelle = surgeFelder();
  const rolle = rolleVon(feld);
  if (rolle === null) return undefined;                  // outside the role namespace: the table row as before
  const zeile = tabelle.felder[rolle] as { cc: number; umrechnung: Zuordnung['umrechnung'] | { art: 'position' } } | undefined;
  if (!zeile) {
    const fund = (pruefeFelder([feld], tabelle, 'surge') as { grund: string; text: string }[]).find((f) => f.grund === 'kein_knopf');
    return kein('kein_knopf', fund?.text ?? `${feld} has no target: track ${spur.id} is a Surge track and its CC table has no ${rolle} row`);
  }
  return { ziel: `geraet.cc${zeile.cc}`, umrechnung: zeile.umrechnung.art === 'position' ? POSITION : zeile.umrechnung as Zuordnung['umrechnung'] };
}
const istSurge = (spur: Spur): boolean => spur.geraet?.art === 'wirt' && spur.geraet.name === 'surge';

const KNOPF_NR = /^k(0|[1-9][0-9]*)$/;
const POSITION: Zuordnung['umrechnung'] = { art: 'linear', von: [0, 1], nach: [0, 1] };

// every other name of the role namespace (role names, aliases, k<n>) on a bk track: the knob of the graph's field table, or kein_knopf with the text of
// pruefeFelder. Names outside that namespace (orbit, delaytime, ...) are not decided here: the table row or ohne_ziel as before.
// RB-338, kit and no device: undefined.
function generisch(spur: Spur, feld: string, bkRegler?: BkRegler): Zuordnung | { grund: 'kein_knopf'; text: string } | undefined {
  const g = spur.geraet;
  if (g === undefined || (g.art === 'intern' && g.name !== 'bk')) return undefined;
  // pan is a role of the live stream (W2-D: a graph's Pan knob), but in a lane or a production text it still means the track's pan (the table row), not a knob
  if (feld === 'pan') return undefined;
  if (istSurge(spur)) return surgeZiel(spur, feld);
  const nr0 = KNOPF_NR.exec(feld);
  if (!nr0 && rolleVon(feld) === null) return undefined;
  if (g.art !== 'intern') return kein('kein_knopf', `${feld} has no target: track ${spur.id} is a ${g.art} track (${LAUFZEIT}); use a modular graph track`);
  const r = bkRegler?.(g.graph);
  if (!r) return kein('kein_knopf', `${feld} has no target: graph ${g.graph} has no known knobs`);
  const tabelle = felderVon({ art: 'graph', id: g.graph, titel: r.titel, namen: r.namen, bereiche: r.bereiche });
  const fund = (pruefeFelder([feld], tabelle, 'graph') as { feld: string; grund: string; text: string }[]).find((f) => f.grund === 'kein_knopf');
  if (fund) return kein('kein_knopf', fund.text);
  if (nr0) return { ziel: `geraet.k${nr0[1]}`, umrechnung: POSITION, basis: 'spur', ...startVon(g.parameter, nr0[1], r.bereiche[nr0[1]]?.vorgabe) };
  const zeile = tabelle.felder[rolleVon(feld) as string];
  const nr = String(zeile.knopf);
  // a role on several knobs: the lowest one wins; the others are named in a hint, in the words of the SEQ resolver (seq_text.ts nimm)
  const hinweis = zeile.auch?.length
    ? `${feld} is on ${zeile.auch.length + 1} knobs (k${nr} ${zeile.label}, `
      + `${(zeile.auch as number[]).map((n) => `k${n} ${r.namen[String(n)]?.trim() ?? ''}`).join(', ')}); k${nr} was taken, write k<n> for another`
    : undefined;
  const umrechnung = zeile.umrechnung.art === 'position' ? POSITION : zeile.umrechnung;
  return { ziel: `geraet.k${nr}`, umrechnung, basis: 'spur', ...startVon(g.parameter, nr, zeile.vorgabe), ...(hinweis ? { hinweis } : {}) };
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
    : feld === 'room' || feld === 'delay' ? send(p, spur, feld) : generisch(spur, feld, bkRegler));
}
