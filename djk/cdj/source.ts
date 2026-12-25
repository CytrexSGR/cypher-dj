// Source adapter (spec 4.5.1): the only reader of studio data. It turns catalog rows, collections, the content model and the waveform cache into the
// neutral TrackSatz model. Everything it reads comes through one interface (QuellenZugang) that tests implement with in-memory fakes; echterZugang
// is the only code that touches the real classes. Source files are only read. Computed waveforms go only into the export-owned folder.
import fs from 'node:fs';
import path from 'node:path';
import type { Katalog, Zeile } from '../ui/catalog.ts';
import type { Sammlungen } from '../ui/collection.ts';
import type { InhaltZugang } from '../ui/inhalt/access.ts';
import { KOPF, dekodiereKopf, entquantisiere, rechneUndCache, welleCacheName } from '../cues/wave.ts';
import { lade, sha1ErsteMib } from '../cues/store.ts';
import { hotcueDatei, leseHotcues, leseRaster, rasterDatei } from '../ui/deck_operation.ts';
import { viertelZuSekunde } from '../ui/inhalt/time.ts';
import { korrigierteWerte } from '../ui/inhalt/leser.ts';
import type { Umschlag } from '../ui/inhalt/envelope.ts';
import { probe as echteProbe, entscheide } from './formate.ts';
import type { Probe } from './formate.ts';
import { zeitbasis, VERSATZ_SAMPLES } from './zeitbasis.ts';
import { stickPfad, anlzOrdner, falte } from './names.ts';
import { cover as echtesCover } from './image.ts';
import { farbeNaechste } from './anlz/cues.ts';
import { CdjFehler, textVon } from './reasons.ts';
import type { Beat, CueSatz, TrackSatz } from './model.ts';

const GIB = 1024 ** 3;
const MID = /^[0-9a-f]{16}$/;
const SHA = /^[0-9a-f]{64}$/;

/** A cue of a cue file (`djk.cues/1`) as far as the export needs it: `s` and `ende_s` are source seconds. */
export interface CueEintrag { slot: number; s: number; name?: string; farbe?: string; ende_s?: number }
/** A hot cue of the deck store: `quell_beat` is a beat of the material's tempo map, `laenge` a loop length in beats (default 4). */
export interface DeckHotcue { quell_beat: number; art: 'shot' | 'loop'; laenge?: number; name?: string; farbe?: string }

export interface QuellenZugang {
  katalogMid(mid: string): Zeile[];                    // rows whose sha starts with the 16-hex material id, at most 2 (real: Katalog.eintraegeMid)
  katalogSha(sha: string): Zeile | null;               // real: Katalog.eintrag(sha) (it also finds a track by one of its sibling shas)
  sammlungListe(art?: string): { slug: string; name: string; art: string }[];   // real: Sammlungen.liste
  sammlung(slug: string): { posten: { id?: string; art: string; material_id: string }[]; name: string };   // real: Sammlungen.lies, track postings
  inhalt(sha: string, art: 'beats' | 'abschnitte' | 'tempo' | 'tonarten'): { eintraege: Record<string, unknown>[] } | null;   // real: InhaltZugang.liesSync
  datei(pfad: string): { groesse: number; mtimeMs: number } | null;   // stat of a source file (fake: table)
  welleLesen(sha: string, pfad: string, info: { groesse: number; mtimeMs: number }): Buffer | null;   // cache lookup, read only
  welleRechnen(sha: string, pfad: string): Promise<Buffer>;                                          // compute into the export-owned cache
  musikWurzel: string; cueDaten: string; hotcueOrdner: string;   // used from Task 12 on
  /** Optional: tests that must not run ffprobe pass a fake; the real access uses the probe of formate.ts. */
  probe?(pfad: string): Promise<Probe>;
  /**
   * Optional (Task 12): the prepared cues of a track by its path below `musikWurzel`; `passt` says the file still belongs to the audio (size and hash of
   * the first MiB). A source without it yields no cues. The check lives here so that `cuesVon` stays pure.
   */
  cueDatei?(pfadRel: string, pfad: string): { cues: CueEintrag[]; passt: boolean } | null;
  /** Optional (Task 12): the hot cues of the newest version of a material (16-hex id) that has its own hotcue file, with that version's grid offset. */
  deckHotcues?(mid: string): { fassung: number; basis_bpm: number; versatz_frames: number; hotcues: Record<string, DeckHotcue> } | null;
  /** Optional (Task 15): the cover of a source file as the two stick pictures, null without one, `cover_unlesbar` when broken (default: `cover` of image.ts). */
  cover?(pfad: string): Promise<{ klein: Buffer; gross: Buffer } | null>;
}

