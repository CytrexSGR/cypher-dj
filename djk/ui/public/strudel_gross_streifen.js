// Strudel large view, task 11: the event strip under the editor of a column. It draws one bar of what the stream plays (one row per sound or
// pitch, one box per event) and a playhead that follows the master clock relative to the bar the pattern landed on. The events come from the
// read route POST /strudel/ereignisse (task 10, nothing is written there): one request per change of the server's pattern text, one at a time
// over all columns, never while the large view is off. A pattern that uses harmony is only a preview and says so.
import { $, $$, jsonPost } from './page_state.js';
import { instanzen } from './instanzen.js';
import { uhrKopf } from './loop_rec_view.js';
import { proTaktJetzt } from './bar_live.js';

const NOTEN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const STREIFEN_HOEHE = 64;   // px: ONE height in every column, so the action rows below the editors align
const ZEILE_MIN_PX = 2, BOX_MIN = 0.008;
const HINWEIS_HARMONIE = 'Preview without harmony: the notes shown are not shifted by the chords.';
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

/** Pure: where the playhead stands in the bar (0..1), or null when it is not drawn (no beat, no landing bar yet, or before the landing). */
export function kopfStelle(beat, abBeat, proTakt, takte = 1) {
  if (!Number.isFinite(beat) || !Number.isFinite(abBeat) || beat < abBeat) return null;
  const gesamt = Math.max(1, proTakt) * Math.max(1, takte);
  return ((beat - abBeat) % gesamt) / gesamt;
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

const staende = new Map();   // stream -> { text (asked for), ergebnis ({ ereignisse, hinweis } | { fehler }) }
let unterwegs = false;
const grossAn = () => !!$('#deck-c')?.classList.contains('gross');

function zeichneBild(s, volles, proTakt) {
  const { zeilen: modell, mehr } = passeZeilen(volles);
  const bild = $('.sg-bild', s), zeilen = Math.max(1, modell.length);
  const gitter = Array.from({ length: proTakt - 1 }, (_, k) => {
    const x = (100 * (k + 1)) / proTakt;
    return `<line class="sg-gitter" x1="${x}" x2="${x}" y1="0" y2="${zeilen}"/>`;
  }).join('');
  const box = (b, y) => `<rect class="sg-box" x="${(b.x * 100).toFixed(2)}" y="${y + 0.12}" width="${(b.breite * 100).toFixed(2)}" height="0.76"/>`;
  const boxen = modell.map((r, y) => r.boxen.map((b) => box(b, y)).join('')).join('');
  bild.setAttribute('viewBox', `0 0 100 ${zeilen}`);
  bild.innerHTML = `${gitter}${boxen}<line class="sg-kopf" x1="0" x2="0" y1="0" y2="${zeilen}" hidden/>`;
  $('.sg-mehr', s).textContent = mehr > 0 ? `+${mehr}` : '';
  bild.dataset.zeilen = String(modell.length);
  bild.dataset.boxen = String(modell.reduce((a, r) => a + r.boxen.length, 0));
}

async function frage(n, text) {
  unterwegs = true;
  let ergebnis;
  try {
    const r = await jsonPost('/strudel/ereignisse', { text, takte: 1 });
    const j = await r.json();
    ergebnis = j?.ok === true && Array.isArray(j.ereignisse) ? { ereignisse: j.ereignisse, hinweis: j.hinweis }
      : { fehler: typeof j?.text === 'string' && j.text !== '' ? j.text : 'the pattern could not be evaluated' };
  } catch { ergebnis = { fehler: 'page server unreachable' }; }   // not asked again until the text changes
  finally { unterwegs = false; }
  const st = staende.get(n);
  if (st && st.text === text) st.ergebnis = ergebnis;
}

/** Follows the columns while the large view is open (250 ms follow-up of strudel_module.js); returns at once otherwise. */
export function auffrischeStreifen() {
  const gross = grossAn();
  if (!gross) return;
  const proTakt = proTaktJetzt();
  const beat = uhrKopf.laeuft ? uhrKopf.beat(performance.now()) : null;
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
    let zeigeText = '';
    if (erg?.fehler) zeigeText = `No preview: ${erg.fehler}`;
    else if (erg) {
      zeigeText = erg.hinweis === 'ohne_harmonie' ? HINWEIS_HARMONIE : '';
      const sig = `${text}|${proTakt}`;
      if (s.dataset.gezeichnet !== sig) { s.dataset.gezeichnet = sig; zeichneBild(s, zyklusModell(erg.ereignisse), proTakt); }
    }
    if (hinweis.textContent !== zeigeText) hinweis.textContent = zeigeText;
    const kopf = $('.sg-kopf', s);
    if (kopf) {
      const p = erg && !erg.fehler ? kopfStelle(beat, Number(i.server?.status?.ab_beat), proTakt, 1) : null;
      kopf.hidden = p === null;
      if (p !== null) { kopf.setAttribute('x1', (p * 100).toFixed(2)); kopf.setAttribute('x2', (p * 100).toFixed(2)); }
    }
  }
}
