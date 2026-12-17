// Strudel large view, task 11: the event strip under the editor of a column. It draws one bar of what the stream plays (one row per sound or
// pitch, one box per event) and a playhead that follows the master clock. A pattern that changes from bar to bar (`<a b>`, slow) shows its bars:
// the strip asks for 8 cycles, reads the length of the loop from the route (periode_takte; the route cuts the events to the loop) and shows it through the shared chips "bars 1 2 4 all" (rule 5 of bedien/README.md; the
// page of bars that holds the playhead is shown). The events come from the
// read route POST /strudel/ereignisse (task 10, nothing is written there): one request per change of the server's pattern text, one at a time
// over all columns, never while the large view is off. A pattern that uses harmony is only a preview and says so.
import { $, $$, jsonPost } from './page_state.js';
import { instanzen } from './instanzen.js';
import { uhrKopf } from './loop_rec_view.js';
import { proTaktJetzt } from './bar_live.js';
import { baueBereichWahl, BEREICH_VORGABE } from './maschine/area_choice.js';

const NOTEN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const STREIFEN_HOEHE = 64;   // px: ONE height in every column, so the action rows below the editors align
const ZEILE_MIN_PX = 2, BOX_MIN = 0.008;
const HINWEIS_HARMONIE = 'Preview without harmony: the notes shown are not shifted by the chords.';
export const ZYKLEN_FRAGE = 8;   // cycles asked for (the route allows 1 to 8): a loop of up to 7 bars is found and cut by the route
const BEATS_JE_ZYKLUS = 4;   // the child evaluates 1 cycle = 4 beats (generator/src/pattern_ereignisse.mjs); the stream plays 1 cycle over the bar, whatever its length

const tonName = (t) => `${NOTEN[((Math.round(t) % 12) + 12) % 12]}${Math.floor(Math.round(t) / 12) - 1}`;

/** Pure: the rows and boxes of one bar. `ereignisse` are the events of POST /strudel/ereignisse ({ beat, laenge, ton, werte }, beats), the bar is
 *  `takte` bars of `proTakt` beats. -> [{ name, boxen: [{ x, breite }] }]: sound rows by name first, pitch rows from high to low; x and breite are
 *  fractions of the bar (an event after the bar is dropped, a box never leaves the bar). */
export function streifenModell(ereignisse, proTakt, takte = 1) {
  const gesamt = Math.max(1, Number(proTakt) || 4) * Math.max(1, Number(takte) || 1);
  const reihen = new Map();
  for (const e of Array.isArray(ereignisse) ? ereignisse : []) {
    const beat = Number(e?.beat), laenge = Number(e?.laenge);
    if (!Number.isFinite(beat) || beat < 0 || beat >= gesamt) continue;
    const ton = typeof e.ton === 'number' && Number.isFinite(e.ton) ? e.ton : null;
    const klang = e.werte?.s ?? e.werte?.sound;
    const schluessel = ton !== null ? `p:${ton}` : `s:${typeof klang === 'string' && klang !== '' ? klang : '·'}`;
    if (!reihen.has(schluessel)) reihen.set(schluessel, { ton, name: ton !== null ? tonName(ton) : schluessel.slice(2), boxen: [] });
    const x = beat / gesamt;
    reihen.get(schluessel).boxen.push({ x, breite: Math.min(1 - x, Math.max(BOX_MIN, (Number.isFinite(laenge) ? laenge : 0) / gesamt)) });
  }
  const alle = [...reihen.values()];
  const klaenge = alle.filter((r) => r.ton === null).sort((a, b) => a.name.localeCompare(b.name));
  const toene = alle.filter((r) => r.ton !== null).sort((a, b) => b.ton - a.ton);
  return [...klaenge, ...toene].map(({ name, boxen }) => ({ name, boxen }));
}

/** Pure: the rows that fit the fixed strip. The rows share STREIFEN_HOEHE (more rows = thinner rows, never a taller strip); below ZEILE_MIN_PX per
 *  row the lowest rows are cut and counted in `mehr`. */
