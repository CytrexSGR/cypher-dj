// Export delivery engine: derives WAV / FLAC / MP3 / AAC (m4a) / OGG Vorbis / Opus files with a chosen bit depth, sample rate and dither from the float master
// (WAV, 48 kHz, 32 bit float) with ffmpeg. The caller is schreibeAbgaben in areas/proj/output_export.ts (POST /proj/export with `abgabe`);
// the release tags of a delivery file come from abgabeTags (project field `abgabe_meta`). ffmpeg runs as an argument vector
// (no shell) under `nice -n 19`, like messeLautheit in loudness.ts. A target file is never replaced: write `<ziel>.<pid>.teil`,
// hard-link it to the target, remove the `.teil`.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { AbgabeMeta, Projekt } from './model.ts';

export type AbgabeFormat = 'wav' | 'flac' | 'mp3' | 'aac' | 'ogg' | 'opus';
export interface Abgabe { format: AbgabeFormat; rate_hz: 44100 | 48000 | 88200 | 96000; bits?: 16 | 24 | 32; dither?: 'tpdf' | 'aus'; kbps?: number }
export const FORMATE: readonly AbgabeFormat[] = ['wav', 'flac', 'mp3', 'aac', 'ogg', 'opus'];
/** The lossy formats: a bit rate (kbps), no bit depth and no dither. Per format: the allowed rates, bit rates and the default bit rate. */
export const LOSSY: Readonly<Record<string, { kbps: readonly number[]; standard: number; raten: readonly number[]; ext: string }>> = {
  mp3: { kbps: [192, 256, 320], standard: 320, raten: [44100, 48000], ext: 'mp3' },
  aac: { kbps: [128, 192, 256, 320], standard: 256, raten: [44100, 48000], ext: 'm4a' },
  ogg: { kbps: [128, 192, 256, 320], standard: 192, raten: [44100, 48000], ext: 'ogg' },
  opus: { kbps: [96, 128, 160, 192, 256], standard: 160, raten: [48000], ext: 'opus' },   // Opus codes at 48 kHz only
};
export const ABGABE_MAX = 4;
export class AbgabeFehler extends Error {}   // message = English text for the user

const FELDER = new Set(['format', 'rate_hz', 'bits', 'dither', 'kbps']);
const RATEN = [44100, 48000, 88200, 96000];
const BITS: Record<string, number[]> = { wav: [16, 24, 32], flac: [16, 24] };

function eine(v: unknown, i: number, nur?: readonly AbgabeFormat[]): Abgabe {
  const n = `abgabe[${i}]`;
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new AbgabeFehler(`${n} must be an object`);
  const e = v as Record<string, unknown>;
  for (const k of Object.keys(e)) if (!FELDER.has(k)) throw new AbgabeFehler(`${n}.${k} is not a known field`);
  const format = e.format;
  if (!FORMATE.includes(format as AbgabeFormat)) throw new AbgabeFehler(`${n}.format must be ${FORMATE.slice(0, -1).join(', ')} or ${FORMATE.at(-1)}`);
  if (nur && !nur.includes(format)) throw new AbgabeFehler(`${n}.format ${format} is not allowed here (allowed: ${nur.join(', ')})`);
  const rate = e.rate_hz === undefined ? 44100 : e.rate_hz;
  const lossy = LOSSY[format as string];
  const raten = lossy ? lossy.raten : RATEN;
  if (typeof rate !== 'number' || !raten.includes(rate)) throw new AbgabeFehler(`${n}.rate_hz must be one of ${raten.join(', ')} for ${format}`);
  const a = { format, rate_hz: rate } as Abgabe;
  if (lossy) {
    if (e.bits !== undefined) throw new AbgabeFehler(`${n}.bits does not apply to ${format}`);
    if (e.dither !== undefined) throw new AbgabeFehler(`${n}.dither does not apply to ${format}`);
    const k = e.kbps === undefined ? lossy.standard : e.kbps;
    if (typeof k !== 'number' || !lossy.kbps.includes(k)) throw new AbgabeFehler(`${n}.kbps must be one of ${lossy.kbps.join(', ')} for ${format}`);
    a.kbps = k;
    return a;
  }
  if (e.kbps !== undefined) throw new AbgabeFehler(`${n}.kbps applies to mp3, aac, ogg and opus only`);
  const bits = e.bits === undefined ? 24 : e.bits;
  if (typeof bits !== 'number' || !BITS[format].includes(bits)) throw new AbgabeFehler(`${n}.bits must be one of ${BITS[format].join(', ')} for ${format}`);
  a.bits = bits as Abgabe['bits'];
  if (bits === 16) {
    const d = e.dither === undefined ? 'tpdf' : e.dither;
    if (d !== 'tpdf' && d !== 'aus') throw new AbgabeFehler(`${n}.dither must be tpdf or aus`);
    a.dither = d;
  } else if (e.dither !== undefined) throw new AbgabeFehler(`${n}.dither exists at 16 bit only`);
  return a;
}

