// The ffmpeg encoder of the live-streaming feature: raw float32 stereo PCM on stdin, encoded bytes on stdout, one process per profile.
// The chain is stream gain, then alimiter at the ceiling with level=0, then the codec. level=0 is binding: alimiter defaults to level=1,
// which lifts the output back to 0 dBFS and defeats the ceiling. Nothing here takes or prints a secret.
import { spawn } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { ffmpegProgramm } from './paths_sendung.ts';
import type { Profil } from './profile.ts';

export interface EncoderProzess {
  eingang: Writable;
  ausgang: Readable;
  ende: Promise<{ code: number | null; letzteZeile: string }>;
  stopp(): void;
  /**
   * Close the input and let the process finish its tail (the codec flushes what it holds and an Ogg stream gets its last page); only after `fristMs`
   * it is killed. Resolves when the process has ended. `stopp()` is the abrupt end for a broadcast that is over.
   */
  beende(fristMs: number): Promise<void>;
}

/** The ffmpeg audio filter chain of a profile (gain, limiter, plus a resampler in front when the rate is not 48 kHz). */
export function filterKette(p: Profil): string {
  const grenze = (10 ** (p.decke_db / 20)).toFixed(4);
  const kette = `volume=${p.gain_db}dB,alimiter=limit=${grenze}:level=0`;
  // The resampler goes first: a resampler behind the limiter could overshoot the ceiling again.
  return p.rate === 48000 ? kette : `aresample=${p.rate},${kette}`;
}

const CODEC = {
  mp3: ['-c:a', 'libmp3lame'],
  aac: ['-c:a', 'aac'],
  opus: ['-c:a', 'libopus', '-application', 'audio'],
} as const;
const BEHAELTER = { mp3: 'mp3', aac: 'adts', opus: 'ogg' } as const;

/** The ffmpeg arguments of a profile. A static title is written into the Ogg Opus tags only; MP3 and AAC carry titles in-band. */
export function encoderArgumente(p: Profil, titel?: string): string[] {
  return [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', 'pipe:0',
    '-af', filterKette(p),
    ...CODEC[p.format], '-b:a', `${p.kbit}k`, '-ar', String(p.rate), '-ac', '2',
    ...(p.format === 'mp3' ? ['-write_xing', '0', '-id3v2_version', '0'] : []),
    '-flush_packets', '1',
    ...(p.format === 'opus' && titel ? ['-metadata', `title=${titel}`] : []),
    '-f', BEHAELTER[p.format], 'pipe:1',
  ];
}

/** Is the encoder program available? */
export function ffmpegDa(ffmpeg: string = ffmpegProgramm()): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn(ffmpeg, ['-version'], { stdio: 'ignore' });
    p.on('error', () => resolve(false));
    p.on('close', (code) => resolve(code === 0));
  });
}

const STOPP_FRIST_MS = 2000;

/** Start an encoder process. `ende` always resolves (a missing program gives code null and the error text), it never rejects. */
export function starteEncoder(p: Profil, opt: { ffmpeg?: string; titel?: string } = {}): EncoderProzess {
  const proz = spawn(opt.ffmpeg ?? ffmpegProgramm(), encoderArgumente(p, opt.titel), { stdio: ['pipe', 'pipe', 'pipe'] });
  let letzte = '';
  let rest = '';
  proz.stderr.on('data', (d: Buffer) => {
    rest += d.toString('utf8');
    const zeilen = rest.split('\n');
    rest = zeilen.pop() ?? '';
    for (const z of zeilen) if (z.trim() !== '') letzte = z.trim();
  });
  // A dying encoder closes stdin under the writer: that shows up in `ende`, not as an unhandled stream error.
  proz.stdin.on('error', () => {});
  proz.stdout.on('error', () => {});
  const ende = new Promise<{ code: number | null; letzteZeile: string }>((resolve) => {
    let fertig = false;
    const aus = (code: number | null): void => {
      if (fertig) return;
      fertig = true;
      if (rest.trim() !== '') letzte = rest.trim();
      resolve({ code, letzteZeile: letzte });
    };
    proz.on('error', (e) => { letzte = e.message; aus(null); });
    proz.on('close', (code) => aus(code));
  });
  let gestoppt = false;
  return {
    eingang: proz.stdin,
    ausgang: proz.stdout,
    ende,
    stopp(): void {
      if (gestoppt) return;
      gestoppt = true;
      try { proz.stdin.end(); } catch { /* already closed */ }
      proz.kill('SIGTERM');
      const t = setTimeout(() => { proz.kill('SIGKILL'); }, STOPP_FRIST_MS);
      t.unref();
      void ende.then(() => clearTimeout(t));
    },
    beende(fristMs: number): Promise<void> {
      if (gestoppt) return ende.then(() => undefined);
      gestoppt = true;
      try { proz.stdin.end(); } catch { /* already closed */ }
      const t = setTimeout(() => { proz.kill('SIGKILL'); }, fristMs);
      t.unref();
      return ende.then(() => { clearTimeout(t); });
    },
  };
}
