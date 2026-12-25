// A drum pattern read from audio (djk/workshop/werkstatt/drum_pattern.py) and what it becomes: the notes of a groove machine or a SEQ pattern on
// drums-909, or a Strudel text. A hit is {step: sixteenths from the start of the pattern, vel 1..127, off: percent of a sixteenth (a note's `versatz`)}.
// Pure: no files, no project access.
import type { Projekt, Spur } from './model.ts';

export const VOICES = ['kick', 'snare', 'clap', 'hat', 'openhat', 'ride'] as const;
export type Voice = (typeof VOICES)[number];
export interface Hit { step: number; vel: number; off: number }
/** A note of the bass line: step and len in sixteenths, midi the pitch that SOUNDS. */
export interface BassNote { step: number; len: number; midi: number; vel: number }
/** `bass` and `bass_state` only when the notes were asked for: 'none' no bass there, 'unsure' there is one but it cannot be written down honestly. The
 *  page server answers 'full' when the line was read but the project has no room for one more synth track. */
export interface DrumPattern {
  bars: number; anchor_ms: number; voices: Partial<Record<Voice, Hit[]>>;
  bass?: BassNote[]; bass_state?: 'ok' | 'none' | 'unsure' | 'full';
  bass_unclear?: number;               // notes of the pattern left out because their pitch was not clear
}

export const BASS_GRAPH = 'synth-neuro';
export const BASS_DEVICE = `bk:${BASS_GRAPH}`;
// semitones from the played note to the sounding one, per graph notes are written for (measured with a render: werkstatt/ear_examples.py)
export const NOTE_SHIFT: Readonly<Record<string, number>> = { [BASS_GRAPH]: 0 };

/** The notes that make `graph` sound the pitches of the list. */
export function pitchedNotes(list: BassNote[], graph: string): { beat: number; laenge: number; ton: number; vel: number }[] {
  const shift = NOTE_SHIFT[graph] ?? 0;
  return list.map((n) => ({ beat: n.step / 4, laenge: n.len / 4, ton: n.midi - shift, vel: n.vel }));
}

export const DRUM_GRAPH = 'drums-909';
export const DRUM_DEVICE = `bk:${DRUM_GRAPH}`;
// the notes of drums-909 (project/trommel_map.ts), the names of a pattern cell and the sounds of the starter kit in Strudel
export const VOICE_NOTE: Readonly<Record<Voice, number>> = { kick: 36, snare: 38, clap: 39, hat: 42, openhat: 46, ride: 51 };
export const VOICE_NAME: Readonly<Record<Voice, string>> = { kick: 'Kick', snare: 'Snare', clap: 'Clap', hat: 'Closed Hat', openhat: 'Open Hat', ride: 'Ride' };
const VOICE_SOUND: Readonly<Record<Voice, string>> = { kick: 'bd', snare: 'sd', clap: 'cp', hat: 'hh', openhat: 'oh', ride: 'rd' };

/** The beat box this module builds: a free box with one drums-909 track per voice, in the order of VOICES. */
export const BOX_TRACKS: readonly string[] = VOICES.map(() => DRUM_DEVICE);

/** Which track of a machine plays which voice; null when the machine is no drum box. A TAKT-16 is none: all its tracks play one voice on the
 *  placeholder noise sample and only its first track is tuned to a kick. */
export function voiceTracks(typ: string, tracks: Pick<Spur, 'geraet'>[]): Record<Voice, number> | null {
  const drums = tracks.every((s) => (s.geraet as { graph?: string } | undefined)?.graph === DRUM_GRAPH);
  if (typ !== 'frei' || tracks.length !== VOICES.length || !drums) return null;
  return Object.fromEntries(VOICES.map((v, i) => [v, i])) as Record<Voice, number>;
}