/** Validates and fills defaults; throws AbgabeFehler naming the field. `nur` limits the formats. */
export function leseAbgaben(v: unknown, nur?: readonly AbgabeFormat[]): Abgabe[] {
  if (!Array.isArray(v)) throw new AbgabeFehler('abgabe must be an array');
  if (v.length < 1 || v.length > ABGABE_MAX) throw new AbgabeFehler(`abgabe must have 1 to ${ABGABE_MAX} entries`);
  const r = v.map((x, i) => eine(x, i, nur));
  const namen = new Set<string>();
  r.forEach((a, i) => {
    const n = abgabeName('x.wav', a);
    if (namen.has(n)) throw new AbgabeFehler(`abgabe[${i}] yields the same file name as an earlier entry`);
    namen.add(n);
  });
  return r;
}

const NOTEN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Tags of one delivery file: title (meta or project name), release fields, ISRC, tempo and key where the format has a place for them. */
export function abgabeTags(p: Projekt, format: AbgabeFormat): Record<string, string> {
  const m: AbgabeMeta = p.abgabe_meta ?? {};
  const t: Record<string, string> = { title: m.titel ?? p.name };
  if (m.kuenstler !== undefined) t.artist = m.kuenstler;
  if (m.album !== undefined) t.album = m.album;
  if (m.genre !== undefined) t.genre = m.genre;
  if (m.jahr !== undefined) t.date = String(m.jahr);
  // m4a: only the standard atoms (title, artist, album, genre, date); free-form tags would cost the cover (mdta keys write no covr atom)
  if (format === 'aac') return t;
  if (m.isrc !== undefined) {
    t[format === 'mp3' ? 'TSRC' : 'ISRC'] = m.isrc;
    if (format === 'wav') { t.originator = 'cypher-dj'; t.originator_reference = m.isrc; }
  }
  if (format !== 'wav' && format !== 'mp3') t.BPM = String(Math.round(p.tempo_bpm * 100) / 100);
  if (format === 'mp3') t.TBPM = String(Math.round(p.tempo_bpm));
  const k = p.tonart;
  if (format !== 'wav' && k && (k.skala === 'major' || k.skala === 'minor')) {
    t[format === 'mp3' ? 'TKEY' : 'INITIALKEY'] = `${NOTEN[k.grundton]}${k.skala === 'minor' ? 'm' : ''}`;
  }
  return t;
}

/** Full path next to the master: <master without .wav>.<tag>.<ext>. */
export function abgabeName(masterDatei: string, a: Abgabe): string {
  const k = `${Math.floor(a.rate_hz / 1000)}k`;
  const lossy = LOSSY[a.format];
  const tag = lossy ? `${a.kbps}kbps-${k}` : `${a.bits === 32 ? '32float' : `${a.bits}bit`}-${k}`;
  return `${masterDatei.replace(/\.wav$/i, '')}.${tag}.${lossy ? lossy.ext : a.format}`;
}


export interface Cover { datei: string; mime: 'image/png' | 'image/jpeg'; ext: 'png' | 'jpg'; breite: number; hoehe: number }
export const COVER_MAX_BYTES = 10 * 1024 * 1024;

/** Pixel size of a JPEG (first SOF marker) or 0x0 when the markers cannot be followed; the picture is still embedded. */
function jpegMasse(b: Buffer): [number, number] {
  let o = 2;
  while (o + 9 < b.length) {
    if (b[o] !== 0xff) { o++; continue; }
    const m = b[o + 1];
    if (m === 0xff) { o++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(o + 7), b.readUInt16BE(o + 5)];
    o += 2 + b.readUInt16BE(o + 2);
  }
  return [0, 0];
}

/** Checks a cover image file (absolute path, PNG or JPEG by content, 1 byte to 10 MB); throws AbgabeFehler with the English text for the user. */
export function leseCover(datei: unknown, wo = 'cover'): Cover {
  if (typeof datei !== 'string' || datei === '' || !path.isAbsolute(datei)) {
    throw new AbgabeFehler(`${wo}: the absolute path of a PNG or JPEG file is required`);
  }
  let st: fs.Stats;
  try { st = fs.statSync(datei); } catch { throw new AbgabeFehler(`${wo}: there is no such file`); }
  if (!st.isFile()) throw new AbgabeFehler(`${wo}: the path is not a file`);
  if (st.size < 1 || st.size > COVER_MAX_BYTES) throw new AbgabeFehler(`${wo}: the image must be 1 byte to ${COVER_MAX_BYTES / 1024 / 1024} MB`);
  let b: Buffer;
  try { b = fs.readFileSync(datei); } catch { throw new AbgabeFehler(`${wo}: the file cannot be read`); }
  if (b.length >= 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { datei, mime: 'image/png', ext: 'png', breite: b.readUInt32BE(16), hoehe: b.readUInt32BE(20) };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    const [breite, hoehe] = jpegMasse(b);
    return { datei, mime: 'image/jpeg', ext: 'jpg', breite, hoehe };
  }
  throw new AbgabeFehler(`${wo}: the file is neither a PNG nor a JPEG image`);
}

