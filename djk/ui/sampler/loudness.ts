// The loudness of a built sampler pack (instrument loudness plan, task 6; spec docs/superpowers/specs/2026-12-04-instrument-loudness.md, "The rule").
// The same measure as `djk/instruments/modular_dsp/src/lautheit.rs`: BS.1770 K-weighting (48 kHz coefficients), UNGATED mean power of both channels over a
// window, L = -0.691 + 10 log10(power); C3 and C4 are played 2.0 s each at velocity 100 and the two windows are averaged in power. A pack is built with one
// uniform `gain_db` offset over all zones that brings that phrase to the target; the offset is lowered where eight notes at velocity 127 would pass -3 dBFS.
import fs from 'node:fs';

export const SR = 48000;
/** Target of `djk/instruments/modular_dsp/lautheit.json` (`ziel_lufs`, the in-crate path); a test keeps the two equal. */
export const ZIEL_LUFS = -21.4;
/** Chord bound of the same file (`akkord_spitze_dbfs`): eight notes at velocity 127, sample peak. */
export const AKKORD_SPITZE_DBFS = -3;
/** The engine's gain limit of a zone is 8x. */
export const GAIN_DB_MAX = 18;
const NOTEN = [60, 72] as const;
const VEL = 100;
const FENSTER = 2 * SR;
const AKKORD_STIMMEN = 8;
/** The pack is measured at the knob defaults: Level x1 and Velocity 0.5, the curve `1 - V + V * vel`. */
const KURVE_VEL = (vel: number): number => 0.5 + 0.5 * vel / 127;

/** The part of an instrument zone this measure reads (pack frames `[a, b)`, a stereo pack of float32 frames). */
export type PackZone = {
  a: number; b: number; grund: number; lo: number; hi: number; vlo: number; vhi: number; gain_db: number; pan: number;
  loop?: [number, number]; art?: 'release'; rr?: number;
};
/** Reads the interleaved stereo float32 samples of the pack frames `[a, b)` (2 * (b - a) numbers). */
export type PackLeser = (a: number, b: number) => Float32Array;

const biquad = (x: Float64Array, b: [number, number, number], a: [number, number]): Float64Array => {
  const o = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; o[i] = y;
  }
  return o;
};

/** K-weighting (ITU-R BS.1770, coefficients for 48 kHz): high shelf, then 38 Hz high-pass. */
export function kGewicht(x: ArrayLike<number>): Float64Array {
  const v = Float64Array.from(x as ArrayLike<number>);
  const s1 = biquad(v, [1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]);
  return biquad(s1, [1, -2, 1], [-1.99004745483398, 0.99007225036621]);
}

const lufsAusLeistung = (z: number): number => -0.691 + 10 * Math.log10(Math.max(z, 1e-20));

/** Sum of the two channel means of the K-weighted signal over `[von, von + n)`. */
function leistung(kl: Float64Array, kr: Float64Array, von: number, n: number): number {
  const bis = Math.min(von + n, kl.length), v = Math.min(von, bis), m = Math.max(bis - v, 1);
  let sl = 0, sr = 0;
  for (let i = v; i < bis; i++) { sl += kl[i] * kl[i]; sr += kr[i] * kr[i]; }
  return sl / m + sr / m;
}

/** Ungated loudness of `[von, von + n)` of both channels in LUFS (the filter runs over the whole signal first). */
export function lufsFenster(l: ArrayLike<number>, r: ArrayLike<number>, von: number, n: number): number {
  return lufsAusLeistung(leistung(kGewicht(l), kGewicht(r), von, n));
}

/** Constant power pan law of the sampler node: gains left and right `sqrt(2) cos/sin((pan + 1) pi / 4)` (pan 0: as recorded). */
const panGewinn = (pan: number): [number, number] => {
  const w = (pan + 1) * Math.PI / 4;
  return [Math.SQRT2 * Math.cos(w), Math.SQRT2 * Math.sin(w)];
};
const db = (x: number): number => 20 * Math.log10(x);

/** The zone that plays `note` at `vel`: key and velocity range both hold; none: the nearest key range among those that hold the velocity (then any).
 *  Several (layers, takes): the highest layer, then the first take. */
function zoneFuer(spiel: PackZone[], note: number, vel: number): PackZone | null {
  const abstand = (z: PackZone): number => (note < z.lo ? z.lo - note : note > z.hi ? note - z.hi : 0);
  const mitVel = spiel.filter((z) => z.vlo <= vel && vel <= z.vhi);
  const pool = mitVel.length > 0 ? mitVel : spiel;
  if (pool.length === 0) return null;
  const nah = Math.min(...pool.map(abstand));
  const treffer = pool.filter((z) => abstand(z) === nah);
  return treffer.sort((x, y) => (y.vlo - x.vlo) || ((x.rr ?? 0) - (y.rr ?? 0)))[0];
}

