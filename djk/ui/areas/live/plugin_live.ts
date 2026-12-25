// A foreign plugin instrument in a LIVE host (bass = stream 2, melodie = stream 3): its parameters and a stepped ramp over bars.
// The host answers the same socket protocol as the production plugin hosts (info, params, params_setzen; ui/plugins/instrumentwirte.ts), only the
// socket is wirt-<gruppe>.sock and there is no track id: the group names the host.
//   GET  /plugins/live/<gruppe>/parameter          the parameters of the plugin [{index, name, min, max, vorgabe, einheit, wert 0..1}]
//   POST /plugins/live/<gruppe>/param {werte, takte?}   sets knobs; with takte (1..64) a stepped ramp from the current values to the given ones
// The ramp runs here, on the core clock (fahreRampe), at most 30 writes per second; the call answers at once. A new write on a parameter
// that a running ramp moves takes the parameter out of that ramp (the ramp ends when none is left).
import type { Antwort, Koerper } from '../proj/session.ts';
import { ProjFehler } from '../proj/session.ts';
import type { Quelle } from '../proj/core_path.ts';
import { fahreRampe, type RampeKern, type RampeAuftrag } from './ramp.ts';

export const LIVE_PLUGIN_GRUPPEN = ['bass', 'melodie'] as const;
export const RAMPE_TAKTE_MAX = 64;
export const RAMPE_MAX_PRO_SEKUNDE = 30;

export interface LivePluginAbhaengig {
  /** one command to the socket of the host of the group (rejects on a missing or silent socket) */
  sock(gruppe: string, befehl: Record<string, unknown>, ms: number): Promise<Record<string, unknown>>;
  /** wirt-<gruppe>.json, null without a readable file */
  status(gruppe: string): { art?: unknown; kennung?: unknown } | null;
  kern: RampeKern;
  /** beats per bar of the open project (4 without) */
  proTakt(): number;
  /** the write lock of Cypher's hand for this group (Stop Cypher, AUTO off), null = free */
  sperre(gruppe: string): Record<string, unknown> | null;
  kiGestoppt(): boolean;
  /** how often Cypher's abort has run (/abbruch, Stop Cypher) */
  abbruchZahl?(): number;
  log?(e: Record<string, unknown>): void;
  /** test seam: clock cadence of the ramp */
  rampe?: Partial<Pick<RampeAuftrag, 'warte' | 'jetzt' | 'pollMs' | 'stillMs'>>;
  sockMs?: number;
}

interface Lauf { gruppe: string; aktiv: Set<string> }

export class LivePlugin {
  private readonly d: LivePluginAbhaengig;
  private readonly laeufe = new Set<Lauf>();
  /** settled when every started ramp has ended (tests wait for it) */
  private offen: Promise<unknown>[] = [];
  constructor(d: LivePluginAbhaengig) { this.d = d; }

  private gruppeVon(g: string): string {
    if (!(LIVE_PLUGIN_GRUPPEN as readonly string[]).includes(g)) throw new ProjFehler(400, 'argument_ungueltig', { text: 'gruppe: bass or melodie' });
    const s = this.d.status(g);
    if (s === null) throw new ProjFehler(409, 'host_fehlt');
    if (s.art !== 'plugin') throw new ProjFehler(409, 'kein_plugin', { text: `the ${g} host does not run a plugin instrument (instrumente ${g === 'bass' ? 'bass' : 'melodie'}: plugin first)` });
    return g;
  }
  private async ruf(g: string, befehl: Record<string, unknown>): Promise<Record<string, unknown>> {
    try { return await this.d.sock(g, befehl, this.d.sockMs ?? 10_000); } catch { throw new ProjFehler(409, 'host_fehlt'); }
  }

  async parameter(g0: string): Promise<Antwort> {
    const g = this.gruppeVon(g0);
    const [info, werte] = [await this.ruf(g, { befehl: 'info' }), await this.ruf(g, { befehl: 'params' })];
    if (!info.ok || !werte.ok) throw new ProjFehler(409, 'host_fehlt');
    const wv = (werte.werte ?? {}) as Record<string, number>;
    const liste = Array.isArray(info.parameter) ? info.parameter as Record<string, unknown>[] : [];
    return { code: 200, j: { gruppe: g, plugin: typeof info.name === 'string' ? info.name : null, parameter: liste.map((x) => ({ ...x, wert: wv[String(x.index)] ?? null })) } };
  }

