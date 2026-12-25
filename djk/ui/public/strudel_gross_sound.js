// Strudel large view, task 5: the sound part of a column. Under the action row of every stream it shows the instrument line, OPEN and the front
// knobs of the card the live dock draws for the same channel (same model, same adapters, so the same values). Hidden by CSS outside `.gross`;
// nothing is built or refreshed while the large view is off. The small deck keeps its own sound column (strudel_sound.js).
import { $, $$, melde } from './page_state.js';
import { deviceName } from './device_names.js';
import { oeffneFensterRoh, FENSTER_GESPERRT } from './window_open.js';
import { graphenGeladen, kanalAdapter, hostKarten, zeigeGraphWahl, panelKopf } from './graphs_view.js';
import { zeichne } from './controls_view.js';
import { stromKanal, stromName } from './kanaele.js';
import { liveStand } from './live_dock/host.js';
import { liveModell, liveKanaele, LIVE_FRONT_MAX } from './live_dock/model.js';
import { instanzen } from './instanzen.js';
import { baueRack } from './rack/rack.js';
import { faerbeStromKnoepfe } from './ctl_farben_stream.js';

const SAMPLE_KIT = 1;   // stream 1 plays the sample kit: the pattern names the sounds, there is no instrument
/** Pure: does the column of stream `n` play the sample kit? The target the server names (GET /strudel `ziel`) decides: `kit:...` is a kit, any other
 *  target (`midi:...`, `bk:...`) is not; without a target the stream number decides as before (stream 1 is the kit). */
export function kitStrom(n, ziel) {
  const z = typeof ziel === 'string' ? ziel : '';
  if (z.startsWith('kit:')) return true;
  if (z !== '') return false;
  return n === SAMPLE_KIT;
}
const KNOPF_SVG = '<svg viewBox="0 0 60 60"><circle class="ring" cx="30" cy="30" r="24"/><path class="bogen"/>'
  + '<line class="zeiger" x1="30" y1="30" x2="30" y2="10"/></svg>';
const HOST_ART = { 'vst3:rb338': 'rb338', 'vst3:baukasten': 'baukasten' };

/** Pure: what the sound part of channel `kanal` shows, from the dock model. opt: { kit, graph (name loaded on the channel), hostArt (art of GET /klang) }.
 *  -> { art: 'kit' | 'rb338' | 'surge' | 'baukasten' | 'graph' | 'leer', name, knoepfe: [{ id: 'bk:<p>' | 'host:<p>', name, vorgabe }] } (at most 8 knobs). */
export function klangSpalte(modell, kanal, opt = {}) {
  if (opt.kit) return { art: 'kit', name: 'sample kit', knoepfe: [] };
  const karten = [...(modell?.zeilen ?? []).flatMap((z) => z.karten ?? []), ...(modell?.master ?? [])];
  const karte = karten.find((k) => k.id === kanal);
  if (!karte) return { art: 'leer', name: 'No instrument', knoepfe: [] };
  const knoepfe = (karte.knoepfe ?? []).slice(0, LIVE_FRONT_MAX).map((k) => ({ id: k.param, name: k.name, vorgabe: k.vorgabe }));
  const name = karte.untertitel || 'No instrument';
  if (opt.graph) return { art: 'graph', name, knoepfe };
  if (HOST_ART[opt.hostArt]) return { art: HOST_ART[opt.hostArt], name, knoepfe };
  const host = knoepfe.some((k) => k.id.startsWith('host:')) || (karte.untertitelArt === 'instrument' && name !== 'No instrument');
  if (host) return { art: 'surge', name, knoepfe };
  return { art: 'leer', name: 'No instrument', knoepfe: [] };
}

