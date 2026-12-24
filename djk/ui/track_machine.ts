// Groove machines as targets of an automation track (track.ts): `maschine/<place>/muster` launches pattern nach (1..16, 0 = stop) at its bar,
// `maschine/<place>/<unit>/<param>` turns a machine knob from that bar on. Pure: the shape of a move and its place on the beat axis. Whether the
// machine can do it is asked at the start (areas/spur/machine_moves.ts).
import { pultPlaceNumbers } from '../contract/pult.ts';
import type { Fahrt } from './track.ts';
import type { Kette } from './areas/live/machine_chain.ts';

const PLACE = `(${pultPlaceNumbers.join('|')})`;
export const MACHINE_START = new RegExp(`^maschine/${PLACE}/muster$`);
export const MACHINE_KNOB = new RegExp(`^maschine/${PLACE}/([1-9]|1[0-6])/([a-z][a-z0-9_]*)$`);
export const MACHINE_TARGET = new RegExp(`${MACHINE_START.source}|${MACHINE_KNOB.source}`);

/** A planned machine move; `teil` = its index in `fahrten` (-1: none, a scene restore), `ohne` = units a newer launch took out of a planned start.
 *  `einheit` (one unit only) and `kette` (a chain, muster = its first pattern) come from a scene restore, not from a track target. */
export type MachineStart = { art: 'start'; teil: number; platz: number; muster: number; ab_beat: number; ohne?: number[]; einheit?: number; kette?: number[] };
export type MachineKnob = { art: 'knob'; teil: number; platz: number; einheit: number; param: string; ab_beat: number; dauer_beats: number;
  nach: number; von?: number; form: 'linear' | 's' };
export type MachinePlan = MachineStart | MachineKnob;
/** A launch a track has handed to the core and that may still wait there (muster null = stop). Not saved: it lives for the lead of a launch.
 *  `before` = what the knobs this launch touches sounded at before it left, `kit` = the knobs it brings (the kit of the pattern it starts and the
 *  values that ride on the start; the page shows them at once). */
export type MachineSent = { platz: number; einheit: number; muster: number | null; ab_beat: number;
  before?: Record<string, number>; kit?: Record<string, number>;
  chains?: Kette[];   // the pattern chains this launch ended: they go on when it is taken back
  ahead?: string[] };   // knobs sent along with it: a silent unit has them already (taking the launch back writes the old value)

const unit = (x: unknown): boolean => typeof x === 'number' && x >= 0 && x <= 1;

/** null when the move is well formed, else the text of what is wrong. */
export function checkMachineMove(f: Fahrt): string | null {
  if (f.muster !== undefined || f.bezeichnung !== undefined) return 'a machine target takes no muster text and no bezeichnung';
  if (MACHINE_START.test(f.ziel)) {
    if (!(typeof f.nach === 'number' && Number.isInteger(f.nach) && f.nach >= 0 && f.nach <= 16)) return 'nach: pattern 1..16, 0 = stop';
    if (f.takte !== undefined && f.takte !== 0) return 'takte: a pattern launch is a point, no takte';
    if (f.von !== undefined || f.form !== undefined) return 'a pattern launch takes no von and no form';
    return null;
  }
  if (!unit(f.nach)) return 'nach: knob value 0..1';
  if (f.von !== undefined && !unit(f.von)) return 'von: knob value 0..1';
  if (f.takte !== undefined && !(typeof f.takte === 'number' && f.takte >= 0 && f.takte <= 64)) return 'takte: 0..64';
  if (f.form !== undefined && f.form !== 's' && f.form !== 'linear') return 'form: s or linear';
  return null;
}

export function planMachineMove(f: Fahrt, teil: number, ab_beat: number, dauer_beats: number): MachinePlan {
  const s = MACHINE_START.exec(f.ziel);
  if (s) return { art: 'start', teil, platz: Number(s[1]), muster: f.nach as number, ab_beat };
  const [, platz, einheit, param] = MACHINE_KNOB.exec(f.ziel)!;
  return { art: 'knob', teil, platz: Number(platz), einheit: Number(einheit), param, ab_beat, dauer_beats, nach: f.nach as number,
    ...(f.von !== undefined ? { von: f.von } : {}), form: f.form === 's' ? 's' : 'linear' };
}

/** The value of a knob move at `beat`; p runs 0..1 over its beats (a set is at its end at once). */
export function machineValueAt(m: MachineKnob, von: number, beat: number): { wert: number; fertig: boolean } {
  const p = m.dauer_beats > 0 ? Math.min(1, Math.max(0, (beat - m.ab_beat) / m.dauer_beats)) : 1;
  const k = m.form === 's' ? p * p * (3 - 2 * p) : p;
  return { wert: p >= 1 ? m.nach : Math.round((von + (m.nach - von) * k) * 1e6) / 1e6, fertig: p >= 1 };
}
