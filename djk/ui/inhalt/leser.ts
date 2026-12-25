// Readers of the content store (slice 2, task 1; spec C10 and C11): the conversions every reader of key, tempo grid and onsets needs, as pure
// functions. The callers pass the merged envelopes they got from `InhaltZugang.liesSync` (or null); nothing here touches a file.
// Decisions: D2 (dominant key, Camelot), D3 (warp marker map and the unsure bar one) of docs/superpowers/plans/2026-12-02-content-model-slice2.md.
import { ARA_ARTEN, FORMAT } from './envelope.ts';
import type { Art, Eintrag, Grad, Umschlag } from './envelope.ts';
import { tonartWurzel } from '../project/live.ts';

/** the dominant key of a whole source: name, Camelot (null for an entry that uses no interval), grade, start second of the winning entry */
export interface DominanteTonart { name: string; camelot: string | null; grad: Grad; s: number }
/** what the warp takes from a beats list: marker map `[source s, beat]` and whether bar one is unsure (same shape as `KartenDaten` of project/warp.ts) */
export interface BeatKarte { marker: [number, number][]; eins_unsicher: boolean }

const benutzt = (v: unknown): boolean => typeof v === 'number' && v !== 0;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

/**
 * The Camelot key of a `tonarten` entry (D2): minor when the interval table uses the minor third (index 3) and not the major third (index 4), else
 * major. Major: number `((grundton + 7) mod 12) + 1`, letter B; minor: `((grundton + 4) mod 12) + 1`, letter A. An entry that uses no interval gives null.
 */
export function camelotVon(e: { grundton?: unknown; intervalle?: unknown } | null | undefined): string | null {
  if (!e || !Array.isArray(e.intervalle) || typeof e.grundton !== 'number' || !Number.isInteger(e.grundton)) return null;
  const t = e.intervalle as unknown[];
  if (!t.some(benutzt)) return null;
  const moll = benutzt(t[3]) && !benutzt(t[4]);
  return `${mod(e.grundton + (moll ? 4 : 7), 12) + 1}${moll ? 'A' : 'B'}`;
}

/**
 * The entry of `tonarten` that covers the longest stretch of the source (D2). An entry holds the time up to the next one, the first also the time before
 * itself (from 0 s), the last one up to `dauer_s`; a tie goes to the earlier entry. Null for no entries.
 */
export function dominanteTonart(u: Umschlag | null | undefined, dauer_s: number): DominanteTonart | null {
  const liste = (u?.eintraege ?? []) as Eintrag[];
  if (liste.length === 0) return null;
  let beste = 0, laenge = -Infinity;
  for (let i = 0; i < liste.length; i++) {
    const von = i === 0 ? 0 : (liste[i].s as number);
    const bis = i + 1 < liste.length ? (liste[i + 1].s as number) : Math.max(dauer_s, von);
    const l = Math.max(0, Math.min(bis, dauer_s) - von);
    if (l > laenge) { laenge = l; beste = i; }
  }
  const e = liste[beste];
  return { name: String(e.name ?? ''), camelot: camelotVon(e), grad: (e.grad ?? u!.grad) as Grad, s: e.s as number };
}

/**
 * The key and tempo that his corrections give a track (merged `tonarten` and `tempo` lists; an entry of grade justiert or bestaetigt comes from a
 * correction piece, producers cannot write these grades). A field without a correction is absent: what the caller had then stays.
 * The key is the one that holds the longest, the tempo the median of the segments of the tempo map.
 */
export function korrigierteWerte(tonarten: Umschlag | null | undefined, tempo: Umschlag | null | undefined, dauer_s: number): { camelot?: string; bpm?: number } {
  const hand = (g: unknown): boolean => g === 'justiert' || g === 'bestaetigt';
  const aus: { camelot?: string; bpm?: number } = {};
  const list = (tonarten?.eintraege ?? []) as Eintrag[];
  const key = list.some((e) => hand(e.grad)) ? dominanteTonart(tonarten, dauer_s) : null;
  if (key && hand(key.grad) && key.camelot) aus.camelot = key.camelot;
  const map = (tempo?.eintraege ?? []) as Eintrag[];
  if (map.some((e) => hand(e.grad))) {
    const bpm = map.slice(1).map((e, i) => (60 * ((e.viertel as number) - (map[i].viertel as number))) / ((e.s as number) - (map[i].s as number)))
      .filter((x) => Number.isFinite(x) && x > 0).sort((x, y) => x - y);
    if (bpm.length) aus.bpm = Math.round(((bpm[(bpm.length - 1) >> 1] + bpm[bpm.length >> 1]) / 2) * 100) / 100;
  }
  return aus;
}

