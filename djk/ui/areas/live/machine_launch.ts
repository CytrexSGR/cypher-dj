// The launches of a machine (POST /maschine/start and /stopp, moved out of machine.ts) and what waits on its tracks. The core holds ONE pending launch
// per track: a newer one replaces it, there is no queue. So the answer names what it replaced (`replaced`): a launch the core has not run yet, or one
// an automation track still holds for a bar up to the new one. An automation track launches through the same code with its own beat (`intern`).
import type { Projekt, Spur, MaschinenRaster } from '../../project/model.ts';
import { MASCHINEN_ZELLEN } from '../../project/model.ts';
import { ohneWartende, startEintrag, stoppEintrag, type Lauf } from '../../project/machine_history.ts';
import type { Antwort } from '../proj/session.ts';
import { maschineAm } from './machine_am.ts';
import { ganz, nurFelder, rasterArg, ungueltig, type PlatzNr } from './machine_arg.ts';
import { ketteArg, type MaschinenKetten } from './machine_chain.ts';
import type { Spiegel } from './machine_run.ts';
import type { VerlaufSpeicher } from './machine_history_store.ts';

type Quelle = 'andreas' | 'cypher';
type Maschine = NonNullable<ReturnType<typeof maschineAm>>;
const EPS = 1e-6;

/** One waiting launch that a newer one replaced: pattern (null = a stop), the bar it waited for, the units, and the automation track that held it. */
export type Replaced = { platz: number; muster: number | null; takt: number; spuren: number[]; track?: string };
export type Pending = { einheit: number; muster: number | null; ab_beat: number };
/** A launch of an automation track: its beat instead of a grid, `ohne` = units a newer launch took out of it. */
export interface LaunchIntern { ab_beat: number; ohne?: number[] }
// What a launch brings to the knobs while its track still plays something else: the kit of the cell, then the values sent for this very start (`start`)
type Waiting = { platz: PlatzNr; nr: number; muster: number; ab: number; bereich: string; start: Record<string, number> };

/** Units that waited for the same pattern on the same beat become one entry. */
export function replacedList(platz: number, liste: readonly Pending[], proTakt: number): Replaced[] {
  const aus = new Map<string, Replaced>();
  for (const x of liste) {
    const k = `${x.muster}/${x.ab_beat}`;
    const r = aus.get(k) ?? { platz, muster: x.muster, takt: Math.floor(x.ab_beat / proTakt + EPS) + 1, spuren: [] };
    r.spuren.push(x.einheit);
    aus.set(k, r);
  }
  return [...aus.values()];
}

export interface LaunchHost {
  projekt(): Projekt | undefined;
  brauche(d: Record<string, unknown>, quelle: Quelle): { p: Projekt; platz: PlatzNr; e: Maschine };
  ziel(p: Projekt, platz: PlatzNr, raster: MaschinenRaster, spur?: number): number;
  ketten: MaschinenKetten;
  merke: VerlaufSpeicher['merke'];   // the launch history of the live container
  fill(platz: PlatzNr): 0 | 1;
  sende(adresse: string, felder: Record<string, unknown>): number;
  alle<T>(ids: number[], marken: T[]): Promise<{ abgelehnt: { spur: T; grund: string }[]; ok: T[] }>;
  bereich(): string;
  kit(bereich: string, platz: PlatzNr, s: Spur, nr: number, regler: Record<string, number>): void;
  spiegel(id: string): Spiegel | undefined;
  beatJetzt(): number | null;
  proTakt(): number;
  /** Takes the launches that automation tracks still hold for these units up to `bis` out of them, and names them. */
  planned?(platz: number, einheiten: number[], bis: number, quelle: Quelle): Replaced[];
}

export class Launches {
  // the last launch sent per track id: the mirror of /zustand/zelle learns it a moment later
  private readonly gesendet = new Map<string, { muster: number | null; ab_beat: number }>();
  private readonly waiting = new Map<string, Waiting[]>();   // per track id: at most the one that is due and the one behind it
  private readonly h: LaunchHost;
  constructor(h: LaunchHost) { this.h = h; }

