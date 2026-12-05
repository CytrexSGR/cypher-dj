// The counter per voice on the stream strips (wave 28 U1). Every stream row of the Strudel module carries a small mark in its head: nothing while the
// counter says `frisch`, the bars of age when `faellig`, stronger when `ruhen`, strongest when `ueberfaellig`, a pause mark when `gelassen` (the rules are
// pure and tested in gewissen_marker.js). A click on the mark opens the menu of the human's words; each entry is a POST /gewissen from the page, which the
// server takes as the human's hand (no agent header, so neither the agent's key level nor the stop of the agent applies to it).
// The server pushes no picture of the counter, so the page asks GET /gewissen every 2 bars of the running clock, from the 250 ms follow-up of the rows.
import { $, $$, jsonPost, melde } from './page_state.js';
import { uhrKopf } from './loop_rec_view.js';
import { proTaktJetzt } from './bar_live.js';
import { oeffneMenue } from './production/context_menu.js';
import { abfrageMs, markeVon, menuePunkte, fehlerSatz } from './gewissen_marker.js';

let stand = new Map();   // stream -> its row of the last answer
let letzte = -Infinity;  // ms of the last request
let unterwegs = false;

/** The markup of the mark of stream n (hidden until the counter has something to say): it sits after the name in `.instanzkopf`. */
export const gewissenMarkeHtml = (n) => `<button type="button" class="sg-gewissen" data-gewissen="${n}" hidden></button>`;

/** Binds the click of the mark in the row z of stream n (built from gewissenMarkeHtml). */
export function bindeGewissenMarke(z, n) { $('.sg-gewissen', z).addEventListener('click', (e) => oeffneGewissenMenue(n, e)); }

async function sende(body) {
  let r, j = null;
  try { r = await jsonPost('/gewissen', body); j = await r.json(); } catch { return { ok: false, text: 'page server unreachable, nothing sent' }; }
  return r.ok ? { ok: true, j } : { ok: false, text: fehlerSatz(j, r.status) };
}

function oeffneGewissenMenue(n, e) {
  const punkte = menuePunkte(n, stand.get(n));
  const r = e?.currentTarget?.getBoundingClientRect?.();
  oeffneMenue(punkte.map((p) => ({
    text: `${p.aktiv ? '✓ ' : ''}${p.text}`, titel: p.titel,
    aktion: async () => {
      const a = await sende(p.body);
      if (!a.ok) return melde(`Counter: ${a.text}`, true);
      melde(`Counter: ${p.text.toLowerCase()}`);
      hole();   // the mark follows at once, not at the next ask
    },
  })), Math.round(e?.clientX || r?.left || 0), Math.round(e?.clientY || r?.bottom || 0));   // a key press has no pointer position: the menu opens under the mark
}

function zeige() {
  for (const z of $$('#strudel-zeilen .instanz')) {
    const n = Number(z.dataset.strom);
    const b = $('.sg-gewissen', z);
    if (!b) continue;
    const m = markeVon(stand.get(n));
    if (!m) { if (!b.hidden) b.hidden = true; b.dataset.urteil = ''; continue; }
    if (b.textContent !== m.text) b.textContent = m.text;
    if (b.title !== m.titel) b.title = m.titel;
    b.dataset.urteil = m.urteil; b.dataset.stufe = String(m.stufe);
    b.hidden = false;
  }
}

async function hole(jetzt = Date.now()) {
  if (unterwegs) return;
  unterwegs = true; letzte = jetzt;
  try {
    const r = await fetch('/gewissen');
    if (r.ok) { const j = await r.json(); stand = new Map((Array.isArray(j?.stand) ? j.stand : []).map((x) => [x.strom, x])); }
  } catch { /* the marks keep what they show until the next ask */ }
  unterwegs = false;
  zeige();
}

/** The 250 ms follow-up: asks when 2 bars have passed since the last ask; the marks are drawn from the last answer. */
export function auffrischeGewissen(jetzt = Date.now()) {
  if (!unterwegs && jetzt - letzte >= abfrageMs(proTaktJetzt(), uhrKopf.rate)) hole(jetzt);
  else zeige();
}

/** Page start: ask at once. */
export function starteGewissen() { hole(); }
