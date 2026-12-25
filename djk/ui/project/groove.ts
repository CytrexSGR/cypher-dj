// GROOVE: the feel of one loop on another. Timing and accents per sixteenth of a bar, laid over the drum tracks of a groove machine by `amount`.
// Pure: no project access, no I/O. The stored cells are never touched; the unroller (machine_ausrollen.ts) shifts and weighs the hits it makes, so
// amount 0 is the written pattern again. The setting carries its own 16 values, so it survives save, load and a copy without looking anything up.
// time: percent of a sixteenth, positive = late. accent: percent of the written velocity.

/** `track`: the number (from 1) of the track of this machine the feel was read from; that track plays as written, it has the feel already. */
export interface MachineGroove { amount: number; name: string; time: number[]; accent: number[]; track?: number }
/** A source hit for a groove: its sixteenth from the start of the source, its offset in percent of a sixteenth, its velocity 1..127. */
export interface GrooveHit { step: number; off: number; vel: number }

export const GROOVE_STEPS = 16;
export const GROOVE_TIME_MAX = 50;
export const GROOVE_ACCENT_MIN = 25, GROOVE_ACCENT_MAX = 150;
const NAME_MAX = 60;
/** The hits one command may bring (four bars of four voices and more). */
const HITS_MAX = 512;

const beat4 = (a: number, b: number, c: number, d: number): number[] => Array.from({ length: GROOVE_STEPS }, (_, i) => [a, b, c, d][i % 4]);
type Feel = Pick<MachineGroove, 'time' | 'accent'>;
export const GROOVES: Readonly<Record<string, Feel>> = {
  straight: { time: beat4(0, 0, 0, 0), accent: beat4(100, 70, 85, 70) },
  'light-swing': { time: beat4(0, 12, 0, 12), accent: beat4(100, 85, 95, 85) },
  shuffle: { time: beat4(0, 30, 0, 30), accent: beat4(100, 70, 90, 75) },
  'pushed-hats': { time: [0, -8, -14, -8, -6, -8, -14, -8, -6, -8, -14, -8, -6, -8, -14, -8], accent: beat4(90, 75, 110, 80) },
  'late-clap': { time: beat4(0, 0, 0, 0).map((_, i) => (i === 4 || i === 12 ? 22 : 0)), accent: beat4(100, 80, 90, 80) },
  'rolling-conga': { time: [0, 10, -4, 16, 0, 12, -6, 18, 0, 10, -4, 14, 2, 12, -6, 20],
    accent: [100, 55, 75, 115, 85, 60, 110, 70, 95, 55, 80, 120, 85, 65, 105, 75] },
  'broken-2step': { time: [0, 0, 0, 24, 0, 18, 0, 6, 0, 0, -8, 24, 0, 18, 0, 10],
    accent: [110, 60, 85, 75, 95, 70, 110, 60, 85, 65, 105, 75, 95, 70, 90, 115] },
  'dub-steppers': { time: beat4(0, 14, 6, 14), accent: beat4(80, 55, 130, 60) },
};
export const GROOVE_NAMES: readonly string[] = Object.keys(GROOVES);
const DEFAULT_GROOVE = 'light-swing';

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const sixteen = (x: unknown, lo: number, hi: number): boolean => Array.isArray(x) && x.length === GROOVE_STEPS
  && x.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi);

/** The feel of a list of hits: per sixteenth the mean offset and the mean velocity against the mean of all. A sixteenth without a hit stays neutral. */
export function grooveOfHits(hits: readonly GrooveHit[]): Feel | null {
  if (hits.length === 0) return null;
  const mean = hits.reduce((s, h) => s + h.vel, 0) / hits.length;
  const at = Array.from({ length: GROOVE_STEPS }, (_, i) => hits.filter((h) => ((h.step % GROOVE_STEPS) + GROOVE_STEPS) % GROOVE_STEPS === i));
  return {
    time: at.map((l) => (l.length ? clamp(Math.round(l.reduce((s, h) => s + h.off, 0) / l.length), -GROOVE_TIME_MAX, GROOVE_TIME_MAX) : 0)),
    accent: at.map((l) => (l.length ? clamp(Math.round(l.reduce((s, h) => s + h.vel, 0) / l.length / mean * 100), GROOVE_ACCENT_MIN, GROOVE_ACCENT_MAX) : 100)),
  };
}

/** The hits of a written cell: every note on its sixteenth, its `versatz` (percent of a step of `stepBeats`) and the swing of the cell as offset. */
export function hitsOfCell(notes: readonly { beat: number; vel: number; versatz?: number }[], stepBeats: number, swing: number): GrooveHit[] {
  return notes.map((n) => {
    const step = Math.floor(n.beat / 0.25 + 1e-6);
    const off = (n.beat - step * 0.25) / 0.25 * 100 + (n.versatz ?? 0) * stepBeats / 0.25
      + (step % 2 === 1 ? (2 * swing / 100 - 1) * 100 : 0);
    return { step, off, vel: n.vel };
  });
}

