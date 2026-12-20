// The Strudel field of STUDIO, PRODUCTION and TRACKER: a STRUDEL key in the bar of the view that folds a field out under it. The field holds the same pattern
// editor as the Strudel place of the DJ view (instanzen.js: musterEditorHtml and neueInstanz), so PLAY, the text of a refusal, STOP, AUTO, REVERT and SAVE
// behave exactly as there. The target is a stream (DRUMS, BASS, MELODY and every stream track of the strudel group of the live project); POST /strudel is
// the one way to it. Folded by default; open or folded and the chosen stream are remembered per viewer (every storage access may throw).
import { $, $$ } from './page_state.js';
import { stromName, stromListe } from './kanaele.js';
import { neueInstanz, musterEditorHtml } from './instanzen.js';
import { stromFarbe } from './strudel_module.js';
import { live } from './live_view.js';
import { taktSichtbar } from './sichtbar_bar.js';

const ZIEL_SCHLUESSEL = 'djk-strom-feld-ziel';
const lies = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const merke = (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* the choice lives until reload */ } };

/** Binds the STRUDEL key and the folded field into `leiste` (the bar of the view `ansicht`: werkbank, produktion or tracker). Returns the field, or null without a bar. */
export function bindeStromFeld(leiste, ansicht) {
  if (!leiste) return null;
  const schluessel = `djk-strom-feld-${ansicht}`;
  const taste = document.createElement('button');
  taste.type = 'button'; taste.className = 'strom-feld-taste tb'; taste.dataset.stromFeldTaste = '1';
  taste.title = 'Fold the Strudel field in or out: the pattern of a stream, as in the DJ view';
  const feld = document.createElement('div');
  feld.className = 'strom-feld'; feld.dataset.stromFeld = '1'; feld.hidden = true; feld.setAttribute('aria-label', 'Strudel');
  const kopf = document.createElement('div');
  kopf.className = 'strom-feld-kopf';
  const titel = document.createElement('span');
  titel.className = 'strom-feld-titel'; titel.textContent = 'STRUDEL';
  const hinweis = document.createElement('span');
  hinweis.className = 'strom-feld-hinweis'; hinweis.textContent = 'plays into the live stream, not into a clip';
  const wahl = document.createElement('label');
  wahl.className = 'strom-feld-wahl'; wahl.append('STREAM ');
  const ziel = document.createElement('select');
  ziel.className = 'strom-feld-ziel'; ziel.setAttribute('aria-label', 'Strudel stream');
  wahl.append(ziel);
  kopf.append(titel, wahl, hinweis);
  const zeilen = document.createElement('div');
  zeilen.className = 'strom-feld-zeilen';
  feld.append(kopf, zeilen);
  leiste.append(taste, feld);
  // typing a pattern must not trigger the keys of the view (arrangement, grid, undo): the field keeps its keys to itself
  // Escape lets go of the text box, as on the DJ view (the page handler is not reached from here)
  feld.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') e.target?.blur?.(); });

  const instanzen = new Map();   // stream -> instance of neueInstanz (its own, the DJ view keeps its rows)
  let wunsch = Number(lies(ZIEL_SCHLUESSEL)) || 1;   // the remembered stream; kept while the project is not loaded yet and only the streams 1 to 3 are offered
  let gewaehlt = wunsch;
  const offen = () => !feld.hidden;
  const zeigeAuswahl = () => { for (const z of $$('.instanz', zeilen)) z.hidden = Number(z.dataset.strom) !== gewaehlt; };
  function baueZeile(n) {
    const z = document.createElement('div');
    z.className = 'instanz strom-feld-zeile'; z.dataset.strom = String(n); z.setAttribute('style', `--farbe:${stromFarbe(n)}`);
    z.innerHTML = `<div class="instanz-editor">${musterEditorHtml(n)}</div>`;
    const nach = $$('.instanz', zeilen).find((x) => Number(x.dataset.strom) > n);
    if (nach) zeilen.insertBefore(z, nach); else zeilen.append(z);
    const i = neueInstanz(z);
    instanzen.set(n, i);
    i.hole();
  }
  /** The streams of the live project (1, 2, 3 and every stream track of the strudel group) as targets; rows are built when the field is open. */
  function gleiche() {
    const soll = stromListe(live.projekt, []);
    gewaehlt = soll.includes(wunsch) ? wunsch : soll[0];
    const alt = $$('option', ziel).map((o) => o.value).join(',');
    if (alt !== soll.join(',')) ziel.innerHTML = soll.map((n) => `<option value="${n}">${stromName(n)}</option>`).join('');
    ziel.value = String(gewaehlt);
    for (const n of soll) if (!instanzen.has(n)) baueZeile(n);
    for (const z of $$('.instanz', zeilen)) { const n = Number(z.dataset.strom); if (!soll.includes(n)) { z.remove(); instanzen.delete(n); } }
    zeigeAuswahl();
  }
  const setze = (an) => {
    feld.hidden = !an;
    taste.classList.toggle('an', an); taste.setAttribute('aria-pressed', String(an)); taste.setAttribute('aria-expanded', String(an));
    taste.textContent = an ? 'STRUDEL ▴' : 'STRUDEL ▾';
    if (an) gleiche();
  };
  taste.addEventListener('click', () => { setze(!offen()); merke(schluessel, offen() ? '1' : '0'); });
  ziel.addEventListener('change', () => {
    const n = Number(ziel.value);
    if (!instanzen.has(n)) return;
    gewaehlt = wunsch = n; merke(ZIEL_SCHLUESSEL, n); zeigeAuswahl();
    instanzen.get(n).hole();
  });
  // the field follows the server and the project once a second while it is open and its view is shown (like the rows of the DJ view)
  taktSichtbar(() => {
    if (!offen() || !document.body.classList.contains(ansicht)) return;
    gleiche();
    instanzen.get(gewaehlt)?.hole();
  }, 1000);
  setze(lies(schluessel) === '1');
  return feld;
}

/** The three views, from app.js after they are bound: the bar of each, found by its marker. */
export function bindeStromFelder(wurzel = document) {
  bindeStromFeld($('#werkbank [data-w="kopf"]', wurzel), 'werkbank');
  bindeStromFeld($('#produktion .p-transport', wurzel), 'produktion');
  bindeStromFeld($('#tracker [data-t="kopf"]', wurzel), 'tracker');
}
