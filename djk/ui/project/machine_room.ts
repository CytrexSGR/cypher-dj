// Room and duck on the strips of a groove machine (INTERFACES 20.42).
// REV is a send from a track into the machine's hall: a return that the machine group owns (as its DELAY return) with the Cypher Hall switched on and
// one EQ stage behind it for the low cut. It is made with the first use. One hall per machine: the core lets a track of a DJ channel send only into
// returns of that channel.
// DUCK is a compressor stage at the end of a track's chain whose detector listens to the input of the key track of the same machine (the row `sc`):
// that is before the key's strip, so muting or fading the key keeps the pumping, and changing the key is a control. The amount is the stage mix.
// `Insert.duck` marks the stage: 'sync' = the release follows the tempo, 'free' = the release the machine holds. The stage is on exactly while the
// amount is above 0 and the key is another track.
import { alleInserts, FADER_MIN, HALL_VORGABE, type Gruppe, type Insert, type Maschine, type Projekt, type Return, type Spur } from './model.ts';

export const DUCK_WERTE = { schwelle: -30, ratio: 20, knie: 6, attack: 2, makeup: 0, schp: 0 } as const;
export const DUCK_RELEASE_MIN = 20, DUCK_RELEASE_MAX = 600;
export const REV_DECAY_MIN = 0.2, REV_DECAY_MAX = 12, REV_LOWCUT_MIN = 20, REV_LOWCUT_MAX = 1000, REV_HIGHCUT_MIN = 1000, REV_HIGHCUT_MAX = 16000;
export const REV_DEFAULT = { decay: 2, lowcut: 200, highcut: 6000 } as const;

/** The release of DUCK when it follows the tempo: a time constant of an eighth of a beat, so the ducked sound swells back over the beat. */
export const duckReleaseMs = (bpm: number): number => Math.min(1000, Math.max(10, Math.round(7500 / bpm)));

// --- the hall -------------------------------------------------------------------------------------------------------------------------------

// the Hall fields of a return are 0..1; these are the laws of the core (arr_returns.cpp arr_hall_einstellung)
export const hallDecayValue = (s: number): number => Math.log(s / 0.1) / Math.log(300);
export const hallDecayS = (x: number): number => Math.round(10 * 300 ** x) / 100;
export const hallHighValue = (hz: number): number => Math.log(hz / 1000) / Math.log(22);
export const hallHighHz = (x: number): number => Math.round(1000 * 22 ** x);
export const revHall = (): Record<string, number | boolean> => ({ ...HALL_VORGABE, tief: 0.5,
  decay: hallDecayValue(REV_DEFAULT.decay), highcut: hallHighValue(REV_DEFAULT.highcut) });
export const lowCutValues = (hz: number): Record<string, number> => ({ 'b1/an': 1, 'b1/typ': 3, 'b1/freq': hz, 'b1/q': 0.707 });

/** The hall of the machine: owned by its group in a live container, the return `REV` in a workbench module. */
export function hallReturn(p: Projekt, g: Gruppe): Return | undefined {
  return (p.returns ?? []).find((r) => r.hall.an && !r.loopdeck && !r.strudel && (p.live ? r.gruppe === g.id : r.name === 'REV'));
}
export const lowCutStage = (r: Return | undefined): Insert | undefined => r?.inserts?.find((i) => i.art === 'eq');

// --- the duck -------------------------------------------------------------------------------------------------------------------------------

export const duckStage = (s: { inserts?: Insert[] }): Insert | undefined => s.inserts?.find((i) => i.duck !== undefined);
const graphOf = (s: Spur): string => (s.geraet?.art === 'intern' ? (s.geraet as { graph?: string }).graph ?? '' : '');
/** The kick track of a machine: an instrument or sound with `kick` in its name, else the first drum machine, else the first track. */
export const kickTrack = (tracks: readonly Spur[]): Spur | undefined =>
  tracks.find((s) => graphOf(s).includes('kick')) ?? tracks.find((s) => /^drums?-/.test(graphOf(s))) ?? tracks[0];
/** The key track of the machine: the chosen one while it is there, else the kick track. */
export const duckKey = (m: Maschine, tracks: readonly Spur[]): Spur | undefined => tracks.find((s) => s.id === m.duck?.from) ?? kickTrack(tracks);

/** Brings every duck stage of the machine `g` of the draft `p` in line with its settings: key, on or off, release. */
export function rekeyDuck(p: Projekt, g: Gruppe): void {
  const tracks = p.spuren.filter((s) => s.ausgang?.id === g.id);
  const m = g.maschine!, key = duckKey(m, tracks);
  for (const s of tracks) {
    const i = duckStage(s);
    if (!i) continue;
    const on = (i.werte.mix ?? 0) > 0 && key !== undefined && key !== s;
    if (on) { i.sc = key.nr; delete i.key; } else delete i.sc;
    i.an = on;
    i.duck = m.duck?.release === undefined ? 'sync' : 'free';
    i.werte.release = m.duck?.release ?? duckReleaseMs(p.tempo_bpm);
  }
}

// --- what a machine hands on (+ MACHINE into the arrangement) ---------------------------------------------------------------------------------

/** REV and DUCK of a machine as values: per track in machine order. Absent where the machine has none. */
export interface MachineRoom {
  rev?: { level_db: number; decay: number; lowcut: number; highcut: number; sends: number[] };
  duck?: { amounts: number[]; key: number; release?: number; keyMuted?: true };   // key: index of the key track
}
export function machineRoom(p: Projekt, g: Gruppe): MachineRoom {
  const tracks = p.spuren.filter((s) => s.ausgang?.id === g.id);
  const out: MachineRoom = {};
  const hall = hallReturn(p, g);
  if (hall) {
    const sends = tracks.map((s) => (s.sends ?? []).find((x) => x.id === hall.id)?.db ?? FADER_MIN);
    if (sends.some((db) => db > FADER_MIN)) {
      out.rev = { level_db: hall.fader_db, decay: hallDecayS(hall.hall.decay), highcut: hallHighHz(hall.hall.highcut),
        lowcut: lowCutStage(hall)?.werte['b1/freq'] ?? REV_DEFAULT.lowcut, sends };
    }
  }
  const amounts = tracks.map((s) => duckStage(s)?.werte.mix ?? 0);
  const key = duckKey(g.maschine!, tracks);
  if (key && amounts.some((x) => x > 0)) {
    const release = g.maschine!.duck?.release;
    out.duck = { amounts, key: tracks.indexOf(key), ...(release === undefined ? {} : { release }), ...(key.mute ? { keyMuted: true as const } : {}) };
  }
  return out;
}

export const hasSyncDuck = (p: Projekt): boolean => alleInserts(p).some((x) => x.insert.duck === 'sync');
/** After a tempo change: the releases that follow the tempo. */
export function duckTempo(p: Projekt): void {
  for (const { insert } of alleInserts(p)) if (insert.duck === 'sync') insert.werte.release = duckReleaseMs(p.tempo_bpm);
}
