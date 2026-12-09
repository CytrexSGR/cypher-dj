// Recording model (groovebox housing plan 2, task 2): pure rules that turn played notes into one note diff per pass.
// No state, no clock: the caller passes beats. The velocity constants mirror public/maschine/rb_schritte.js (the server cannot import it).
import type { MaschinenZelle } from './model_types.ts';
import { passSchritte, reihenfolge } from './machine_direction.ts';

export type AufModus = 'overdub' | 'ersetzen';
export interface AufNote { schritt: number; durchlauf: number; ton: number; vel: number; schritte: number }

export const RB_VEL = 100;
export const RB_AKZENT_VEL = 127;
export const AKZENT_AB = 111;
export const FLUSH_REST_BEATS = 1;

// step length in core beats, cell length in steps and pass length in steps (longer than the cell for pp and pp2); a degenerate cell is a caller bug
function raster(zelle: MaschinenZelle): { sb: number; L: number; P: number } {
  const L = Math.round(zelle.laenge_beats * 4), f = zelle.tempo_faktor ?? 1;
  if (!Number.isFinite(L) || L < 1 || !Number.isFinite(f) || f <= 0) throw new RangeError('cell has no usable length');
  return { sb: 0.25 / f, L, P: passSchritte(L, zelle.richtung) };
}

// The cell step that sounds at `pos` of a pass. bwd, pp and pp2 are fixed orders and map back exactly; the pass of rnd is a draw per pass index that the
// recording does not know, so for rnd the played position counts as the step.
const schrittAn = (zelle: MaschinenZelle, L: number, pos: number): number => (
  zelle.richtung === undefined || zelle.richtung === 'fwd' || zelle.richtung === 'rnd' ? pos : reihenfolge(L, zelle.richtung)[pos]);

export function quantisiere(o: { beat: number; ab_beat: number; zelle: MaschinenZelle }): { schritt: number; durchlauf: number } {
  if (!Number.isFinite(o.beat) || !Number.isFinite(o.ab_beat)) throw new RangeError('beat must be finite');
  const { sb, L, P } = raster(o.zelle);
  const q = Math.round((o.beat - o.ab_beat) / sb) + 0;   // + 0 turns -0 into 0
  return { schritt: schrittAn(o.zelle, L, ((q % P) + P) % P), durchlauf: Math.floor(q / P) + 0 };
}

export function laengeSchritte(anBeat: number, ausBeat: number, zelle: MaschinenZelle): number {
  if (!Number.isFinite(anBeat) || !Number.isFinite(ausBeat)) throw new RangeError('beat must be finite');
  const { sb, L } = raster(zelle);
  return Math.min(L, Math.max(1, Math.round((ausBeat - anBeat) / sb)));
}

export function aufVel(vel: number, rb: boolean): number {
  if (rb) return vel >= AKZENT_AB ? RB_AKZENT_VEL : RB_VEL;
  return Math.min(127, Math.max(1, Math.round(vel)));
}

const schrittVon = (beat: number): number => Math.floor(beat * 4 + 1e-6);

export function flushBefehl(o: {
  spur_id: string; slot: number; zelle: MaschinenZelle; noten: AufNote[]; rb: boolean; leeren: boolean;
}): Record<string, unknown> | null {
  // the later note wins: same step (rb) or same step and pitch (other tracks)
  const letzte = new Map<string, AufNote>();
  for (const n of o.noten) letzte.set(o.rb ? `${n.schritt}` : `${n.schritt}/${n.ton}`, n);
  const neu = [...letzte.values()];
  const dazu = neu.map((n) => ({ beat: n.schritt * 0.25, laenge: n.schritte * 0.25 - 0.125, ton: n.ton, vel: aufVel(n.vel, o.rb) }));
  let weg: string[];
  if (o.leeren) weg = o.zelle.noten.map((n) => n.id);
  else {
    const schritte = new Set(neu.map((n) => n.schritt)), paare = new Set(neu.map((n) => `${n.schritt}/${n.ton}`));
    weg = o.zelle.noten.filter((n) => (o.rb ? schritte.has(schrittVon(n.beat)) : paare.has(`${schrittVon(n.beat)}/${n.ton}`))).map((n) => n.id);
  }
  if (dazu.length === 0 && weg.length === 0) return null;
  return { befehl: 'maschine_noten_setzen', spur_id: o.spur_id, slot: o.slot, weg, dazu };
}

export function flushFaellig(o: { beatJetzt: number; ab_beat: number; passBeats: number; durchlauf: number }): boolean {
  return o.beatJetzt >= o.ab_beat + (o.durchlauf + 1) * o.passBeats - Math.min(FLUSH_REST_BEATS, o.passBeats / 2);
}
