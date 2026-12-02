// FIND MIX: the contract of the mix round (server, hand tool and page share it). Types and limits only; the logic lives in mix_union.ts (the union
// model) and areas/proj/mix_runde.ts (the round). Reuses the places, features and states of FIND SOUND (sound_runde_contract.ts).
import type { Merkmale, PlatzName, RundeZustand, RundePlan } from './sound_runde_contract.ts';

/** Candidates B, C, D of one round. */
export const MIX_KANDIDATEN_MAX = 3;
/** Commands of one candidate (every command is checked on its own when the candidate is refused). */
export const MIX_BEFEHLE_MAX = 20;
/** Characters of the text of a candidate. */
export const MIX_TEXT_MAX = 80;
/** Rows one switch between two places may write (a COMPARE holds two sides of open parts; the core has 256). */
export const MIX_ZEILEN_MAX = 96;
/** A level change of this many dB makes a place audible whatever the hearing measure says. Measured on a two-track project: the master measure
 *  (`staerke`) underrates a mix move because one strip's change is diluted in the sum (a -9 dB bell at 300 Hz on the bass read 0.33, saturation drive 14
 *  on the bass 0.56, a drum fader 4 dB down 0.52, all under ZIELE.fein 1.2). 1.5 dB is the scale of the `pegel` feature (SKALA.pegel). */
export const MIX_PEGEL_HOERBAR_DB = 1.5;
/** Two places "sound like" each other (`gleich_wie`) only when their masters are practically identical: the hearing difference under MIX_GLEICH_D and
 *  the level difference under MIX_GLEICH_PEGEL_DB. Measured on a two-track project with the subtle level as the threshold: an EQ cut on the bass, a
 *  saturation of the bass (+2.1 dB) and a drum fader 4 dB down all read as the same place, because every mix move is small in the sum. */
export const MIX_GLEICH_D = 0.15;
export const MIX_GLEICH_PEGEL_DB = 0.5;
/** The plan name of the COMPARE parts of the mix round. */
export const MIX_VERGLEICH_PLAN = 'mix';

/** Why a candidate cannot be heard as a place. */
export type MixGrund = 'nicht_vorhoerbar' | 'kette_voll' | 'automation' | 'befehl_fehler';
/** One candidate as the caller sends it: a text and the commands of POST /proj/aendern. */
export interface MixKandidat { text: string; befehle: Record<string, unknown>[] }
/** The refusal of a candidate; `befehl_index` names the first offending command (null when not one command is to blame). */
export interface MixAblehnung { grund: MixGrund; text: string; befehl_index: number | null }
/** The measure of one strip (slice 2). */
export interface MixStreifen { art: 'spur' | 'gruppe' | 'return' | 'master'; id: string; name: string; staerke: number; wort: string; pegel_db: number }
/** One place of the round. */
export interface MixPlatz {
  platz: PlatzName; text: string;            // A: 'current mix'
  wort: string; staerke: number; hoerbar: boolean; pegel_db: number; ausgleich_db: number;
  gemessen: boolean;                         // false until its render is in (wort '', staerke 0)
  noten?: { geaendert: number; wort: string };   // note variant (part 2): notes that differ in the measured range, and the note word (it leads `wort`)
  merkmale: Merkmale | null;
  streifen?: MixStreifen;                    // slice 2 (T8)
  // 'true_peak' | 'mono_tief' | 'pegel_ungeglichen' | 'noten_ausserhalb' (note variant, no changed note in the range); slice 2 fills the first two
  hinweise: string[];
  abgelehnt?: MixAblehnung;
  gleich_wie?: PlatzName;                    // slice 2 (T8)
}
/** The state of the mix round (answer of POST /proj/mix/runde, GET /proj/mix/runde, POST /proj/mix/hoeren). */
export interface MixLage {
  runde: number; rev: number; zustand: RundeZustand; grund: string | null;   // grund = the owner's word (PD10)
  von_beat: number; bis_beat: number; aktiv: PlatzName;
  plaetze: MixPlatz[];
  vergleich: { an: boolean; platz: PlatzName | null; klingt: PlatzName; ab_beat: number | null };
  fehler?: string; text?: string;
}
/** Answer of POST /proj/mix/waehlen: {weg: 'proj', rev, label: 'Find mix: <text>', befehle}. */
export type MixPlan = RundePlan;
