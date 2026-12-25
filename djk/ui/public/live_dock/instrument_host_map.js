// Live dock: the host plate registry. A host channel of the live dock (erz/2 bass, erz/3 melody) that plays RB-338 or Cypher Modular in the host has a plate
// (panel + adapter over POST /klang param); the generic card shows the first row of that plate as knobs. The registry holds ONE entry per channel and host:
// the face of the host (graphs_view.js baueHostBereich) and the card take the same adapter from it, so both read and write one value.
// Pure: no DOM, no import of page state. Everything the page owns (fetches, post, timer) is injected, so it is tested in Node (tests/live_dock_instrument_host_map.test.mjs).
// The 100 ms tick only reads `eintrag`; loading starts once per channel and host (a miss), on the face and when the EFFECTS tab is entered (`frisch`).
import { steuerungen, vorgabeK, parameterVon } from '../panel.js';
import { stromKanal } from '../kanaele.js';
import { deviceName } from '../device_names.js';
import { surgeAdapter, vergesseGesendet } from '../surge_adapter.js';
import {
  hostAdapter, istVonHost, rb338HostZuPanel, RB338_HOST_NAME, graphDesHosts, baukastenAutoPanel, knobHostName, hostKnobName,
} from '../host_adapter.js';

/** The most knobs a card shows of a plate (same number as LIVE_FRONT_MAX of model.js, which this pure module does not import). */
export const KARTE_KNOEPFE_MAX = 8;
/** Host channel -> group of POST /klang (the same table as SURGE_GRUPPE of graphs_view.js, kept here so the module stays free of page imports). */
export const WIRT_GRUPPE = { [stromKanal(2)]: 'bass', [stromKanal(3)]: 'melodie' };

/** The eight macros of Surge XT in the table of GET /geraete/panel?art=surge (surge_bereiche.json), in order. */
export const SURGE_MAKROS = Array.from({ length: 8 }, (_, i) => `makro_${i + 1}`);

const SURGE_UNLESBAR = 'The Surge XT values could not be read; the knobs show defaults until moved';

const knopfSteuerung = (c) => c.type === 'knob' && typeof c.bind?.param === 'string' && c.bind.param !== '';

/** The knob controls of the first row of a panel, at most `max`: the `front` list when the panel has one, else the sections named in `layout.rows[0]` in that
 *  order, else all sections in order. */
export function ersteReiheKnoepfe(panel, max = KARTE_KNOEPFE_MAX) {
  const alle = steuerungen(panel).filter(knopfSteuerung);
  if (Array.isArray(panel?.front)) return panel.front.map((p) => alle.find((c) => c.bind.param === p)).filter(Boolean).slice(0, max);
  const reihe = panel?.layout?.rows?.[0];
  if (Array.isArray(reihe)) {
    const aus = reihe.flatMap((id) => (panel.sections ?? []).filter((s) => s.id === id).flatMap((s) => steuerungen({ sections: [s] }).filter(knopfSteuerung)));
    if (aus.length) return aus.slice(0, max);
  }
  return alle.slice(0, max);
}
export const knopfListe = (panel, max = KARTE_KNOEPFE_MAX) => ersteReiheKnoepfe(panel, max)
  .map((c) => ({ param: c.bind.param, name: c.label ?? c.bind.param, vorgabe: vorgabeK(c) }));

/**
 * opt: { klang() -> Promise<{bass, melodie}> (GET /klang), post(pfad, body) -> {ok, code, j}, holeRb338() -> Promise<{panel, parameter[]} | null>,
 *        holePanel(graphName) -> Promise<{panel, regler} | null>, graphen() -> the list of GET /graphen, melde?(text, fehler), beiAbgelehnt?(kanal), timer? }.
 * Entry: { art, klang, name, panel, regler?, parameter?, adapter, liste }; null for a host that has no plate here.
 */
