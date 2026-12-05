// Judgement view (proj_analyse urteil): the sections of the range and the time columns of a measurement that fall into them. Pure functions.
import type { Projekt } from './model.ts';
import { RATE, FFT_N } from './sound_contract.ts';
import type { Block } from './ear_contract.ts';
import { beatZuSek, sekZuBeat } from '../public/production/tempo_map.js';
import type { TempoEintrag } from './tempo_rechnung.ts';

export const MAX_BLOECKE = 64;
const EPS = 1e-9;
/** Projects up to this many bars are cut into blocks of 4 bars, longer ones into blocks of 8. */
const KURZ_TAKTE = 32;

/** Beats of one bar (the project beat is a quarter). */
export const takteBeats = (taktart: readonly [number, number]): number => (taktart[0] * 4) / taktart[1];
/** The 1-based bar of a beat. */
export const takt = (beat: number, tb: number): number => Math.floor(beat / tb + EPS) + 1;
/** The last bar a section [von, bis) touches. */
export const letzterTakt = (bis: number, tb: number): number => Math.max(1, Math.ceil(bis / tb - EPS));

/** The sections of [von, bis): the markers inside the range cut it (the first section carries the name of the marker in force at `von`, else "start"),
 *  without a marker or with `takteJeBlock` blocks of that many bars from `von` (default 4 bars up to 32 bars of range, else 8; doubled until at most
 *  MAX_BLOECKE). `fest`: the block length used, null when the markers cut. */
export function baueBloecke(
  p: Pick<Projekt, 'marker' | 'taktart'>, von: number, bis: number, takteJeBlock?: number,
): { bloecke: Block[]; fest: number | null } {
  const tb = takteBeats(p.taktart);
  const marker = (p.marker ?? []).filter((m) => m.beat > von + EPS && m.beat < bis - EPS).sort((a, b) => a.beat - b.beat);
  if (takteJeBlock === undefined && marker.length > 0 && marker.length < MAX_BLOECKE) {
    const davor = [...(p.marker ?? [])].filter((m) => m.beat <= von + EPS).sort((a, b) => b.beat - a.beat)[0];
    const kanten = [von, ...marker.map((m) => m.beat), bis], namen = [davor?.name ?? 'start', ...marker.map((m) => m.name)];
    return { bloecke: namen.map((name, i) => ({ nr: i, name, von: kanten[i], bis: kanten[i + 1] })), fest: null };
  }
  const takte = (bis - von) / tb;
  let n = takteJeBlock ?? (takte <= KURZ_TAKTE ? 4 : 8);
  while (Math.ceil(takte / n) > MAX_BLOECKE) n *= 2;
  const bloecke: Block[] = [];
  for (let b = von, i = 0; b < bis - EPS; b += n * tb, i++) {
    const e = Math.min(bis, b + n * tb);
    bloecke.push({ nr: i, name: `bars ${takt(b, tb)}-${letzterTakt(e, tb)}`, von: b, bis: e });
  }
  return { bloecke, fest: n };
}

/** The section index of every time column of a measurement (hop `sek_je_spalte`, window 8192 frames: a column stands at its window centre); a column
 *  behind the range is put into the last section. */
export function spaltenBloecke(spalten: number, sekJeSpalte: number, von: number, tempo: number, bloecke: readonly Block[],
  karte?: readonly TempoEintrag[]): Int16Array {
  const aus = new Int16Array(spalten);
  const beatsJeSek = tempo / 60;
  const mitKarte = Array.isArray(karte) && karte.length > 0;
  const sek0 = mitKarte ? beatZuSek(karte, tempo, von) : 0;
  for (let c = 0, b = 0; c < spalten; c++) {
    const beat = mitKarte ? sekZuBeat(karte, tempo, sek0 + c * sekJeSpalte + FFT_N / 2 / RATE)
      : von + (c * sekJeSpalte + FFT_N / 2 / RATE) * beatsJeSek;
    while (b < bloecke.length - 1 && beat >= bloecke[b].bis - EPS) b++;
    aus[c] = b;
  }
  return aus;
}
