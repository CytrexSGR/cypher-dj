// Field table of a stream (spec regler-ueberall, strand P): `felder.json` in every stream folder tells the stream generator which knob of the instrument graph or which
// CC of the Surge host each Strudel control (a role such as cutoff, drive, or k<n>) drives, with its conversion (generator/src/fields_table.mjs, felderVon).
// It replaces filterziel.json (spec stromfilter), which the generator reads only as an alias for one build, so this file deletes an old one beside it.
// The page server is the one that knows the instrument of a stream, so it writes the file whenever that changes: a graph put on the channel
// (setzeGraphenGeladen), Surge or the piano loaded on streams 2/3 (the host status files wirt-bass/melodie.json), a pattern write, and at server start.
// Pure decision (`felderTabelleVon`) plus a small writer with injected I/O: this file never touches a clock, a service or the kern.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Spur } from '../../track.ts';
import { musterZiele, type BkRegler } from '../../project/pattern_targets.ts';
// @ts-expect-error pure .mjs without types (djk/generator)
import { atomar } from '../../../generator/src/pattern_state.mjs';
// @ts-expect-error pure .mjs without types (djk/generator)
import { felderVon } from '../../../generator/src/fields_table.mjs';

export const FELDER_DATEI = 'felder.json';
/** The file of the stromfilter build: no longer written, deleted when found (the generator reads it as an alias and an old one must not win over felder.json). */
export const FILTERZIEL_DATEI_ALT = 'filterziel.json';
export const SURGE_CC = { cutoff: 74, resonance: 71 } as const;

// The Surge ranges stand once, in fields_table.mjs: read back from a table of the two rows rather than repeated here.
type Umrechnung = { art: 'log'; min: number; max: number } | { art: 'linear'; von: number[]; nach: number[] };
const VORGABE_ZEILEN: SurgeZeile[] = [{ zeile: 0, cc: SURGE_CC.cutoff, param: 'a_filter1_cutoff', rolle: 'cutoff' }, { zeile: 1, cc: SURGE_CC.resonance, param: 'a_filter1_resonance', rolle: 'resonance' }];
const SURGE_FELDER = felderVon({ art: 'surge', zeilen: VORGABE_ZEILEN }).felder as Record<string, { umrechnung: Umrechnung }>;
/** Surge a_filter1_cutoff in Hz, from fields_table.mjs. */
export const SURGE_CUTOFF_HZ = SURGE_FELDER.cutoff.umrechnung as { art: 'log'; min: number; max: number };

/** One row of hosts/carla/surge_cc.json. */
export interface SurgeZeile { zeile: number; cc: number; param: string; rolle?: string | null }
/** The old file form (filterziel.json), kept as the golden reference of generator/tests/fields_table.test.mjs (cutoff and resonance of today). */
export type Filterziel =
  | { art: 'keins'; grund?: string }
  | { art: 'bk'; graph: string; felder: Record<string, { regler: number; umrechnung: Umrechnung }> }
  | { art: 'midi'; klang: string | null; felder: Record<string, { cc: number; umrechnung: Umrechnung }> };
/** The content of felder.json: the table of felderVon, with the huelle on a graph; `keins` for an instrument without fields (with a reason when it has one). */
export type FelderDatei = { v: 1; instrument: { art: string; id?: string; huelle?: string; klang?: string | null }; felder: Record<string, unknown>; grund?: string } & Record<string, unknown>;

/** What the page server knows of the instrument of one stream: the instrument graph on its channel, or a Surge host (with the patch name), or neither. */
export interface StromInstrument {
  graph?: string | null;
  /**
   * A Surge host on the stream. `cc_zuordnung` is the key of the same name in the host's status file (the host writes it only after its CC mapping succeeded:
   * {"74": "a_filter1_cutoff", "71": "a_filter1_resonance"}), `ziel` the MIDI target the stream's generator announces (heartbeat lebt.json, "midi:<port>:<channel>"),
   * null when no generator has announced one yet (the studio default is channel 1).
   */
  surge?: { klang: string | null; cc_zuordnung?: unknown; ziel?: string | null } | null;
}