  async param(g0: string, d: Koerper, quelle: Quelle): Promise<Antwort> {
    const g = this.gruppeVon(g0);
    if (quelle === 'cypher') {
      const s = this.d.sperre(g);
      if (s) throw new ProjFehler(409, String(s.fehler ?? 'gesperrt'), typeof s.text === 'string' ? { text: s.text } : undefined);
    }
    const roh = d.werte;
    if (roh === null || typeof roh !== 'object' || Array.isArray(roh) || Object.keys(roh).length < 1 || Object.keys(roh).length > 256) {
      throw new ProjFehler(400, 'argument_ungueltig', { text: 'werte: an object {index: 0..1} with 1 to 256 entries is required' });
    }
    const ziel: Record<string, number> = {};
    for (const [k, v] of Object.entries(roh as Record<string, unknown>)) {
      if (!/^\d{1,5}$/.test(k) || typeof v !== 'number' || !Number.isFinite(v)) {
        throw new ProjFehler(400, 'argument_ungueltig', { text: 'werte: every key is a parameter index and every value a number from 0 to 1' });
      }
      ziel[k] = Math.min(1, Math.max(0, v));
    }
    let takte: number | null = null;
    if (d.takte !== undefined) {
      if (typeof d.takte !== 'number' || !Number.isInteger(d.takte) || d.takte < 1 || d.takte > RAMPE_TAKTE_MAX) {
        throw new ProjFehler(400, 'argument_ungueltig', { text: `takte: an integer 1..${String(RAMPE_TAKTE_MAX)} (bars)` });
      }
      takte = d.takte;
    }
    // a new write on a parameter ends its running ramp, whatever it is
    const namen = Object.keys(ziel);
    for (const l of this.laeufe) if (l.gruppe === g) for (const k of namen) l.aktiv.delete(k);
    if (takte === null) {
      const r = await this.ruf(g, { befehl: 'params_setzen', werte: ziel });
      if (!r.ok) this.refuse(r);
      return { code: 200, j: { ok: true, werte: ziel } };
    }
    // ramp: from the values the host plays now (also proves that every index exists)
    const jetzt = await this.ruf(g, { befehl: 'params' });
    if (!jetzt.ok) throw new ProjFehler(409, 'host_fehlt');
    const wv = (jetzt.werte ?? {}) as Record<string, number>;
    const von: Record<string, number> = {};
    for (const k of namen) {
      if (typeof wv[k] !== 'number') throw new ProjFehler(404, 'param_unbekannt', { text: `parameter ${k} does not exist` });
      von[k] = wv[k];
    }
    const lauf: Lauf = { gruppe: g, aktiv: new Set(namen) };
    this.laeufe.add(lauf);
    const p = this.fahre(g, lauf, von, ziel, takte, quelle).finally(() => { this.laeufe.delete(lauf); });
    this.offen.push(p);
    void p.catch((e) => this.d.log?.({ typ: 'plugin_rampe_fehler', gruppe: g, fehler: (e as Error)?.message ?? String(e) }));
    return { code: 200, j: { ok: true, takte, rampe: true, von, nach: ziel } };
  }

  private refuse(r: Record<string, unknown>): never {
    if (r.fehler === 'wert_ungueltig') throw new ProjFehler(400, 'argument_ungueltig', { text: 'werte: a value the plugin host refused' });
    throw new ProjFehler(r.fehler === 'param_unbekannt' ? 404 : 409, r.fehler === 'param_unbekannt' ? 'param_unbekannt' : 'host_fehlt');
  }

  private async fahre(g: string, lauf: Lauf, von: Record<string, number>, nach: Record<string, number>, takte: number, quelle: Quelle): Promise<void> {
    // t runs 0..1 over the bars; only the parameters still in the ramp are written; the newest t wins when the host answers slower than the steps
    let schreibt = false, neu: number | null = null;
    const alsFehler = (e: unknown): void => this.d.log?.({ typ: 'plugin_rampe_schreibfehler', gruppe: g, fehler: (e as Error)?.message ?? String(e) });
    const leere = async (): Promise<void> => {
      if (schreibt) return;
      schreibt = true;
      try {
        while (neu !== null) {
          const t = neu; neu = null;
          const werte: Record<string, number> = {};
          for (const k of lauf.aktiv) werte[k] = t >= 1 ? nach[k] : von[k] + (nach[k] - von[k]) * t;
          if (Object.keys(werte).length) { try { await this.d.sock(g, { befehl: 'params_setzen', werte }, this.d.sockMs ?? 10_000); } catch (e) { alsFehler(e); } }
        }
      } finally { schreibt = false; }
    };
    const bpm = this.d.kern.uhr()?.bpm ?? 120;
    // 30 writes per second at most: a step is a quarter beat, or more beats when the tempo would make that faster
    const schritt = Math.max(0.25, bpm / 60 / RAMPE_MAX_PRO_SEKUNDE);
    const abbrueche = this.d.abbruchZahl?.();
    const ende = await fahreRampe({ kern: this.d.kern, von: 0, nach: 1, beats: takte * this.d.proTakt(), schrittBeats: schritt,
      schreibe: (t) => { neu = t; void leere(); },
      abbruch: () => lauf.aktiv.size === 0 || (quelle === 'cypher' && (this.d.kiGestoppt() || this.d.abbruchZahl?.() !== abbrueche)), ...this.d.rampe });
    // the last step is written by the loop above (its newest t = 1); wait until it is out
    while (schreibt || neu !== null) await new Promise((r) => setTimeout(r, 5));
    this.d.log?.({ typ: 'plugin_rampe_ende', gruppe: g, ende });
  }

  /** tests: waits until every started ramp has ended */
  async warteRampen(): Promise<void> { const o = this.offen; this.offen = []; await Promise.allSettled(o); }
  /** running ramps (group, parameters left) */
  laufend(): { gruppe: string; parameter: string[] }[] { return [...this.laeufe].map((l) => ({ gruppe: l.gruppe, parameter: [...l.aktiv] })); }
}