/** The Vorbis comment METADATA_BLOCK_PICTURE (FLAC picture block, type 3 front cover) as an ffmetadata file: Ogg carries no attached picture stream. */
export function coverMetaText(c: Cover): string {
  const d = fs.readFileSync(c.datei), mime = Buffer.from(c.mime, 'ascii');
  const kopf = Buffer.alloc(8 + mime.length + 4 + 20);
  let o = 0;
  for (const v of [3, mime.length]) { kopf.writeUInt32BE(v, o); o += 4; }
  mime.copy(kopf, o); o += mime.length;
  for (const v of [0, c.breite, c.hoehe, 24, 0, d.length]) { kopf.writeUInt32BE(v, o); o += 4; }
  return `;FFMETADATA1\nMETADATA_BLOCK_PICTURE=${Buffer.concat([kopf, d]).toString('base64')}\n`;
}

const BEXT_TAGS = new Set(['description', 'originator', 'originator_reference', 'origination_date', 'origination_time', 'time_reference', 'umid']);

/**
 * ffmpeg arguments after the program name. `cover` embeds the picture: flac, aac (m4a) and mp3 as a second input copied as attached picture, ogg and
 * opus through `coverMeta` (the path of the file coverMetaText wrote); a wav takes none (its cover is copied next to it).
 */
export function abgabeArgumente(a: Abgabe, quelle: string, ziel: string, tags?: Readonly<Record<string, string>>, cover?: Cover, coverMeta?: string): string[] {
  const lossy = LOSSY[a.format] !== undefined;
  const dither = !lossy && a.bits === 16 && a.dither === 'tpdf' ? ':dither_method=triangular' : '';
  const bild = cover !== undefined && (a.format === 'flac' || a.format === 'aac' || a.format === 'mp3');
  const vorbis = cover !== undefined && coverMeta !== undefined && (a.format === 'ogg' || a.format === 'opus');
  const r = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', quelle];
  if (bild) r.push('-i', cover.datei);
  if (vorbis) r.push('-f', 'ffmetadata', '-i', coverMeta);
  r.push('-map', '0:a');
  if (bild) r.push('-map', '1:v', '-c:v', 'copy', '-disposition:v', 'attached_pic');
  r.push('-map_metadata', '-1');
  if (vorbis) r.push('-map_metadata:g', '1');
  r.push('-af', `aresample=${a.rate_hz}:resampler=soxr:precision=28${dither}`);
  if (a.format === 'wav') r.push('-c:a', a.bits === 16 ? 'pcm_s16le' : a.bits === 24 ? 'pcm_s24le' : 'pcm_f32le', '-f', 'wav');
  else if (a.format === 'flac') {
    const tiefe = a.bits === 16 ? ['-sample_fmt', 's16'] : ['-sample_fmt', 's32', '-bits_per_raw_sample', '24'];
    r.push('-c:a', 'flac', '-compression_level', '8', ...tiefe, '-f', 'flac');
  }
  else if (a.format === 'mp3') {
    r.push('-c:a', 'libmp3lame', '-b:a', `${a.kbps}k`, '-id3v2_version', '3');
    if (bild) r.push('-metadata:s:v', 'title=Cover', '-metadata:s:v', 'comment=Cover (front)');
    r.push('-f', 'mp3');
  }
  else if (a.format === 'aac') r.push('-c:a', 'aac', '-b:a', `${a.kbps}k`, '-f', 'ipod');
  else if (a.format === 'ogg') r.push('-c:a', 'libvorbis', '-b:a', `${a.kbps}k`, '-f', 'ogg');
  else r.push('-c:a', 'libopus', '-b:a', `${a.kbps}k`, '-vbr', 'on', '-f', 'opus');
  const t = Object.entries(tags ?? {});
  for (const [k, v] of t) r.push('-metadata', `${k}=${v}`);
  // the bext chunk only when a tag has its place there (broadcast fields); a title alone is an INFO tag and needs no bext
  if (a.format === 'wav' && t.some(([k]) => BEXT_TAGS.has(k))) r.push('-write_bext', '1');
  r.push(ziel);
  return r;
}

/** The cover of a WAV file or master: a copy `<wav without .wav>.cover.<png|jpg>` next to it; never replaces a file (an existing copy is kept).
 *  Returns the path. */