/** True iff the status key names a parameter for both CCs (a failed or missing mapping leaves the key out, an old host never wrote it). */
export function ccZuordnungVollstaendig(z: unknown): boolean {
  if (z === null || typeof z !== 'object') return false;
  const o = z as Record<string, unknown>;
  return [SURGE_CC.cutoff, SURGE_CC.resonance].every((cc) => typeof o[String(cc)] === 'string' && (o[String(cc)] as string) !== '');
}
/** The CC numbers the host's cc_zuordnung names a parameter for (a key without a parameter name, or a key that is no CC number, is no mapping). */
export function gemeldeteCcs(z: unknown): Set<number> {
  const aus = new Set<number>();
  if (z === null || typeof z !== 'object') return aus;
  for (const [k, v] of Object.entries(z as Record<string, unknown>)) if (/^\d+$/.test(k) && typeof v === 'string' && v !== '') aus.add(Number(k));
  return aus;
}
/** The MIDI channel (1..16) of a "midi:<port>:<channel>" target, null for any other target. */
export function midiKanalVonZiel(ziel: string): number | null {
  const m = /^midi:\d+:(\d+)$/.exec(ziel);
  return m ? Number(m[1]) : null;
}
/** The rows of surge_cc.json (an array, or {zeilen: [...]}); null when the file is missing or unusable (the caller then takes the two measured rows). */
export function leseSurgeZeilen(datei: string): SurgeZeile[] | null {
  try {
    const j = JSON.parse(fs.readFileSync(datei, 'utf8')) as unknown;
    const z = Array.isArray(j) ? j : (j as { zeilen?: unknown } | null)?.zeilen;
    // a row that is no object with an integer cc would throw inside felderTabelleVon: leave it out here, once
    return Array.isArray(z) ? (z as unknown[]).filter((r): r is SurgeZeile => r !== null && typeof r === 'object' && Number.isInteger((r as { cc?: unknown }).cc)) : null;
  } catch { return null; }
}

const kanonisch = (x: unknown): unknown => (Array.isArray(x) ? x.map(kanonisch)
  : x !== null && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, kanonisch((x as Record<string, unknown>)[k])])) : x);
/** Hash of the regler nodes of a graph as the table sees them (labels and ranges): the generator can tell a changed graph from the same graph. */
function huelleVon(b: { namen: Record<string, string>; bereiche: unknown }): string {
  return crypto.createHash('sha256').update(JSON.stringify(kanonisch({ namen: b.namen, bereiche: b.bereiche }))).digest('hex').slice(0, 16);
}
const keins = (grund?: string): FelderDatei => ({ v: 1, instrument: { art: 'keins' }, felder: {}, ...(grund ? { grund } : {}) });

/**
 * The felder.json content for one stream. A graph: the table of felderVon over the graph's labels and ranges, with the huelle (an unknown graph has no fields).
 * Surge (D5 handshake): only with the host's cc_zuordnung and on MIDI channel 1, and only the rows of `zeilen` (surge_cc.json) whose CC the host reports;
 * otherwise keins with a reason. The grand piano or anything else without fields: keins.
 */
export function felderTabelleVon(i: StromInstrument, bkRegler: BkRegler, zeilen: readonly SurgeZeile[] = VORGABE_ZEILEN): FelderDatei {
  if (i.graph) {
    const b = bkRegler(i.graph) ?? { namen: {}, bereiche: {} };
    const t = felderVon({ art: 'graph', id: i.graph, namen: b.namen, bereiche: b.bereiche });
    return { ...t, instrument: { ...t.instrument, huelle: huelleVon(b) } };
  }
  if (i.surge) {
    // D5 handshake. The Carla mapping answers on MIDI channel 1 only (D7: a documented limit), and only the CCs the host has said that it mapped.
    const gemeldet = gemeldeteCcs(i.surge.cc_zuordnung);
    if (gemeldet.size === 0) return keins('The Surge host reports no CC mapping (cc_zuordnung missing in its status file)');
    const kanal = i.surge.ziel === undefined || i.surge.ziel === null ? 1 : midiKanalVonZiel(i.surge.ziel);
    if (kanal !== 1) return keins(`The Surge CC mapping holds on MIDI channel 1 only; this stream's target is ${i.surge.ziel}`);
    const reihen = zeilen.filter((z) => gemeldet.has(z.cc));
    if (reihen.length === 0) return keins('None of the CCs the Surge host reports is in the CC table (hosts/carla/surge_cc.json)');
    const t = felderVon({ art: 'surge', zeilen: reihen });
    return { ...t, instrument: { ...t.instrument, klang: i.surge.klang } };
  }
  return keins();
}

/** ENOENT, broken JSON or a file of another shape: null. The reader of the hints; the generator has its own (fields_file.mjs). */
export function leseFelder(ordner: string): FelderDatei | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ordner, FELDER_DATEI), 'utf8')) as FelderDatei;
    return j && typeof j === 'object' && j.instrument && typeof j.felder === 'object' && j.felder !== null ? j : null;
  } catch { return null; }
}

/**
 * The old filterziel.json form of one stream (cutoff and resonance only). Not written any more; it stays as the reference of today that the golden test of
 * fields_table.test.mjs compares the table with. A graph: the knob rule of project/muster_ziele.ts. Surge: CC 74 and 71 with the host's cc_zuordnung on channel 1.
 */
