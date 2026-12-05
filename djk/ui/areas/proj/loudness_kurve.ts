// POST /proj/lautheit: the loudness curve (je_takte), the resting-clip reason and the shared types of the answer. Split from output.ts, which has a
// size ceiling; nothing here renders or touches the project.
import fs from 'node:fs';
import { fensterWerte, rund1, type Lautheit, type LautheitFrame, messeLautheit } from '../../project/loudness.ts';
import type { Spur } from '../../project/model.ts';
import type { RenderAntwort } from '../../project/render.ts';
import type { TempoEintrag } from '../../project/tempo_rechnung.ts';
import { dauerSek } from '../../public/production/tempo_map.js';

// Paket 1.18, E-b. Unter dieser Spitze (dBFS) gilt ein Render als Stille: die Lautheit ist null, nicht der Gate-Boden −70 von ffmpeg.
export const STILLE_DB = -90;
export const OHNE_LAUTHEIT: Lautheit = { lufs_i: null, lra: null, true_peak_dbtp: null };
// S3-Fix G2: ffmpeg (ebur128) meldet −70.0 LUFS, wenn kein Block das absolute Gate −70 passiert: das ist der Boden, keine Messung. Eine solche leise,
// aber nicht stille Spur (Spitze über STILLE_DB) bekommt lufs_i null und lra null (LRA 0 wäre erfunden), den gemessenen True Peak und unter_messgrenze true.
const GATE_BODEN_LUFS = -70;
export function untermessgrenze(l: Lautheit): { l: Lautheit; unter: boolean } {
  if (l.lufs_i === null || l.lufs_i > GATE_BODEN_LUFS) return { l, unter: false };
  return { l: { lufs_i: null, lra: null, true_peak_dbtp: l.true_peak_dbtp }, unter: true };
}
// renders of a loudness measurement in flight at once. playback.ts keeps the 5 newest playbacks: the loaded one, the one a freeze of this run
// replaced it with, the export view and 2 per-strip views are 5; a third view in flight would push the previous loaded playback out.
export const RENDER_PARALLEL = 2;

// grund 'ruht': the track is silent because every clip that touches the range rests (jam, `ruht: true`: the clip keeps its notes and plays nothing);
// ruht_clips names the resting clips that touch the range, also on a track that still sounds (only some of its clips rest).
// the value is a constant so that the reason-literal checks (tests/proj_gruende_text) do not take this answer field for an error reason
export const GRUND_RUHT = 'ruht';
// grund 'clip_stumm' (C5-2): every clip that touches the range is a muted audio clip (`stumm: true`, the translator leaves it out) or a resting midi clip,
// and none rests: the track plays nothing and is not rendered. stumme_clips names the muted audio clips that touch the range (also on a sounding track).
export const GRUND_CLIP_STUMM = 'clip_stumm';
export interface SpurLautheit extends Lautheit { spur_id: string; nr: number; name: string; spitze_db: number; stumm: boolean; unter_messgrenze: boolean;
  grund?: 'ruht' | 'clip_stumm'; ruht_clips?: string[]; stumme_clips?: string[] }
// 1.10 T10 (AK24): the entry of a group (its members, the group strip, its target chain and the returns they feed)
// or of a return (as the mix feeds it, wet only)
export type GruppenLautheit = Lautheit & { nr: number; name: string; spitze_db: number; stumm: boolean; unter_messgrenze: boolean }
  & ({ gruppe_id: string; return_id?: never } | { return_id: string; gruppe_id?: never });
export interface LautheitAntwort {
  von_beat: number; bis_beat: number;
  spuren: SpurLautheit[];
  summe: Lautheit & { spitze_db: number; unter_messgrenze: boolean; regler_quelle: RenderAntwort['regler_quelle'] };
  gruppen: GruppenLautheit[];
  returns: GruppenLautheit[];
  verlauf?: LautheitVerlauf;   // only with je_takte
  messpunkt?: 'vor_master';    // only with ohne_master: every strip and the sum were rendered without the master stages and its fader (B1)
  rechenzeit_s: number;        // B3: seconds this call took (renders, freeze wait and measuring), one decimal
}

