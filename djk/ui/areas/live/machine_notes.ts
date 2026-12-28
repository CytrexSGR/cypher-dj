// Note-level writes of a machine (groovebox housing plan 2, task 1): POST /maschine/noten {platz, spur, slot, weg?, dazu?, label?}.
// The write is a diff by note id (command maschine_noten_setzen): `weg` ids leave, `dazu` notes come with fresh ids. It commutes with other writers of the
// same cell (a step entry from the face, a recording), which a whole-cell replace does not. machine.ts hands in its private helpers as `NotenHost`.
import { MASCHINEN_ZELLEN, type Projekt, type Spur } from '../../project/model.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { AufModus } from '../../project/machine_recording.ts';
import { rasterId, SWING_MAX, SWING_MIN, VEL_ARTEN, type EinspielEinstellung, type VelArt } from '../../project/einspiel.ts';
import { START_ARTEN, type MaschinenAufnahme, type StartArt } from './machine_recording.ts';

export type Quelle = 'andreas' | 'cypher';
import { platzVon, type PlatzNr } from './machine_arg.ts';
import { rollenVon, rollLength } from './machine_roll.ts';
export type { PlatzNr };
export interface NotenHost {
  schreibe(platz: PlatzNr, quelle: Quelle, label: string, plane: (p: Projekt) => Record<string, unknown>[], schlank?: boolean, anfang?: boolean): Promise<Antwort>;
  maschineDa(p: Projekt, platz: PlatzNr): { spuren: Spur[] };
  ki(quelle: Quelle): void;
  brauchLive(): unknown;
}