export function passeZeilen(modell) {
  const max = Math.floor(STREIFEN_HOEHE / ZEILE_MIN_PX);
  return { zeilen: modell.slice(0, max), mehr: Math.max(0, modell.length - max) };
}

/** Pure: the model of one cycle. The child's event times are in cycle beats (4 per cycle), so the bar fractions do not depend on the meter. */
export function zyklusModell(ereignisse) { return streifenModell(ereignisse, BEATS_JE_ZYKLUS, 1); }

/** Pure: the loop of an answer of POST /strudel/ereignisse asked with ZYKLEN_FRAGE cycles. The route cuts the events to the loop it found
 *  (`periode_takte`, whole bars), so the length comes from there, never from counting the events: a pattern of one bar answers one bar of events,
 *  not eight. No period (null): the pattern does not repeat inside the cycles asked, all of them are shown. -> { gesamt, wiederholt } */
export function schleifeAus(j) {
  const p = Number(j?.periode_takte);
  if (j?.periode_takte !== null && j?.periode_takte !== undefined && Number.isInteger(p) && p >= 1 && p <= ZYKLEN_FRAGE) return { gesamt: p, wiederholt: true };
  return { gesamt: ZYKLEN_FRAGE, wiederholt: false };
}

/** Pure: the page of bars shown. `wahl` is 1, 2, 4 or 'all' (the shared chips), `gesamt` the bars of the loop, `lauf` the bar the playhead is in (0-based, or null).
 *  -> { ab, n }: the first bar and the number of bars of the page that holds the playhead. */
export function takteFenster(wahl, gesamt, lauf) {
  const G = Math.max(1, Math.round(Number(gesamt) || 1));
  const n = typeof wahl === 'number' && wahl >= 1 ? Math.min(G, wahl) : G;
  const ab = Number.isInteger(lauf) && lauf >= 0 ? Math.floor((lauf % G) / n) * n : 0;
  return { ab, n: Math.min(n, G - ab) };
}

/** Pure: the events of the bars [ab, ab + n) moved to the start, as the rows and boxes of `n` bars. */
export function fensterModell(ereignisse, ab, n) {
  const von = ab * BEATS_JE_ZYKLUS, bis = (ab + n) * BEATS_JE_ZYKLUS;
  const im = (Array.isArray(ereignisse) ? ereignisse : []).filter((e) => Number(e?.beat) >= von - 1e-9 && Number(e?.beat) < bis - 1e-9)
    .map((e) => ({ ...e, beat: e.beat - von }));
  return streifenModell(im, BEATS_JE_ZYKLUS, n);
}

/** Pure: the bar the playhead is in (0-based, of a loop of `gesamt` bars), or null without a clock or before the landing. The pattern is evaluated
 *  from cycle 0 and the stream plays cycle = absolute bar, so the bar is the bar line of the master clock modulo the loop. A pattern without a known
 *  loop (`wiederholt` false) has no modulo: its first `gesamt` bars are followed, after them the playhead is gone. */
export function laufTakt(beat, abBeat, proTakt, gesamt, wiederholt = true) {
  if (!Number.isFinite(beat) || !Number.isFinite(abBeat) || beat < abBeat) return null;
  const takt = Math.floor(beat / Math.max(1, proTakt));
  if (!wiederholt) return takt < gesamt ? takt : null;   // no loop known: the bars are the first ones of the stream, then the events are used up and there is no playhead
  return gesamt <= 1 ? 0 : takt % gesamt;
}

/** Pure: where the playhead stands in the bar (0..1), or null when it is not drawn (no beat, no landing bar yet, or before the landing). */
export function kopfStelle(beat, abBeat, proTakt, takte = 1) {
  if (!Number.isFinite(beat) || !Number.isFinite(abBeat) || beat < abBeat) return null;
  const gesamt = Math.max(1, proTakt) * Math.max(1, takte);
  return ((beat - abBeat) % gesamt) / gesamt;
}

/** Pure: where the playhead stands in the shown page (0..1), or null when it is not drawn (no clock, before the landing, or its bar is on another page).
 *  A loop of one bar is read from the landing as before (kopfStelle); a longer loop from the master clock bar line (laufTakt). */
