// D1 S3: Lautheit der fertigen Export-WAV (Konzept-Review R9, von der Spec-Schreiberin für S3 angenommen): integrierte Lautheit (LUFS-I),
// Lautheitsbereich (LRA) und True Peak (dBTP) offline per ffmpeg-Filter ebur128 (peak=true), kein Kern-Code. Fehlt ffmpeg oder scheitert
// es, sind die drei Felder null und `loudness_fehler` nennt den Grund; der Export selbst gilt trotzdem (die WAV ist geschrieben).
// Gemessen 2026-10-15 mit ffmpeg 6.1.1: die Zusammenfassung steht nach „Summary:“ auf stderr; Stille ergibt I −70.0 LUFS (Gate-Boden von
// ffmpeg) und Peak -inf dBFS, das hier wie spitze_db als −200 erscheint (JSON kennt kein −∞).
import { spawn } from 'node:child_process';

export interface Lautheit { lufs_i: number | null; lra: number | null; true_peak_dbtp: number | null; loudness_fehler?: string;
  lufs_s_max?: number | null; lufs_m_max?: number | null }

const zahl = (s: string): number => (/^-inf$/i.test(s) ? -200 : Number(s));

// Zusammenfassung von ebur128 lesen (die letzte, falls mehrere). null, wenn eine der drei Zahlen fehlt.
export function leseEbur128(text: string): { lufs_i: number; lra: number; true_peak_dbtp: number } | null {
  const i = text.lastIndexOf('Summary:');
  if (i < 0) return null;
  const s = text.slice(i);
  const I = /\bI:\s+(-?\d+(?:\.\d+)?|-inf)\s+LUFS/.exec(s);
  const LRA = /\bLRA:\s+(-?\d+(?:\.\d+)?)\s+LU\b/.exec(s);
  const TP = /\bPeak:\s+(-?\d+(?:\.\d+)?|-inf)\s+dBFS/.exec(s);
  if (!I || !LRA || !TP) return null;
  return { lufs_i: zahl(I[1]), lra: zahl(LRA[1]), true_peak_dbtp: zahl(TP[1]) };
}

// Analyze B1: one ebur128 frame line (`-loglevel verbose`, framelog=verbose) carries M (momentary, 400 ms) and S (short-term, 3 s); keeps the maxima.
// Values that are -inf or <= -120 (the gate floor before the first full window) are ignored. A summary line has neither key and changes nothing.
export function leseMaxima(zeile: string, stand: { s: number | null; m: number | null }): void {
  const m = /\bM:\s*(-?\d+(?:\.\d+)?|-inf)\s/.exec(zeile), s = /\bS:\s*(-?\d+(?:\.\d+)?|-inf)\s/.exec(zeile);
  const nimm = (t: string | undefined, alt: number | null): number | null => {
    if (t === undefined || /^-inf$/i.test(t)) return alt;
    const v = Number(t);
    return v <= -120 || (alt !== null && v <= alt) ? alt : v;
  };
  stand.m = nimm(m?.[1], stand.m);
  stand.s = nimm(s?.[1], stand.s);
}

// One 100 ms frame of the ebur128 log: t = end of the frame in seconds from the start of the file, m = momentary loudness (the 400 ms block that
// ends at t) in LUFS, tp = the true peak of the frame in dBFS (the larger of the channels). null = -inf, or below the -120 floor before the first block.
export interface LautheitFrame { t: number; m: number | null; tp: number | null }

// Reads one frame line (`-loglevel verbose` + framelog=verbose, peak=true). null for any other line (summary, filter set-up). FTPK carries one value
// per channel (mono: one, stereo: two).
export function leseFrame(zeile: string): LautheitFrame | null {
  const t = /\bt:\s*(\d+(?:\.\d+)?)\s/.exec(zeile), m = /\bM:\s*(-?\d+(?:\.\d+)?|-inf)\s/.exec(zeile);
  if (!t || !m) return null;
  const mw = /^-inf$/i.test(m[1]) ? null : Number(m[1]);
  const fp = /\bFTPK:((?:\s+(?:-?\d+(?:\.\d+)?|-inf))+)\s+dBFS/.exec(zeile);
  const peaks = (fp ? fp[1].trim().split(/\s+/) : []).filter((x) => !/^-inf$/i.test(x)).map(Number);
  return { t: Number(t[1]), m: mw === null || mw <= -120 ? null : mw, tp: peaks.length ? Math.max(...peaks) : null };
}