// The curve (je_takte): loudness and true peak per window of N bars over the range, per strip, from the same single render per strip. Window i spans
// grenzen_beat[i]..grenzen_beat[i+1] (the last one may be shorter); `lufs` is BS.1770 integrated loudness of that window alone (null = silent or below
// the measuring floor), `true_peak` the largest frame true peak in dBFS (null = silence). Strips that are silent as a whole appear only in the old lists.
export interface VerlaufReihe { lufs: (number | null)[]; true_peak: (number | null)[] }
export type SpurReihe = VerlaufReihe & { spur_id: string; nr: number; name: string };
export type GruppenReihe = VerlaufReihe & ({ gruppe_id: string; return_id?: never } | { return_id: string; gruppe_id?: never }) & { nr: number; name: string };
export interface LautheitVerlauf {
  je_takte: number; takt_beats: number; grenzen_beat: number[]; takt: number[];
  summe: VerlaufReihe;
  spuren: SpurReihe[];
  gruppen: (VerlaufReihe & { gruppe_id: string; nr: number; name: string })[];
  returns: (VerlaufReihe & { return_id: string; nr: number; name: string })[];
}
const JE_TAKTE_MAX = 256, FENSTER_MAX = 256;
export interface Kurve { je_takte: number; takt_beats: number; grenzen: number[] }

// Window edges in beats from `von` to `bis`: je_takte bars each (a bar is taktart[0] * 4 / taktart[1] quarter beats), the last window takes the rest.
export function kurvenFenster(jeTakte: number, taktart: readonly [number, number], von: number, bis: number): Kurve {
  const taktBeats = taktart[0] * 4 / taktart[1], breite = jeTakte * taktBeats;
  const grenzen = [von];
  for (let g = von + breite; g < bis - 1e-9; g += breite) grenzen.push(Math.round(g * 1e6) / 1e6);
  grenzen.push(bis);
  return { je_takte: jeTakte, takt_beats: taktBeats, grenzen };
}

// je_takte of POST /proj/lautheit: absent = no curve; otherwise a whole number of bars, 1 to JE_TAKTE_MAX, giving at most FENSTER_MAX windows.
export function leseKurve(v: unknown, taktart: readonly [number, number], von: number, bis: number,
  fehl: (grund: string, text: string) => never): Kurve | null {
  if (v === undefined) return null;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > JE_TAKTE_MAX) {
    fehl('argument_ungueltig', `je_takte: a whole number of bars from 1 to ${JE_TAKTE_MAX} is required`);
  }
  const k = kurvenFenster(v, taktart, von, bis);
  if (k.grenzen.length - 1 > FENSTER_MAX) {
    fehl('argument_ungueltig',
      `je_takte ${v} over beat ${von} to ${bis} makes ${k.grenzen.length - 1} windows; at most ${FENSTER_MAX}: use a larger je_takte or a shorter range`);
  }
  return k;
}

// The values of every window from the frame log of one strip's render (the file starts at beat `von`).
export function kurvenReihe(frames: readonly LautheitFrame[], k: Kurve, von: number, karte: TempoEintrag[] | undefined, basisBpm: number): VerlaufReihe {
  const sek = (b: number): number => dauerSek(karte, basisBpm, von, b);
  const lufs: (number | null)[] = [], true_peak: (number | null)[] = [];
  for (let i = 0; i + 1 < k.grenzen.length; i++) {
    const f = fensterWerte(frames, sek(k.grenzen[i]), sek(k.grenzen[i + 1]));
    lufs.push(f.lufs_i === null ? null : rund1(f.lufs_i));
    true_peak.push(f.spitze_db <= STILLE_DB ? null : rund1(f.spitze_db));
  }
  return { lufs, true_peak };
}
export const leereReihe = (k: Kurve): VerlaufReihe => ({ lufs: k.grenzen.slice(1).map(() => null), true_peak: k.grenzen.slice(1).map(() => null) });

