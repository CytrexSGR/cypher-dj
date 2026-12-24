// Wave edit core, extended ops: the two programs they render through (design docs/wave-editor-design.md §6.3, §6.4) and the audio they exchange with them.
//   rubberband  time-stretch and pitch-shift (R3 engine), reads and writes a WAV file
//   hall_render the hall of the studio (djk/instruments/reverb_dsp, src/bin/hall_render.rs), raw f32 stereo on stdin and stdout
//   graph_render an effect graph over raw f32 stereo (djk/instruments/modular_dsp, src/bin/graph_render.rs), used by the riser sampler
//   preset_breed crosses kept presets of an instrument graph (same crate, src/bin/preset_breed.rs), JSON on stdin and stdout, used by presets/zucht.ts
// All run at the lowest priority (`nice -n 19`) with a time limit; a missing program is refused `<name>_fehlt` (503) with the way to get it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO } from '../paths.ts';
import { wavKopf } from '../project/recording.ts';
import { SR, WaveFehler } from './model.ts';

export const PROGRAMM_FRIST_MS = 120_000;

/** The hall_render binary: CYPHERDJ_HALL_RENDER, else the installed one (djk/instruments/install.sh hall_render), else the cargo build of the checkout. */
export function hallRenderPfad(): string {
  const env = process.env.CYPHERDJ_HALL_RENDER;
  if (env) return env;
  const kandidaten = [path.join(os.homedir(), '.local', 'lib', 'cypherdj', 'bin', 'hall_render'), path.join(REPO, 'djk', 'instruments', 'target', 'release', 'hall_render')];
  return kandidaten.find((k) => fs.existsSync(k)) ?? kandidaten[0];
}
/** The graph_render binary (djk/instruments/modular_dsp, src/bin/graph_render.rs): CYPHERDJ_GRAPH_RENDER, else the installed one (djk/instruments/install.sh graph_render), else the cargo build of the checkout. */
export function graphRenderPfad(): string {
  const env = process.env.CYPHERDJ_GRAPH_RENDER;
  if (env) return env;
  const kandidaten = [path.join(os.homedir(), '.local', 'lib', 'cypherdj', 'bin', 'graph_render'), path.join(REPO, 'djk', 'instruments', 'target', 'release', 'graph_render')];
  return kandidaten.find((k) => fs.existsSync(k)) ?? kandidaten[0];
}
/** The preset_breed binary: CYPHERDJ_PRESET_BREED, else the installed one (djk/instruments/install.sh preset_breed), else the cargo build of the checkout. */
export function presetBreedPfad(): string {
  const env = process.env.CYPHERDJ_PRESET_BREED;
  if (env) return env;
  const kandidaten = [path.join(os.homedir(), '.local', 'lib', 'cypherdj', 'bin', 'preset_breed'), path.join(REPO, 'djk', 'instruments', 'target', 'release', 'preset_breed')];
  return kandidaten.find((k) => fs.existsSync(k)) ?? kandidaten[0];
}
export const rubberbandPfad = (): string => process.env.CYPHERDJ_RUBBERBAND ?? 'rubberband';