  /** The mirror of a track: with another waiting launch it knows better than what was sent; a launch it reports as running brings its knob values. */
  spiegelNeu(id: string, wartendNeu = true): void {
    if (wartendNeu) this.gesendet.delete(id);
    const x = this.h.spiegel(id), liste = this.waiting.get(id);
    if (!x || !liste) return;
    const laeuft = (w: Waiting) => x.zelle === w.muster && Math.abs(x.ab_beat - w.ab) <= EPS;
    for (const w of liste.filter(laeuft)) this.takeValues(id, w);
    this.waiting.set(id, liste.filter((w) => !laeuft(w) && !(x.zelle > 0 && x.ab_beat > w.ab + EPS)));   // passed by another one: never
  }
  vergiss(): void { this.gesendet.clear(); this.waiting.clear(); }

  /** A cell start the core accepted for track `nr`: its kit goes into the value map when the core runs it, at once on a track that plays nothing. */
  kitAbStart(platz: PlatzNr, nr: number, muster: number, ab: number): void {
    const s = maschineAm(this.h.projekt(), platz)?.spuren[nr - 1];
    if (!s) return;
    this.replaceWaiting(s.id);
    const w: Waiting = { platz, nr, muster, ab, bereich: this.h.bereich(), start: {} }, x = this.h.spiegel(s.id);
    if (!x || !(x.zelle > 0) || (x.zelle === muster && Math.abs(x.ab_beat - ab) <= EPS)) this.takeValues(s.id, w);
    else this.waiting.set(s.id, [...this.waiting.get(s.id) ?? [], w]);
  }

  /** A value sent for the start on `ab` (/k/arr/geraet_wert_start). true: it waits with that start; false: nothing waits there, it goes into the map now. */
  startValue(id: string, ab: number, param: string, wert: number): boolean {
    const w = this.waiting.get(id)?.find((x) => Math.abs(x.ab - ab) <= EPS);
    if (w) w.start[param] = wert;
    return w !== undefined;
  }

  /** True while a start on `ab` has not brought its knob values yet (the mirror has not reported the cell). */
  waitsAt(ab: number): boolean { return [...this.waiting.values()].some((l) => l.some((w) => Math.abs(w.ab - ab) <= EPS)); }

  // the core holds ONE pending launch per track: a newer one replaces whatever had not started yet
  private replaceWaiting(id: string): void {
    const beat = this.h.beatJetzt();
    this.waiting.set(id, (this.waiting.get(id) ?? []).filter((w) => beat !== null && w.ab <= beat + EPS));
  }

  private takeValues(id: string, w: Waiting): void {
    const e = maschineAm(this.h.projekt(), w.platz), s = e?.spuren[w.nr - 1];
    if (!e || s?.id !== id || this.h.bereich() !== w.bereich) return;
    const werte = { ...(e.m.perform ? {} : s.mzellen?.[w.muster - 1]?.regler ?? {}), ...w.start };   // a perform machine launches without kits
    if (Object.keys(werte).length) this.h.kit(w.bereich, w.platz, s, w.nr, werte);
  }

  /** What waits on the tracks of the machine of `platz` and has not run yet. */
  pending(platz: number): Pending[] {
    const e = maschineAm(this.h.projekt(), platz as PlatzNr), beat = this.h.beatJetzt();
    const steht = (ab: number) => beat === null || ab > beat + EPS;
    return (e?.spuren ?? []).flatMap((s, i) => {
      const eigen = this.gesendet.get(s.id), x = this.h.spiegel(s.id);
      if (eigen && steht(eigen.ab_beat)) return [{ einheit: i + 1, ...eigen }];
      return x && x.wartend >= 0 && steht(x.wartend_ab) ? [{ einheit: i + 1, muster: x.wartend > 0 ? x.wartend : null, ab_beat: x.wartend_ab }] : [];
    });
  }

