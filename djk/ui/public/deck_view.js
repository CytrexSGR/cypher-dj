// Deck sections: building, library load, waveforms, status line, level meters.
import { DECKS } from './curves.js';
import { zaehlText } from './format_text.js';
import { CONTAINER, playerKanal } from './kanaele.js';
import { Laufansicht, Uebersicht, Kopf, SR, leseWelle, ersteVolleEins } from './wave.js';
import { einsHinweis, EINS_HINWEIS_TEXT, KOPIE_TEXT, variText, keylockStand, kisteText } from './messages.js';
import { $, $$, BUCHSTABE, LADE_DECKS, deckAnsicht, klasseLaden, ladeFarbe, ladeWort, melde, zustand } from './page_state.js';
import { bindeDeckBedienung, holeHotcues, holeLoop, holeRaster, holeSlip, loopAktiv } from './deck_griffe.js';
import { showLoopKeys } from './deck_wave_drag.js';
import { filtere, zeigeReiterInfo } from './seitenrahmen.js';
import { zeigePlaetzeSpaeter } from './slots_view.js';
import { zeigeExport } from './live_view.js';
import { proTaktJetzt, zeigeSchlagPunkte } from './bar_live.js';
import { pegelAnteil, setzeBalken } from './bedien/meter.js';
import { bindeAnschluss } from './anschluss/connection_view.js';
import { buildStemRow, setStemHooks, showStemRow } from './deck_stems.js';
import { ANSCHLUSS_DECKS } from './anschluss/connection_model.js';
const STATUS_TEXT = ['LOADED', 'LOADED', 'PLAYING', 'LOOP', 'ROLL', 'FALLBACK'];

// ---------- Aufbau ----------
export function baueDecks() {
  for (const n of DECKS) {
    const d = $(`.deck[data-deck="${n}"]`);
    d.append($('#deck-vorlage').content.cloneNode(true));
    deckAnsicht[n] = { sektion: d, lauf: new Laufansicht($('[data-lauf]', d)), ueber: new Uebersicht($('[data-ueber]', d)), kopf: new Kopf(), id: null, raster: null };
    $('[data-lauf]', d).addEventListener('wheel', (e) => {   // Mausrad zoomt 2 bis 64 Takte (Andreas 2026-09-27)
      e.preventDefault();
      if (deckAnsicht[n].zieh || deckAnsicht[n].welleZug) return;   // Review E9 F10: während des Ziehens nicht zoomen, sonst ändert sich die Sprungweite
      const l = deckAnsicht[n].lauf;
      l.takte = Math.min(64, Math.max(2, e.deltaY > 0 ? l.takte * 2 : l.takte / 2));
      $('[data-lauf]', d).title = `${zaehlText(l.takte, 'bar')} · mouse wheel zooms · Shift+drag: move the beat grid`;
    }, { passive: false });
    bindeDeckBedienung(n, d);   // Plan E9
    buildStemRow(n, d);   // the four stems of the track, or MAKE STEMS
    $('.buchstabe', d).textContent = BUCHSTABE[n];
    $('[data-kanal]', d).dataset.kanal = playerKanal(n);
    bindeAnschlussAmDeck(n, d);
    for (const t of $$('[data-taste]', d)) { t.dataset.pfad = `${playerKanal(n)}/${t.dataset.taste}`; t.disabled = true; }
  }
  for (const c of CONTAINER) baueZug($(`.zug[data-kanalzug="${c.pfad}"]`), c.pfad);   // the four container strips A..D, one per place
  setStemHooks({ load: laden, reload: ladeBestand });
}
// NEXT TRACK key of a deck: only deck 1 and 2 can be ranked (the server knows their loaded track), the other decks drop key and window
function bindeAnschlussAmDeck(n, d) {
  const knopf = $('[data-anschluss]', d), fenster = $('[data-anschluss-fenster]', d);
  if (!knopf || !fenster) return;
  if (!ANSCHLUSS_DECKS.includes(n)) { knopf.remove(); fenster.remove(); return; }
  bindeAnschluss({
    knopf, fenster, deck: n, buchstabe: (x) => BUCHSTABE[x],
    laden: async (ziel, id) => {
      const e = eintragVon(id);
      if (!e) return { ok: false, text: 'That track is not in the working set yet: prepare it in the library first.' };
      return { ok: (await laden(ziel, e)) === true, text: '' };   // laden() reports the load and its refusal itself
    },
  });
}
// A channel strip from the template: the controls address `<kanal>/<teil>`; a strip the page does not carry is skipped
export function baueZug(z, k) {
  if (!z) return;
  z.append($('#zug-vorlage').content.cloneNode(true));
  for (const e of $$('[data-teil]', z)) e.dataset.pfad = `${k}/${e.dataset.teil}`;
  for (const e of $$('[data-wert-teil]', z)) e.dataset.wert = `${k}/${e.dataset.wertTeil}`;
  $('[data-kanal]', z).dataset.kanal = k;
  for (const b of $$('[data-fxzuweisung]', z)) b.dataset.kanal = k;
}

