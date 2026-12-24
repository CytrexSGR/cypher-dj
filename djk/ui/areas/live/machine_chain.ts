// Pattern chains of machines (groovebox housing plan 2, task 7): `start {platz, kette: [1, 1, 2, 3]}` plays pattern 1 twice, then 2, then 3, then starts over,
// for the whole machine or (with `spur`) for one unit. Runtime state of the page server, never project data. A chain waits for the launch mirror: when the
// scope's first filled track plays the run it waits for (pattern and anchor), the next run is queued at once, at the end of the current run or, when the
// report came late, at the first pass end that is still ahead of now plus the launch lead. A manual start or stopp ends the chains it touches; a refused
// queued launch ends the chain with `kette_abgelehnt`; a new core generation and a cleared or replaced machine end the chains.
import { ProjFehler } from '../proj/session.ts';
import { LOOP_VORLAUF_MS } from './loopdeck_bar.ts';
import type { Spiegel } from './machine_run.ts';
import type { PlatzNr, Quelle } from './machine_notes.ts';

export type KettenStand = { muster: number[]; pos: number };
export type KettenZustand = { maschine: KettenStand | null; spuren: (KettenStand | null)[] };
export type Scope = number | 'maschine';
export interface KettenHost {
  sende(adresse: string, felder: Record<string, unknown>): number;
  quittung(id: number): Promise<number>;                                     // throws ProjFehler on a refusal
  spiegel(spur_id: string): Spiegel | undefined;
  spuren(platz: PlatzNr): { id: string; gefuellt(muster: number): boolean }[];   // the machine tracks in machine order; [] without a machine
  gruppe(platz: PlatzNr): string | null;                                      // the id of the machine group on the place
  pass(platz: PlatzNr, scope: Scope, muster: number): number | null;          // one pass of that pattern in core beats
  beatJetzt(): number | null;
  uhrBpm(): number | null;
  kit(platz: PlatzNr, nr: number, muster: number, ab_beat: number): void;     // the kit rule of start for a launched cell
  verteile(f: Record<string, unknown>): void;
  log(o: Record<string, unknown>): void;
  verlauf(platz: PlatzNr, muster: number, ab_beat: number): void;             // machine-wide launches are recorded in the launch history
}

const EPS = 1e-6;
const KETTE_MAX = 16;

// consecutive equal entries are one run; pos = index in the chain of the run's first entry
export function kettenLaeufe(kette: number[]): { muster: number; durchlaeufe: number; pos: number }[] {
  const r: { muster: number; durchlaeufe: number; pos: number }[] = [];
  kette.forEach((m, i) => {
    const l = r.at(-1);
    if (l && l.muster === m) l.durchlaeufe++; else r.push({ muster: m, durchlaeufe: 1, pos: i });
  });
  return r;
}

// the end of the run (ab_beat + durchlaeufe * pass), later by whole passes until it is ahead of now plus the lead: a late report never queues the past
export function naechsterStart(o: { ab_beat: number; durchlaeufe: number; passBeats: number; beatJetzt: number; vorlaufBeats: number }): number {
  let ab = o.ab_beat + o.durchlaeufe * o.passBeats;
  const frueh = o.beatJetzt + o.vorlaufBeats;
  if (ab < frueh) ab += Math.ceil((frueh - ab) / o.passBeats - 1e-9) * o.passBeats;
  return ab;
}

// the argument `kette` of a start: 1..16 entries of 1..16 (`gefuellt(m)`: the pattern holds a cell on a track of the scope)
export function ketteArg(roh: unknown, max: number, gefuellt: (muster: number) => boolean): number[] {
  const ungueltig = (text: string): never => { throw new ProjFehler(400, 'argument_ungueltig', { text }); };
  if (!Array.isArray(roh) || roh.length < 1 || roh.length > KETTE_MAX) return ungueltig(`kette: a list of 1..${KETTE_MAX} patterns expected`);
  for (const m of roh) if (typeof m !== 'number' || !Number.isInteger(m) || m < 1 || m > max) return ungueltig(`kette: patterns are integers 1..${max}`);
  for (const m of roh as number[]) if (!gefuellt(m)) return ungueltig(`kette: pattern ${m} is empty`);
  return roh as number[];
}