const adapter = new Map();
const adapterVon = (k) => { if (!adapter.has(k)) adapter.set(k, kanalAdapter(k)); return adapter.get(k); };
/** The adapter and parameter of a model knob id (`bk:<p>` through the channel adapter, `host:<p>` through the host plate), as the dock does. */
function griffe(kanal, id) {
  if (id.startsWith('bk:')) return { a: () => adapterVon(kanal), p: id.slice(3) };
  if (id.startsWith('host:')) return { a: () => hostKarten.eintrag(kanal)?.adapter, p: id.slice(5) };
  return null;
}
function bindeKnopf(el, kanal, id) {
  const g = griffe(kanal, id);
  if (!g) return;
  if (id.startsWith('bk:') && /^k\d+$/.test(g.p)) el.dataset.ctlPfad = `${kanal}/bk/${g.p.slice(1)}`;   // ctl_farben_stream.js: the LED colour of the encoder that drives it
  const lies = () => { const v = g.a()?.get(g.p); return typeof v === 'number' ? v : 0.5; };
  const setze = (v) => { const x = Math.max(0, Math.min(1, v)); g.a()?.set(g.p, x); zeichne({ el, x }); };
  let start = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    el.setPointerCapture(e.pointerId); start = { x: lies(), y: e.clientY }; e.preventDefault();
  });
  el.addEventListener('pointermove', (e) => { if (start) setze(start.x + (start.y - e.clientY) / 220 * (e.shiftKey ? 0.2 : 1)); });
  const los = () => { start = null; };
  el.addEventListener('pointerup', los);
  el.addEventListener('pointercancel', los);
  el.addEventListener('wheel', (e) => { e.preventDefault(); setze(lies() + (e.deltaY < 0 ? 0.02 : -0.02)); }, { passive: false });
}

/** The sound part of stream n (appended to its row by baueStromZeile). */
export function baueGrossKlang(n) {
  const k = stromKanal(n);
  const s = document.createElement('div');
  s.className = 'sg-klang'; s.dataset.klang = k; s.setAttribute('aria-label', `Sound of ${stromName(n)}`);
  s.innerHTML = '<div class="sg-klang-kopf"><span class="sg-klang-name"></span>'
    + `<button type="button" class="tb tb-klein" data-synth-oeffnen="${k}" title="Open the full panel of this instrument in its own window">OPEN ↗</button>`   // hidden by baue() while the column plays a kit
    + '</div>'
    // Andreas 2026-12-18: pick the instrument and its preset right here, not only in the instrument view. The picker is the shared one of the small deck
    // (a [data-graphplatz] element, filled by zeigeGraphWahl), the preset head is the one of the instrument panel (panelKopf: list, steps, SAVE).
    + `<div class="graphplatz sg-klang-wahl" data-graphplatz="${k}"></div><div class="sg-klang-preset"></div>`
    + '<div class="sg-klang-knoepfe"></div>';
  for (const b of $$('[data-synth-oeffnen]', s)) b.addEventListener('click', () => {   // the same call as strudel_sound.js
    try { localStorage.setItem('djk-instrument', k); } catch { /* the window opens on its first tab */ }
    oeffneFensterRoh({
      adresse: '/#tablet', name: `djk-synth-${k.replace('/', '-')}`, breite: 1100, hoehe: 880, melde, meldung: FENSTER_GESPERRT, anpassen: true,
    });
  });
  return s;
}

