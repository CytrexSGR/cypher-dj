// The live dock host: the EFFECTS tab of the bottom drawer in DJ and LIVE shows the shared dock (plan 2026-11-19-one-dock-stage-5a, task 4).
// The host builds a snapshot of the live state (control values, loaded graphs, what plays) once per tick while the tab is visible, hands it to the dock
// (generic cards, dock/allgemein.js) and to its window layer (dock/window.js), and writes through the existing live senders (/regler, /griff, /graph);
// nothing here is project state and nothing has undo. Imported only by app.js (it imports page modules; nothing under dock/ imports it).
// D6: ONE setInterval of 100 ms per mount; it returns at once while the tab is hidden. Entering the tab runs one tick at once, leaving it empties the
// dock, closes the windows and the popover.
import { $, $$, zustand, melde } from '../page_state.js';
import { fokus } from '../controller_fokus.js';
import { setzeKomp, kompWert } from '../effects_gemeinsam.js';
import { grJetzt, gateGrJetzt, masterLimiterJetzt, limiterJetzt, fxGewaehlt, setzeFxGewaehlt } from '../effects_view.js';
import { fxInhalt } from '../effects_bindung.js';
import { graphenGeladen, graphenInfo, platzLatenz, panelVon, holePanel, kanalAdapter, hostNamen, hostKarten, SURGE_GRUPPE } from '../graphs_view.js';
import { sendeGriff, griffStellung } from '../controls_view.js';
import { LIMITER_GRUND } from '../effects.js';
import { KOMP_SECHS } from '../comp_controls_table.js';
import { wertText, vorgabeK, steuerungen } from '../panel.js';
import { montiereDock } from '../dock/dock.js';
import { oeffneMenue } from '../production/context_menu.js';
import { montiereFenster } from '../dock/window.js';
import { offenesFace, schliesseFace } from '../face/frame.js';
import { ersteReiheKnoepfe } from './instrument_host_map.js';
import { formatiere, GRIFF } from '../curves.js';
import { liveModell, gestaltLive, knopfBereich, wertVonK, kVonWert, chipPunkte, kartenPunkte, LIVE_KANAELE, LIVE_FRONT_MAX } from './model.js';
import { stromVonKanal, stromListe } from '../kanaele.js';
import { typVon } from '../slots.js';
import { pultPlaceNumbers, pultStreamSendTargets } from '../pult.js';
import { live } from '../live_view.js';
import { neuesPopover } from './popover.js';
import { werkzeugFlaeche, werkzeugAktion } from './tool.js';
import { kompFlaeche, kompAktion } from './comp.js';
import { wechsel, auf, effektFlaeche, effektAktion } from './graph.js';
import { chainRow } from './chain_row.js';
import { chainActions } from './chain_actions.js';
import { chainState } from './chain_state.js';
import { buildOf, chipView } from '../build_run.js';
import { uhrKopf } from '../loop_rec_view.js';
import { glueFlaeche, limiterFlaeche, busFlaeche, busAktion, spektrumFenster } from './master.js';

const TICK_MS = 100;
const KOMP_MS = 40;   // the strip sliders send the latest value per path every 40 ms (effects_view.js)
const KANAL_IDS = new Set(LIVE_KANAELE.map(([id]) => id));
const SENDE_KARTEN = new Set([...pultStreamSendTargets, 'master']);   // cards that report the controller focus without being a channel container
const istKarte = (id) => KANAL_IDS.has(id) || stromVonKanal(id) !== null;   // a container, or the alias of a stream of the module
// the streams of the placed Strudel module (its rows: the defaults and every stream track of the group); none while no place holds the module
const modulStroeme = () => (pultPlaceNumbers.some((n) => typVon(zustand.plaetze, n) === 'strudel') ? stromListe(live.projekt) : []);
/** The EFFECTS tab is on screen: shown, and its drawer not collapsed (body.lib-zu clips the tab, a window or popover would float over nothing). */
export const effekteSichtbar = (wurzel = document) => { const e = wurzel.querySelector?.('#effekte'); return !!e && !e.hidden && !wurzel.body?.classList?.contains('lib-zu'); };
const sichtbar = () => effekteSichtbar();
let letzteSendeKarte = null;   // FX3, FX4 or MASTER clicked last (the source 'live-dock-karte'); an instrument card clears it
/** The compressor face of a channel (`face:kanal:<k>`) floats over every tab; it goes with the EFFECTS tab. Another face is left alone. */
export function schliesseKanalFace(wurzel = globalThis.document) {
  if (offenesFace(wurzel)?.id?.startsWith('face:kanal:')) schliesseFace(wurzel);
}

