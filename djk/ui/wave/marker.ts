// Wave Editor extended: analysis markers, slices and stutter (design docs/wave-editor-design.md §6.1 and §6.6). Pure functions on interleaved stereo float32 at
// 48 kHz, no fs, no process. The detectors are the ones of the sampler (hits: project/transients.ts, pauses and words: sampler/sprache_schnitt.ts), so a marker
// lane and a sampler cut of the same file agree. Every position is an integer frame of the buffer; refusals are WaveFehler.
import { findeAnschlaege } from '../project/transients.ts';
import { findePausenLuecken, wortGrenzen } from '../sampler/sprache_schnitt.ts';
import { sprungDbVon, EMPFINDLICHKEIT_VORGABE } from '../sampler/schnitt.ts';
import type { WortFrames } from '../sampler/worte.ts';
import { MIN_BEREICH, SR, WaveFehler, type Scheibe } from './model.ts';

export const MARKER_ARTEN = ['wort', 'silbe', 'anschlag', 'pause', 'hand'] as const;
export type MarkerArt = typeof MARKER_ARTEN[number];
/** `frame` is where the marker sits (the cut point for wort, silbe and anschlag; the start of the gap for a pause), `bis` the end of what it marks (the last
 *  word of the slice, the end of the gap), `text` the word, `staerke` 0..1 the strength of a hit, `zweifel` a doubtful word (never cut at). */
export type Marker = { art: MarkerArt; frame: number; bis?: number; text?: string; staerke?: number; zweifel?: boolean };

export const MARKER_VORGABE = { empfindlichkeit: EMPFINDLICHKEIT_VORGABE, pause_ms: 120, schwelle_db: -30, einheit: 'wort' as 'wort' | 'silbe' };
/** The most slices one cut makes (the kit takes 92 pads; the sampler cut itself 64). */
export const MAX_SCHEIBEN_AUS_MARKERN = 92;
const WORT_VOR_FRAMES = Math.round(0.03 * SR);   // the first word's marker sits this far before the word (as wortGrenzen puts the bound before every other word)

const arg = (text: string): WaveFehler => new WaveFehler(400, 'argument_ungueltig', text);
const zahlIn = (x: unknown, lo: number, hi: number, name: string, vorgabe: number): number => {
  if (x === undefined) return vorgabe;
  if (typeof x !== 'number' || !Number.isFinite(x) || x < lo || x > hi) throw arg(`${name}: a number from ${lo} to ${hi} expected`);
  return x;
};

export type MarkerOptionen = {
  arten?: readonly MarkerArt[];
  empfindlichkeit?: number;       // 0..1, hits (default 0.5, the production threshold of 5 dB)
  pause_ms?: number;              // 30..1000, the shortest pause (default 120)
  schwelle_db?: number;           // -60..-6, how far below the loud parts counts as silent (default -30)
  einheit?: 'wort' | 'silbe';     // words, or words plus syllable splits
  worte?: WortFrames[] | null;    // the transcript in frames of `daten`; null/absent: no word markers
};

/** The markers of an audio, sorted by frame (and by art for equal frames). `hand` is never found, only drawn by the person. A word marker needs `worte`;
 *  without them `wort`/`silbe` give none (the caller says "no transcript"). */
export function findeMarker(daten: Float32Array, o: MarkerOptionen = {}): Marker[] {
  if (!(daten instanceof Float32Array) || daten.length % 2 !== 0) throw arg('audio: interleaved stereo Float32Array expected');
  const frames = daten.length / 2;
  const arten = o.arten ?? ['wort', 'anschlag', 'pause'];
  for (const a of arten) if (!MARKER_ARTEN.includes(a)) throw arg(`arten: ${MARKER_ARTEN.join(', ')} expected`);
  const e = zahlIn(o.empfindlichkeit, 0, 1, 'empfindlichkeit', MARKER_VORGABE.empfindlichkeit);
  const ms = zahlIn(o.pause_ms, 30, 1000, 'pause_ms', MARKER_VORGABE.pause_ms);
  const db = zahlIn(o.schwelle_db, -60, -6, 'schwelle_db', MARKER_VORGABE.schwelle_db);
  const einheit = o.einheit ?? MARKER_VORGABE.einheit;
  if (einheit !== 'wort' && einheit !== 'silbe') throw arg('einheit: wort or silbe expected');
  const aus: Marker[] = [];
  if (arten.includes('anschlag')) {
    for (const a of findeAnschlaege(daten, SR, { sprungDb: sprungDbVon(e) })) aus.push({ art: 'anschlag', frame: a.frame, staerke: a.staerke });
  }
  if (arten.includes('pause')) {
    for (const l of findePausenLuecken(daten, frames, ms, db)) aus.push({ art: 'pause', frame: l.von, bis: l.bis });
  }
  if ((arten.includes('wort') || arten.includes('silbe')) && o.worte) aus.push(...wortMarker(daten, frames, o.worte, einheit, arten.includes('wort'), arten.includes('silbe')));
  const rang = (a: MarkerArt): number => MARKER_ARTEN.indexOf(a);
  return aus.sort((a, b) => a.frame - b.frame || rang(a.art) - rang(b.art));
}

