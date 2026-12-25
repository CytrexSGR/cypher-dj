// The run: an arrangement of named parts over all places ("A 2x, break 1x, B 3x" or "2x1 1x2 1x3 1x1"). This file is pure: the line of text, the shape of a
// part and the moves a part becomes. The running of it is run.ts.
import { pultPlaceNumbers } from '../../../contract/pult.ts';
import { ALLE_STROEME } from '../../../contract/streams.ts';
import type { Fahrt } from '../../track.ts';

export const MAX_ENTRIES = 64;
export const MAX_TIMES = 32;
export const MAX_BARS = 64;
export const MAX_PARTS = 32;
/** Bars of one time of a part that says nothing about its length. */
export const DEFAULT_BARS = 8;

/** A knob move inside a part; `ab` = the bar of the entry it begins on (1 = its first), the rest as in an automation track. */
export interface RunMove { ziel: string; nach: number; ab?: number; takte?: number; von?: number; form?: 'linear' | 's' }
export interface RunPart {
  bars?: number;
  /** place number -> pattern of its groove machine (0 = stop); a place not named is left as it is */
  machines?: Record<string, number>;
  /** stream number -> pattern text ('silence' stops it); a stream not named is left as it is */
  streams?: Record<string, string>;
  moves?: RunMove[];
}
export interface RunEntry { part: string; times: number; bars?: number }
export type RunEnd = 'hold' | 'stop' | 'first';
export interface RunPlan { v: 1; entries: RunEntry[]; parts: Record<string, RunPart>; end: RunEnd }

export const emptyPlan = (): RunPlan => ({ v: 1, entries: [], parts: {}, end: 'hold' });

const END_WORDS: Record<string, RunEnd> = { hold: 'hold', stop: 'stop', loop: 'first' };
const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,15}$/;
const NUMBERED = /^(?:[1-9]|1[0-6])$/;
const COUNT = /^(?:(\d{1,3})x|x(\d{1,3}))$/i;
const TOKEN = /^(?:(\d{1,3})x)?([A-Za-z][A-Za-z0-9_-]{0,15}|\d{1,3})(?::(\d{1,3}))?$/;

/** A part named by a number is pattern N of every groove machine that has it; it needs no definition. */
export const isNumbered = (name: string): boolean => NUMBERED.test(name);
export const isPartName = (name: string): boolean => NAME.test(name) && !/^x\d+$/i.test(name) && !(name.toLowerCase() in END_WORDS);

/** "A 2x, break 1x, B:16 3x, stop" or "2x1 1x2 1x3 1x1". The count stands before or after its part, ":n" is the bars of one time, a last word
 *  stop | hold | loop says how it ends (absent: `end` is not returned and stays as it was). */
export function parseLine(text: string): { entries: RunEntry[]; end?: RunEnd } | { error: string } {
  const entries: RunEntry[] = [];
  let end: RunEnd | undefined;
  for (const segment of String(text).split(/[,;|>]+/)) {
    let pending: number | undefined, open: RunEntry | null = null;   // open: the last part of this segment that has no count yet
    for (const token of segment.trim().split(/\s+/).filter(Boolean)) {
      if (end !== undefined) return { error: `nothing may follow the end word (${token})` };
      const word = END_WORDS[token.toLowerCase()];
      if (word) { end = word; continue; }
      const count = COUNT.exec(token);
      if (count) {
        const n = Number(count[1] ?? count[2]);
        if (n < 1 || n > MAX_TIMES) return { error: `${token}: a count is 1..${MAX_TIMES}` };
        if (open) { open.times = n; open = null; } else if (pending === undefined) pending = n;
        else return { error: `${token}: two counts in a row` };
        continue;
      }
      const m = TOKEN.exec(token);
      if (!m) return { error: `"${token}" is neither a part nor a count` };
      const [, prefix, name, bars] = m;
      if (/^\d+$/.test(name) ? !isNumbered(name) : !isPartName(name)) return { error: `"${name}": a part is a name (A, break) or a pattern number 1..16` };
      if (prefix !== undefined && pending !== undefined) return { error: `${token}: two counts for one part` };
      const times = prefix !== undefined ? Number(prefix) : pending;
      if (times !== undefined && (times < 1 || times > MAX_TIMES)) return { error: `${token}: a count is 1..${MAX_TIMES}` };
      if (bars !== undefined && (Number(bars) < 1 || Number(bars) > MAX_BARS)) return { error: `${token}: bars are 1..${MAX_BARS}` };
      const entry: RunEntry = { part: name, times: times ?? 1, ...(bars !== undefined ? { bars: Number(bars) } : {}) };
      entries.push(entry);
      open = times === undefined ? entry : null;
      pending = undefined;
    }
    if (pending !== undefined) return { error: `a count without a part (${pending}x)` };
  }
  if (entries.length > MAX_ENTRIES) return { error: `at most ${MAX_ENTRIES} entries` };
  return { entries, ...(end ? { end } : {}) };
}

