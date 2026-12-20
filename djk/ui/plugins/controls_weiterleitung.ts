// Strand 2 slice 2 task 2.3: forwards the moves of the knob rows `plug/<h>/k<m>` (/e/hand) to the plugin parameter that knob m of host stage h drives
// (`Insert.regler[m-1]`). Pattern of areas/hostlernen/weiterleitung.ts: per (insert, index) at most one call in flight, the latest value wins.
// A plugin lane on the same index wins while the transport plays (as chain lanes do). Pickup: the rows are set to the plugin's current values.
import { alleInserts, pluginLanen, type Projekt } from '../project/model.ts';

export const KNOPF_PFAD = /^plug\/([1-8])\/k([1-9]|1[0-6])$/;
/** ADR 052: the knob rows of a plugin INSTRUMENT host (the production host `arr<s>`), driven only by the page assignment of the instrument track in front */
export const KNOPF_PFAD_INSTRUMENT = /^plugi\/([1-2])\/k([1-9]|1[0-6])$/;

interface Antwort { ok: boolean; fehler?: string }
export interface ReglerAbhaengig {
  projekt(): Projekt | null;
  /** the user path of the host manager (`HostVerwaltung.param`: marks the plugin state for saving) */
  param(insertId: string, werte: Record<string, number>, abbildung?: 0 | 1): Promise<Antwort>;
  /** `HostVerwaltung.parameter`: the plugin's parameters, each with its current value 0..1 */
  parameter(insertId: string): Promise<{ ok: true; parameter: Record<string, unknown>[] } | { ok: false; fehler: string }>;
  /** the host bridge's `setzeRegler`: a core row to a value (the pickup) */
  setzeRegler(pfad: string, wert: number): Promise<unknown>;
  /** ADR 052: `InstrumentWirte.param` / `.parameter` of the plugin instrument of a track (absent: no instrument rows are forwarded) */
  paramSpur?(spurId: string, werte: Record<string, number>, abbildung?: 0 | 1): Promise<Antwort>;
  parameterSpur?(spurId: string): Promise<{ ok: true; parameter: Record<string, unknown>[] } | { ok: false; fehler: string }>;
  /** the lane player is running (the transport plays) */
  spielt(): boolean;
  log(zeile: Record<string, unknown>): void;
}
interface Stand { laeuft: boolean; neu: number | null }

const klemme = (x: number): number => Math.min(1, Math.max(0, x));

export class ReglerWeiterleitung {
  private readonly dep: ReglerAbhaengig;
  private readonly stand = new Map<string, Stand>();   // `${insert}.${index}`
  /** ADR 049: the page assignment of a host stage (slot -> the plugin parameter of knob row m at [m-1]), set by the controller follow while pages of a plugin are in front.
   *  Volatile (never stored in the project); a knob the hand assigned (`Insert.regler`) wins over it. */
  private readonly seitenbelegung = new Map<number, readonly (number | null)[]>();
  /** ADR 052: the page assignment of an instrument host (slot -> the track in front and the plugin parameter of knob row m at [m-1]); volatile like the one above. */
  private readonly seitenbelegungSpur = new Map<number, { spurId: string; belegung: readonly (number | null)[] }>();
  constructor(dep: ReglerAbhaengig) { this.dep = dep; }

  /** The controller follow tells which parameter each of the 16 rows `plugi/<slot>/k<m>` drives now for the plugin instrument of track `spurId` (null: no pages in front). */
  setzeSeitenbelegungSpur(slot: number, spurId: string, belegung: readonly (number | null)[] | null): void {
    if (belegung === null) { if (this.seitenbelegungSpur.get(slot)?.spurId === spurId) this.seitenbelegungSpur.delete(slot); } else this.seitenbelegungSpur.set(slot, { spurId, belegung });
  }

  /** The track a `plugi/<slot>/k<m>` row drives and its parameter, or null: no pages in front, the track is gone or no longer runs a plugin in that host slot. */
  private spurZiel(slot: number, m: number): { spurId: string; index: number } | null {
    const b = this.seitenbelegungSpur.get(slot);
    const index = b?.belegung[m - 1];
    if (!b || typeof index !== 'number') return null;
    const g = this.dep.projekt()?.spuren.find((x) => x.id === b.spurId)?.geraet;
    return g && g.art === 'wirt' && g.name === 'plugin' && g.slot === slot ? { spurId: b.spurId, index } : null;
  }

  /** The controller follow tells which parameter each of the 16 knob rows of host stage `slot` drives now (null: no pages, only the hand assignment counts). */
  setzeSeitenbelegung(slot: number, belegung: readonly (number | null)[] | null): void {
    if (belegung === null) this.seitenbelegung.delete(slot); else this.seitenbelegung.set(slot, belegung);
  }

  /** The plugin parameter of knob row m (1..16) of a stage: the hand assignment, else the page assignment, else none. `abbildung` 1: the knob is driven by a page, whose
   *  positions are those of the described mapping (a stage of a list, a step, a curve); a hand assignment keeps the older mapping its stored lanes and learned values mean. */
  private indexVon(insert: { slot: number; regler?: (number | null)[] }, m: number): { index: number; abbildung: 0 | 1 } | null {
    const hand = insert.regler?.[m - 1];
    if (typeof hand === 'number') return { index: hand, abbildung: 0 };
    const seite = this.seitenbelegung.get(insert.slot)?.[m - 1];
    return typeof seite === 'number' ? { index: seite, abbildung: 1 } : null;
  }