/** Word markers (and syllable splits for the unit `silbe`). Each slice of `wortGrenzen` that starts at a word gets a `wort` marker at its bound with the word's
 *  text; a slice that only continues a word gets a `silbe` marker; a doubtful word is listed with `zweifel` at its own start and never cut at. */
function wortMarker(daten: Float32Array, frames: number, worte: WortFrames[], einheit: 'wort' | 'silbe', mitWort: boolean, mitSilbe: boolean): Marker[] {
  const aus: Marker[] = [];
  const sicher = worte.filter((w) => !w.zweifel && w.von < frames).sort((a, b) => a.von - b.von);
  if (mitWort) for (const w of worte) if (w.zweifel && w.von < frames) aus.push({ art: 'wort', frame: w.von, bis: Math.min(frames, w.bis), text: w.text.trim(), zweifel: true });
  if (sicher.length === 0) return aus;
  const r = wortGrenzen(daten, frames, sicher, einheit);
  const alle = [0, ...r.grenzen, frames];
  for (let i = 0; i < alle.length - 1; i++) {
    const text = r.scheibenText[i];
    if (text === '') continue;
    const von = alle[i], bis = alle[i + 1];
    const hier = sicher.filter((x) => x.von >= von && x.von < bis);
    const ende = hier.length > 0 ? Math.max(...hier.map((x) => x.bis)) : bis;
    if (text === '-') { if (mitSilbe) aus.push({ art: 'silbe', frame: von, bis: Math.min(bis, frames), text: '-' }); continue; }
    if (!mitWort) continue;
    const frame = i === 0 ? Math.max(0, sicher[0].von - WORT_VOR_FRAMES) : von;
    aus.push({ art: 'wort', frame, bis: Math.min(frames, ende), text: text.trim() });
  }
  return aus;
}

// ---- slices ------------------------------------------------------------------------------------------------------------------------------------------

export type SchnittArt = 'wort' | 'silbe' | 'anschlag' | 'pause' | 'hand' | 'raster';
export const RASTER_ANZAHL = [2, 3, 4, 5, 6, 7, 8, 12, 16, 24, 32, 48, 64];

/** Slices from markers. Hits, words, syllables and hand markers cut AT the marker: slice i runs from marker i to marker i + 1 (the last to the end of the audio;
 *  the audio before the first marker is not a slice). Pauses cut AROUND the gaps: a slice is the sound between two pauses, so silence is not part of a slice
 *  (the first starts at 0, the last ends at the end of the audio). Doubtful words are skipped. A slice shorter than MIN_BEREICH frames is dropped. The name of a
 *  slice is the text of its marker (a word); a syllable split continues the word before it ("-") and has no name; slices by `silbe` cut at the word starts too. */
export function scheibenAusMarkern(marker: readonly Marker[], frames: number, art: Exclude<SchnittArt, 'raster'>): Scheibe[] {
  const schneidet = (a: string): boolean => a === art || (art === 'silbe' && a === 'wort');   // the unit silbe cuts at words AND syllable splits, like the sampler
  const m = marker.filter((x) => schneidet(x.art) && !x.zweifel && Number.isInteger(x.frame) && x.frame >= 0 && x.frame < frames).sort((a, b) => a.frame - b.frame);
  const aus: Scheibe[] = [];
  const setze = (von: number, bis: number, name?: string): void => {
    if (bis - von < MIN_BEREICH) return;
    const n = name?.trim();
    aus.push({ von, bis, ...(n && n !== '-' ? { name: n } : {}) });
  };
  if (art === 'pause') {
    let von = 0;
    for (const p of m) { setze(von, p.frame); von = Math.min(frames, p.bis ?? p.frame); }
    setze(von, frames);
  } else {
    for (let i = 0; i < m.length; i++) setze(m[i].frame, i + 1 < m.length ? m[i + 1].frame : frames, m[i].text);
  }
  if (aus.length > MAX_SCHEIBEN_AUS_MARKERN) {
    throw new WaveFehler(422, 'zu_viele_scheiben', `${aus.length} slices; at most ${MAX_SCHEIBEN_AUS_MARKERN} fit a kit. Lower the sensitivity, lengthen the pause or cut a smaller range`);
  }
  return aus;
}

