// The large view of the Strudel deck (DOM part): the enlarge button, the class `gross` on #deck-c, the frame under the page header, Escape, the
// clock and landing texts of the top bar and the state word, level and landing line in each column head. It builds, clones and moves nothing:
// the rows, editors and strips are the ones of the small deck (strudel_module.js); this file only shows them all and writes texts into their heads.
// The rules are pure and tested in strudel_gross_logic.js; one large view at a time is gross_einer.js.
import { $, $$, jsonPost } from './page_state.js';
import { instanzen } from './instanzen.js';
import { zeigeAuswahlJetzt } from './strudel_module.js';
import { baueStreifenBereich } from './strudel_gross_streifen.js';
import { uhrKopf } from './loop_rec_view.js';
import { proTaktJetzt } from './bar_live.js';
import { stromName } from './kanaele.js';
import { menueOffen } from './production/context_menu.js';
import { beiGrossOffen, meldeGross } from './gross_einer.js';
import { grossLesen, grossSchreiben, grossGilt, grossEscape, editorZustand, landung, gelandet, uhrText, jetztText, playTaste,
  gruppenAuswahl, gruppenText, gruppenFehler, KOPF_MS } from './strudel_gross_logic.js';
import { taktSichtbar } from './sichtbar_bar.js';
import { platzFensterAn } from './platz_target.js';

const ANDERE_ANSICHT = ['produktion', 'werkbank', 'tracker', 'graph', 'geraeteseite'];
let offen = false;         // the stored choice
let gelesen = false;
let layoutJetzt = null;    // the types of the places the page applied last (ordneStrudelGross); null until the first layout
let gross = false;         // the judged value
const speicherOderNull = () => { try { return localStorage; } catch { return null; } };
const lies = () => { if (!gelesen) { gelesen = true; offen = grossLesen(speicherOderNull()); } };
const knoten = () => $('#deck-c');

/** The judged value: is the large view on, and does it count right now. */
export function strudelGrossOffen() { return gross; }

function urteil() {
  const k = knoten(), b = document.body.classList;
  return grossGilt({
    an: offen, strudelPlatz: !!layoutJetzt?.includes('strudel'), sichtbar: !!k && !k.hidden, ansicht: new Set(ANDERE_ANSICHT.filter((c) => b.contains(c))),
  });
}

// The top edge is the bottom edge of the page header plus the gap the page keeps below it, the side margin the padding of the page (as the SEQ large view).
function messeRahmen(k) {
  const kopf = $('#kopf')?.getBoundingClientRect?.(), stil = getComputedStyle(document.body);
  const mass = (v, vorgabe) => { const x = parseFloat(v); return Number.isFinite(x) ? x : vorgabe; };
  const oben = Math.max(0, Math.round(kopf?.bottom ?? 0)) + (kopf?.bottom > 0 ? mass(stil.rowGap, 8) : 0), rand = mass(stil.paddingLeft, 8);
  k.style.setProperty('--sg-oben', `${oben}px`); k.style.setProperty('--sg-rand', `${rand}px`);
}

// The PLAY button names its key in the large view only (the small deck keeps `PLAY ⏎`).
function spielText() {
  const text = gross ? playTaste(globalThis.navigator?.platform) : 'PLAY ⏎';
  for (const b of $$('#deck-c .muster-senden')) if (b.textContent !== text) b.textContent = text;
}

function speichere() { grossSchreiben(speicherOderNull(), offen); }

function wende() {
  const k = knoten();
  if (!k) return;
  lies();
  if (offen && layoutJetzt && !layoutJetzt.includes('strudel')) { offen = false; speichere(); }   // no Strudel place: the choice is dropped (as SEQ does)
  if (platzFensterAn) offen = true;   // a window of one place: the large view whenever its place is the Strudel one (urteil: the deck shows)
  const war = gross;
  gross = urteil();
  k.classList.toggle('gross', gross);
  const vergroessern = $('[data-strudel-gross]', k);
  vergroessern?.setAttribute('aria-pressed', String(gross)); vergroessern?.classList.toggle('an', gross);
  for (const e of $$('.sg-uhr, .sg-jetzt', k)) e.hidden = !gross;
  if (gross) messeRahmen(k);
  spielText();
  zeigeAuswahlJetzt();
  zeigeGruppeKnopf();
  if (gross && !war) meldeGross('strudel');
  zeigeGrossJetzt();
}

