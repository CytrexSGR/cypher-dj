// Audio formats (spec 4.8): what the target players read, decided from a probe of the file, never from its extension.
// The limits of every kind sit in the one table GRENZEN below; FORMATE (the table of the spec) is derived from it, so a device result
// changes one row. Container and codec come from ffprobe; the MP3 info header (constant bit rate, LAME string, encoder delay) and the
// WAV header form are read from the first bytes of the file, because ffprobe does not report them.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import type { Dateityp } from './model.ts';
import { CdjFehler } from './reasons.ts';

export interface Probe {
  dateityp: Dateityp | null;        // null: a container/codec pair the players do not read (the reason is in `codec` and `container`)
  codec: string;
  container: string;
  rate_hz: number;
  bits: number | null;              // null for lossy codecs
  bitrate_kbps: number | null;
  cbr: boolean;                     // MP3: the info tag says constant bit rate ('Info', not 'Xing')
  lame: boolean;                    // MP3: the info tag carries a LAME encoder string
  encoder_delay: number | null;     // MP3: delay in samples from the info tag extension
  wav_extensible: boolean;          // WAV: the fmt chunk has the extensible format tag
  dauer_s: number;                  // whole seconds, rounded half up
}

export type Entscheidung = { ok: true; dateityp: Dateityp } | { ok: false; grund: 'format_nicht_unterstuetzt'; text: string };

type Quelle = 'manual or notice' | 'device-tested';

interface Grenze {
  art: string;
  raten: readonly number[] | null;  // the only rates played (null: any rate up to maxRate)
  maxRate: number | null;
  bitsOk: readonly number[] | null; // the only bit depths played (null: any depth up to maxBits)
  maxBits: number | null;
  quelle: Quelle;
}

// Limits as published (spec 4.8): the MP3 rates and the AAC, WAV and AIFF limits are from a table compiled from the manuals, FLAC is from
// Pioneer's notice of 2020-03-10 (firmware 1.10). All stay "manual or notice" until a device check flips a row to "device-tested".
const GRENZEN: Readonly<Record<Dateityp, Grenze>> = {
  mp3: { art: 'MP3', raten: [32000, 44100, 48000], maxRate: null, bitsOk: null, maxBits: null, quelle: 'manual or notice' },
  m4a: { art: 'AAC in M4A or MP4', raten: null, maxRate: 48000, bitsOk: null, maxBits: 16, quelle: 'manual or notice' },
  wav: { art: 'WAV (PCM)', raten: null, maxRate: 48000, bitsOk: null, maxBits: 24, quelle: 'manual or notice' },
  aiff: { art: 'AIFF', raten: null, maxRate: 48000, bitsOk: null, maxBits: 24, quelle: 'manual or notice' },
  flac: { art: 'FLAC', raten: [44100, 48000], maxRate: null, bitsOk: [16, 24], maxBits: null, quelle: 'manual or notice' },
};

const liste = (z: readonly number[]): string => (z.length < 2 ? String(z[0]) : `${z.slice(0, -1).join(', ')} and ${z[z.length - 1]}`);
const rateText = (g: Grenze): string => (g.raten ? `${liste(g.raten)} Hz` : `up to ${g.maxRate} Hz`);
const bitsText = (g: Grenze): string => (g.bitsOk ? `${liste(g.bitsOk)} bit` : g.maxBits ? `up to ${g.maxBits} bit` : 'no stated depth');

export const FORMATE: readonly { art: string; grenze: string; quelle: Quelle; aktion: 'kopieren' | 'ablehnen' }[] = [
  ...(Object.keys(GRENZEN) as Dateityp[]).map((k) => {
    const g = GRENZEN[k];
    const grenze = k === 'mp3' ? `${rateText(g)}, constant and variable bit rate`
      : k === 'wav' ? `${rateText(g)}, ${bitsText(g)}, plain PCM header only (an extensible header is skipped)` : `${rateText(g)}, ${bitsText(g)}`;
    return { art: g.art, grenze, quelle: g.quelle, aktion: 'kopieren' as const };
  }),
  { art: 'FLAC, WAV, AIFF above the limits', grenze: 'not played: 88200, 96000, 192000 Hz or 32 bit; the text names the limit',
    quelle: 'manual or notice', aktion: 'ablehnen' },
  { art: 'ALAC, OGG, WMA, DSD, others', grenze: 'not played; the text names codec and container', quelle: 'manual or notice', aktion: 'ablehnen' },
];