/** The studio classes behind the seam; the only place of this package that knows them. */
export function echterZugang(o: {
  katalog: Katalog; sammlungen: Sammlungen; inhalt: InhaltZugang; musikWurzel: string;
  welleCueCache: string | null; welleOrdner: string; cueDaten: string; hotcueOrdner: string;
  /** The deck store (`<bestand>/<mid>/fassungen/<basis x 1000>_r<N>/`) and the folder of the grid offsets; without a store there are no deck cues. */
  bestand?: string | null; rasterOrdner?: string | null;
}): QuellenZugang {
  const eigene = (sha: string): string => {
    if (!SHA.test(sha)) throw new CdjFehler('track_ohne_datei', 'not a sha digest');
    return path.join(o.welleOrdner, `${sha}.welle`);
  };
  const lies = (p: string): Buffer | null => {
    let b: Buffer;
    try { b = fs.readFileSync(p); } catch { return null; }
    try { dekodiereKopf(b); } catch { return null; }          // a damaged header counts as a miss
    return b;
  };
  return {
    katalogMid: (mid) => (MID.test(mid) ? o.katalog.eintraegeMid(mid) : []),
    katalogSha: (sha) => (SHA.test(sha) ? o.katalog.eintrag(sha) : null),
    sammlungListe: (art) => o.sammlungen.liste(art).map((e) => ({ slug: e.slug, name: e.name, art: e.art })),
    sammlung: (slug) => {
      const s = o.sammlungen.lies(slug);
      return {
        name: String(s.name),
        posten: s.posten.filter((p) => p.art === 'track').map((p) => ({ id: p.id, art: p.art, material_id: p.material_id ?? '' })),
      };
    },
    inhalt: (sha, art) => {
      try {
        const u = o.inhalt.liesSync(sha, art);
        return u && 'eintraege' in u ? { eintraege: u.eintraege as Record<string, unknown>[] } : null;   // the merged answer is an Umschlag; a bare Korrektur has no entries
      } catch (e) {
        if ((e as Error)?.name === 'InhaltZugangFehler') return null;   // a damaged or invalid content file is "no data", never an abort
        throw e;
      }
    },
    datei: (pfad) => {
      try {
        const st = fs.statSync(pfad);
        return st.isFile() ? { groesse: st.size, mtimeMs: st.mtimeMs } : null;
      } catch { return null; }
    },
    welleLesen: (sha, pfad, info) => {
      const eigen = lies(eigene(sha));
      if (eigen) return eigen;
      // the studio's cue cache is only a lookup, and only for files below the cue tool's music root
      if (o.welleCueCache === null || o.musikWurzel === '') return null;
      const rel = path.relative(o.musikWurzel, pfad);
      if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
      return lies(path.join(o.welleCueCache, 'welle', `${welleCacheName(rel, info.groesse, info.mtimeMs)}.welle`));
    },
    welleRechnen: (sha, pfad) => rechneUndCache(pfad, eigene(sha)),
    musikWurzel: o.musikWurzel, cueDaten: o.cueDaten, hotcueOrdner: o.hotcueOrdner,
    cueDatei: (pfadRel, pfad) => {
      try {
        const d = lade(o.cueDaten, pfadRel);
        if (!d || !Array.isArray(d.cues)) return null;
        const st = fs.statSync(pfad);
        const passt = st.isFile() && d.schluessel?.groesse === st.size && d.schluessel?.sha1_erste_mib === sha1ErsteMib(pfad);
        const cues = d.cues.map((c) => ({ slot: c.slot, s: c.s, name: c.name, farbe: c.farbe, ...(c.ende_s === undefined ? {} : { ende_s: c.ende_s }) }));
        return { passt, cues };
      } catch { return null; }                              // an unreadable audio file or cue file is "no cues", never an abort
    },
    deckHotcues: (mid) => deckHotcuesVon(o.bestand ?? null, o.rasterOrdner ?? null, o.hotcueOrdner, mid),
  };
}

