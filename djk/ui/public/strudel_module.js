// The Strudel module (container core U5): the body of a `strudel` place is generated, one row per stream. A row is the pattern editor of the stream
// (the existing neueInstanz code), its sound column, and the strip of the stream (the alias strip `erz/<n>/<suffix>`; the page server resolves the
// alias onto the `strom` track). Rows 1..3 are the defaults, every `strom` track of the strudel group adds its row, and the "+ STREAM" picker opens
// a row for a stream without a track. The page never creates a track: the first pattern is POST /strudel {strom, text}.
import { $, $$, zustand, melde } from './page_state.js';
import { STROEME, stromKanal, stromName, stromListe, stromSpur, hatErzeuger } from './kanaele.js';
import { instanzen, neueInstanz, musterEditorHtml } from './instanzen.js';
import { baueZug } from './deck_view.js';
import { bindeKnoepfe, zeigeWert } from './controls_view.js';
import { bindeFxZuweisung } from './beat_fx_view.js';
import { baueSoundStimme, auffrischeSound } from './strudel_sound.js';
import { live } from './live_view.js';
import { bindeSpurbandZeile } from './track_tape_view.js';
import { oeffneGeraetFenster, GERAET_FENSTER_TEXT } from './device_open.js';
import { baueGrossKlang, auffrischeGrossKlang } from './strudel_gross_sound.js';
import { baueGrossHilfe, auffrischeGrossHilfe } from './strudel_gross_help.js';
import { baueEreignisStreifen, auffrischeStreifen } from './strudel_gross_streifen.js';
import { strudelGrossOffen, bindeStrudelGross, zeigeGrossJetzt } from './strudel_gross.js';
import { baueSchrittekarte, auffrischeSchrittekarte } from './schritte_map.js';
import { gewissenMarkeHtml, bindeGewissenMarke, auffrischeGewissen, starteGewissen } from './strudel_gewissen.js';
import { taktSichtbar } from './sichtbar_bar.js';
import { neuerMeter } from './bedien/meter.js';
import { zeigeKurzName } from './kanalband.js';

const geoeffnet = new Set();   // streams opened by the picker (rows without a track)
const KNOPF = '<svg viewBox="0 0 60 60"><circle class="ring" cx="30" cy="30" r="24"/><path class="bogen"/><line class="zeiger" x1="30" y1="30" x2="30" y2="10"/></svg>';
const farbe = (n) => { const k = (n - 1) % 3; return `var(--c${k ? k + 1 : ''})`; };   // three colours, repeated
export const stromFarbe = farbe;
const wurzel = () => $('#strudel-zeilen');
// Tabs (one per stream row, only the selected row is shown). The choice is per viewer; every storage access may throw and the page works without it.
const TAB_SCHLUESSEL = 'djk-strudel-tab';
let gewaehlt = null;   // the stream the viewer picked (stored value until a pick); the shown stream falls back to the first tab when it has no row
let gewaehltGelesen = false;
function leseTab() {
  if (gewaehltGelesen) return;
  gewaehltGelesen = true;
  try { const v = Number(localStorage.getItem(TAB_SCHLUESSEL)); if (Number.isInteger(v) && v > 0) gewaehlt = v; } catch { /* no storage */ }
}
function merkeTab(n) { try { localStorage.setItem(TAB_SCHLUESSEL, String(n)); } catch { /* no storage */ } }
/** The stream whose row is shown: the pick when it has a row, else the first row. */
export function gewaehlterStrom() {
  leseTab();
  const ns = $$('.instanz', wurzel()).map((x) => Number(x.dataset.strom));
  return ns.includes(gewaehlt) ? gewaehlt : (ns[0] ?? null);
}
function waehleTab(n) { leseTab(); gewaehlt = n; merkeTab(n); zeigeAuswahl(); }

function zeilenHtml(n) {
  return `<div class="instanzkopf"><span class="instanzname">${stromName(n)}</span>`
    + gewissenMarkeHtml(n)
    + `<span class="sg-zustand"></span><div class="meter waagrecht" data-kanal="${stromKanal(n)}"><i></i></div><span class="sg-landung"></span>`
    + '<span class="erzeuger-hinweis" hidden>no generator</span>'
    + `<button class="strom-geraete" data-strom-geraete="${n}" title="Effects and device of this stream's track in its own window" hidden>${GERAET_FENSTER_TEXT.knopf}</button></div>`
    + '<div class="instanz-koerper"><div class="instanz-editor">'
    + musterEditorHtml(n)
    + '<div class="spurbaender" aria-label="Automation lanes"></div></div></div>';
}