  /** Takes the launches that wait for `ab` on these units back from the core (/k/arr/zelle_verwerfen, all in one go) and shows the knobs `werte`
   *  again that the launch had written into the value map. Answers the units it was taken back on (not: it had run, or an older core). */
  async verwerfe(platz: PlatzNr, units: { einheit: number; werte: Record<string, number> }[], ab: number, quelle: Quelle): Promise<number[]> {
    const e = maschineAm(this.h.projekt(), platz), alle = units.flatMap((u) => { const s = e?.spuren[u.einheit - 1]; return s ? [{ ...u, s }] : []; });
    if (!alle.length) return [];
    const ids = alle.map((x) => this.h.sende('/k/arr/zelle_verwerfen', { quelle, spur: x.s.id, ab_beat: ab }));
    const ok = await this.h.alle(ids, alle).then((r) => r.ok, () => []);   // every one refused: nothing taken back
    for (const x of ok) {
      this.gesendet.delete(x.s.id);
      const liste = this.waiting.get(x.s.id) ?? [], rest = liste.filter((w) => Math.abs(w.ab - ab) > EPS);
      if (rest.length < liste.length) this.waiting.set(x.s.id, rest);   // it never reached the map: nothing to show again
      else this.h.kit(this.h.bereich(), platz, x.s, x.einheit, x.werte);
    }
    return ok.map((x) => x.einheit);
  }

  // A launch that takes every track of the machine drops what still waited from the history: those launches never run
  private history(whole: boolean): (l: Lauf[]) => Lauf[] { return (l) => (whole ? ohneWartende(l, this.h.beatJetzt()) : l); }

  // `spur` (1..member count): a unit launch, only that machine track gets its message; the answer lists only that track. Unit launches are NOT recorded in
  // the launch history (machine-wide launches are).
  private spurArg(d: Record<string, unknown>, e: Maschine): number | undefined {
    if (d.spur === undefined) return undefined;
    const n = ganz(d, 'spur', 1, 16);
    if (n > e.spuren.length) ungueltig(`spur ${n}: this machine has ${e.spuren.length} tracks`);
    return n;
  }

  // one message per track of `alle`, all with the same ab_beat (muster null = stop); answers the accepted units and what they had waiting
  private async sende(platz: PlatzNr, alle: { s: Spur; nr: number }[], muster: (nr: number) => number | null, ab: number, quelle: Quelle) {
    const nr = alle.map((x) => x.nr);
    const vorher = this.pending(platz).filter((x) => nr.includes(x.einheit));
    const ids = alle.map((x) => {
      const m = muster(x.nr);
      this.gesendet.set(x.s.id, { muster: m, ab_beat: ab });
      return m === null
        ? this.h.sende('/k/arr/zelle_stopp', { quelle, spur: x.s.id, ab_beat: ab })
        : this.h.sende('/k/arr/zelle_start', { quelle, spur: x.s.id, zelle: m, ab_beat: ab, versatz_beats: 0 });
    });
    const vergiss = (einheiten: number[]) => { for (const x of alle) if (einheiten.includes(x.nr)) this.gesendet.delete(x.s.id); };
    const r = await this.h.alle(ids, nr).catch((e) => { vergiss(nr); throw e; });
    vergiss(r.abgelehnt.map((x) => x.spur));
    for (const x of alle) if (r.ok.includes(x.nr)) this.replaceWaiting(x.s.id);
    const weg = vorher.filter((x) => r.ok.includes(x.einheit) && (x.muster !== muster(x.einheit) || Math.abs(x.ab_beat - ab) > EPS));
    return { ...r, replaced: replacedList(platz, weg, this.h.proTakt()) };
  }

  private replacedFeld(platz: PlatzNr, ok: number[], ab: number, quelle: Quelle, kern: Replaced[], intern?: LaunchIntern): { replaced?: Replaced[] } {
    const plan = intern || ok.length === 0 ? [] : this.h.planned?.(platz, ok, ab, quelle) ?? [];
    const replaced = [...kern, ...plan];
    return replaced.length > 0 ? { replaced } : {};
  }

