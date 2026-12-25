// The REC button and the loop list of the LOOPS tab.
import { Kopf } from './wave.js';
// the LOOPS tab loads into a loop deck cell
import { sorgeFuerStand } from './loopdeck/view.js';
import { baueZielKnoepfe, zeichneZielKnoepfe } from './loopdeck/target_knoepfe.js';
import { quelleZiehbar } from './loopdeck/drag.js';
import { $, $$, melde, zustand } from './page_state.js';
import { filtere, zeigeReiterInfo } from './seitenrahmen.js';
import { datumText } from './format_text.js';
import { loopRecBeats, proTaktJetzt, recLaengeText } from './bar_live.js';
export let recBeats = 4, recLaeuft = false, recAktiv = '';   // MVP 2 Scheibe 2: REC-Knopf im Kopf von C; recAktiv = Name des eigenen REC

// The stored source names of the loop library (`quelle`) are contract values; the page shows words.
export const QUELLE_TEXT = Object.freeze({ mitschnitt: 'recording', erzeugt: 'generated', oneshot: 'one-shot', loop: 'loop', impuls: 'impulse', stimme: 'voice' });
export function quelleText(q) {
  if (q === undefined || q === null || q === '') return '–';
  return QUELLE_TEXT[q] ?? q;
}

// ---------- Strom vom Seiten-Server (Kern) ----------
export const uhrKopf = new Kopf();                               // Master-Beat, hochgerechnet (Spec E4)

// MVP 2 Scheibe 2 (§4.9 /k/loop/rec): REC-Knopf mit Längenwahl 1/2/4/8 im Kopf von C. Name c-<hhmmss>-<n>t.
// MVP 2 Scheibe 3 (E3): Längen in Beats; Anzeige in Takten (¼ ½ 1 2 4 8)
export const taktText = (beats, n = 4) => (n === 4 ? (beats === 1 ? '¼ bar' : beats === 2 ? '½ bar' : `${beats / 4} bar${beats > 4 ? 's' : ''}`)
  : beats < n ? `${beats} beat${beats > 1 ? 's' : ''}` : `${beats / n} bar${beats > n ? 's' : ''}`);

function recName(beats) {
  const d = new Date();
  const z = (x) => String(x).padStart(2, '0');
  return `c-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}-${beats}b`;
}

// Anzeige wie im Kern: Einsatz auf dem nächsten Vielfachen von 4·N Beats (Schätzung aus der Uhr beim Klick).
export let letzterBeat = null, recPlan = null, recFertigZeit = 0;
export function zeigeRec(beat) {
  const k = $('#rec-knopf');
  if (!recLaeuft || !recPlan || beat == null) return;
  const warten = beat < recPlan.start;
  k.classList.toggle('wartet', warten); k.classList.toggle('wartend', warten);
  k.classList.toggle('an', !warten);
  const lang = recPlan.ende - recPlan.start, n = proTaktJetzt();  // unter einem Takt zählt REC Beats herunter, sonst Takte
  k.textContent = warten ? `WAIT ${Math.ceil(recPlan.start - beat)}`
    : `REC ${Math.max(1, Math.ceil((recPlan.ende - beat) / (lang < n ? 1 : n)))}`;
}

export function recEnde(ok) {
  recLaeuft = false; recPlan = null;
  const k = $('#rec-knopf');
  k.classList.remove('an', 'wartet', 'wartend');
  clearTimeout(recFertigZeit);
  if (ok === true || ok === false) {  // Scheibe 3 (E4): auch das Scheitern steht am Knopf (Tempo, Überlappung)
    k.classList.add(ok ? 'fertig' : 'gescheitert'); k.classList.toggle('an', ok === true); k.textContent = ok ? 'SAVED' : 'FAILED';
    recFertigZeit = setTimeout(() => { k.classList.remove('fertig', 'gescheitert', 'an'); k.textContent = 'REC'; }, 4000);
  } else k.textContent = 'REC';
}

// The length chips follow the meter (time signature phase 2): 4/4 keeps the six of the markup, any other n offers one beat and 1, 2, 4, 8 bars up to 32 beats.
// The chosen length stays when it is still offered, else one bar is chosen.
export function baueRecLaengen(n = proTaktJetzt()) {
  const reihe = $('.reclaenge');
  if (!reihe) return;
  const liste = loopRecBeats(n);
  if (!liste.includes(recBeats)) recBeats = liste.includes(n) ? n : 4;
  const knoepfe = liste.map((b) => {
    const k = document.createElement('button');
    k.className = 'chip chip-klein';   // master chip (bedien/chip.css): one of the lengths is active
    k.dataset.recbeats = String(b);
    k.textContent = recLaengeText(b, n);
    k.classList.toggle('an', b === recBeats);
    k.addEventListener('click', () => { recBeats = b; for (const x of $$('[data-recbeats]', reihe)) x.classList.toggle('an', x === k); });
    return k;
  });
  reihe.replaceChildren(...knoepfe);
}

export function baueRec() {
  baueRecLaengen(proTaktJetzt());
  $('#rec-knopf').addEventListener('click', starteRec);
  sorgeFuerStand();
}

// what the core's refusal of a recording means (quittung.grund); a code without a text is shown as it is
const REC_GRUND = { ausserhalb_bereich: 'the tempo is changing, wait for the ramp to finish', ueberlappung: 'all recording slots are busy',
  zu_lang: 'the take would be longer than 60 s at this tempo', ki_gestoppt: 'Stop Cypher is set' };

