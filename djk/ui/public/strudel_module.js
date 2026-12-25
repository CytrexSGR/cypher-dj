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
import { baueSoundStimme, auffrischeSound, meldeStimme } from './strudel_sound.js';
import { live } from './live_view.js';
import { bindeSpurbandZeile } from './track_tape_view.js';
import { oeffneGeraetFenster, kannGeraetFenster, GERAET_FENSTER_TEXT } from './device_open.js';
import { baueGrossKlang, auffrischeGrossKlang } from './strudel_gross_sound.js';
import { baueGrossHilfe, auffrischeGrossHilfe } from './strudel_gross_help.js';
import { baueEreignisStreifen, auffrischeStreifen } from './strudel_gross_streifen.js';
import { strudelGrossOffen, bindeStrudelGross, zeigeGrossJetzt } from './strudel_gross.js';
import { baueSchrittekarte, auffrischeSchrittekarte } from './schritte_map.js';
import { gewissenMarkeHtml, bindeGewissenMarke, auffrischeGewissen, starteGewissen } from './strudel_gewissen.js';
import { baueVerhaltenBereich, bindeBasis, bindeVerhalten } from './strudel_verhalten.js';
import { taktSichtbar } from './sichtbar_bar.js';
import { bindeSchwarmLeiste } from './schwarm_leiste.js';
import { neuerMeter } from './bedien/meter.js';
import { zeigeKurzName } from './kanalband.js';
import { markDoor } from './face/wet_door.js';
import { throwKey } from './throw_key.js';

const geoeffnet = new Set();   // streams opened by the picker (rows without a track)
// A stream above 3 shows its tab only while it holds a pattern, or once it held one or was picked in this page session (Andreas 2026-12-18: eight
// empty tabs are no use; a STOP must not take away the tab with its text and PLAY). A resting row stays built (its editor and poll live on) but is
// hidden everywhere, the large view too, and the + STREAM picker offers it.
const gesehen = new Set();
const hatMuster = (n) => { const t = String(instanzen.get(n)?.server?.text ?? '').trim(); return t !== '' && t !== 'silence'; };
function zeigtStrom(n) {
  if (n <= 3 || geoeffnet.has(n) || gesehen.has(n)) return true;
  if (!hatMuster(n)) return false;
  gesehen.add(n);
  return true;
}
const ruht = (z) => z.dataset.ruht === '1';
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
  const ns = $$('.instanz', wurzel()).filter((x) => !ruht(x)).map((x) => Number(x.dataset.strom));
  return ns.includes(gewaehlt) ? gewaehlt : (ns[0] ?? null);
}
function waehleTab(n) { leseTab(); gewaehlt = n; merkeTab(n); zeigeAuswahl(); }

function zeilenHtml(n) {
  return `<div class="instanzkopf"><span class="instanzname">${stromName(n)}</span>`
    + gewissenMarkeHtml(n)
    + `<span class="sg-zustand"></span><div class="meter waagrecht" data-kanal="${stromKanal(n)}"><i></i></div><span class="sg-landung"></span>`
    + '<span class="erzeuger-hinweis" hidden>no generator</span>'
    + `<button class="strom-geraete tb tb-klein" data-strom-geraete="${n}" title="Effects and device of this stream's track in its own window" hidden>${GERAET_FENSTER_TEXT.knopf}</button></div>`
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
  $('.instanz-editor', z).append(baueVerhaltenBereich(n));   // behaviour layer: switch, role, own way, offset (POST /verhalten)
  koerper.append(baueSoundStimme(n));
  z.addEventListener('pointerdown', () => meldeStimme(stromKanal(n)), true);   // touching the row (editor, knobs, picker) puts its instrument in front for the controller keys
  koerper.append(baueGrossKlang(n));
  const zug = document.createElement('div');
  zug.className = 'zug'; zug.dataset.kanalzug = stromKanal(n); zug.setAttribute('style', `--farbe:${farbe(n)}`);
  const name = document.createElement('div');
  name.className = 'zugname'; name.textContent = stromName(n); name.title = `Strudel stream ${n}: show its code (a controller follows it)`;
  name.addEventListener('click', () => { waehleTab(n); meldeStimme(stromKanal(n)); });   // in the strip bank the name is the jump mark of its row
  zug.append(name);
  koerper.append(zug);
  baueZug(zug, stromKanal(n));
  for (const x of $$('.xzuweisung', zug)) x.remove();   // the crossfader side is not a row of the alias
  // The strip's FX buttons assign a CORE channel (/fx/zuweisung), and a stream is none: on a stream they lit up and did nothing (2026-12-18).
  // The stream's own switches are the row buttons 1, 2, 3 of zeigeSlotRegler (spur/<nr>/fx/<u>, the beat FX of its strom track).
  for (const x of $$('.fxzuweisung', zug)) x.remove();
  if (!STROEME.includes(n)) {   // a stream without alias rows: the strip shows, nothing is bound (the server would refuse every path)
    zug.dataset.ohneAlias = '1';
    for (const e of $$('[data-pfad]', zug)) e.removeAttribute('data-pfad');
  }
  const w = wurzel();
  const nach = $$('.instanz', w).find((x) => Number(x.dataset.strom) > n);
  if (nach) w.insertBefore(z, nach); else w.append(z);
  instanzen.set(n, neueInstanz(z));
  bindeBasis(n, instanzen.get(n));   // with a role the editor shows the base, not the layer's wrapper
  $('[data-strom-geraete]', z).addEventListener('click', () => { const spur = stromSpur(live.projekt, n); if (spur) oeffneGeraetFenster(spur.id, melde); });
  bindeGewissenMarke(z, n);
  bindeKnoepfe(z); bindeFxZuweisung(z);
  for (const o of $$('[data-wert]', z)) zeigeWert(o.dataset.wert);
  for (const k of $$('.schalter[data-pfad]', z)) zeigeWert(k.dataset.pfad);
  instanzen.get(n).hole();
  bindeSpurbandZeile(z);
  return z;
}

