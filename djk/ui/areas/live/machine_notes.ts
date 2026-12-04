// Note-level writes of a machine (groovebox housing plan 2, task 1): POST /maschine/noten {platz, spur, slot, weg?, dazu?, label?}.
// The write is a diff by note id (command maschine_noten_setzen): `weg` ids leave, `dazu` notes come with fresh ids. It commutes with other writers of the
// same cell (a step entry from the face, a recording), which a whole-cell replace does not. machine.ts hands in its private helpers as `NotenHost`.
import { MASCHINEN_ZELLEN, type Projekt, type Spur } from '../../project/model.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { AufModus } from '../../project/machine_recording.ts';
import type { MaschinenAufnahme } from './machine_recording.ts';

export type Quelle = 'andreas' | 'cypher';
export type PlatzNr = 1 | 2 | 3 | 4;
export interface NotenHost {
  schreibe(platz: PlatzNr, quelle: Quelle, label: string, plane: (p: Projekt) => Record<string, unknown>[], schlank?: boolean): Promise<Antwort>;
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
  const platz = ganz(d, 'platz', 4) as PlatzNr;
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

// POST /maschine/note {platz, spur, ton: 0..127, vel: 0..127}: one played note (vel 0 = off) through the unit, recorded when the unit is armed. The beat is
// taken before anything is awaited, so a late receipt does not move the note.
export async function noteRoute(d: Record<string, unknown>, host: AufnahmeHost, quelle: Quelle): Promise<Antwort> {
  const beat = host.beatJetzt();
  nurFelder(d, ['platz', 'spur', 'ton', 'vel']);
  const platz = ganz(d, 'platz', 4) as PlatzNr, nr = ganz(d, 'spur', MASCHINEN_ZELLEN), ton = ganz(d, 'ton', 127, 0), vel = ganz(d, 'vel', 127, 0);
  const s = host.einheit(platz, nr, quelle);
  await host.quittung(host.sende('/k/arr/note', { spur: s.nr, ton, vel }));
  return { code: 200, j: { ok: true, aufgenommen: beat !== null && host.aufnahme.note(platz, s.id, ton, vel, beat) } };
}

// POST /maschine/aufnahme {platz, spur, an: boolean, modus?: 'overdub' | 'ersetzen'}
export async function aufnahmeRoute(d: Record<string, unknown>, host: AufnahmeHost, quelle: Quelle): Promise<Antwort> {
  nurFelder(d, ['platz', 'spur', 'an', 'modus']);
  const platz = ganz(d, 'platz', 4) as PlatzNr, nr = ganz(d, 'spur', MASCHINEN_ZELLEN);
  if (typeof d.an !== 'boolean') ungueltig('an: true or false expected');
  if (d.modus !== undefined && d.modus !== 'overdub' && d.modus !== 'ersetzen') ungueltig("modus: 'overdub' or 'ersetzen' expected");
  const s = host.einheit(platz, nr, quelle);
  await host.aufnahme.arm(platz, nr, s.id, d.an, (d.modus as AufModus | undefined) ?? 'overdub', quelle);
  return { code: 200, j: { ok: true, aufnahme: host.aufnahme.stand(s.id) } };
}

// POST /maschine/aufnahme_zurueck {platz, spur}: undo the newest recorded pass of that unit (answers like a write)
export async function zurueckRoute(d: Record<string, unknown>, host: AufnahmeHost, quelle: Quelle): Promise<Antwort> {
  nurFelder(d, ['platz', 'spur']);
  const platz = ganz(d, 'platz', 4) as PlatzNr, nr = ganz(d, 'spur', MASCHINEN_ZELLEN);
  const s = host.einheit(platz, nr, quelle);
  return host.aufnahme.zurueck(platz, s.id, quelle);
}