const FELDER = ['platz', 'spur', 'slot', 'weg', 'dazu', 'label'];
const NOTEN_MAX = 2000;   // one diff names at most this many ids and notes (a cell holds far fewer)
const ungueltig = (text: string): never => { throw new ProjFehler(400, 'argument_ungueltig', { text }); };
function ganz(d: Record<string, unknown>, k: string, bis: number, von = 1): number {
  const v = d[k];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < von || v > bis) return ungueltig(`${k}: integer ${von}..${bis} expected`);
  return v;
}
function nurFelder(d: Record<string, unknown>, erlaubt: string[]): void {
  for (const k of Object.keys(d)) if (!erlaubt.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
}

export async function notenRoute(d: Record<string, unknown>, host: NotenHost, quelle: Quelle): Promise<Antwort> {
  nurFelder(d, FELDER);
  const platz = platzVon(d);
  const spur = ganz(d, 'spur', MASCHINEN_ZELLEN), slot = ganz(d, 'slot', MASCHINEN_ZELLEN);
  const weg = d.weg === undefined ? [] : d.weg, dazu = d.dazu === undefined ? [] : d.dazu;
  if (!Array.isArray(weg) || weg.length > NOTEN_MAX || weg.some((x) => typeof x !== 'string')) ungueltig('weg: a list of note ids expected');
  if (!Array.isArray(dazu) || dazu.length > NOTEN_MAX || dazu.some((n) => n === null || typeof n !== 'object' || Array.isArray(n) || 'id' in n)) {
    ungueltig('dazu: a list of notes without id expected');
  }
  if (weg.length === 0 && dazu.length === 0) ungueltig('no change given');
  if (d.label !== undefined && (typeof d.label !== 'string' || d.label.trim() === '' || d.label.length > 80)) {
    ungueltig('label: text of 1 to 80 characters expected');
  }
  host.ki(quelle);
  host.brauchLive();
  const label = typeof d.label === 'string' ? d.label : 'Edit pattern notes';
  return host.schreibe(platz, quelle, label, (p) => {
    const e = host.maschineDa(p, platz);
    if (spur > e.spuren.length) return ungueltig(`spur: this machine has ${e.spuren.length} track(s)`);
    const s = e.spuren[spur - 1];
    const zelle = s.mzellen?.[slot - 1] ?? null;
    if (!zelle) throw new ProjFehler(409, 'muster_leer', { text: 'that pattern slot is empty; write a pattern there first' });
    // an id another writer already removed is ignored; when nothing is left of the diff there is nothing to write (no undo step, no new playback)
    const da = new Set((zelle.noten ?? []).map((n) => n.id));
    const echt = (weg as string[]).filter((id) => da.has(id));
    if (echt.length === 0 && dazu.length === 0) return [];
    return [{ befehl: 'maschine_noten_setzen', spur_id: s.id, slot, weg: echt, dazu }];
  }, true);
}

// Recording (task 3): the routes of the take. machine.ts hands in the unit lookup, the core send and its receipt.
export interface AufnahmeHost extends NotenHost {
  aufnahme: MaschinenAufnahme;
  beatJetzt(): number | null;
  einheit(platz: PlatzNr, nr: number, quelle: Quelle): Spur;   // the unit track, or the refusal (no machine, spur beyond the units, Stop Cypher)
  sende(adresse: string, felder: Record<string, unknown>): number;
  quittung(id: number): Promise<number>;
}

// POST /maschine/note {platz, spur, ton: 0..127, vel: 0..127, repeat?}: one played note (vel 0 = off) through the unit, recorded when the unit is armed. The beat
// is taken before anything is awaited, so a late receipt does not move the note. With `repeat` (spacing in beats, 0 ends) the note is a roll the core keeps on the
// grid (machine_roll.ts); the caller repeats the request while the pad is held, which also sets the velocity.
export async function noteRoute(d: Record<string, unknown>, host: AufnahmeHost, quelle: Quelle): Promise<Antwort> {
  const beat = host.beatJetzt();
  nurFelder(d, ['platz', 'spur', 'ton', 'vel', 'repeat']);
  const platz = platzVon(d), nr = ganz(d, 'spur', MASCHINEN_ZELLEN), ton = ganz(d, 'ton', 127, 0), vel = ganz(d, 'vel', 127, 0);
  const len = d.repeat === undefined ? undefined : rollLength(d.repeat);
  if (len === null) return ungueltig('repeat: the spacing in beats (1, 0.5, 0.3333, 0.25, 0.1667, 0.125, 0.0833, 0.0625) or 0 to end');
  const s = host.einheit(platz, nr, quelle);
  const rolls = rollenVon(host);
  const ende = (): Promise<number> => host.quittung(host.sende('/k/arr/roll', { spur: s.nr, ton, vel: 0, laenge_beats: 0, ab_beat: 0, swing: 0.5 }));
  if (len !== undefined && len > 0 && vel > 0) {
    if (beat === null) throw new ProjFehler(409, 'keine_uhr', { text: 'the core clock is not known yet' });
    const swing = host.aufnahme.swingVon(platz, s.id) / 100;
    const ab = rolls.set(platz, s.id, ton, vel, len, swing, beat);
    try {
      await host.quittung(host.sende('/k/arr/roll', { spur: s.nr, ton, vel, laenge_beats: len, ab_beat: ab, swing }));
    } catch (e) {
      rolls.end(platz, s.id, ton);
      throw e;
    }
    rolls.tick();   // a first hit just behind the clock is in an armed take at once
    return { code: 200, j: { ok: true, ab_beat: ab } };
  }
  if (len !== undefined) {   // the end of a roll (repeat 0, or vel 0 with a spacing)
    rolls.end(platz, s.id, ton);
    await ende();
    return { code: 200, j: { ok: true } };
  }
  if (vel === 0 && rolls.end(platz, s.id, ton)) await ende();   // a plain off ends a roll of the note too
  await host.quittung(host.sende('/k/arr/note', { spur: s.nr, ton, vel }));
  return { code: 200, j: { ok: true, aufgenommen: beat !== null && host.aufnahme.note(platz, s.id, ton, vel, beat) } };
}

// the play-in setting of a request: raster, staerke, swing, vel (any subset); a bad value is argument_ungueltig
function quantTeil(q: Record<string, unknown>): Partial<EinspielEinstellung> {
  const t: Partial<EinspielEinstellung> = {};
  if (q.raster !== undefined) {
    const r = rasterId(q.raster);
    if (r === null) ungueltig('raster: zelle, off, 1/4, 1/8, 1/8T, 1/16, 1/16T or 1/32 expected');
    t.raster = r as EinspielEinstellung['raster'];
  }
  if (q.staerke !== undefined) {
    if (typeof q.staerke !== 'number' || !Number.isFinite(q.staerke) || q.staerke < 0 || q.staerke > 100) ungueltig('staerke: a number 0..100 expected');
    t.staerke = q.staerke as number;
  }
  if (q.swing !== undefined) {
    if (q.swing !== 'M' && (typeof q.swing !== 'number' || !Number.isFinite(q.swing) || q.swing < SWING_MIN || q.swing > SWING_MAX)) ungueltig(`swing: 'M' or a number ${SWING_MIN}..${SWING_MAX} expected`);
    t.swing = q.swing as 'M' | number;
  }
  if (q.vel !== undefined) {
    if (!(VEL_ARTEN as readonly unknown[]).includes(q.vel)) ungueltig(`vel: ${VEL_ARTEN.join(', ')} expected`);
    t.vel = q.vel as VelArt;
  }
  return t;
}
function startVon(d: Record<string, unknown>): StartArt | undefined {
  if (d.start === undefined) return undefined;
  if (!(START_ARTEN as readonly unknown[]).includes(d.start)) ungueltig("start: 'sofort', 'loop' or 'vorz' expected");
  return d.start as StartArt;
}
function klickVon(d: Record<string, unknown>): boolean | undefined {
  if (d.klick === undefined) return undefined;
  if (typeof d.klick !== 'boolean') ungueltig('klick: true or false expected');
  return d.klick as boolean;
}
const QUANT_FELDER = ['raster', 'staerke', 'swing', 'vel'];

// POST /maschine/aufnahme {platz, spur, an, modus?, quant?: {raster?, staerke?, swing?, vel?}, start?, alle?, klick?}
// `alle` arms (or ends) every unit of a TAKT-16 machine or a free box in one call (one take per unit, all or nothing, one shared start gate and one count-in); `quant` and `start` set the play-in setting before the take starts.
export async function aufnahmeRoute(d: Record<string, unknown>, host: AufnahmeHost, quelle: Quelle): Promise<Antwort> {
  nurFelder(d, ['platz', 'spur', 'an', 'modus', 'quant', 'start', 'alle', 'klick']);
  const platz = platzVon(d), nr = ganz(d, 'spur', MASCHINEN_ZELLEN);
  if (typeof d.an !== 'boolean') ungueltig('an: true or false expected');
  const an = d.an as boolean;
  if (d.modus !== undefined && d.modus !== 'overdub' && d.modus !== 'ersetzen') ungueltig("modus: 'overdub' or 'ersetzen' expected");
  if (d.alle !== undefined && typeof d.alle !== 'boolean') ungueltig('alle: true or false expected');
  let teil: Partial<EinspielEinstellung> = {};
  if (d.quant !== undefined) {
    if (d.quant === null || typeof d.quant !== 'object' || Array.isArray(d.quant)) ungueltig('quant: an object {raster?, staerke?, swing?, vel?} expected');
    nurFelder(d.quant as Record<string, unknown>, QUANT_FELDER);
    teil = quantTeil(d.quant as Record<string, unknown>);
  }
  const start = startVon(d), klick = klickVon(d);
  const s = host.einheit(platz, nr, quelle);
  const modus = (d.modus as AufModus | undefined) ?? 'overdub';
  // every check runs before anything is switched (MaschinenAufnahme.schalte): a refusal leaves the units, the setting and the click as they were
  if (d.alle === true) {
    const e = host.maschineDa((host.brauchLive() as { projekt: Projekt }).projekt, platz) as { spuren: Spur[]; m?: { typ?: string } };
    if (e.m?.typ !== 'takt16' && e.m?.typ !== 'frei') ungueltig('alle: only a TAKT-16 machine or a free box has units to arm together');
    const einh = e.spuren.map((x, i) => ({ platz, nr: i + 1, spur_id: x.id }));
    // one start for all units: the one of the call, else the one of the selected unit (a unit that is recording keeps its gate then)
    await host.aufnahme.schalte(einh, { an, modus, teil, start, standardStart: host.aufnahme.einspiel(s.id).start, klick }, quelle);
    return { code: 200, j: { ok: true, aufnahme: host.aufnahme.stand(s.id), einspiel: host.aufnahme.einspiel(s.id), alle: e.spuren.length } };
  }
  await host.aufnahme.schalte([{ platz, nr, spur_id: s.id }], { an, modus, teil, start, klick }, quelle);
  return { code: 200, j: { ok: true, aufnahme: host.aufnahme.stand(s.id), einspiel: host.aufnahme.einspiel(s.id) } };
}

// POST /maschine/aufnahme_quant {platz, spur, raster?, staerke?, swing?, vel?, start?, klick?}: the play-in setting of a unit, also without a take
export async function quantRoute(d: Record<string, unknown>, host: AufnahmeHost, quelle: Quelle): Promise<Antwort> {
  nurFelder(d, ['platz', 'spur', ...QUANT_FELDER, 'start', 'klick']);
  const platz = platzVon(d), nr = ganz(d, 'spur', MASCHINEN_ZELLEN);
  const teil = quantTeil(d), start = startVon(d), klick = klickVon(d);
  if (Object.keys(teil).length === 0 && start === undefined && klick === undefined) ungueltig('nothing to set: give raster, staerke, swing, vel, start or klick');
  const s = host.einheit(platz, nr, quelle);
  host.aufnahme.setzeEinspiel(platz, nr, s.id, teil, start, quelle, klick);   // refuses before anything changes, the click included
  return { code: 200, j: { ok: true, einspiel: host.aufnahme.einspiel(s.id), aufnahme: host.aufnahme.stand(s.id) } };
}

// POST /maschine/aufnahme_nachquant {platz, spur}: QUANT LETZTE, the newest take quantised again with the setting now in force (answers like a write)
export async function nachquantRoute(d: Record<string, unknown>, host: AufnahmeHost, quelle: Quelle): Promise<Antwort> {
  nurFelder(d, ['platz', 'spur']);
  const platz = platzVon(d), nr = ganz(d, 'spur', MASCHINEN_ZELLEN);
  const s = host.einheit(platz, nr, quelle);
  return host.aufnahme.nachquantisiere(platz, s.id, quelle);
}

// POST /maschine/aufnahme_zurueck {platz, spur}: undo the newest recorded pass of that unit (answers like a write)
export async function zurueckRoute(d: Record<string, unknown>, host: AufnahmeHost, quelle: Quelle): Promise<Antwort> {
  nurFelder(d, ['platz', 'spur']);
  const platz = platzVon(d), nr = ganz(d, 'spur', MASCHINEN_ZELLEN);
  const s = host.einheit(platz, nr, quelle);
  return host.aufnahme.zurueck(platz, s.id, quelle);
}