/** The version folders of a material, newest first: by base tempo, then number, as `juengsteFassung` of the project area orders them. */
function deckHotcuesVon(bestand: string | null, rasterOrdner: string | null, hotcueOrdner: string, mid: string):
  ReturnType<NonNullable<QuellenZugang['deckHotcues']>> {
  if (!bestand || !MID.test(mid)) return null;
  const wurzel = path.join(bestand, mid, 'fassungen');
  let namen: string[];
  try { namen = fs.readdirSync(wurzel); } catch { return null; }
  const fassungen = namen.map((n) => /^([1-9][0-9]*)_r([1-9][0-9]*)$/.exec(n)).filter((m): m is RegExpExecArray => m !== null)
    .filter((m) => fs.existsSync(path.join(wurzel, m[0], 'fassung.json')))
    .map((m) => ({ basis: Number(m[1]), r: Number(m[2]) })).sort((a, b) => b.basis - a.basis || b.r - a.r);
  for (const f of fassungen) {
    const ref = { material_id: mid, basis_bpm: f.basis / 1000, fassung: f.r };
    const datei = hotcueDatei(hotcueOrdner, ref);
    if (!fs.existsSync(datei)) continue;
    const hotcues = leseHotcues(datei);
    if (Object.keys(hotcues).length === 0) continue;
    const versatz = rasterOrdner ? leseRaster(rasterDatei(rasterOrdner, ref)) : 0;
    return { fassung: f.r, basis_bpm: ref.basis_bpm, versatz_frames: versatz, hotcues: hotcues as Record<string, DeckHotcue> };
  }
  return null;
}

// ---- resolving a wish into tracks ----------------------------------------------------------------------------------------------------

export interface ListenEntwurf { slug: string; name: string; art: string; shas: string[] }
export type ListenBaumEntwurf = ListenEntwurf[];
export interface Wunsch { saetze: string[]; listen: string[]; shas: string[] }
export interface PostenFehler { posten: string; grund: string }

/**
 * Resolves sets, playlists and explicit shas to catalog tracks. A set posting carries only the 16-hex material id and goes through `katalogMid`:
 * one row is the track, two rows are `material_mehrdeutig`, none `track_ohne_datei`. An explicit sha goes through `katalogSha` (a sibling sha of
 * a track resolves to the catalog row). A failed posting is named in `fehler`; every other posting continues.
 */
export function aufloesen(z: QuellenZugang, wunsch: Wunsch): { shas: string[]; baum: ListenBaumEntwurf; fehler: PostenFehler[] } {
  const fehler: PostenFehler[] = [];
  const alle: string[] = [];
  const gesehen = new Set<string>();
  const nimm = (sha: string): void => { if (!gesehen.has(sha)) { gesehen.add(sha); alle.push(sha); } };
  const arten = new Map<string, string>();
  try { for (const e of z.sammlungListe()) arten.set(e.slug, e.art); } catch { /* the kind is a label only */ }

  const baum: ListenBaumEntwurf = [];
  const liste = (slug: string, standard: string): void => {
    let s: ReturnType<QuellenZugang['sammlung']>;
    try { s = z.sammlung(slug); } catch { fehler.push({ posten: slug, grund: 'plan_veraltet' }); return; }
    const shas: string[] = [];
    s.posten.forEach((p, n) => {
      if (p.art !== 'track') return;
      const name = `${slug}/${p.id ?? `#${n + 1}`}`;
      if (!MID.test(p.material_id ?? '')) { fehler.push({ posten: name, grund: 'track_ohne_datei' }); return; }
      const zeilen = z.katalogMid(p.material_id);
      if (zeilen.length > 1) { fehler.push({ posten: name, grund: 'material_mehrdeutig' }); return; }
      if (zeilen.length === 0 || zeilen[0].typ !== 'track') { fehler.push({ posten: name, grund: 'track_ohne_datei' }); return; }
      shas.push(zeilen[0].sha);
      nimm(zeilen[0].sha);
    });
    baum.push({ slug, name: s.name, art: arten.get(slug) ?? standard, shas });
  };
  for (const slug of wunsch.saetze) liste(slug, 'set');
  for (const slug of wunsch.listen) liste(slug, 'playlist');
  for (const sha of wunsch.shas) {
    const zeile = z.katalogSha(sha);
    if (!zeile || zeile.typ !== 'track') { fehler.push({ posten: sha, grund: 'track_ohne_datei' }); continue; }
    nimm(zeile.sha);
  }
  return { shas: alle, baum, fehler };
}

// ---- grid ----------------------------------------------------------------------------------------------------------------------------

