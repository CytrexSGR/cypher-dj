// Channel export row "→L 1 2 3 4" on the mixer strips A..D and the master: record the strip (or the master after the limiter) into track n of a loop deck.
// The server queues the presses (channel_export.ts); this view only sends a press and shows the list it gets back (GET /loopdeck/mitschnitt, SSE kanal_export).
// A button shows what its press is doing: WAIT n (beats to the start), WAIT (queued), REC n (running), then ✓ or FAILED for 4 s. While another recording
// runs (foreign, or an order of ours) every other button is `belegt`: still clickable, the press joins the queue.
import { CONTAINER } from './kanaele.js';
import { beiExportAenderung, exportZiel, loopdeckAnzahl, wechsleExportDeck } from './loopdeck/view.js';
import { letzterBeat } from './loop_rec_view.js';
import { $, $$, jsonPost, melde } from './page_state.js';
import { loopRecBeats, proTaktJetzt, recLaengeText } from './bar_live.js';

const FERTIG_MS = 4000;
const BUSY_TITEL = 'Recorder busy: this press waits its turn';
const MASTER_TITEL = 'Records the master after the limiter. Loop deck cells that play are in it (resampling).';
const NAMEN = { master: 'the master' };
let stand = { auftraege: [], belegt: false };
let beats = 4;
const rueck = new Map();     // `${quelle}|${spur}` -> { zustand, grund }: the 4 s after an order ended
const gesehen = new Set();   // ids of ended orders that are already on a button
let letzterAbgleich = 0, laengenN = 4;

const quelleVon = (reihe) => {
  if (reihe.dataset.kanalExport === 'master') return 'master';
  const zug = reihe.closest('.zug');
  const c = CONTAINER.find((x) => x.pfad === zug?.dataset.kanalzug);
  return c ? `container/${c.platz}` : null;
};
const reihen = () => $$('[data-kanal-export]').filter((r) => r.dataset.kxQuelle);

// For tests: forget the list, the 4 s messages and the chosen length.
export function zuruecksetzen() { stand = { auftraege: [], belegt: false }; beats = 4; laengenN = 4; letzterAbgleich = 0; rueck.clear(); gesehen.clear(); }

// Mark the rows the page offers and let the clicks and the shared controls work. Strips without a container (Strudel streams) keep a hidden row.
export function baueKanalExport() {
  for (const r of $$('[data-kanal-export]')) {
    const q = quelleVon(r);
    if (!q) continue;
    r.dataset.kxQuelle = q;
    if (q === 'master') r.title = MASTER_TITEL;
    for (const b of $$('[data-kx-spur]', r)) b.addEventListener('click', () => drueck(q, Number(b.dataset.kxSpur)));
  }
  baueLaengen();
  for (const b of $$('[data-kx-deck]')) b.addEventListener('click', wechsleExportDeck);
  beiExportAenderung(zeigeZiel);
  zeigeZiel();
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('djk:ereignis', (e) => beiEreignis(e.detail?.a, e.detail?.f));
  hole();
}

// The chosen length follows the meter like the REC row: kept while offered, else one bar.
export function baueLaengen(n = proTaktJetzt()) {
  laengenN = n;
  const liste = loopRecBeats(n);
  if (!liste.includes(beats)) beats = liste.includes(n) ? n : 4;
  for (const w of $$('[data-kx-laengen]')) {
    w.replaceChildren(...liste.map((b) => {
      const k = document.createElement('button');
      k.className = 'chip chip-klein';
      k.dataset.kxBeats = String(b);
      k.textContent = recLaengeText(b, n);
      k.title = `${b} beat${b > 1 ? 's' : ''}`;
      k.classList.toggle('an', b === beats);
      k.addEventListener('click', () => { beats = b; for (const x of $$('[data-kx-beats]')) x.classList.toggle('an', Number(x.dataset.kxBeats) === b); });
      return k;
    }));
  }
}

function zeigeZiel() {
  const deck = exportZiel().deck, zwei = loopdeckAnzahl() > 1;
  for (const b of $$('[data-kx-deck]')) { b.hidden = !zwei; b.textContent = `LOOP ${deck}`; }
  zeige();
}

