// Preset panel glue and the EFFECTS binding (bindeEffekte).
import { limiterZustand, fxInhaltText, GRAPH_KANAL_ART } from './effects.js';
import { kanalAnwenden, bauePresetPanel, hostWechsel, istKernGeraet, kernGeraetWerte, presetAusKernKomp, kernGeraetAnfragen, surgeZiele } from './presets.js';   // 1.16: preset browser
import { bindeInstrumente } from './instruments_view.js';
import { GERAETEKNOPF } from './panel_kopf.js';
import { $, $$, zustand } from './page_state.js';
import { channelReadings, fxGewaehlt, sendeWerkzeug, zeigeLimiter } from './effects_view.js';
import { channelHistory, collect } from './face/history.js';
import { FX_KANAELE, istGeraeteseite, instrumenteSichtbar, kompGr, kompPegel, kompWert,setzeBereich, setzeGeraeteseite, folgeGeraeteSpektrum } from './effects_gemeinsam.js';
import { fokus } from './controller_fokus.js';
import { produktion } from './seitenrahmen.js';
import { graphVon, graphenGeladen, graphenInfo, holeBk, holeGraphen, holeHostNamen, hostNamen, ladeSound, oeffneGraphWahl, speichereSound, waehleGraph, zeigeGraphWahl } from './graphs_view.js';
import { bindeBkKnobs, holeLernen, lernAbbrechenFuer, lernSchicken, lernen } from './learn_view.js';
import { taktSichtbar } from './sichtbar_bar.js';
import { chainSlotOf } from './chain_names.js';
export let instrumenteAnsicht = null;   // INSTRUMENTS area (instruments_view.js), bound in bindeEffekte

// 1.16 preset browser (public/presets.js). The page reads and sets the kern's channel compressor (komp) and, since A8, the kern mix tools
// (Gate, Utility; Multiband and Limiter only on buses, which have their own panel since A8b but are not in fxGewaehlt) of the channel picked in EFFECTS (fxGewaehlt), so that is
// what SAVE CURRENT and APPLY reach; the plugin devices are browsable, not applicable.
export let presetPanel = null;
export const presetSenden = async (pfad, daten) => { const r = await fetch(pfad, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(daten ?? {}) }); return { code: r.status, j: await r.json().catch(() => ({})) }; };
// 1.16 U3b: apply a preset to a channel. The server computes the requests (POST /presets/anwenden, target kanal); the page sends them one by one and stops at the first refusal.
// D28: a sound of another instrument asks once, then sends the graph first (the knobs follow only after the core accepted it): presets.js kanalAnwenden.
// Used by the EFFECTS preset browser and by the preset header of an instrument panel. Returns {ok, text}.
export async function wendeKanalPresetAn(id, kanal, opt = {}) {
  const slot = chainSlotOf(kanal), strip = slot?.strip ?? kanal, where = FX_KANAELE.find(([p]) => p === strip)?.[1] ?? strip;
  const name = slot && slot.slot > 1 ? `${where}, FX ${slot.slot}` : where;
  return kanalAnwenden({ senden: presetSenden, regler: sendeWerkzeug, id, kanal, kanalName: name, presetName: opt.presetName, bestaetige: opt.bestaetige });
}
const presetGeraet = (id) => presetPanel?.z.geraete.find((x) => x.id === id);
// Where APPLY of the browser goes. A Surge sound and a Baukasten INSTRUMENT go to the instrument channel chosen in INSTRUMENTS; a preset of an
// EFFECT graph goes to the channel picked in EFFECTS, like the compressor and the mix tools.
function presetKanal(preset) {
  const effect = preset?.geraet === 'baukasten' && graphenInfo.graphen.some((g) => g.name === preset.graph && g.art === 'effekt');
  return !effect && (preset?.geraet === 'baukasten' || preset?.geraet === 'surge') ? instrumenteAnsicht.gewaehlt() : fxGewaehlt;
}
export function zeigePresets() {
  if (presetPanel) { presetPanel.lade(); return; }
  // 1.16 rest U7: the same panel sits in the PRODUCTION browser; while the page is in PRODUCTION the production host answers (hostWechsel)
  presetPanel = bauePresetPanel($('#presets'), hostWechsel({
    geraet: 'komp',
    aktuell: (g) => {
      const d = presetGeraet(g);
      if (istKernGeraet(d)) return kernGeraetWerte(d, fxGewaehlt, (pfad) => zustand.regler?.[pfad]);
      return g === 'komp' ? presetAusKernKomp((feld) => kompWert(fxGewaehlt, feld, undefined)) : null;
    },
    // a Baukasten sound loads its graph on the target (presetKanal) when another one (or none) plays there, after one question (D28). A Surge sound
    // goes to an instrument, and SAVE CURRENT names the instrument it is taken from (D30)
    ziele: surgeZiele,
    kannAnwenden: (g) => g === 'komp' || (g === 'baukasten' || g === 'surge' ? !!instrumenteAnsicht : kernGeraetAnfragen(presetGeraet(g), {}, fxGewaehlt).fehler === undefined),
    anwenden: (preset, g, id) => wendeKanalPresetAn(id, presetKanal(preset), { presetName: preset?.name }),   // g is the device object here, the preset names its device
  }, () => produktion?.presetHost, () => document.body.classList.contains('produktion')));
}

