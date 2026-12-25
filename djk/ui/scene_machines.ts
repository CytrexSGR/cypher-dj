// Groove machines inside live scenes and session setups (szene.ts, setup.ts): what is stored per place and what a restore has to change. Pure.
// A stored machine is a box (the workbench module SAVE BOX writes: cells, devices, group settings, strips), plus what runs on its units and where the
// knobs stand. A restore copies that box through the same path as TO DECK. A scene without the field `machines` leaves the machines alone.
import { maschineAm } from './areas/live/machine_am.ts';
import { zaehlText } from './public/format_text.js';
import { ohneIds } from './project/machine_module.ts';
import { KANAL_NUR_LESEN, kanalStand, type KanalZiel } from './project/machine_channel.ts';
import { TYP_WORT } from './project/machine_arrangement.ts';
import { ownMachineName } from './project/machine_name.ts';
import { kanonisch, type Projekt } from './project/model.ts';
import type { PlaceNumber } from './project/model_types.ts';

/** One unit of a machine: the pattern that runs or waits to run (null = stopped), its chain, the knob values that sound. */
export interface UnitState { muster: number | null; kette?: number[]; werte: Record<string, number> }
export interface MachineState { units: UnitState[]; kette?: number[] }
export interface SavedMachine extends MachineState { gruppe_id: string; box: Projekt }
/** By place number. A place without a machine has no entry; null = a machine sat there and could not be stored (a restore leaves that place alone). */
export type SavedMachines = Record<string, SavedMachine | null>;

/** `einheit` absent = the whole machine; muster 0 = stop; with `kette`, muster is its first pattern. */
export interface Launch { einheit?: number; muster: number; kette?: number[] }

const EPS = 1e-4;
const same = (a: unknown, b: unknown): boolean => kanonisch(a ?? null) === kanonisch(b ?? null);
export const isRunning = (s: MachineState): boolean => s.units.some((u) => u.muster !== null);

// --- which machine lies there -----------------------------------------------------------------------------------------------------------------

export interface MachineImage {
  typ: string;
  build: string;                                  // type and instruments: what a cell write cannot change
  group: Record<string, unknown>;                 // the settings of the machine group
  cells: (Record<string, unknown> | null)[][];    // per unit, without ids
  ids: string[];                                  // the track ids of the units
}

/** The machine on `platz` of a live project (platz 1 of a box), in a form two projects can be compared in; null without a machine. */
export function machineImage(p: Projekt, platz: number): MachineImage | null {
  const e = maschineAm(p, platz as PlaceNumber);
  if (!e) return null;
  const devices = e.spuren.map((s) => { const g = (s.geraet ?? {}) as { art?: string; name?: string; graph?: string };
    return { art: g.art ?? null, name: g.name ?? null, graph: g.graph ?? null }; });
  return {
    typ: e.m.typ, build: kanonisch({ typ: e.m.typ, devices }),
    group: { raster: e.m.raster, swing: e.m.swing ?? null, perform: e.m.perform ?? null, laenge_steps: e.m.laenge_steps ?? null,
      ...(e.m.groove ? { groove: e.m.groove } : {}) },   // absent without one: a scene stored before GROOVE compares equal
    cells: e.spuren.map((s) => (s.mzellen ?? []).map((z) => (z ? ohneIds(z) : null))),
    ids: e.spuren.map((s) => s.id),
  };
}

export const sameContent = (a: MachineImage, b: MachineImage): boolean => a.build === b.build && same(a.group, b.group) && same(a.cells, b.cells);

/** The same machine with edits: the same instruments, and the same group or at least half of the stored patterns still where they were. */
export function sameMachine(saved: MachineImage, savedId: string, now: MachineImage, nowId: string): boolean {
  if (saved.build !== now.build) return false;
  if (savedId === nowId) return true;
  let cells = 0, kept = 0;
  saved.cells.forEach((unit, i) => unit.forEach((z, k) => { if (z) { cells++; if (same(z, now.cells[i]?.[k])) kept++; } }));
  return cells > 0 && 2 * kept >= cells;
}

/** The commands of POST /maschine/befehle that give the machine that lies there the stored settings and cells. */
export function contentCommands(saved: MachineImage, now: MachineImage): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  if (!same(saved.group, now.group))   // a groove that came after the scene was stored goes again
    out.push({ befehl: 'maschine_aendern', ...saved.group, ...('groove' in now.group && !('groove' in saved.group) ? { groove: null } : {}) });
  saved.cells.forEach((unit, i) => unit.forEach((z, k) => {
    if (!same(z, now.cells[i]?.[k])) out.push({ befehl: 'maschine_zelle_setzen', spur_id: now.ids[i], slot: k + 1, zelle: z });
  }));
  return out;
}

/** The fields of POST /maschine/kanal per strip (units and master) that differ from the stored ones. */
export function stripChanges(box: Projekt, live: Projekt, platz: number): { ziel: KanalZiel; felder: Record<string, unknown> }[] {
  const units = maschineAm(live, platz as PlaceNumber)?.spuren.length ?? 0;
  const targets: KanalZiel[] = [...Array.from({ length: units }, (_, i) => i + 1), 'master'];
  return targets.flatMap((ziel) => {
    const want = kanalStand(box, 1, ziel) as unknown as Record<string, unknown>;
    const has = kanalStand(live, platz as PlaceNumber, ziel) as unknown as Record<string, unknown>;
    const felder = Object.fromEntries(Object.entries(want).filter(([k, v]) => !(KANAL_NUR_LESEN as readonly string[]).includes(k) && !same(v, has[k])));
    return Object.keys(felder).length > 0 ? [{ ziel, felder }] : [];
  });
}