/** Runs `nice -n 19 <programm> <args>`; `stdin` goes in, stdout comes back. A start error ENOENT is `<name>_fehlt` (503). Non-zero exit or the time limit: `programm_fehler` (500). */
export function lasse(name: string, programm: string, args: string[], stdin?: Buffer, frist = PROGRAMM_FRIST_MS): Promise<Buffer> {
  return new Promise((ok, nein) => {
    const kind = spawn('nice', ['-n', '19', programm, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    const aus: Buffer[] = [], fehler: Buffer[] = [];
    let fertig = false;
    const ende = (f: () => void): void => { if (!fertig) { fertig = true; clearTimeout(uhr); f(); } };
    const uhr = setTimeout(() => { kind.kill('SIGKILL'); ende(() => nein(new WaveFehler(500, 'programm_fehler', `${name} did not finish within ${frist / 1000} s`))); }, frist);
    kind.stdout.on('data', (b: Buffer) => aus.push(b));
    kind.stderr.on('data', (b: Buffer) => { if (fehler.reduce((s, x) => s + x.length, 0) < 4000) fehler.push(b); });
    kind.on('error', (e) => ende(() => nein(new WaveFehler(500, 'programm_fehler', `${name}: ${e.message}`))));
    kind.on('close', (code) => ende(() => {
      const text = Buffer.concat(fehler).toString('utf8');
      if (code === 127 || /No such file or directory/.test(text) && code !== 0 && /nice:/.test(text)) {
        nein(new WaveFehler(503, `${name}_fehlt`, `${name} is not installed at ${programm}`
          + (name === 'hall_render' ? ' (build it: djk/instruments/install.sh hall_render, or set CYPHERDJ_HALL_RENDER)'
            : name === 'graph_render' ? ' (build it: djk/instruments/install.sh graph_render, or set CYPHERDJ_GRAPH_RENDER)'
            : name === 'preset_breed' ? ' (build it: djk/instruments/install.sh preset_breed, or set CYPHERDJ_PRESET_BREED)'
            : ' (install the rubberband package, or set CYPHERDJ_RUBBERBAND)')));
      } else if (code !== 0) nein(new WaveFehler(500, 'programm_fehler', `${name} ended with code ${code}: ${text.slice(0, 300)}`));
      else ok(Buffer.concat(aus));
    }));
    kind.stdin.on('error', () => { /* the program ended before it read everything: the close handler reports it */ });
    kind.stdin.end(stdin);
  });
}

/** Stereo float32 as a 32-bit float WAV (the rubberband input). */
export const alsWav = (d: Float32Array): Buffer => Buffer.concat([wavKopf(d.length / 2), Buffer.from(d.buffer, d.byteOffset, d.byteLength)]);

/** The samples of a WAV file as interleaved stereo float32 at 48 kHz: float32 or 16/24/32 bit PCM, mono is doubled. Anything else is refused `programm_fehler`. */
export function leseWavStereo(roh: Buffer): Float32Array {
  const fehl = (t: string): WaveFehler => new WaveFehler(500, 'programm_fehler', `the program wrote an unusable WAV: ${t}`);
  if (roh.length < 44 || roh.toString('latin1', 0, 4) !== 'RIFF' || roh.toString('latin1', 8, 12) !== 'WAVE') throw fehl('no RIFF/WAVE');
  let pos = 12, fmt: { tag: number; kanaele: number; rate: number; bits: number } | null = null;
  while (pos + 8 <= roh.length) {
    const id = roh.toString('latin1', pos, pos + 4), n = roh.readUInt32LE(pos + 4), start = pos + 8;
    if (id === 'fmt ') fmt = { tag: roh.readUInt16LE(start), kanaele: roh.readUInt16LE(start + 2), rate: roh.readUInt32LE(start + 4), bits: roh.readUInt16LE(start + 14) };
    if (id === 'data') {
      if (!fmt) throw fehl('data before fmt');
      if (fmt.rate !== SR) throw fehl(`sample rate ${fmt.rate}`);
      if (fmt.kanaele < 1 || fmt.kanaele > 2) throw fehl(`${fmt.kanaele} channels`);
      const bytes = fmt.bits / 8, ende = Math.min(roh.length, start + n), frames = Math.floor((ende - start) / (bytes * fmt.kanaele));
      const aus = new Float32Array(frames * 2);
      const wert = (o: number): number => {
        if (fmt!.tag === 3 && fmt!.bits === 32) return roh.readFloatLE(o);
        if (fmt!.tag === 1 && fmt!.bits === 16) return roh.readInt16LE(o) / 32768;
        if (fmt!.tag === 1 && fmt!.bits === 24) return roh.readIntLE(o, 3) / 8388608;
        if (fmt!.tag === 1 && fmt!.bits === 32) return roh.readInt32LE(o) / 2147483648;
        throw fehl(`format ${fmt!.tag}/${fmt!.bits} bit`);
      };
      for (let i = 0; i < frames; i++) {
        const l = wert(start + i * bytes * fmt.kanaele);
        aus[2 * i] = l; aus[2 * i + 1] = fmt.kanaele === 2 ? wert(start + (i * 2 + 1) * bytes) : l;
      }
      return aus;
    }
    pos = start + n + (n & 1);
  }
  throw fehl('no data chunk');
}