/** A Build Up in the slot of a chip, at the beat of the head clock (chain_row.js draws it). */
const chipRun = (cell) => chipView(buildOf(cell.id), uhrKopf.laeuft ? uhrKopf.beat(performance.now()) : null);

// ---- snapshot ----------------------------------------------------------------------------------------------------------------------------------------
const frontCache = new Map();   // graph name -> { panel, liste }
const gefragt = new Set();      // graph names whose panel was asked for once
function frontVon(name) {
  const info = panelVon(name);
  if (!info) {
    if (!gefragt.has(name)) { gefragt.add(name); holePanel(name).then(() => {}, () => {}); }
    return null;
  }
  const alt = frontCache.get(name);
  if (alt?.panel === info.panel) return alt;
  const liste = ersteReiheKnoepfe(info.panel, LIVE_FRONT_MAX).map((c) => ({ param: c.bind.param, name: c.label ?? c.bind.param, vorgabe: vorgabeK(c) }));
  const neu = { panel: info.panel, regler: info.regler, liste };
  frontCache.set(name, neu);
  return neu;
}
export function liveStand() {
  const front = {};
  for (const name of new Set(Object.values(graphenGeladen ?? {}))) {
    if (!name) continue;
    const f = frontVon(name);
    if (f) front[name] = f.liste;
  }
  const hostFront = {};   // read only: the registry loads once per channel and host, never in the tick
  for (const k of Object.keys(SURGE_GRUPPE)) {
    if (graphenGeladen?.[k]) continue;
    const e = hostKarten.eintrag(k);
    if (e) hostFront[k] = { name: e.name, knoepfe: e.liste };
  }
  const lim = limiterJetzt?.() ?? null;
  return {
    strome: modulStroeme(),
    regler: zustand.regler ?? {},
    geladen: { ...(graphenGeladen ?? {}) },
    graphen: graphenInfo?.graphen ?? [],
    latenzMax: { ...platzLatenz },
    chain: chainState,
    now: Date.now(),
    front,
    hostFront,
    hostNamen: { ...hostNamen },
    inhalt: { ...fxInhalt },
    gewaehlt: fxGewaehlt,
    limiter: lim ? { gebaut: !!lim.gebaut, grund: lim.grund ?? LIMITER_GRUND } : { gebaut: false, grund: LIMITER_GRUND },
  };
}

async function holeGet(weg) {
  try { const r = await fetch(weg); let j = null; try { j = await r.json(); } catch { /* no body */ } return { status: r.status, j }; } catch { return { status: 0, j: null }; }
}
const lies = (k, v) => { try { const x = localStorage.getItem(k); return x === null ? v : x; } catch { return v; } };
const merke = (k, v) => { try { localStorage.setItem(k, v); } catch { /* without storage the place lives for this page load */ } };

