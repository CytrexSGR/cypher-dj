// Hoerbank outputs. Two ways to hear a pre-rendered preview:
//   kopfhoerer   – the existing headphone previewer (prelisten.ts): feeds the cue-only kern input, so it only ever reaches the headphones.
//   lautsprecher – a second native previewer instance (JACK name cypherdj-vorhoerer-hb) connected straight to the studio master sink,
//                  the same ports djk-start gave the kern (KERN_MASTER in start.env). No kern change, no restart, no extra mixer path.
// Why a second previewer and not the kern: the kern's master is what the live set runs through; sending a preview in through a kern input
// would put it on every master meter and recording, and needs a kern build. The previewer plays a finished WAV, the riegel (latch.h)
// still decides whether its target may sound (--ton-frei only when djk-start was started with it, as the live studio is).
import fs from 'node:fs';
import path from 'node:path';
import { VorhoererKlient } from '../cues/previewer-client.ts';
import { vorhoererPort } from '../cues/osc.ts';
import { Vorhoeren, type VorhoerOptionen } from './prelisten.ts';

export type AusgangName = 'kopfhoerer' | 'lautsprecher';
/** What the Hoerbank needs of an output; the Vorhoeren class is one. */
export type Ausgang = Pick<Vorhoeren, 'neuerKlick' | 'spiele' | 'stoppe' | 'stand' | 'ende' | 'switchSection'>;
export const LAUTSPRECHER_NAME = 'cypherdj-vorhoerer-hb';
export const LAUTSPRECHER_PORT_ABSTAND = 6;   // the headphone previewer uses +5

/** One `NAME='value'` line of start.env (single quotes closed as '\''), or a bare NAME=value. undefined when absent. */
export function startEnvWert(text: string, name: string): string | undefined {
  for (const z of text.split('\n')) {
    if (!z.startsWith(`${name}=`)) continue;
    const w = z.slice(name.length + 1).trim();
    return w.startsWith("'") && w.endsWith("'") ? w.slice(1, -1).replace(/'\\''/g, "'") : w;
  }
  return undefined;
}

/** The kern's master output prefix and whether real output is allowed, from the run folder's start.env (written by djk-start). null without a master. */
export function leseMaster(startEnv: string): { master: string; tonFrei: boolean } | null {
  let t: string;
  try { t = fs.readFileSync(startEnv, 'utf8'); } catch { return null; }
  const master = startEnvWert(t, 'KERN_MASTER') ?? startEnvWert(t, 'MASTER');
  if (!master) return null;
  return { master, tonFrei: startEnvWert(t, 'TON_FREI') === '1' };
}

export function laufOrdner(inst: string): string {
  return path.join(process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 0}`, `cypherdj${inst ? `-${inst}` : ''}`);
}

type Klient = ReturnType<VorhoerOptionen['klient']>;
const offen = new Set<Vorhoeren>();
/** Ends every speaker previewer this process started (page shutdown). */
export async function beendeLautsprecher(): Promise<void> { await Promise.all([...offen].map((v) => v.ende().catch(() => undefined))); }

/** The speaker previewer, or null when this instance has no start.env master (not started by djk-start): speakers are then not offered. */
export function lautsprecherVorhoeren(o: { repo: string; inst: string; startEnv?: string; log?: (z: Record<string, unknown>) => void; klient?: () => Klient }): Vorhoeren | null {
  const m = leseMaster(o.startEnv ?? path.join(laufOrdner(o.inst), 'start.env'));
  if (!m) return null;
  const klient = o.klient ?? ((): Klient => new VorhoererKlient({ bin: path.join(o.repo, 'djk', 'previewer', 'build', 'cypherdj-vorhoerer'), ausgang: m.master,
    name: LAUTSPRECHER_NAME, instanz: o.inst, port: vorhoererPort(o.inst) + LAUTSPRECHER_PORT_ABSTAND, tonFrei: m.tonFrei, log: o.log }) as unknown as Klient);
  const v = new Vorhoeren({ kopfhoererDa: async () => true, kernNurCue: () => true, klient, kantenDatei: '', instanz: o.inst, ohneKanten: true });
  offen.add(v);
  return v;
}
