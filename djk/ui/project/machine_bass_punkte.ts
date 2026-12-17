import { LOWLINE_GRAPH, RAWLINE_GRAPH } from './model_types.ts';

// Groovebox lowline: the six step lanes of the bass voice and the rule every writer of a bass cell keeps (spec 3.5): a `sprung` point on the start
// of every note in each of the six lanes (the neutral value where nothing is written), none where no note starts. Pure: no project access.

/** The six step lanes of the bass voice: the name in `werte`, the latched knob, the range in the unit of the alias, the neutral value (the default of the
 *  knob) and whether the knob is stepped. Compared with the knob table of lowline_vorgaben.py by a test. A lane position is (value - lo) / (hi - lo). */
export const BASS_BAHNEN: readonly BassBahn[] = [
  { alias: 'acc', k: 25, lo: 0, hi: 1, neutral: 0, ganz: false },
  { alias: 'slide', k: 26, lo: 0, hi: 1, neutral: 0, ganz: false },
  { alias: 'penv', k: 27, lo: 0, hi: 9, neutral: 0, ganz: true },
  { alias: 'penvd', k: 28, lo: 1, hi: 9, neutral: 5, ganz: true },
  { alias: 'mod', k: 29, lo: -64, hi: 64, neutral: 0, ganz: true },
  { alias: 'tune', k: 30, lo: -50, hi: 50, neutral: 0, ganz: false },
];

type BassBahn = { alias: string; k: number; lo: number; hi: number; neutral: number; ganz: boolean };
/** `akzentVelocity`: the voice also accents on a note velocity >= AKZENT_VEL (spec 3.2), so a writer that leaves the cell (arrangement, MIDI file) sets
 *  velocity 127 on a step whose `acc` lane is on, and the accent survives where the lock lanes are not read. Absent: the velocity is not touched. */
export type BassProfil = {
  bahnen: readonly BassBahn[]; gleitzeitKnopf: number | null; akzentVelocity?: boolean;
  /** `akzentBahnAusVel`: the voice accents from the lane `acc` only (lowline reads no velocity), so a note that is written with velocity 127 where a
   *  cell is edited by notes (a REC take, the hand) also sets its `acc` lane. Absent (rawline): the voice reads the velocity itself. */
  akzentBahnAusVel?: boolean;
  /** `slideZiel`: a slide is "overlap + lane `slide` = 1 on the TARGET note" (the voice glides on a legato note whose slide lock is set, spec 2.2), so
   *  every writer of a cell puts the lock on the note the overlap reaches into. Absent (lowline): the lane value sits on the note that reaches over. */
  slideZiel?: boolean;
  /** `textGate`: the length of a plain note of the text notation as a share of its cell (a tie holds longer); absent: the whole cell. rawline: 50 % like
   *  RW_GATE of the housing, so notes that touch are no legato by accident. */
  textGate?: number;
  /** `nurProfilBahnen`: a lock lane is allowed on the profile lanes only, not on every knob the graph latches (rawline latches k17 per note, which stays a
   *  plain sound knob in the sequencer). Absent (lowline): every latched knob takes a lane. */
  nurProfilBahnen?: boolean;
};
/** Velocity of an accented step written to the arrangement and to a MIDI file (the voice accents from 120/127). */
export const AKZENT_VEL = 127;
/** An `acc` lane position from which a step counts as accented. */
export const AKZENT_AB = 0.5;

/** The bass profile per voice graph: its step lanes and the knob (1-based) that holds the derived slide time (null: none, the graph has its own slide-time
 *  knob). A graph in this table is the track kind `bass`. The rawline lanes are the first two of lowline (same meaning, same knob numbers). */
export const BASS_PROFILE: Record<string, BassProfil> = {
  [LOWLINE_GRAPH]: { bahnen: BASS_BAHNEN, gleitzeitKnopf: 31, akzentVelocity: true, akzentBahnAusVel: true, slideZiel: true, textGate: 0.5 },
  [RAWLINE_GRAPH]: { bahnen: BASS_BAHNEN.slice(0, 2), gleitzeitKnopf: null, akzentVelocity: true, slideZiel: true, textGate: 0.5, nurProfilBahnen: true },
};
/** The profile of a graph; null for a graph that is not a bass voice. */
export const bassProfil = (graph: unknown): BassProfil | null => (typeof graph === 'string' && Object.hasOwn(BASS_PROFILE, graph) ? BASS_PROFILE[graph] : null);
export const istBassGraph = (graph: unknown): boolean => bassProfil(graph) !== null;
/** The profile of a bass track whose graph is not known (a caller that passes no graphs): the machine type decides where the caller knows it
 *  (`rawline` -> the rawline row), else the old rule, the lowline row. A known graph always wins. */