let warGross = false;
export function baue(s, spalte, kanal) {
  const feld = $('.sg-klang-knoepfe', s);
  for (const b of $$('[data-synth-oeffnen]', s)) b.style.display = spalte.art === 'kit' ? 'none' : '';   // a kit has no instrument window
  const wahl = $('.sg-klang-wahl', s), presetHost = $('.sg-klang-preset', s);
  wahl.hidden = spalte.art === 'kit';   // the sample kit has no instrument to pick (its sounds are named in the pattern)
  if (!wahl.hidden && !wahl.firstChild) zeigeGraphWahl(true);
  const graph = spalte.art === 'kit' ? '' : (graphenGeladen[kanal] ?? '');
  if (presetHost.dataset.fuer !== graph) {   // the preset head follows the loaded graph; a host instrument or none has no Cypher Modular presets
    presetHost.dataset.fuer = graph;
    presetHost.replaceChildren();
    const ziel = document.createElement('div');
    presetHost.append(ziel);
    if (graph) panelKopf(kanal, graph, deviceName(graph), adapterVon(kanal))(ziel, {});
  }
  presetHost.hidden = !graph;
  $('.sg-klang-name', s).textContent = spalte.knoepfe.length || spalte.art !== 'leer' ? spalte.name : 'No instrument';
  // names come from a graph panel or a plug-in: nodes by textContent and setAttribute, never through markup
  const knopf = (x, i) => {
    const huelle = document.createElement('div'), el = document.createElement('div'), name = document.createElement('span');
    huelle.className = 'sound-knopf';
    el.className = 'knopf'; el.dataset.i = String(i);
    el.setAttribute('role', 'slider'); el.setAttribute('tabindex', '0');
    el.setAttribute('aria-label', x.name); el.setAttribute('title', `${x.name} · drag up/down, wheel, shift = fine`);
    el.innerHTML = KNOPF_SVG;   // fixed markup of this file
    name.textContent = x.name;
    huelle.append(el, name);
    return huelle;
  };
  s.classList.toggle('mit-rack', spalte.art === 'kit');
  if (spalte.art === 'kit') {   // the drum rack takes the place of the old kit hint (rack/rack.js)
    s._rack ??= baueRack(Number(kanal.split('/')[1]));
    feld.replaceChildren(s._rack.wurzel);
    return;   // the knobs of the rack are its own (rack/pad_knoepfe.js), none of the instrument knobs below
  } else if (spalte.knoepfe.length) feld.replaceChildren(...spalte.knoepfe.map(knopf));
  else {
    const h = document.createElement('span');
    h.className = 'sound-hinweis'; h.textContent = 'no front knobs';
    feld.replaceChildren(h);
  }
  for (const el of $$('.knopf', feld)) bindeKnopf(el, kanal, spalte.knoepfe[Number(el.dataset.i)].id);
}
function zeigeWerte(s, spalte, kanal) {
  if (spalte.art === 'kit') return;   // the rack draws itself
  for (const el of $$('.knopf', s)) {
    const x = spalte.knoepfe[Number(el.dataset.i)], g = griffe(kanal, x.id), v = g?.a()?.get(g.p);
    zeichne({ el, x: typeof v === 'number' ? v : (x.vorgabe ?? 0.5) });
  }
}

/** Keeps every sound part following the loaded instruments and the knob values. Returns at once unless #deck-c is large; the first call after
 *  opening reads the host plates once (`hostKarten.frisch`). Called from the 250 ms follow-up of strudel_module.js. */
export function auffrischeGrossKlang() {
  if (!$('#deck-c')?.classList.contains('gross')) { warGross = false; return; }
  if (!warGross) { warGross = true; Promise.resolve(hostKarten.frisch?.()).catch(() => {}); }
  const teile = $$('#deck-c .sg-klang');
  if (!teile.length) return;
  const nummern = teile.map((s) => Number(s.dataset.klang.split('/')[1]));
  const stand = liveStand();
  const modell = liveModell(stand, liveKanaele(nummern));
  for (const s of teile) {
    if (s.offsetParent === null) continue;
    const kanal = s.dataset.klang, n = Number(kanal.split('/')[1]);
    const spalte = klangSpalte(modell, kanal, { kit: kitStrom(n, instanzen.get(n)?.server?.ziel), graph: graphenGeladen[kanal] ?? '', hostArt: hostKarten.eintrag(kanal)?.art });
    const sig = `${spalte.art}|${spalte.name}|${spalte.knoepfe.map((x) => `${x.id}:${x.name}`).join(',')}`;
    if (s.dataset.sig !== sig) { s.dataset.sig = sig; baue(s, spalte, kanal); }
    zeigeWerte(s, spalte, kanal);
    faerbeStromKnoepfe(s);   // the knobs a controller drives show the colour of its LED
    if (spalte.art === 'kit') s._rack?.auffrische();   // the rack asks the page server about once a second while its column shows
  }
}