function setze(an) { lies(); offen = an; speichere(); wende(); }

// Escape closes the large view: not under a menu or the list menu, not in an input field, not over PRODUCTION or another view.
function taste(e) {
  if (e.key !== 'Escape' || e.ctrlKey || e.metaKey || e.altKey || platzFensterAn) return;
  lies();
  const eingabe = !!e.target?.closest?.('input, textarea, select, [contenteditable]'), menue = menueOffen() || $('#listen-menue')?.hidden === false;
  if (!grossEscape({ gross: urteil(), menue, eingabe })) return;
  e.preventDefault(); e.stopPropagation();   // the Escape of the page (library drawer) does not also fire
  setze(false);
}

/** Page start (once): the button, the key on the window, and the closer the other large view calls. */
export function bindeStrudelGross() {
  lies();
  baueGruppe();
  $('[data-strudel-gross]', knoten())?.addEventListener('click', () => setze(!gross));
  taktSichtbar(zeigeGrossKopf, KOPF_MS);
  window.addEventListener('keydown', taste, true);   // first on the window: the Escape of the page and of a later menu come after
  beiGrossOffen('strudel', () => { if (gross || offen) setze(false); });
}

/** After the layout was applied: the large view follows it (a place that is no Strudel place or is hidden is never large). */
export function ordneStrudelGross(typen) { layoutJetzt = typen; wende(); }

/** The top bar alone (clock and "a PLAY now lands at bar n"): a running beat read now, so the bar named is the bar a click lands on at this moment.
 *  It has its own tick (KOPF_MS): the 250 ms follow-up is more than half a beat at 128 bpm, long enough to name a bar one too early. */
export function zeigeGrossKopf() {
  if (!gross) return;
  const k = knoten(), proTakt = proTaktJetzt();
  const beat = uhrKopf.laeuft ? uhrKopf.beat(performance.now()) : null;
  const uhr = $('.sg-uhr', k), jetzt = $('.sg-jetzt', k);
  const u = uhrText({ beat, proTakt }), j = jetztText({ beat, proTakt });
  if (uhr.textContent !== u) uhr.textContent = u;
  uhr.hidden = beat === null;
  if (jetzt.textContent !== j) jetzt.textContent = j;
}

/** The texts of the large view (the 250 ms follow-up): top bar clock and landing, state word, level slot and landing line per column. */
export function zeigeGrossJetzt() {
  if (!gross) return;
  spielText();
  const k = knoten(), proTakt = proTaktJetzt(), jetzt = Date.now();
  const beat = uhrKopf.laeuft ? uhrKopf.beat(performance.now()) : null;   // a stopped transport has no bar to land on
  zeigeGrossKopf();
  zeigeGruppe(beat, proTakt);
  for (const z of $$('.instanz', k)) {
    const i = instanzen.get(Number(z.dataset.strom));
    if (!i) continue;
    const wort = editorZustand({ serverText: i.server?.text ?? '', schmutzig: i.schmutzig, fehler: i.fehler || i.statusFehler });
    const w = $('.sg-zustand', z);
    w.textContent = wort; w.dataset.zustand = wort;
    $('.sg-landung', z).textContent = i.gesendetZeit == null ? ''
      : landung({ vorher: { nr: i.gesendetNr, ms: i.gesendetZeit }, jetzt: i.server?.status, beat, proTakt, ms: jetzt });
    // the line under the editor holds only what is still true: once the pattern landed, the "from the next bar" / "group lands at bar n" sentence goes
    // (an error sentence stays; the small deck keeps its sentences, this runs in the large view only)
    const f = $('.muster-fehler', z);
    if (i.satzPlay && f.textContent !== '' && /\bok\b/.test(f.className)
      && gelandet({ vorher: { nr: i.gesendetNr }, jetzt: i.server?.status, beat })) { f.textContent = ''; f.className = 'muster-fehler'; }
  }
}