export async function kopiereCover(c: Cover, wav: string): Promise<string> {
  const ziel = `${wav.replace(/\.wav$/i, '')}.cover.${c.ext}`;
  if (fs.existsSync(ziel)) return ziel;
  const teil = `${ziel}.${process.pid}.teil`;
  try { fs.copyFileSync(c.datei, teil); await legeAb(teil, ziel); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw new AbgabeFehler(`${ziel} could not be written: ${(e as Error).message}`);
  } finally { fs.rmSync(teil, { force: true }); }
  return ziel;
}

const KEIN_LINK = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV']);
/**
 * Puts the finished temporary file `teil` under its final name `ziel` without ever replacing a file: a hard link, and a copy with COPYFILE_EXCL
 * where the file system has no hard links (FAT32, exFAT) or the link crosses devices. EEXIST and every other error are thrown as they are.
 * Asynchronous, so a large master on a slow drive does not block the server. A half copy that this call made is removed, a file that was
 * there before never. The caller removes `teil`. `link` and `kopie` are injectable for tests.
 */
export async function legeAb(teil: string, ziel: string, link: (a: string, b: string) => Promise<void> = fs.promises.link,
  kopie: (a: string, b: string, m: number) => Promise<void> = fs.promises.copyFile): Promise<void> {
  try { await link(teil, ziel); } catch (e) {
    if (!KEIN_LINK.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
    const davor = fs.existsSync(ziel);
    try { await kopie(teil, ziel, fs.constants.COPYFILE_EXCL); } catch (c) {
      if (!davor && (c as NodeJS.ErrnoException).code !== 'EEXIST') fs.rmSync(ziel, { force: true });
      throw c;
    }
  }
}

/** Converts quelle (WAV 48 kHz float32) into ziel; never replaces ziel; throws AbgabeFehler. */
export async function wandle(o: { quelle: string; ziel: string; abgabe: Abgabe; tags?: Readonly<Record<string, string>>; cover?: Cover;
  ffmpeg?: string[]; zeitlimitMs?: number; abbruch?: AbortSignal }): Promise<void> {
  const ffmpeg = o.ffmpeg ?? ['ffmpeg'], zeitlimitMs = o.zeitlimitMs ?? 300_000;
  if (fs.existsSync(o.ziel)) throw new AbgabeFehler(`${o.ziel} already exists`);
  if (o.abbruch?.aborted) throw new AbgabeFehler('conversion aborted');
  const teil = `${o.ziel}.${process.pid}.teil`, meta = `${o.ziel}.${process.pid}.meta`;
  try {
    fs.rmSync(teil, { force: true });
    const vorbis = o.cover !== undefined && (o.abgabe.format === 'ogg' || o.abgabe.format === 'opus');
    if (vorbis) fs.writeFileSync(meta, coverMetaText(o.cover!));
    await new Promise<void>((ok, nein) => {
      const args = abgabeArgumente(o.abgabe, o.quelle, teil, o.tags, o.cover, vorbis ? meta : undefined);
      const k = spawn('nice', ['-n', '19', ...ffmpeg, ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '', grund: string | null = null;
      k.stderr.on('data', (b: Buffer) => { err = (err + b.toString('utf8')).slice(-65536); });
      const stopp = (g: string): void => { grund ??= g; k.kill('SIGKILL'); };
      const uhr = setTimeout(() => stopp(`conversion timed out after ${zeitlimitMs} ms`), zeitlimitMs);
      const ab = (): void => stopp('conversion aborted');
      o.abbruch?.addEventListener('abort', ab, { once: true });
      const fertig = (): void => { clearTimeout(uhr); o.abbruch?.removeEventListener('abort', ab); };
      k.once('error', (e) => { fertig(); nein(new AbgabeFehler(`ffmpeg could not be started: ${e.message}`)); });
      k.once('close', (rc) => {
        fertig();
        if (grund) return nein(new AbgabeFehler(grund));
        // nice reports 127 when the program is missing (GNU coreutils), 126 when it is not executable
        if (rc === 127 || rc === 126) return nein(new AbgabeFehler('ffmpeg is not installed'));
        const letzte = (err.split('\n').map((z) => z.trim()).filter(Boolean).at(-1) ?? '').slice(0, 200);
        if (rc !== 0) return nein(new AbgabeFehler(`ffmpeg failed (exit ${rc}): ${letzte}`));
        ok();
      });
      if (o.abbruch?.aborted) ab();
    });
    try { await legeAb(teil, o.ziel); }   // never replace: link and copy fail when the target exists
    catch (e) { throw new AbgabeFehler(`${o.ziel} could not be written: ${(e as Error).message}`); }
  } finally {
    fs.rmSync(teil, { force: true });
    fs.rmSync(meta, { force: true });
  }
}
