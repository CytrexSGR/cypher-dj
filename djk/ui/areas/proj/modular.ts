// S17: the sound snapshot of the open project at the page server (capture on demand, restore on open and after a kern restart).
// The Baukasten graphs themselves are loaded through the server's graph bridge (BereichKontext.baukasten, the same checks as POST /graph);
// the graph knobs <kanal>/bk/1..64 go through KernWeg like every other control.
// Plan: archiv/vor-aufraeumen-2026-12-07:docs/superpowers/plans/2026-11-01-baukasten-s17.md.
import type { BereichKontext } from '../../http/router.ts';
import {
  BK_KANAELE, BK_REGLER_ZAHL, BK_VORGABE_WERT, bkDefVonId, bkKanalVon, bkKernZeile, bkKette, bkKettenFelder, bkReglerAuffuellen, vorgabenVonGraph,
  type BkKanal, type BkKanalDef,
} from '../../project/modular.ts';
import { mixRow, onRow, orderDecode, orderEncode, orderRow } from '../../chain.ts';
import { anfangKnoepfe } from '../../graph_startwerte.ts';
import type { Befehl } from '../../project/commands.ts';
import type { Projekt } from '../../project/model.ts';
import type { Soll } from './mapping.ts';
import type { KernLage } from './state.ts';
import { quittungAbgelehnt, type KernWeg, type Quelle } from './core_path.ts';
import { grundText } from '../../http/reasons.ts';
import { ProjFehler } from './session.ts';

export interface BkErgebnis {
  kanal: string; graph: string; ok: boolean; regler_gesendet: number;
  grund?: string; text?: string; hinweis?: string; hinweis_text?: string; schon_geladen?: true; regler_fehler?: number;
}
// A reason and a hint always travel with their English text (Spec 6.34)
const grundSetzen = (s: BkErgebnis, grund: string): void => { s.grund = grund; s.text = grundText(grund); };
const hinweisSetzen = (s: BkErgebnis, hinweis: string): void => { s.hinweis = hinweis; s.hinweis_text = grundText(hinweis); };
const GLEICH_EPS = 0.0005;   // the page shows 3 decimals; stored and live values within this count as equal
const KNOPF = Array.from({ length: BK_REGLER_ZAHL }, (_, i) => i + 1);

// The knob values a stored sound stands for. A sound saved with another version of the graph file (sha256, or none) may hold at an `anfang` knob
// (Velocity) what the channel happened to carry before the knob existed: the start value is taken there, unless the entry names the knob in `anfang`.
function gespeicherteRegler(e: BkKanal, hash: string | null): number[] {
  const r = bkReglerAuffuellen(e.regler, vorgabenVonGraph(e.graph));
  if (e.sha256 !== hash) for (const [nr, vorgabe] of anfangKnoepfe(e.graph)) if (!e.anfang?.includes(nr)) r[nr - 1] = vorgabe;
  return r;
}

export class ProjBk {
  private readonly ctx: BereichKontext;
  private readonly lage: KernLage;
  private readonly kern: KernWeg;
  private readonly fristMs: number;
  // no constructor parameter properties: node runs these files in strip-only TypeScript mode
  constructor(ctx: BereichKontext, lage: KernLage, kern: KernWeg, fristMs: number) {
    this.ctx = ctx; this.lage = lage; this.kern = kern; this.fristMs = fristMs;
  }

  private bruecke() {
    const b = this.ctx.baukasten;
    if (!b) throw new ProjFehler(409, 'kein_baukasten');
    return b;
  }

  // Validates a `kanaele` argument: absent = undefined, else a list of distinct channel names of the table.
  kanaeleArg(x: unknown): BkKanalDef[] | undefined {
    if (x === undefined) return undefined;
    if (!Array.isArray(x)) throw new ProjFehler(400, 'argument_ungueltig', { text: 'kanaele: a list of channel names is required' });
    const aus: BkKanalDef[] = [];
    for (const k of x) {
      const d = typeof k === 'string' ? bkKanalVon(k) : null;
      if (!d) {
        throw new ProjFehler(400, 'argument_ungueltig',
          { text: 'kanaele: only channels of the sound snapshot table (the place strips and master, their effect-chain slots <strip>.<n>, fx/3, fx/4, erz/<n> '
            + 'of the stream channels) are allowed; a strip stands for its whole chain' });
      }
      if (!aus.includes(d)) aus.push(d);
    }
    return aus;
  }