export interface Kette {
  platz: PlatzNr; scope: Scope; gruppe: string | null; quelle: Quelle; kette: number[];
  runs: { muster: number; durchlaeufe: number; pos: number }[];
  gesehen: number;                          // index of the run seen playing last; -1 before the first one
  erwartet: { idx: number; ab: number };    // the run whose start the mirror has to show next
  flug: boolean; zu: boolean;
}

export class MaschinenKetten {
  private readonly ketten = new Map<string, Kette>();
  private readonly gesendet = new Map<PlatzNr, string>();
  private readonly h: KettenHost;
  constructor(h: KettenHost) { this.h = h; }

  private schluessel = (platz: PlatzNr, scope: Scope): string => `${platz}/${scope}`;

  stand(platz: PlatzNr): KettenZustand {
    const st = (k: Kette | undefined): KettenStand | null => (k ? { muster: [...k.kette], pos: k.gesehen < 0 ? 0 : k.runs[k.gesehen].pos } : null);
    return { maschine: st(this.ketten.get(this.schluessel(platz, 'maschine'))),
      spuren: this.h.spuren(platz).map((_, i) => st(this.ketten.get(this.schluessel(platz, i + 1)))) };
  }

  private melde(platz: PlatzNr, extra: Record<string, unknown> = {}): void {
    const s = this.stand(platz), text = JSON.stringify(s);
    const leer = s.maschine === null && s.spuren.every((x) => x === null);
    if ((this.gesendet.get(platz) ?? (leer ? text : '')) === text && Object.keys(extra).length === 0) return;
    this.gesendet.set(platz, text);
    this.h.verteile({ platz, kette: s, ...extra });
  }

  // the run that plays now is `ab_beat` of the launch that was just accepted (run 0); the chain then waits for the mirror
  starte(platz: PlatzNr, scope: Scope, kette: number[], ab_beat: number, quelle: Quelle = 'andreas'): void {
    const runs = kettenLaeufe(kette);
    this.ketten.set(this.schluessel(platz, scope), { platz, scope, gruppe: this.h.gruppe(platz), quelle, kette: [...kette], runs, gesehen: -1,
      erwartet: { idx: 0, ab: ab_beat }, flug: false, zu: false });
    this.melde(platz);
  }

  // a manual launch or stop of these units ends their chains and the machine chain; 'alle' (machine-wide) ends every chain of the place
  beende(platz: PlatzNr, spuren: number[] | 'alle'): void {
    let n = 0;
    for (const k of [...this.ketten.values()]) {
      if (k.platz !== platz) continue;
      if (spuren === 'alle' || k.scope === 'maschine' || spuren.includes(k.scope)) { this.ende(k); n++; }
    }
    if (n > 0) this.melde(platz);
  }

  private ende(k: Kette): void { k.zu = true; this.ketten.delete(this.schluessel(k.platz, k.scope)); }

  /** The chains a launch of these units would end, as they are now (for a launch that may be taken back). */
  merke(platz: PlatzNr, spuren: number[] | 'alle'): Kette[] {
    return [...this.ketten.values()].filter((k) => k.platz === platz && (spuren === 'alle' || k.scope === 'maschine' || spuren.includes(k.scope)))
      .map((k) => ({ ...k }));
  }

  /** Chains of a launch that was taken back go on. The next run such a chain had queued left the core with that launch: it is sent again. */
  setzeFort(alte: readonly Kette[]): void {
    for (const alt of alte) {
      const key = this.schluessel(alt.platz, alt.scope);
      if (this.ketten.has(key) || this.h.gruppe(alt.platz) !== alt.gruppe) continue;
      const k: Kette = { ...alt, flug: false, zu: false };
      this.ketten.set(key, k);
      this.melde(k.platz);
      if (k.gesehen === k.erwartet.idx) { this.pruefe(k); continue; }
      const lauf = k.runs[k.erwartet.idx], jetzt = this.h.beatJetzt(), pass = this.h.pass(k.platz, k.scope, lauf.muster);
      let ab = k.erwartet.ab;
      if (jetzt !== null && pass !== null && pass > 0 && ab <= jetzt) ab += Math.ceil((jetzt - ab) / pass + EPS) * pass;
      k.erwartet = { idx: k.erwartet.idx, ab }; k.flug = true;
      void this.starteLauf(k, this.zielSpuren(k), lauf.muster, ab);
    }
  }