async function starteRec() {
  if (recLaeuft) return;
  recLaeuft = true;
  clearTimeout(recFertigZeit);
  $('#rec-knopf').classList.remove('fertig', 'an');
  const beats = recBeats;
  if (letzterBeat != null) {
    const raster = beats, start = Math.ceil(letzterBeat / raster) * raster;
    recPlan = { start, ende: start + raster };
    zeigeRec(letzterBeat);
  } else $('#rec-knopf').classList.add('wartet', 'wartend');
  const name = recName(beats);
  recAktiv = name;
  const koerper = { aktion: 'rec', beats, name };
  try {
    const r = await fetch('/loop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(koerper) });
    const j = await r.json();
    window.djkGesendet.push({ loop: koerper, code: r.status, antwort: j });
    if (!r.ok) { melde(`Recording refused: ${j.fehler}`, true); recEnde(false); }
    else if (j.quittung?.status === 6) { melde(`Recording refused: ${REC_GRUND[j.quittung.grund] ?? j.quittung.grund}`, true); recEnde(false); }
  } catch (e) { melde(`Page server unreachable: ${e.message}`, true); recEnde(false); }
}


// MVP 2 Scheibe 3 (E2): → STRUDEL macht den Loop zum Klang im Zusatz-Kit. Die Antwort steht AM Knopf (Hörtest
// e17c208: Meldungen fern vom Griff werden übersehen): s("rec0") zum Abtippen, oder der Grund der Ablehnung.
function strudelKnopf(name) {
  const b = document.createElement('button');
  b.className = 'zustrudel';
  b.textContent = '→ STRUDEL';
  b.title = 'Make this loop a Strudel sound (no restart)';
  b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      const r = await fetch('/loop', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ aktion: 'kit', name }) });
      const j = await r.json();
      window.djkGesendet.push({ loop: { aktion: 'kit', name }, code: r.status, antwort: j });
      if (r.ok) { b.textContent = `s("${j.klang}")`; b.classList.add('fertig'); b.title = `Strudel sound ${j.klang}, ready from the next bar`; }
      else { b.textContent = 'FAILED'; b.classList.add('fehler'); b.title = j.text ?? j.fehler; b.disabled = false; }
    } catch (e) { b.textContent = 'FAILED'; b.classList.add('fehler'); b.title = e.message; b.disabled = false; }
  });
  return b;
}

// The row selection of the LOOPS list: a click, or the arrow keys; Enter on the selected row = LOAD (the library's own keys are in seitenrahmen.js).
function waehleZeile(tr) {
  for (const x of $$('#loopliste tr.gewaehlt')) x.classList.remove('gewaehlt');
  tr?.classList.add('gewaehlt');
  tr?.scrollIntoView?.({ block: 'nearest' });
}
// Returns true when the key was used. `zeilen` are the visible rows of the list.
export function loopListeTaste(e) {
  const reiter = document.querySelector('[data-tabelle="loops"]');
  if (!reiter || reiter.hidden || e.ctrlKey || e.metaKey || e.altKey) return false;
  const zeilen = $$('#loopliste tr').filter((r) => !r.hidden);
  const i = zeilen.findIndex((r) => r.classList.contains('gewaehlt'));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!zeilen.length) return false;
    waehleZeile(zeilen[Math.max(0, Math.min(zeilen.length - 1, i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)))]);
    return true;
  }
  if (e.key === 'Enter' && i >= 0 && !e.target?.closest?.('button')) { zeilen[i].querySelector('button.in-box')?.click(); return true; }
  return false;
}
export async function ladeLoops() {
  zustand.loopliste = await (await fetch('/loops')).json();
  const tb = $('#loopliste');
  tb.textContent = '';
  for (const l of zustand.loopliste) {
    const tr = document.createElement('tr');
    if (l.ladbar === false) { tr.classList.add('defekt'); tr.title = `Cannot be loaded: ${l.grund}`; }
    else quelleZiehbar(tr, { loop: l.name });   // drop on a loop deck cell loads it there (the source form of the loop library)
    for (const [t, k] of [[l.titel ?? l.name, 'titelzelle'],[taktText(l.beats), 'zahl'], [quelleText(l.quelle), ''], [datumText(l.erstellt), 'zahl']]) {
      const td = document.createElement('td'); td.textContent = t; td.className = k; tr.append(td);
    }
    if (l.ladbar === false) {   // Name durchgestrichen, der Grund lesbar daneben
      const z = tr.cells[0]; z.textContent = '';
      const n = document.createElement('span'); n.className = 'name'; n.textContent = l.titel ?? l.name;
      const g = document.createElement('span'); g.className = 'grund'; g.textContent = l.grund;
      z.append(n, g);
    } else if (l.still) {   // loads, but the file is digital silence: say it before it lands in a cell
      tr.classList.add('still'); tr.title = 'Silent: this loop holds no sound';
      const g = document.createElement('span'); g.className = 'grund'; g.textContent = 'silent';
      tr.cells[0].append(' ', g);
    }
    const td = document.createElement('td');
    td.className = 'aktion';
    // the same one LOAD button as in LIBRARY > BROWSE (loopdeck/target_knoepfe.js); the target line above the list names the cell it hits
    const laden = baueZielKnoepfe({ inhalt: () => ({ loop: l.name }),
      status: () => (l.ladbar === false ? { ok: false, titel: `Cannot be loaded: ${l.grund}` } : { ok: true, titel: '' }) });
    td.append(laden);
    td.append(strudelKnopf(l.name));
    tr.append(td);
    tr.addEventListener('click', () => waehleZeile(tr));
    tr.addEventListener('dblclick', (e) => { if (!e.target?.closest?.('button')) laden.laden(); });   // a double click on the row = LOAD
    tb.append(tr);
  }
  zeichneZielKnoepfe();
  zeigeReiterInfo();
  filtere();                                                // Review F5: Suche gilt auch nach Neuaufbau
}
// Setters: an importing module cannot assign to an imported binding, so the writes from other modules go through these.
export function setzeLetzterBeat(b) { letzterBeat = b; }