// pan, mute, the beat FX 1 to 3 and the two sends to the module returns bind to the native rows of the track; without the track (no slot) they are not rendered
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
    + `<button class="schalter tb tb-mute tb-klein" data-pfad="spur/${spur.nr}/mute" title="Mute this stream">M</button>`
    + [1, 2, 3].map((u) => `<button class="schalter fx-schalter" data-pfad="spur/${spur.nr}/fx/${u}" title="Beat FX ${u} on this stream">${u}</button>`).join('');
  zug.append(s);
  for (const r of rets) {
    const zeile = $(`[data-pfad="spur/${spur.nr}/send/${r.nr}"]`, s).parentElement, art = r.strudel.art === 'hall' ? 'HALL' : 'DELAY';
    markDoor(zeile.querySelector('label'), r.strudel.art, 'strudel');
    zeile.append(throwKey(`spur/${spur.nr}/send/${r.nr}`, art));
  }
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

/** A generator serves the stream: the heartbeat of its process (`ziel` of GET /strudel) or a mixer row the core reported. The rows alone are no
 *  proof of absence: the core reports a row only once it left its default. */
const mitErzeuger = (n) => typeof instanzen.get(n)?.server?.ziel === 'string' || hatErzeuger(zustand.regler, n);

/** A stream plays when its generator exists AND the pattern the server holds is not empty or `silence` (what STOP sends). */
function spieltStrom(n) {
  const text = String(instanzen.get(n)?.server?.text ?? '').trim();
  return mitErzeuger(n) && text !== '' && text !== 'silence';
}

/** Marks that follow the playing state of each stream (cheap, no polling of its own: called with the 250 ms follow-up and on every reconcile). */
function zeigeMarken() {
  // a resting stream that got a pattern (a write of Cypher or another page) wakes up: one reconcile
  if (!imAbgleich && $$('.instanz', wurzel()).some((z) => ruht(z) && zeigtStrom(Number(z.dataset.strom)))) { zeigeStromZeilen(); return; }
  for (const b of $$('.strom-reiter-tab', wurzel())) {
    const an = spieltStrom(Number(b.dataset.stromReiter));
    $('.strom-aktiv', b).hidden = !an;
    b.dataset.aktiv = an ? '1' : '0';
  }
}

// The strip bank (bedien/README.md rule 4: live knobs are never behind a tab). A compact module at least BANK_AB wide shows the strip and the
// sound knobs of EVERY stream as one row each, in stream order; the tabs are jump marks then: they choose whose code stands above, and the row
// of that stream is marked (the controller follows it). Narrower, the tabs show one stream at a time. Only classes change, no node moves.
export const BANK_AB = 700;          // px of the module's width from which every strip shows
const BANK_ZWEI_AB = 1400, BANK_KLANG_AB = 680;   // two banks side by side from that width (or with more than four streams); a bank this wide keeps the sound knobs (236 px of them and 440 of strip)
export function bankLage(breite, streams) {
  if (!(breite >= BANK_AB)) return null;
  const spalten = breite >= BANK_ZWEI_AB || streams > 4 ? 2 : 1;
  return { spalten, eng: breite / spalten < BANK_KLANG_AB };
}
function legeBank(w, aktiv) {
  const reihen = $$('.instanz', w).filter((z) => !ruht(z));
  const bank = strudelGrossOffen() ? null : bankLage(w.clientWidth, reihen.length);
  w.classList.toggle('sb-offen', !!bank);
  w.classList.toggle('sb-zwei', bank?.spalten === 2);
  w.classList.toggle('sb-eng', !!bank?.eng);
  for (const z of $$('.instanz', w)) z.classList.toggle('sb-weg', !!bank && Number(z.dataset.strom) !== aktiv);
  if (bank) reihen.forEach((z, i) => { z.style.setProperty('--sb-zeile', String(Math.floor(i / bank.spalten))); z.style.setProperty('--sb-spalte', String(i % bank.spalten)); });
  return !!bank;
}
let breiteWache = null;
function bewacheBreite(w) {
  const Beobachter = globalThis.ResizeObserver;
  if (breiteWache || !Beobachter) return;
  let zuletzt = 0;
  breiteWache = new Beobachter(() => { if (w.clientWidth !== zuletzt) { zuletzt = w.clientWidth; zeigeAuswahl(); } });
  breiteWache.observe(w);
}

