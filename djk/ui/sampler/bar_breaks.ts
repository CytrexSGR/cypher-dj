// The factory breaks: two bar drum loops for a break track. `djk/starter/takt/breaks/` holds the audio files and `breaks.json`
// ({schema: 1, breaks: [{file, name, bpm, bars, slices, genre, part, feel}]}); a new break is a new file and a new entry, no code.
// The factory reference of a break is `breaks/<file>`. The list is read on every call, so a new file counts at once.
import fs from 'node:fs';
import path from 'node:path';
import { factoryFolder } from './bar_kits.ts';

/** The folder of the breaks inside the factory folder, and the first half of their factory reference. */
export const BREAKS_FOLDER = 'breaks';
export type FactoryBreak = { file: string; name: string; bpm: number; bars: number; slices: number; genre: string; part: string; feel: string };
export type BreakLog = (x: Record<string, unknown>) => void;
const FILE = /^[a-z0-9][a-z0-9-]{0,31}\.flac$/;
const NAME_MAX = 24;
const stderr: BreakLog = (x) => console.error(JSON.stringify(x));

export const breakRef = (b: Pick<FactoryBreak, 'file'>): string => `${BREAKS_FOLDER}/${b.file}`;
/** What a track and a picker row call a break: its name, with the part when another entry of `all` has the same name (A and its variation B). */
export const breakLabel = (b: FactoryBreak, all: readonly FactoryBreak[]): string =>
  (b.part && all.some((x) => x.file !== b.file && x.name === b.name) ? `${b.name} ${b.part}` : b.name);

const word = (v: unknown): string => (typeof v === 'string' ? v : '');
/** One entry of the list; null when a field a track needs is not usable (32 slices, or 16: what a break track takes). */
function entry(v: unknown): FactoryBreak | null {
  const e = v as Partial<Record<keyof FactoryBreak, unknown>> | null;
  if (!e || typeof e.file !== 'string' || !FILE.test(e.file) || typeof e.name !== 'string' || e.name.trim() === '' || e.name.length > NAME_MAX) return null;
  if (typeof e.bpm !== 'number' || !(e.bpm >= 30 && e.bpm <= 300) || (e.slices !== 16 && e.slices !== 32)) return null;
  return { file: e.file, name: e.name, bpm: e.bpm, bars: typeof e.bars === 'number' ? e.bars : 2, slices: e.slices, genre: word(e.genre), part: word(e.part), feel: word(e.feel) };
}

/** The breaks of a factory folder in the order of the list. An entry that is not usable or whose file is missing is left out; a list that is
 *  broken gives an empty one and a log line; a folder without a list has no breaks. */
export function factoryBreaks(folder: string = factoryFolder(), log: BreakLog = stderr): FactoryBreak[] {
  const dir = path.join(folder, BREAKS_FOLDER), file = path.join(dir, 'breaks.json');
  let list: unknown[];
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { schema?: unknown; breaks?: unknown } | null;
    if (j?.schema !== 1 || !Array.isArray(j.breaks)) throw new Error('{"schema": 1, "breaks": [...]} expected');
    list = j.breaks;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') log({ ereignis: 'takt_breaks_kaputt', datei: file, text: String((e as Error).message) });
    return [];
  }
  const seen = new Set<string>(), out: FactoryBreak[] = [];
  for (const b of list.map(entry)) {
    if (!b || seen.has(b.file) || !fs.existsSync(path.join(dir, b.file))) continue;
    seen.add(b.file);
    out.push(b);
  }
  return out;
}
