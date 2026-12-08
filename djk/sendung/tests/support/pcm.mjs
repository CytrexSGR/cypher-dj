// PCM helpers for the sendung tests: float32 little-endian interleaved stereo buffers, level measures and an ffmpeg astats peak probe.
import { spawn } from 'node:child_process';

/** A stereo sine (same signal left and right) of `sekunden` seconds at `dbfs` peak level, as float32 little-endian interleaved. */
export function sinus({ hz, dbfs, sekunden, rate = 48000 }) {
  const n = Math.round(sekunden * rate);
  const amp = 10 ** (dbfs / 20);
  const b = Buffer.alloc(n * 8);
  for (let i = 0; i < n; i++) {
    const v = amp * Math.sin((2 * Math.PI * hz * i) / rate);
    b.writeFloatLE(v, i * 8);
    b.writeFloatLE(v, i * 8 + 4);
  }
  return b;
}

const werte = (buf) => new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length - (buf.length % 4)));
const db = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);

/** RMS level in dBFS over all samples of both channels. */
export function rmsDb(buf) {
  const w = werte(buf);
  let s = 0;
  for (const v of w) s += v * v;
  return db(Math.sqrt(s / Math.max(1, w.length)));
}

/** Largest absolute sample in dBFS. */
export function spitzeDb(buf) {
  let m = 0;
  for (const v of werte(buf)) m = Math.max(m, Math.abs(v));
  return db(m);
}

/** Share (0..1) of the signal energy at `hz`, Goertzel on the mono mix of a stereo buffer. */
export function anteilBei(buf, hz, rate = 48000) {
  const w = werte(buf);
  const n = Math.floor(w.length / 2);
  const k = 2 * Math.cos((2 * Math.PI * hz) / rate);
  let s1 = 0;
  let s2 = 0;
  let gesamt = 0;
  for (let i = 0; i < n; i++) {
    const x = (w[i * 2] + w[i * 2 + 1]) / 2;
    gesamt += x * x;
    const s0 = x + k * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const leistung = s1 * s1 + s2 * s2 - k * s1 * s2;
  return gesamt > 0 ? Math.min(1, (2 * leistung) / n / gesamt) : 0;
}

/**
 * Peak level (dBFS, overall) after an ffmpeg filter graph, measured by astats. The source is a file path or a float32 stereo 48 kHz buffer.
 * `filter` is a filter chain such as the encoder's; astats is appended.
 */
export function astatsSpitze(quelle, filter, ffmpeg = 'ffmpeg') {
  const eingabe = typeof quelle === 'string' ? ['-i', quelle] : ['-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', 'pipe:0'];
  const kette = filter ? `${filter},astats` : 'astats';
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpeg, ['-hide_banner', '-nostats', '-loglevel', 'info', ...eingabe, '-af', kette, '-f', 'null', '-'], {
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.stdin.on('error', () => {});
    p.on('error', reject);
    p.on('close', (code) => {
      const i = err.lastIndexOf('Overall');
      const m = i >= 0 ? /Peak level dB:\s*(-?inf|-?[\d.]+)/.exec(err.slice(i)) : null;
      if (!m) return reject(new Error(`astats gave no overall peak (exit ${code}): ${err.slice(-300)}`));
      resolve(m[1].endsWith('inf') ? -Infinity : Number(m[1]));
    });
    if (typeof quelle === 'string') p.stdin.end();
    else p.stdin.end(quelle);
  });
}