// Loudness of one window [von_s, bis_s] from the frame log: BS.1770 gating applied to the momentary blocks that lie fully inside the window (block end
// t in (von_s + 0.4, bis_s]): absolute gate -70, then relative gate 10 LU below the energy mean of what passed. spitze_db = largest frame peak with
// t in (von_s, bis_s] (-200 when there is none). lufs_i null = no block passed the absolute gate (silence or below the measuring floor).
export function fensterWerte(frames: readonly LautheitFrame[], von_s: number, bis_s: number): { lufs_i: number | null; spitze_db: number; blocks: number } {
  const e = (m: number): number => 10 ** (m / 10);
  const bloecke: number[] = [];
  let spitze = -200;
  for (const f of frames) {
    if (f.t <= von_s || f.t > bis_s + 1e-9) continue;
    if (f.tp !== null && f.tp > spitze) spitze = f.tp;
    if (f.t > von_s + 0.4 - 1e-9 && f.m !== null && f.m > -70) bloecke.push(e(f.m));
  }
  if (!bloecke.length) return { lufs_i: null, spitze_db: spitze, blocks: 0 };
  const mittel = (x: number[]): number => x.reduce((a, b) => a + b, 0) / x.length;
  const rel = 10 * Math.log10(mittel(bloecke)) - 10;
  const rest = bloecke.filter((x) => 10 * Math.log10(x) > rel);
  return { lufs_i: 10 * Math.log10(mittel(rest.length ? rest : bloecke)), spitze_db: spitze, blocks: bloecke.length };
}

const NULL = { lufs_i: null, lra: null, true_peak_dbtp: null };