async function drueck(quelle, spur) {
  const deck = exportZiel().deck;
  try {
    const r = await jsonPost('/loopdeck/mitschnitt', { deck, spur, quelle, beats });
    const j = await r.json();
    if (r.ok) return;
    const grund = j.fehler ?? j.grund;
    melde(grund === 'deck_voll' ? `Track ${spur} of LOOP ${deck} is full` : `Recording refused: ${j.text ?? grund ?? r.status}`, true);
  } catch (e) { melde(`Page server unreachable: ${e.message}`, true); }
}

async function hole() {
  try {
    const r = await fetch('/loopdeck/mitschnitt');
    if (r.ok) zeigeKanalExport(await r.json());
  } catch { /* the next event brings the list */ }
}

function beiEreignis(a, f) {
  if (a === 'kanal_export') zeigeKanalExport(f);
  else if (a === 'kern') hole();   // the kern (re)connected: the server may have restarted, its list is the truth
  else if (a === '/uhr') { if (proTaktJetzt() !== laengenN) baueLaengen(); zeige(f?.beat); pruefeAlt(f?.beat); }
}

// A running order whose start lies further away than any wait can be, or whose recording is long over, is a leftover of a restarted server: ask again (at most every 2 s).
function pruefeAlt(beat) {
  if (beat == null || !stand.auftraege.some((a) => a.zustand === 'laeuft' && a.ab_beat !== undefined)) return;
  const alt = stand.auftraege.some((a) => a.zustand === 'laeuft' && a.ab_beat !== undefined && (a.ab_beat - beat > 33 || beat > a.ab_beat + a.beats + 8));
  if (alt && Date.now() - letzterAbgleich > 2000) { letzterAbgleich = Date.now(); hole(); }
}

export function zeigeKanalExport(f) {
  stand = { auftraege: f?.auftraege ?? [], belegt: !!f?.belegt };
  for (const a of stand.auftraege) {
    if ((a.zustand !== 'fertig' && a.zustand !== 'gescheitert') || gesehen.has(a.id)) continue;
    gesehen.add(a.id);
    const k = `${a.quelle}|${a.spur}`;
    rueck.set(k, { zustand: a.zustand, grund: a.grund });
    setTimeout(() => { if (rueck.get(k)?.zustand === a.zustand) { rueck.delete(k); zeige(); } }, FERTIG_MS);
  }
  zeige();
}

function zeige(beat = letzterBeat) {
  const offen = stand.auftraege.filter((a) => a.zustand === 'wartet' || a.zustand === 'laeuft');
  const busy = stand.belegt || offen.some((a) => a.zustand === 'laeuft');
  const deck = exportZiel().deck, n = proTaktJetzt();
  for (const r of reihen()) {
    for (const b of $$('[data-kx-spur]', r)) {
      const spur = Number(b.dataset.kxSpur), q = r.dataset.kxQuelle;
      const a = offen.find((x) => x.quelle === q && x.spur === spur && x.zustand === 'laeuft') ?? offen.find((x) => x.quelle === q && x.spur === spur);
      const fertig = rueck.get(`${q}|${spur}`);
      let text = String(spur), titel = `Record ${NAMEN[q] ?? `channel ${q.slice(-1)}`} into track ${spur} of LOOP ${deck}`;
      let wartet = false, an = false, ok = false, fehler = false;
      if (a) {
        titel = `LOOP ${a.deck} track ${a.spur}, ${a.beats} beat${a.beats > 1 ? 's' : ''}`;
        if (a.zustand === 'wartet' || a.ab_beat === undefined || beat == null) { text = 'WAIT'; wartet = true; }
        else if (beat < a.ab_beat) { text = `WAIT ${Math.max(1, Math.ceil(a.ab_beat - beat))}`; wartet = true; }
        else { text = `REC ${Math.max(1, Math.ceil((a.ab_beat + a.beats - beat) / (a.beats < n ? 1 : n)))}`; an = true; }
      } else if (fertig) {
        if (fertig.zustand === 'fertig') { text = '✓'; ok = true; } else { text = 'FAILED'; fehler = true; titel = fertig.grund ?? 'FAILED'; }
      } else if (busy) titel = BUSY_TITEL;
      b.textContent = text; b.title = titel;
      b.classList.toggle('wartet', wartet); b.classList.toggle('an', an); b.classList.toggle('fertig', ok); b.classList.toggle('gescheitert', fehler);
      b.classList.toggle('belegt', !a && !fertig && busy);
    }
  }
}
