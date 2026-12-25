// Strudel module, SOUND column of a stream row (2026-11-14, Andreas: "weiß auch nicht wie ich da jetzt ein instrument wählen würde"): per stream the instrument
// picker and the first four knobs of the instrument it plays, right beside the pattern editor. The picker is the shared graph picker
// (a [data-graphplatz] element, filled by zeigeGraphWahl; a click on its button opens the shared picker); the knobs drive the
// knob rows <channel>/bk/1..4 through the same adapter as the INSTRUMENTS area. DRUMS plays the sample kit, which has no instrument to pick.
import { $, $$, melde } from './page_state.js';
import { oeffneFensterRoh, FENSTER_GESPERRT } from './window_open.js';
import { graphenGeladen, graphenInfo, hostNamen, kanalAdapter } from './graphs_view.js';
import { zeichne } from './controls_view.js';
import { knopfNamen } from './effects.js';
import { esc } from './util.js';
import { stromKanal, stromName } from './kanaele.js';
import { fokus, istSynthKanal, neueStimmenQuelle } from './controller_fokus.js';
import { instanzen } from './instanzen.js';
import { kitStrom } from './strudel_gross_sound.js';
import { baueRackKompakt } from './rack/rack_kompakt.js';
import { faerbeStromKnoepfe } from './ctl_farben_stream.js';

const SAMPLE_KIT = 1;   // stream 1 plays the sample kit: the pattern names the sounds, there is no instrument to pick
const KNOPF_SVG = '<svg viewBox="0 0 60 60"><circle class="ring" cx="30" cy="30" r="24"/><path class="bogen"/><line class="zeiger" x1="30" y1="30" x2="30" y2="10"/></svg>';
const stimmen = neueStimmenQuelle();
let zeileZuletzt = null;   // the stream row (tab, column of the large view) touched last
/** The row of the stream touched last, while it is shown: the large view hides the sound column, so the voice alone would lose the focus there at the next window focus. */
function zeilenAuswahl() {
  if (!zeileZuletzt) return null;
  const z = [...document.querySelectorAll('.instanz')].find((e) => e.dataset?.strom === zeileZuletzt.split('/')[1]);
  return z && z.offsetParent !== null ? { kanal: zeileZuletzt } : null;
}
fokus.registriere('strudel', () => stimmen.auswahl() ?? zeilenAuswahl());   // window focus: the voice touched last, while its column or row is shown
/** A touch of a stream (its tab, its row, its sound column) makes its instrument the synth in front, so the keys of a controller play it (MIDI follow).
 *  The drums (the sample kit) put the drum rack that is shown in front, so the pads play it; a stream with no instrument loaded (no graph, no host) moves nothing. */
export function meldeStimme(k) {
  if (k === stromKanal(SAMPLE_KIT)) {   // the drums: the rack that is shown takes the pads and keys (rack_fokus.js); no rack shown, the focus stays
    for (const r of document.querySelectorAll('[data-rack-fokus]')) if (r._rackFokus?.()) return;
    return;
  }
  if (!istSynthKanal(k) || !(graphenGeladen[k] || hostNamen[k])) return;
  stimmen.merke(k); zeileZuletzt = k;
  fokus.melde({ kanal: k }, 'strudel');
}
const adapter = new Map();
const adapterVon = (k) => { if (!adapter.has(k)) adapter.set(k, kanalAdapter(k)); return adapter.get(k); };