const nein = (text: string): Entscheidung => ({ ok: false, grund: 'format_nicht_unterstuetzt', text });

/** Whether the players read this file: the table above applied to a probe result. */
export function entscheide(p: Probe): Entscheidung {
  if (p.dateityp === null) {
    return nein(`${p.codec || 'unknown codec'} in a ${p.container || 'unknown'} container is not read by the target players ` +
      '(read: MP3, AAC in M4A, WAV, AIFF, FLAC)');
  }
  const g = GRENZEN[p.dateityp];
  const bitsText0 = p.bits === null ? '' : ` ${p.bits} bit`;
  if (p.dateityp === 'wav') {
    if (p.wav_extensible) {
      return nein('WAV with a WAVE_FORMAT_EXTENSIBLE header is skipped: some players fail to play that header form; a plain PCM header is copied');
    }
    if (/^pcm_f/.test(p.codec)) return nein(`WAV with floating-point samples (${p.codec}, ${p.bits ?? 32} bit) is not read; limit: PCM ${bitsText(g)}`);
  }
  const rateOk = g.raten ? g.raten.includes(p.rate_hz) : p.rate_hz <= (g.maxRate as number);
  if (!rateOk) return nein(`${g.art} at ${p.rate_hz} Hz${bitsText0} is not read by the target players (limit: ${rateText(g)})`);
  if (p.bits !== null) {
    const bitsOk = g.bitsOk ? g.bitsOk.includes(p.bits) : g.maxBits === null || p.bits <= g.maxBits;
    if (!bitsOk) return nein(`${g.art} with ${p.bits} bit at ${p.rate_hz} Hz is not read by the target players (limit: ${bitsText(g)})`);
  }
  return { ok: true, dateityp: p.dateityp };
}

// ---- headers read from the first bytes -----------------------------------------------------------------------------------------

const LEER_MP3 = { cbr: false, lame: false, encoder_delay: null as number | null };

/**
 * The info tag of the first MP3 frame: 'Info' means constant bit rate, 'Xing' variable. The LAME extension that follows the tag fields
 * holds the encoder string (9 bytes) and, 21 bytes into it, delay and padding as two 12-bit numbers. Never throws.
 */
export function mp3Kopf(b: Buffer): { cbr: boolean; lame: boolean; encoder_delay: number | null } {
  try {
    let pos = 0;
    if (b.length >= 10 && b.toString('latin1', 0, 3) === 'ID3') {
      if ((b[6] | b[7] | b[8] | b[9]) & 0x80) return { ...LEER_MP3 };
      pos = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]) + ((b[5] & 0x10) ? 10 : 0);
    }
    const ende = Math.min(b.length - 4, pos + 8192);
    for (let i = pos; i < ende; i++) {
      if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue;
      const version = (b[i + 1] >> 3) & 3;
      if (version === 1 || ((b[i + 1] >> 1) & 3) !== 1 || (b[i + 2] >> 4) === 15 || ((b[i + 2] >> 2) & 3) === 3) continue;
      const mono = ((b[i + 3] >> 6) & 3) === 3;
      const seite = version === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17);
      const tag = i + 4 + ((b[i + 1] & 1) === 0 ? 2 : 0) + seite;
      if (tag + 8 > b.length) return { ...LEER_MP3 };
      const name = b.toString('latin1', tag, tag + 4);
      if (name !== 'Info' && name !== 'Xing') return { ...LEER_MP3 };
      const flags = b.readUInt32BE(tag + 4);
      const q = tag + 8 + ((flags & 1) ? 4 : 0) + ((flags & 2) ? 4 : 0) + ((flags & 4) ? 100 : 0) + ((flags & 8) ? 4 : 0);
      const aus = { cbr: name === 'Info', lame: false, encoder_delay: null as number | null };
      if (q + 24 > b.length) return aus;
      const kennung = b.toString('latin1', q, q + 9);
      if (!/^[\x20-\x7e]{9}$/.test(kennung)) return aus;
      aus.lame = kennung.startsWith('LAME');
      aus.encoder_delay = (b[q + 21] << 4) | (b[q + 22] >> 4);
      return aus;
    }
  } catch { /* fall through to the empty answer */ }
  return { ...LEER_MP3 };
}