/** Builds the row of stream n (editor, sound column, strip), binds it and puts it in stream order. Returns the row. */
export function baueStromZeile(n) {
  const z = document.createElement('div');
  z.className = 'instanz'; z.dataset.strom = String(n); z.setAttribute('style', `--farbe:${farbe(n)}`);
  z.innerHTML = zeilenHtml(n);
  const koerper = $('.instanz-koerper', z);
  $('.instanz-editor', z).append(baueGrossHilfe(n));   // large view only: kit chips and saved patterns
  $('.instanz-editor', z).append(baueEreignisStreifen(n));   // large view only: one bar of what the stream plays
  koerper.append(baueSoundStimme(n));
  koerper.append(baueGrossKlang(n));
  const zug = document.createElement('div');
  zug.className = 'zug'; zug.dataset.kanalzug = stromKanal(n); zug.setAttribute('style', `--farbe:${farbe(n)}`);
  const name = document.createElement('div');
  name.className = 'zugname'; name.textContent = stromName(n); name.title = `Strudel stream ${n}`;
  zug.append(name);
  koerper.append(zug);
  baueZug(zug, stromKanal(n));
  for (const x of $$('.xzuweisung', zug)) x.remove();   // the crossfader side is not a row of the alias
  if (!STROEME.includes(n)) {   // a stream without alias rows: the strip shows, nothing is bound (the server would refuse every path)
    zug.dataset.ohneAlias = '1';
    for (const e of $$('[data-pfad]', zug)) e.removeAttribute('data-pfad');
  }
  const w = wurzel();
  const nach = $$('.instanz', w).find((x) => Number(x.dataset.strom) > n);
  if (nach) w.insertBefore(z, nach); else w.append(z);
  instanzen.set(n, neueInstanz(z));
  $('[data-strom-geraete]', z).addEventListener('click', () => { const spur = stromSpur(live.projekt, n); if (spur) oeffneGeraetFenster(spur.id, melde); });
  bindeGewissenMarke(z, n);
  bindeKnoepfe(z); bindeFxZuweisung(z);
  for (const o of $$('[data-wert]', z)) zeigeWert(o.dataset.wert);
  for (const k of $$('.schalter[data-pfad]', z)) zeigeWert(k.dataset.pfad);
  instanzen.get(n).hole();
  bindeSpurbandZeile(z);
  return z;
}

// pan, mute and the two sends to the module returns bind to the native rows of the track; without the track (no slot) they are not rendered
function zeigeSlotRegler(z, n) {
  const zug = $('.zug', z), spur = stromSpur(live.projekt, n);
  const rets = spur ? (live.projekt?.returns ?? []).filter((r) => r.strudel) : [];
  const sig = spur ? `${spur.nr}|${rets.map((r) => r.nr).join(',')}` : '';
  if ((zug.dataset.slot ?? '') === sig) return;
  for (const e of $$('.slotzeile', zug)) e.remove();
  if (!sig) { delete zug.dataset.slot; return; }
  zug.dataset.slot = sig;
  const knopf = (pfad, text) => `<div class="knopfzeile"><div class="knopf regler" data-griff="${pfad.split('/').pop()}" data-pfad="${pfad}" role="slider" tabindex="0">${KNOPF}</div><div class="beschrift"><label>${text}</label><output data-wert="${pfad}">–</output></div></div>`;
  const s = document.createElement('div');
  s.className = 'slotzeile';
  s.innerHTML = knopf(`spur/${spur.nr}/pan`, 'PAN')
    + rets.map((r) => knopf(`spur/${spur.nr}/send/${r.nr}`, r.strudel.art === 'hall' ? 'HALL' : 'DELAY')).join('')
    + `<button class="schalter" data-pfad="spur/${spur.nr}/mute" title="Mute this stream">M</button>`;
  zug.append(s);
  bindeKnoepfe(s);
  for (const o of $$('[data-wert]', s)) zeigeWert(o.dataset.wert);
  for (const k of $$('.schalter[data-pfad]', s)) zeigeWert(k.dataset.pfad);
}

/** The tab bar: the first child of the place body, created on demand. */
function reiterLeiste() {
  const w = wurzel();
  let l = $('.strom-reiter', w);
  if (!l) {
    l = document.createElement('div');
    l.className = 'strom-reiter chip-gruppe'; l.setAttribute('role', 'tablist'); l.setAttribute('aria-label', 'Strudel streams');
    w.prepend(l);
  }
  return l;
}

/** A stream plays when its generator exists AND the pattern the server holds is not empty or `silence` (what STOP sends). hatErzeuger alone only says the mixer row exists. */
function spieltStrom(n) {
  const text = String(instanzen.get(n)?.server?.text ?? '').trim();
  return hatErzeuger(zustand.regler, n) && text !== '' && text !== 'silence';
}

/** Marks that follow the playing state of each stream (cheap, no polling of its own: called with the 250 ms follow-up and on every reconcile). */
function zeigeMarken() {
  for (const b of $$('.strom-reiter-tab', wurzel())) {
    const an = spieltStrom(Number(b.dataset.stromReiter));
    $('.strom-aktiv', b).hidden = !an;
    b.dataset.aktiv = an ? '1' : '0';
  }
}

/** Shows the row of the selected tab and hides the others (hidden, never rebuilt or moved: editors keep text, focus history and bindings). */
export const zeigeAuswahlJetzt = () => zeigeAuswahl();   // the large view re-runs the row choice when it opens or closes
function zeigeAuswahl() {
  const w = wurzel();
  const aktiv = gewaehlterStrom();
  const alle = strudelGrossOffen();   // the large view shows every row (the same nodes), the tab choice is back when it closes
  for (const z of $$('.instanz', w)) z.hidden = !alle && Number(z.dataset.strom) !== aktiv;
  for (const b of $$('.strom-reiter-tab', w)) {
    const an = Number(b.dataset.stromReiter) === aktiv;
    b.classList.toggle('an', an); b.setAttribute('aria-selected', an ? 'true' : 'false');
  }
}

