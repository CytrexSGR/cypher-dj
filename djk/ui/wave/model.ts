// Wave edit core: the types (design docs/wave-editor-design.md §2.1). Shared by Wave Editor mini and Wave Editor extended.
// Every buffer is interleaved stereo float32 at 48 kHz; every position is an integer frame.

export const SR = 48000;
/** Frames of a buffer, half open [von, bis), 0 <= von < bis <= frames, bis - von >= MIN_BEREICH. */
export type Bereich = { von: number; bis: number };
/** The shortest range an op takes (as MIN_SCHEIBE of sampler/schnitt.ts). */
export const MIN_BEREICH = 4;
/** 10 min: the edit core holds the buffer in memory (230 MB stereo f32). */
export const EDIT_MAX_FRAMES = 28_800_000;
/** At most this many ops per clip. */
export const MAX_OPS = 64;

/** Gain g(x) for x 0..1 rising: linear x, equal_power sin(x pi/2), log (10^(2x) - 1) / 99 (starts at -40 dB). */
export type Kurve = 'linear' | 'equal_power' | 'log';
export const KURVEN: readonly Kurve[] = ['linear', 'equal_power', 'log'];

export const GAIN_DB_MIN = -96;
export const GAIN_DB_MAX = 24;
export const SPITZE_ZIEL_MIN = -24;
export const SPITZE_ZIEL_MAX = 0;
export const LUFS_ZIEL_MIN = -40;
export const LUFS_ZIEL_MAX = -6;
/** A LUFS normalisation never lets the sample peak pass this (dBFS). */
export const LUFS_SPITZE_DECKEL = -0.3;

export type EditOp =
  | { op: 'trim'; bereich: Bereich }                                             // keep only the range
  | { op: 'loeschen'; bereich: Bereich }                                         // cut the range out, the rest closes up
  | { op: 'stille'; bereich: Bereich }                                           // zero the range, length kept
  | { op: 'fade'; bereich: Bereich; richtung: 'ein' | 'aus'; kurve: Kurve }
  | { op: 'gain'; db: number; bereich?: Bereich }                                // -96..+24 dB, like clip gain
  | { op: 'normalisieren'; art: 'spitze' | 'lufs'; ziel: number; bereich?: Bereich } // spitze -24..0 dBFS, lufs -40..-6 LUFS
  | { op: 'umkehren'; bereich?: Bereich }
  // Wave Editor extended (design §6.3, §6.4). These three render through a program (rubberband, hall_render): see wave/core_ext.ts (async).
  | { op: 'dehnen'; faktor: number; bereich?: Bereich }                          // time-stretch: length x faktor (0.25..4), pitch kept
  | { op: 'tonhoehe'; halbtoene: number; cent?: number; formant?: boolean; bereich?: Bereich } // pitch-shift, length kept
  | { op: 'preverb'; einsatz: number; vorlauf_ms: number; hall: PreverbHall };   // reverse reverb that swells into frame `einsatz`

/** The hall of a pre-verb: size = early reflection range, decay = reverb time; the wet signal is scaled by `mix`. */
export type PreverbHall = { groesse_ms: number; decay_s: number; mix: number; highcut_hz?: number; pre_ms?: number };

export type OpName = EditOp['op'];
export const OP_NAMEN: readonly OpName[] = ['trim', 'loeschen', 'stille', 'fade', 'gain', 'normalisieren', 'umkehren', 'dehnen', 'tonhoehe', 'preverb'];
/** Ops that need a program or a wait (rubberband, hall_render): the sync `wendeAn` refuses them, `wendeAnAsync` (core_ext.ts) runs them. */
export const ASYNC_OPS: ReadonlySet<OpName> = new Set(['dehnen', 'tonhoehe', 'preverb']);
/** Ops that move frames: refused on a warped clip (`warp_an`), the warp markers are in source seconds. `tonhoehe` keeps every frame where it is. */
export const BEWEGT_FRAMES: ReadonlySet<OpName> = new Set(['trim', 'loeschen', 'umkehren', 'dehnen', 'preverb']);

export const DEHN_MIN = 0.25;
export const DEHN_MAX = 4;
export const HALBTON_MAX = 24;
export const CENT_MAX = 100;
/** The shortest range a stretch or pitch op takes (20 ms): the engine needs a few windows to work with. */
export const MIN_DEHN_FRAMES = 960;
export const VORLAUF_MIN_MS = 50;
export const VORLAUF_MAX_MS = 4000;
export const PREVERB_GROESSE_MAX_MS = 200;
export const PREVERB_DECAY_MIN_S = 0.1;
export const PREVERB_DECAY_MAX_S = 12;
/** Length of a stretched range: at least one frame. */
export const dehnLaenge = (frames: number, faktor: number): number => Math.max(1, Math.round(frames * faktor));
/** Frames the buffer grows at the front when a pre-verb starts before frame 0. */
export const vorlaufFrames = (vorlauf_ms: number): number => Math.round(vorlauf_ms * 48);
export const preverbVorsatz = (einsatz: number, vorlauf_ms: number): number => Math.max(0, vorlaufFrames(vorlauf_ms) - einsatz);

/** On a clip: where the audio came from and what was done to it. Absent = the clip plays its source as it is. */
export type Bearbeitung = {
  schema: 1;
  original: { sha256: string; pfad_hinweis: string };  // the untouched source
  ops: EditOp[];                                       // 1..64, applied in order
  version: number;                                     // KERN_VERSION of wave/core.ts at render time
};

/** Where audio for the edit core comes from. */
export type WaveQuelle =
  | { art: 'clip'; clip_id: string }                   // the clip's current audio (after its ops)
  | { art: 'pfad'; pfad: string }                      // any audio file inside erlaubteWurzeln()
  | { art: 'sha'; sha256: string }                     // a decoded catalog or project file
  | { art: 'schnitt'; id: string; scheibe?: number };  // a sampler cut, or one slice of it (from 1)

/** A slice is a Bereich with a name; a kit export turns each into one pad. */
export type Scheibe = Bereich & { name?: string };

/** Refusal of the edit core; `code` is the HTTP status (same shape as SchnittFehler). */
export class WaveFehler extends Error {
  readonly code: number; readonly grund: string; readonly text: string;
  constructor(code: number, grund: string, text: string) { super(`${grund}: ${text}`); this.code = code; this.grund = grund; this.text = text; }
}