/** 2.0 s of the zone playing `note`, from its start, repitched by linear resampling (`2^((note - grund) / 12)`), through the default chain
 *  (zone gain, pan, Level x1, velocity curve at 100/127): left and right. A sustain loop keeps playing; without one the rest is silence. */
function renderZone(z: PackZone, note: number, lies: PackLeser): [Float64Array, Float64Array] {
  const n = z.b - z.a, roh = lies(z.a, z.b);
  const schritt = 2 ** ((note - z.grund) / 12);
  const g = 10 ** (z.gain_db / 20) * KURVE_VEL(VEL), [pl, pr] = panGewinn(z.pan);
  const la = z.loop ? z.loop[0] - z.a : 0, lb = z.loop ? z.loop[1] - z.a : 0;
  const l = new Float64Array(FENSTER), r = new Float64Array(FENSTER);
  for (let i = 0; i < FENSTER; i++) {
    let p = i * schritt;
    if (lb > la && p >= lb) p = la + ((p - la) % (lb - la));
    if (p >= n) break;
    const k = Math.floor(p), f = p - k, k1 = Math.min(k + 1, n - 1);
    l[i] = (roh[2 * k] * (1 - f) + roh[2 * k1] * f) * g * pl;
    r[i] = (roh[2 * k + 1] * (1 - f) + roh[2 * k1 + 1] * f) * g * pr;
  }
  return [l, r];
}

/** Loudness of the reference phrase of a pack in LUFS: C3 then C4 at velocity 100, power mean of the two 2.0 s windows;
 *  null when no zone is played by a key. */
export function packLautheit(zonen: PackZone[], lies: PackLeser): number | null {
  const spiel = zonen.filter((z) => z.art !== 'release');
  let summe = 0;
  for (const note of NOTEN) {
    const z = zoneFuer(spiel, note, VEL);
    if (z === null) return null;
    const [l, r] = renderZone(z, note, lies);
    summe += leistung(kGewicht(l), kGewicht(r), 0, FENSTER);
  }
  return lufsAusLeistung(summe / NOTEN.length);
}

/** Sample peak in dBFS that eight times the loudest zone played at velocity 127 would reach if the eight notes added in phase
 *  (conservative); -Infinity: silent. */
export function akkordSpitzeDb(zonen: PackZone[], lies: PackLeser): number {
  let spitze = 0;
  for (const z of zonen) {
    if (z.art === 'release' || z.vhi < 127) continue;
    const roh = lies(z.a, z.b), [pl, pr] = panGewinn(z.pan), g = 10 ** (z.gain_db / 20);   // the curve is 1 at velocity 127, Level x1
    let m = 0;
    for (let i = 0; i < roh.length; i += 2) m = Math.max(m, Math.abs(roh[i]) * pl, Math.abs(roh[i + 1]) * pr);
    spitze = Math.max(spitze, m * g);
  }
  return spitze > 0 ? db(AKKORD_STIMMEN * spitze) : -Infinity;
}

/** The one gain offset in dB that brings the pack to the target: `target - measured`, lowered where the eight-note chord at velocity 127 would pass the bound.
 *  Zero for a pack that is silent or has no zone for C3 or C4. Measured with the zones as they are (an SFZ's `volume` included). */
export function packVersatzDb(zonen: PackZone[], lies: PackLeser, ziel = ZIEL_LUFS, grenze = AKKORD_SPITZE_DBFS): number {
  const gemessen = packLautheit(zonen, lies);
  if (gemessen === null || gemessen < -90) return 0;
  const akkord = akkordSpitzeDb(zonen, lies);
  const gewollt = ziel - gemessen;
  return Number.isFinite(akkord) ? Math.min(gewollt, grenze - akkord) : gewollt;
}

/** Adds the offset to every zone (release zones too), clamped to the engine's gain limit, rounded to 6 digits. */
export function wendeVersatzAn(zonen: { gain_db: number }[], versatz: number): void {
  for (const z of zonen) z.gain_db = Math.round(Math.min(GAIN_DB_MAX, z.gain_db + versatz) * 1e6) / 1e6;
}

/** A reader of a pack file on disk (stereo float32 frames). */
export function packLeser(pfad: string): PackLeser {
  return (a, b) => {
    const fd = fs.openSync(pfad, 'r');
    try {
      const buf = Buffer.alloc((b - a) * 8);
      const got = fs.readSync(fd, buf, 0, buf.length, a * 8);
      if (got !== buf.length) throw new Error(`the pack ${pfad} is shorter than its zones`);
      return new Float32Array(buf.buffer, buf.byteOffset, (b - a) * 2);
    } finally { fs.closeSync(fd); }
  };
}

/** Measures the pack file and applies the offset to `zonen`; returns the offset in dB. */
export function gleicheAnPegel(zonen: (PackZone & { gain_db: number })[], pfad: string): number {
  const v = packVersatzDb(zonen, packLeser(pfad));
  wendeVersatzAn(zonen, v);
  return v;
}
