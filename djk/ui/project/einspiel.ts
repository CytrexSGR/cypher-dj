// Live play-in engine (plan 2026-12-16 live-einspielen, slice S1): pure rules that turn played notes (raw core beats) into cell steps with a chosen
// quantisation. No state, no clock, no I/O: the caller passes beats, the cell and the settings. The recording pass logic (project/machine_recording.ts)
// and the live side (areas/live/machine_recording.ts) call this; nothing here imports them.
//
// Units. Every beat in this file is a CORE beat (what /e/note reports). A cell plays `tempo_faktor` times faster than its own beats, so the step of a cell is
// `schritt / tempo_faktor` core beats (zellSchrittBeats). `versatz` of a note is a whole percent of ONE CELL STEP
// (project/machine_ausrollen.ts: versatz / 100 * sb), not of a sixteenth (a clip note of the workbench or the tracker still counts a
// sixteenth; that is another code path); the unit cancels, so the engine
// computes it in core beats against the core step.
//
// Known limits, all by design of the machine: (1) `zelle` ignores a numeric swing of the bar (only the machine swing counts, as today); the UI greys the SWING
// knob there. (2) In pp2 one step sounds at two positions of the pass whose parity differs, so the swing compensation of `versatz` holds for the position
// the note was played at, not for the mirrored one. (3) In rnd the pass is a draw per pass index that the recording does not know: the played position counts
// as the step and the swing is compensated for that position only.
//
// Pipeline for one note: latency correction (latenzBeats) -> quantisiereZeit (the grid time, strength applied) -> zuSchritt (step, pass, versatz against the
// SWUNG position of the step the machine plays). `einspielNote` / `einspielTake` run all of it.
import type { MaschinenZelle } from './model_types.ts';
import { passSchritte, reihenfolge, schrittBeats, swingSchrittBeats } from './machine_direction.ts';
import { naechste, rasterBeatsRolle } from '../public/production/notes_tools.js';

/** The pattern lengths the live machines offer, in steps (public/maschine/length_choice.js `LAENGEN_WAHL`). */
export const MUSTER_LAENGEN: readonly number[] = [4, 8, 16, 32];

/**
 * The raster chips of the play-in bar. `zelle` snaps to the step of the cell (today's behaviour, the default); `off` keeps the played time (the rest goes
 * into `versatz`); the others are the ids of ROLL_RASTER (public/production/notes_tools.js).
 */
export type RasterId = 'zelle' | 'off' | '1/4' | '1/8' | '1/8T' | '1/16' | '1/16T' | '1/32';
export const RASTER_IDS: readonly RasterId[] = ['zelle', 'off', '1/4', '1/8', '1/8T', '1/16', '1/16T', '1/32'];
export type VelArt = 'roh' | 'weich' | 'hart' | '100';
export const VEL_ARTEN: readonly VelArt[] = ['roh', 'weich', 'hart', '100'];

export const VERSATZ_MAX = 95;                // versatz is a whole number -95..95 without 0 (project/model_check_parts.ts)
export const SWING_MIN = 50, SWING_MAX = 80;  // the machine swing range (public/maschine/lowline.js, Maschine.swing)
export const TAKT_MIN = 2, TAKT_MAX = 12;     // beats per bar the core counts (`/k/taktart`)

/** What the play-in bar holds per track: raster, strength in percent (0..100), swing (`'M'` = the machine's own, else 50..80) and the velocity curve. */
export interface EinspielEinstellung { raster: RasterId; staerke: number; swing: 'M' | number; vel: VelArt }
export const EINSPIEL_VORGABE: Readonly<EinspielEinstellung> = Object.freeze({ raster: 'zelle', staerke: 100, swing: 'M', vel: 'roh' });

/** One played note as the core reported it: raw core beats (before the latency correction), `aus_beat` = note off (absent: still open). */
export interface RohEreignis { beat: number; aus_beat?: number; ton: number; vel: number; versatz_samples?: number }
/** A note ready for the cell: like AufNote of project/machine_recording.ts plus `versatz` (percent of one cell step, never 0, absent = none). */
export interface EinspielNote { schritt: number; durchlauf: number; ton: number; vel: number; schritte: number; versatz?: number }

/** The parts of a cell the engine reads. */
export type EinspielZelle = Pick<MaschinenZelle, 'laenge_beats' | 'tempo_faktor' | 'schritt' | 'richtung' | 'swing'>;