export function kopfImFenster(beat, abBeat, proTakt, gesamt, ab, n, wiederholt = true) {
  if (gesamt <= 1 && wiederholt) return kopfStelle(beat, abBeat, proTakt, 1);
  const lauf = laufTakt(beat, abBeat, proTakt, gesamt, wiederholt);
  if (lauf === null || lauf < ab || lauf >= ab + n) return null;
  const pt = Math.max(1, proTakt);
  return ((lauf - ab) + (beat % pt) / pt) / n;
}

/** The strip of stream n (appended inside `.instanz-editor` by baueStromZeile, after the help part). */
export function baueEreignisStreifen(n) {
  const s = document.createElement('div');
  s.className = 'sg-streifen'; s.dataset.streifen = String(n); s.hidden = true;
  s.style.setProperty('--sg-hoehe', `${STREIFEN_HOEHE}px`); s.dataset.hoehe = String(STREIFEN_HOEHE);
  s.innerHTML = '<svg class="sg-bild" viewBox="0 0 100 1" preserveAspectRatio="none" aria-label="One bar of the pattern"></svg>'
    + '<div class="sg-streifen-hinweis"></div><div class="sg-mehr"></div>';
  return s;
}

const staende = new Map();   // stream -> { text (asked for), ergebnis ({ ereignisse, hinweis, gesamt, wiederholt, dicht } | { fehler }) }
let unterwegs = false;
const grossAn = () => !!$('#deck-c')?.classList.contains('gross');

// The shared choice "bars 1 2 4 all" (maschine/area_choice.js, rule 5): one for all columns, in the head of the large view, not stored in the project.
const sicht = { bereich: BEREICH_VORGABE };
let bereichWahl = null;

/** Builds the chips "bars 1 2 4 all" into the head of the large view (once). They show only while a column has a pattern of more than one bar. */
export function baueStreifenBereich(kopf, vor) {
  if (!kopf || bereichWahl) return bereichWahl;
  bereichWahl = baueBereichWahl(null, { seite: sicht, beiAenderung: () => auffrischeStreifen() });
  bereichWahl.knoten.hidden = true;
  kopf.insertBefore(bereichWahl.knoten, vor ?? null);
  return bereichWahl;
}

function zeichneBild(s, volles, proTakt, n = 1) {
  const { zeilen: modell, mehr } = passeZeilen(volles);
  const bild = $('.sg-bild', s), zeilen = Math.max(1, modell.length);
  const beats = Math.max(1, proTakt) * n;
  const gitter = Array.from({ length: beats - 1 }, (_, k) => {
    const x = (100 * (k + 1)) / beats;
    return `<line class="${(k + 1) % proTakt === 0 ? 'sg-takt' : 'sg-gitter'}" x1="${x}" x2="${x}" y1="0" y2="${zeilen}"/>`;
  }).join('');
  const box = (b, y) => `<rect class="sg-box" x="${(b.x * 100).toFixed(2)}" y="${y + 0.12}" width="${(b.breite * 100).toFixed(2)}" height="0.76"/>`;
  const boxen = modell.map((r, y) => r.boxen.map((b) => box(b, y)).join('')).join('');
  bild.setAttribute('viewBox', `0 0 100 ${zeilen}`);
  bild.innerHTML = `${gitter}${boxen}<line class="sg-kopf" x1="0" x2="0" y1="0" y2="${zeilen}" hidden/>`;
  $('.sg-mehr', s).textContent = mehr > 0 ? `+${mehr}` : '';
  bild.dataset.zeilen = String(modell.length);
  bild.dataset.boxen = String(modell.reduce((a, r) => a + r.boxen.length, 0));
}

async function holeEreignisse(text, takte) {
  const r = await jsonPost('/strudel/ereignisse', { text, takte });
  return { r, j: await r.json() };
}