  // A6: the commands for ONE aendern call, plus the knob paths whose live value was unknown (their stored value, else 0.5, is kept).
  // Default channels: the table rows with `vorgabe` that have a graph loaded. Named channels must have a graph; a named strip means its whole chain.
  // An entry is only removed for an empty slot of a chain that is captured as a whole (the saved chain is the chain that plays).
  befehleZumMerken(p: Projekt, kanaele: unknown): { befehle: Befehl[]; unbekannt: string[]; gemerkt: string[] } {
    const b = this.bruecke();
    const geladen = b.geladen();
    const genannt = this.kanaeleArg(kanaele);
    let defs = BK_KANAELE.filter((d) => d.vorgabe && geladen[d.kanal]);
    if (genannt) {
      defs = [];
      for (const d of genannt) {
        const teil = bkKette(d).filter((x) => geladen[x.kanal]);
        if (teil.length === 0) throw new ProjFehler(409, 'bk_nicht_geladen', { kanal: d.kanal });
        defs.push(...teil.filter((x) => !defs.includes(x)));
      }
    }
    const emptied = genannt ? [] : this.emptiedStrips(p, geladen);
    if (defs.length === 0 && emptied.length === 0) throw new ProjFehler(409, 'bk_nichts_geladen');
    const befehle: Befehl[] = [...emptied], unbekannt: string[] = [];
    const ganz = new Set(defs.filter((d) => d.strip && (!genannt || genannt.some((g) => g.kanal === d.strip))).map((d) => d.strip));
    for (const d of BK_KANAELE) {
      if (ganz.has(d.strip) && !geladen[d.kanal] && p.baukasten?.some((e) => e.id === d.id) && (genannt || this.takenOut(d.kanal))) {
        befehle.push({ befehl: 'bk_setzen', kanal: d.kanal, graph: null });
      }
    }
    for (const d of defs) {
      const name = geladen[d.kanal];
      const alt = p.baukasten?.find((e) => e.id === d.id);
      const altRegler = alt ? gespeicherteRegler(alt, b.graphHash(alt.graph)) : null;
      const regler = KNOPF.map((n) => {
        const behalten = altRegler?.[n - 1] ?? vorgabenVonGraph(name)?.[n - 1] ?? BK_VORGABE_WERT;
        if (!d.regler) return behalten;   // the kern has no knobs here: nothing to read
        const live = this.lage.reglerWert(bkKernZeile(d.kanal, n));
        if (live === null) { unbekannt.push(`${d.kanal}/bk/${n}`); return behalten; }
        return live;
      });
      const sha = b.graphHash(name);
      const anfang = anfangKnoepfe(name).filter(([nr, vorgabe]) => regler[nr - 1] !== vorgabe).map(([nr]) => nr);
      befehle.push({ befehl: 'bk_setzen', kanal: d.kanal, graph: name, regler, ...(sha ? { sha256: sha } : {}), ...(anfang.length ? { anfang } : {}),
        ...(d.strip ? this.kettenLive(d) : {}) });
    }
    return { befehle, unbekannt, gemerkt: defs.map((d) => d.kanal) };
  }

  // An empty slot says nothing by itself: a load may have failed. Only a removal that was asked for counts.
  private takenOut(kanal: string): boolean { return this.bruecke().entleert?.().has(kanal) ?? true; }

  // A plain save: the entries of the strips whose effects were all taken out (no graph loaded in any slot). Not without a core (the map is empty then),
  // not an entry whose graph never loaded, and not one whose graph file is gone (it could not be loaded, nobody took it out).
  private emptiedStrips(p: Projekt, geladen: Readonly<Record<string, string>>): Befehl[] {
    const b = this.bruecke();
    if (!(b.kernDa?.() ?? true)) return [];
    const belegt = new Set(BK_KANAELE.filter((d) => d.strip && geladen[d.kanal]).map((d) => d.strip));
    return BK_KANAELE.filter((d) => d.strip && !belegt.has(d.strip)).flatMap((d) => {
      const e = p.baukasten?.find((x) => x.id === d.id);
      return e && this.takenOut(d.kanal) && b.graphHash(e.graph) !== null ? [{ befehl: 'bk_setzen', kanal: d.kanal, graph: null }] : [];
    });
  }

  // on, mix and the strip's order as they are now; an unreported row stands at its default (the core reports a row once it has left it)
  private kettenLive(d: BkKanalDef): { on: 0 | 1; mix: number; order: number[] } {
    return { on: (this.lage.reglerWert(onRow(d.kanal)) ?? 1) >= 0.5 ? 1 : 0, mix: this.lage.reglerWert(mixRow(d.kanal)) ?? 1,
      order: orderDecode(this.lage.reglerWert(orderRow(d.strip!)) ?? 0) };
  }