export function filterzielVon(i: StromInstrument, bkRegler: BkRegler): Filterziel {
  if (i.graph) {
    const spur = { id: 'strom', geraet: { art: 'intern', name: 'bk', graph: i.graph, parameter: {} } } as unknown as Spur;
    const ziele = musterZiele(null, spur, bkRegler);
    const felder: Record<string, { regler: number; umrechnung: Umrechnung }> = {};
    for (const f of ['cutoff', 'resonance']) {
      const z = ziele(f);
      const m = z && 'ziel' in z ? /^geraet\.k(\d+)$/.exec(z.ziel) : null;
      if (z && 'ziel' in z && m) felder[f] = { regler: Number(m[1]), umrechnung: z.umrechnung as Umrechnung };
    }
    return { art: 'bk', graph: i.graph, felder };
  }
  if (i.surge) {
    if (!ccZuordnungVollstaendig(i.surge.cc_zuordnung)) return { art: 'keins', grund: 'The Surge host reports no CC 74/71 mapping (cc_zuordnung missing in its status file)' };
    const kanal = i.surge.ziel === undefined || i.surge.ziel === null ? 1 : midiKanalVonZiel(i.surge.ziel);
    if (kanal !== 1) return { art: 'keins', grund: `The Surge CC mapping holds on MIDI channel 1 only; this stream's target is ${i.surge.ziel}` };
    return { art: 'midi', klang: i.surge.klang,
      felder: { cutoff: { cc: SURGE_CC.cutoff, umrechnung: SURGE_FELDER.cutoff.umrechnung }, resonance: { cc: SURGE_CC.resonance, umrechnung: SURGE_FELDER.resonance.umrechnung } } };
  }
  return { art: 'keins' };
}

export class LiveFelder {
  private readonly ordner: () => { strom: number; ordner: string }[];
  private readonly instrument: (strom: number) => StromInstrument;
  private readonly bkRegler: BkRegler;
  private readonly surgeZeilen: () => readonly SurgeZeile[] | null;
  private readonly fehler: (ordner: string, e: Error) => void;
  private readonly schreibe: (datei: string, inhalt: string) => void;
  private readonly zuletzt = new Map<string, string>();   // folder -> text written last (an unchanged file is not written again: the generator re-reads on every write)
  constructor(o: { ordner: () => { strom: number; ordner: string }[]; instrument: (strom: number) => StromInstrument; bkRegler: BkRegler;
    surgeZeilen?: () => readonly SurgeZeile[] | null; fehler?: (ordner: string, e: Error) => void; schreibe?: (datei: string, inhalt: string) => void }) {
    this.ordner = o.ordner; this.instrument = o.instrument; this.bkRegler = o.bkRegler; this.surgeZeilen = o.surgeZeilen ?? (() => VORGABE_ZEILEN); this.fehler = o.fehler ?? (() => {}); this.schreibe = o.schreibe ?? atomar;
  }

  /** The table of the instrument of a stream as veroeffentliche would write it, without writing: for the write-time hints of a folder that has no felder.json yet. */
  tabelleFuer(strom: number): FelderDatei {
    return felderTabelleVon(this.instrument(strom), this.bkRegler, this.surgeZeilen() ?? VORGABE_ZEILEN);
  }

  /** Write felder.json of every stream folder that holds a pattern (strom1.js), also at server start, where an old file of another instrument must not stay.
   *  A folder without a pattern is left alone (refused writes and the routes without a live project must leave the stream folders untouched); the
   *  pattern writes (POST /strudel, /strudel/gruppe) call this right after the pattern landed, the generator picks the file up within 100 ms. */
  veroeffentliche(): void {
    const zeilen = this.surgeZeilen() ?? VORGABE_ZEILEN;   // read once per call, not once per stream folder
    for (const { strom, ordner } of this.ordner()) {
      try {
        if (!fs.existsSync(path.join(ordner, 'strom1.js'))) { this.zuletzt.delete(ordner); continue; }
        const text = JSON.stringify(felderTabelleVon(this.instrument(strom), this.bkRegler, zeilen));
        const datei = path.join(ordner, FELDER_DATEI);
        if (this.zuletzt.get(ordner) !== text || !fs.existsSync(datei)) {
          this.schreibe(datei, text);
          this.zuletzt.set(ordner, text);
        }
        fs.rmSync(path.join(ordner, FILTERZIEL_DATEI_ALT), { force: true });   // an orphan of the stromfilter build: the generator would read it as an alias
      } catch (e) { this.fehler(ordner, e as Error); }   // one broken folder must not stop the others
    }
  }
}
