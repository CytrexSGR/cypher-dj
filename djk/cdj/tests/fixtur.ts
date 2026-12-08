// Synthetic library for the CDJ export tests (plan task 10): six generated audio files, one per exported kind, in a temp folder, behind the
// QuellenZugang seam with in-memory catalog rows, one playlist, content-model beats and a waveform per track. Nothing here reads a real library,
// a live data folder or a studio path. The signal is a 220 Hz tone plus a 10 ms click every 0.5 s (120 BPM), made with ffmpeg.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { rechneUndCache } from '../../cues/wave.ts';
import type { Zeile } from '../../ui/catalog.ts';
import type { Dateityp } from '../model.ts';
import type { QuellenZugang } from '../source.ts';

const ausfuehren = promisify(execFile);

export const DAUER_S = 8;
export const BPM = 120;
export const LISTE = 'warmup';
const SIGNAL = "0.3*sin(2*PI*220*t)+if(lt(mod(t,0.5),0.01),0.6*sin(2*PI*1500*t),0)";

export type FixturArt = 'mp3_cbr' | 'mp3_vbr' | 'm4a' | 'wav' | 'aiff' | 'flac';
export interface FixturTrack {
  art: FixturArt;
  sha: string;
  titel: string;
  kuenstler: string;
  dateityp: Dateityp;
  rate_hz: number;
  pfad: string;
  beats: { s: number; eins: boolean }[];
}
export interface Fixtur extends QuellenZugang {
  tracks: FixturTrack[];
  liste: string;
  ordner: string;
}

const LANG = `${'A very long title that goes on and on '.repeat(8)}`.slice(0, 296) + ' \u{1F3B5}x';   // 300 UTF-16 units, an emoji near the end

interface Plan {
  art: FixturArt; datei: string; titel: string; kuenstler: string; album: string; camelot: string; args: string[]; rate: number; dateityp: Dateityp;
}
const PLAN: Plan[] = [
  { art: 'mp3_cbr', datei: 'cbr.mp3', titel: 'Müller Übergröße – Straße', kuenstler: 'Künstler Ä', album: 'Äußere Werte', camelot: '8A', rate: 44100,
    dateityp: 'mp3', args: ['-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3'] },
  { art: 'mp3_vbr', datei: 'vbr.mp3', titel: 'Emoji \u{1F3B5} Vibes', kuenstler: 'Zoë', album: 'Singles Club', camelot: '8A', rate: 44100,
    dateityp: 'mp3', args: ['-c:a', 'libmp3lame', '-q:a', '4', '-f', 'mp3'] },
  { art: 'm4a', datei: 'aac.m4a', titel: LANG, kuenstler: 'Long Name Artist', album: 'Long Names', camelot: '8A', rate: 44100,
    dateityp: 'm4a', args: ['-c:a', 'aac', '-b:a', '128k', '-f', 'ipod'] },
  { art: 'wav', datei: 'pcm.wav', titel: 'Waltz in Blue', kuenstler: 'Ada', album: 'Singles Club', camelot: '8A', rate: 44100,
    dateityp: 'wav', args: ['-c:a', 'pcm_s16le', '-f', 'wav'] },
  { art: 'aiff', datei: 'pcm.aif', titel: 'Third Floor', kuenstler: 'Ada', album: 'Floors', camelot: '8A', rate: 44100,
    dateityp: 'aiff', args: ['-c:a', 'pcm_s16be', '-f', 'aiff'] },
  { art: 'flac', datei: 'lossless.flac', titel: 'Forty Eight', kuenstler: 'Bruno', album: 'Floors', camelot: '8A', rate: 48000,
    dateityp: 'flac', args: ['-c:a', 'flac', '-f', 'flac'] },
];
/** The playlist posts the tracks in this order (1-based positions in PLAN): not the order of the table, so the order of the playlist is tested. */
const REIHENFOLGE = [3, 1, 2, 6, 5, 4];

