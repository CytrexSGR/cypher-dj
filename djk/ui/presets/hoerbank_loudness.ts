// Loudness matching of a Hoerbank preview: the rendered 32-bit float WAV is brought to ZIEL_LUFS integrated loudness (ITU-R BS.1770 through ffmpeg's
// ebur128) with the true peak at most TP_MAX_DBTP, so a quiet pluck and a hot pad sound equally loud one after the other.
// A file whose peak leaves room just gets the gain (exact, in place). A peaky one (a pluck) goes through ffmpeg's alimiter after the gain, because
// a bare gain that respects the peak would leave it quieter than the rest. Measuring is project/loudness.ts messeLautheit (nice 19).
// `linear` (the drum kits): one gain and nothing else, at most up to the true peak ceiling. A limiter changes the balance and the attack of the
// hits, which is what a kit is judged on, so a peaky kit stays quieter than the target.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { messeLautheit, type Lautheit } from '../project/loudness.ts';

export const ZIEL_LUFS = -18;
export const TP_MAX_DBTP = -1;
const LIMIT_LINEAR = 0.794;    // -2 dBFS sample ceiling of the limiter: leaves a margin for the inter-sample peaks it does not see
const GAIN_MAX_DB = 40;
const SPIEGEL = 0.02;          // dB of slack kept under the peak ceiling

export type Messe = (datei: string) => Promise<Pick<Lautheit, 'lufs_i' | 'true_peak_dbtp' | 'loudness_fehler'>>;
export interface Lautheitswerte { gain_db: number; lufs_i: number; true_peak_dbtp: number; begrenzt: boolean }

const r2 = (x: number): number => Math.round(x * 100) / 100;

/** Float WAV gain in place. Same chunk walk as prelisten.ts wavDaten, kept small here so the two stay independent. */
function skaliere(datei: string, faktor: number): boolean {
  const b = fs.readFileSync(datei);
  if (b.length < 12 || b.toString('latin1', 0, 4) !== 'RIFF') return false;
  for (let o = 12; o + 8 <= b.length;) {
    const id = b.toString('latin1', o, o + 4), n = b.readUInt32LE(o + 4), k = o + 8;
    if (id === 'data') {
      const ende = Math.min(b.length, k + n);
      for (let i = k; i + 4 <= ende; i += 4) b.writeFloatLE(b.readFloatLE(i) * faktor, i);
      fs.writeFileSync(datei, b);
      return true;
    }
    o = k + n + (n % 2);
  }
  return false;
}

/**
 * ffmpeg writes a 32-bit float WAV as WAVE_FORMAT_EXTENSIBLE (tag 0xFFFE, 40-byte fmt chunk, LIST chunk), but every reader of the preview cache
 * (render_file.ts rmsDb, prelisten.ts wavHeil and normalisiere) takes the plain layout of the renderer: tag 3, 16-byte fmt chunk, data. Without this
 * step every preset that goes through the limiter below failed with render_fehlgeschlagen ("not a 32-bit float WAV"). Rewrites the file in place;
 * false when it is not a float WAV with a complete data chunk.
 */
