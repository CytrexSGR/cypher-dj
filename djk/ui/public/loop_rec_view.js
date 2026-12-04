// The REC button and the loop list of the LOOPS tab.
import { LOOPDECKS } from './curves.js';
import { Kopf } from './wave.js';
// the LOOPS tab loads into a loop deck cell; the Strudel row shares the export target of the track decks
import { beiExportAenderung, exportZiel, ladeInDeck, ladeLoopInSpur, loopdeckAnzahl, sorgeFuerStand, wechsleExportDeck } from './loopdeck/view.js';
import { quelleZiehbar } from './loopdeck/drag.js';
import { $, $$, melde, zustand } from './page_state.js';
import { filtere, zeigeReiterInfo } from './seitenrahmen.js';
import { datumText } from './format_text.js';
import { loopRecBeats, proTaktJetzt, recLaengeText } from './bar_live.js';
export let recBeats = 4, recLaeuft = false, recAktiv = '', recZiel = null;   // recZiel: { deck, spur } of a Strudel sum recording that goes into a loop deck  // MVP 2 Scheibe 2: REC-Knopf im Kopf von C; recAktiv = Name des eigenen REC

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
  k.classList.toggle('wartet', warten);
  k.classList.toggle('an', !warten);
  const lang = recPlan.ende - recPlan.start, n = proTaktJetzt();  // unter einem Takt zählt REC Beats herunter, sonst Takte
  k.textContent = warten ? `WAIT ${Math.ceil(recPlan.start - beat)}`
    : `REC ${Math.max(1, Math.ceil((recPlan.ende - beat) / (lang < n ? 1 : n)))}`;
}

export function recEnde(ok) {
  recLaeuft = false; recPlan = null;
  const ziel = recZiel, name = recAktiv; recZiel = null;
  if (ziel && ok === true) ladeLoopInSpur(ziel.deck, ziel.spur, name);   // the file is written before /e/mitschnitt: load the finished loop
  const k = $('#rec-knopf');
  k.classList.remove('an', 'wartet');
  clearTimeout(recFertigZeit);
  if (ok === true || ok === false) {  // Scheibe 3 (E4): auch das Scheitern steht am Knopf (Tempo, Überlappung)
    k.classList.add(ok ? 'fertig' : 'gescheitert'); k.textContent = ok ? 'SAVED' : 'FAILED';
    recFertigZeit = setTimeout(() => { k.classList.remove('fertig', 'gescheitert'); k.textContent = 'REC'; }, 4000);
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
    k.dataset.recbeats = String(b);
    k.textContent = recLaengeText(b, n);
    k.classList.toggle('an', b === recBeats);
    k.addEventListener('click', () => { recBeats = b; for (const x of $$('[data-recbeats]', reihe)) x.classList.toggle('an', x === k); });
    return k;
  });
  reihe.replaceChildren(...knoepfe);
}

export function baueRec() {
  const kopf = $('#deck-c');
  baueRecLaengen(proTaktJetzt());
  $('#rec-knopf').addEventListener('click', () => starteRec(false, null));
  // → L1 1..4 / L2 1..4: record the Strudel sum (erz/1+2+3, before trim) for the length chosen above, then load it into track n of that loop deck
  for (const b of $$('[data-recziel]', kopf)) b.addEventListener('click', () => {
    const [deck, spur] = b.dataset.recziel.split(':').map(Number);   // the deck part was rewritten from the export target
    starteRec(true, { deck, spur });
  });
  for (const b of $$('[data-nachdeck]', kopf)) b.addEventListener('click', wechsleExportDeck);
  const zeigeZiel = () => {   // the deck part of each button follows the shared export target; the toggle shows with two loop decks
    const deck = exportZiel().deck, zwei = loopdeckAnzahl() > 1;
    for (const b of $$('[data-nachdeck]', kopf)) { b.hidden = !zwei; b.textContent = `LOOP ${deck}`; b.dataset.nachdeck = String(deck); }
    for (const b of $$('[data-recziel]', kopf)) b.dataset.recziel = `${deck}:${b.dataset.recziel.split(':')[1]}`;
  };
  beiExportAenderung(zeigeZiel);
  zeigeZiel();
  sorgeFuerStand();
}