/** The host object of the live dock (D2 of the plan). `haken` collects the beimProjekt hooks of the dock and of the window layer. */
export function liveDockHost(opt = {}) {
  const haken = [];
  let stand = null;
  const adapter = new Map();        // card id -> kanalAdapter
  const kompWarte = new Map();      // path -> { uhr, wert }
  let griffZug = false;             // a GLUE gesture is running (the first move sends the position)
  const adapterVon = (id) => { if (!adapter.has(id)) adapter.set(id, kanalAdapter(id)); return adapter.get(id); };
  const kompRow = (feld) => KOMP_SECHS.find((r) => r.feld === feld);
  const sendeKomp = (pfad, w) => {
    const x = kompWarte.get(pfad);
    if (x) { x.wert = w; return; }
    const neu = { wert: w, uhr: null };
    kompWarte.set(pfad, neu);
    neu.uhr = setTimeout(() => { kompWarte.delete(pfad); setzeKomp(pfad, neu.wert); }, KOMP_MS);
  };
  const ctrl = (id, p) => {
    const g = graphenGeladen?.[id];
    const info = g ? frontVon(g) : null;
    return info ? { c: steuerungen(info.panel).find((x) => x.bind?.param === p) ?? null, regler: info.regler } : null;
  };

  const host = {
    ansicht: 'effekte',
    dockEl: opt.dockEl ?? $('#live-dock'),
    flaecheEl: opt.flaecheEl ?? $('#live-fenster'),
    masterSpalte: true,
    projekt: () => null,
    modell: liveModell,
    gestalt: gestaltLive,
    melde: (t, f) => melde(t, f),
    holeGet,
    lies, merke,
    fensterSchluessel: 'djk-live-fenster-',
    beimProjekt: (fn) => { haken.push(fn); },
    oeffneMenue,   // set here, not only by hostMitVorgaben: the surface modules read ctx.host, the raw object
    wahl: { lies: () => null, setze: () => {}, beiWechsel: () => {} },
    zuege: () => [],
    kurz: () => '',
    aktionen: null,   // set below (needs ctx)
  };
  const ctx = {
    host,
    fenster: null,
    popover: opt.popover ?? neuesPopover(document),
    tick: () => opt.tick?.(),
    stand: () => stand,
    karte: (id) => { const m = stand ? liveModell(stand) : null; return m ? [...m.zeilen.flatMap((z) => z.karten), ...m.master].find((k) => k.id === id) ?? null : null; },
  };
  let chain = null;   // the actions of the chip rows, built with the first row
  const ankerVon = (id, teil) => host.dockEl?.querySelector?.(`[data-strang="${CSS.escape(id)}"] [data-teil="${CSS.escape(teil)}"]`) ?? null;

  function punktAus(id, teil, p) {
    const a = p.aktion;
    if (a === 'gate-an' || a === 'util-schalter') return werkzeugAktion(ctx, id, p);
    if (a.startsWith('komp-')) return kompAktion(ctx, id, p);
    if (a.startsWith('effekt-')) return effektAktion(ctx, id, p, ankerVon(id, teil));
    if (a.startsWith('bus-')) return busAktion(ctx, teil, p);
    if (a === 'spektrum') return spektrumFenster(ctx, id);
    return undefined;
  }
  const alsMenue = (id, teil, punkte) => punkte.map((p) => (p.gruppe ? p : { text: p.text, aus: !!p.aus, titel: p.titel, aktion: () => punktAus(id, teil, p) }));

  host.aktionen = {
    wert(id, param) {
      if (param.startsWith('komp/')) { const f = param.slice(5); const r = kompRow(f); return kVonWert(param, kompWert(id, f, r?.vorgabe ?? 0)); }
      if (param.startsWith('bk:')) { const v = adapterVon(id).get(param.slice(3)); return typeof v === 'number' ? v : null; }
      if (param.startsWith('host:')) { const v = hostKarten.eintrag(id)?.adapter.get(param.slice(5)); return typeof v === 'number' ? v : null; }
      if (param === 'kleber') return griffStellung('master/kleber');
      if (param === 'pegel') return griffStellung('master/pegel');
      return null;
    },
    setze(id, param, k) {
      if (param.startsWith('komp/')) return sendeKomp(`${id}/${param}`, wertVonK(param, k));
      if (param.startsWith('bk:')) return adapterVon(id).set(param.slice(3), k);
      if (param.startsWith('host:')) return hostKarten.eintrag(id)?.adapter.set(param.slice(5), k);
      if (param === 'kleber' || param === 'pegel') {   // the first move of a gesture sends the position: no jump on grab
        sendeGriff(`master/${param}`, k, !griffZug);
        griffZug = true;
      }
      return undefined;
    },
    ende(id, param) { if (param === 'kleber' || param === 'pegel') griffZug = false; },
    text(id, param, k) {
      if (param.startsWith('komp/') || param === 'kleber') { const b = knopfBereich(param); return b ? b.text(wertVonK(param, k)) : k.toFixed(2); }
      if (param.startsWith('bk:')) { const p = param.slice(3); const x = ctrl(id, p); return x?.c ? wertText(x.c, p, k, x.regler) : k.toFixed(2); }
      if (param.startsWith('host:')) {
        const e = hostKarten.eintrag(id), p = param.slice(5);
        const c = e ? steuerungen(e.panel).find((x) => x.bind?.param === p) : null;
        return c ? wertText(c, p, k, e.regler, e.parameter) : k.toFixed(2);
      }
      if (param === 'pegel') return formatiere('master/pegel', GRIFF.pegel.wert(k));   // the text of the DJ master knob
      return k.toFixed(2);
    },
    gr(id, teil) {
      if (teil === 'komp') { const db = grJetzt(id); return db ? db : null; }
      if (teil === 'gate') return gateGrJetzt(id);
      if (teil === 'limiter') return masterLimiterJetzt();
      return null;
    },
    chip(id, teil, anker) {
      if (teil === 'gate' || teil === 'util') return werkzeugFlaeche(ctx, id, teil, anker);
      if (teil === 'komp') return kompFlaeche(ctx, id);
      if (teil === 'insert') return effektFlaeche(ctx, id, anker);
      if (teil === 'glue') return glueFlaeche(ctx, anker);
      if (teil === 'limiter') return limiterFlaeche(ctx, anker);
      if (teil.startsWith('bus/')) return busFlaeche(ctx, teil);
      return undefined;
    },
    chipMenue(id, teil) { const k = ctx.karte(id); return k && stand ? alsMenue(id, teil, chipPunkte(k, teil, stand)) : []; },
    chainRow: (id, farbe, lies) => chainRow({ farbe, lies, aktionen: (chain ??= chainActions(ctx)), lauf: chipRun }),
    wechsel: (id, anker) => { const k = ctx.karte(id); if (k) wechsel(ctx, k, anker); },
    auf: (id) => { if (id === 'master') return spektrumFenster(ctx); const k = ctx.karte(id); return k ? auf(ctx, k) : undefined; },
    menue(id) { const k = ctx.karte(id); return k ? alsMenue(id, null, kartenPunkte(k)) : []; },
    vorn(id) {
      // FX3, FX4, MASTER: the controller follows them (the PRESETS tab is not moved)
      // own source 'live-dock-karte': the window focus asks the source that spoke last, and 'effekte' answers with the PRESETS tab channel, not this card
      if (SENDE_KARTEN.has(id)) { letzteSendeKarte = id; fokus.melde({ kanal: id }, 'live-dock-karte'); ctx.tick(); return; }
      if (!istKarte(id)) return;
      letzteSendeKarte = null;
      setzeFxGewaehlt(id);   // the PRESETS tab works on the card in front
      fokus.melde({ kanal: id }, 'effekte');
      ctx.tick();
    },
  };
  return { host, ctx, haken, setzeStand: (s) => { stand = s; } };
}

