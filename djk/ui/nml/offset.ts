// The time shift between the positions in a collection.nml file and our audio.
//
// Our time axis is the one of ffmpeg (the workshop decodes with it). An MP3 carries silence in front that the encoder and the decoder
// add; when the file has an Info/Xing header with the encoder delay, ffmpeg cuts it: (delay + 528 + 1) samples, the "start time".
// The other program counts that silence twice, measured over 361 files: its positions sit 2 x start_time later than ours.
// For the usual 576 samples of delay at 44.1 kHz: start_time = 1105 / 44100 = 25.057 ms, shift 50.114 ms (measured median 50.9 ms,
// spread 11 ms per track, 108 files). MP3 without such a header: start_time 0, shift 0 (measured 0.6 ms, 10 files).
// WAV, AIFF, FLAC, M4A: no shift. So: our_time = their_time - shift.
import fs from 'node:fs';
import { traktorVersatz } from '../../cues/library.ts';

const RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };   // by MPEG version bits

/** The samples ffmpeg cuts at the front of an MP3, as seconds. 0 when the file has no header that names the delay; null when unreadable. */
export function mp3StartTime(head: Buffer): number | null {
  for (let i = 0; i + 200 <= head.length; i++) {
    if (head[i] !== 0xff || (head[i + 1] & 0xe0) !== 0xe0) continue;
    const version = (head[i + 1] >> 3) & 3, layer = (head[i + 1] >> 1) & 3, bitrate = head[i + 2] >> 4, rateIdx = (head[i + 2] >> 2) & 3;
    if (version === 1 || layer !== 1 || bitrate === 0 || bitrate === 15 || rateIdx === 3) continue;   // layer III only
    const rate = RATES[version][rateIdx], mono = head[i + 3] >> 6 === 3;
    let p = i + 4 + (version === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17));
    const id = head.toString('latin1', p, p + 4);
    if (id !== 'Xing' && id !== 'Info') return 0;
    const flags = head.readUInt32BE(p + 4);
    p += 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
    if (p + 24 > head.length) return 0;
    if (!/^(LAME|Lavf|Lavc)/.test(head.toString('latin1', p, p + 4))) return 0;
    const delay = (head[p + 21] << 4) | (head[p + 22] >> 4);
    return (delay + 529) / rate;
  }
  return null;
}

/** The start of the audio data: behind the ID3v2 tags, if there are any (cover pictures make them large, some files carry two). */
function readHead(file: string): Buffer {
  const fd = fs.openSync(file, 'r');
  try {
    const id3 = Buffer.alloc(10);
    let at = 0;
    while (fs.readSync(fd, id3, 0, 10, at) === 10 && id3.toString('latin1', 0, 3) === 'ID3') {
      at += 10 + ((id3[6] & 127) << 21 | (id3[7] & 127) << 14 | (id3[8] & 127) << 7 | (id3[9] & 127)) + (id3[5] & 16 ? 10 : 0);
    }
    const buf = Buffer.alloc(8192);
    const n = fs.readSync(fd, buf, 0, buf.length, at);
    return buf.subarray(0, n);
  } finally { fs.closeSync(fd); }
}

/** Seconds to take off a position of the collection.nml file to reach ours, for this local file; null when the file cannot be read. */
export function shiftSeconds(file: string): number | null {
  if (!/\.mp3$/i.test(file)) return 0;
  try {
    const start = mp3StartTime(readHead(file));
    return start === null ? 0 : traktorVersatz(start, file);
  } catch { return null; }
}