// Was auf jedem Kanal läuft, aus /lage (dieselbe Quelle wie Cyphers Hand): Deck-Titel, Strudel-Muster und Klang, Loop der Box.
// Nur abgefragt, solange die Effekt-Sektion offen ist (alle 2 s).
export const fxInhalt = {};   // channel -> the text last shown on its strip
export async function holeFxInhalt() {
  if ($('#effekte').hidden) return;
  try {
    const lage = await (await fetch('/lage')).json();
    zeigeLimiter(limiterZustand(lage));   // A8b, before the loop: a missing deck field there must not leave the limiter state stale
    for (const [k] of FX_KANAELE) {
      const el = $(`[data-fxinhalt="${CSS.escape(k)}"]`);
      const t = fxInhaltText(k, lage);
      fxInhalt[k] = t;
      if (el) { el.textContent = t; el.title = t; el.classList.toggle('laeuft', t.startsWith('▶')); }
    }
  } catch { /* Seite gleich wieder */ }
}

export function bindeEffekte() {
  for (const t of $$('[data-bereich]')) t.addEventListener('click', () => setzeBereich(t.dataset.bereich));
  $('#instrumente').addEventListener('click', (e) => { if (e.target.closest(GERAETEKNOPF)) setzeGeraeteseite(!istGeraeteseite()); });   // the button in a plate's title bar (panel_kopf.js)
  window.addEventListener('resize', () => { if (istGeraeteseite()) setzeGeraeteseite(true); });   // re-measure the header; no rebuild (an equals war)
  instrumenteAnsicht = bindeInstrumente({ beiWechsel: (alt, neu) => { lernAbbrechenFuer(alt); folgeGeraeteSpektrum(true); fokus.melde({ kanal: neu }, 'instrumente'); },   // the chosen channel tab is the synth in front (controller follow)
    beiReiter: (k) => fokus.melde({ kanal: k }, 'instrumente', { erzwingen: true }),   // a click on the tab that is chosen already: another window may have moved the focus since
    beiBedienung: (k) => fokus.melde({ kanal: k }, 'instrumente'),
    kanaele: Object.keys(GRAPH_KANAL_ART).filter((k) => GRAPH_KANAL_ART[k] === 'instrument'), graphVon,
    hostNameVon: (k) => (graphVon(k) ? null : hostNamen[k] ?? null), bindeKnobs: bindeBkKnobs, zeigeGraphWahl, geraeteseite: istGeraeteseite });
  fokus.registriere('instrumente', () => (instrumenteSichtbar() ? { kanal: instrumenteAnsicht.gewaehlt() } : null));   // window focus: the INSTRUMENTS area or the device page, while it is visible
  document.addEventListener('change', (e) => {   // S12: the effect pickers (<select class="graphwahl">); an instrument channel has the picker button instead
    const sel = e.target.closest?.('select.graphwahl');
    if (sel) waehleGraph(sel.dataset.graphwahl, sel.value);
  });
  document.addEventListener('click', (e) => {   // an instrument channel: INSTRUMENTS area, the Strudel sound column, the window of the live dock
    const b = e.target.closest?.('button[data-graphwahl-knopf]');
    if (!b) return;
    b.blur?.();   // the picker takes the focus; a redraw of the button must not be skipped for it
    oeffneGraphWahl(b.dataset.graphwahlKnopf, b);
  });
  document.addEventListener('click', (e) => {   // S17: SAVE SOUND
    const b = e.target.closest?.('button[data-bkmerken]');
    if (b) { const k = b.dataset.bkmerken; b.blur(); speichereSound(k); }
  });
  document.addEventListener('click', (e) => {   // LOAD SOUND
    const b = e.target.closest?.('button[data-bkladen]');
    if (b) { const k = b.dataset.bkladen; b.blur(); ladeSound(k); }
  });
  holeBk();
  holeHostNamen();
  holeGraphen();
  holeLernen();   // S19
  document.addEventListener('click', (e) => {   // S19: learn button (arm / cancel) and remove control of a learned knob
    const lb = e.target.closest?.('button[data-lern]'), wb = e.target.closest?.('button[data-lern-weg]');
    if (lb) lernSchicken('/lernen', { pfad: lernen.wartet?.pfad === lb.dataset.lern ? null : lb.dataset.lern });
    else if (wb) lernSchicken('/lernen/loeschen', { pfad: wb.dataset.lernWeg });
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && lernen.wartet) lernSchicken('/lernen', { pfad: null }); });
  setInterval(() => {   // the peak history of every channel compressor (a report counts once, at its arrival time): face and history window draw it
    // every channel that reports, the stream channels of the dock included
    for (const k of new Set([...Object.keys(kompPegel), ...Object.keys(kompGr)])) collect(channelHistory(k), channelReadings(k), performance.now());
  }, 50);
  let b = 'library';
  try { b = localStorage.getItem('djk-bereich') || 'library'; } catch { /* ohne Speicher: Library */ }
  setzeBereich(b === 'effekte' || b === 'presets' || b === 'instrumente' || b === 'controller' ? b : 'library');
  taktSichtbar(holeFxInhalt, 2000);
}