// The crate selection (encoder on the controller) shows in the header of every deck; an empty crate hides the line
export function zeigeKiste(f) {
  for (const z of $$('[data-kiste]')) { z.textContent = f?.n > 0 ? kisteText(f) : ''; z.hidden = !(f?.n > 0); }
}

// ---------- Bestand ----------
export const fmtZeit = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const takteVon = (e) => (e.beats ? Math.floor((e.beats - e.erste_eins_quell_beat) / 4) : null);

export async function ladeBestand() {
  const r = await fetch('/bestand');
  zustand.bestand = await r.json();
  const tb = $('#liste');
  tb.textContent = '';
  for (const e of zustand.bestand) {
    const tr = document.createElement('tr');
    tr.dataset.material = e.material_id;
    const zellen = [
      [e.titel, 'titelzelle'], [e.camelot ?? '–', 'zahl'], [e.quelle_bpm.toFixed(1), 'zahl'],
      [`${e.basis_bpm.toFixed(0)}${e.fassung > 1 ? ` r${e.fassung}` : ''}`, 'zahl'], [fmtZeit(e.dauer_s), 'zahl'],
      [takteVon(e) ?? '–', 'zahl'], [e.lufs.toFixed(1), 'zahl'], [e.tore_ok ? 'OK' : 'open', e.tore_ok ? 'tor-ok' : 'tor-nein'],
    ];
    for (const [t, k] of zellen) { const td = document.createElement('td'); td.textContent = t; td.className = k; tr.append(td); }
    const hinweis = einsHinweis(e);   // Tor eins: unsichere Takt-Eins steht in der Zeile
    if (hinweis) {
      const h = document.createElement('span');
      h.className = 'eins-hinweis'; h.textContent = hinweis; h.title = EINS_HINWEIS_TEXT;
      tr.querySelector('td.titelzelle').append(' ', h);
    }
    const td = document.createElement('td');
    td.className = 'aktion';
    for (const n of LADE_DECKS) {
      const b = document.createElement('button');
      b.className = `laden tb tb-klein tb-bereich ${klasseLaden(n)}`;
      b.textContent = `LOAD ${ladeWort(n)}`; b.style.setProperty('--farbe', ladeFarbe(n));
      b.dataset.deck = n;
      b.addEventListener('click', () => laden(n, e));
      td.append(b);
    }
    tr.append(td);
    tb.append(tr);
  }
  zeigePlaetzeSpaeter();   // the LOAD buttons of the stock list follow the places
  zeigeReiterInfo();
  filtere();
}

export async function laden(deck, e) {
  const r = await fetch('/laden', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ deck, material_id: e.material_id, basis_bpm: e.basis_bpm, fassung: e.fassung }) });
  const j = await r.json();
  window.djkGesendet.push({ laden: deck, material_id: e.material_id, code: r.status, antwort: j });
  if (!r.ok) return melde(`Load rejected: “${e.titel}” ${KOPIE_TEXT[j.fehler] ?? j.fehler}`, true);
  zustand.eigeneLaden.set(j.felder.id, { deck, titel: e.titel });
  melde(`Loading “${e.titel}” to deck ${BUCHSTABE[deck]} …`);
  return true;   // answered 200: the library marks the sample as recently used
}

// KOPIE_TEXT (Antwort des Seiten-Servers, wenn nichts an den Kern ging) steht in messages.js

export const GRUND_TEXT = {
  deck_hoerbar: 'deck is playing with its fader open: stop it or pull the fader down first', material_fehlt: 'track not in the working set',
  pruefung: 'version failed the check', budget_speicher: 'not enough memory',
};

// ---------- Decks ----------
export function eintragVon(id) { return zustand.bestand.find((e) => e.material_id === id); }

