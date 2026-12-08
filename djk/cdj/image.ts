// Cover art (spec 4.9, Task 15): the picture attached to an audio file (ID3 APIC, MP4 covr, FLAC picture) becomes two square JPEGs, 80x80 and 240x240.
// ffprobe finds the attached picture, ffmpeg (a child process with a timeout, one at a time) decodes and scales it. A picture that is not square is cut
// to its centre square first (a stretched cover looks wrong on the player; a padded one wastes the few pixels). Source files are only read.
import { execFile } from 'node:child_process';
import { CdjFehler } from './reasons.ts';

export const KLEIN = 80;
export const GROSS = 240;
const GRENZE_MS = 60_000;
const PUFFER = 8 << 20;
/** A picture above this many pixels is refused instead of decoded: the export unit has a memory cap and a cover never needs more. */
const PIXEL_MAX = 64_000_000;

interface Ergebnis { fehler: Error | null; stdout: Buffer; stderr: string }

function lauf(programm: string, args: string[]): Promise<Ergebnis> {
  return new Promise((fertig) => {
    execFile(programm, args, { maxBuffer: PUFFER, timeout: GRENZE_MS, encoding: 'buffer' }, (fehler, stdout, stderr) => {
      fertig({ fehler, stdout, stderr: String(stderr).trim().slice(0, 200) });
    });
  });
}

interface Strom { index?: number; width?: number; height?: number; disposition?: { attached_pic?: number } }

/** The stream index of the attached picture, or null when the file has none. Throws cover_unlesbar when the file or its picture cannot be read. */
async function bildStrom(datei: string): Promise<number | null> {
  const r = await lauf('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-select_streams', 'v', datei]);
  if (r.fehler) throw new CdjFehler('cover_unlesbar', r.stderr || r.fehler.message);
  let strom: Strom | undefined;
  try { strom = (JSON.parse(r.stdout.toString('utf8')).streams as Strom[] ?? []).find((s) => s.disposition?.attached_pic === 1); }
  catch { throw new CdjFehler('cover_unlesbar', 'ffprobe output unreadable'); }
  if (!strom) return null;
  const index = strom.index ?? -1;
  const breite = strom.width ?? 0;
  const hoehe = strom.height ?? 0;
  if (!Number.isInteger(index) || index < 0 || !(breite > 0) || !(hoehe > 0)) throw new CdjFehler('cover_unlesbar', 'the picture has no size');
  if (breite * hoehe > PIXEL_MAX) throw new CdjFehler('cover_unlesbar', 'the picture is too large');
  return index;
}

/** One JPEG of `seite` x `seite` from stream `index`: centre square, Lanczos, full-range 4:2:0 as the players read it. */
async function skaliere(datei: string, index: number, seite: number): Promise<Buffer> {
  const r = await lauf('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '1', '-i', datei, '-map', `0:${index}`, '-an', '-sn', '-dn', '-map_metadata', '-1',
    '-frames:v', '1', '-vf', `crop=min(iw\\,ih):min(iw\\,ih),scale=${seite}:${seite}:flags=lanczos,setsar=1,format=yuvj420p`,
    '-q:v', '3', '-f', 'mjpeg', 'pipe:1']);
  const b = r.stdout;
  const ganz = b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9;
  if (r.fehler || !ganz) throw new CdjFehler('cover_unlesbar', r.stderr || 'no picture came out of the decoder');
  return b;
}

/**
 * The cover of an audio file as the two stick pictures, or null when the file has no attached picture. Throws `CdjFehler('cover_unlesbar')` when
 * the file cannot be read or the picture cannot be decoded (the caller exports the track without art and adds the hint).
 */
export async function cover(datei: string): Promise<{ klein: Buffer; gross: Buffer } | null> {
  const index = await bildStrom(datei);
  if (index === null) return null;
  const klein = await skaliere(datei, index, KLEIN);
  const gross = await skaliere(datei, index, GROSS);
  return { klein, gross };
}