// Clips of `s` that touch [von, bis) and rest or are muted, and whether anything else sounds there: an audio clip that is not muted or a midi clip with
// notes that does not rest. A track with a freeze plays the freeze, so its clips do not count (nothing reported).
export function ruhendeClips(s: Spur, von: number, bis: number): { ruhend: string[]; stumm: string[]; spielt: boolean } {
  if (s.freeze) return { ruhend: [], stumm: [], spielt: true };
  const ruhend: string[] = [], stumm: string[] = [];
  let spielt = false;
  for (const c of s.clips) {
    if (!(c.start_beat < bis && c.start_beat + c.laenge_beats > von)) continue;
    if (c.art === 'audio') { if (c.stumm === true) stumm.push(c.id); else spielt = true; }
    else if (c.ruht) ruhend.push(c.id);
    else if (c.noten.length > 0) spielt = true;
  }
  return { ruhend, stumm, spielt };
}
// the reason and the clip lists of one track entry from ruhendeClips: 'ruht' when a clip rests (as before), else 'clip_stumm'; the lists stand whenever
// they are not empty. The caller sets the reason only on a track that plays nothing.
export function stilleAngaben(ru: { ruhend: string[]; stumm: string[] }): { grund?: 'ruht' | 'clip_stumm'; ruht_clips?: string[]; stumme_clips?: string[] } {
  return { ...(ru.ruhend.length ? { grund: GRUND_RUHT as 'ruht' } : ru.stumm.length ? { grund: GRUND_CLIP_STUMM as 'clip_stumm' } : {}),
    ...(ru.ruhend.length ? { ruht_clips: ru.ruhend } : {}), ...(ru.stumm.length ? { stumme_clips: ru.stumm } : {}) };
}

// One measured render: the numbers of the whole range and, with a curve, the series of the windows. The WAV is deleted as soon as it is measured
// (a whole song is hundreds of MB).
export type Messung = { r: RenderAntwort; l: Lautheit; unter: boolean; reihe?: VerlaufReihe };
export async function messeRender(r: RenderAntwort, aus: string, ffmpeg: string[] | undefined, kurve: Kurve | null, von: number,
  karte: TempoEintrag[] | undefined, basisBpm: number): Promise<Messung> {
  try {
    if (r.spitze_db <= STILLE_DB) return { r, l: OHNE_LAUTHEIT, unter: false, ...(kurve ? { reihe: leereReihe(kurve) } : {}) };
    const frames: LautheitFrame[] = [];
    const m = untermessgrenze(await messeLautheit(aus, ffmpeg, 120_000, kurve ? { frames } : {}));
    return { r, l: m.l, unter: m.unter, ...(kurve ? { reihe: kurvenReihe(frames, kurve, von, karte, basisBpm) } : {}) };
  } finally { fs.rmSync(aus, { force: true }); }
}

// The entries of one list of the answer (tracks, groups or returns) with their curve series. The answer keeps the order of the old serial loop whatever
// render finishes first: `job` reserves the place now and the job fills it in. `fest` is an entry decided without a render (silent, muted, resting).
export class Zeilen<T, V extends VerlaufReihe> {
  readonly eintraege: T[] = [];
  private readonly reihen: (V | null)[] = [];
  fest(e: T): void { this.eintraege.push(e); this.reihen.push(null); }
  job(jobs: (() => Promise<void>)[], kopf: object, messe: () => Promise<Messung>, bau: (m: Messung) => T): void {
    const k = this.eintraege.length;
    this.eintraege.push(undefined as T); this.reihen.push(null);
    jobs.push(async () => {
      const m = await messe();
      this.eintraege[k] = bau(m);
      this.reihen[k] = m.r.spitze_db <= STILLE_DB || !m.reihe ? null : { ...kopf, ...m.reihe } as V;
    });
  }
  verlauf(): V[] { return this.reihen.filter((z): z is V => z !== null); }
}