const EPS = 1e-9;
const mod = (a: number, n: number): number => ((a % n) + n) % n;
const runde = (x: number): number => Math.round(x * 1e9) / 1e9;
const nullfrei = (x: number): number => x + 0;   // turns -0 into 0

// ---------- names ----------

/**
 * One name for a raster. Accepts the ids of ROLL_RASTER (`1/8T`) and the lower-case spelling of SCHRITT_WERTE / ARP_RATEN (`1/16t`, `1/8t`), `zelle` / `off`
 * in any case; null for everything else (`bar`, `1/4T`, a number). Those tables keep their spelling (stored data); only the engine maps.
 */
export function rasterId(name: unknown): RasterId | null {
  if (typeof name !== 'string') return null;
  const s = name.trim().toLowerCase();
  return RASTER_IDS.find((id) => id.toLowerCase() === s) ?? null;
}

/** Beats of one raster slot (core beats); null for `zelle` and `off` (no fixed width: the cell decides / there is none) and for an unknown id. */
export function rasterBeats(id: unknown): number | null {
  const r = rasterId(id);
  if (r === null || r === 'zelle' || r === 'off') return null;
  return rasterBeatsRolle(r);
}

// ---------- the cell ----------

// sb = the step of the cell in core beats; ssb = the grid the swing counts in (core beats; = sb unless the cell is a 1/32 cell
// of a machine that swings on the sixteenth)
interface Geometrie { sb: number; ssb: number; L: number; P: number; richtung: MaschinenZelle['richtung']; swingM: number }

function tempoFaktor(zelle: EinspielZelle): number {
  const f = zelle.tempo_faktor ?? 1;
  if (!Number.isFinite(f) || f <= 0) throw new RangeError('cell has no usable tempo_faktor');
  return f;
}

/** Beats of one cell step in CORE beats: `schritt` (a quarter beat unless the cell says otherwise) divided by `tempo_faktor`. */
export const zellSchrittBeats = (zelle: EinspielZelle): number => schrittBeats(zelle) / tempoFaktor(zelle);

/** The swing the machine uses for a cell: the cell's own, else the machine's, else 50 (machine_ausrollen.ts: `z.swing ?? m.swing ?? 50`). */
export const maschinenSwing = (zelle: Pick<MaschinenZelle, 'swing'>, swingMaschine?: number): number => zelle.swing ?? swingMaschine ?? 50;

function geometrie(zelle: EinspielZelle, swingM: number | undefined, typ?: string, mitSwing = false): Geometrie {
  const f = tempoFaktor(zelle);
  const L = Math.round(zelle.laenge_beats / schrittBeats(zelle));
  if (!Number.isFinite(L) || L < 1) throw new RangeError('cell has no usable length');
  // the cell's own swing wins, as in machine_ausrollen.ts (`z.swing ?? m.swing ?? 50`): swingM is the machine's (m.swing)
  const s = zelle.swing ?? swingM ?? 50;
  if (!Number.isFinite(s) || s < SWING_MIN || s > SWING_MAX) throw new RangeError(`swing ${SWING_MIN}..${SWING_MAX} expected`);
  // `typ` absent: the cell step swings (the rule of every cell at 1/16); present: swingSchrittBeats of project/maschine_richtung.ts. A 1/32 cell with swing
  // needs its type: TAKT, RB-338 and LOWLINE swing on the sixteenth, so a forgotten type would quantise to the wrong grid
  // without any sign. RAWLINE passes 'rawline'.
  if (mitSwing && typ === undefined && s !== 50 && Math.abs(schrittBeats(zelle) - 0.125) < 1e-9) throw new TypeError(
      "a 1/32 cell with swing needs the machine type (typ): 'rawline' swings on the cell step, every other machine on the sixteenth");
  const ssb = (typ === undefined ? schrittBeats(zelle) : swingSchrittBeats(zelle, typ)) / f;
  return { sb: schrittBeats(zelle) / f, ssb, L, P: passSchritte(L, zelle.richtung), richtung: zelle.richtung, swingM: s };
}

/** The steps of the cell (4, 8, 16, 32 in the live machines). */
export const zellSchritte = (zelle: EinspielZelle): number => geometrie(zelle, undefined).L;

