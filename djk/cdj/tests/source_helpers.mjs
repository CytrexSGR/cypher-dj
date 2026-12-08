// Test helpers of the source adapter: an in-memory QuellenZugang (catalog rows, collections, content model, files, waveform cache, probe).
// Nothing here opens a real library, a live data folder or a studio path.
import { kodiere } from '../../cues/wave.ts';

export const MP3_CBR = { dateityp: 'mp3', codec: 'mp3', container: 'mp3', rate_hz: 44100, bits: null, bitrate_kbps: 320, cbr: true, lame: true,
  encoder_delay: 576, wav_extensible: false, dauer_s: 200 };
export const FLAC = { dateityp: 'flac', codec: 'flac', container: 'flac', rate_hz: 44100, bits: 16, bitrate_kbps: 900, cbr: false, lame: false,
  encoder_delay: null, wav_extensible: false, dauer_s: 200 };

/** A 64-hex sha built from a number; the first 16 digits are the material id. */
export const sha = (n) => (n.toString(16).padStart(2, '0') + 'ab').repeat(32).slice(0, 64);
export const mid = (n) => sha(n).slice(0, 16);

export function zeile(n, o = {}) {
  return { id: n, typ: 'track', werk_id: null, sha: sha(n), shas: sha(n), titel: `Title ${n}`, kuenstler: 'Artist', mix: null, bpm: 120, camelot: '8A',
    energie: null, genre: 'House', pack: null, instrument: null, kategorie: null, takte: null, schutz: null, label: null, jahr: '2020', release: 'Album',
    katalognummer: null, isrc: null, remixer: null, dauer_s: 200, pfad: `/lib/t${n}.mp3`, ordner: '/lib', name: null, alle: null, ...o };
}

/** Beats on a four-beat grid at `bpm`, beat 0 is a downbeat. */
export function beats(n, bpm = 120, eins = (i) => i % 4 === 0) {
  return Array.from({ length: n }, (_, i) => ({ s: i * 60 / bpm, eins: eins(i), konf: 0.9 }));
}

/**
 * o.zeilen: catalog rows; o.sammlungen: { slug: { name, art, posten: [{ id, art, material_id }] } }; o.inhalt: { [sha]: { beats, tempo, abschnitte } };
 * o.dateien: { [pfad]: { groesse, mtimeMs } } (default: every row's pfad); o.probe: Probe or function; o.welle: { [sha]: Buffer };
 * o.rechnen: function(sha, pfad) -> Promise<Buffer>. Calls are recorded in `aufrufe`.
 * Cue sources (Task 12) exist only when asked for, like a source that does not know them: o.cueDateien: { [pfadRel]: { cues, passt } } adds
 * `cueDatei`, o.deck: { [mid]: { fassung, basis_bpm, versatz_frames, hotcues } } adds `deckHotcues`.
 */
export function zugang(o = {}) {
  const zeilen = o.zeilen ?? [];
  const aufrufe = { katalogMid: [], welleRechnen: [], welleLesen: [], probe: [], cueDatei: [], deckHotcues: [] };
  const dateien = o.dateien ?? Object.fromEntries(zeilen.filter((z) => z.pfad).map((z) => [z.pfad, { groesse: 1000, mtimeMs: 1700000000000 }]));
  const z = {
    aufrufe,
    katalogMid: (m) => { aufrufe.katalogMid.push(m); return zeilen.filter((r) => r.sha.startsWith(m)).slice(0, 2); },
    katalogSha: (s) => zeilen.find((r) => r.sha === s) ?? zeilen.find((r) => r.typ === 'track' && ` ${r.shas} `.includes(` ${s} `)) ?? null,
    sammlungListe: () => Object.entries(o.sammlungen ?? {}).map(([slug, s]) => ({ slug, name: s.name, art: s.art ?? 'set' })),
    sammlung: (slug) => {
      const s = (o.sammlungen ?? {})[slug];
      if (!s) throw new Error('unbekannt');
      return { name: s.name, posten: s.posten };
    },
    inhalt: (s, art) => { const e = o.inhalt?.[s]?.[art]; return e ? { eintraege: e } : null; },
    datei: (p) => dateien[p] ?? null,
    welleLesen: (s, p, info) => { aufrufe.welleLesen.push({ sha: s, pfad: p, info }); return o.welle?.[s] ?? null; },
    welleRechnen: async (s, p) => {
      aufrufe.welleRechnen.push({ sha: s, pfad: p });
      if (!o.rechnen) throw new Error('no computation in this test');
      return o.rechnen(s, p);
    },
    musikWurzel: '/lib', cueDaten: '/cue', hotcueOrdner: '/hot',
    probe: async (p) => {
      aufrufe.probe.push(p);
      const w = typeof o.probe === 'function' ? o.probe(p) : (o.probe ?? MP3_CBR);
      if (w instanceof Error) throw w;
      return w;
    },
  };
  if (o.cueDateien) {
    z.cueDatei = (rel, pfad) => { aufrufe.cueDatei.push({ rel, pfad }); return o.cueDateien[rel] ?? null; };
  }
  if (o.deck) {
    z.deckHotcues = (m) => { aufrufe.deckHotcues.push(m); return o.deck[m] ?? null; };
  }
  return z;
}

export const kontext = (o = {}) => ({ id: 1, belegtePfade: new Set(), belegteOrdner: new Map(), rasterLos: 'auslassen', ...o });

/** A .welle file for the given frames: each frame [lowPeak, lowRms, midPeak, midRms, highPeak, highRms], linear 0..1. */
export function welleDatei(rahmen) {
  return kodiere({ rahmen: rahmen.length, dauer_s: rahmen.length / 100, werte: Float32Array.from(rahmen.flat()) });
}

/** A tempo view of two segments: 120 BPM up to beat 16 (8 s), then 150 BPM; entries are { s, viertel } with viertel = map beat. */
export const TEMPO_ZWEI = [{ s: 0, viertel: 0 }, { s: 8, viertel: 16 }, { s: 16, viertel: 36 }];