// Review F1–F3: Schlüssel ist die GESPIELTE Fassung (material|bpm|fassung aus /zustand/deck), die alte Welle verschwindet
// sofort, nach jedem await wird geprüft, ob noch dieselbe Fassung gemeint ist; Fehler lassen das Deck leer statt alt.
async function ladeDeckWelle(n, f) {
  const a = deckAnsicht[n], schluessel = `${f.material_id}|${f.basis_bpm}|${f.fassung}`;
  // Another version of the same track at the same tempo (the stems swapped in under it): the same sound, so the picture and a set IN stay.
  const sameSound = !!a.raster && String(a.id).startsWith(`${f.material_id}|${f.basis_bpm}|`);
  a.id = schluessel;
  if (!sameSound) {
    a.raster = null; a.flaechen = null; a.loop = null; showLoopKeys(n);   // a remembered IN belongs to the old track
    a.lauf.setzeWelle(null, null); a.ueber.setzeWelle(null);
  }
  try {
    const q = `material=${f.material_id}&bpm=${f.basis_bpm}&fassung=${f.fassung}`;
    const [rw, rf] = await Promise.all([fetch(`/welle?${q}`), fetch(`/fassung?${q}`)]);
    if (!rw.ok || !rf.ok || a.id !== schluessel) return;
    const buf = await rw.arrayBuffer(), fj = await rf.json();
    if (a.id !== schluessel) return;
    a.raster = { basisSchlag: fj.erster_schlag_frame, ersterSchlagFrame: fj.erster_schlag_frame, framesProBeat: SR * 60 / f.basis_bpm, eins: fj.erste_eins_quell_beat };
    const w = leseWelle(buf);
    a.lauf.setzeWelle(w, a.raster); a.ueber.setzeWelle(w);
    holeHotcues(n);   // Plan E9: marks and pads of the loaded version; it also fetches the section bands (holeAbschnitte)
    holeSlip(n);      // the SLIP key follows the version on the deck (the core clears slip on load)
    holeRaster(n);    // Plan Grid
    holeLoop(n);      // a waiting IN survives a reload of the page
  } catch (err) { if (a.id === schluessel) melde(`Waveform deck ${BUCHSTABE[n]}: ${err.message}`, true); }
}