/** Shows the row of the selected tab and hides the others (hidden, never rebuilt or moved: editors keep text, focus history and bindings).
 *  A wide module keeps every row, the unchosen ones reduced to their sound knobs and strip (legeBank). */
export const zeigeAuswahlJetzt = () => zeigeAuswahl();   // the large view re-runs the row choice when it opens or closes
function zeigeAuswahl() {
  const w = wurzel();
  const aktiv = gewaehlterStrom();
  const gross = strudelGrossOffen();   // the large view shows every row (the same nodes), the tab choice is back when it closes
  const alle = legeBank(w, aktiv) || gross;
  for (const z of $$('.instanz', w)) z.hidden = ruht(z) || (!alle && Number(z.dataset.strom) !== aktiv);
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
      b.addEventListener('click', () => { waehleTab(n); meldeStimme(stromKanal(n)); });   // a tab click also moves the controller keys to its instrument (MIDI follow)
      if (n > 3) {   // streams above 3 can be closed again (1..3 are fixed): STOP if it plays, then the tab rests and + STREAM offers it
        const x = document.createElement('span');
        x.className = 'strom-reiter-zu'; x.setAttribute('role', 'button'); x.tabIndex = 0; x.textContent = '×';
        x.title = `Close ${stromName(n)}: stops it from the next bar and hides the tab; + STREAM opens it again with its text`;
        const zu = (e) => { e.stopPropagation(); schliesseStrom(n); };
        x.addEventListener('click', zu);
        x.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') zu(e); });
        b.append(x);
      }
    }
    if (b.parentElement !== leiste || b.nextElementSibling !== nach) leiste.insertBefore(b, nach ?? null);   // keeps stream order
    nach = b;
  }
}

function zeigePicker() {
  const w = wurzel();
  let sel = $('select[data-strom-plus]', w);
  const gezeigt = new Set($$('.instanz', w).filter((x) => !ruht(x)).map((x) => Number(x.dataset.strom)));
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
let imAbgleich = false;   // zeigeMarken may call the reconcile, never from inside it
export function zeigeStromZeilen() {
  const w = wurzel();
  if (!w || imAbgleich) return;
  imAbgleich = true;
  try { abgleich(w); } finally { imAbgleich = false; }
  zeigeMarken();
}
function abgleich(w) {
  const soll = stromListe(live.projekt, [...geoeffnet]);
  for (const n of soll) if (!instanzen.has(n) || !$(`.instanz[data-strom="${n}"]`, w)) baueStromZeile(n);
  for (const z of $$('.instanz', w)) {
    const n = Number(z.dataset.strom);
    if (!soll.includes(n)) { z.remove(); instanzen.delete(n); continue; }
    const hinweis = $('.erzeuger-hinweis', z);
    hinweis.hidden = mitErzeuger(n);
    $('[data-strom-geraete]', z).hidden = !kannGeraetFenster(stromSpur(live.projekt, n));   // the device window of the track: no track or a track without a device view (a stream track has geraet null), nothing to open
    zeigeSlotRegler(z, n);
    z.dataset.ruht = zeigtStrom(n) ? '0' : '1';
  }
  zeigeReiter(soll.filter(zeigtStrom));
  zeigePicker();
  zeigeAuswahl();
}

/** The × of a tab above 3: a playing stream is stopped first (the STOP of its row: AUTO off, silence, the text stays in the editor), then it rests. */
export async function schliesseStrom(n) {
  const i = instanzen.get(n);
  if (hatMuster(n) && i) await i.stoppe();
  if (hatMuster(n)) return;   // the stop was refused (the row shows why): the stream still plays, so its tab stays
  geoeffnet.delete(n); gesehen.delete(n);
  zeigeStromZeilen();
}

/** Closes the rows that were opened by hand and have no track. */
export function schliesseGeoeffnete() { geoeffnet.clear(); gesehen.clear(); zeigeStromZeilen(); }

/** Page start: the default rows, then the follow-up of generator hint and sound column (4 times a second, cheap). */
export function bindeStromZeilen() {
  zeigeStromZeilen();
  if (wurzel()) bewacheBreite(wurzel());
  bindeStrudelGross();
  baueSchrittekarte();
  starteGewissen();
  bindeVerhalten();   // the global strip (main switch, coupling, ride) and the first read of GET /verhalten
  bindeSchwarmLeiste();   // the SWARM row with its two knobs
  const auffrischen = () => { auffrischeSound(); auffrischeGrossKlang(); auffrischeGrossHilfe(); auffrischeStreifen(); auffrischeGewissen(); auffrischeSchrittekarte(); zeigeGrossJetzt(); for (const z of $$('.instanz', wurzel())) $('.erzeuger-hinweis', z).hidden = mitErzeuger(Number(z.dataset.strom)); zeigeMarken(); };
  taktSichtbar(auffrischen, 250);   // quiet while the tab is hidden, one refresh when it comes back
}

/** Brings the row of stream n to the front (a pattern was loaded into it from the library): selects its tab. */
export function zeigeStrom(n) { if (wurzel()) waehleTab(n); }