/** ffmpeg writes the encoder string `Lavc..` into the info tag; the measured kind carries `LAME..`, so the fixture says so. */
function alsLame(b: Buffer): Buffer {
  // an ID3v2 tag in front (a cover) is skipped: the info tag sits in the first frame behind it
  const id3 = b.toString('latin1', 0, 3) === 'ID3' ? 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]) : 0;
  const info = b.indexOf('Info', id3, 'latin1');
  if (info < 0) throw new Error('no info tag in the generated MP3');
  const kennung = info + 8 + 4 + 4 + 100 + 4;                // flags 0x0f: frames, bytes, table of contents, quality
  if (b.toString('latin1', kennung, kennung + 4) !== 'Lavc') throw new Error('unexpected encoder string in the generated MP3');
  b.write('LAME', kennung, 'latin1');
  return b;
}

export const beatsVon = (anzahl: number, bpm = BPM): { s: number; eins: boolean }[] =>
  Array.from({ length: anzahl }, (_, i) => ({ s: i * 60 / bpm, eins: i % 4 === 0 }));

/**
 * Builds the six files under `<ordner>/lib`, the waveform of each (computed by the real code into `<ordner>/welle-fix`) and the seam.
 * Calls ffmpeg six times; needs nothing else. `o.cover` names the kinds that get an embedded 500x500 PNG (default none, so the stage-1 and cue
 * tests keep their files); the kinds are MP3, M4A and FLAC, the only ones of the six that carry a picture.
 */
export async function baueFixtur(ordner: string, o: { cover?: FixturArt[] } = {}): Promise<Fixtur> {
  const lib = path.join(ordner, 'lib');
  const welleOrdner = path.join(ordner, 'welle-fix');
  fs.mkdirSync(lib, { recursive: true });
  fs.mkdirSync(welleOrdner, { recursive: true });
  const tracks: FixturTrack[] = [];
  const zeilen: Zeile[] = [];
  const wellen = new Map<string, Buffer>();
  const bild = path.join(ordner, 'cover.png');
  const mitBild = o.cover ?? [];
  if (mitBild.length > 0) {
    await ausfuehren('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=500x500', '-frames:v', '1', bild], { timeout: 60000 });
  }
  for (const [i, p] of PLAN.entries()) {
    const pfad = path.join(lib, p.datei);
    const mit = mitBild.includes(p.art);
    if (mit && p.art !== 'mp3_cbr' && p.art !== 'mp3_vbr' && p.art !== 'm4a' && p.art !== 'flac') throw new Error(`${p.art} cannot carry a cover`);
    // the picture as a second input, then its mapping as an attached picture
    const bildArgs = mit ? ['-i', bild, '-map', '0:a', '-map', '1:v', '-c:v', 'copy', '-disposition:v:0', 'attached_pic'] : [];
    await ausfuehren('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=exprs='${SIGNAL}|${SIGNAL}':s=${p.rate}:d=${DAUER_S}`,
      ...bildArgs, '-ar', String(p.rate), ...p.args, pfad], { timeout: 60000 });
    if (p.art === 'mp3_cbr') fs.writeFileSync(pfad, alsLame(fs.readFileSync(pfad)));
    const sha = createHash('sha256').update(fs.readFileSync(pfad)).digest('hex');
    const welle = await rechneUndCache(pfad, path.join(welleOrdner, `${sha}.welle`));
    wellen.set(sha, welle);
    tracks.push({ art: p.art, sha, titel: p.titel, kuenstler: p.kuenstler, dateityp: p.dateityp, rate_hz: p.rate, pfad, beats: beatsVon(DAUER_S * 2) });
    zeilen.push({
      id: i + 1, typ: 'track', werk_id: null, sha, shas: sha, titel: p.titel, kuenstler: p.kuenstler, mix: null, bpm: BPM, camelot: p.camelot, energie: null,
      genre: 'House', pack: null, instrument: null, kategorie: null, takte: null, schutz: null, label: null, jahr: '2020', release: p.album,
      katalognummer: null, isrc: null, remixer: null, dauer_s: DAUER_S, pfad, ordner: lib, name: null, alle: null,
    });
  }
  const nachSha = new Map(tracks.map((t) => [t.sha, t]));
  const posten = REIHENFOLGE.map((nr, n) => ({ id: `p${n + 1}`, art: 'track', material_id: tracks[nr - 1].sha.slice(0, 16) }));
  const welleNeu = path.join(ordner, 'welle-neu');
  const z: Fixtur = {
    tracks, liste: LISTE, ordner,
    katalogMid: (mid) => zeilen.filter((r) => r.sha.startsWith(mid)).slice(0, 2),
    katalogSha: (sha) => zeilen.find((r) => r.sha === sha) ?? null,
    sammlungListe: () => [{ slug: LISTE, name: 'Warm up', art: 'playlist' }],
    sammlung: (slug) => {
      if (slug !== LISTE) throw new Error('unknown collection');
      return { name: 'Warm up', posten };
    },
    inhalt: (sha, art) => {
      const t = nachSha.get(sha);
      return t && art === 'beats' ? { eintraege: t.beats.map((b) => ({ ...b, konf: 0.9 })) } : null;
    },
    datei: (pfad) => {
      try {
        const st = fs.statSync(pfad);
        return st.isFile() ? { groesse: st.size, mtimeMs: st.mtimeMs } : null;
      } catch { return null; }
    },
    welleLesen: (sha) => wellen.get(sha) ?? null,
    welleRechnen: (sha, pfad) => rechneUndCache(pfad, path.join(welleNeu, `${sha}.welle`)),
    musikWurzel: lib, cueDaten: path.join(ordner, 'cue'), hotcueOrdner: path.join(ordner, 'hot'),
  };
  return z;
}