/** The steps of one pass (longer than the cell for pp and pp2). */
export const passSchritteZelle = (zelle: EinspielZelle): number => geometrie(zelle, undefined).P;

/** One pass in CORE beats: what a "Durchlauf" lasts (1 to 8 beats at 1/16 and 4 to 32 steps; never call it a bar). */
export function durchlaufBeats(zelle: EinspielZelle): number {
  const g = geometrie(zelle, undefined);
  return g.P * g.sb;
}

// The cell step that sounds at `pos` of a pass. bwd, pp and pp2 are fixed orders and map back exactly; the pass of rnd is a draw per pass index that the
// recording does not know, so for rnd the played position counts as the step (the same rule as project/machine_recording.ts `schrittAn`, pinned by a test).
const schrittAn = (g: Geometrie, pos: number): number => (
  g.richtung === undefined || g.richtung === 'fwd' || g.richtung === 'rnd' ? pos : reihenfolge(g.L, g.richtung)[pos]);

// Where the machine plays the step at pass position `pos` of pass 0, relative to the pass start, in core beats: the odd steps of the SWING grid at the POSITION
// (not the odd steps of the cell: they differ for bwd and pp) are moved by ssb * (2 * swing / 100 - 1) (machine_ausrollen.ts `verschiebung`, which counts the
// position of the pass). On a 1/32 cell of TAKT, RB-338, LOWLINE and the free box the swing grid is the sixteenth, so two positions share one swing step.
const lage = (g: Geometrie, j: number): number => {
  const p = mod(j, g.P);
  return j * g.sb + (Math.floor(p * g.sb / g.ssb + 1e-6) % 2 === 1 ? g.ssb * (2 * g.swingM / 100 - 1) : 0);
};

/**
 * Can the cell carry this raster? The grid must not be finer than the cell step: slots per beat of the raster <= steps per beat of the cell, so every slot
 * meets a step of its own and the rest between the steps goes into `versatz`. `zelle` and `off` always fit. An unknown raster does not.
 */
export function tragbar(raster: unknown, zelle: EinspielZelle): boolean {
  const id = rasterId(raster);
  if (id === null) return false;
  if (id === 'zelle' || id === 'off') return true;
  const r = rasterBeats(id);
  return r !== null && r * (1 + EPS) >= zellSchrittBeats(zelle);
}

/** The rasters a cell can carry, in chip order. */
export const tragbareRaster = (zelle: EinspielZelle): RasterId[] => RASTER_IDS.filter((id) => tragbar(id, zelle));

// ---------- quantise ----------

export interface QuantOpt {
  anker: number;                 // core beat where pass 0 starts (the grid and the steps count from here)
  raster: RasterId;
  staerke: number;               // percent 0..100: beat' = beat + (grid - beat) * staerke / 100
  swing: 'M' | number;           // 'M' = the machine's own swing, else 50..80 percent on the raster grid
  zelle?: EinspielZelle;         // needed for raster `zelle` and for swing 'M'
  swingM?: number;               // the MACHINE's swing (m.swing); a swing of the cell itself wins over it (see maschinenSwing); default 50
  // the machine type (Maschine.typ): decides the swing grid of a 1/32 cell (swingSchrittBeats); REQUIRED for a 1/32 cell with swing (throws without)
  typ?: string;
}

function pruefeQuant(o: QuantOpt): { staerke: number; swing: 'M' | number } {
  if (!Number.isFinite(o.anker)) throw new RangeError('anker must be finite');
  if (rasterId(o.raster) === null) throw new RangeError(`unknown raster ${String(o.raster)}`);
  if (!Number.isFinite(o.staerke)) throw new RangeError('staerke must be finite');
  if (o.swing !== 'M' && !(Number.isFinite(o.swing) && o.swing >= SWING_MIN && o.swing <= SWING_MAX)) {
    throw new RangeError(`swing 'M' or ${SWING_MIN}..${SWING_MAX} expected`);
  }
  return { staerke: Math.min(100, Math.max(0, o.staerke)), swing: o.swing };
}