/** Mount the live dock into the EFFECTS tab: the dock, its window layer, the popover and the one tick (D6). */
export function bindeLiveDock() {
  if (!$('#live-dock') || !$('#live-fenster')) return null;
  let n = 0, warSichtbar = false;
  const popover = neuesPopover(document, $('#live-fenster'));
  const lebend = liveDockHost({ popover, tick: () => tick(true) });
  const { host, ctx, haken } = lebend;
  montiereDock(host);
  const dockHaken = haken.splice(0);
  const f = montiereFenster(host);
  ctx.fenster = f.fenster;
  const fensterHaken = haken.splice(0);
  const alle = (s) => { for (const h of [...dockHaken, ...fensterHaken]) h(s, false); };

  function tick(sofort = false) {
    const an = sichtbar();
    if (!an) {
      if (warSichtbar) { warSichtbar = false; lebend.setzeStand(null); alle(null); popover.schliesse(); schliesseKanalFace(); }
      return;
    }
    const neuSichtbar = !warSichtbar;
    warSichtbar = true;
    if (neuSichtbar) hostKarten.frisch().catch(() => {});   // the host knows best: re-read the plate values on entering the tab
    const s = liveStand();
    lebend.setzeStand(s);
    for (const h of dockHaken) h(s, false);
    n += 1;
    if (sofort || neuSichtbar || n % 3 === 0) { for (const h of fensterHaken) h(s, false); popover.aktualisiere(); }
  }
  fokus.registriere('live-dock-karte', () => (sichtbar() && letzteSendeKarte ? { kanal: letzteSendeKarte } : null));
  fokus.registriere('effekte', () => (sichtbar() ? { kanal: fxGewaehlt } : null));
  // entering or leaving the tab shows at once (the area buttons switch synchronously; the tick runs after their handler)
  for (const t of $$('[data-bereich]')) t.addEventListener('click', () => queueMicrotask(() => tick()));
  setInterval(() => tick(), TICK_MS);
  tick();
  return { host, ctx, tick };
}
