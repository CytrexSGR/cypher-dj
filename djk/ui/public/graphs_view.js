// Effect graphs and device panels per channel (graph choice, host areas, panel header, sound save).
import { htmlText, hostName, instrumentWahlHtml, graphWahlHtml, instrumentQuellen, bkSpeichernHtml, bkMarke, latenzMaxAusPlaetzen } from './effects.js';
import { oeffneInstrumentWahl } from './instrument_choice.js';
import { graphAblehnung } from './graph_ablehnung.js';
import { vorgaben as panelVorgaben } from './panel.js';
import { panelSender } from './panel_send.js';
import { surgeFensterKnopf, SURGE_FENSTER, surgeFensterSenden } from './surge_adapter.js';
import { istVonHost, rb338HostZuPanel, hostKnobName, hostFolge } from './host_adapter.js';
import { standardBeschreibung, tagVonGraph, baueKopf } from './panel_kopf.js';
import { fehlerText } from './presets.js';   // 1.16: preset browser
import { $, $$, melde, postJson, zustand } from './page_state.js';
import { instrumenteSichtbar, platteBauen } from './effects_gemeinsam.js';
import { baueSendKnobs, hostLernOpt, hostLernZiele, lernModus, lernModusUmschalten, lernSchicken, lernen } from './learn_view.js';
import { bindeKnobs } from './effects_view.js';
import { instrumenteAnsicht, presetSenden, wendeKanalPresetAn } from './effects_bindung.js';
import { zeigeRemix } from './remix_window.js';
import { zeigePlaetze } from './slots_view.js';
import { stromKanal, stromVonKanal } from './kanaele.js';
import { fokus, istSynthKanal, neueKanalQuelle } from './controller_fokus.js';
import { neueHostKarten } from './live_dock/instrument_host_map.js';
import { chainGraphs } from './live_dock/chain_state.js';
import { learnNames } from './device_names.js';
import { chainSlotOf } from './chain_names.js';
// Baukasten S12: graph picker. graphenInfo = GET /graphen (the folder), graphenGeladen = what the page server sent per channel
// (SSE: stand.graphen_geladen, then a:'graphen'). Pickers sit on the strips of the four containers and of the instrument streams of the Strudel module, in the detail view
// and in the SEND RETURNS block (fx/3, fx/4).
export let graphenInfo = { graphen: [], uebersprungen: [] };
/** D4: samples of latency each console place takes (GET /graph/plaetze `latenz_max`, by place id); a place not listed (or the list not loaded yet) is not limited here, the server decides. */
export let platzLatenz = {};
export let graphenGeladen = {};
export function graphVon(k) {
  const n = graphenGeladen[k];
  return n ? (graphenInfo.graphen.find((g) => g.name === n) ?? { name: n, regler_namen: {} }) : null;
}
// Front panels: GET /graphen/panel?name= answers the panel of a graph (sidecar file, else the automatic panel) with the graph's knob ranges; null = the graph
// has no knobs at all, the slider field stays. Asked once per graph name and page load.
const panelCache = new Map();   // name -> { panel, regler } | null
const panelHol = new Map();     // name -> pending fetch
const reglerCache = new Map();  // name -> the knob ranges of the answer, also when the graph has no panel (the knob grid wants the real knobs)
export const feldModus = new Set();    // channels whose panel was switched to the plain slider field (the MIDI learn buttons live there)
export const panelVon = (name) => (name ? panelCache.get(name) ?? null : null);
/** The graph of a channel as the knob list wants it: its names plus, when the panel answer is cached, the knob ranges it defines (knob count 8..64). */
export function graphMitBereich(k) {
  const g = graphVon(k);
  const regler = g ? reglerCache.get(g.name) : null;
  return g && regler ? { ...g, regler } : g;
}
export function holePanel(name) {
  if (!name || !graphenInfo.graphen.some((g) => g.name === name)) return Promise.resolve(null);   // unknown names would answer 404 (a console error)
  if (panelCache.has(name)) return Promise.resolve(panelCache.get(name));
  if (!panelHol.has(name)) {
    panelHol.set(name, (async () => {
      let aus = null;
      try {
        const r = await fetch(`/graphen/panel?name=${encodeURIComponent(name)}`);
        if (r.ok) {
          const j = await r.json();
          aus = j.panel ? { panel: j.panel, regler: j.regler ?? {} } : null;
          reglerCache.set(name, j.regler ?? {});
          if (j.fehler?.length) melde(`Panel file of ${name} refused, showing the automatic panel: ${j.fehler[0]}${j.fehler.length > 1 ? ` (+${j.fehler.length - 1} more)` : ''}`, true);
        }
      } catch { /* the page server is gone: sliders */ }
      panelCache.set(name, aus);
      panelHol.delete(name);
      return aus;
    })());
  }
  return panelHol.get(name);
}
/** Fetch the panels of the graphs that sit on channels and rebuild the knob areas of those that have one. */
function ladePaneele() {
  for (const n of new Set(Object.values(graphenGeladen))) {
    if (panelCache.has(n)) continue;
    holePanel(n).then((p) => { if (p || reglerCache.get(n)) baueKnobsNeu(); });
  }
}
// Front panels task 11: erz/2 (bass) and erz/3 (melodie) play a host while no Baukasten graph is loaded there. GET /klang says which one (wirt-<gruppe>.json, `art`):
// 'lv2' is Surge XT (the host started without --sfz/--vst3/--effekt/--instrument, instrument_host.py), 'vst3:*' is Cypher Modular (its own INSTRUMENT KNOBS), 'sfz:*' has
// no controls. The Surge panel and its parameter table come from GET /geraete/panel?art=surge (once per page load); the actual values from POST /klang aktion 'ist'.
export const SURGE_GRUPPE = { [stromKanal(2)]: 'bass', [stromKanal(3)]: 'melodie' };
let graphenErhalten = false;   // the first graphen_geladen state arrived (SSE stand or GET /graphen): before it a channel may look empty although it plays a graph
let surgeInfo, surgeHol = null;   // undefined = loading or not asked yet; null = failed; else { panel, parameter }
const hostListen = new Map();     // host channel -> the knob area that shows its plate (a refused card knob redraws it)
export function holeSurge() {
  if (surgeInfo !== undefined) return Promise.resolve(surgeInfo);
  surgeHol ??= (async () => {
    let aus = null;
    try { const r = await fetch('/geraete/panel?art=surge'); if (r.ok) { const j = await r.json(); if (j.panel) aus = { panel: j.panel, parameter: j.parameter ?? [] }; } } catch { /* the area shows a retry */ }
    surgeInfo = aus;
    return aus;
  })();
  return surgeHol;
}
/** One line in the knob area, optionally with a Retry button. */
export function hostZeile(liste, text, neuLaden) {
  liste.innerHTML = `<div class="kl-leer bkzeile">${htmlText(text)}${neuLaden ? ' <button type="button" class="tb tb-klein" data-host-neu>Retry</button>' : ''}</div>`;
  if (neuLaden) liste.querySelector('[data-host-neu]').addEventListener('click', neuLaden);
}
export async function baueHostBereich(liste, k) {
  const gruppe = SURGE_GRUPPE[k];
  const nr = (liste._hostNr = (liste._hostNr ?? 0) + 1);
  const gueltig = () => liste.isConnected && liste._hostNr === nr;
  const neuLaden = () => { surgeInfo = undefined; surgeHol = null; baueKnobsNeu(); };
  if (!graphenErhalten) { liste.textContent = 'Loading…'; return; }   // setzeGraphenGeladen / holeGraphen rebuild the area once the state is known
  liste.textContent = 'Loading…';
  let wirt;
  try { const r = await fetch('/klang'); if (!r.ok) throw new Error(`HTTP ${r.status}`); wirt = (await r.json())?.[gruppe] ?? null; }
  catch (e) { if (gueltig()) hostZeile(liste, `The instrument host could not be read (${e.message}).`, neuLaden); return; }
  if (!gueltig()) return;
  const art = typeof wirt?.art === 'string' ? wirt.art : null;
  hostWirte[k] = { art, klang: wirt?.klang ?? null };
  if (art === null) { hostZeile(liste, 'Surge XT is selected, but its host is not running on this channel.', null); return; }
  const hostPlatte = (platte, adapter) => {
    liste.innerHTML = '';
    liste.classList.add('mit-platte');
    liste._fpHostKanal = k;
    hostListen.set(k, liste);
    liste._fp = platteBauen(liste, { ...platte, adapter, ...hostLernOpt(k) });
  };   // no header presets; LEARN through the slot rows (host learn)
  if (art === 'sfz:grand') { hostZeile(liste, 'Grand piano (samples), no controls', null); return; }
  if (art === 'vst3:rb338') {   // RB-338 as host: its hand panel over the host's own parameters; the adapter is the registry's, shared with the live card
    hostKarten.wirt(k, { art, klang: wirt.klang ?? null });
    const e = await hostKarten.lade(k);
    if (!gueltig()) return;
    if (!e) {
      hostZeile(liste, 'The RB-338 panel could not be loaded.', () => { rb338Info = undefined; rb338Hol = null; hostKarten.vergiss(k); baueKnobsNeu(); });
      return;
    }
    try {
      const r = await postJson('/klang', { gruppe, aktion: 'params' });
      if (r.ok) e.adapter.uebernimm(istVonHost(r.j?.params, rb338HostZuPanel));
      else melde(`The RB-338 values could not be read: ${r.j?.text ?? r.code}`, true);
    } catch { melde('The RB-338 values could not be read; the knobs show defaults until moved', true); }
    if (!gueltig()) return;
    hostPlatte({ panel: e.panel, parameter: e.parameter }, e.adapter);
    return;
  }
  if (art === 'vst3:baukasten') {   // Cypher Modular in the host: the panel of the graph it plays (found by its knob names), else an automatic panel of the reported knobs
    let r;
    try { r = await postJson('/klang', { gruppe, aktion: 'params' }); } catch (e) { if (gueltig()) hostZeile(liste, `The instrument host could not be read (${e.message}).`, neuLaden); return; }
    if (!gueltig()) return;
    if (!r.ok) { hostZeile(liste, `The instrument host refused: ${r.j?.text ?? r.code}`, neuLaden); return; }
    hostKarten.wirt(k, { art, klang: wirt.klang ?? null });
    const e = await hostKarten.lade(k);
    if (!gueltig()) return;
    if (e) {
      e.adapter.uebernimm(istVonHost(r.j?.params, hostKnobName));
      hostPlatte({ panel: e.panel, regler: e.regler }, e.adapter);
      return;
    }
  }
  if (art.startsWith('vst3:')) {   // Cypher Modular: the existing INSTRUMENT KNOBS
    liste.innerHTML = '<div class="knobbereich"><span class="bildtitel">INSTRUMENT KNOBS <b class="knobstatus">…</b></span><div class="knobliste"></div></div>';
    bindeKnobs(liste, gruppe);
    return;
  }
  if (art !== 'lv2') { hostZeile(liste, 'This instrument has no controls here.', null); return; }
  // another patch drops the entry (and what was sent); the adapter is the registry's, shared with the live card
  hostKarten.wirt(k, { art, klang: wirt.klang ?? null });
  const e = await hostKarten.lade(k);
  if (!gueltig()) return;
  if (!e) { hostZeile(liste, 'The Surge XT panel could not be loaded.', () => { hostKarten.vergiss(k); neuLaden(); }); return; }
  await hostKarten.neuLesen(k);   // every build of the face takes the host's values again (Cypher or Surge's own window may have moved them)
  if (!gueltig()) return;
  liste.innerHTML = '';
  liste.classList.add('mit-platte');
  const adapter = e.adapter;
  liste._fpHostKanal = k;
  hostListen.set(k, liste);   // the registry's beiAbgelehnt redraws this face
  liste._fp = platteBauen(liste, { panel: e.panel, parameter: e.parameter, adapter, ...hostLernOpt(k) });   // no header presets; LEARN through the slot rows (host learn)
  surgeFensterAnbringen(liste, gruppe);
}
const surgeFensterAn = new Map();   // gruppe -> Surge's window shown (as asked by this page; the host keeps no other state)
/** The "Open Surge window" button in the Surge plate's header and the line with the host's reason under it. */
function surgeFensterAnbringen(liste, gruppe) {
  const kopf = liste.querySelector('.fp-kopf');
  if (!kopf) return;
  kopf.insertAdjacentHTML('beforeend', surgeFensterKnopf(!!surgeFensterAn.get(gruppe)));
  const hinweis = document.createElement('div');
  hinweis.className = 'fp-fensterhinweis';
  hinweis.hidden = true;
  kopf.after(hinweis);
  kopf.addEventListener('click', async (e) => {   // one listener on the header: the button is replaced after every answer
    const knopf = e.target.closest(SURGE_FENSTER);
    if (!knopf) return;
    const soll = !surgeFensterAn.get(gruppe);
    knopf.disabled = true;
    const r = await surgeFensterSenden(postJson, gruppe, soll);
    surgeFensterAn.set(gruppe, r.an);
    knopf.outerHTML = surgeFensterKnopf(r.an);
    hinweis.textContent = r.hinweis; hinweis.hidden = !r.hinweis;
  });
}
let rb338Info, rb338Hol = null;   // undefined = not asked yet; null = failed; else { panel, parameter } of GET /geraete/panel?art=rb338
export function holeRb338() {
  if (rb338Info !== undefined) return Promise.resolve(rb338Info);
  rb338Hol ??= (async () => {
    let aus = null;
    try { const r = await fetch('/geraete/panel?art=rb338'); if (r.ok) { const j = await r.json(); if (j.panel) aus = { panel: j.panel, parameter: j.parameter ?? [] }; } } catch { /* the area shows a retry */ }
    rb338Info = aus;
    return aus;
  })();
  return rb338Hol;
}
export function baueKnobsNeu() { baueSendKnobs(); if (instrumenteSichtbar()) instrumenteAnsicht.neuBauen(); }
/** Control path of a bk panel parameter k<n> on channel `k`: `<k>/bk/<n>`. */
const bkPfad = (k, param) => `${k}/bk/${param.slice(1)}`;
/** Adapter of the panel for a channel (contract: get(param), set(param, v, how?), lernPfad(param)): bk parameter k<n> maps to `<kanal>/bk/<n>`;
 *  values from the control state, writes over POST /regler (panel_send.js: a knob its latest value, a held switch every press and release). */
