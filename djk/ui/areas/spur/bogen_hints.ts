// W28 B1: an arc (and every track with `strom:` moves) is checked like single stream writes, per section. A section is a bar where the set of patterns that sound
// together changes; each distinct set is evaluated ONCE (not per bar): the hint of wave 25 (the stream cannot sound the pattern), the findings of the step map of
// wave 26 (low hits together, no hole, too dense) for the patterns of the set next to what else plays, and the fields that do nothing on a stream. The answer
// carries them as `abschnitte: [{ab_takt, hinweise}]`, only the sections that have a hint. Never a refusal: the start is not held back for a hint.
import type { Oberflaeche } from '../../server.ts';
import { STROM_ZIEL, type Fahrt } from '../../track.ts';
import { pruefeAlle } from '../live/strudel_group.ts';
import { stromZustand } from '../live/strudel.ts';
import { stromHinweise, type MusterFakten } from '../live/strudel_hints.ts';
import { schritteKarte } from '../live/schritte_route.ts';
import { befundeVon, befundHinweise } from '../live/schritte_befunde.ts';
import { LEISE_DB } from '../live/schritte.ts';
import { ALLE_STROEME } from '../../../contract/streams.ts';
import { istStilleText, taubHinweiseVon } from '../live/schritte_hints.ts';

/** Sections named in one answer; more are counted in `weitere_abschnitte`. */
export const MAX_ABSCHNITTE = 8;
/** Hints per section. */
export const MAX_HINWEISE_JE_ABSCHNITT = 3;
/** Distinct sets evaluated for one answer (each costs a check child or two); the rest is counted in `ungeprueft_abschnitte`. */
export const MAX_GEPRUEFT = 12;

export interface Satz { takt: number; muster: Map<number, string> }
export interface Abschnitt { ab_takt: number; hinweise: string[] }
export interface BogenPruefung { abschnitte?: Abschnitt[]; weitere_abschnitte?: number; ungeprueft_abschnitte?: number; geprueft?: true }

const schluesselVon = (m: ReadonlyMap<number, string>): string => [...m].sort((a, b) => a[0] - b[0]).map(([s, t]) => `${s}\u0000${t}`).join('\u0001');

/**
 * The highest level a stream's fader reaches in the bars [von, bis) of a track: where it stands at `von` (the last move before, else `jetzt`), every level a
 * move takes it to before `bis`, and both ends of a ramp that runs into the section. undefined: no move and no known level (the fader counts as open).
 */
export function hoechsterPegel(fahrten: readonly Fahrt[], strom: number, jetzt: number | undefined, von: number, bis: number): number | undefined {
  const ziel = `erz/${strom}/fader`;
  let stand = jetzt, hoch: number | undefined;
  const nimm = (x: number | undefined): void => { if (x !== undefined) hoch = hoch === undefined ? x : Math.max(hoch, x); };
  for (const f of fahrten.filter((x) => x.ziel === ziel && typeof x.nach === 'number').sort((a, b) => a.ab_takt - b.ab_takt)) {
    if (f.ab_takt >= bis) break;
    if (f.ab_takt + (f.takte ?? 0) > von) { nimm(stand); nimm(f.nach); }   // it moves inside the section
    stand = f.nach;
  }
  nimm(stand);
  return hoch;
}

/**
 * The sets of patterns that sound together, one per bar where the set changes, in time order. A stream keeps the pattern of its last move until its next one;
 * a stream with no move yet is not in the set (it keeps what plays there now). A bar that only repeats the set before it is no section.
 */
export function abschnittsSaetze(fahrten: readonly Fahrt[]): Satz[] {
  const zuege = fahrten.flatMap((f, i) => {
    const st = STROM_ZIEL.exec(f.ziel);
    return st && typeof f.muster === 'string' ? [{ strom: Number(st[1]), takt: f.ab_takt, text: f.muster, i }] : [];
  });
  const grenzen = [...new Set(zuege.map((z) => z.takt))].sort((a, b) => a - b);
  const saetze: Satz[] = [];
  let letzt = '';
  for (const b of grenzen) {
    const muster = new Map<number, string>();
    for (const z of zuege.filter((x) => x.takt <= b).sort((p, q) => p.takt - q.takt || p.i - q.i)) muster.set(z.strom, z.text);
    const k = schluesselVon(muster);
    if (k === letzt) continue;
    letzt = k;
    saetze.push({ takt: b, muster });
  }
  return saetze;
}

type Ergebnis = { hinweise: string[]; ganz: boolean };

