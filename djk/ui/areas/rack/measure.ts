// GET /rack/messung (hand tool `rack`, plan 2026-12-16 W4-C): the measured descriptors of a pad "as played" and of library sounds by sha, so that
// Cypher can pick a darker hat, a punchier kick or a shorter tail by numbers instead of by guess, and level-match and tune a replacement.
// The descriptors (one `Messung`):
//   spitze_db       sample peak of both channels, dBFS
//   lufs_kurz       ungated K-weighted loudness of the first 400 ms (the whole sound when shorter), LUFS (sampler/loudness.ts)
//   zentroid_hz     power-weighted spectral centroid of a Hann window of 8192 frames from the onset (the first frame within 40 dB of the peak)
//   crest_30ms_db   peak over RMS of the mono sum over the first 30 ms from the onset: a high value is a sharp transient (punch)
//   abkling_ms      time from the peak of the 2 ms RMS envelope to 30 dB below it; the rest of the sound when it never falls that far
// A pad is measured as played: the window (`start`, `ende` frames), the shift `halbton` (resampled like the core's pitch ratio 2^(h/12)), and the gain
// (`kit.gain_db` times the pad's `gain`). Filters, envelopes and effects of schema 3 are NOT modelled. A silent sound has null descriptors.
import fs from 'node:fs';
import path from 'node:path';
import { KitFehler, kitPegelFaktor } from '../../project/kit_storage.ts';
import { klangGruppe, stimmeKlang, type KlangStimmung } from '../../project/kit_voices.ts';
import { lufsFenster } from '../../sampler/loudness.ts';
import { fft, hann } from '../../wave/fft.ts';
import { liesRohKit, loeseNote, type RohKlang, type Teil } from './part.ts';
import { paramsVon } from './state.ts';
import type { PadParameter, RackNote } from './contract.ts';

export const MESS_RATE = 48000;
export const MESS_SHAS_MAX = 24;
const FFT_N = 8192, ONSET_DB = -40, CREST_MS = 30, KURZ_MS = 400, HUELLE_MS = 2, ABKLING_DB = 30, RUNDEN_PARALLEL = 4, KANDIDAT_SEKUNDEN = 8;

/** The descriptors of one sound (see the head of this file); every key but `sekunden` is null for a silent sound. */
export interface Messung {
  sekunden: number;
  spitze_db: number | null;
  lufs_kurz: number | null;
  zentroid_hz: number | null;
  crest_30ms_db: number | null;
  abkling_ms: number | null;
}
export type MessStimmung = { tonika: number | null; halbton: number | null; ziel: 'tonika' | 'quinte' | null; f0: number | null; grund?: string };
export interface MessPad {
  note: RackNote;
  name: string;
  quelle: string | null;       // `datei:<sha>` of the library sound the pad was set from, null for a sound the kit came with
  params: PadParameter;
  messung: Messung | null;     // as played now
  messung_gestimmt?: Messung | null;   // as played with the shift that `stimmung` proposes (only with a tonal pad and a key)
}
export interface MessKandidat { sha: string; messung: Messung | null; grund?: 'quelle_unbekannt' | 'quelle_unlesbar' }
export interface MessAntwort { ok: true; strom: number; pad?: MessPad; stimmung?: MessStimmung; kandidaten?: MessKandidat[] }

const rund = (x: number, stellen: number): number => Math.round(x * 10 ** stellen) / 10 ** stellen;
const db = (x: number): number => 20 * Math.log10(x);