// The grid time of a beat and (for a full-strength snap) the cell step the grid slot belongs to; the step is a hint for zuSchritt that keeps two slots from
// meeting in one step when the grid swing and the machine swing differ.
function rasterPunkt(beat: number, o: QuantOpt): { beat_q: number; lane?: number } {
  if (!Number.isFinite(beat)) throw new RangeError('beat must be finite');
  const { staerke, swing } = pruefeQuant(o);
  const id = rasterId(o.raster)!;
  if (id === 'off') return { beat_q: beat };
  const rel = beat - o.anker;
  const g = o.zelle ? geometrie(o.zelle, o.swingM, o.typ, true) : null;
  let ziel: number, lane: number | undefined;
  if (id === 'zelle') {
    if (!g) throw new TypeError("raster 'zelle' needs the cell");
    // exactly today's quantisiere(): round to the step on the unswung lattice, then the step sounds where the machine puts it
    const j = nullfrei(Math.round(rel / g.sb));
    ziel = o.anker + lage(g, j); lane = j;
  } else {
    const r = rasterBeats(id)!;
    if (swing === 'M' && !g) throw new TypeError("swing 'M' needs the cell");
    // 'M' follows the machine only where the grid IS the machine's step grid (raster = cell step); every other raster is straight (the machine swings its
    // own steps, a 1/8 on the cell's 1/16 lands on even steps anyway, and a triplet is no swing)
    const sw = swing === 'M' ? (Math.abs(r / g!.ssb - 1) < EPS ? g!.swingM : 50) : swing;
    // the grid repeats every pair (2 * r): shift a beat before the anchor into the positive range, where naechste() looks
    const n = rel < 0 ? Math.ceil(-rel / (2 * r)) + 1 : 0;
    const p = naechste(rel + n * 2 * r, r, sw, Infinity);
    const m = Math.floor(p / (2 * r) + EPS), rest = p - m * 2 * r;
    const k = 2 * m + (rest < r / 2 ? 0 : 1) - 2 * n;   // the slot index: even slots sit on k * r, odd ones are moved by the swing
    ziel = o.anker + p - n * 2 * r;
    if (g) lane = Math.round(k * r / g.sb + EPS);
  }
  const beat_q = staerke >= 100 ? ziel : runde(beat + (ziel - beat) * staerke / 100);
  return staerke >= 100 && lane !== undefined ? { beat_q, lane } : { beat_q };
}

/**
 * The grid time of a played beat (core beats): the nearest slot of the raster, moved by the swing, then `beat + (slot - beat) * staerke / 100`.
 * `off` keeps the beat. `zelle` is the step of the cell as the recording rounds it today, as the machine sounds it (with its swing).
 */
export const quantisiereZeit = (beat: number, o: QuantOpt): number => rasterPunkt(beat, o).beat_q;

// ---------- from a time to a step ----------

export interface SchrittOpt {
  anker: number;                 // core beat where pass 0 starts
  zelle: EinspielZelle;
  swingM?: number;               // the MACHINE's swing (m.swing); a swing of the cell itself wins over it; default 50
  typ?: string;                  // the machine type, see QuantOpt
  lane?: number;                 // hint: the step (counted from the anchor over all passes) the grid slot belongs to; used when it fits
}
export interface SchrittLage { schritt: number; durchlauf: number; versatz?: number }

/**
 * The cell step, the pass and the `versatz` that make the machine sound the note at `beatQ`.
 * - The step is the nearest SWUNG step position (the machine moves the odd positions of a pass), the rest goes into `versatz`: whole percent of the cell
 *   step against the swung position, never 0 (the field is absent), at most +-95. A rest that does not fit moves the note to the neighbouring step.
 * - A note that would start behind the end of its pass (the machine drops those) goes to the first step of the next pass.
 * - A negative `versatz` on the FIRST POSITION of the pass is dropped: the machine clamps a start before the pass to 0, so the model says what sounds. Only the
 *   position counts: in pp2 step 0 also sounds at the last position, where a negative `versatz` is real.
 * - `richtung`: the step is the one the pass position plays (bwd, pp, pp2 exactly; rnd: the played position).
 */
