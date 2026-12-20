// Riser-Sampler model: the types, the value lists and the formulas of the spec (docs/superpowers/specs/2026-12-19-riser-sampler.md, behaviour 1 to 3).
// Pure functions, no program, no file. The riser is a swell rendered from a word that ends exactly on the word.
import type { PreverbHall } from '../wave/model.ts';

export type RiserArt = 'verb' | 'echo';
export type Charakter = 'voll' | 'eng' | 'breit';
export type Gefuehl = 'gerade' | 'punktiert' | 'triole';
export const RISER_ARTEN: readonly RiserArt[] = ['verb', 'echo'];
export const RISER_CHARAKTERE: readonly Charakter[] = ['voll', 'eng', 'breit'];
export const RISER_GEFUEHLE: readonly Gefuehl[] = ['gerade', 'punktiert', 'triole'];
/** Grid values of the Reverse Echo; a quarter is one beat. */
export const RISER_RASTER = ['1/2', '1/4', '1/8', '1/16', '1/32', '1/64'] as const;
export type Raster = typeof RISER_RASTER[number];

export interface RiserEinstellung {
  art: RiserArt;
  menge: number;                // 0..1, the one main knob
  charakter: Charakter;
  bewegung: boolean;            // Pre-Verb: tremolo towards the word; Reverse Echo: ping-pong
  raster: Raster;
  gefuehl: Gefuehl;
  mix: number;                  // 0..1, the riser gain
}

export const RISER_VORGABE: RiserEinstellung = { art: 'verb', menge: 0.5, charakter: 'voll', bewegung: false, raster: '1/16', gefuehl: 'gerade', mix: 0.7 };

/** A slice under 20 ms gets no riser (960 frames at 48 kHz). */
export const RISER_MIN_FRAMES = 960;
export const EINBLENDE_FRAMES = 240;       // 5 ms fade-in at the riser start
export const AUSBLENDE_FRAMES = 96;        // 2 ms fade-out at its end, the word onset
export const RISER_SR = 48000;

export class RiserFehler extends Error {
  readonly code: number; readonly grund: string; readonly text: string;
  constructor(code: number, grund: string, text: string) { super(`${grund}: ${text}`); this.code = code; this.grund = grund; this.text = text; }
}

/** Pre-Verb length in seconds: 0.5 + 4.5 * x^1.3. */
export const verbLaengeS = (menge: number): number => 0.5 + 4.5 * menge ** 1.3;

/** The hall of a Pre-Verb from the one knob: decay = length, size 40..200 ms, damping 12 kHz down to 4 kHz, wet only (mix 1). */
export function hallAusMenge(menge: number): PreverbHall {
  return { decay_s: verbLaengeS(menge), groesse_ms: 40 + 160 * menge, highcut_hz: 12000 * (1 / 3) ** menge, mix: 1 };
}

const arg = (text: string): RiserFehler => new RiserFehler(400, 'argument_ungueltig', text);
/** The keys of a complete settings object. */
export const RISER_SCHLUESSEL: readonly string[] = ['art', 'menge', 'charakter', 'bewegung', 'raster', 'gefuehl', 'mix'];
const zahl01 = (v: unknown, name: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) throw arg(`${name}: a number from 0 to 1 expected`);
  return v;
};
const aus = <T extends string>(v: unknown, liste: readonly T[], name: string): T => {
  if (typeof v !== 'string' || !(liste as readonly string[]).includes(v)) throw arg(`${name}: one of ${liste.join(', ')} expected`);
  return v as T;
};

/** A complete settings object, every key present and in range. Unknown keys are refused. */
export function pruefeEinstellung(x: unknown): RiserEinstellung {
  if (x === null || typeof x !== 'object' || Array.isArray(x)) throw arg('einstellung: an object expected');
  const o = x as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!RISER_SCHLUESSEL.includes(k)) throw arg(`einstellung: unknown key ${k} (${RISER_SCHLUESSEL.join(', ')})`);
  for (const k of RISER_SCHLUESSEL) if (!(k in o)) throw arg(`einstellung: ${k} is missing`);
  if (typeof o.bewegung !== 'boolean') throw arg('bewegung: true or false expected');
  return {
    art: aus(o.art, RISER_ARTEN, 'art'), menge: zahl01(o.menge, 'menge'), charakter: aus(o.charakter, RISER_CHARAKTERE, 'charakter'),
    bewegung: o.bewegung, raster: aus(o.raster, RISER_RASTER, 'raster'), gefuehl: aus(o.gefuehl, RISER_GEFUEHLE, 'gefuehl'), mix: zahl01(o.mix, 'mix'),
  };
}

/** Reverse Echo repeats: round(2 + 12 x), 2 to 14. */
export const echoWiederholungen = (menge: number): number => Math.round(2 + 12 * menge);

/** One grid step in beats (a quarter is one beat): 1/2 is 2, 1/64 is 0.0625; dotted times 1.5, triplet times 2/3. */
export function rasterBeats(raster: Raster, gefuehl: Gefuehl): number {
  const basis = 4 / Number(raster.slice(2));
  return gefuehl === 'punktiert' ? basis * 1.5 : gefuehl === 'triole' ? basis * 2 / 3 : basis;
}

/** The length of a Reverse Echo riser in beats: N steps of the grid. */
export const echoLaengeBeats = (e: RiserEinstellung): number => echoWiederholungen(e.menge) * rasterBeats(e.raster, e.gefuehl);