/** The descriptors of an interleaved stereo float32 sound at 48 kHz. */
export function messe(roh: Float32Array): Messung {
  const n = roh.length >> 1, sekunden = rund(n / MESS_RATE, 4);
  const leer: Messung = { sekunden, spitze_db: null, lufs_kurz: null, zentroid_hz: null, crest_30ms_db: null, abkling_ms: null };
  if (n === 0) return leer;
  let spitze = 0;
  const mono = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const l = roh[2 * i], r = roh[2 * i + 1];
    spitze = Math.max(spitze, Math.abs(l), Math.abs(r));
    mono[i] = (l + r) / 2;
  }
  if (!(spitze > 1e-9)) return leer;
  let monoSpitze = 0;
  for (let i = 0; i < n; i++) monoSpitze = Math.max(monoSpitze, Math.abs(mono[i]));
  const schwelle = monoSpitze * 10 ** (ONSET_DB / 20);
  let onset = 0;
  while (onset < n - 1 && Math.abs(mono[onset]) < schwelle) onset++;

  // short loudness: the first 400 ms of the sound
  const kurz = Math.min(n, Math.round(KURZ_MS * MESS_RATE / 1000));
  const links = new Float32Array(kurz), rechts = new Float32Array(kurz);
  for (let i = 0; i < kurz; i++) { links[i] = roh[2 * i]; rechts[i] = roh[2 * i + 1]; }
  const lufs = lufsFenster(links, rechts, 0, kurz);

  // spectral centroid from the onset
  const re = new Float64Array(FFT_N), im = new Float64Array(FFT_N), w = hann(FFT_N);
  for (let i = 0; i < FFT_N && onset + i < n; i++) re[i] = mono[onset + i] * w[i];
  fft(re, im);
  let summe = 0, gewicht = 0;
  for (let k = 1; k < FFT_N / 2; k++) { const p = re[k] * re[k] + im[k] * im[k]; summe += p * k * MESS_RATE / FFT_N; gewicht += p; }

  // crest of the first 30 ms from the onset
  const fenster = Math.min(n - onset, Math.round(CREST_MS * MESS_RATE / 1000));
  let sp = 0, qs = 0;
  for (let i = 0; i < fenster; i++) { const v = Math.abs(mono[onset + i]); sp = Math.max(sp, v); qs += v * v; }
  const rms = Math.sqrt(qs / Math.max(fenster, 1));

  // decay: the 2 ms RMS envelope, from its peak to 30 dB below
  const block = Math.round(HUELLE_MS * MESS_RATE / 1000), anzahl = Math.floor(n / block);
  const huelle = new Float64Array(anzahl);
  let hoechst = 0, hoechstAt = 0;
  for (let b = 0; b < anzahl; b++) {
    let q = 0;
    for (let i = b * block; i < (b + 1) * block; i++) q += mono[i] * mono[i];
    huelle[b] = Math.sqrt(q / block);
    if (huelle[b] > hoechst) { hoechst = huelle[b]; hoechstAt = b; }
  }
  let ende = anzahl;
  const unten = hoechst * 10 ** (-ABKLING_DB / 20);
  for (let b = hoechstAt + 1; b < anzahl; b++) if (huelle[b] <= unten) { ende = b; break; }

  return {
    sekunden, spitze_db: rund(db(spitze), 2), lufs_kurz: rund(lufs, 2),
    zentroid_hz: gewicht > 0 ? rund(summe / gewicht, 1) : null,
    crest_30ms_db: rms > 0 ? rund(db(sp / rms), 2) : null,
    abkling_ms: rund((ende - hoechstAt) * HUELLE_MS, 1),
  };
}

export type SpielEinstellung = { start?: number; ende?: number; halbton?: number; gain?: number };

/** The sound as the pad plays it: the window, the pitch shift (linear interpolation at the rate 2^(h/12)), the pad gain and the kit level factor. */
export function spieleWieGespielt(roh: Float32Array, e: SpielEinstellung, pegel: number): Float32Array {
  const n = roh.length >> 1;
  const von = Math.max(0, Math.min(n, e.start ?? 0)), bis = Math.max(von, Math.min(n, e.ende ?? n));
  const faktor = pegel * (e.gain ?? 1), rate = 2 ** ((e.halbton ?? 0) / 12);
  const fenster = bis - von;
  const aus = new Float32Array(2 * Math.floor(fenster / rate));
  for (let i = 0; i < aus.length / 2; i++) {
    const pos = i * rate, a = Math.floor(pos), t = pos - a, b = Math.min(a + 1, fenster - 1);
    for (let c = 0; c < 2; c++) aus[2 * i + c] = ((1 - t) * roh[2 * (von + a) + c] + t * roh[2 * (von + b) + c]) * faktor;
  }
  return aus;
}