export function zuSchritt(beatQ: number, o: SchrittOpt): SchrittLage {
  if (!Number.isFinite(beatQ) || !Number.isFinite(o.anker)) throw new RangeError('beat must be finite');
  const g = geometrie(o.zelle, o.swingM, o.typ, true);
  const rel = beatQ - o.anker;
  const versatzBei = (j: number): number => nullfrei(Math.round(100 * (rel - lage(g, j)) / g.sb));
  // true when the note, put on step j with this versatz, still starts inside its pass (the machine drops later hits: `start < L - EPS`)
  const imDurchlauf = (j: number, v: number): boolean => lage(g, mod(j, g.P)) + v * g.sb / 100 < g.P * g.sb - 1e-6 * g.sb;
  const passt = (j: number): boolean => { const v = versatzBei(j); return Math.abs(v) <= VERSATZ_MAX && imDurchlauf(j, v); };
  const j0 = Math.round(rel / g.sb);
  let nah = j0, best = Infinity;
  for (let j = j0 - 2; j <= j0 + 2; j++) {
    const d = Math.abs(rel - lage(g, j));
    if (d < best - EPS) { best = d; nah = j; }
  }
  const kandidaten = [...(o.lane !== undefined && Number.isInteger(o.lane) ? [o.lane] : []), nah, nah + 1, nah - 1];
  let j = kandidaten.find(passt);
  let v: number;
  if (j === undefined) {
    // Nothing fits. That happens on a 1/32 cell of TAKT / RB-338 / LOWLINE above swing ~72: the swung odd sixteenth moves by up to 1.2 steps, so no versatz of
    // +-95 percent reaches the time between step 1 and the swung step 2. The machine cannot sound that time; we take the representable time nearest to it
    // (the error is at most half the gap: 0.019 beat = ~10 ms at 120 BPM at swing 80, 0 up to swing 72). Steps 3 and 4 then sound together (swing 75) or
    // swapped (above 75): that is the swing rule of the machine, not an error of the quantiser.
    let best2 = Infinity; j = nah; v = 0;
    for (let c = nah - 2; c <= nah + 2; c++) {
      let cv = Math.max(-VERSATZ_MAX, Math.min(VERSATZ_MAX, versatzBei(c)));
      if (!imDurchlauf(c, cv)) cv = Math.max(0, Math.min(VERSATZ_MAX, cv));
      if (!imDurchlauf(c, cv)) continue;
      const err = Math.abs(rel - (lage(g, c) + cv * g.sb / 100));
      if (err < best2 - EPS) { best2 = err; j = c; v = cv; }
    }
  } else v = versatzBei(j);
  const pos = mod(j, g.P), schritt = schrittAn(g, pos);
  if (v < 0 && pos === 0) v = 0;
  return { schritt, durchlauf: nullfrei(Math.floor(j / g.P)), ...(v !== 0 ? { versatz: v } : {}) };
}

// ---------- length, velocity, latency ----------

/** The length of a note in steps: 1 .. the cell steps, from the played on and off (like laengeSchritte of project/machine_recording.ts). */
export function laenge(anBeat: number, ausBeat: number, zelle: EinspielZelle): number {
  if (!Number.isFinite(anBeat) || !Number.isFinite(ausBeat)) throw new RangeError('beat must be finite');
  const g = geometrie(zelle, undefined);
  return Math.min(g.L, Math.max(1, Math.round((ausBeat - anBeat) / g.sb)));
}

// The exponents of the soft and the hard curve: soft lifts a light touch (less force reaches a high value, as the "soft" curve of a keyboard), hard asks for
// more force. Monotone, 1 stays 1, 127 stays 127. The values are a choice of the engine, not a measurement of a device.
export const VEL_WEICH = 0.7, VEL_HART = 1.4;

/** The velocity of a played note after the chosen curve: whole number 1..127. `roh` = as played, `100` = fixed 100. */
export function velKurve(vel: number, art: VelArt): number {
  if (!Number.isFinite(vel)) throw new RangeError('vel must be finite');
  const roh = Math.min(127, Math.max(1, Math.round(vel)));
  switch (art) {
    case 'roh': return roh;
    case '100': return 100;
    case 'weich': return 1 + Math.round(126 * ((roh - 1) / 126) ** VEL_WEICH);
    case 'hart': return 1 + Math.round(126 * ((roh - 1) / 126) ** VEL_HART);
    default: throw new RangeError(`unknown velocity curve ${String(art)}`);
  }
}

/** The sample rate the core runs at (the latency of the path to the ear is counted in these samples). */
export const KERN_RATE = 48000;

