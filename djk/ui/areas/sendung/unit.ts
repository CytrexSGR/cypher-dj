// The unit runner of the live-streaming sender (decision 6 of the plan): the REC MIX `EinheitLaeufer` interface with one difference, the unit gets
// a memory cap and a lower priority. `systemdLaeufer` of the REC MIX area takes no properties and must not change, so `aktiv`, `ende` and `stopp`
// are reused from it and only `start` is written here. Standard output and standard error both go to the log file of the unit: the sender is silent
// on stdout, and the loopback test server prints its one JSON line there, which the area reads.
// Nothing that goes into a unit command line is secret: names, paths and the instance letter only.
import { execFile } from 'node:child_process';
import { systemdLaeufer } from '../mitschnitt/area.ts';
import type { EinheitLaeufer } from '../mitschnitt/area.ts';

export const SENDUNG_SPEICHER = '768M';
export const SENDUNG_NICE = '5';
/** The unit of the virtual master source (task 22) is small: a tap, a player and a peak meter. */
export const QUELLE_SPEICHER = '256M';

export { quelleEinheitName } from '../../../sendung/paths_sendung.ts';

/** Name of the loopback test server's unit (journey D). */
export const testEinheitName = (instanz: string): string => `cypherdj-sendung-test${instanz ? `-${instanz}` : ''}`;

/** The `systemd-run` arguments for a unit (exported for the tests, which cannot start a unit in the container). */
export function systemdArgumente(
  unit: string, programm: string, args: string[], umgebung: Record<string, string>, logDatei: string, speicher: string = SENDUNG_SPEICHER,
): string[] {
  const env = Object.entries(umgebung).map(([k, v]) => `--setenv=${k}=${v}`);
  return [
    '--user', '--quiet', `--unit=${unit}`, ...env,
    '-p', `MemoryMax=${speicher}`, '-p', `Nice=${SENDUNG_NICE}`,
    '-p', `StandardOutput=append:${logDatei}`, '-p', `StandardError=append:${logDatei}`,
    programm, ...args,
  ];
}

const lauf = (cmd: string, args: string[]): Promise<{ code: number; fehl: string }> => new Promise((ok) => {
  execFile(cmd, args, { timeout: 15000 }, (e, _aus, fehl) => {
    const code = e ? (typeof (e as { code?: unknown }).code === 'number' ? (e as { code: number }).code : 1) : 0;
    ok({ code, fehl: String(fehl) });
  });
});

/** A runner for units with the given memory cap. */
const laeuferMit = (speicher: string): EinheitLaeufer => ({
  ...systemdLaeufer,
  async start(unit, programm, args, umgebung, logDatei) {
    await lauf('systemctl', ['--user', 'reset-failed', unit]);   // an earlier failed run of the same name would block the new one
    const r = await lauf('systemd-run', systemdArgumente(unit, programm, args, umgebung, logDatei, speicher));
    if (r.code !== 0) throw new Error(r.fehl.trim().split('\n').pop() || 'systemd-run failed');
  },
});

export const sendungLaeufer: EinheitLaeufer = laeuferMit(SENDUNG_SPEICHER);
/** The runner of the virtual master source unit: the same, with the memory cap `QUELLE_SPEICHER`. */
export const quelleLaeufer: EinheitLaeufer = laeuferMit(QUELLE_SPEICHER);