export function neueHostKarten(opt) {
  const satz = new Map();   // kanal -> { art, klang, eintrag | undefined (loading), laedt: Promise }
  const adapterOpt = (kanal, gruppe) => ({
    gruppe, kanal, post: opt.post, melde: opt.melde, timer: opt.timer, beiAbgelehnt: () => opt.beiAbgelehnt?.(kanal),
  });
  async function lies(gruppe) {
    try { const r = await opt.post('/klang', { gruppe, aktion: 'params' }); return r.ok ? r.j : null; } catch { return null; }
  }
  async function baue(kanal, gruppe, art) {
    if (art === 'vst3:rb338') {
      const info = await opt.holeRb338();
      if (!info) return null;
      const j = await lies(gruppe);
      const adapter = hostAdapter({ ...adapterOpt(kanal, gruppe), hostName: (p) => RB338_HOST_NAME[p] ?? null, hostZuPanel: rb338HostZuPanel, ist: istVonHost(j?.params, rb338HostZuPanel) });
      return { name: 'RB-338', panel: info.panel, parameter: Object.fromEntries(info.parameter.map((p) => [p.name, p])), adapter,
        neuLesen: async () => { const x = await lies(gruppe); if (x) adapter.uebernimm(istVonHost(x.params, rb338HostZuPanel)); } };
    }
    if (art === 'vst3:baukasten') {
      const j = await lies(gruppe);
      if (!j) return null;
      const graph = graphDesHosts(j.namen, opt.graphen());
      const gp = graph ? await opt.holePanel(graph) : null;
      const panel = gp?.panel ?? baukastenAutoPanel(j.params, j.namen);
      if (!panel) return null;
      const adapter = hostAdapter({ ...adapterOpt(kanal, gruppe), hostName: knobHostName, hostZuPanel: hostKnobName, ist: istVonHost(j.params, hostKnobName) });
      return { name: graph ? deviceName(graph) : 'Cypher Modular', panel, regler: gp?.regler, adapter,
        neuLesen: async () => { const x = await lies(gruppe); if (x) adapter.uebernimm(istVonHost(x.params, hostKnobName)); } };
    }
    if (art === 'lv2') {   // Surge XT: its eight macros when the table has them, else the first eight panel knobs; values are module level
      const info = await opt.holeSurge?.();
      if (!info) return null;
      const tabelle = Object.fromEntries(info.parameter.map((p) => [p.name, p]));
      const liste = SURGE_MAKROS.every((n) => tabelle[n]) ? SURGE_MAKROS.map((param, i) => ({ param, name: `M${i + 1}`, vorgabe: tabelle[param].vorgabe ?? 0 }))
        : knopfListe(info.panel);
      const lies = async (namen) => { const r = await opt.post('/klang', { gruppe, aktion: 'ist', parameter: namen }); return r.ok ? r.j?.werte : null; };
      const namen = [...new Set([...liste.map((x) => x.param), ...steuerungen(info.panel).flatMap(parameterVon)])];
      let ist = null;
      try { ist = await lies(namen); } catch { /* the defaults of the table are shown */ }
      if (!ist) opt.melde?.(SURGE_UNLESBAR, true);
      const adapter = surgeAdapter(gruppe, { kanal, parameter: info.parameter, ist, post: opt.post, melde: opt.melde, lies, timer: opt.timer,
        beiAbgelehnt: () => opt.beiAbgelehnt?.(kanal) });
      return { name: 'Surge XT', panel: info.panel, parameter: tabelle, adapter, liste,
        neuLesen: async () => { const x = await lies(namen).catch(() => null); if (x) adapter.uebernimm(x); else opt.melde?.(SURGE_UNLESBAR, true); } };
    }
    return null;
  }
  function starte(kanal) {
    const gruppe = WIRT_GRUPPE[kanal];
    const satzNeu = { art: undefined, klang: undefined, eintrag: undefined, fertig: false, laedt: null };
    satz.set(kanal, satzNeu);
    satzNeu.laedt = (async () => {
      let wirt = null;
      try { wirt = (await opt.klang())?.[gruppe] ?? null; } catch { /* no entry: a later enter of the tab asks again */ }
      satzNeu.art = typeof wirt?.art === 'string' ? wirt.art : null;
      satzNeu.klang = wirt?.klang ?? null;
      let roh = null;
      try { roh = satzNeu.art ? await baue(kanal, gruppe, satzNeu.art) : null; } catch { roh = null; }
      if (satz.get(kanal) !== satzNeu) return null;   // dropped while loading
      if (roh) {
        const { neuLesen, ...rest } = roh;
        satzNeu.eintrag = { art: satzNeu.art, klang: satzNeu.klang, ...rest, liste: rest.liste ?? knopfListe(rest.panel) };
        satzNeu.neuLesen = neuLesen;
      }
      satzNeu.fertig = true;
      return satzNeu.eintrag ?? null;
    })();
    return satzNeu;
  }
  return {
    /** The cached entry or null; a miss starts ONE load per channel and host (the next call after it finished answers). Never fetches twice. */
    eintrag(kanal) {
      if (!WIRT_GRUPPE[kanal]) return null;
      const s = satz.get(kanal) ?? starte(kanal);
      return s.eintrag ?? null;
    },
    /** The entry, loading it when needed (the face awaits this). */
    async lade(kanal) {
      if (!WIRT_GRUPPE[kanal]) return null;
      const s = satz.get(kanal) ?? starte(kanal);
      return s.laedt;
    },
    /** What GET /klang says now about a channel: another art or klang drops the entry. */
    wirt(kanal, { art, klang } = {}) {
      const s = satz.get(kanal);
      if (!s || !s.fertig) return;
      if (s.art !== (art ?? null) || s.klang !== (klang ?? null)) {
        satz.delete(kanal);
        if (s.art === 'lv2') vergesseGesendet(WIRT_GRUPPE[kanal]);   // another patch or host: what was sent no longer holds
      }
    },
    /** Re-read the values of one loaded plate and replace what its adapter holds (the face calls this when it is built). */
    async neuLesen(kanal) {
      const s = satz.get(kanal);
      if (s?.eintrag && s.neuLesen) await s.neuLesen().catch(() => {});
    },
    /** Forget a channel (the Retry of the face): the next call loads again. */
    vergiss(kanal) { satz.delete(kanal); },
    /** Entering the tab: read GET /klang once (another art or klang drops the entry), then re-read the values of every loaded plate and replace what its
     *  adapter holds (the host knows best). */
    async frisch() {
      let wirte = null;
      try { wirte = await opt.klang(); } catch { /* the entries stay as they are */ }
      if (wirte) for (const kanal of [...satz.keys()]) { const w = wirte[WIRT_GRUPPE[kanal]]; this.wirt(kanal, { art: w?.art, klang: w?.klang }); }
      await Promise.all([...satz.values()].filter((s) => s.eintrag && s.neuLesen).map((s) => s.neuLesen().catch(() => {})));
    },
  };
}