  // the machine of a place was cleared or replaced: its chains end
  behalte(): void {
    const plaetze = new Set<PlatzNr>();
    for (const k of [...this.ketten.values()]) if (this.h.gruppe(k.platz) !== k.gruppe) { this.ende(k); plaetze.add(k.platz); }
    for (const p of plaetze) this.melde(p);
  }

  vergiss(): void {
    const plaetze = new Set([...this.ketten.values()].map((k) => k.platz));
    for (const k of [...this.ketten.values()]) this.ende(k);
    for (const p of plaetze) this.melde(p);
  }

  // every mirror change of a track of `platz`, and every /uhr (platz omitted): a chain whose run is on shows its next run
  spiegelGeaendert(platz?: PlatzNr): void {
    for (const k of [...this.ketten.values()]) if (platz === undefined || k.platz === platz) this.pruefe(k);
  }

  private zielSpuren(k: Kette): { id: string; nr: number; gefuellt(muster: number): boolean }[] {
    return this.h.spuren(k.platz).map((s, i) => ({ ...s, nr: i + 1 })).filter((s) => k.scope === 'maschine' || s.nr === k.scope);
  }

  private pruefe(k: Kette): void {
    if (k.flug || k.zu) return;
    const e = k.erwartet, lauf = k.runs[e.idx];
    const erste = this.zielSpuren(k).find((s) => s.gefuellt(lauf.muster));
    const sp = erste ? this.h.spiegel(erste.id) : undefined;
    if (!sp || sp.zelle !== lauf.muster || Math.abs(sp.ab_beat - e.ab) > EPS) return;
    if (k.gesehen !== e.idx) { k.gesehen = e.idx; this.melde(k.platz); }
    const jetzt = this.h.beatJetzt(), bpm = this.h.uhrBpm(), pass = this.h.pass(k.platz, k.scope, lauf.muster);
    if (jetzt === null || bpm === null) return;   // no clock yet: the next /uhr asks again
    if (pass === null || !(pass > 0)) { this.abbruch(k, `pattern ${lauf.muster} has no pass length`); return; }
    const idx = (e.idx + 1) % k.runs.length, nach = k.runs[idx].muster;
    const ab = naechsterStart({ ab_beat: e.ab, durchlaeufe: lauf.durchlaeufe, passBeats: pass, beatJetzt: jetzt, vorlaufBeats: LOOP_VORLAUF_MS * bpm / 60000 });
    const ziel = this.zielSpuren(k);
    if (!ziel.some((s) => s.gefuellt(nach))) { this.abbruch(k, `pattern ${nach} is empty`); return; }   // emptied since the chain began
    k.erwartet = { idx, ab }; k.flug = true;
    void this.starteLauf(k, ziel, nach, ab);
  }

  // the chain cannot go on for a reason of its own (no refusal of the core): it ends quietly
  private abbruch(k: Kette, text: string): void { this.ende(k); this.h.log({ ereignis: 'maschine_kette_ende', platz: k.platz, text }); this.melde(k.platz); }

  private async starteLauf(k: Kette, ziel: { id: string; nr: number; gefuellt(muster: number): boolean }[], muster: number, ab: number): Promise<void> {
    const quelle = k.quelle;
    const ids = ziel.map((s) => (s.gefuellt(muster)
      ? this.h.sende('/k/arr/zelle_start', { quelle, spur: s.id, zelle: muster, ab_beat: ab, versatz_beats: 0 })
      : this.h.sende('/k/arr/zelle_stopp', { quelle, spur: s.id, ab_beat: ab })));
    const r = await Promise.allSettled(ids.map((id) => this.h.quittung(id)));
    k.flug = false;
    if (k.zu) return;   // a manual launch ended the chain while the receipts were out
    const bad = r.find((x) => x.status === 'rejected') as PromiseRejectedResult | undefined;
    if (bad) {
      this.ende(k);
      const grund = bad.reason instanceof ProjFehler ? bad.reason.fehler : String(bad.reason);
      this.h.log({ ereignis: 'maschine_kette_abgelehnt', platz: k.platz, muster, grund });
      this.melde(k.platz, { fehler: 'kette_abgelehnt', text: 'the chain stopped: the core refused its next launch' });
      return;
    }
    ziel.forEach((s) => { if (s.gefuellt(muster)) this.h.kit(k.platz, s.nr, muster, ab); });
    if (k.scope === 'maschine') this.h.verlauf(k.platz, muster, ab);
    this.pruefe(k);
  }
}
