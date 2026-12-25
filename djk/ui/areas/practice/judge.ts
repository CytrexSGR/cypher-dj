// Practice room, the measuring: how close to the one a low end came back and how clean a swap was. Pure: no clock, no I/O. A change is the low end of
// one of the two practice places opening or closing, with the core beat of the change; `latency` (beats) is the way from the core to his ear.
export type Exercise = 'one' | 'swap';
export type Side = 'a' | 'b';
export type Low = Record<Side, boolean>;   // true: the low end of that place is open
export interface LowChange { beat: number; who: Side; open: boolean }
export interface Round { kind: Exercise; one: number; old: Side; tol: number; latency: number; bpm: number }
export interface Verdict { clean: boolean | null; sentence: string }   // clean null: this was no try, nothing is counted

export const REACH = 2;   // beats around the one in which a key belongs to it
const HOLDS = 3;          // clean tries (or misses) in a row that move the level
const LEVELS = 3;

export const TOO_EARLY: Record<Exercise, string> = {
  one: 'Too early. Take the bass out again and wait for your one.',
  swap: 'Too early. Swap back and wait for your one.',
};

export const expectedLow = (kind: Exercise, old: Side): Low => (kind === 'one' ? { a: false, b: false } : { a: old === 'a', b: old === 'b' });

const cap = (s: string): string => s[0]!.toUpperCase() + s.slice(1);
function amount(beats: number): string {
  const x = Math.abs(beats);
  if (x < 0.375) return 'a moment';
  if (x < 0.75) return 'half a beat';
  if (x < 1.5) return 'a beat';
  return `${Math.round(x)} beats`;
}
function timing(e: number, bpm: number): string {
  const word = e < 0 ? 'early' : 'late';
  if (Math.abs(e) < 0.375) return `A touch ${word} (${Math.round(Math.abs(e) * 60000 / bpm)} ms).`;
  return `${cap(amount(e))} ${word}.`;
}

/** `start` is the low end of both places when the round began, `changes` everything since, in the order it happened. */
export function judge(r: Round, start: Low, changes: readonly LowChange[]): Verdict {
  const keys: { who: Side; to: boolean }[] = r.kind === 'one' ? [{ who: 'a', to: true }]
    : [{ who: r.old, to: false }, { who: r.old === 'a' ? 'b' : 'a', to: true }];
  const now = { ...start };
  const came: Partial<Record<Side, number>> = {};   // when each place last got where it has to be, in beats from the one
  for (const c of changes) {
    const e = c.beat - r.latency - r.one;
    if (e > REACH) break;
    if (now[c.who] === c.open) continue;
    now[c.who] = c.open;
    came[c.who] = e;
  }
  const off = keys.map((k) => (now[k.who] === k.to ? came[k.who] : undefined));
  if (off.every((e) => e === undefined)) return { clean: null, sentence: '' };
  if (off.every((e) => e === undefined || e < -REACH)) return { clean: null, sentence: TOO_EARLY[r.kind] };
  const [first, second] = off;
  let fault: string | null = null;
  if (r.kind === 'swap' && first === undefined) fault = 'Two basses: the old one stayed in.';
  else if (r.kind === 'swap' && second === undefined) fault = 'No bass: the new one never came.';
  else if (r.kind === 'swap' && Math.abs(first! - second!) > r.tol) {
    const gap = first! - second!;   // the old one left after the new one came: two basses
    fault = gap > 0 ? `Two basses for ${amount(gap)}.` : `${cap(amount(gap))} without any bass.`;
  } else {
    const e = r.kind === 'swap' ? (first! + second!) / 2 : first!;
    if (off.some((x) => Math.abs(x!) > r.tol)) fault = timing(e, r.bpm);
  }
  return fault === null ? { clean: true, sentence: 'Sits.' } : { clean: false, sentence: fault };
}

export interface LevelState { level: number; ok: number; bad: number }
/** Three in a row move the level, one step; a try that was none changes nothing. */
export function nextLevel(s: LevelState, clean: boolean | null): LevelState {
  if (clean === null) return s;
  const ok = clean ? s.ok + 1 : 0, bad = clean ? 0 : s.bad + 1;
  if (ok >= HOLDS) return { level: Math.min(LEVELS, s.level + 1), ok: 0, bad: 0 };
  if (bad >= HOLDS) return { level: Math.max(1, s.level - 1), ok: 0, bad: 0 };
  return { level: s.level, ok, bad };
}
