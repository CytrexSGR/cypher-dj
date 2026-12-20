// Channel behaviour, task T1: the pure model. No I/O, no clock, no Math.random; every run is deterministic for a seed.
// Numbers are the ones heard in the listening probes (kuramoto.py: phase update; grid.py: 16th step, hysteresis, microtiming).
import { zufall } from './schwarm_model.ts';

export const VERSTAERKUNG = 0.08;  // gain of the coupling at kopplung 1 (kuramoto.py: k * 0.08)
export const ANKER_ZUG = 1.0;      // pull of the anchors (phase 0) relative to the mean pull of the other followers
export const DRIFT_MAX = 0.1;      // beats per bar at eigensinn 1
export const RAUSCHEN = 0.015;     // sd of the per-bar noise, beats
export const HYSTERESE = 0.7;      // steps (grid.py)
export const MIKRO = 0.25;         // share of the leftover fraction kept as microtiming (grid.py)
export const STUFE_MAX = 2;

export type Rolle = 'aus' | 'anker' | 'folgt' | 'frei';
export type StromVerhalten = {
  strom: number; rolle: Rolle; eigensinn: number; an: boolean;
  phase: number; // beats, -0.5..0.5
  stufe: number; mikro: number;
};
export type VerhaltenZustand = { seed: number; takt: number; kopplung: number; stroeme: StromVerhalten[] };

const mod = (x: number, m: number): number => ((x % m) + m) % m;
const klemme = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const nullFrei = (x: number): number => (x === 0 ? 0 : x); // normalises -0

/** Wraps a phase in beats to -0.5..0.5 (true modulo). */
export function wrap(x: number): number {
  return nullFrei(mod(x + 0.5, 1) - 0.5);
}

/** The sign of a stream's natural drift, fixed by the seed. */
export function vorzeichen(seed: number, strom: number): 1 | -1 {
  return zufall(seed, 0, `vorzeichen:${strom}`)() < 0.5 ? -1 : 1;
}

export function neuerStrom(strom: number): StromVerhalten {
  return { strom, rolle: 'aus', eigensinn: 0.6, an: true, phase: 0, stufe: 0, mikro: 0 };
}

/** Phase in beats to a whole 16th step (hysteresis on the circle of four steps) plus microtiming. */
export function rastere(phase: number, stufeVorher: number): { stufe: number; mikro: number } {
  const roh = phase * 4;
  let stufe = stufeVorher;
  let d = mod(roh - stufe + 2, 4) - 2;
  if (Math.abs(d) > HYSTERESE) {
    stufe = klemme(Math.round(roh), -STUFE_MAX, STUFE_MAX);
    d = mod(roh - stufe + 2, 4) - 2;
  }
  const mikro = Math.round(MIKRO * klemme(d, -0.5, 0.5) * 16) / 16;
  return { stufe: nullFrei(stufe), mikro: nullFrei(mikro) };
}

/** One bar. Simultaneous update from the old phases; returns a new state with takt + 1. */
export function schrittTakt(z: VerhaltenZustand, aktiv: ReadonlySet<number>): VerhaltenZustand {
  const k = z.kopplung;
  const mit = z.stroeme.filter((s) => aktiv.has(s.strom) && s.an);
  const anker = mit.some((s) => s.rolle === 'anker');
  const folger = mit.filter((s) => s.rolle === 'folgt');
  const stroeme = z.stroeme.map((s): StromVerhalten => {
    if (!aktiv.has(s.strom) || !s.an) return { ...s };
    if (s.rolle !== 'folgt' && s.rolle !== 'frei') return { ...s };
    const r = zufall(z.seed, z.takt, 'verhalten:' + s.strom);
    const u1 = Math.max(r(), 1e-12), u2 = r();
    const n = RAUSCHEN * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const omega = vorzeichen(z.seed, s.strom) * DRIFT_MAX * s.eigensinn;
    let phase: number;
    if (s.rolle === 'frei') {
      phase = wrap(s.phase + omega + n);
    } else {
      const andere = folger.filter((o) => o.strom !== s.strom);
      let zug = andere.length
        ? andere.reduce((a, o) => a + Math.sin(2 * Math.PI * (o.phase - s.phase)), 0) / andere.length
        : 0;
      if (anker) zug += ANKER_ZUG * Math.sin(-2 * Math.PI * s.phase);
      phase = wrap(s.phase + omega * (1 - k) + k * VERSTAERKUNG * zug + n * (1 - k));
    }
    return { ...s, phase, ...rastere(phase, s.stufe) };
  });
  return { ...z, takt: z.takt + 1, stroeme };
}

/** The offset in 16th steps that sounds. */
export function versatzSchritte(s: Pick<StromVerhalten, 'stufe' | 'mikro'>): number {
  return s.stufe + s.mikro;
}

/** The base with its offset: `.late` for a positive, `.early` for a negative offset, the bare base for 0. */
export function umhuelle(basis: string, s: Pick<StromVerhalten, 'stufe' | 'mikro'>): string {
  const v = versatzSchritte(s);
  const b = basis.trim();
  if (v === 0) return b;
  return `(${b}).${v > 0 ? 'late' : 'early'}(${String(Math.abs(v) / 16)})`;
}

/** Is `text` the wrapper of `basis` (any positive offset, either direction)? */
export function istHuelle(text: string, basis: string): boolean {
  const b = basis.trim();
  const t = text.trim();
  const vor = `(${b}).`;
  if (!t.startsWith(vor)) return false;
  return /^(late|early)\((?:\d+(?:\.\d+)?|\.\d+)\)$/.test(t.slice(vor.length))
    && Number(t.slice(vor.length).replace(/^\w+\(|\)$/g, '')) > 0;
}