export function kanalAdapter(k) {
  return {
    get: (param) => { const w = zustand.regler?.[bkPfad(k, param)]; return typeof w === 'number' ? w : undefined; },
    lernPfad: (param) => bkPfad(k, param),
    set: panelSender(async (param, v) => {
      let a;
      try { a = await postJson('/regler', { pfad: bkPfad(k, param), nach: v, ab: 'jetzt' }); } catch (e) { melde(`Knob not sent: ${e.message}`, true); return; }
      if (!a.ok) melde(`Knob refused: ${a.j?.text ?? a.j?.fehler ?? a.code}`, true);
    }),
  };
}
// Preset header of an instrument panel (panel_kopf.js): the register is read once (and again after a SAVE); `kopfPreset` remembers the last preset applied per channel and graph.
let kopfRegister = null;
const kopfPreset = new Map();   // `${kanal}|${graph}` -> { id, name }
async function holeKopfRegister() {
  try { const r = await fetch('/presets/register'); if (r.ok) kopfRegister = (await r.json()).register ?? null; } catch { /* the header stays as it was */ }
}
// A valid description for a preset saved from a panel that has no earlier preset to copy it from (standardBeschreibung in panel_kopf.js, words from GET /presets/vokabular).
async function kopfStandardBeschreibung(kanal, graph) {
  let inhalt = null;
  try { const r = await fetch('/presets/vokabular'); if (r.ok) inhalt = (await r.json()).inhalt; } catch { /* fixed words */ }
  return standardBeschreibung(graph, kanal, inhalt);
}
async function sichereKanalPreset(kanal, graph, name, adapter) {
  const letzt = kopfPreset.get(`${kanal}|${graph}`);
  let beschreibung = null;
  if (letzt) {
    const m = /^(werk|nutzer):([^/]+)\/(.+)$/.exec(letzt.id);
    try { const r = m && await fetch(`/presets/${m[1]}/${m[2]}/${m[3]}`); if (r?.ok) beschreibung = (await r.json()).beschreibung ?? null; } catch { /* default below */ }
  }
  beschreibung ??= await kopfStandardBeschreibung(kanal, graph);
  const werte = {};
  for (let n = 1; n <= 64; n++) werte[`knob${n}`] = adapter.get(`k${n}`) ?? 0.5;
  const r = await presetSenden('/presets', { name, geraet: 'baukasten', graph, werte, beschreibung, tags: tagVonGraph(graph) ? [tagVonGraph(graph)] : [] });
  if (r.code !== 200 && r.code !== 201) return { ok: false, text: fehlerText(r) };
  if (r.j?.slug) kopfPreset.set(`${kanal}|${graph}`, { id: `${r.j.herkunft}:${r.j.geraet}/${r.j.slug}`, name });   // the picker shows what was just saved
  await holeKopfRegister();
  return { ok: true, text: `Preset "${name}" saved` };
}
export const kopfHandles = new Map();   // channel -> header handle: redrawn whenever the learn state changes from outside the header
export function panelKopf(k, graph, titel, adapter) {
  return (host, info) => {
    const schluessel = `${k}|${graph}`;
    const kopf = baueKopf(host, { titel, geraet: { art: 'bk', graph }, register: () => kopfRegister, aktiv: () => kopfPreset.get(schluessel)?.id ?? '',
      melde: (text, fehler) => melde(text, fehler),
      anwenden: async (id) => {
        const r = await wendeKanalPresetAn(id, k);
        if (r.ok) { const e = kopfRegister?.eintraege?.find((x) => x.id === id); kopfPreset.set(schluessel, { id, name: e?.name ?? id }); }
        return r;
      },
      sichern: (name) => sichereKanalPreset(k, graph, name, adapter),
      lernen: info?.lernen ? { an: () => lernModus.has(k), umschalten: () => lernModusUmschalten(k) } : undefined });
    kopfHandles.set(k, kopf);
    if (!kopfRegister) holeKopfRegister().then(() => kopf.neu());
  };
}
/** The panel's defaults ({param: k}) go out BEFORE the graph is loaded (knobs first, then graph, like the project restore): knobs live on the channel, a swapped graph inherits them.
 *  Returns what the sent rows held before ({param: k}, only rows the page knows): the caller sends it again when the load is refused (audit G1). */
