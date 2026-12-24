// The mixer of a track in a loop set (pure): the values of its strip as GET /loopdeck/stand shows them, without the effect slot. `mixer` is optional in
// set.json: a set saved before it existed leaves the mixer of the player as it is.
import { EQ_BAENDER, EQ_MAX, EQ_MIN, FADER_MAX, FADER_MIN, FX_NUMMERN, LOOP_SEND_MAX } from '../../project/model.ts';
import type { DeckSpur } from './loop_view.ts';

const FIELDS = ['fader_db', 'mute', 'filter', 'eq', 'kill', 'fx'] as const;
const SENDS = ['hall', 'delay'] as const;
export type SetMixer = Pick<DeckSpur, (typeof FIELDS)[number] | 'send'>;

export const mixerOf = (s: DeckSpur): SetMixer =>
  ({ fader_db: s.fader_db, mute: s.mute, filter: s.filter, eq: { ...s.eq }, kill: { ...s.kill }, fx: { ...s.fx }, send: { ...s.send } });

const inRange = (min: number, max: number) => (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const isFlag = (v: unknown): boolean => typeof v === 'boolean';
const each = (x: unknown, keys: readonly string[], ok: (v: unknown) => boolean): boolean =>
  x !== null && typeof x === 'object' && keys.every((k) => ok((x as Record<string, unknown>)[k]));

/** The mixer of a set.json entry, or null when a value is missing or out of its range (the file may have been edited by hand). */
export function readMixer(x: unknown): SetMixer | null {
  if (x === null || typeof x !== 'object') return null;
  const m = x as SetMixer;
  const ok = inRange(FADER_MIN, FADER_MAX)(m.fader_db) && isFlag(m.mute) && inRange(-1, 1)(m.filter) && each(m.eq, EQ_BAENDER, inRange(EQ_MIN, EQ_MAX))
    && each(m.kill, EQ_BAENDER, isFlag) && each(m.fx, FX_NUMMERN.map(String), isFlag) && each(m.send, SENDS, inRange(FADER_MIN, LOOP_SEND_MAX));
  return ok ? mixerOf(m as DeckSpur) : null;
}

/** The commands that bring a track from its mixer to the one of the set: only what differs, [] when nothing does. */
export function mixerCommands(spurId: string, now: SetMixer, want: SetMixer): unknown[] {
  const differs = (k: keyof SetMixer): boolean => JSON.stringify(now[k]) !== JSON.stringify(want[k]);
  const fields = Object.fromEntries(FIELDS.filter(differs).map((k) => [k, want[k]]));
  return [...(Object.keys(fields).length ? [{ befehl: 'spur_aendern', spur_id: spurId, ...fields }] : []),
    ...SENDS.filter((k) => now.send[k] !== want.send[k]).map((ziel) => ({ befehl: 'loopdeck_send', spur_id: spurId, ziel, db: want.send[ziel] }))];
}