  ereignis(adresse: string, f: Record<string, unknown>): void {
    if (adresse !== '/e/hand' || typeof f.pfad !== 'string') return;
    const wert = Number(f.wert);
    const mi = KNOPF_PFAD_INSTRUMENT.exec(f.pfad);
    if (mi) {   // ADR 052: a plugin instrument host; no lanes of its own are checked here, the page assignment alone decides
      const z = Number.isFinite(wert) && this.dep.paramSpur ? this.spurZiel(Number(mi[1]), Number(mi[2])) : null;
      if (z) this.anstossen(`spur:${z.spurId}.${z.index}`, klemme(wert), (n) => this.dep.paramSpur!(z.spurId, { [String(z.index)]: n }, 1), { spur: z.spurId, index: z.index });
      return;
    }
    const m = KNOPF_PFAD.exec(f.pfad);
    if (!m) return;
    if (!Number.isFinite(wert)) return;
    const p = this.dep.projekt();
    const x = p ? alleInserts(p).find((i) => i.insert.art === 'host' && i.insert.slot === Number(m[1])) : undefined;
    const ziel = x ? this.indexVon(x.insert, Number(m[2])) : null;
    if (!x || !ziel) return;
    const { index, abbildung } = ziel;
    if (this.dep.spielt() && pluginLanen(x.strang, x.insert.id).some((l) => l.ziel === `plugin.${x.insert.id}.${index}`)) return;   // the lane wins
    this.anstossen(`${x.insert.id}.${index}.${abbildung}`, klemme(wert), (n) => this.dep.param(x.insert.id, { [String(index)]: n }, abbildung), { insert: x.insert.id, index });
  }

  /** One call in flight per key, the latest value wins (`senden` is the host call, `wer` names the target in the log). */
  private anstossen(schluessel: string, wert: number, senden: (n: number) => Promise<Antwort>, wer: Record<string, unknown>): void {
    let s = this.stand.get(schluessel);
    if (!s) { s = { laeuft: false, neu: null }; this.stand.set(schluessel, s); }
    if (s.laeuft) { s.neu = wert; return; }   // coalesce: the running call is followed by the latest value
    s.laeuft = true;
    void this.lauf(s, wert, senden, wer);
  }

  private async lauf(s: Stand, erst: number, senden: (n: number) => Promise<Antwort>, wer: Record<string, unknown>): Promise<void> {
    let n: number | null = erst;
    try {
      while (n !== null) {
        s.neu = null;
        try {
          const r = await senden(n);
          if (!r.ok) this.dep.log({ typ: 'plugin_regler_fehler', ...wer, fehler: r.fehler ?? 'refused' });
        } catch (e) { this.dep.log({ typ: 'plugin_regler_fehler', ...wer, fehler: (e as Error)?.message ?? String(e) }); }
        n = s.neu;
      }
    } finally { s.laeuft = false; }
  }

  /** ADR 052: sets every assigned row `plugi/<slot>/k<m>` of the instrument track in front to the plugin's current position (the pickup of a stage, for a track). */
  async pickupSpur(spurId: string): Promise<void> {
    if (!this.dep.parameterSpur) return;
    const slot = [...this.seitenbelegungSpur].find(([, b]) => b.spurId === spurId)?.[0];
    if (slot === undefined) return;
    const ziele = Array.from({ length: 16 }, (_, m) => this.spurZiel(slot, m + 1));
    if (!ziele.some((z) => z !== null)) return;
    const r = await this.dep.parameterSpur(spurId);
    if (!r.ok) return;
    const werte = new Map(r.parameter.map((q) => [Number(q.index), q] as const));
    await Promise.all(ziele.map(async (z, m) => {
      const q = z ? werte.get(z.index) : undefined;
      const w = q?.position ?? q?.wert;   // a page's row shows the position of the described mapping
      if (typeof w !== 'number' || !Number.isFinite(w)) return;
      try { await this.dep.setzeRegler(`plugi/${slot}/k${m + 1}`, klemme(w)); } catch (e) {
        this.dep.log({ typ: 'plugin_regler_pickup_fehler', spur: spurId, knopf: m + 1, fehler: (e as Error)?.message ?? String(e) });
      }
    }));
  }

  /** Sets every assigned knob row of the stage to the plugin's current value, so an absolute controller continues from there. */
  async pickup(insertId: string): Promise<void> {
    const p = this.dep.projekt();
    const x = p ? alleInserts(p).find((i) => i.insert.id === insertId && i.insert.art === 'host') : undefined;
    if (!x) return;
    const regler = Array.from({ length: 16 }, (_, m) => this.indexVon(x.insert, m + 1));
    if (!regler.some((i) => i !== null)) return;
    const r = await this.dep.parameter(insertId);
    if (!r.ok) return;
    const werte = new Map(r.parameter.map((q) => [Number(q.index), q] as const));
    await Promise.all(regler.map(async (ziel, m) => {
      const q = ziel ? werte.get(ziel.index) : undefined;
      const w = ziel?.abbildung === 1 ? q?.position ?? q?.wert : q?.wert;   // a page's row shows the position of the described mapping
      if (typeof w !== 'number' || !Number.isFinite(w)) return;
      try { await this.dep.setzeRegler(`plug/${x.insert.slot}/k${m + 1}`, klemme(w)); } catch (e) {
        this.dep.log({ typ: 'plugin_regler_pickup_fehler', insert: insertId, knopf: m + 1, fehler: (e as Error)?.message ?? String(e) });
      }
    }));
  }
}
