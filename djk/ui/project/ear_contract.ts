// Judgement view (proj_analyse urteil): the answer of `POST /proj/analyse {urteil: true}`. Pure module, no imports. One line per finding, worst first.
// Contract: docs/architecture/INTERFACES.md section 20.21. Everything here is measured or read from the project; none of it is heard.

export const BEFUND_ARTEN = ['bass_maskierung', 'schaerfe', 'tonart_clash', 'pegel_zu_leise', 'pegel_zu_laut', 'mono_tief', 'groove_lose',
  'groove_starr', 'groove_versetzt', 'bogen_flach'] as const;
export type BefundArt = typeof BEFUND_ARTEN[number];
/** 3 = an ear hears it first, 2 = clear, 1 = worth a look. */
export type Schwere = 1 | 2 | 3;

export interface BefundSpur { id: string; name: string }
export interface Befund {
  art: BefundArt; schwere: Schwere;
  /** Bars of the project, 1-based, inclusive: the first and last bar of the sections the finding stands in. */
  takt_von: number; takt_bis: number;
  spuren: BefundSpur[];
  /** The measured number the finding stands on (art specific: share 0..1, dB, ms, correlation). */
  wert: number;
  /** One line: what was measured, in plain words. */
  text: string;
}
export interface Abschnitt {
  nr: number; name: string; takt_von: number; takt_bis: number;
  /** Level of the master (or the sum of the tracks when there is no master) in dB re a full-scale sine, mean over the section; null = silent. */
  pegel_db: number | null;
  /** The level above 2 kHz in the same unit; null = silent. */
  hell_db: number | null;
  /** Number of tracks that sound in more than a third of the section. */
  spuren_aktiv: number;
  /** Change of pegel_db against the previous section, dB (null for the first). */
  schritt_db: number | null;
  /** 'drop' = a step up of 4 dB or more, 'aufbau' = a step up of 1.5 to 4 dB, 'abfall' = a step down of 4 dB or more, '' = none. */
  marke: '' | 'drop' | 'aufbau' | 'abfall';
}
export interface UrteilAntwort {
  /** B1/B3: messpunkt only with ohne_master; rechenzeit_s the seconds the run took (added by the route, not by the judgement function). */
  messpunkt?: 'vor_master'; rechenzeit_s?: number;
  rev: number; von_beat: number; bis_beat: number; tempo_bpm: number;
  /** Only under a tempo map: the project's map (project beats); `tempo_bpm` stays the tempo at beat 0. */
  tempo_karte?: { beat: number; bpm: number; rampe_beats?: number }[];
  taktart: [number, number]; takte_je_block: number | null;
  /** Tracks measured (at most 24, the loudest by peak); `begrenzt`: more tracks sounded. */
  anzahl: number; begrenzt: boolean;
  /** The project key as text ("A minor"), null when the project has none: then no key check ran. */
  tonart: string | null;
  /** The role read for each measured track (from its device, else its name): the bass check and the level check work on roles. */
  rollen: { id: string; name: string; rolle: string }[];
  abschnitte: Abschnitt[];
  /** Worst first, merged over neighbouring sections; at most `max` entries, `weitere` counts what was cut. */
  befunde: Befund[];
  weitere: number;
  /** The same findings as one line each: `#<n> <schwere> | bars a-b | track, track | <art> | <text>`. */
  zeilen: string[];
  /** What this view did not look at (audio tracks for the key, audio drums for the groove, tracks over the cap, Scale stages ...). */
  ungeprueft: string[];
  /** The limits of the measurement in words. */
  grenze: string;
  /** Always false: nobody listened. The view is spectra, loudness and notes. */
  gehoert: false;
}
export const SCHWERE_TEXT: Readonly<Record<Schwere, string>> = { 3: 'high', 2: 'medium', 1: 'low' };
export const BEFUND_MAX = 30;
export const GRENZE_TEXT = 'Measured, not heard. Each track is rendered alone through its group and the master and analysed in windows of 8192 frames '
  + '(170 ms, hop 43 ms), so a finding says "the energy overlaps in 170 ms windows", not "it sounds muddy". Role levels use rough hand-set windows '
  + 'relative to the whole mix, not a reference. The key and the groove checks read the MIDI notes of the project as it plays them '
  + '(row swing, chance, repeats); '
  + 'a section that mixes 1/16 and triplet or 1/32 notes is measured against the 1/16 grid. Audio clips, a Scale stage and a Chord stage are '
  + 'not examined. Mono compatibility is the correlation below 150 Hz of each track. '
  + 'The spectra are those of the mono sum, so a part that cancels in mono is invisible to the spectral findings (mono_tief names it).';

/** A finding of one section before the sections are merged; `satz` builds the line text (`mehrere`: the merged range holds more than one section). */
export interface Roh {
  art: BefundArt; block: number; spuren: BefundSpur[]; schwere: Schwere; wert: number;
  satz: (mehrere: boolean) => string;
}
/** A section of the range: beats [von, bis) of the project. */
export interface Block { nr: number; name: string; von: number; bis: number }