export const bassProfilOderLowline = (graph: unknown, typ?: string): BassProfil =>
  bassProfil(graph) ?? BASS_PROFILE[typ === 'rawline' ? RAWLINE_GRAPH : LOWLINE_GRAPH];

const EPS = 1e-6;
const rund6 = (x: number): number => Math.round(x * 1e6) / 1e6;
/** The neutral value of a lane as a lane position (value - lo) / (hi - lo). */
export const bassNeutral = (b: BassBahn): number => rund6((b.neutral - b.lo) / (b.hi - b.lo));

type Punkt = { beat: number; wert: number; form?: string };
type Bahn = { ziel: string; punkte: Punkt[] };

/** Brings the lanes of a bass cell (`bahnen`: the six of lowline unless the track's profile says otherwise; a plain cell object, its notes already
 *  changed) in line with a note diff. Every added note start without a
 *  point gets one with the neutral value; a lane the cell does not have yet is created with a point on every note start. The `sprung` points at the
 *  beats of removed notes go unless another note still starts there (a deleted step takes its points), and a lane that ends up without points goes.
 *  Points of the notes that stay, lanes of other knobs and points of another form are not touched: the lanes are the writer's own data.
 *  A note added after the others therefore never inherits a value of the one before. */
export function gleicheBassBahnenAb(zelle: { noten?: unknown; huellkurven?: unknown }, neu: number[], weg: number[],
  bahnen: readonly BassBahn[] = BASS_BAHNEN): void {
  const noten = Array.isArray(zelle.noten) ? (zelle.noten as { beat?: unknown }[]) : [];
  const starts = [...new Set(noten.flatMap((n) => (typeof n.beat === 'number' ? [n.beat] : [])))].sort((a, b) => a - b);
  const huell: Bahn[] = Array.isArray(zelle.huellkurven) ? (zelle.huellkurven as Bahn[]) : [];
  const gleich = (a: number, b: number): boolean => Math.abs(a - b) < EPS;
  const hatStart = (t: number): boolean => starts.some((s) => gleich(s, t));
  const gone = weg.filter((t) => !hatStart(t));
  for (const b of bahnen) {
    const ziel = `geraet.k${b.k}`;
    let bahn = huell.find((h) => h.ziel === ziel);
    if (!bahn && starts.length === 0) continue;
    const voll = !bahn;
    if (!bahn) { bahn = { ziel, punkte: [] }; huell.push(bahn); }
    bahn.punkte = bahn.punkte.filter((q) => q.form !== 'sprung' || !gone.some((t) => gleich(t, q.beat)));
    for (const t of voll ? starts : neu) {
      if (!bahn.punkte.some((q) => gleich(q.beat, t))) bahn.punkte.push({ beat: t, wert: bassNeutral(b), form: 'sprung' });
    }
    bahn.punkte.sort((x, y) => x.beat - y.beat);
  }
  const rest = huell.filter((h) => h.punkte.length > 0);
  if (rest.length > 0) zelle.huellkurven = rest; else delete zelle.huellkurven;
}

/** Sets the `acc` lane to 1 on the note starts `beats` (the lane has a neutral point there already, see `gleicheBassBahnenAb`). */
export function setzeAkzentBahn(zelle: { huellkurven?: unknown }, beats: number[], bahnen: readonly BassBahn[]): void {
  const b = bahnen.find((x) => x.alias === 'acc');
  const huell = Array.isArray(zelle.huellkurven) ? (zelle.huellkurven as Bahn[]) : [];
  const bahn = b ? huell.find((h) => h.ziel === `geraet.k${b.k}`) : undefined;
  if (!b || !bahn) return;
  for (const t of beats) for (const q of bahn.punkte) if (Math.abs(q.beat - t) < EPS && q.form === 'sprung') q.wert = rund6((1 - b.lo) / (b.hi - b.lo));
}