const halbauf = (x: number): number => Math.floor(x + 0.5);
// a product like 127.995 * 100 may land a hair below the half: twelve significant digits first
const halbaufFest = (x: number): number => halbauf(Number(x.toPrecision(12)));
const tempoX100 = (bpm: number): number => Math.min(65535, Math.max(1, halbaufFest(bpm * 100)));
const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/**
 * The player's beat grid from the content model. `beats` entries are `{ s, eins, konf }`, `tempo` entries `{ s, viertel }` (viertel is a position in
 * quarter notes). `nr` follows the studio's `eins` flags (1 on each, then 2, 3, 4 and around; before the first flag counting backward from it);
 * no flag anywhere is `kein_raster`, the studio is never guessed. `konf` is not a gate. Tempo per beat comes from the segment of the `tempo` map that
 * holds its time (the first extends back, the last forward), without two usable entries from the interval to the next beat (the last beat reuses the
 * previous). A single beat without a tempo map takes `bpmVorgabe` (the catalog BPM); without that there is no tempo to write: `kein_raster`.
 * `versatz` maps seconds to whole milliseconds in the player's time base.
 */
export function rasterAus(
  beats: Record<string, unknown>[] | null | undefined, tempo: Record<string, unknown>[] | null | undefined,
  versatz: (s: number) => number, bpmVorgabe: number | null = null,
): Beat[] | { grund: 'kein_raster' } {
  const b = (beats ?? []).filter((e) => zahl(e?.s)).map((e) => ({ s: e.s as number, eins: e.eins === true })).sort((x, y) => x.s - y.s);
  const erste = b.findIndex((e) => e.eins);
  if (erste < 0) return { grund: 'kein_raster' };

  const nr: (1 | 2 | 3 | 4)[] = [];
  for (let i = 0; i < b.length; i++) {
    if (b[i].eins) nr.push(1);
    else if (i < erste) nr.push((((i - erste) % 4 + 4) % 4 + 1) as 1 | 2 | 3 | 4);
    else nr.push((nr[i - 1] % 4 + 1) as 1 | 2 | 3 | 4);
  }

  const punkte = (tempo ?? []).filter((e) => zahl(e?.s) && zahl(e?.viertel)).map((e) => ({ s: e.s as number, v: e.viertel as number }))
    .sort((x, y) => x.s - y.s);
  const bpm: (number | null)[] = b.map(() => null);
  if (punkte.length >= 2) {
    const seg: { bis: number; bpm: number | null }[] = [];
    for (let i = 0; i + 1 < punkte.length; i++) {
      const ds = punkte[i + 1].s - punkte[i].s;
      const w = ds > 0 ? 60 * (punkte[i + 1].v - punkte[i].v) / ds : NaN;
      seg.push({ bis: punkte[i + 1].s, bpm: Number.isFinite(w) && w > 0 ? w : null });
    }
    for (let i = 0; i < b.length; i++) {
      const k = seg.findIndex((x) => b[i].s < x.bis);
      bpm[i] = seg[k < 0 ? seg.length - 1 : k].bpm;
    }
  } else {
    for (let i = 0; i + 1 < b.length; i++) {
      const w = 60 / (b[i + 1].s - b[i].s);
      bpm[i] = Number.isFinite(w) && w > 0 ? w : null;
    }
    if (b.length >= 2) bpm[b.length - 1] = bpm[b.length - 2];
    else if (bpmVorgabe !== null && bpmVorgabe > 0) bpm[0] = bpmVorgabe;
  }
  // an unusable value takes the nearest usable one before it, else after it; none at all means there is no tempo to write
  for (let i = 0; i < b.length; i++) {
    if (bpm[i] === null) bpm[i] = bpm.slice(0, i).reverse().find((x) => x !== null) ?? bpm.slice(i).find((x) => x !== null) ?? null;
  }
  if (bpm.some((x) => x === null)) return { grund: 'kein_raster' };

  return b.map((e, i) => ({ ms: Math.max(0, halbauf(versatz(e.s))), nr: nr[i], tempo_x100: tempoX100(bpm[i] as number) }));
}