/**
 * The warp's marker map from a merged `beats` list (D3): `[s, k - k1]` with `k1` the index of the first `eins` beat, so beats before bar one count
 * negative. Null for fewer than two beats or no `eins`. `eins_unsicher` is false when the first `eins` beat comes from a correction piece
 * (grade justiert or bestaetigt), else it is `konf < 0.5` of that beat (no `konf` counts as unsure).
 */
export function karteAusBeats(u: Umschlag | null | undefined): BeatKarte | null {
  const liste = (u?.eintraege ?? []) as Eintrag[];
  const k1 = liste.findIndex((b) => b.eins === true);
  if (liste.length < 2 || k1 < 0) return null;
  const e = liste[k1];
  const sicher = e.grad === 'justiert' || e.grad === 'bestaetigt' || (typeof e.konf === 'number' && e.konf >= 0.5);
  return { marker: liste.map((b, k): [number, number] => [b.s as number, k - k1]), eins_unsicher: !sicher };
}

/** the `s` of every onset, ascending */
export function onsetsSekunden(u: Umschlag | null | undefined): number[] {
  return (u?.eintraege ?? []).map((e) => e.s as number).sort((a, b) => a - b);
}

// ---- the song as a source (C11) ----------------------------------------------------------------------------------------------------------

const SONG_SHA = '0'.repeat(64);   // the song has no audio; the envelope needs a source identity, this one names none
const NOTEN = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const DUR = [255, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 1];
const MOLL = [255, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0];

export interface SongProjekt { tempo_bpm: number; taktart?: [number, number] | number[]; tonart?: { grundton: number; skala: string } | string | null }

// Circle-of-fifths index (-5..6) of a pitch class
const quintenIndex = (pc: number): number => { const f = mod(pc * 7, 12); return f > 6 ? f - 12 : f; };

// Key of the song as { tonic pitch class, minor }: the project's `{ grundton, skala }` (major or minor only) or a Camelot string (`tonartWurzel`; nA is minor)
function songTonart(t: SongProjekt['tonart']): { pc: number; moll: boolean } | null {
  if (t && typeof t === 'object') {
    if ((t.skala !== 'major' && t.skala !== 'minor') || !Number.isInteger(t.grundton)) return null;
    return { pc: mod(t.grundton, 12), moll: t.skala === 'minor' };
  }
  if (typeof t === 'string') {
    const w = tonartWurzel(t);
    if (w === null) return null;
    const moll = /A\s*$/i.test(t);
    return { pc: moll ? (w + 9) % 12 : w, moll };
  }
  return null;
}

/**
 * The song context asked like a clip (C11): the project's own tempo, meter and key as an envelope of the content model, grade justiert (the user set
 * them), producer `{ projekt, 1 }`. Kinds the song does not know give null. The envelope is a merged answer, not a producer write (it passes
 * `pruefeVerschmolzen`, not `pruefeUmschlag`). A tempo is two points of the map (0 s at quarter 0, 60 s at quarter `tempo_bpm`), as the contract's
 * tempo entry holds only `s` and `viertel`; the key is one entry from 0 s.
 */