export async function schickeVorgaben(kanal, werte) {
  const alt = {};
  for (const [param, nach] of Object.entries(werte)) {
    const vorher = zustand.regler?.[bkPfad(kanal, param)];
    let a;
    try { a = await postJson('/regler', { pfad: bkPfad(kanal, param), nach, ab: 'jetzt' }); } catch (e) { melde(`Panel defaults not sent: ${e.message}`, true); break; }
    if (a.j?.fehler === 'kein_graph') break;   // the first graph of a stream: no knob rows before it; POST /graph sets the graph's own defaults
    if (!a.ok) { melde(`Panel defaults refused: ${a.j?.text ?? a.j?.fehler ?? a.code}`, true); break; }
    if (typeof vorher === 'number') alt[param] = vorher;
  }
  return alt;
}
// Instrument picker: the display name of the host of erz/2 (bass) and erz/3 (melodie), read from GET /klang. The picker itself (search, groups by type or role,
// Recent, Favourites) is instrument_choice.js; this file only opens it from the button of a channel and loads the graph that was chosen.
export const hostNamen = {};
/** GET /klang per host channel as last read: { <kanal>: { art, klang } }. */
export const hostWirte = {};
/** The host plate registry of the page (live_dock/instrument_host_map.js): the face of a host and the live card share its adapter. */
export const hostKarten = neueHostKarten({
  klang: async () => { const r = await fetch('/klang'); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); },
  post: (pfad, body) => postJson(pfad, body),
  holeRb338: () => holeRb338(), holeSurge: () => holeSurge(), holePanel: (n) => holePanel(n), graphen: () => graphenInfo.graphen, melde,
  beiAbgelehnt: (k) => hostListen.get(k)?._fp?.aktualisiere(true),
});
const hostFolgeWartet = new Set();   // channels whose host panel redraw is queued (the hand stream is at most 20 Hz, one redraw per frame is enough)
/** A controller moved a slot row (/e/hand): when it is a learned host mapping, the host panel control follows the value (nothing is sent to the host). */
export function hostFolgen(pfad, wert) {
  const k = hostFolge(hostLernZiele(), pfad, wert, (kanal) => hostKarten.eintrag(kanal)?.adapter);
  if (!k || hostFolgeWartet.has(k)) return;
  hostFolgeWartet.add(k);
  (globalThis.requestAnimationFrame ?? ((f) => setTimeout(f, 16)))(() => { hostFolgeWartet.delete(k); hostListen.get(k)?._fp?.aktualisiere(); });
}
/** The picker button of an instrument channel was clicked: opens the shared picker under it; a choice loads the graph ('' = Off / the host). */
export function oeffneGraphWahl(kanal, anker) {
  const r = anker?.getBoundingClientRect?.() ?? { left: 0, bottom: 0 };
  const geladen = graphenGeladen[kanal] ?? '';
  oeffneInstrumentWahl({ ...instrumentQuellen(kanal, graphenInfo.graphen, geladen, hostNamen[kanal]), behalte: geladen || undefined, x: r.left, y: r.bottom, beiWahl: (e) => waehleGraph(kanal, e.name) });
}
export async function holeHostNamen() {
  try {
    const r = await fetch('/klang');
    if (!r.ok) return;
    const j = await r.json();
    let neu = false;
    for (const [k, g] of Object.entries(SURGE_GRUPPE)) {
      const n = hostName(j?.[g]);
      if (hostNamen[k] !== n) { hostNamen[k] = n; neu = true; }
      hostWirte[k] = { art: typeof j?.[g]?.art === 'string' ? j[g].art : null, klang: j?.[g]?.klang ?? null };
      hostKarten.wirt(k, hostWirte[k]);
    }
    if (neu) { zeigeGraphWahl(); if (instrumenteSichtbar()) instrumenteAnsicht.neuBauen(); }
  } catch { /* the default name Surge XT stays */ }
}
/** `erzwingen`: also the picker that has the focus (after a choice the list is closed, and a refused choice must not stay shown). */
export function zeigeGraphWahl(erzwingen = false) {
  for (const platz of $$('[data-graphplatz]')) {
    const k = platz.dataset.graphplatz;
    if (!erzwingen && platz.contains(document.activeElement)) continue;   // do not pull the list away while it is open
    platz.innerHTML = (platz.closest('#instrumente') ? instrumentWahlHtml(k, graphenInfo.graphen, graphenGeladen[k] ?? '', hostNamen[k]) : graphWahlHtml(k, graphenInfo.graphen, graphenGeladen[k] ?? '', hostNamen[k], undefined, platzLatenz[k]))
      + bkSpeichernHtml(k, bkMarke(k, bkGespeichert, graphenGeladen[k], zustand.regler, panelVon(graphenGeladen[k])?.regler), bkGespeichert !== null, graphenGeladen[k]);   // S17
  }
}
// S17: sound snapshot of the open project. bkGespeichert = GET /proj/bk gespeichert, null without a project. Fetched on start, on SSE 'proj'
// (debounced) and after SAVE SOUND; the marker follows the live knob values without polling (a knob event refreshes it at most every 250 ms).
let bkGespeichert = null, bkTimer = null, bkMarkeTimer = null;
export async function holeBk() {
  try {
    // GET /proj/bk answers 409 without an open project, and the browser logs every 4xx as a console error (the DJ acceptance A0/A0b/A6
    // counts it); so ask the cheap rev view first, which answers 200 with slug null when nothing is open
    const offen = await fetch('/proj/aktuell?nur=rev');
    if (!offen.ok || (await offen.json()).slug == null) { bkGespeichert = null; zeigeGraphWahl(); return; }
    const r = await fetch('/proj/bk');
    bkGespeichert = r.ok ? ((await r.json()).gespeichert ?? []) : null;
  } catch { /* the page server is gone: keep what the marker had */ }
  zeigeGraphWahl();
}
export function holeBkSpaeter() { clearTimeout(bkTimer); bkTimer = setTimeout(holeBk, 300); }
export function bkMarkeSpaeter() { if (!bkMarkeTimer) bkMarkeTimer = setTimeout(() => { bkMarkeTimer = null; zeigeGraphWahl(); }, 250); }
export async function speichereSound(kanal) {
  let r;
  try { r = await postJson('/proj/bk/merken', { kanaele: [kanal] }); } catch (e) { melde(`Page server unreachable: ${e.message}`, true); return; }
  window.djkGesendet.push({ bk_merken: { kanal }, code: r.code, antwort: r.j });
  if (!r.ok) melde(`Save sound refused: ${r.j?.text ?? r.j?.fehler ?? r.code}`, true);
  else if (r.j?.bk?.unbekannt?.length) melde(`Sound saved; ${r.j.bk.unbekannt.length} knob value(s) were unknown and kept as stored`, false);
  await holeBk();
}
/** LOAD SOUND: puts the sound saved in the project (graph and knob values) back on this channel. The server sends the graph again on an explicit load. */
export async function ladeSound(kanal) {
  let r;
  try { r = await postJson('/proj/bk/laden', { kanaele: [kanal] }); } catch (e) { melde(`Page server unreachable: ${e.message}`, true); return; }
  window.djkGesendet.push({ bk_laden: { kanal }, code: r.code, antwort: r.j });
  if (!r.ok) melde(`Load sound refused: ${r.j?.text ?? r.j?.fehler ?? r.code}`, true);
  else meldeBkErgebnis(r.j?.baukasten, kanal);
  await holeBk();
}
/** The route answers 200 with one entry per saved channel ({kanal, ok, grund?, text?, hinweis?, hinweis_text?}); a failed slot is ok:false
 *  (no core, time limit, refused, graph file missing) and a hint (graph file changed) rides on an ok slot. Both must reach Andreas. */
