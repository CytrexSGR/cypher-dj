// Build Up on the page: what the page server says per chain slot (`build_run`, and `build_runs` of the start frame, see areas/live/build_run.ts), and
// what the Fire key, the chip and the head line show of it at a beat. No DOM. Bars are the bars of four beats the device counts.
import { pultContainerPfad, pultPlaceIds } from './pult.js';
import { chainSlotOf } from './chain_names.js';

const BAR = 4;
const DROP_BEATS = 1;   // "DROP" stands this long after the drop
const LAG_BEATS = 1;    // the server may report a drop this far before the page's clock is there
const runs = new Map();    // slot -> run of the server
const drops = new Map();   // slot -> the last run that dropped: { start_beat, drop_beat, dropped }
const said = new Map();    // slot -> the head line its last new run got
const listeners = new Set();
const tell = (slot) => { for (const f of listeners) f(slot); };

export function buildsFromStand(map) {
  const known = [...runs.keys(), ...drops.keys()];
  runs.clear();
  drops.clear();
  for (const [slot, run] of Object.entries(map ?? {})) runs.set(slot, run);
  for (const slot of new Set([...known, ...runs.keys()])) tell(slot);
}

/** One `build_run` event. Returns {slot, run} when Fire started a new run (the head line says it), else null. */
export function buildEvent(f) {
  const slot = String(f.slot);
  if (f.run) { runs.set(slot, f.run); drops.delete(slot); }
  else {
    const start = runs.get(slot)?.start_beat;
    runs.delete(slot);
    if (Number.isFinite(f.dropped_at)) drops.set(slot, { start_beat: start, drop_beat: f.dropped_at, dropped: true }); else drops.delete(slot);
  }
  tell(slot);
  return f.run && f.fired ? { slot, run: f.run } : null;
}

/** Feeds one `build_run` event and says what the head line gets: the announcement of a new run; '' to take it back once that drop no longer holds (only
 *  while it still stands there, `shown`); else null, the line stays. `bar(beat)` is the bar number the head counts. */
export function headNews(f, shown, bar) {
  const slot = String(f.slot), before = runs.get(slot)?.drop_beat;
  const fresh = buildEvent(f);
  if (fresh) {
    const line = headLine(slot, bar(fresh.run.drop_beat));
    said.set(slot, line);
    return line;
  }
  const now = f.run ? f.run.drop_beat : f.dropped_at;
  return before !== undefined && now !== before && shown === said.get(slot) ? '' : null;
}

/** What is known of the slot: the run, or the one that dropped, or null. */
export const buildOf = (slot) => runs.get(slot) ?? drops.get(slot) ?? null;

// the page's clock stands before a drop by more than a late report explains: it jumped back
const stale = (state, beat) => state.dropped && state.drop_beat - beat > LAG_BEATS;

/** `f(slot)` after every change of a slot; the answer removes it. */
export function watchBuild(f) {
  listeners.add(f);
  return () => listeners.delete(f);
}

const whole = (x) => Math.ceil(x - 0.02);   // a clock that is a hair late does not show one more
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 'S'}`;

/** The key at `beat`: { phase: 'idle'|'waiting'|'building'|'drop', main, sub, fill 0..1 }. Idle has no words of its own (the key keeps its label). */
export function keyView(state, beat) {
  const idle = { phase: 'idle', main: '', sub: '', fill: 0 };
  if (!state || !Number.isFinite(beat)) return idle;
  const { start_beat: start, drop_beat: drop } = state;
  if (beat >= drop) return beat < drop + DROP_BEATS ? { phase: 'drop', main: 'DROP', sub: '', fill: 1 } : idle;
  if (start === undefined || stale(state, beat)) return idle;   // only the drop is known, and the clock stands before it
  if (beat < start) return { phase: 'waiting', main: 'ON THE ONE', sub: plural(Math.max(1, whole(start - beat)), 'BEAT'), fill: 0 };
  const rest = drop - beat, fill = Math.min(1, Math.max(0, (beat - start) / (drop - start)));
  const last = Math.max(1, whole(rest)), beats = `BEAT${last === 1 ? '' : 'S'}`;
  if (rest <= BAR + 0.02) return { phase: 'building', main: String(last), sub: state.next ? `${beats}, THEN THE NEXT BUILD` : `${beats} TO THE DROP`, fill };
  return { phase: 'building', main: `DROP IN ${plural(Math.ceil(rest / BAR - 0.005), 'BAR')}`, sub: '', fill };
}

/** The chip at `beat`: { phase, bars (still to come), fill }, or null when nothing waits or runs. */
export function chipView(state, beat) {
  if (!state || state.start_beat === undefined || !Number.isFinite(beat) || beat >= state.drop_beat || stale(state, beat)) return null;
  const { start_beat: start, drop_beat: drop } = state;
  return { phase: beat < start ? 'waiting' : 'building', bars: Math.max(1, Math.ceil((drop - Math.max(beat, start)) / BAR - 0.005)),
    fill: Math.min(1, Math.max(0, (beat - start) / (drop - start))) };
}

/** The idle text under FIRE for the chosen length option ("8" -> "8 BARS"). */
export const lengthText = (option) => (option === undefined ? '' : plural(Number(option), 'BAR'));

/** The head line of a new run; `bar` is the bar number the head counts. */
export function headLine(slot, bar) {
  const strip = chainSlotOf(slot)?.strip ?? slot, i = pultContainerPfad.indexOf(strip);
  const where = strip === 'master' ? 'the master' : strip.startsWith('loops/') ? 'the loop player' : i >= 0 ? pultPlaceIds[i] : strip;
  return `Build Up on ${where}: drop at bar ${bar}`;
}