  async start(d: Record<string, unknown>, quelle: Quelle, intern?: LaunchIntern): Promise<Antwort> {
    nurFelder(d, ['platz', 'muster', 'kette', 'raster', 'spur']);
    if ((d.muster === undefined) === (d.kette === undefined)) ungueltig('muster or kette: exactly one of them expected');
    const muster0 = d.muster === undefined ? 0 : ganz(d, 'muster', 1, MASCHINEN_ZELLEN);
    const raster = d.raster === undefined ? undefined : rasterArg(d.raster);
    const { p, platz, e } = this.h.brauche(d, quelle);
    const spur = this.spurArg(d, e);
    const kette = d.kette === undefined ? null
      : ketteArg(d.kette, MASCHINEN_ZELLEN, (m) => e.spuren.some((s, i) => (spur === undefined || i + 1 === spur) && (s.mzellen?.[m - 1] ?? null) !== null));
    const muster = kette ? kette[0] : muster0;
    this.h.ketten.beende(platz, spur === undefined ? 'alle' : [spur]);   // a manual launch ends the chains it touches, before it sends
    const ab = intern?.ab_beat ?? this.h.ziel(p, platz, raster ?? e.m.raster, spur);
    // one message per machine track (or the one unit): a filled slot starts, an empty one stops (C2)
    const alle = e.spuren.map((s, i) => ({ s, nr: i + 1 })).filter((x) => (spur === undefined || x.nr === spur) && !intern?.ohne?.includes(x.nr));
    const nr = alle.map((x) => x.nr);
    const fuellt = new Map(alle.map((x) => [x.nr, (x.s.mzellen?.[muster - 1] ?? null) !== null]));
    const r = await this.sende(platz, alle, (n) => (fuellt.get(n) ? muster : null), ab, quelle);
    const gut = new Set(r.ok);
    const j = { ok: true, ab_beat: ab, gestartet: nr.filter((n) => fuellt.get(n) && gut.has(n)), gestoppt: nr.filter((n) => !fuellt.get(n) && gut.has(n)),
      ...(r.abgelehnt.length ? { abgelehnt: r.abgelehnt.map((x) => ({ spur: x.spur, grund: x.grund })) } : {}),
      ...this.replacedFeld(platz, r.ok, ab, quelle, r.replaced, intern) };
    for (const x of alle) if (fuellt.get(x.nr) && gut.has(x.nr)) this.kitAbStart(platz, x.nr, muster, ab);   // the core applies the kit of a started cell
    if (kette && r.abgelehnt.length === 0) this.h.ketten.starte(platz, spur ?? 'maschine', kette, ab, quelle);
    if (spur !== undefined) return { code: 200, j };
    // history: a launch that reached a track starts or joins a run; an accepted stop (an empty slot on every track) ends it
    const gilt = this.history(!intern?.ohne?.length && !r.abgelehnt.length);
    if (j.gestartet.length > 0) this.h.merke(platz, (l) => startEintrag(gilt(l), muster, ab, this.h.fill(platz)));
    else if (j.gestoppt.length > 0) this.h.merke(platz, (l) => stoppEintrag(gilt(l), ab), true);
    return { code: 200, j };
  }

  async stopp(d: Record<string, unknown>, quelle: Quelle, intern?: LaunchIntern): Promise<Antwort> {
    nurFelder(d, ['platz', 'raster', 'spur']);
    const raster = d.raster === undefined ? undefined : rasterArg(d.raster);
    const { p, platz, e } = this.h.brauche(d, quelle);
    const spur = this.spurArg(d, e);
    const ab = intern?.ab_beat ?? this.h.ziel(p, platz, raster ?? e.m.raster, spur);
    this.h.ketten.beende(platz, spur === undefined ? 'alle' : [spur]);
    const alle = e.spuren.map((s, i) => ({ s, nr: i + 1 })).filter((x) => (spur === undefined || x.nr === spur) && !intern?.ohne?.includes(x.nr));
    const r = await this.sende(platz, alle, () => null, ab, quelle);
    const gilt = this.history(!intern?.ohne?.length && !r.abgelehnt.length);
    if (r.ok.length > 0 && spur === undefined) this.h.merke(platz, (l) => stoppEintrag(gilt(l), ab), true);
    const abgelehnt = r.abgelehnt.map((x) => ({ spur: x.spur, grund: x.grund }));
    return { code: 200, j: { ok: true, ab_beat: ab, ...(abgelehnt.length ? { abgelehnt } : {}), ...this.replacedFeld(platz, r.ok, ab, quelle, r.replaced, intern) } };
  }
}
