// The ring of the last synths in front (S7): up to eight synth inputs of POST /controller/fokus, the newest last. Track left/right on the Launch Control 3 step
// through it (POST /controller/fokus/schritt), so a synth can be brought in front without a click on the screen. Only a synth is in the ring: a live channel
// (erz/N) or a project track; an effect stage, group, return, a send (FX3/FX4) and the master are never in it. A track means something only in its project, so an
// entry keeps the slug of the project it was told in and is skipped while another project is open.
// On disk next to fokus.json: `fokus-ring.state` `{version:1, ring:[{eingabe:{kanal}|{spur_id}, projekt:string|null}]}`. Not named *.json on purpose (register.ts lists
// every *.json of the controller folder as a device). Written atomically; a damaged or foreign file is reported and the ring starts empty.
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar } from '../../atomar.ts';
import { SLUG } from '../../collection.ts';
import { BK_SEND_KANAELE } from '../../../conductor/src/controls_info.ts';
import { SPUR_ID, kanalGueltig, type FokusEingabe } from './fokus_store.ts';

export type SynthEingabe = { kanal: string } | { spur_id: string };
export interface RingEintrag { eingabe: SynthEingabe; projekt: string | null }

export const RING_MAX = 8;
export const RING_DATEI = 'fokus-ring.state';
export const ringDatei = (ordner: string): string => path.join(ordner, RING_DATEI);

/** Whether an input is a synth that belongs in the ring (no stage/group/return, no master, no send channel). */
export const istSynth = (e: FokusEingabe | null): e is SynthEingabe =>
  e !== null && !('ziel' in e) && (!('kanal' in e) || (e.kanal !== 'master' && !BK_SEND_KANAELE.includes(e.kanal)));

export const gleicherEintrag = (a: RingEintrag, b: RingEintrag): boolean => JSON.stringify(a) === JSON.stringify(b);
const schluessel = (e: SynthEingabe): string => ('kanal' in e ? `kanal:${e.kanal}` : `spur_id:${e.spur_id}`);

/** The ring after a synth was touched: it moves to the end (the newest), a duplicate is removed, the oldest fall out beyond RING_MAX. */
export function ringMit(ring: readonly RingEintrag[], neu: RingEintrag): RingEintrag[] {
  const rest = ring.filter((x) => !(schluessel(x.eingabe) === schluessel(neu.eingabe) && x.projekt === neu.projekt));
  return [...rest, neu].slice(-RING_MAX);
}

/**
 * The entry one step from `aktuell` in the ring `liste` (already filtered to the entries that are valid now), wrapping around; null when the ring is empty.
 * A focus that is not in the ring (a stage, the master, nothing): +1 gives the oldest, -1 the newest. Returns the entry and its 0-based index.
 */
export function ringSchritt(liste: readonly RingEintrag[], aktuell: RingEintrag | null, richtung: 1 | -1): { eintrag: RingEintrag; index: number } | null {
  const n = liste.length;
  if (n === 0) return null;
  const i = aktuell === null ? -1 : liste.findIndex((x) => gleicherEintrag(x, aktuell));
  const ziel = i === -1 ? (richtung === 1 ? 0 : n - 1) : (i + richtung + n) % n;
  return { eintrag: liste[ziel], index: ziel };
}

/** Reads the file; a missing file is an empty ring, a damaged or foreign one is reported to `melde` and ignored. */
export function liesRing(datei: string, melde: (text: string) => void = () => {}): RingEintrag[] {
  let text: string;
  try { text = fs.readFileSync(datei, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') melde(`ring file not readable: ${(e as Error).message}`); return []; }
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    if (typeof j !== 'object' || j === null || Array.isArray(j) || j.version !== 1 || !Array.isArray(j.ring)) throw new Error('not a ring file of version 1');
    const aus: RingEintrag[] = [];
    for (const x of j.ring as unknown[]) {
      const o = x as { eingabe?: Record<string, unknown>; projekt?: unknown } | null;
      if (typeof o !== 'object' || o === null || typeof o.eingabe !== 'object' || o.eingabe === null) throw new Error('bad entry');
      const ks = Object.keys(o.eingabe);
      let eingabe: SynthEingabe;
      if (ks.length === 1 && ks[0] === 'kanal' && kanalGueltig(o.eingabe.kanal) && istSynth({ kanal: o.eingabe.kanal })) eingabe = { kanal: o.eingabe.kanal };
      else if (ks.length === 1 && ks[0] === 'spur_id' && typeof o.eingabe.spur_id === 'string' && SPUR_ID.test(o.eingabe.spur_id)) eingabe = { spur_id: o.eingabe.spur_id };
      else throw new Error('bad input');
      if (o.projekt !== null && (typeof o.projekt !== 'string' || !SLUG.test(o.projekt))) throw new Error('bad project');
      aus.push({ eingabe, projekt: o.projekt as string | null });
    }
    return aus.reduce<RingEintrag[]>((r, e) => ringMit(r, e), []);   // dedupe and cap, whatever the file held
  } catch (e) { melde(`ring file ignored: ${(e as Error).message}`); return []; }
}

/** Writes the ring atomically. */
export function schreibRing(datei: string, ring: readonly RingEintrag[]): void {
  schreibeAtomar(datei, JSON.stringify({ version: 1, ring }) + '\n', { aufraeumen: true });
}