function baueKnoepfe(feld, k) {
  const name = graphenGeladen[k] ?? '';
  if (feld.dataset.fuer === name) return;
  feld.dataset.fuer = name;
  const namen = knopfNamen(graphenInfo.graphen, name);
  if (!namen) { feld.innerHTML = `<span class="sound-hinweis">${k === stromKanal(SAMPLE_KIT) ? 'sample kit: the pattern names the sounds' : 'host instrument: its panel is under INSTRUMENTS'}</span>`; return; }
  feld.innerHTML = namen.map(([nr, n]) => `<div class="sound-knopf"><div class="knopf" data-bk="k${nr}" data-ctl-pfad="${k}/bk/${nr}" role="slider" tabindex="0" aria-label="${esc(n)}" title="${esc(n)} · drag up/down, wheel, shift = fine">${KNOPF_SVG}</div><span>${esc(n)}</span></div>`).join('');
  for (const el of $$('.knopf', feld)) bindeKnopf(el, k);
  zeigeWerte(feld, k);
}
function bindeKnopf(el, k) {
  const param = el.dataset.bk, a = () => adapterVon(k);
  const setze = (v) => { const x = Math.max(0, Math.min(1, v)); a().set(param, x); zeichne({ el, x }); };
  let start = null;
  el.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; el.setPointerCapture(e.pointerId); start = { x: a().get(param) ?? 0.5, y: e.clientY }; e.preventDefault(); });
  el.addEventListener('pointermove', (e) => { if (start) setze(start.x + (start.y - e.clientY) / 220 * (e.shiftKey ? 0.2 : 1)); });
  const los = () => { start = null; };
  el.addEventListener('pointerup', los);
  el.addEventListener('pointercancel', los);
  el.addEventListener('wheel', (e) => { e.preventDefault(); setze((a().get(param) ?? 0.5) + (e.deltaY < 0 ? 0.02 : -0.02)); }, { passive: false });
}
function zeigeWerte(feld, k) {
  for (const el of $$('.knopf[data-bk]', feld)) { const v = adapterVon(k).get(el.dataset.bk); zeichne({ el, x: typeof v === 'number' ? v : 0.5 }); }
}

// The sound column of one stream row: instrument picker (not for the sample kit) and the first four knobs. Built with the row (strudel_module.js).
export function baueSoundStimme(n) {
  const k = stromKanal(n), kit = n === SAMPLE_KIT;
  const s = document.createElement('div');
  s.className = 'sound-stimme'; s.dataset.sound = k; s.setAttribute('aria-label', `Sound of ${stromName(n)}`);
  s.innerHTML = `<div class="sound-kopf"><span class="sound-name">${stromName(n)}</span>`
    + (kit ? '' : `<button type="button" data-synth-oeffnen="${k}" title="Open the full panel of this instrument in its own window">OPEN ↗</button>`) + '</div>'
    + (kit ? '' : `<div class="graphplatz" data-graphplatz="${k}"></div>`) + '<div class="sound-knoepfe"></div>';
  s._rack = baueRackKompakt(n);   // the drum rack strip: shown instead of the kit hint while the stream plays a kit (rack/rack_kompakt.js)
  s.append(s._rack.wurzel);
  // Touching the voice (the picker, a knob, the head) makes its instrument the synth in front; the sample kit and a stream with no instrument loaded (no graph, no host) do not (the picker reports after the load, waehleGraph) (the focus stays at the last synth).
  s.addEventListener('pointerdown', () => meldeStimme(k), true);
  // OPEN: the device page (#tablet) of this stream in its own window. The page opens on the channel stored as the chosen instrument tab.
  for (const b of $$('[data-synth-oeffnen]', s)) b.addEventListener('click', () => {
    try { localStorage.setItem('djk-instrument', k); } catch { /* the window opens on its first tab */ }
    oeffneFensterRoh({ adresse: '/#tablet', name: `djk-synth-${k.replace('/', '-')}`, breite: 1100, hoehe: 880, melde, meldung: FENSTER_GESPERRT, anpassen: true });   // the one opener helper (window_open.js)
  });
  return s;
}
// Keeps every sound column following the loaded instruments and the knob values (called 4 times a second, cheap).
export function auffrischeSound() {
  for (const s of $$('.sound-stimme')) {
    if (s.offsetParent === null) continue;   // hidden (the place shows something else)
    const f = $('.sound-knoepfe', s);
    baueKnoepfe(f, s.dataset.sound); zeigeWerte(f, s.dataset.sound);
    faerbeStromKnoepfe(f);   // the knobs a controller drives show the colour of its LED
    const n = Number(s.dataset.sound.split('/')[1]);
    s._rack?.auffrische(kitStrom(n, instanzen.get(n)?.server?.ziel));
  }
}
