// `if_fader_db` on a strip write (POST /maschine/kanal, spur_aendern of POST /seq/befehle): the level is written only while the strip still holds
// that one. A console reads the level and writes it tens of milliseconds apart, and a change of the page or the agent that is being written then
// would be overwritten; judged here, when the write's turn in the queue comes, it cannot. The other fields of the request are written either way.
import { ab } from './commands_helpers.ts';

const SAME_DB = 0.05;   // a console rounds a level to 0.01 dB

/** `a` without `if_fader_db`, and without `fader_db` when `held` is another level by now: then `moved` names what the strip holds. */
export function keepIfHeld(a: Record<string, unknown>, held: number): { rest: Record<string, unknown>; moved?: { fader_db: number } } {
  const { if_fader_db: expected, ...rest } = a;
  if (expected === undefined) return { rest };
  if (typeof expected !== 'number' || !Number.isFinite(expected) || rest.fader_db === undefined) {
    ab('argument_ungueltig', 'if_fader_db: a level in dB, only together with fader_db');
  }
  if (Math.abs(held - (expected as number)) <= SAME_DB) return { rest };
  const { fader_db: _dropped, ...others } = rest;
  return { rest: others, moved: { fader_db: held } };
}