// o.frames: an array that receives every frame of the file (for loudness per window, see fensterWerte). The same single ffmpeg pass also gives the
// whole-file summary, so a curve costs no second measurement. The returned Lautheit does not change with it.
export function messeLautheit(datei: string, ffmpeg: string[] = ['ffmpeg'], zeitlimitMs = 120_000,
  o: { maxima?: boolean; von_s?: number; dauer_s?: number; frames?: LautheitFrame[]; abbruch?: AbortSignal } = {}): Promise<Lautheit> {
  return new Promise((ok) => {
    if (o.abbruch?.aborted) return ok({ ...NULL, loudness_fehler: 'abgebrochen' });   // the server is shutting down: no ffmpeg at all
    const mx = !!o.maxima, laut = mx || o.frames !== undefined;
    const k = spawn('nice', ['-n', '19', ...ffmpeg, '-nostdin', '-hide_banner', '-nostats', ...(laut ? ['-loglevel', 'verbose'] : []),
      ...(o.von_s !== undefined ? ['-ss', String(o.von_s)] : []), ...(o.dauer_s !== undefined ? ['-t', String(o.dauer_s)] : []), '-i', datei,
      '-af', `ebur128=peak=true:framelog=${laut ? 'verbose' : 'quiet'}`, '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '', abgelaufen = false, abgebrochen = false, rest = '';
    const ab = (): void => { abgebrochen = true; k.kill('SIGKILL'); };   // an abort kills ffmpeg, the measurement answers `abgebrochen`
    o.abbruch?.addEventListener('abort', ab, { once: true });
    const stand = { s: null as number | null, m: null as number | null };
    const nimmZeile = (l: string): void => {
      if (mx) leseMaxima(l, stand);
      if (o.frames) { const f = leseFrame(l); if (f) o.frames.push(f); }
    };
    k.stderr.on('data', (b: Buffer) => {
      const t = b.toString('utf8');
      if (laut) {   // frame lines arrive as they are written; the 64 KiB tail below would drop most of them
        const z = (rest + t).split('\n');
        rest = z.pop() ?? '';
        for (const l of z) nimmZeile(l);
      }
      err = (err + t).slice(-65536);
    });
    const uhr = setTimeout(() => { abgelaufen = true; k.kill('SIGKILL'); }, zeitlimitMs);
    k.once('error', (e) => { clearTimeout(uhr); o.abbruch?.removeEventListener('abort', ab); ok({ ...NULL, loudness_fehler: `ffmpeg_fehlt: ${e.message}` }); });
    k.once('close', (rc) => {
      clearTimeout(uhr);
      o.abbruch?.removeEventListener('abort', ab);
      if (abgebrochen) return ok({ ...NULL, loudness_fehler: 'abgebrochen' });
      if (abgelaufen) return ok({ ...NULL, loudness_fehler: `zeitlimit: ${zeitlimitMs} ms` });
      // nice meldet 127, wenn das Programm fehlt (GNU coreutils), 126, wenn es nicht ausführbar ist
      if (rc === 127 || rc === 126) return ok({ ...NULL, loudness_fehler: `ffmpeg_fehlt: ${ffmpeg[0]}` });
      const letzte = err.split('\n').map((z) => z.trim()).filter(Boolean).at(-1) ?? '';
      if (rc !== 0) return ok({ ...NULL, loudness_fehler: `ffmpeg_fehler: Rückgabe ${rc}: ${letzte.slice(0, 200)}` });
      if (laut && rest) nimmZeile(rest);
      const m = leseEbur128(err);
      if (m && mx) return ok({ ...m, lufs_s_max: stand.s, lufs_m_max: stand.m });
      ok(m ?? { ...NULL, loudness_fehler: 'ffmpeg_ausgabe: keine ebur128-Zusammenfassung' });
    });
  });
}

// Loudness target of an export (export delivery plan, task 3): a check, never a change of the mix. Loudness is information, the true peak ceiling
// is a warning.
export interface LautheitZiel { lufs_i?: number; true_peak_dbtp?: number }             // at least one field; lufs_i -40..0, true_peak_dbtp -20..0
export interface ZielPruefung { lufs_abstand: number | null; tp_abstand: number | null; tp_ueber: boolean | null }

// Reads the request field `ziel`; throws an Error with an English text naming the field.
export function leseZiel(v: unknown): LautheitZiel {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('ziel must be an object');
  const e = v as Record<string, unknown>;
  for (const k of Object.keys(e)) if (k !== 'lufs_i' && k !== 'true_peak_dbtp') throw new Error(`ziel.${k} is not a known field`);
  const z: LautheitZiel = {};
  for (const [k, min] of [['lufs_i', -40], ['true_peak_dbtp', -20]] as const) {
    const w = e[k];
    if (w === undefined) continue;
    if (typeof w !== 'number' || !Number.isFinite(w) || w < min || w > 0) throw new Error(`ziel.${k} must be a number from ${min} to 0`);
    z[k] = w;
  }
  if (z.lufs_i === undefined && z.true_peak_dbtp === undefined) throw new Error('ziel needs lufs_i or true_peak_dbtp');
  return z;
}

// Rounded to 0.1, halves away from zero (Math.round alone takes -0.25 to -0.2 but 0.25 to 0.3); the 1e-9 lets 1.15, which a double holds as
// 1.149999..., round up as it reads. + 0 turns -0 into 0.
export const rund1 = (x: number): number => Math.sign(x) * Math.round(Math.abs(x) * 10 + 1e-9) / 10 + 0;

// Measured minus target (positive = louder than the target), rounded to 0.1. tp_ueber: false without a true peak target, null when a target is set
// and nothing was measured.
export function pruefeZiel(l: Lautheit, z: LautheitZiel): ZielPruefung {
  const abstand = (gemessen: number | null, ziel: number | undefined): number | null =>
    (ziel === undefined || gemessen === null ? null : rund1(gemessen - ziel));
  const tp = z.true_peak_dbtp;
  return { lufs_abstand: abstand(l.lufs_i, z.lufs_i), tp_abstand: abstand(l.true_peak_dbtp, tp),
    tp_ueber: tp === undefined ? false : l.true_peak_dbtp === null ? null : l.true_peak_dbtp > tp };
}