/** The eight hot cue colors of the full cue fixture (all in the palette's reach); slot n has COLORS[n - 1]. */
export const CUE_FARBEN = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff', '#ff8000', '#8000ff'];

/**
 * The fixture seen through a source that also knows cues (Tasks 12 and 14): the first track (the measured MP3 kind) has a cue file with hot cue 1
 * at 1 s, hot cue 2 at 2 s with a loop to 4 s and a color, and a section list with a drop at 4 s. The default fixture has neither, so the stage-1
 * tests keep their empty cue lists. With `voll` the cue file carries all eight hot cues (slot n at n * 0.5 - 0.25 s, one color each, slot 2 a loop of
 * 2 s) and the sections give the memory cues a drop at 4 s, a break at 6 s and an outro at 7 s.
 */
export function mitCues(z: Fixtur, voll = false): Fixtur {
  const erste = z.tracks[0];
  const rel = path.relative(z.musikWurzel, erste.pfad);
  const cues = voll
    ? CUE_FARBEN.map((farbe, i) => ({ slot: i + 1, s: (i + 1) * 0.5 - 0.25, name: `Cue ${i + 1}`, farbe, ...(i === 1 ? { ende_s: 2.75 } : {}) }))
    : [{ slot: 1, s: 1, name: 'Start' }, { slot: 2, s: 2, ende_s: 4, name: 'Loop', farbe: '#ff0000' }];
  const abschnitte = voll
    ? [{ name: 'intro', von_s: 0, bis_s: 4 }, { name: 'drop', von_s: 4, bis_s: 6 }, { name: 'break', von_s: 6, bis_s: 7 },
      { name: 'outro', von_s: 7, bis_s: 8 }]
    : [{ name: 'intro', von_s: 0, bis_s: 4 }, { name: 'drop', von_s: 4, bis_s: 8 }];
  return {
    ...z,
    cueDatei: (pfadRel) => (pfadRel === rel ? { passt: true, cues } : null),
    inhalt: (sha, art) => (sha === erste.sha && art === 'abschnitte' ? { eintraege: abschnitte } : z.inhalt(sha, art)),
  };
}