/** Whether the fmt chunk of a RIFF/WAVE header holds the extensible format tag 0xfffe. Never throws. */
export function wavKopfErweitert(b: Buffer): boolean {
  if (b.length < 12 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return false;
  let pos = 12;
  while (pos + 8 <= b.length) {
    const id = b.toString('latin1', pos, pos + 4);
    const groesse = b.readUInt32LE(pos + 4);
    if (id === 'fmt ') return pos + 10 <= b.length && b.readUInt16LE(pos + 8) === 0xfffe;
    pos += 8 + groesse + (groesse & 1);
  }
  return false;
}

// ---- the probe ---------------------------------------------------------------------------------------------------------------------

function ffprobe(datei: string): Promise<any> {
  return new Promise((resolve, reject) => {
    execFile('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-select_streams', 'a:0', datei],
      { maxBuffer: 8 << 20, timeout: 60000 }, (err, stdout, stderr) => {
        if (err) { reject(new CdjFehler('format_nicht_unterstuetzt', String(stderr || err.message).trim().slice(0, 200))); return; }
        try { resolve(JSON.parse(stdout)); } catch { reject(new CdjFehler('format_nicht_unterstuetzt', 'ffprobe output unreadable')); }
      });
  });
}

function kopfBytes(datei: string, n: number): Buffer {
  const fd = fs.openSync(datei, 'r');
  try {
    const b = Buffer.alloc(n);
    return b.subarray(0, fs.readSync(fd, b, 0, n, 0));
  } finally { fs.closeSync(fd); }
}

const halbauf = (x: number): number => Math.floor(x + 0.5);

function dateitypVon(codec: string, container: string): Dateityp | null {
  const c = container.split(',');
  if (codec === 'mp3' && c.includes('mp3')) return 'mp3';
  if (codec === 'aac' && (c.includes('mp4') || c.includes('m4a'))) return 'm4a';
  if (codec === 'flac' && c.includes('flac')) return 'flac';
  if (codec.startsWith('pcm_') && c.includes('wav')) return 'wav';
  if (codec.startsWith('pcm_') && c.includes('aiff')) return 'aiff';
  return null;
}

/** ffprobe plus the header reads. Rejects with `track_ohne_datei` when the file cannot be read, `format_nicht_unterstuetzt` when it has no audio. */
export async function probe(datei: string): Promise<Probe> {
  let kopf: Buffer;
  try { kopf = kopfBytes(datei, 65536); } catch (e) { throw new CdjFehler('track_ohne_datei', (e as Error).message); }
  const j = await ffprobe(datei);
  const s = (j.streams ?? [])[0];
  if (!s) throw new CdjFehler('format_nicht_unterstuetzt', 'no audio stream');
  const codec = String(s.codec_name ?? '');
  const container = String(j.format?.format_name ?? '');
  const dateityp = dateitypVon(codec, container);
  const lossy = codec === 'mp3' || codec === 'aac';
  const bits = lossy ? null : (parseInt(s.bits_per_raw_sample, 10) || parseInt(s.bits_per_sample, 10) || null);
  const kbps = Number(j.format?.bit_rate ?? s.bit_rate);
  const dauer = Number(j.format?.duration ?? s.duration);
  const mp3 = dateityp === 'mp3' ? mp3Kopf(kopf) : { ...LEER_MP3 };
  return {
    dateityp, codec, container,
    rate_hz: parseInt(s.sample_rate, 10) || 0,
    bits,
    bitrate_kbps: Number.isFinite(kbps) && kbps > 0 ? halbauf(kbps / 1000) : null,
    cbr: mp3.cbr, lame: mp3.lame, encoder_delay: mp3.encoder_delay,
    wav_extensible: dateityp === 'wav' && wavKopfErweitert(kopf),
    dauer_s: Number.isFinite(dauer) && dauer > 0 ? halbauf(dauer) : 0,
  };
}
