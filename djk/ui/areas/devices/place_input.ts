// What the device name of an input place means on this machine right now (spec 2026-12-23 I2, I3): the input assignment of that name in geraete.json. A name is looked
// up, never a pair number: a pair that now carries another device is not this one. Two entries of one name are told apart by the pair the place was set on.
// Also what follows from the assignment: the recording offset (I9) and what the agent may not do with a device that was not released for it (I12).
import { studioQuantum } from '../../../cues/quantum.ts';
import { GeraeteSpeicher, type Kind, type Konfig, type Lead, type MidiOut } from './store.ts';
import { pultContainerPfad, pultFaderDefault } from '../../../contract/pult.ts';
import type { Projekt } from '../../project/model_types.ts';

// midi, lead: an instrument with a MIDI cable and how early the core sends to it (spec I5, I6). clocked: it runs on the studio's clock with its lead right now
// (set by areas/live/instrument.ts, which hears the core; the file alone cannot know it).
export interface InputOfPlace { pair: number; released: boolean; kind?: Kind; latency: number | null; midi?: MidiOut; lead?: Lead; clocked?: boolean;
  run?: 'stopped' | 'waiting' | 'running'; outdated?: boolean }   // run: of its device port; outdated: the lead was measured at another block size
export type InputResolver = (device: string, hint?: number) => InputOfPlace | null;

// A latency counts only at the block size it was measured at: the profile stays in the file, at another block size the
// input has no measurement until it is measured again.
export function findInput(k: Konfig, device: string, hint?: number, quantum = studioQuantum()): InputOfPlace | null {
  const entries = k.eingaenge.filter((e) => e.audio !== null && e.name === device);
  const e = entries.find((x) => x.k === hint) ?? entries[0];
  return e ? { pair: e.k, released: e.frei_fuer_cypher, ...(e.kind ? { kind: e.kind } : {}), latency: e.latenz?.quantum === quantum ? e.latenz.samples : null,
    ...(e.midi_out ? { midi: e.midi_out } : {}), ...(e.lead ? { lead: e.lead } : {}) } : null;
}

/** The places (1-based) that hold each input right now, by input pair; a place names its device, as in findInput. */
export function inputPlaceNumbers(k: Konfig, places: readonly { typ: string; device?: string; pair?: number }[]): Map<number, number[]> {
  const out = new Map<number, number[]>();
  places.forEach((e, i) => {
    const input = e.typ === 'input' ? findInput(k, e.device!, e.pair) : null;
    if (input) out.set(input.pair, [...(out.get(input.pair) ?? []), i + 1]);
  });
  return out;
}

const DELAY_MAX = 4800;  // osc.json /k/container/input verzoegerung: 100 ms
/** Two instruments on one MIDI cable share one lead, the larger one; the input of the faster one waits for the difference (spec I7). Places 1-based. */
export function inputDelay(places: readonly { typ: string; device?: string; pair?: number }[], platz: number, inputOf: InputResolver): number {
  const of = (e: { typ: string; device?: string; pair?: number } | undefined) => (e?.typ === 'input' ? inputOf(e.device!, e.pair) : null);
  const own = of(places[platz - 1]);
  if (!own?.midi || !own.lead) return 0;
  const leads = places.map((e) => of(e)).filter((i) => i?.midi?.port === own.midi!.port && i.lead).map((i) => i!.lead!.samples);
  return Math.min(DELAY_MAX, Math.max(0, Math.max(...leads) - own.lead.samples));
}

/** The set-up instruments that have a MIDI cable, by name, each once: what a track can play (project/external.ts). Empty when the file cannot be read. */
export function hardwareNames(path: string): string[] {
  try { return [...new Set(new GeraeteSpeicher(path).lies().eingaenge.filter((e) => e.audio !== null && e.midi_out).map((e) => e.name))]; }
  catch { return []; }
}

/** The resolver over the devices file at `path`, read at each call. A file that cannot be read means no device is set up (the panel of the devices reports the file). */
export function inputResolver(path: string, log: (line: Record<string, unknown>) => void): InputResolver {
  const speicher = new GeraeteSpeicher(path);
  return (device, hint) => {
    try { return findInput(speicher.lies(), device, hint); }
    catch (e) { log({ typ: 'geraete_lese_fehler', fehler: (e as Error).message }); return null; }
  };
}

const OFFSET_MAX = 48000;   // osc.json /k/container/input versatz
/** Who plays to what he hears arrives a round trip late: the measured latency of the input plus what the core delays its master. Zero without a measurement, and
 *  zero for a clocked instrument: it is sent early by its lead and arrives on the beat already (spec I9). */
export function recordingOffset(i: InputOfPlace | null, masterDelay: number | null): number {
  const l = i?.clocked ? null : i?.latency;
  return typeof l === 'number' ? Math.min(OFFSET_MAX, Math.max(0, Math.round(l + (masterDelay ?? 0)))) : 0;
}

// The places whose strips the core plays (areas/proj/session.ts inputPlaces): the open project's, or the last live ones while another project is open.
type Places = Pick<Projekt, 'live' | 'plaetze'>;
// the number of the place when an input the agent may not use sits there, else null
function locked(projekt: Places | null | undefined, inputOf: InputResolver, platz: number): number | null {
  const e = projekt?.live ? projekt.plaetze?.[platz - 1] : undefined;
  return e?.typ === 'input' && !inputOf(e.device, e.pair)?.released ? platz : null;
}
// the rows of a strip that make it heard: its level and its cue
function stripRow(pfad: string): { platz: number; kanal: string; row: string } | null {
  const m = /^(.+)\/(fader|trim|trim_auto|pfl)$/.exec(pfad);
  const platz = m ? (pultContainerPfad as readonly string[]).indexOf(m[1]) + 1 : 0;
  return platz > 0 ? { platz, kanal: m![1], row: m![2] } : null;
}
/** The place when the agent's write `pfad -> nach` would raise the strip of an unreleased input; turning it down is always free. */
export function lockedRaise(projekt: Places | null | undefined,inputOf: InputResolver, regler: Readonly<Record<string, number>>, pfad: string,
  nach: number): number | null {
  const r = stripRow(pfad);
  if (!r) return null;
  const now = regler[pfad] ?? (r.row === 'fader' ? pultFaderDefault(r.kanal) : 0);
  return nach > now ? locked(projekt, inputOf, r.platz) : null;
}
/** The first place on which `after` holds an unreleased input that `before` did not hold there, else null. */
export function lockedPlacement(before: Projekt, after: Projekt, inputOf: InputResolver): number | null {
  const i = (after.plaetze ?? []).findIndex((b, n) => {
    const a = before.plaetze?.[n];
    return b.typ === 'input' && !(a?.typ === 'input' && a.device === b.device) && locked(after, inputOf, n + 1) !== null;
  });
  return i < 0 ? null : i + 1;
}
/** The place when the recording tap `container/<n>` reads an unreleased input. */
export function lockedTap(projekt: Places | null | undefined,inputOf: InputResolver, quelle: string): number | null {
  const n = Number(/^container\/(\d+)(\/vor_fader)?$/.exec(quelle)?.[1]);
  return Number.isInteger(n) ? locked(projekt, inputOf, n) : null;
}