export function liesSong(p: SongProjekt, art: Art, jetzt: Date = new Date()): Umschlag | null {
  const grad: Grad = 'justiert';
  let eintraege: Eintrag[];
  if (art === 'tempo') {
    eintraege = [{ s: 0, viertel: 0, grad }, { s: 60, viertel: p.tempo_bpm, grad }];
  } else if (art === 'takte') {
    const [zaehler, nenner] = Array.isArray(p.taktart) && p.taktart.length === 2 ? p.taktart : [4, 4];
    eintraege = [{ zaehler, nenner, s: 0, viertel: 0, grad }];
  } else if (art === 'tonarten') {
    const t = songTonart(p.tonart);
    if (!t) return null;
    eintraege = [{ grundton: quintenIndex(t.pc), intervalle: [...(t.moll ? MOLL : DUR)], name: `${NOTEN[t.pc]} ${t.moll ? 'minor' : 'major'}`, s: 0, viertel: 0, grad }];
  } else return null;
  return {
    format: FORMAT, art, quelle_sha: SONG_SHA, ara: ARA_ARTEN.has(art), erzeuger: { name: 'projekt', version: '1' }, grad,
    erzeugt: jetzt.toISOString().replace(/\.\d{3}Z$/, 'Z'), eintraege, korrigiert: 0,
  };
}

// ---- chords and keys at a time (slice 3, B2; case file djk/contract/cases/inhalt/leser_akkorde.json; Python twin inhalt/leser.py) -----------

/** Chords whose `konf` lies below this are unsure (bench M22 part 2: at 0.0 the majmin precision on guitar comping rises from 0.77 to 0.87 with
 *  69 % of the time kept). A corrected chord (justiert, bestaetigt) is never unsure. Same value in ui/public/inhalt/contract.js and inhalt/leser.py. */
export const AKKORD_KONF_SCHWELLE = 0.0;

export interface AkkordBei { eintrag: Eintrag; index: number; bis_s: number | null; unsicher: boolean }
export interface TonartBei { eintrag: Eintrag; index: number; camelot: string | null }
export interface AkkordUebersicht { anzahl: number; abdeckung: number; unsicher: number }

const luecke = (e: Eintrag): boolean => !Array.isArray(e.intervalle) || !(e.intervalle as unknown[]).some(benutzt);
const unsicher = (e: Eintrag): boolean =>
  e.grad !== 'justiert' && e.grad !== 'bestaetigt' && typeof e.konf === 'number' && e.konf < AKKORD_KONF_SCHWELLE;

/** index of the last entry with entry s <= s, or -1 */
function indexBei(liste: Eintrag[], s: number): number {
  let i = -1;
  for (let k = 0; k < liste.length; k++) { if ((liste[k].s as number) <= s) i = k; else break; }
  return i;
}

/** The chord sounding at source second `s`; null before the first chord, on a gap entry (no interval used) or without entries. On the merged view, so corrections apply. */
export function akkordBei(u: Umschlag | null | undefined, s: number): AkkordBei | null {
  const liste = (u?.eintraege ?? []) as Eintrag[];
  const i = indexBei(liste, s);
  if (i < 0 || luecke(liste[i])) return null;
  return { eintrag: liste[i], index: i, bis_s: i + 1 < liste.length ? (liste[i + 1].s as number) : null, unsicher: unsicher(liste[i]) };
}

/** The key segment at source second `s` (the first entry also covers the time before itself, as in `dominanteTonart`); null without entries. */
export function tonartBei(u: Umschlag | null | undefined, s: number): TonartBei | null {
  const liste = (u?.eintraege ?? []) as Eintrag[];
  if (liste.length === 0) return null;
  const i = Math.max(0, indexBei(liste, s));
  return { eintrag: liste[i], index: i, camelot: camelotVon(liste[i]) };
}

/** Chords that are no gap, the share of `dauer_s` they cover and the unsure share of that time; null without entries. An entry holds the time up to the next one, the last up to `dauer_s`. */
export function akkordUebersicht(u: Umschlag | null | undefined, dauer_s: number): AkkordUebersicht | null {
  const liste = (u?.eintraege ?? []) as Eintrag[];
  if (liste.length === 0 || !(dauer_s > 0)) return null;
  let anzahl = 0, zeit = 0, uns = 0;
  liste.forEach((e, i) => {
    if (luecke(e)) return;
    const bis = i + 1 < liste.length ? (liste[i + 1].s as number) : dauer_s;
    const d = Math.max(0, Math.min(bis, dauer_s) - (e.s as number));
    anzahl++; zeit += d;
    if (unsicher(e)) uns += d;
  });
  return { anzahl, abdeckung: zeit / dauer_s, unsicher: zeit > 0 ? uns / zeit : 0 };
}