// the hints of one set: the patterns are checked (once per stream and text), the step map is taken with all of them in place and the faders at `pegel`
async function pruefeSatz(this: Oberflaeche, s: Satz, pegel: ReadonlyMap<number, number>, fakten: Map<string, MusterFakten | null>): Promise<Ergebnis> {
  const aktiv = [...s.muster].filter(([, text]) => !istStilleText(text));
  const offen = aktiv.filter(([strom, text]) => !fakten.has(`${strom}\u0000${text}`));
  if (offen.length > 0) {
    const pr = await pruefeAlle.call(this, offen.map(([strom, text]) => ({ strom, text, bezeichnung: null })));
    if ('code' in pr) {
      const strom = typeof pr.j.strom === 'number' ? pr.j.strom : offen[0][0];
      return { hinweise: [`stream ${strom}: the pattern from bar ${s.takt} does not evaluate (${String(pr.j.fehler ?? 'unknown error')}): the write at that bar would be refused.`], ganz: false };
    }
    for (const [strom, text] of offen) fakten.set(`${strom}\u0000${text}`, pr.fakten[strom] ?? null);
  }
  const von = (strom: number, text: string): MusterFakten | null => fakten.get(`${strom}\u0000${text}`) ?? null;
  // 1. the stream cannot sound the pattern (wave 25)
  const w25 = new Map(aktiv.map(([strom, text]) => [strom, stromHinweise(strom, von(strom, text), stromZustand.call(this, strom))]));
  const aus: string[] = [...new Set([...w25.values()].flat())];
  // 2. the step map findings the patterns of the set take part in (wave 26); a stream that cannot sound the pattern takes part in none
  let ganz = true;
  const kandidaten = [...s.muster].map(([strom, text]) => ({ strom, text }));
  const k = await schritteKarte.call(this, { takte: 1, kandidaten }).catch(() => null);
  if (k === null || 'code' in k) ganz = false;
  else {
    for (const st of k.karte.stroeme) st.fader_db = pegel.get(st.strom);
    for (const [strom] of aktiv) {
      if (w25.get(strom)!.length > 0) continue;
      // openOnly: the track's own fader moves say what is heard in this section, so a stream that stays closed clashes with nothing
      for (const h of befundHinweise(befundeVon(k.karte, { strom }, { openOnly: true }), MAX_HINWEISE_JE_ABSCHNITT)) if (!aus.includes(h)) aus.push(h);
    }
  }
  // 3. the rest: fields that do nothing on the stream
  for (const [strom, text] of aktiv) {
    if (w25.get(strom)!.length > 0) continue;
    for (const h of taubHinweiseVon.call(this, strom, von(strom, text))) if (!aus.includes(h)) aus.push(h);
  }
  return { hinweise: aus.slice(0, MAX_HINWEISE_JE_ABSCHNITT), ganz };
}

/** The check of an arc or track: per section the hints, or `geprueft: true` when everything was checked and nothing was found. {} when the moves carry no pattern. */
export async function bogenPruefen(this: Oberflaeche, fahrten: readonly Fahrt[]): Promise<BogenPruefung> {
  const saetze = abschnittsSaetze(fahrten);
  if (saetze.length === 0) return {};
  const fakten = new Map<string, MusterFakten | null>();
  const ergebnisse = new Map<string, Ergebnis>();
  let ungeprueft = 0;
  const abschnitte: Abschnitt[] = [];
  let vollstaendig = true;
  for (const [i, s] of saetze.entries()) {
    const pegel = new Map<number, number>();
    for (const strom of ALLE_STROEME) {
      const db = hoechsterPegel(fahrten, strom, this.stand.regler[`erz/${strom}/fader`], s.takt, saetze[i + 1]?.takt ?? Infinity);
      if (db !== undefined) pegel.set(strom, db);
    }
    // the same patterns with other streams closed are another picture
    const k = `${schluesselVon(s.muster)}\u0002${[...pegel].filter(([, db]) => db <= LEISE_DB).map(([strom]) => strom).join(',')}`;
    let e = ergebnisse.get(k);
    if (!e) {
      if (ergebnisse.size >= MAX_GEPRUEFT) { ungeprueft++; continue; }
      try { e = await pruefeSatz.call(this, s, pegel, fakten); } catch { e = { hinweise: [], ganz: false }; }
      ergebnisse.set(k, e);
    }
    if (!e.ganz) vollstaendig = false;
    if (e.hinweise.length > 0) abschnitte.push({ ab_takt: s.takt, hinweise: e.hinweise });
  }
  return {
    ...(abschnitte.length > 0 ? { abschnitte: abschnitte.slice(0, MAX_ABSCHNITTE) } : {}),
    ...(abschnitte.length > MAX_ABSCHNITTE ? { weitere_abschnitte: abschnitte.length - MAX_ABSCHNITTE } : {}),
    ...(ungeprueft > 0 ? { ungeprueft_abschnitte: ungeprueft } : {}),
    ...(abschnitte.length === 0 && ungeprueft === 0 && vollstaendig ? { geprueft: true as const } : {}),
  };
}