export function zeigeDeck(n) {
  zeigePlaetzeSpaeter();
  const d = $(`.deck[data-deck="${n}"]`);
  const z = zustand.decks[n];
  const id = z?.material_id ?? zustand.geladen[n];
  const e = id ? eintragVon(id) : null;
  const status = z ? z.status : (id ? 1 : 0);
  const st = $('[data-status]', d);
  st.textContent = status === 0 ? 'EMPTY' : STATUS_TEXT[status] ?? String(status);
  st.className = `status ${status >= 2 ? 'laeuft' : status === 1 ? 'geladen' : ''}${status === 4 ? ' roll' : ''}`;
  for (const t of $$('[data-taste]', d)) t.disabled = status === 0;
  for (const t of $$('.bedienreihe button', d)) t.disabled = status === 0;   // Plan E9
  const la = loopAktiv(z);
  zeigeExport(n);
  showStemRow(n);
  $('[data-loopan]', d)?.classList.toggle('an', la);
  if (deckAnsicht[n] && deckAnsicht[n].loopWar !== la) { deckAnsicht[n].loopWar = la; if (la) holeLoop(n); else { deckAnsicht[n].loop = null; showLoopKeys(n); } }
  $('.taste.play', d).classList.toggle('an', status >= 2);
  d.classList.toggle('ohne-track', !id);   // the empty line inside the waveform area shows with this (style.css, compact deck container)
  if (!id) return;
  const g = z ?? zustand.geladenFelder?.[n] ?? e;      // gespielte Fassung vor Bestands-Eintrag (Review F3)
  if (g?.basis_bpm && g?.fassung && deckAnsicht[n].id !== `${id}|${g.basis_bpm}|${g.fassung}`) {
    ladeDeckWelle(n, { material_id: id, basis_bpm: g.basis_bpm, fassung: g.fassung });
  }
  $('[data-titel]', d).textContent = e?.titel ?? id;
  $('[data-meta]', d).textContent = e
    ? `${e.camelot ?? '–'} · orig ${e.quelle_bpm.toFixed(1)} BPM · plays at ${Number(g?.basis_bpm ?? e.basis_bpm).toFixed(0)} · ${fmtZeit(e.dauer_s)}`
    : id;
  // Welle 3 (ADR 028): bei Master ≠ Basis folgt das Deck im Varispeed, die Tonhöhe wandert um 12·log2(Master/Basis) Halbtöne.
  // Keylock 3b: VARI nur, wenn das Deck wirklich im Varispeed klingt (Knopf UND Hörweg aus /zustand/deck, messages.js variText)
  const basis = g?.basis_bpm ?? e?.basis_bpm;
  const vari = variText({ bpm: zustand.bpm, basis, knopf: keylockStand(zustand.regler), hoerweg: z?.hoerweg });
  d.classList.toggle('tempo-fremd', vari !== null);
  if (vari) $('[data-meta]', d).textContent += ` · ${vari}`;
  // Takt und Hinweis gelten für die GESPIELTE Fassung (eine Korrektur legt r2 mit anderer Eins neben r1; eintragVon liefert r1)
  const eg = g?.fassung ? zustand.bestand.find((x) => x.material_id === id && x.basis_bpm === g.basis_bpm && x.fassung === g.fassung) ?? e : e;
  const hinweis = einsHinweis(eg), hEl = $('[data-einshinweis]', d);
  if (hEl) { hEl.hidden = !hinweis; hEl.textContent = hinweis ?? ''; hEl.title = EINS_HINWEIS_TEXT; }
  const r = deckAnsicht[n]?.raster;   // Zählung ab der ersten vollen Eins im Track, nicht erst ab dem analysierten Stück
  const eins = r ? ersteVolleEins(eg?.erste_eins_quell_beat ?? r.eins ?? 0, r.ersterSchlagFrame, r.framesProBeat) : (eg?.erste_eins_quell_beat ?? 0);
  const gesamt = eg?.beats ? Math.ceil((eg.beats - eins) / 4) : null;   // the started last bar counts, as the position does
  if (!z) { $('[data-bar]', d).textContent = '1.1'; $('[data-von]', d).textContent = gesamt ? `/ ${gesamt}` : ''; return; }
  const rel = eg?.beats ? Math.min(z.quell_beat - eins, eg.beats - eins - 1) : z.quell_beat - eins;   // past the end: the last beat
  const bar = Math.floor(rel / 4) + 1;
  const schlag = Math.floor(((rel % 4) + 4) % 4) + 1;
  $('[data-bar]', d).textContent = rel < 0 ? '–' : `${bar}.${schlag}`;
  $('[data-von]', d).textContent = gesamt ? `/ ${gesamt}` : '';
  $('[data-rest]', d).textContent = Number.isFinite(z.beats_bis_ende) ? zaehlText(Math.max(0, Math.floor(z.beats_bis_ende / 4)), 'bar') : 'loop';
  for (const tr of $$('#liste tr')) tr.classList.toggle(`auf-${n}`, tr.dataset.material === id);
}

// Level events are stored (latest value per channel) and applied once per animation frame with ONE search over the document.
const pegelOffen = new Map();
let pegelFrameGeplant = false;
const pegelText = (db) => (db <= -199 ? '−∞' : db.toFixed(1).replace('-', '−'));
/** Test seam: applies the pending levels now (the frame callback does the same). */
export function zeigePegelJetzt() {
  pegelFrameGeplant = false;
  if (!pegelOffen.size) return;
  const offen = new Map(pegelOffen);
  pegelOffen.clear();
  for (const el of $$('.meter[data-kanal] i, [data-fxpegel], [data-pegelzahl]')) {
    const zahl = el.dataset.fxpegel ?? el.dataset.pegelzahl;
    const db = offen.get(zahl ?? el.parentElement?.dataset?.kanal);
    if (db === undefined) continue;
    if (zahl !== undefined) { el.textContent = pegelText(db); continue; }
    setzeBalken(el, pegelAnteil(db));   // master meter (bedien/meter.js): -60..0 dB on the bar of a .meter
  }
}
const pegelHorcher = [];
/** Listeners that get every raw level event (kanal, db), e.g. the channel strip's activity blink. */
export function beiPegel(fn) { pegelHorcher.push(fn); }
export function zeigePegel(kanal, db) {
  for (const f of pegelHorcher) { try { f(kanal, db); } catch (e) { console.error('level listener:', e); } }
  pegelOffen.set(kanal, db);
  if (typeof requestAnimationFrame !== 'function') { zeigePegelJetzt(); return; }
  if (pegelFrameGeplant) return;
  pegelFrameGeplant = true;
  requestAnimationFrame(zeigePegelJetzt);
}

// ---------- Uhr (Kopf) ----------
export function zeigeSchlag(beat) {
  zeigeSchlagPunkte($('#schlaege'), beat, proTaktJetzt());   // one dot per beat of the open project's bar (4 without a project)
}
