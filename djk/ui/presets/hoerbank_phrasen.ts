// Hoerbank phrase choice, pure part: which listening phrase a preset plays. The first genre of its description and its role (art) pick a phrase of
// hoerbank_phrasen.json (4 or 8 bars at the genre's own tempo, built by djk/tools/hoerbank_phrasen_build.py). Drums, percussion and fx have no
// table entry: a drum kit plays the phrase of hoerbank_kit.ts, the rest keeps the starter-loop preview (prelisten_source.ts phraseFuer).
// The phrase id travels in the cache key as the `loop` field.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Preset } from './model.ts';
import type { Phrase, PhraseNote, Rolle } from './prelisten_source.ts';

export const TONROLLEN = ['bass', 'lead', 'pad', 'keys', 'pluck'] as const;
export type TonRolle = (typeof TONROLLEN)[number];
type Note = [number, number, number, number];
interface GenreEintrag { bpm: number; takte: number; bass: Note[]; lead: Note[]; pad: Note[]; keys: Note[]; pluck: Note[] }
interface Tabelle { genres: Record<string, GenreEintrag> }

const TABELLE: Tabelle = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'hoerbank_phrasen.json'), 'utf8')) as Tabelle;

export const GENRES: readonly string[] = Object.keys(TABELLE.genres);
/** the genre a preset without a usable description plays in */
export const GENRE_VORGABE = 'techno';

export const istTonRolle = (r: Rolle | null): r is TonRolle => r !== null && (TONROLLEN as readonly string[]).includes(r);

/** The first genre word of the description when the table knows it, else the default genre. */
export function genreVon(p: Pick<Preset, 'beschreibung'>): string {
  const g = (p.beschreibung as { genre?: unknown } | undefined)?.genre;
  const erstes = Array.isArray(g) ? g[0] : undefined;
  return typeof erstes === 'string' && erstes in TABELLE.genres ? erstes : GENRE_VORGABE;
}

/** The phrase of a genre and a tonal role: notes in the clip's own terms (beats, MIDI note, velocity 1..127), the genre tempo, bars and clip length. */
export function hoerbankPhrase(genre: string, rolle: TonRolle): Phrase {
  const g = TABELLE.genres[genre] ?? TABELLE.genres[GENRE_VORGABE];
  const name = TABELLE.genres[genre] ? genre : GENRE_VORGABE;
  const noten: PhraseNote[] = g[rolle].map(([beat, ton, gate, vel]) => ({ beat, ton, laenge_beats: gate, vel: Math.max(1, Math.min(127, Math.round(vel * 127))) }));
  return { loop: `hb-${name}-${rolle}`, bpm: g.bpm, takte: g.takte, beats: g.takte * 4, noten };
}