function meldeBkErgebnis(liste, kanal) {
  if (!Array.isArray(liste)) return;
  if (liste.length === 0) { melde(`Load sound: nothing saved for ${kanal} in this project`, true); return; }
  const fehler = liste.filter((e) => e?.ok === false);
  if (fehler.length) { melde(`Load sound failed on ${fehler.map((e) => e.kanal ?? kanal).join(', ')}: ${fehler[0].text ?? fehler[0].hinweis_text ?? fehler[0].grund ?? 'unknown reason'}`, true); return; }
  const hinweis = liste.find((e) => e?.hinweis_text ?? e?.hinweis);
  if (hinweis) melde(`Sound loaded, but: ${hinweis.hinweis_text ?? hinweis.hinweis}`, true);
}
export async function holeGraphen() {
  try {
    const j = await (await fetch('/graphen')).json();
    if (Array.isArray(j.graphen)) { learnNames(j.graphen); graphenInfo = { graphen: j.graphen, uebersprungen: j.uebersprungen ?? [] }; graphenGeladen = j.geladen ?? graphenGeladen; if (j.geladen) graphenErhalten = true; }
    try { const p = await (await fetch('/graph/plaetze?ebene=pult')).json(); platzLatenz = latenzMaxAusPlaetzen(p.plaetze); } catch { /* without the list nothing is greyed out */ }
    panelCache.clear();
    reglerCache.clear();
    zeigeGraphWahl();
    zeigeRemix();
    baueSendKnobs();
    if (instrumenteSichtbar()) instrumenteAnsicht.neuBauen();
    ladePaneele();
  } catch { /* the page server is gone: the picker keeps what it had */ }
}
export function setzeGraphenGeladen(neu) {
  const alt = graphenGeladen;
  graphenGeladen = neu ?? {};
  if (graphenErhalten) chainGraphs(graphenGeladen, alt);   // effect chains: a graph taken out leaves its name for the tail (chain_state.js)
  graphenErhalten = true;
  const armiert = lernen.wartet?.pfad?.split('/bk/')[0];   // a graph change on the channel that waits for a controller drops the armed learn
  if (armiert && alt[armiert] !== graphenGeladen[armiert]) lernSchicken('/lernen', { pfad: null });
  zeigeGraphWahl();
  baueSendKnobs();
  zeigeRemix(); zeigePlaetze();   // the REMIX place follows the core state (target, lock of the place switch)
  if (instrumenteSichtbar()) instrumenteAnsicht.neuBauen();   // deferred until pointerup while a panel control is held
  ladePaneele();
}
const graphQuelle = neueKanalQuelle((k) => $$(`[data-graphplatz="${k}"]`).some((e) => e.offsetParent !== null));
fokus.registriere('graph', () => graphQuelle.auswahl());   // window focus: the channel whose graph was chosen or loaded last, while a picker of it is shown
export async function waehleGraph(kanal, name) {
  let r;
  const gewaehlt = graphenInfo.graphen.find((g) => g.name === name);   // its kind decides whether a strip graph is a synth in front
  if (lernen.wartet?.pfad?.startsWith(`${kanal}/bk/`)) lernSchicken('/lernen', { pfad: null });   // the knob it waited for is about to change meaning
  // every graph with knobs has a panel (file or automatic); the graph that is loaded already keeps its knobs (audit G1). On an effect-chain slot the page
  // server writes the start values itself once the graph is in place: sent before the load, the graph that sits there now would hear them (and ring them out in its tail)
  let vorher = {};
  if (name && name !== graphenGeladen[kanal] && !chainSlotOf(kanal)) { const info = await holePanel(name); if (info) vorher = await schickeVorgaben(kanal, panelVorgaben(info.panel)); }
  try { r = await postJson('/graph', { kanal, name }); } catch (e) { melde(`Page server unreachable: ${e.message}`, true); zeigeGraphWahl(true); return; }
  window.djkGesendet.push({ graph: { kanal, name }, code: r.code, antwort: r.j });
  const abgelehnt = graphAblehnung(r);
  if (abgelehnt) { melde(`Graph refused: ${abgelehnt}`, true); await schickeVorgaben(kanal, vorher); }   // the loaded graph gets its values back
  else if (!r.j?.quittung) melde('Graph: no answer from the core yet (a large sampler loads slowly); check the picker', true);
  else if (r.j?.warnung) melde(`Graph loaded, but: ${r.j.warnung}`, true);   // kit-mode stream: Andreas is warned, not locked
  if (!abgelehnt && r.j?.quittung && name) {   // an instrument loaded (or chosen again) is the synth in front; an effect graph on a strip, a removal and a refusal are not
    const art = gewaehlt?.art === 'instrument' || stromVonKanal(kanal) !== null;
    if (istSynthKanal(kanal, art ? { [kanal]: name } : {})) { graphQuelle.merke(kanal); fokus.melde({ kanal }, 'graph'); }
  }
  zeigeGraphWahl(true);   // back to what is really loaded when refused: the select that was just used still has the focus and keeps the refused name otherwise
}