/** Samples to core beats at a constant tempo (the same simplification as MidiTakeAngabe in project/recording.ts: no tempo ramp inside a take). */
export function latenzBeats(samples: number, rate: number, bpm: number): number {
  if (!Number.isFinite(samples) || !(rate > 0) || !(bpm > 0) || !Number.isFinite(rate) || !Number.isFinite(bpm)) {
    throw new RangeError('samples, rate and bpm must be usable');
  }
  return samples / rate * bpm / 60;
}

/**
 * How late the player's note is against what he heard: `ausgang_vorhalt` (it contains the PDC already, no PDC on top)
 * plus the device's `midi.versatz_samples`.
 */
export const latenzSamples = (ausgangVorhalt: number, geraeteVersatz: number): number => Math.max(0, ausgangVorhalt || 0) + Math.max(0, geraeteVersatz || 0);

// ---------- one note, one take ----------

export interface EinspielKontext {
  anker: number; zelle: EinspielZelle; swingM?: number;   // swingM: the machine's swing (m.swing), the cell's own wins
  // the machine type (Maschine.typ): required for a 1/32 cell with swing (the swing grid of TAKT, RB-338, LOWLINE is the sixteenth, RAWLINE's the cell step)
  typ?: string;
  latenz?: { rate: number; bpm: number; vorhalt_samples: number };   // absent: no correction
}

/** A raw event as the cell takes it: latency corrected, quantised, with step, pass, length, velocity curve and `versatz`. */
export function einspielNote(roh: RohEreignis, e: EinspielEinstellung, k: EinspielKontext): EinspielNote {
  const spaet = k.latenz ? latenzBeats(latenzSamples(k.latenz.vorhalt_samples, roh.versatz_samples ?? 0), k.latenz.rate, k.latenz.bpm) : 0;
  const an = roh.beat - spaet;
  const aus = roh.aus_beat === undefined ? an : roh.aus_beat - spaet;
  const q = rasterPunkt(an, { anker: k.anker, raster: e.raster, staerke: e.staerke, swing: e.swing, zelle: k.zelle, swingM: k.swingM, typ: k.typ });
  const s = zuSchritt(q.beat_q, { anker: k.anker, zelle: k.zelle, swingM: k.swingM, typ: k.typ, lane: q.lane });
  return { ...s, ton: roh.ton, vel: velKurve(roh.vel, e.vel), schritte: roh.aus_beat === undefined ? 1 : laenge(an, aus, k.zelle) };
}

/** QUANT LETZTE: the kept raw events of a take, written again with the setting that is chosen now (the order of the events stays). */
export const einspielTake = (roh: readonly RohEreignis[], e: EinspielEinstellung, k: EinspielKontext): EinspielNote[] => roh.map((r) => einspielNote(r, e, k));

// ---------- start modes: pass start, count-in ----------

/** LOOP: the first pass start (anchor + n * pass) at or after `jetzt`; a start less than 1e-6 beat behind `jetzt` still counts as now. */
export function naechsterDurchlauf(jetzt: number, anker: number, durchlaufBeat: number): number {
  if (![jetzt, anker, durchlaufBeat].every(Number.isFinite) || !(durchlaufBeat > 0)) throw new RangeError('beats must be finite, the pass longer than 0');
  return anker + Math.ceil((jetzt - anker) / durchlaufBeat - 1e-6) * durchlaufBeat;
}

/** VORZ: the first pass start that leaves at least one bar (`proTakt` beats, 2..12) to count in. The count-in is `ab_beat - jetzt` beats long. */
export function einzaehlStart(o: { jetzt: number; anker: number; durchlaufBeat: number; proTakt: number }): { ab_beat: number; einzaehl_beats: number } {
  if (!Number.isInteger(o.proTakt) || o.proTakt < TAKT_MIN || o.proTakt > TAKT_MAX) throw new RangeError(`proTakt ${TAKT_MIN}..${TAKT_MAX} expected`);
  const ab = naechsterDurchlauf(o.jetzt + o.proTakt, o.anker, o.durchlaufBeat);
  return { ab_beat: ab, einzaehl_beats: ab - o.jetzt };
}

/** The number the count-in shows at `beat`: the whole beats left until `ab_beat` (3 2 1 in 3/4), only inside the last bar; otherwise null. */
export function einzaehlZahl(beat: number, abBeat: number, proTakt: number): number | null {
  const n = Math.ceil(abBeat - beat - 1e-6);
  return n >= 1 && n <= proTakt ? n : null;
}