export function formatLine(plan: Pick<RunPlan, 'entries' | 'end'>): string {
  const bars = (e: RunEntry) => (e.bars ? `:${e.bars}` : '');
  const numbers = plan.entries.every((e) => isNumbered(e.part));
  const items = plan.entries.map((e) => (isNumbered(e.part) ? `${e.times}x${e.part}${bars(e)}` : `${e.part}${bars(e)} ${e.times}x`));
  const tail = plan.end === 'hold' ? [] : [plan.end === 'first' ? 'loop' : 'stop'];
  return [...items, ...(items.length ? tail : [])].join(numbers ? ' ' : ', ');
}

const isInt = (x: unknown, min: number, max: number): boolean => typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max;
const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const PLACES = new Set(pultPlaceNumbers.map(String));
const STREAMS = new Set((ALLE_STROEME as readonly number[]).map(String));

/** The shape of a part; whether its moves and patterns can run is asked like for an automation track (run.ts). */
export function checkPart(name: string, x: unknown): { part: RunPart } | { error: string } {
  const at = `parts.${name}`;
  if (!isPartName(name)) return { error: `${at}: a name of letters, digits, - or _ that begins with a letter (not stop, hold, loop)` };
  if (!isObject(x)) return { error: `${at}: object {bars?, machines?, streams?, moves?} expected` };
  const other = Object.keys(x).find((k) => !['bars', 'machines', 'streams', 'moves'].includes(k));
  if (other) return { error: `${at}.${other}: unknown field` };
  if (x.bars !== undefined && !isInt(x.bars, 1, MAX_BARS)) return { error: `${at}.bars: 1..${MAX_BARS}` };
  if (x.machines !== undefined) {
    if (!isObject(x.machines)) return { error: `${at}.machines: {place number: pattern 0..16}` };
    for (const [k, v] of Object.entries(x.machines)) if (!PLACES.has(k) || !isInt(v, 0, 16)) return { error: `${at}.machines.${k}: place number with pattern 0..16` };
  }
  if (x.streams !== undefined) {
    if (!isObject(x.streams)) return { error: `${at}.streams: {stream number: pattern text}` };
    for (const [k, v] of Object.entries(x.streams)) {
      if (!STREAMS.has(k) || typeof v !== 'string' || !v.trim() || v.length > 20000) return { error: `${at}.streams.${k}: stream number with a pattern text` };
    }
  }
  if (x.moves !== undefined) {
    if (!Array.isArray(x.moves) || x.moves.length > 32) return { error: `${at}.moves: a list of at most 32 moves` };
    for (const [i, m] of x.moves.entries()) {
      if (!isObject(m) || typeof m.ziel !== 'string' || typeof m.nach !== 'number' || !Number.isFinite(m.nach)) return { error: `${at}.moves[${i}]: {ziel, nach, ab?, takte?}` };
      if (m.ziel.startsWith('strom:') || m.ziel.endsWith('/muster')) return { error: `${at}.moves[${i}].ziel: patterns go into streams and machines, moves turn knobs` };
      if (m.ab !== undefined && !isInt(m.ab, 1, 256)) return { error: `${at}.moves[${i}].ab: bar of the part, 1..256` };
    }
  }
  return { part: x as unknown as RunPart };
}

/** The moves of a part as they go into an automation track anchored at its first bar (all of them: what lies behind the end is cut by the caller). */
export function movesOf(part: RunPart): Fahrt[] {
  return [
    ...Object.entries(part.machines ?? {}).map(([place, pattern]): Fahrt => ({ ziel: `maschine/${place}/muster`, ab_takt: 1, nach: pattern })),
    ...Object.entries(part.streams ?? {}).map(([stream, text]): Fahrt => ({ ziel: `strom:${stream}`, ab_takt: 1, muster: text })),
    ...(part.moves ?? []).map(({ ab, ...m }): Fahrt => ({ ...m, ab_takt: ab ?? 1 })),
  ];
}

/** A few words about a part for the chip's help line. */
export function partWords(part: RunPart): string {
  const places = Object.entries(part.machines ?? {}).map(([p, m]) => `place ${p} ${m === 0 ? 'stops' : `pattern ${m}`}`);
  const streams = Object.keys(part.streams ?? {});
  const moves = (part.moves ?? []).length;
  return [...places, ...(streams.length ? [`stream ${streams.join(', ')}`] : []), ...(moves ? [`${moves} knob move${moves === 1 ? '' : 's'}`] : []),
    ...(part.bars ? [`${part.bars} bars`] : [])].join(' · ');
}