// --- what has to be launched and turned --------------------------------------------------------------------------------------------------------

/** Only what differs is launched: a unit that already runs as stored is not touched. One launch for the whole machine when that reaches nobody else.
 *  `filled(unit index, pattern)` = the unit has a cell there (a machine launch stops a unit without one). */
export function launchesFor(saved: MachineState, now: MachineState, filled: (i: number, muster: number) => boolean): Launch[] {
  if (saved.kette) return same(saved.kette, now.kette) ? [] : [{ muster: saved.kette[0], kette: saved.kette }];
  const differs = saved.units.map((u, i) => {
    const n = now.units[i];
    return u.kette ? !same(u.kette, n?.kette) : (n?.muster ?? null) !== u.muster || n?.kette !== undefined || now.kette !== undefined;
  });
  if (!differs.includes(true)) return [];
  const pattern = saved.units.find((u) => u.muster !== null)?.muster ?? 0;
  const whole = saved.units.every((u, i) => !u.kette && (u.muster === null
    ? pattern === 0 || !filled(i, pattern)
    : u.muster === pattern && differs[i]));
  if (whole) return [{ muster: pattern }];
  return saved.units.flatMap((u, i) => (!differs[i] ? []
    : u.kette ? [{ einheit: i + 1, muster: u.kette[0], kette: u.kette }] : [{ einheit: i + 1, muster: u.muster ?? 0 }]));
}

/** The knobs to write so that one unit sounds as stored. `kit` = what a launch sets on the way, `resting` = where a knob stands untouched. */
export function knobsFor(saved: UnitState, now: UnitState | undefined, resting: (param: string) => number | undefined,
  kit: Record<string, number> = {}): { param: string; nach: number }[] {
  const params = new Set([...Object.keys(saved.werte), ...Object.keys(now?.werte ?? {})]);
  return [...params].flatMap((param) => {
    const want = saved.werte[param] ?? resting(param);
    if (want === undefined) return [];
    const has = kit[param] ?? now?.werte[param] ?? resting(param);
    return has !== undefined && Math.abs(has - want) <= EPS ? [] : [{ param, nach: want }];
  });
}

// --- telling -------------------------------------------------------------------------------------------------------------------------------------

const cellCount = (m: SavedMachine): number => (maschineAm(m.box, 1)?.spuren ?? []).reduce((n, s) => n + (s.mzellen ?? []).filter((z) => z).length, 0);
const typeOf = (m: SavedMachine): string => maschineAm(m.box, 1)?.m.typ ?? '';
const nameOf = (m: SavedMachine): string | null => ownMachineName(maschineAm(m.box, 1)?.g.name, typeOf(m));   // the box it came from
const wordOf = (m: SavedMachine): string => nameOf(m) ?? TYP_WORT[typeOf(m)] ?? typeOf(m);
const unitText = (u: UnitState): string => (u.kette ? `on chain ${u.kette.join('-')}` : u.muster === null ? 'stopped' : `on pattern ${u.muster}`);

function runWords(m: SavedMachine): string {
  if (m.kette) return `on chain ${m.kette.join('-')}`;
  const groups = new Map<string, number[]>();
  m.units.forEach((u, i) => { const t = unitText(u); groups.set(t, [...(groups.get(t) ?? []), i + 1]); });
  return groups.size === 1 ? [...groups.keys()][0] : [...groups].map(([t, units]) => `unit ${units.join(',')} ${t}`).join(' and ');
}

/** One sentence for the save answer. */
export function machinesSentence(machines: SavedMachines): string {
  const places = Object.entries(machines);
  const stored = places.filter((x): x is [string, SavedMachine] => x[1] !== null);
  const failed = places.filter(([, m]) => m === null).map(([platz]) => `place ${platz} is NOT stored`);
  if (places.length === 0) return 'Holds no machine.';
  const list = stored.map(([platz, m]) => `place ${platz} ${wordOf(m)} ${runWords(m)} (${zaehlText(cellCount(m), 'cell')})`);
  const head = `Holds ${stored.length} machine${stored.length === 1 ? '' : 's'} with patterns, knobs and strips`;
  return `${head}: ${[...list, ...failed].join(', ')}.`;
}

/** The stored machines as `zeige` answers them: without the box copy. */
export function machinesShown(machines: SavedMachines): Record<string, unknown> {
  return Object.fromEntries(Object.entries(machines).map(([platz, m]) => {
    if (!m) return [platz, null];
    const { box: _box, ...rest } = m;
    const name = nameOf(m);
    return [platz, { typ: typeOf(m), ...(name ? { name } : {}), cells: cellCount(m), ...rest }];
  }));
}

// what runs and where its knobs stand, as one comparable text
const soundText = (machines: SavedMachines | undefined): string =>
  kanonisch(Object.fromEntries(Object.entries(machines ?? {}).map(([p, m]) => [p, m ? [m.kette ?? null, m.units.map((u) => [u.muster, u.kette ?? null, u.werte])] : null])));
/** Whether the machines and the controls stand as in another snapshot (a silence over a silence then keeps the older one). */
export const sameSound = (a: { machines?: SavedMachines; regler: Record<string, number> }, b: { machines?: SavedMachines; regler: Record<string, number> }): boolean =>
  soundText(a.machines) === soundText(b.machines) && kanonisch(a.regler) === kanonisch(b.regler);
export const anyRunning = (machines: SavedMachines | undefined): boolean => Object.values(machines ?? {}).some((m) => m !== null && isRunning(m));
