// The notes read from audio (djk/workshop/werkstatt/note_pattern.py) as a SEQ pattern, and the check against the key of the track.
// Pure: no files, no project access.

/** step and len in sixteenths from the start of the pattern, midi the pitch that SOUNDS in the audio, vel 1..127. */
export interface Note { step: number; len: number; midi: number; vel: number }
export interface NotePattern { bars: number; notes: Note[] }

/** The soft polyphonic factory instrument the notes are written on. It sounds at the written pitch (measured with a render). */
export const NOTES_GRAPH = 'fm-epiano';
export const NOTES_DEVICE = `bk:${NOTES_GRAPH}`;
/** Said with every answer: the reader is not a transcription. */
export const NOTES_CAVEAT = 'Notes may be wrong or missing: check by ear.';
/** Below this share of notes in the known key the answer says so. Nothing is corrected. */
export const KEY_SHARE_MIN = 0.6;

/** The pitch classes of a Camelot key; a minor key (`nA`) has the tones of its relative major (`nB`). null for anything else. */
export function camelotTones(camelot: string): Set<number> | null {
  const m = /^(1[0-2]|[1-9])[AB]$/.exec(camelot);
  if (!m) return null;
  const root = (((Number(m[1]) - 8) * 7) % 12 + 12) % 12;         // 8B = C major, one step up the wheel = a fifth up
  return new Set([0, 2, 4, 5, 7, 9, 11].map((s) => (root + s) % 12));
}

/** The share of the notes whose tone belongs to the key; null without notes or without a readable key. */
export function keyShare(notes: Note[], camelot: string | undefined): number | null {
  const tones = camelot ? camelotTones(camelot) : null;
  if (!tones || !notes.length) return null;
  return notes.filter((n) => tones.has(((n.midi % 12) + 12) % 12)).length / notes.length;
}

/** The notes of a SEQ pattern, moved by `transpose` semitones (a module or loop cell that plays transposed). */
export function seqNotes(notes: Note[], transpose = 0): { beat: number; laenge: number; ton: number; vel: number }[] {
  return notes.map((n) => ({ beat: n.step / 4, laenge: n.len / 4, ton: Math.max(0, Math.min(127, n.midi + transpose)), vel: n.vel }));
}
