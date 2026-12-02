// SEQ scenes: the bar target of a scene launch. taktBeats() is the ONE bar length of the scene code (it follows the open project's meter n/4, card t_d0a9ccbe).
import { vorlaufBeats } from '../../tempo_ramp.ts';
import { takteProLive } from '../../project/taktart_live.ts';

// Mute fade lead of a scene launch. The core fades a track's mute over 480 samples (ARR_STUMM_BLENDE) and, measured on a test instance, starts that fade
// 21 to 117 samples after the sample of the step. A step ON the bar therefore swallowed the first note of the entering pattern (residual level 0.001 instead of
// 0.035). The mute rows go out this many samples BEFORE the bar: the fade of the entering pattern is full on the one, the leaving one is silent on the one.
export const SZENEN_BLENDE_SAMPLES = 640;   // 480 fade + 117 measured start delay + margin
export const szenenBlendeBeats = (bpm: number): number => SZENEN_BLENDE_SAMPLES / 48000 * bpm / 60;

export const taktBeats = (taktart?: unknown): number => takteProLive(taktart);

export interface ZielEingang {
  kBeat: number;      // the CURRENT core beat (newest /uhr)
  offset: number;     // core beat minus project beat, from one same-block pair of /uhr and /zustand/arr
  bpm: number;
  loopVon: number;    // project beats
  loopBis: number;
  loopAn: boolean;
  laeuft: boolean;    // the arrangement plays
  taktart?: unknown;  // the open project's [n, 4]; absent or invalid = 4
  vorlauf?: number;   // the lead in beats the bar must have; absent = vorlaufBeats(bpm) (the lead of a plain message)
}

const EPS = 1e-9;

// THE bar clock of the studio (COMPARE in sound_bar.ts and the scene launch use this one function).
// The CORE beat of the next project bar of `takt` beats at least `vorlauf` (default vorlaufBeats(bpm)) ahead of kBeat; null = the transport does not play
// (apply at once) or the bar is not a length.
// Seam rule: a bar target behind the loop end becomes the loop end itself when the loop length is not a whole number of bars (the bar grid
// shifts after the seam); with a whole-bar loop the grid carries over and the target stays (the core beat K is continuous over the seam).
export function rasterZiel(p: ZielEingang, takt: number): number | null {
  if (!p.laeuft || !(takt > 0)) return null;
  const frueh = p.kBeat + (p.vorlauf ?? vorlaufBeats(p.bpm)) - p.offset;          // earliest safe project beat, as if there were no seam
  let ziel = Math.ceil(frueh / takt - EPS) * takt;
  if (p.loopAn && ziel > p.loopBis + EPS && frueh <= p.loopBis + EPS) {
    const laenge = p.loopBis - p.loopVon, rest = laenge / takt;
    if (Math.abs(rest - Math.round(rest)) > EPS) ziel = p.loopBis;
  }
  return ziel + p.offset;
}

// The scene launch target: the bar of the open project's meter.
export const szenenZielBeat = (p: ZielEingang): number | null => rasterZiel(p, taktBeats(p.taktart));
