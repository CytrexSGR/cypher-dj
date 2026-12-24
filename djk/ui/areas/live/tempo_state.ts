// W28 S7: the tempo survives a restart of the studio. The last tempo the studio ran at (the target of the last /k/tempo/rampe this server sent and the core
// accepted: the human's fader, a project, a scene) is kept in letztes_tempo.json in the hotcue folder, next to offenes_projekt.json and for the same reason:
// djk-stop removes neustart_stand.json because that file belongs to ONE kern life, but the tempo is the studio's, so it stays. A kern that has just started
// without a state (generation 0) runs at start_bpm (128); this server sends the kept tempo to it once, before anything plays. A kern that continued with its
// state (a later generation) has its own tempo back and keeps it. Plain functions bound to the Oberflaeche instance with `this`.
import fs from 'node:fs';
import path from 'node:path';
import { leseTempoStand, NEUSTART_FRISCH_FRAMES } from '../../server_kopf.ts';
import { rundeBpm, tempoRampe, TEMPO_MAX, TEMPO_MIN } from '../../tempo_ramp.ts';
import type { Oberflaeche } from '../../server.ts';
import { schreibeAtomar } from '../../atomar.ts';

export interface TempoStand {
  bpm: number | null;                       // the last tempo this studio ran at (null: none known)
  befehl: number | null;                    // --tempo of this start, until it was sent at the first contact
  zeugen: { generation: number; willkommen?: number; neustart?: number } | null;   // the two words of the kern generation that tell how long it has run
  offen: number | null;                     // the generation that is a fresh kern, waiting for both words
  unterwegs: Map<number, { bpm: number; quelle: string }>;   // ramps sent, by message id, until their receipt
}
export const neuerTempoStand = (befehl: number | undefined): TempoStand => ({ bpm: null, befehl: typeof befehl === 'number' && befehl >= TEMPO_MIN && befehl <= TEMPO_MAX ? rundeBpm(befehl) : null, zeugen: null, offen: null, unterwegs: new Map() });

export function tempoDatei(this: Oberflaeche): string { return path.join(this.hotcueOrdner(), 'letztes_tempo.json'); }
export function ladeTempoStand(this: Oberflaeche): void {
  let text: string | null = null;
  try { text = fs.readFileSync(this.tempoDatei(), 'utf8'); } catch { /* nothing kept yet */ }
  this.tempoStand.bpm = leseTempoStand(text);
  this.tempoStand.befehl = neuerTempoStand(this.opt.tempo).befehl;
}
/** Tempo ramps remembered while no receipt has come. */
const UNANSWERED_MAX = 24;
/** Every command that went to the kern: a tempo ramp tells the tempo the studio is going to run at, once the core has accepted it (tempoQuittung). */
export function tempoGesendet(this: Oberflaeche, adresse: string, felder: Record<string, unknown>): void {
  if (adresse !== '/k/tempo/rampe') return;
  const ziel = felder.ziel_bpm, u = this.tempoStand.unterwegs;
  if (typeof ziel !== 'number' || !Number.isFinite(ziel)) return;
  u.set(Number(felder.id), { bpm: ziel, quelle: String(felder.quelle) });
  if (u.size > UNANSWERED_MAX) u.delete(u.keys().next().value as number);   // a core that never answers
}
/** A receipt of the core: 1, 2, 3 and 5 say the ramp is taken, everything else (refused: ueberlappung, tempo_karte, karte_voll) leaves the kept tempo. */
export function tempoQuittung(this: Oberflaeche, f: Record<string, unknown>): void {
  const u = this.tempoStand.unterwegs, r = u.get(Number(f.id));
  if (!r || f.quelle !== r.quelle) return;
  u.delete(Number(f.id));
  if ([1, 2, 3, 5].includes(Number(f.status))) this.merkeTempo(r.bpm);
}
export function merkeTempo(this: Oberflaeche, bpm: number): void {
  if (!(bpm >= TEMPO_MIN && bpm <= TEMPO_MAX)) return;
  const b = rundeBpm(bpm);
  if (this.tempoStand.bpm === b) return;
  this.tempoStand.bpm = b;
  try {
    schreibeAtomar(this.tempoDatei(), JSON.stringify({ v: 1, bpm: b }), { endung: 'neu' });
  } catch (err) { this.opt.log?.({ typ: 'tempo_nicht_gesichert', text: (err as Error).message }); }
}
/**
 * Called for every word of the kern. `neuerKern` says this is a kern life this server has not met (the same test as the restore plan of effects and graphs),
 * `erstkontakt` the first word after this server started (either of the two words may come first). A fresh kern is one of generation 0 (no state to continue)
 * that started less than 30 s ago (a kern that has run longer keeps its own tempo: only this server restarted).
 */
export function tempoWort(this: Oberflaeche, adresse: string, generation: number, sample: number, neuerKern: boolean, erstkontakt: boolean): void {
  const s = this.tempoStand;
  if (adresse === '/k/willkommen' || adresse === '/e/neustart') {
    if (s.zeugen === null || s.zeugen.generation !== generation) s.zeugen = { generation };
    if (Number.isFinite(sample)) { if (adresse === '/k/willkommen') s.zeugen.willkommen = sample; else s.zeugen.neustart = sample; }
    if (adresse === '/k/willkommen' && generation === 0) s.zeugen.neustart = 0;   // a kern of its first life says no /e/neustart (only from generation 1 on): its sample count is the time since its start
  }
  if (neuerKern || erstkontakt) s.offen = generation;
  const z = s.zeugen;
  if (s.offen === null || z === null || z.generation !== s.offen || z.willkommen === undefined || z.neustart === undefined) return;
  s.offen = null;
  const frisch = generation === 0 && z.willkommen - z.neustart < NEUSTART_FRISCH_FRAMES;   // a later generation continued with its state, its tempo included
  const befehl = s.befehl;
  s.befehl = null;
  // asked for on the command line: it beats the kept tempo, but only for a kern that has just started. The unit of the page carries --tempo in its
  // command line, so every restart of the page alone (crash, deploy) would otherwise force it onto a running studio the human may have moved on.
  if (!frisch) return;
  if (befehl !== null) return this.tempoSenden(befehl, 'befehlszeile');
  if (s.bpm === null) return;
  this.tempoSenden(s.bpm, 'gespeichert');
}
export function tempoSenden(this: Oberflaeche, bpm: number, grund: 'gespeichert' | 'befehlszeile'): void {
  const u = this.kern.uhr as unknown as { beat: number; bpm: number } | null;
  const rampe = tempoRampe(u?.beat ?? 0, u?.bpm ?? 128, bpm, this.proTakt());
  if (!rampe) return;
  this.kern.sende('/k/tempo/rampe', { id: Number(++this.id), quelle: 'andreas', ...rampe });
  this.gesendet++;
  this.opt.log?.({ typ: 'tempo_wieder', bpm: rampe.ziel_bpm, grund });
}