export function notesOf(p: DrumPattern, voice: Voice): { beat: number; laenge: number; ton: number; vel: number; versatz?: number }[] {
  return (p.voices[voice] ?? []).map((h) => ({ beat: h.step / 4, laenge: 0.25, ton: VOICE_NOTE[voice], vel: h.vel,
    ...(h.off !== 0 ? { versatz: Math.max(-95, Math.min(95, h.off)) } : {}) }));
}
export const allNotes = (p: DrumPattern): ReturnType<typeof notesOf> => VOICES.flatMap((v) => notesOf(p, v)).sort((a, b) => a.beat - b.beat || a.ton - b.ton);
export const hitCounts = (p: DrumPattern): Partial<Record<Voice, number>> =>
  Object.fromEntries(VOICES.filter((v) => p.voices[v]?.length).map((v) => [v, p.voices[v]!.length]));
export const isEmpty = (p: DrumPattern): boolean => Object.keys(hitCounts(p)).length === 0;

/** The first pattern slot (0-based) in which no track of the machine holds a note or a Euclid row; -1 when all are used. */
export function freeSlot(p: Projekt, tracks: Spur[], slots: number): number {
  const empty = (z: NonNullable<Spur['mzellen']>[number] | undefined): boolean =>
    !z || (!z.noten.length && !Object.values(z.zeilen ?? {}).some((x) => x.euklid));
  for (let r = 0; r < slots; r++) if (tracks.every((s) => empty(s.mzellen?.[r]))) return r;
  return -1;
}

const num = (x: number): string => String(Math.round(x * 1000) / 1000);

// One bar of one voice as mini notation: the sounds and the velocities in the same shape. On the grid: 16 steps. With hits off the grid: weights in steps.
function barText(hits: Hit[], sound: string): { s: string; v: string } {
  if (hits.every((h) => h.off === 0)) {
    const steps = Array.from({ length: 16 }, (_, i) => hits.find((h) => h.step % 16 === i));
    return { s: steps.map((h) => (h ? sound : '~')).join(' '), v: steps.map((h) => (h ? num(h.vel / 127) : '~')).join(' ') };
  }
  // a hit before the one of its bar cannot be written there: it sits on the one
  const at = hits.map((h) => Math.max(0, Math.min(15.99, (h.step % 16) + h.off / 100)));
  const s: string[] = [], v: string[] = [];
  const add = (a: string, b: string, weight: number): void => { const w = num(weight) === '1' ? '' : `@${num(weight)}`; s.push(a + w); v.push(b + w); };
  if (at[0] > 0.001) add('~', '~', at[0]);
  hits.forEach((h, i) => add(sound, num(h.vel / 127), (i + 1 < at.length ? at[i + 1] : 16) - at[i]));
  return { s: s.join(' '), v: v.join(' ') };
}

/** The pattern as Strudel code for one stream (one cycle = one bar, the sounds of the starter kit). */
export function strudelText(p: DrumPattern, title = ''): string {
  if (isEmpty(p)) return '';
  const lines = VOICES.filter((v) => p.voices[v]?.length).map((voice) => {
    const bars = Array.from({ length: p.bars }, (_, b) => {
      const hits = p.voices[voice]!.filter((h) => Math.floor(h.step / 16) === b).sort((x, y) => x.step - y.step);
      return hits.length ? barText(hits, VOICE_SOUND[voice]) : { s: '~', v: '~' };
    });
    const join = (k: 's' | 'v'): string => (bars.length === 1 ? bars[0][k] : `<${bars.map((x) => `[${x[k]}]`).join(' ')}>`);
    const soft = p.voices[voice]!.some((h) => h.vel < 127);
    return `  s("${join('s')}")${soft ? `.velocity("${join('v')}")` : ''}`;
  });
  const head = `// drum pattern, ${p.bars} bar${p.bars > 1 ? 's' : ''}${title ? `, from ${title.replace(/[\r\n]+/g, ' ')}` : ''}`;
  return `${head}\nstack(\n${lines.join(',\n')}\n)`;
}