async function frage(n, text) {
  unterwegs = true;
  let ergebnis;
  try {
    let { j } = await holeEreignisse(text, ZYKLEN_FRAGE);
    let dicht = false;
    if (j?.fehler === 'muster_zu_gross') { ({ j } = await holeEreignisse(text, 1)); dicht = true; }   // too dense for 8 bars: the first bar alone, as before
    if (j?.ok === true && Array.isArray(j.ereignisse)) {
      const { gesamt, wiederholt } = dicht ? { gesamt: 1, wiederholt: true } : schleifeAus(j);
      ergebnis = { ereignisse: j.ereignisse, hinweis: j.hinweis, dicht, wiederholt, gesamt };
    } else ergebnis = { fehler: typeof j?.text === 'string' && j.text !== '' ? j.text : 'the pattern could not be evaluated' };
  } catch { ergebnis = { fehler: 'page server unreachable' }; }   // not asked again until the text changes
  finally { unterwegs = false; }
  const st = staende.get(n);
  if (st && st.text === text) st.ergebnis = ergebnis;
}

const HINWEIS_LANG = 'No repeat within 8 bars: the first 8 bars are shown';
const HINWEIS_DICHT = 'Too dense for more than one bar';

/** Follows the columns while the large view is open (250 ms follow-up of strudel_module.js); returns at once otherwise. */
export function auffrischeStreifen() {
  const gross = grossAn();
  if (!gross) return;
  const proTakt = proTaktJetzt();
  const beat = uhrKopf.laeuft ? uhrKopf.beat(performance.now()) : null;
  let laengste = 1;
  for (const z of $$('#deck-c .instanz')) {
    const s = $('.sg-streifen', z);
    if (!s) continue;
    const n = Number(z.dataset.strom), i = instanzen.get(n);
    const text = String(i?.server?.text ?? '').trim();
    const spielt = text !== '' && text !== 'silence';
    s.hidden = false;   // never hidden: an empty or silent stream keeps the same empty strip (the action rows stay aligned)
    if (!spielt) {
      staende.delete(n);
      if (s.dataset.gezeichnet !== 'leer') { s.dataset.gezeichnet = 'leer'; zeichneBild(s, [], proTakt); }
      $('.sg-streifen-hinweis', s).textContent = '';
      const k = $('.sg-kopf', s); if (k) k.hidden = true;
      continue;
    }
    let st = staende.get(n);
    if (!st || st.text !== text) {
      if (unterwegs) continue;   // one request at a time; this column is asked on a later call
      st = { text, ergebnis: null }; staende.set(n, st);
      frage(n, text);
    }
    const hinweis = $('.sg-streifen-hinweis', s), erg = st.ergebnis;
    const ab0 = Number(i.server?.status?.ab_beat);
    let zeigeText = '', p = null;
    if (erg?.fehler) zeigeText = `No preview: ${erg.fehler}`;
    else if (erg) {
      const gesamt = erg.gesamt;
      laengste = Math.max(laengste, gesamt);
      const { ab, n: breite } = takteFenster(sicht.bereich, gesamt, laufTakt(beat, ab0, proTakt, gesamt, erg.wiederholt));
      zeigeText = [erg.hinweis === 'ohne_harmonie' ? HINWEIS_HARMONIE : '', erg.dicht ? HINWEIS_DICHT : !erg.wiederholt ? HINWEIS_LANG : ''].filter(Boolean).join(' · ');
      const sig = `${text}|${proTakt}|${gesamt}|${ab}|${breite}`;
      if (s.dataset.gezeichnet !== sig) { s.dataset.gezeichnet = sig; zeichneBild(s, fensterModell(erg.ereignisse, ab, breite), proTakt, breite); s.dataset.ab = String(ab); s.dataset.takte = String(breite); s.dataset.gesamt = String(gesamt); }
      p = kopfImFenster(beat, ab0, proTakt, gesamt, ab, breite, erg.wiederholt);
    }
    if (hinweis.textContent !== zeigeText) hinweis.textContent = zeigeText;
    const kopf = $('.sg-kopf', s);
    if (kopf) {
      kopf.hidden = p === null;
      if (p !== null) { kopf.setAttribute('x1', (p * 100).toFixed(2)); kopf.setAttribute('x2', (p * 100).toFixed(2)); }
    }
  }
  if (bereichWahl) bereichWahl.knoten.hidden = laengste <= 1;
}