/** What is wrong with a stored setting, or null. `[field, text]`; field '' = the object itself. */
export function grooveFault(x: unknown): [string, string] | null {
  if (!isObject(x)) return ['', 'an object {amount, name, time, accent} expected'];
  const unknown = Object.keys(x).find((k) => !['amount', 'name', 'time', 'accent', 'track'].includes(k));
  if (unknown) return [`.${unknown}`, 'unknown field'];
  if (x.track !== undefined && !(typeof x.track === 'number' && Number.isInteger(x.track) && x.track >= 1 && x.track <= 64))
    return ['.track', 'a track number from 1 expected'];
  if (!(typeof x.amount === 'number' && Number.isInteger(x.amount) && x.amount >= 0 && x.amount <= 100)) return ['.amount', 'a whole number 0..100 expected'];
  if (typeof x.name !== 'string' || x.name.length < 1 || x.name.length > NAME_MAX) return ['.name', `a text of 1..${NAME_MAX} characters expected`];
  if (!sixteen(x.time, -GROOVE_TIME_MAX, GROOVE_TIME_MAX)) return ['.time', '16 whole numbers -50..50 expected'];
  if (!sixteen(x.accent, GROOVE_ACCENT_MIN, GROOVE_ACCENT_MAX)) return ['.accent', '16 whole numbers 25..150 expected'];
  return null;
}

/** The setting after a change `{amount?, name?}` (a factory groove) or `{amount?, hits, name?}` (a feel read from a loop); null removes it.
 *  A groove chosen for the first time plays at 100 percent. Returns the text of a refusal as a string. */
export function mergeGroove(old: MachineGroove | undefined, change: unknown): { groove: MachineGroove | undefined } | string {
  if (change === null) return { groove: undefined };
  if (!isObject(change)) return 'groove: {amount?, name?, hits?} or null expected';
  const unknown = Object.keys(change).find((k) => !['amount', 'name', 'hits', 'time', 'accent', 'track'].includes(k));
  if (unknown) return `groove.${unknown}: unknown field`;
  const { amount, name, hits } = change;
  if (amount !== undefined && !(typeof amount === 'number' && Number.isInteger(amount) && amount >= 0 && amount <= 100))
    return 'groove.amount: a whole number 0..100 (percent) expected';
  if (name !== undefined && (typeof name !== 'string' || name.length < 1)) return 'groove.name: a text expected';
  let next: MachineGroove | undefined = old ? { ...old } : undefined;
  if (change.time !== undefined || change.accent !== undefined) {   // a whole setting, as a copy of a machine brings it
    const bad = grooveFault(change);
    return bad ? `groove${bad[0]}: ${bad[1]}` : { groove: structuredClone(change) as unknown as MachineGroove };
  }
  if (hits !== undefined) {
    const ok = Array.isArray(hits) && hits.length <= HITS_MAX && hits.every((h) => isObject(h)
      && [h.step, h.off, h.vel].every((n) => typeof n === 'number' && Number.isFinite(n)) && (h.vel as number) > 0);
    const feel = ok ? grooveOfHits(hits as GrooveHit[]) : null;
    if (!feel) return `groove.hits: 1..${HITS_MAX} hits {step, off, vel} expected`;
    next = { amount: old?.amount ?? 100, name: ((name as string) ?? 'from a loop').slice(0, NAME_MAX), ...feel,
      ...(change.track !== undefined ? { track: change.track as number } : {}) };
    const bad = grooveFault(next);
    if (bad) return `groove${bad[0]}: ${bad[1]}`;
  } else if (name !== undefined) {
    if (!Object.hasOwn(GROOVES, name as string)) return `groove.name: one of ${GROOVE_NAMES.join(', ')} expected`;
    const f = GROOVES[name as string];
    next = { amount: old?.amount ?? 100, name: name as string, time: [...f.time], accent: [...f.accent] };
  }
  if (!next) {
    if (amount === undefined) return 'groove: name or hits expected';
    const f = GROOVES[DEFAULT_GROOVE];
    next = { amount: 0, name: DEFAULT_GROOVE, time: [...f.time], accent: [...f.accent] };
  }
  if (amount !== undefined) next.amount = amount as number;
  return { groove: next };
}

/** What a hit on the sixteenth `step` gets: the shift in beats and the velocity. */
export function grooveAt(g: MachineGroove, step: number, vel: number): { shift: number; vel: number } {
  const i = ((step % GROOVE_STEPS) + GROOVE_STEPS) % GROOVE_STEPS, a = g.amount / 100;
  return { shift: a * g.time[i] / 100 * 0.25, vel: clamp(Math.round(vel * (1 + a * (g.accent[i] / 100 - 1))), 1, 127) };
}

// The drum and percussion graphs (kategorien.json `drums`, plus the TAKT sample voices). Everything else, above all every bass, synth, stab and
// effect, plays as written. KIT: one graph with a whole drum machine in it, where the kick is told by the note.
const PERCUSSION = /^(drums-|drum-synth$|percussion-|metall-|takt-|tk-|resonator-conga$|gated-hall-snare$|chip-rauschen$)/;
const KIT = /^(drums-808|drums-909|drum-synth)$/;
const SAMPLED = /^(takt-|tk-)/;
const KICK_NOTE = 36;   // on a kit 35 and 36 are the kicks (trommel_map.ts)

/** Which notes of a machine track GROOVE moves (the answer for a note number), or null for none. On a kit everything above the kick; on another
 *  percussion voice the whole track, unless it is a kick by its graph or name. A sample track is also left alone when its name says `break` (the
 *  kick is inside the audio) and when it is track 1 of a TAKT-16, its kick. */
export function grooveNotes(graph: string | null | undefined, name: string, takt16First = false): ((ton: number) => boolean) | null {
  const g = graph ?? '';
  if (!PERCUSSION.test(g)) return null;
  if (KIT.test(g)) return (ton) => ton > KICK_NOTE;
  if (g.includes('kick') || /kick/i.test(name)) return null;
  if (SAMPLED.test(g) && (takt16First || /break/i.test(name))) return null;
  return () => true;
}