const mitte = (w: number[]): number => {
  const s = [...w].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : halbauf((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
};

// ---- waveform ------------------------------------------------------------------------------------------------------------------------

/** A `.welle` file as the model's waveform: peaks and RMS per band (low, mid, high interleaved), dequantised. Throws on a damaged file. */
export function welleAusCache(b: Buffer): NonNullable<TrackSatz['welle']> {
  const kopf = dekodiereKopf(b);
  const werte = new Float32Array(kopf.rahmen * 3);
  const rms = new Float32Array(kopf.rahmen * 3);
  for (let i = 0; i < kopf.rahmen; i++) {
    for (let band = 0; band < 3; band++) {
      werte[i * 3 + band] = entquantisiere(b[KOPF + i * 6 + band * 2]);
      rms[i * 3 + band] = entquantisiere(b[KOPF + i * 6 + band * 2 + 1]);
    }
  }
  return { werte, rms, rahmen: kopf.rahmen };
}

// ---- cues ----------------------------------------------------------------------------------------------------------------------------

export interface CueErgebnis { cues: CueSatz[]; quelle: 'cue_datei' | 'deck' | 'keine'; hinweise: string[] }
export interface CueOptionen {
  pfad: string;                                        // absolute path of the source file
  zeit: (s: number) => number;                         // source seconds -> player time base in ms (the closure the grid uses)
  raster: Beat[] | null;                               // the grid in the player's time base
  memoryAbleiten: boolean;
}
const MEMORY_MAX = 10;                                 // the players show ten memory cues
const MEMORY_NAMEN = new Set(['drop', 'break', 'outro']);

const msVon = (zeit: (s: number) => number, s: number): number => Math.max(0, halbauf(zeit(s)));
const farbeVon = (f: unknown): { rgb: [number, number, number] | null; id: number } => {
  const m = typeof f === 'string' ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(f) : null;
  if (!m) return { rgb: null, id: 0 };
  const rgb: [number, number, number] = [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
  return { rgb, id: farbeNaechste(rgb) };
};
const heiss = (slot: unknown, ms: number, loopMs: number | null, farbe: unknown, name: unknown): CueSatz => {
  const c = farbeVon(farbe);
  return { art: 'hot', slot: slot as number, ms, loop_ms: loopMs !== null && loopMs > 0 ? loopMs : null, farbe_rgb: c.rgb, farbe_id: c.id,
    name: typeof name === 'string' ? name : '' };
};
/** Hot slots 1..8 only, the first entry of a slot wins, ordered by slot. */
const nachSlot = (cues: CueSatz[]): CueSatz[] => {
  const gesehen = new Set<number>();
  const gueltig = (c: CueSatz): boolean => Number.isInteger(c.slot) && c.slot >= 1 && c.slot <= 8 && !gesehen.has(c.slot) && gesehen.add(c.slot) !== undefined;
  return cues.filter(gueltig).sort((a, b) => a.slot - b.slot);
};

function ausCueDatei(cues: CueEintrag[], zeit: (s: number) => number): CueSatz[] {
  const aus: CueSatz[] = [];
  for (const c of cues) {
    if (!c || !Number.isInteger(c.slot) || !zahl(c.s)) continue;
    // a loop is a length, so the shift of the time base cancels in it
    const laenge = zahl(c.ende_s) && c.ende_s > c.s ? halbaufFest((c.ende_s - c.s) * 1000) : null;
    aus.push(heiss(c.slot, msVon(zeit, c.s), laenge, c.farbe, c.name));
  }
  return nachSlot(aus);
}

/** Deck hot cues: the audible map beat is `quell_beat + versatz_frames / fpb`; its source second comes from the tempo view of the content model. */
function ausDeck(d: NonNullable<ReturnType<NonNullable<QuellenZugang['deckHotcues']>>>, tempo: Record<string, unknown>[] | null | undefined,
  zeit: (s: number) => number): CueSatz[] {
  const punkte = (tempo ?? []).filter((e) => zahl(e?.s) && zahl(e?.viertel)).map((e) => ({ s: e.s as number, viertel: e.viertel as number }))
    .sort((x, y) => x.s - y.s);
  const fpb = 48000 * 60 / d.basis_bpm;
  const aus: CueSatz[] = [];
  for (const [nr, h] of Object.entries(d.hotcues)) {
    if (!/^[0-9]+$/.test(nr) || !h || !zahl(h.quell_beat) || !zahl(d.versatz_frames) || !(fpb > 0)) continue;
    const q = h.quell_beat + d.versatz_frames / fpb;
    const s = viertelZuSekunde(punkte, q);
    if (!zahl(s)) continue;
    let laenge: number | null = null;
    if (h.art === 'loop') {
      const beats = zahl(h.laenge) && h.laenge > 0 ? h.laenge : 4;
      const ende = viertelZuSekunde(punkte, q + beats);
      if (zahl(ende) && ende > s) laenge = halbaufFest((ende - s) * 1000);
    }
    aus.push(heiss(Number(nr), msVon(zeit, s), laenge, h.farbe, h.name));
  }
  return nachSlot(aus);
}

/** Memory cues derived from the grid and the sections; a time used by a hot cue or within 1 ms of an earlier memory cue is skipped. */
function memoryAus(z: QuellenZugang, sha: string, heisse: CueSatz[], o: CueOptionen): CueSatz[] {
  const kandidaten: { ms: number; name: string }[] = [];
  const eins = o.raster?.find((b) => b.nr === 1);
  if (eins) kandidaten.push({ ms: eins.ms, name: '' });
  for (const e of z.inhalt(sha, 'abschnitte')?.eintraege ?? []) {
    if (!e || typeof e.name !== 'string' || !MEMORY_NAMEN.has(e.name.trim().toLowerCase()) || !zahl(e.von_s)) continue;
    kandidaten.push({ ms: msVon(o.zeit, e.von_s), name: e.name });
  }
  kandidaten.sort((a, b) => a.ms - b.ms);
  const belegt = new Set(heisse.map((c) => c.ms));
  const aus: CueSatz[] = [];
  for (const k of kandidaten) {
    if (aus.length >= MEMORY_MAX) break;
    if (belegt.has(k.ms) || (aus.length > 0 && k.ms - aus[aus.length - 1].ms <= 1)) continue;
    aus.push({ art: 'memory', slot: 0, ms: k.ms, loop_ms: null, farbe_rgb: null, farbe_id: 0, name: k.name });
  }
  return aus;
}

/**
 * The cues of one track (spec 4.5.1). Source rule: a cue file that matches the audio and holds a cue wins; none or an empty one falls through to the deck
 * store; a file that does not match is ignored with `cue_datei_veraltet`. Every time passes through `o.zeit`, the time base of the track's file kind,
 * and is rounded half up to whole ms. The result is hot cues by slot, then (only with `memoryAbleiten`) the derived memory cues by time.
 */
export function cuesVon(z: QuellenZugang, sha: string, o: CueOptionen): CueErgebnis {
  const hinweise: string[] = [];
  let heisse: CueSatz[] = [];
  let quelle: CueErgebnis['quelle'] = 'keine';

  const rel = o.pfad && z.musikWurzel !== '' ? path.relative(z.musikWurzel, o.pfad) : '';
  const innen = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  if (z.cueDatei && !innen) hinweise.push('cue_ohne_musikwurzel');
  if (z.cueDatei && innen) {
    let d: ReturnType<NonNullable<QuellenZugang['cueDatei']>> = null;
    try { d = z.cueDatei(rel, o.pfad); } catch { d = null; }   // a cue source that fails must not stop the export
    if (d && !d.passt) hinweise.push('cue_datei_veraltet');
    else if (d && Array.isArray(d.cues)) {
      heisse = ausCueDatei(d.cues, o.zeit);
      if (heisse.length > 0) quelle = 'cue_datei';
    }
  }

  if (quelle === 'keine' && z.deckHotcues) {
    let d: ReturnType<NonNullable<QuellenZugang['deckHotcues']>> = null;
    try { d = z.deckHotcues(sha.slice(0, 16)); } catch { d = null; }
    if (d && d.hotcues && Object.keys(d.hotcues).length > 0) {
      const tempo = z.inhalt(sha, 'tempo')?.eintraege;
      if ((tempo ?? []).filter((e) => zahl(e?.s) && zahl(e?.viertel)).length < 2) hinweise.push('tempo_fehlt');
      else {
        heisse = ausDeck(d, tempo, o.zeit);
        if (heisse.length > 0) { quelle = 'deck'; hinweise.push('deck_cues_naeherung'); }
      }
    }
  }

  const memory = o.memoryAbleiten ? memoryAus(z, sha, heisse, o) : [];
  return { cues: [...heisse, ...memory], quelle, hinweise };
}

// ---- one track -----------------------------------------------------------------------------------------------------------------------

export interface SatzKontext {
  id: number;
  belegtePfade: Set<string>;                           // case-folded stick paths already held; baueSatz adds the path of a built track
  belegteOrdner: Map<string, string>;                  // 'P01E/0002C3D4' -> sha; baueSatz adds the folder of a built track
  rasterLos: 'auslassen' | 'ohne_raster';
  grenze_bytes?: number;                               // the file system's largest writable file (default: FAT32, 4 GiB - 1)
  /**
   * Names fixed earlier (the manifest of a stick, or an earlier plan): taken unchanged, the name rules are not asked, and the sets still learn them.
   * `artwork_id` is the id this track gets when it has a cover.
   */
  vorgabe?: { stick_pfad: string; anlz_ordner: string; artwork_id: number };
}
export interface SatzOptionen {
  welleRechnen: boolean; versatzSamples?: number;
  memoryAbleiten?: boolean;                            // derive memory cues (default off in the library; the plan stage passes the option, default on)
  coverRechnen?: boolean;                              // read and scale the cover (default off: ffmpeg runs only in the export or plan process)
}
export type SatzAblehnung = { grund: string; text: string };

const leer = (s: string | null | undefined): boolean => s === null || s === undefined || s.trim() === '';
const oderNull = (s: string | null | undefined): string | null => (leer(s) ? null : (s as string));

/**
 * The artwork id of every sha in `shas`: a sha that is in `vorhanden` keeps its id, every other one gets max(all ids in `vorhanden`, 0) + 1, counting up
 * in the order of `shas` (a sha listed twice gets one id). Ids are never renumbered and never reused: an id of a sha that is not asked for stays taken.
 * Pure; `vorhanden` is not changed. The caller owns the call (the plan stage in stick mode, `export_main.laufe` in folder mode, one track at a time).
 */
export function vergibArtwork(shas: string[], vorhanden: Map<string, number>): Map<string, number> {
  let hoechste = 0;
  for (const id of vorhanden.values()) if (id > hoechste) hoechste = id;
  const aus = new Map<string, number>();
  for (const sha of shas) {
    if (aus.has(sha)) continue;
    const alt = vorhanden.get(sha);
    aus.set(sha, alt !== undefined ? alt : ++hoechste);
  }
  return aus;
}

/** The year of the catalog text: the leading four digits in 1000 to 2999, anything else null. */
function jahrVon(s: string | null | undefined): number | null {
  const m = /^\s*(\d{4})/.exec(s ?? '');
  const j = m ? Number(m[1]) : NaN;
  return j >= 1000 && j <= 2999 ? j : null;
}

function ablehnung(e: unknown): SatzAblehnung {
  if (e instanceof CdjFehler) return { grund: e.code, text: e.detail && e.code === 'format_nicht_unterstuetzt' ? e.detail : textVon(e.code) };
  throw e;
}

/**
 * Builds the model of one track: tags, probe, grid in the player's time base, names on the stick, the waveform and (with `coverRechnen`) the cover. Cues
 * come from `cuesVon`, `id` comes from the plan. `artwork_id` is 0 unless the track has a cover and `ctx.vorgabe` names an id: without a `vorgabe` the
 * caller assigns it (`vergibArtwork`). A refused track returns `{ grund, text }` and holds no name and reads no cover. Names are recorded in `ctx`
 * only for a track that is returned. A cover that cannot be decoded is the hint `cover_unlesbar`, the track is returned without art.
 */
export async function baueSatz(
  z: QuellenZugang, sha: string, ctx: SatzKontext, opt: SatzOptionen = { welleRechnen: false },
): Promise<TrackSatz | SatzAblehnung> {
  const zeile = z.katalogSha(sha);
  if (!zeile || zeile.typ !== 'track') return { grund: 'track_ohne_datei', text: textVon('track_ohne_datei') };
  const pfad = zeile.pfad;
  const info = pfad && path.isAbsolute(pfad) ? z.datei(pfad) : null;
  if (!pfad || !info) return { grund: 'track_ohne_datei', text: textVon('track_ohne_datei') };
  if (info.groesse > (ctx.grenze_bytes ?? 4 * GIB - 1)) return { grund: 'datei_zu_gross', text: textVon('datei_zu_gross') };

  let p: Probe;
  try { p = await (z.probe ?? echteProbe)(pfad); } catch (e) { return ablehnung(e); }
  const urteil = entscheide(p);
  if (urteil.ok === false) return { grund: urteil.grund, text: urteil.text };

  // grid: the studio's flags, the tempo map, the time base of the file's kind
  const versatz = opt.versatzSamples ?? VERSATZ_SAMPLES;
  // his corrections of key and tempo win over the catalog row
  const hand = korrigierteWerte(z.inhalt(zeile.sha, 'tonarten') as Umschlag | null, z.inhalt(zeile.sha, 'tempo') as Umschlag | null,
    p.dauer_s > 0 ? p.dauer_s : zeile.dauer_s ?? 0);
  const tafelBpm = hand.bpm ?? zeile.bpm;
  const katalogBpm = zahl(tafelBpm) && tafelBpm > 0 && halbaufFest(tafelBpm * 100) <= 65535 ? halbaufFest(tafelBpm * 100) : null;
  const zeit = (s: number): number => zeitbasis(s, p, versatz).ms;              // the one time base closure: grid and every cue use it
  const gitter = rasterAus(z.inhalt(zeile.sha, 'beats')?.eintraege, z.inhalt(zeile.sha, 'tempo')?.eintraege, zeit,
    katalogBpm === null ? null : katalogBpm / 100);
  const hinweise: string[] = [];
  let raster: Beat[] | null = null;
  if (Array.isArray(gitter)) {
    raster = gitter;
    if (!zeitbasis(0, p, versatz).geprueft) hinweise.push('zeitbasis_ungeprueft');
  } else if (ctx.rasterLos === 'auslassen') return { grund: 'kein_raster', text: textVon('kein_raster') };

  // names on the stick; recorded only now that the track is certain to be returned
  const titel = leer(zeile.titel) ? path.basename(pfad, path.extname(pfad)) : (zeile.titel as string);
  let stick: string; let ordner: string;
  if (ctx.vorgabe) {
    stick = ctx.vorgabe.stick_pfad;
    ordner = ctx.vorgabe.anlz_ordner;
  } else {
    try {
      stick = stickPfad({ kuenstler: oderNull(zeile.kuenstler), album: oderNull(zeile.release), titel, sha: zeile.sha, ext: urteil.dateityp },
        ctx.belegtePfade);
      ordner = anlzOrdner(zeile.sha, ctx.belegteOrdner);
    } catch (e) { return ablehnung(e); }
  }
  ctx.belegtePfade.add(falte(stick));
  ctx.belegteOrdner.set(ordner.replace('/PIONEER/USBANLZ/', ''), zeile.sha);

  // waveform: the export-owned folder, then the studio's cache (read only), then, when asked, a computation into the export-owned folder
  let welle: TrackSatz['welle'] = null;
  const cache = z.welleLesen(zeile.sha, pfad, info);
  if (cache) { try { welle = welleAusCache(cache); } catch { welle = null; } }
  if (!welle && opt.welleRechnen) {
    try { welle = welleAusCache(await z.welleRechnen(zeile.sha, pfad)); } catch { welle = null; }
  }
  if (!welle) hinweise.push('welle_fehlt');

  // cover: only when asked, after every refusal point; a broken picture is a warning, never a refusal
  let bild: TrackSatz['cover'] = null;
  if (opt.coverRechnen) {
    try { bild = await (z.cover ?? echtesCover)(pfad); } catch (e) {
      if (!(e instanceof CdjFehler)) throw e;
      hinweise.push('cover_unlesbar');
    }
  }

  const cue = cuesVon(z, zeile.sha, { pfad, zeit, raster, memoryAbleiten: opt.memoryAbleiten ?? false });
  hinweise.push(...cue.hinweise);

  const bpm = katalogBpm ?? (raster && raster.length > 0 ? mitte(raster.map((b) => b.tempo_x100)) : null);
  return {
    sha: zeile.sha, id: ctx.id, artwork_id: bild !== null && ctx.vorgabe ? ctx.vorgabe.artwork_id : 0,
    titel, kuenstler: oderNull(zeile.kuenstler), album: oderNull(zeile.release), genre: oderNull(zeile.genre), label: oderNull(zeile.label),
    remixer: oderNull(zeile.remixer), mix_name: oderNull(zeile.mix), jahr: jahrVon(zeile.jahr), kommentar: null,
    bpm_x100: bpm, tonart: hand.camelot ?? oderNull(zeile.camelot),
    dauer_s: p.dauer_s > 0 ? p.dauer_s : zahl(zeile.dauer_s) ? halbauf(zeile.dauer_s) : 0,
    rate_hz: p.rate_hz, bits: p.bits, bitrate_kbps: p.bitrate_kbps, groesse: info.groesse, dateityp: urteil.dateityp,
    quelle_pfad: pfad, stick_pfad: stick, anlz_ordner: ordner,
    raster, zeitbasis_geprueft: zeitbasis(0, p, versatz).geprueft && raster !== null, cues: cue.cues, welle, cover: bild, hinweise,
  };
}
