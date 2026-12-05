// W25 F2 and F3: what a stop leaves where, and how far ahead an anchor lies. Plain functions; the first two are bound to the Oberflaeche with `this`.
import type { Oberflaeche } from '../../server.ts';
import type { SpurLauf } from '../../server_kopf.ts';
import { STROM_ZIEL, type Fahrt } from '../../track.ts';

export interface Liegen { pfad: string; wert?: number }

/** The paths a track was moving: every mixer target of its moves (the name the caller used), once; Surge targets (wirt:...) too, they have no known value. */
export function spurPfade(l: Pick<SpurLauf, 'teile' | 'fahrten'>): string[] {
  const aus = new Set<string>(l.teile.map((t) => t.pfad));
  for (const f of l.fahrten) if (typeof f.nach === 'number' && f.muster === undefined && /^wirt:/.test(f.ziel)) aus.add(f.ziel);
  return [...aus];
}

/** The paths of the ramps of POST /regler that are still waiting or running (fahrtEnde holds Cypher's parts only; a set, dauer 0, moves nothing). */
export function rampenPfade(fahrtEnde: ReadonlyMap<string, { ab: number; dauer: number }[]>, beat: number): string[] {
  return [...fahrtEnde].filter(([, teile]) => teile.some((e) => e.dauer > 0 && e.ab + e.dauer >= beat)).map(([pfad]) => pfad);
}

/** Each path with the value the page server last saw for it (the stop keeps it); a path with no known value has no wert. */
export function liegenGeblieben(this: Oberflaeche, pfade: Iterable<string>): Liegen[] {
  const aus: Liegen[] = [];
  for (const pfad of new Set(pfade)) {
    const kern = this.kernPfadVon(pfad);
    const w = this.stand.regler[pfad] ?? (kern !== null ? this.stand.regler[kern] : undefined);
    aus.push(typeof w === 'number' && Number.isFinite(w) ? { pfad, wert: w } : { pfad });
  }
  return aus;
}

/**
 * Bars from the clock now to an anchor beat (whole bars, rounded up, 0 when it is not ahead), and a hint when that is far: the track or arc does nothing until then.
 * `ersterTakt` is the earliest ab_takt of the moves (1 = at the anchor); the hint counts to that first move.
 */
export function ankerAbstand(anker: number, beat: number, proTakt: number, ersterTakt: number): { takte_bis_anker: number; hinweise?: string[] } {
  const bis = (b: number) => Math.max(0, Math.ceil((b - beat) / proTakt - 1e-9));
  const takte = bis(anker);
  if (takte <= 2) return { takte_bis_anker: takte };
  const erster = bis(anker + Math.max(0, ersterTakt - 1) * proTakt);
  return { takte_bis_anker: takte, hinweise: [`the first move fires in ${erster} bars; anchor with ab: "takt" when it should land soon`] };
}

export interface Pegelziel { pfad: string; von?: number; nach: number }
const LEISE_DB = -18;   // a stream fader that an arc leaves at or below this is close to inaudible next to a part at full level
const HINWEISE_MAX = 3;

/**
 * W26 N4: the fader targets of an arc, in time order, each with the value before it (the previous move on the same path, else the value the page server
 * last saw; none known: no von), and a hint for every stream the arc writes a pattern to whose LAST fader target lies at -18 dB or lower. At most three hints.
 * An arc without a fader move gives nothing.
 */
export function bogenPegelziele(this: Oberflaeche, fahrten: readonly Fahrt[]): { pegelziele?: Pegelziel[]; hinweise?: string[] } {
  const fader = fahrten.flatMap((f, i) => (typeof f.nach === 'number' && f.muster === undefined && /\/fader$/.test(f.ziel) ? [{ f, i }] : []))
    .sort((a, b) => a.f.ab_takt - b.f.ab_takt || a.i - b.i);
  if (fader.length === 0) return {};
  const zuletzt = new Map<string, number>();
  const ziele: Pegelziel[] = [];
  for (const { f } of fader) {
    const von = zuletzt.get(f.ziel) ?? liegenGeblieben.call(this, [f.ziel])[0].wert;
    ziele.push({ pfad: f.ziel, ...(von !== undefined ? { von } : {}), nach: f.nach as number });
    zuletzt.set(f.ziel, f.nach as number);
  }
  const schreibt = new Set(fahrten.flatMap((f) => (f.muster !== undefined ? [STROM_ZIEL.exec(f.ziel)?.[1]] : [])).map(Number));
  const hinweise: string[] = [];
  const gemeldet = new Set<number>();
  for (const [pfad, nach] of zuletzt) {
    const strom = this.stromVonZielOffen(pfad);
    if (strom === null || !schreibt.has(strom) || gemeldet.has(strom) || nach > LEISE_DB || hinweise.length >= HINWEISE_MAX) continue;
    gemeldet.add(strom);
    hinweise.push(`the arc leaves stream ${strom} at ${nach} dB (its last fader move) while it writes a pattern to that stream: next to a part at full level that is close to inaudible`);
  }
  return { pegelziele: ziele, ...(hinweise.length > 0 ? { hinweise } : {}) };
}