// Whole bars for the loop deck route: the chosen length rounded up to a multiple of the bar (n beats), at least one bar.
export const ganzeTakte = (beats, n) => Math.max(1, Math.ceil(beats / n)) * n;

async function starteRec(summe, ziel) {
  if (recLaeuft) return;
  recLaeuft = true;
  clearTimeout(recFertigZeit);
  $('#rec-knopf').classList.remove('fertig');
  const beats = summe ? ganzeTakte(recBeats, proTaktJetzt()) : recBeats;   // plain REC keeps the chosen length
  if (letzterBeat != null) {
    const raster = beats, start = Math.ceil(letzterBeat / raster) * raster;
    recPlan = { start, ende: start + raster };
    zeigeRec(letzterBeat);
  } else $('#rec-knopf').classList.add('wartet');
  const name = recName(beats);
  recAktiv = name; recZiel = ziel;
  const koerper = summe ? { aktion: 'rec', beats, name, summe: 1 } : { aktion: 'rec', beats, name };
  try {
    const r = await fetch('/loop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(koerper) });
    const j = await r.json();
    window.djkGesendet.push({ loop: koerper, code: r.status, antwort: j });
    if (!r.ok) { melde(`Recording refused: ${j.fehler}`, true); recEnde(false); }
    else if (j.quittung?.status === 6) { melde(`Recording refused: ${j.quittung.grund === 'ausserhalb_bereich' ? 'the tempo is changing, wait for the ramp to finish' : (LOOP_GRUND[j.quittung.grund] ?? j.quittung.grund)}`, true); recEnde(false); }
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

export async function ladeLoops() {
  zustand.loopliste = await (await fetch('/loops')).json();
  const tb = $('#loopliste');
  tb.textContent = '';
  for (const l of zustand.loopliste) {
    const tr = document.createElement('tr');
    if (l.ladbar === false) { tr.classList.add('defekt'); tr.title = `Cannot be loaded: ${l.grund}`; }
    else quelleZiehbar(tr, { loop: l.name });   // drop on a loop deck cell loads it there (the source form of the loop library)
    for (const [t, k] of [[l.name, 'titelzelle'], [taktText(l.beats), 'zahl'], [quelleText(l.quelle), ''], [datumText(l.erstellt), 'zahl']]) {
      const td = document.createElement('td'); td.textContent = t; td.className = k; tr.append(td);
    }
    if (l.ladbar === false) {   // Name durchgestrichen, der Grund lesbar daneben
      const z = tr.cells[0]; z.textContent = '';
      const n = document.createElement('span'); n.className = 'name'; n.textContent = l.name;
      const g = document.createElement('span'); g.className = 'grund'; g.textContent = l.grund;
      z.append(n, g);
    } else if (l.still) {   // loads, but the file is digital silence: say it before it lands in a cell
      tr.classList.add('still'); tr.title = 'Silent: this loop holds no sound';
      const g = document.createElement('span'); g.className = 'grund'; g.textContent = 'silent';
      tr.cells[0].append(' ', g);
    }
    const td = document.createElement('td');
    td.className = 'aktion';
    for (const n of LOOPDECKS) {
      const b = document.createElement('button');
      b.className = `laden l${n}`;
      b.textContent = `LOAD LOOP ${n}`;
      if (l.ladbar === false) { b.disabled = true; b.title = `Cannot be loaded: ${l.grund}`; }
      b.dataset.titel0 = b.title;
      b.addEventListener('click', () => ladeInDeck(n, { loop: l.name }));   // the selected cell of loop deck n, else its first empty one
      td.append(b);
    }
    td.append(strudelKnopf(l.name));
    tr.append(td);
    tb.append(tr);
  }
  zeigeReiterInfo();
  filtere();                                                // Review F5: Suche gilt auch nach Neuaufbau
}
// Setters: an importing module cannot assign to an imported binding, so the writes from other modules go through these.
export function setzeLetzterBeat(b) { letzterBeat = b; }