function zeigeReiter(soll) {
  const leiste = reiterLeiste();
  const sel = $('select[data-strom-plus]', leiste);
  for (const b of $$('.strom-reiter-tab', leiste)) if (!soll.includes(Number(b.dataset.stromReiter))) b.remove();
  let nach = sel;   // walks backwards: the picker stays last, a tab that already sits in place is not touched
  for (const n of [...soll].reverse()) {
    let b = $(`.strom-reiter-tab[data-strom-reiter="${n}"]`, leiste);
    if (!b) {
      b = document.createElement('button');
      b.className = 'chip strom-reiter-tab'; b.dataset.stromReiter = String(n); b.setAttribute('role', 'tab');   // the master chip: one stream of the row, the chosen one is filled
      b.setAttribute('style', `--farbe:${farbe(n)}`);
      b.title = `Show the ${stromName(n)} row (the dot marks a stream with a running pattern, the bar is its level)`;
      b.innerHTML = `<span class="kanalnr">${n}</span><span class="strom-reiter-name">${stromName(n)}</span><span class="kanalname"></span><span class="strom-aktiv" hidden aria-label="playing"></span>`;
      b.append(neuerMeter({ kanal: stromKanal(n), richtung: 'waagrecht', einfarbig: true }).knoten);
      zeigeKurzName(n, b);
      b.addEventListener('click', () => waehleTab(n));
    }
    if (b.parentElement !== leiste || b.nextElementSibling !== nach) leiste.insertBefore(b, nach ?? null);   // keeps stream order
    nach = b;
  }
}

function zeigePicker() {
  const w = wurzel();
  let sel = $('select[data-strom-plus]', w);
  const gezeigt = new Set($$('.instanz', w).map((x) => Number(x.dataset.strom)));
  const frei = STROEME.filter((n) => !gezeigt.has(n));
  if (!sel) {
    sel = document.createElement('select');
    sel.className = 'strom-plus'; sel.dataset.stromPlus = '1'; sel.setAttribute('aria-label', 'Open a stream row');
    sel.addEventListener('change', () => {
      const n = Number(sel.value);
      sel.value = '';
      if (!STROEME.includes(n)) return;
      geoeffnet.add(n);
      leseTab(); gewaehlt = n; merkeTab(n);   // the new stream's tab is selected
      zeigeStromZeilen();
    });
    reiterLeiste().append(sel);
  }
  sel.innerHTML = `<option value="">+ STREAM</option>${frei.map((n) => `<option value="${n}">${stromName(n)}${n > 3 ? '' : ` (${n})`}</option>`).join('')}`;
  sel.hidden = frei.length === 0;
}

/** Reconciles the rows with the live project: adds a missing row, drops one that has neither default, track nor pick. Safe to call often. */
export function zeigeStromZeilen() {
  const w = wurzel();
  if (!w) return;
  const soll = stromListe(live.projekt, [...geoeffnet]);
  for (const n of soll) if (!instanzen.has(n) || !$(`.instanz[data-strom="${n}"]`, w)) baueStromZeile(n);
  for (const z of $$('.instanz', w)) {
    const n = Number(z.dataset.strom);
    if (!soll.includes(n)) { z.remove(); instanzen.delete(n); continue; }
    const hinweis = $('.erzeuger-hinweis', z);
    hinweis.hidden = hatErzeuger(zustand.regler, n);
    $('[data-strom-geraete]', z).hidden = !stromSpur(live.projekt, n);   // per-stream effects live in the device window of the track; no track, nothing to open
    zeigeSlotRegler(z, n);
  }
  zeigeReiter(soll);
  zeigePicker();
  zeigeAuswahl();
  zeigeMarken();
}

/** Closes the rows that were opened by hand and have no track. */
export function schliesseGeoeffnete() { geoeffnet.clear(); zeigeStromZeilen(); }

/** Page start: the default rows, then the follow-up of generator hint and sound column (4 times a second, cheap). */
export function bindeStromZeilen() {
  zeigeStromZeilen();
  bindeStrudelGross();
  baueSchrittekarte();
  starteGewissen();
  const auffrischen = () => { auffrischeSound(); auffrischeGrossKlang(); auffrischeGrossHilfe(); auffrischeStreifen(); auffrischeGewissen(); auffrischeSchrittekarte(); zeigeGrossJetzt(); for (const z of $$('.instanz', wurzel())) $('.erzeuger-hinweis', z).hidden = hatErzeuger(zustand.regler, Number(z.dataset.strom)); zeigeMarken(); };
  taktSichtbar(auffrischen, 250);   // quiet while the tab is hidden, one refresh when it comes back
}

/** Brings the row of stream n to the front (a pattern was loaded into it from the library): selects its tab. */
export function zeigeStrom(n) { if (wurzel()) waehleTab(n); }