// ---- PLAY ALL CHANGED (strudel common bar, task 7): one request for every CHANGED column, the landing bar the server named ----
let gruppeAntwort = null;   // the last 200 answer of POST /strudel/gruppe (gruppenText counts it down)
let gruppeSatz = '';        // the sentence of the last refusal that names no column
let gruppeLaeuft = false;   // the button is disabled until the answer

function spalten() {
  const aus = [];
  for (const z of $$('.instanz', knoten())) {
    const i = instanzen.get(Number(z.dataset.strom));
    if (!i) continue;
    const text = $('.muster-feld', z).value;
    const zustand = editorZustand({ serverText: i.server?.text ?? '', schmutzig: i.schmutzig, fehler: i.fehler || i.statusFehler });
    aus.push({ strom: i.strom, text, zustand });
  }
  return aus;
}

function baueGruppe() {
  const kopf = $('.deckkopf', knoten());
  if (!kopf || $('[data-sg-alle]', kopf)) return;
  const text = document.createElement('span'); text.className = 'sg-gruppe'; text.setAttribute('role', 'status');
  const knopf = document.createElement('button');
  knopf.className = 'tb tb-play sg-alle'; knopf.setAttribute('data-sg-alle', ''); knopf.textContent = 'PLAY ALL CHANGED';
  knopf.title = 'Play every changed stream together on the same bar'; knopf.hidden = true; knopf.disabled = true;
  knopf.addEventListener('click', sendeGruppe);
  const vergroessern = $('[data-strudel-gross]', kopf);
  kopf.insertBefore(text, vergroessern ?? null); kopf.insertBefore(knopf, vergroessern ?? null);
  baueStreifenBereich(kopf, vergroessern);   // "bars 1 2 4 all" of the strips (shown when a pattern has more than one bar)
}

// The button: shown in the large view only, enabled while a column is CHANGED and no request is out.
function zeigeGruppeKnopf() {
  const b = $('[data-sg-alle]', knoten());
  if (!b) return;
  b.hidden = !gross;
  b.disabled = !gross || gruppeLaeuft || gruppenAuswahl(spalten()).length === 0;
}

function zeigeGruppe(beat, proTakt) {
  zeigeGruppeKnopf();
  const t = $('.sg-gruppe', knoten());
  if (!t) return;
  const namen = Object.fromEntries(spalten().map((s) => [s.strom, stromName(s.strom)]));
  t.textContent = gruppeSatz || gruppenText({ antwort: gruppeAntwort, beat, proTakt, namen });
  t.dataset.fehler = gruppeSatz ? '1' : '';
}

async function sendeGruppe() {
  const liste = gruppenAuswahl(spalten());
  if (gruppeLaeuft || liste.length === 0) return;
  gruppeLaeuft = true; gruppeAntwort = null; gruppeSatz = ''; zeigeGruppeKnopf();
  let r, j;
  for (const m of liste) instanzen.get(m.strom)?.vormerken();   // the landing line per column starts from the PLAY, not from the answer
  try { r = await jsonPost('/strudel/gruppe', { muster: liste }); j = await r.json(); }
  catch { r = null; gruppeSatz = 'page server unreachable, nothing sent'; }
  gruppeLaeuft = false;
  if (r && !r.ok) {
    const f = gruppenFehler(j), i = f.strom === null ? null : instanzen.get(f.strom);
    if (i) i.gruppenFehler(f.satz); else gruppeSatz = f.satz;
  } else if (r) {
    gruppeAntwort = j;
    for (const s of j.stroeme ?? []) if (!s.verpasst) instanzen.get(s.strom)?.nachGruppe(liste.find((x) => x.strom === s.strom)?.text, j.takt, s.hinweise);
  }
  zeigeGrossJetzt();
}
