// Wave edit core: where an audio clip's window lies in a buffer after edit ops (design docs/wave-editor-design.md §2.4, "the clip window follows the
// material"). Pure: a project, a clip and numbers in, the new `offset_s` and `laenge_beats` out.
import type { AudioClip, Projekt } from '../project/model.ts';
import { clipBeatBeiSek, clipSek } from '../project/tempo_rechnung.ts';
import { fensterAbbildung, framesNach } from './core.ts';
import { BEWEGT_FRAMES, SR, WaveFehler, preverbVorsatz, vorlaufFrames, type EditOp } from './model.ts';

export type Fenster = { offset_s: number; laenge_beats: number };
/** A window that also starts earlier: a pre-verb whose swell begins before the clip window moves the clip start back by `vorrueck_s` (design §6.4). */
export type FensterMitStart = Fenster & { start_beat?: number; vorrueck_s?: number };

const rund9 = (x: number): number => Math.round(x * 1e9) / 1e9;

/** The window of a clip over its source in frames: [offset, offset + length), the end cut at the source end (what lies behind it is silence anyway). */
export function clipFenster(p: Projekt, clip: AudioClip, frames: number): { von: number; bis: number } {
  const von = Math.round(clip.offset_s * SR);
  const bis = von + Math.round(clipSek(p, clip, clip.start_beat + clip.laenge_beats) * SR);
  return { von, bis: Math.min(bis, Math.max(von, frames)) };
}

/** A window [von, bis) in frames as the clip fields; the length in beats follows the clip's own tempo. */
export function fensterAlsClip(p: Projekt, clip: AudioClip, w: { von: number; bis: number }): Fenster {
  const laenge = clipBeatBeiSek(p, clip, (w.bis - w.von) / SR) - clip.start_beat;
  return { offset_s: rund9(w.von / SR), laenge_beats: rund9(laenge) };
}

/** True when an op list moves frames (so the window must follow). Ops that keep every frame in place leave the clip as it is. */
export const bewegtFrames = (ops: readonly EditOp[]): boolean => ops.some((o) => BEWEGT_FRAMES.has(o.op));

/** `ops` were applied to a buffer of `framesVorher` frames: the clip window in the new buffer. A window that was cut out completely is refused `alles_weg`;
 *  a window that starts at or behind the end of the source stays as it is (it was silent). */
export function fensterNachOps(p: Projekt, clip: AudioClip, framesVorher: number, ops: readonly EditOp[]): FensterMitStart {
  if (!bewegtFrames(ops)) return { offset_s: clip.offset_s, laenge_beats: clip.laenge_beats };
  let w: { von: number; bis: number } | null = clipFenster(p, clip, framesVorher);
  if (w.bis <= w.von) return { offset_s: clip.offset_s, laenge_beats: clip.laenge_beats };
  let frames = framesVorher, rueck = 0;                              // frames the window grew at its start for a pre-verb
  for (const op of ops) {
    const vorher = w!;
    w = fensterAbbildung(op, frames)(w!);
    if (w === null) throw new WaveFehler(422, 'alles_weg', `ops ${op.op}: the edit removes the whole part of the audio that the clip plays`);
    if (op.op === 'preverb' && op.einsatz >= vorher.von && op.einsatz < vorher.bis) {
      const swellStart = op.einsatz + preverbVorsatz(op.einsatz, op.vorlauf_ms) - vorlaufFrames(op.vorlauf_ms);   // in the new buffer, >= 0
      if (swellStart < w.von) { rueck += w.von - swellStart; w = { von: swellStart, bis: w.bis }; }
    }
    frames = framesNach(op, frames);
  }
  if (rueck === 0) return fensterAlsClip(p, clip, w!);
  // the clip starts earlier by the same time; the length in beats follows the clip's own tempo at its new start
  const rueckS = rueck / SR, start = clip.start_beat;
  let neu = start - rueckS * 2;
  for (let i = 0; i < 6; i++) neu = start - (clipBeatBeiSek(p, { start_beat: neu }, rueckS) - neu);
  neu = rund9(neu);
  return { ...fensterAlsClip(p, { ...clip, start_beat: neu }, w!), start_beat: neu, vorrueck_s: rueckS };
}

/** After a replaced op list (`modus ersetzen`) the old window cannot be mapped (the ops before it changed): when the length of the buffer is the same the
 *  window stays, else it becomes the whole new buffer. */
export function fensterNachErsetzen(p: Projekt, clip: AudioClip, framesVorher: number, framesNachher: number): Fenster {
  if (framesVorher === framesNachher) return { offset_s: clip.offset_s, laenge_beats: clip.laenge_beats };
  return fensterAlsClip(p, clip, { von: 0, bis: framesNachher });
}