export function plattesFloatWav(datei: string): boolean {
  const b = fs.readFileSync(datei);
  if (b.length < 12 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return false;
  let kanaele = 0, rate = 0, bits = 0, float = false, daten: Buffer | null = null;
  for (let o = 12; o + 8 <= b.length;) {
    const id = b.toString('latin1', o, o + 4), n = b.readUInt32LE(o + 4), k = o + 8;
    if (id === 'fmt ' && n >= 16 && k + 16 <= b.length) {
      let tag = b.readUInt16LE(k);
      if (tag === 0xfffe && n >= 40 && k + 28 <= b.length) tag = b.readUInt16LE(k + 24);   // extensible: the sub-format GUID starts with the real tag
      float = tag === 3; kanaele = b.readUInt16LE(k + 2); rate = b.readUInt32LE(k + 4); bits = b.readUInt16LE(k + 14);
    } else if (id === 'data') { daten = b.subarray(k, Math.min(b.length, k + n)); break; }
    o = k + n + (n % 2);
  }
  if (!float || bits !== 32 || kanaele < 1 || !daten) return false;
  const rahmen = kanaele * 4, laenge = daten.length - (daten.length % rahmen);
  const kopf = Buffer.alloc(44);
  kopf.write('RIFF', 0, 'latin1'); kopf.writeUInt32LE(36 + laenge, 4); kopf.write('WAVEfmt ', 8, 'latin1'); kopf.writeUInt32LE(16, 16);
  kopf.writeUInt16LE(3, 20); kopf.writeUInt16LE(kanaele, 22); kopf.writeUInt32LE(rate, 24); kopf.writeUInt32LE(rate * rahmen, 28); kopf.writeUInt16LE(rahmen, 32); kopf.writeUInt16LE(32, 34);
  kopf.write('data', 36, 'latin1'); kopf.writeUInt32LE(laenge, 40);
  fs.writeFileSync(datei, Buffer.concat([kopf, daten.subarray(0, laenge)]));
  return true;
}

/** gain_db and then alimiter, written to `ziel` as 32-bit float WAV (plain layout, see plattesFloatWav) */
function begrenze(quelle: string, ziel: string, gainDb: number, ffmpeg: string[]): Promise<boolean> {
  return new Promise((ok) => {
    const k = spawn('nice', ['-n', '19', ...ffmpeg, '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', quelle,
      '-af', `volume=${gainDb}dB,alimiter=limit=${LIMIT_LINEAR}:attack=3:release=60:level=disabled`, '-c:a', 'pcm_f32le', '-f', 'wav', ziel], { stdio: ['ignore', 'ignore', 'ignore'] });
    const uhr = setTimeout(() => k.kill('SIGKILL'), 20_000);
    k.once('error', () => { clearTimeout(uhr); ok(false); });
    k.once('close', (rc) => { clearTimeout(uhr); ok(rc === 0 && plattesFloatWav(ziel)); });
  });
}

/**
 * One fixed gain for a float WAV in place (Surge previews: the state carries the level, D30), less only where a sample would pass tpMax;
 * measured afterwards. null when the file is no float WAV. lufs_i and true_peak_dbtp are null where ffmpeg cannot measure.
 */
export async function hebeLautheit(datei: string, gainDb: number, o: { messe?: Messe; ffmpeg?: string[]; tpMax?: number } = {}):
  Promise<{ gain_db: number; spitze_db: number; lufs_i: number | null; true_peak_dbtp: number | null } | null> {
  const b = fs.readFileSync(datei);
  let spitze = 0;
  for (let i = 44; i + 4 <= b.length; i += 4) spitze = Math.max(spitze, Math.abs(b.readFloatLE(i)));
  const roh = spitze > 0 ? 20 * Math.log10(spitze) : -200;
  const gain = Math.min(gainDb, (o.tpMax ?? TP_MAX_DBTP) - roh);
  if (!skaliere(datei, 10 ** (gain / 20))) return null;
  const messe: Messe = o.messe ?? ((d) => messeLautheit(d, o.ffmpeg ?? ['ffmpeg'], 30_000));
  const m = await messe(datei);
  const zahl = (x: number | null): number | null => (x === null || !Number.isFinite(x) ? null : r2(x));
  return { gain_db: r2(gain), spitze_db: r2(roh + gain), lufs_i: zahl(m.lufs_i), true_peak_dbtp: zahl(m.true_peak_dbtp) };
}

/** Brings the WAV to the target in place. null when the loudness cannot be measured (no ffmpeg, silence): the caller keeps its other normalisation. */
export async function normalisiereLautheit(datei: string, o: { messe?: Messe; ffmpeg?: string[]; ziel?: number; tpMax?: number; linear?: boolean } = {}): Promise<Lautheitswerte | null> {
  const ffmpeg = o.ffmpeg ?? ['ffmpeg'], ziel = o.ziel ?? ZIEL_LUFS, tpMax = o.tpMax ?? TP_MAX_DBTP;
  const messe: Messe = o.messe ?? ((d) => messeLautheit(d, ffmpeg, 30_000));
  const m = await messe(datei);
  if (m.lufs_i === null || m.true_peak_dbtp === null || !Number.isFinite(m.lufs_i) || m.lufs_i <= -69) return null;
  const wanted = Math.min(GAIN_MAX_DB, ziel - m.lufs_i);
  const gain = o.linear ? Math.min(wanted, tpMax - SPIEGEL - m.true_peak_dbtp) : wanted;
  if (m.true_peak_dbtp + gain <= tpMax - SPIEGEL + 1e-9) {
    if (!skaliere(datei, 10 ** (gain / 20))) return null;
    return { gain_db: r2(gain), lufs_i: r2(m.lufs_i + gain), true_peak_dbtp: r2(m.true_peak_dbtp + gain), begrenzt: false };
  }
  // too peaky for a plain gain: gain plus limiter into a temp file, then measured again (the limiter changes the loudness a little)
  const tmp = `${datei}.limit.wav`;
  try {
    if (!(await begrenze(datei, tmp, gain, ffmpeg))) return null;
    let n = await messe(tmp);
    if (n.lufs_i === null || n.true_peak_dbtp === null) return null;
    // bring the loudness back to the target when the limiter took more than a hair, as far as the peak ceiling allows
    const rest = Math.min(ziel - n.lufs_i, tpMax - SPIEGEL - n.true_peak_dbtp);
    if (Math.abs(rest) > 0.1) {
      if (!skaliere(tmp, 10 ** (rest / 20))) return null;
      n = { lufs_i: n.lufs_i + rest, true_peak_dbtp: n.true_peak_dbtp + rest };
    }
    if (n.true_peak_dbtp > tpMax) {   // never leave a file over the ceiling
      const z = tpMax - SPIEGEL - n.true_peak_dbtp;
      if (!skaliere(tmp, 10 ** (z / 20))) return null;
      n = { lufs_i: n.lufs_i + z, true_peak_dbtp: n.true_peak_dbtp + z };
    }
    fs.renameSync(tmp, datei);
    return { gain_db: r2(gain), lufs_i: r2(n.lufs_i), true_peak_dbtp: r2(n.true_peak_dbtp), begrenzt: true };
  } finally { fs.rmSync(tmp, { force: true }); }
}