  // A7: puts the saved sound back. Never throws; one result per entry; the whole call is capped at fristMs (entries still pending then
  // report grund 'bk_frist'). Knobs first where the slot is empty or holds the same graph (the engine hands held values to the graph); where ANOTHER
  // graph sits, the graph first and its rows once it is in place (the old one would hear them, on a chain slot through its tail).
  // An effect chain comes back whole: on, mix and order rows with the knobs, the graphs of one strip one after the other (what frees latency first).
  // `ganzeKette`: an open or an explicit load also empties the slots of a restored strip that the snapshot leaves empty (not after a core restart,
  // where the slots added since the save come back from the server's own memory).
  // `nachNeustart`: the live state wins over the saved one. A slot emptied or holding another graph since the save is left to that; where the saved
  // graph sat and the core has told all it restored, only the graph is loaded (a knob at its default is not reported, so no saved row is sent).
  async wiederherstellen(p: Projekt, quelle: Quelle,
    o: { schonGeladenUeberspringen: boolean; nur?: BkKanalDef[]; ganzeKette?: boolean; nachNeustart?: boolean }): Promise<BkErgebnis[]> {
    const nur = o.nur?.flatMap((d) => bkKette(d));
    const vorher = (o.nachNeustart ? this.ctx.baukasten?.vorNeustart?.() : null) ?? {};
    const geleert = new Set(o.nachNeustart ? this.ctx.baukasten?.entleert?.() : []);
    const liste = (p.baukasten ?? []).filter((e) => !nur || nur.some((d) => d.id === e.id)).filter((e) => {
      const kanal = bkDefVonId(e.id)?.kanal ?? '';
      return !geleert.has(kanal) && (!vorher[kanal] || vorher[kanal] === e.graph);
    });
    const slots: BkErgebnis[] = liste.map((e) => ({ kanal: bkDefVonId(e.id)?.kanal ?? e.id, graph: e.graph, ok: false, regler_gesendet: 0 }));
    const fertig = new Set<number>();
    const b = this.ctx.baukasten;
    if (!b) { for (const sl of slots) grundSetzen(sl, 'kein_baukasten'); return slots; }
    // what is restored now was not taken out, whether or not its load gets through (or is even sent)
    for (const sl of slots) b.entleert?.().delete(sl.kanal);
    // S17: no kern, no point in sending (every wait would run into its hard cap and the reason would be a misleading bk_frist)
    if (b.kernDa && !b.kernDa()) { for (const sl of slots) grundSetzen(sl, 'kein_kern'); return slots; }
    const einer = async (i: number): Promise<void> => {
      const e = liste[i], slot = slots[i];
      try {
        const def = bkDefVonId(e.id)!;
        if (quelle === 'cypher' && def.kanal.startsWith('erz/') && b.autoAus(def.kanal)) { grundSetzen(slot, 'auto_aus'); return; }
        const hash = b.graphHash(e.graph);
        if (hash === null) { hinweisSetzen(slot, 'bk_graph_fehlt'); return; }
        if (e.sha256 && hash !== e.sha256) hinweisSetzen(slot, 'bk_graph_geaendert');
        const soll: Soll[] = def.regler
          ? gespeicherteRegler(e, hash).map((w, k) => ({ pfad: bkKernZeile(def.kanal, k + 1), wert: w })) : [];
        if (def.strip) {
          const order = (p.baukasten ?? []).find((x) => x.order && bkDefVonId(x.id)?.strip === def.strip)?.order;
          soll.push({ pfad: onRow(def.kanal), wert: e.on ?? 1 }, { pfad: mixRow(def.kanal), wert: e.mix ?? 1 },
            { pfad: orderRow(def.strip), wert: (order && orderEncode(order)) || 0 });
        }
        const sitzt = b.geladen()[def.kanal], spaeter = Boolean(sitzt) && sitzt !== e.graph;
        // after a core restart (no `ganzeKette`) order, on and mix stay as the core kept them: the saved ones would bring back an effect switched off since
        if (!o.ganzeKette && def.strip) soll.splice(0, soll.length, ...soll.filter((r) => r.pfad.includes('/bk/')));
        if (vorher[def.kanal] === e.graph && this.lage.replayComplete) soll.length = 0;   // the core holds what was live
        if (!spaeter && soll.length) {
          const r = await this.kern.setzeRegler(soll, quelle);
          slot.regler_gesendet = r.length;
          const abgelehnt = r.filter((x) => quittungAbgelehnt(x.quittung)).length;
          if (abgelehnt) slot.regler_fehler = abgelehnt;
        }
        if (o.schonGeladenUeberspringen && sitzt === e.graph) { slot.ok = true; slot.schon_geladen = true; return; }
        // no default push with the load: it would overwrite the saved rows
        const g = await b.setzeGraph(def.kanal, e.graph, quelle, { vorgaben: false, ...(spaeter ? { zeilen: soll } : {}) });
        const q = g.j.quittung as { status: number; grund: string } | null | undefined;
        const z = g.j.zeilen as { gesendet: number; abgelehnt: number } | undefined;
        if (z) { slot.regler_gesendet = z.gesendet; if (z.abgelehnt) slot.regler_fehler = z.abgelehnt; }
        if (g.code !== 200) grundSetzen(slot, String(g.j.fehler ?? 'bk_abgelehnt'));
        else if (!q) grundSetzen(slot, 'bk_keine_quittung');
        else if (quittungAbgelehnt(q)) grundSetzen(slot, q.grund || 'bk_abgelehnt');
        else slot.ok = true;
      } catch (err) {
        grundSetzen(slot, 'bk_fehler');
        this.ctx.log({ typ: 'proj_bk_fehler', kanal: slot.kanal, fehler: (err as Error)?.message ?? String(err) });
      } finally { fertig.add(i); }
    };
    // one run per strip (the latency of its chain is bounded: what frees latency goes first), everything else on its own
    const gruppen = new Map<string, number[]>();
    liste.forEach((e, i) => { const k = bkDefVonId(e.id)?.strip ?? e.id; gruppen.set(k, [...(gruppen.get(k) ?? []), i]); });
    const geladen = b.geladen();
    const lat = (name: string | undefined): number => (name ? b.latenz?.(name) ?? 0 : 0);
    const delta = (i: number): number => lat(liste[i].graph) - lat(geladen[slots[i].kanal]);
    const leeren: BkErgebnis[] = [];
    const laeufe = [...gruppen].map(async ([strip, ids]) => {
      // slots of a restored strip that the snapshot leaves empty lose their graph (only when the whole chain was asked for)
      const kette = o.ganzeKette ? BK_KANAELE.filter((d) => d.strip === strip) : [];
      if (kette.length && (!nur || kette.every((d) => nur.some((n) => n.id === d.id)))) {
        for (const d of kette) {
          if (!geladen[d.kanal] || p.baukasten?.some((e) => e.id === d.id)) continue;
          const r = await b.setzeGraph(d.kanal, '', quelle, { vorgaben: false });
          const q = r.j.quittung as { status: number; grund: string } | null | undefined;
          leeren.push({ kanal: d.kanal, graph: '', ok: r.code === 200 && q !== null && q !== undefined && !quittungAbgelehnt(q), regler_gesendet: 0 });
        }
      }
      if (ids.length === 1) return einer(ids[0]);
      for (const i of [...ids].sort((x, y) => delta(x) - delta(y))) await einer(i);
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frist = new Promise<void>((ok) => { timer = setTimeout(ok, this.fristMs); });
    await Promise.race([Promise.all(laeufe), frist]);
    clearTimeout(timer);
    slots.forEach((sl, i) => { if (!fertig.has(i)) grundSetzen(sl, 'bk_frist'); });
    return [...slots, ...leeren].map((s) => ({ ...s }));   // a copy: an entry finishing after the cap must not change an answer already sent
  }

  // A14: saved against live for every table row (of the chain slots 2.. only those that hold something, saved or live)
  ansicht(p: Projekt, slug: string): Record<string, unknown> {
    const geladen = this.ctx.baukasten?.geladen() ?? {};
    const zeigen = BK_KANAELE.filter((d) => (d.slot ?? 1) === 1 || geladen[d.kanal] || p.baukasten?.some((e) => e.id === d.id));
    const kanaele = zeigen.map((d) => {
      const e = p.baukasten?.find((x) => x.id === d.id) ?? null;
      const live = geladen[d.kanal] ?? null;
      const gespeichert = e ? gespeicherteRegler(e, this.ctx.baukasten?.graphHash(e.graph) ?? null) : null;
      const reglerLive = KNOPF.map((n) => (d.regler ? this.lage.reglerWert(bkKernZeile(d.kanal, n)) : null));
      let gleich: boolean | null = false;
      if (e && live === e.graph) {
        if (!d.regler) gleich = true;
        else {
          const unterschied = reglerLive.some((w, i) => w !== null && Math.abs(w - gespeichert![i]) > GLEICH_EPS);
          gleich = unterschied ? false : reglerLive.some((w) => w === null) ? null : true;
        }
      }
      // a chain slot also carries on, mix and the strip's order: another of those is another sound
      const felder = d.strip && e ? bkKettenFelder(e) : {};
      if (d.strip && e && gleich !== false) {
        const jetzt = bkKettenFelder(this.kettenLive(d));
        if (JSON.stringify(jetzt) !== JSON.stringify(felder)) gleich = false;
      }
      return { kanal: d.kanal, gespeichert: e?.graph ?? null, live, regler_gespeichert: gespeichert, regler_live: reglerLive, gleich, ...felder };
    });
    return { slug, gespeichert: p.baukasten ?? [], kanaele };
  }
}
