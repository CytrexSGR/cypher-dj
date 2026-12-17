// The step map panel of the large Strudel view (wave 28 U2): GET /schritte drawn as a grid under the columns, one row per voice (stream colour, name, lowest
// note), sixteen cells per bar with a line at every beat, low voices marked, the cells of a low clash and the voice without a hole highlighted, the onsets
// per bar at the edge. The rules are pure (schritte_map_logic.js). The panel asks when the text of a pattern changed, and at most once per bar: the map is
// an evaluation in a child process of the server. It exists in the large view only; a button in the top bar shows and hides it (remembered per browser).
import { $, melde } from './page_state.js';
import { instanzen } from './instanzen.js';
import { uhrKopf } from './loop_rec_view.js';
import { proTaktJetzt } from './bar_live.js';
import { stromName } from './kanaele.js';
import { strudelGrossOffen } from './strudel_gross.js';
import { karteFrageJetzt, takteMsVon, musterZeichen, karteModell } from './schritte_map_logic.js';

const SCHLUESSEL = 'djk.schrittekarte';
const farbe = (n) => { const k = (n - 1) % 3; return `var(--c${k ? k + 1 : ''})`; };   // the colour of a stream, as the columns have it
let an = true;           // the stored choice: shown in the large view
let gelesen = false;
let gefragt = null;      // the key of the patterns the picture on screen answers
let letzteMs = -Infinity;
let unterwegs = false;
let stumm = false;       // the outage was said: quiet until an answer came back
let bild = '';           // the markup of the last answer (the DOM is only touched when it changed)

const speicher = () => { try { return localStorage; } catch { return null; } };
function lies() { if (gelesen) return; gelesen = true; try { an = speicher()?.getItem(SCHLUESSEL) !== '0'; } catch { an = true; } }
function schreibe() { try { speicher()?.setItem(SCHLUESSEL, an ? '1' : '0'); } catch { /* the choice just does not survive a reload */ } }
const knoten = () => $('#deck-c');
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** The markup of one row of the picture. */
function reiheHtml(r) {
  const zellen = r.zellen.map((z, i) => `<i class="sk-zelle${i % 4 === 0 ? ' sk-beat' : ''}"${z.an ? ' data-an' : ''}${z.klash ? ' data-klash' : ''}${z.dicht ? ' data-dicht' : ''}></i>`).join('');
  const marken = (r.tief ? '<b class="sk-tief" title="A low voice: it takes part in the low-end check">LOW</b>' : '')
    + (r.loch ? '<b class="sk-loch" title="No hole: this voice strikes every step of the bar">NO HOLE</b>' : '');
  return `<div class="sk-reihe" data-strom="${r.strom}"${r.tief ? ' data-tief' : ''}${r.loch ? ' data-loch' : ''} style="--farbe:${farbe(r.strom)}">`
    + `<span class="sk-name" title="${esc(`${stromName(r.strom)}: ${r.name}${r.ton ? `, lowest note ${r.ton}` : ''}`)}"><i class="sk-punkt"></i>`
    + `<span class="sk-strom">${esc(stromName(r.strom))}</span> ${esc(r.name)}${r.ton ? ` <small>${esc(r.ton)}</small>` : ''}${marken}</span>`
    + `<span class="sk-zellen">${zellen}</span><span class="sk-zahl" title="Hits per bar">${r.einsaetze}</span></div>`;
}

/** The markup of an answer (null: no picture yet). */
export function karteHtml(antwort) {
  const m = karteModell(antwort);
  if (m.reihen.length === 0) return '<div class="sk-leer">No stream plays: nothing to draw.</div>';
  const gesamt = `<div class="sk-reihe sk-summe"><span class="sk-name">all together</span><span class="sk-zellen">${Array.from({ length: m.raster }, (_, i) => `<i class="sk-zelle sk-zahlzelle${i % 4 === 0 ? ' sk-beat' : ''}">${m.gesamt[i] ? m.gesamt[i] : ''}</i>`).join('')}</span><span class="sk-zahl">${m.einsaetze}</span></div>`;
  return m.reihen.map(reiheHtml).join('') + gesamt;
}

/** The head line of an answer: the bar and the findings. */
export function karteKopfText(antwort) {
  const m = karteModell(antwort);
  return { takt: m.takt === null ? '' : `as of bar ${m.takt}`, befund: m.befund.join(' · ') };
}

/** Page start: the panel and the button in the top bar (once). */
export function baueSchrittekarte() {
  const k = knoten();
  if (!k || $('#sg-karte', k)) return;
  lies();
  const p = document.createElement('section');
  p.setAttribute('id', 'sg-karte'); p.className = 'sg-karte'; p.setAttribute('aria-label', 'Step map'); p.hidden = true;
  p.innerHTML = '<div class="sk-kopf"><span class="sk-titel">STEP MAP</span><span class="sk-takt"></span><span class="sk-befund" role="status"></span></div><div class="sk-reihen"></div>';
  k.appendChild(p);
  const kopf = $('.deckkopf', k), b = document.createElement('button');
  b.type = 'button'; b.className = 'chip chip-schalter sg-karte-knopf'; b.setAttribute('data-sg-karte', ''); b.setAttribute('aria-label', 'Step map'); b.textContent = '▦'; b.hidden = true;
  b.title = 'Step map: show or hide the hits of every voice on the sixteen steps of the bar';
  b.addEventListener('click', () => { an = !an; schreibe(); auffrischeSchrittekarte(); });
  kopf?.insertBefore(b, $('[data-strudel-gross]', kopf) ?? null);
}

async function hole(zeichen, jetzt) {
  // the limit of 8 s: a server that never answers does not hold the panel (the next bar asks again)
  unterwegs = true; letzteMs = jetzt;
  let j = null;
  try { const r = await fetch('/schritte', { signal: AbortSignal.timeout(8000) }); if (r.ok) j = await r.json(); } catch { /* the picture stays; the next bar asks again */ }
  unterwegs = false;
  if (j === null) {   // said once per outage: the next bar asks again, and the next failure speaks only after an answer came in between
    if (!stumm) { stumm = true; melde('Step map: no answer from the page server', true); }
    return;
  }
  stumm = false;
  gefragt = zeichen;
  const p = $('#sg-karte');
  if (!p) return;
  const h = karteHtml(j), t = karteKopfText(j);
  if (h !== bild) { bild = h; $('.sk-reihen', p).innerHTML = h; }
  const tx = $('.sk-takt', p), bf = $('.sk-befund', p);
  if (tx.textContent !== t.takt) tx.textContent = t.takt;
  if (bf.textContent !== t.befund) bf.textContent = t.befund;
  bf.dataset.befund = t.befund === '' ? '' : '1';
}

/** The 250 ms follow-up: shows or hides the panel and asks when a pattern changed (at most once per bar). */
export function auffrischeSchrittekarte(jetzt = Date.now()) {
  const k = knoten(), p = $('#sg-karte', k), b = $('[data-sg-karte]', k);
  if (!p || !b) return;
  lies();
  const gross = strudelGrossOffen();
  b.hidden = !gross; b.setAttribute('aria-pressed', String(gross && an)); b.classList.toggle('an', gross && an);
  p.hidden = !(gross && an);
  if (p.hidden) return;
  const proTakt = proTaktJetzt();
  const zeichen = musterZeichen([...instanzen].map(([n, i]) => [n, i.server?.text]), proTakt);
  if (karteFrageJetzt({ zeichen, gefragt, letzteMs, jetzt, takteMs: takteMsVon(proTakt, uhrKopf.rate), unterwegs })) hole(zeichen, jetzt);
}