/** `n` equal slices of `[von, bis)` (default the whole audio): a fixed grid. */
export function scheibenAusRaster(frames: number, n: number, bereich?: { von: number; bis: number }): Scheibe[] {
  if (!Number.isInteger(n) || n < 1 || n > MAX_SCHEIBEN_AUS_MARKERN) throw arg(`raster: a whole number from 1 to ${MAX_SCHEIBEN_AUS_MARKERN} expected`);
  const von = bereich?.von ?? 0, bis = bereich?.bis ?? frames;
  if (!Number.isInteger(von) || !Number.isInteger(bis) || von < 0 || bis > frames || bis - von < n * MIN_BEREICH) {
    throw new WaveFehler(422, 'bereich_ausserhalb', `raster: ${von}..${bis} is not a range of 0..${frames} that holds ${n} slices`);
  }
  return Array.from({ length: n }, (_, k) => ({ von: von + Math.round(k * (bis - von) / n), bis: von + Math.round((k + 1) * (bis - von) / n) }));
}

/** A grid in musical time: `n` slices of one note value from `von`, at `tempo` BPM (a slice of 1/16 at 120 BPM is 6000 frames). */
export function scheibenAusTakt(frames: number, tempo: number, notenwert: Notenwert, von = 0): Scheibe[] {
  const len = notenFrames(tempo, notenwert);
  const aus: Scheibe[] = [];
  for (let s = von; s + len <= frames && aus.length < MAX_SCHEIBEN_AUS_MARKERN; s += len) aus.push({ von: s, bis: s + len });
  if (aus.length === 0) throw new WaveFehler(422, 'bereich_ausserhalb', `the audio is shorter than one ${notenwert} note at ${tempo} BPM`);
  return aus;
}

// ---- stutter -----------------------------------------------------------------------------------------------------------------------------------------

export const NOTENWERTE = { '1/4': 1, '1/8': 0.5, '1/16': 0.25, '1/32': 0.125 } as const;
export type Notenwert = keyof typeof NOTENWERTE;
export const STOTTER_MAX_WIEDERHOLUNGEN = 16;
const STOTTER_AUSBLENDE_FRAMES = 96;   // 2 ms at the end of every repeat: a repeat cut off at a note boundary must not click

export const notenFrames = (tempo: number, notenwert: Notenwert): number => {
  if (typeof tempo !== 'number' || !(tempo >= 20 && tempo <= 400)) throw arg('tempo: a tempo of 20..400 BPM expected');
  if (!Object.hasOwn(NOTENWERTE, notenwert)) throw arg(`notenwert: ${Object.keys(NOTENWERTE).join(', ')} expected`);
  return Math.max(MIN_BEREICH, Math.round(NOTENWERTE[notenwert] * 60 / tempo * SR));
};

/** A stutter of one slice: `n` (2..16) repeats, each one `notenwert` long at `tempo` (the slice is played from its start and cut at the note length, or
 *  followed by silence when it is shorter), every repeat with a 2 ms end fade (its last frame is silent). `rampeDb` is the gain change from the first repeat to the last (linear in dB,
 *  -24..+24, default 0). The result is `n` note lengths long. */
export function stotter(scheibe: Float32Array, o: { wiederholungen: number; notenwert: Notenwert; tempo: number; rampeDb?: number }): Float32Array {
  if (!(scheibe instanceof Float32Array) || scheibe.length % 2 !== 0 || scheibe.length === 0) throw arg('audio: interleaved stereo Float32Array expected');
  const n = o.wiederholungen;
  if (!Number.isInteger(n) || n < 2 || n > STOTTER_MAX_WIEDERHOLUNGEN) throw arg(`wiederholungen: a whole number from 2 to ${STOTTER_MAX_WIEDERHOLUNGEN} expected`);
  const rampe = o.rampeDb ?? 0;
  if (typeof rampe !== 'number' || !Number.isFinite(rampe) || rampe < -24 || rampe > 24) throw arg('rampe_db: a number from -24 to 24 expected');
  const len = notenFrames(o.tempo, o.notenwert), frames = scheibe.length / 2, nimm = Math.min(len, frames);
  const aus = new Float32Array(2 * len * n);
  for (let k = 0; k < n; k++) {
    const g = 10 ** ((n === 1 ? 0 : rampe * k / (n - 1)) / 20);
    const fade = Math.min(STOTTER_AUSBLENDE_FRAMES, nimm >> 1);
    for (let i = 0; i < nimm; i++) {
      const f = i >= nimm - fade ? (nimm - 1 - i) / fade : 1;
      aus[2 * (k * len + i)] = scheibe[2 * i] * g * f;
      aus[2 * (k * len + i) + 1] = scheibe[2 * i + 1] * g * f;
    }
  }
  return aus;
}