export interface MessAuftrag {
  strom: number;
  teile: Teil[] | null;                      // the parts of the stream's kit target (null: only candidates are measured)
  note?: RackNote;
  shas: string[];
  tonika: { wert: number | null } | null;    // null: no `tonart` asked
  pfadVon: (sha: string) => string | null;
  dekodiere: (pfad: string) => Promise<Float32Array>;
}

const lies = async (datei: string): Promise<Float32Array> => {
  const b = await fs.promises.readFile(datei);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength - (b.byteLength % 4)));
};
const einstellungVon = (kl: RohKlang): SpielEinstellung => ({
  start: typeof kl.start === 'number' ? kl.start : undefined, ende: typeof kl.ende === 'number' ? kl.ende : undefined,
  halbton: typeof kl.halbton === 'number' ? kl.halbton : undefined, gain: typeof kl.gain === 'number' ? kl.gain : undefined,
});

async function messePad(teile: Teil[], note: RackNote, tonika: MessAuftrag['tonika']): Promise<{ pad: MessPad; stimmung?: MessStimmung }> {
  const { teil, lokal } = loeseNote(teile, note);
  const kit = liesRohKit(teil.ordner);
  const kl = kit?.klaenge.find((k) => k.note === lokal);
  if (!kit || !kl) throw new KitFehler(404, 'pad_unbekannt', `the kit has no pad on note ${note}`);
  let roh: Float32Array;
  try { roh = await lies(path.join(teil.ordner, kl.datei)); } catch { throw new KitFehler(404, 'quelle_unlesbar', 'the file of the pad cannot be read'); }
  const pegel = kitPegelFaktor(kit as { gain_db?: unknown }), ein = einstellungVon(kl);
  const pad: MessPad = { note, name: kl.name, quelle: typeof kl.quelle === 'string' ? kl.quelle : null, params: paramsVon(kl), messung: messe(spieleWieGespielt(roh, ein, pegel)) };
  if (tonika === null) return { pad };
  const hat = ein.halbton ?? 0, g = klangGruppe(kl.name);
  let s: KlangStimmung;
  if (tonika.wert === null) s = { f0: null, ziel: null, halbton: hat, grund: 'the open project has no key' };
  else if (!g) s = { f0: null, ziel: null, halbton: hat, grund: 'noise or not a tonal sound' };
  else s = stimmeKlang(roh, g, tonika.wert, hat);
  const stimmung: MessStimmung = { tonika: tonika.wert, halbton: s.halbton, ziel: s.ziel, f0: s.f0, ...(s.grund ? { grund: s.grund } : {}) };
  if (s.ziel !== null) pad.messung_gestimmt = messe(spieleWieGespielt(roh, { ...ein, halbton: s.halbton }, pegel));
  return { pad, stimmung };
}

async function messeKandidat(sha: string, a: MessAuftrag): Promise<MessKandidat> {
  const pfad = a.pfadVon(sha);
  if (pfad === null) return { sha, messung: null, grund: 'quelle_unbekannt' };
  try { return { sha, messung: messe(await a.dekodiere(pfad)) }; } catch { return { sha, messung: null, grund: 'quelle_unlesbar' }; }
}

export async function baueMessung(a: MessAuftrag): Promise<MessAntwort> {
  const antwort: MessAntwort = { ok: true, strom: a.strom };
  if (a.note !== undefined) {
    if (a.teile === null) throw new KitFehler(404, 'kit_unbekannt');
    const { pad, stimmung } = await messePad(a.teile, a.note, a.tonika);
    antwort.pad = pad;
    if (stimmung) antwort.stimmung = stimmung;
  }
  if (a.shas.length > 0) {
    const ausgabe: MessKandidat[] = new Array(a.shas.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(RUNDEN_PARALLEL, a.shas.length) }, async () => {
      for (let i = next++; i < a.shas.length; i = next++) ausgabe[i] = await messeKandidat(a.shas[i], a);
    }));
    antwort.kandidaten = ausgabe;
  }
  return antwort;
}

export const MESS_KANDIDAT_SEKUNDEN = KANDIDAT_SEKUNDEN;
