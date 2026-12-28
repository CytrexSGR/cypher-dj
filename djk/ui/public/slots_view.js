// Places wiring (container core, lane U, U3): the four places come from GET /lage (`plaetze`, `container`) and change only with POST /plaetze.
// The page keeps no layout: no browser storage, no channel report, no crossfader write, no deck output. A place switch asks still() first (an early
// hint, the server judges again), posts, and renders from the next /lage. A refusal of the server is shown and never repeated.
import { setBeatAvailable, setNotesAvailable } from './drum_pattern.js';
import { PLATZ_WORT, plaetzeAusLage, typVon, gruppeVon, erlaubt, platzWort, still, wechselKoerper, zugKopf, liveZuText } from './slots.js';
import { pfadVonPlatz } from './kanaele.js';
import { pultPlaceNumbers, pultPlaceIds, pultContainerPlayer, pultFixedPlaces } from './pult.js';
import { SEITE, seitenSpalten, feldVonPlatz, platzFarbe } from './page_layout.js';
import { gezeigteFelder, setzeBankHaken } from './bank_switch.js';
import { s8Marke } from './s8_view.js';
import { platzFensterAn } from './platz_target.js';
import { bindeTypMenue } from './page_build.js';
import { ladeMini, speichereMini, ordneSpalten, wendeMiniAn, umschalten } from './platz_mini.js';
import { DECKS } from './curves.js';
import { $, $$, melde, zustand } from './page_state.js';
import { eintragVon } from './deck_view.js';
import { live, zeigeExport } from './live_view.js';
import { zeichneZielKnoepfe } from './loopdeck/target_knoepfe.js';
import { remixFenster, folgeGeraeteSpektrum } from './effects_gemeinsam.js';
import { zeigeRemix } from './remix_window.js';
import { seqAnsicht } from './seq_field.js';
import { zeichneSeq, ordneSeqStudio } from './seq_view.js';
import { ordneStrudelGross } from './strudel_gross.js';
import { zeigeLoopPlayer } from './loopdeck/view.js';
import { zeichneStems } from './stems_view.js';
import { zeigeStromZeilen } from './strudel_module.js';
import { zeigeMaschinen, maschinenKopf, maschinenName, oeffneWahl, schliesseWahl } from './maschine/platz.js';
import { zeichneInputs, oeffneEingangsWahl, schliesseEingangsWahl } from './input_view.js';
import { openGrabMenu } from './grab.js';

const STUMM_DB = -60;   // a chip of a place with its fader this low is dimmed
const speicherOderNull = () => { try { return localStorage; } catch { return null; } };
// the fold state of a Track place is a view preference of this browser, not a place layout; a window of a place shows the whole deck
let platzMini = platzFensterAn ? new Set() : ladeMini(speicherOderNull());
let fensterHaken = null;   // the window mode follows the type of its place (platz_window.js)
export function setzeFensterHaken(f) { fensterHaken = typeof f === 'function' ? f : null; }
const PLAETZE = pultPlaceNumbers;
// The player of place n and the place of player n, both from the pult table (a module place has no player).
const playerVon = (n) => pultContainerPlayer[n - 1];
const platzVonPlayer = (n) => pultContainerPlayer.indexOf(n) + 1;
const fest = (n) => pultFixedPlaces.includes(n);
/** The type of every place, in place order ('leer' without a live project): the shape the SEQ view and the mini fold read. */
const typen = () => PLAETZE.map((n) => typVon(zustand.plaetze, n));

// ---------- reading /lage ----------
let lageNr = 0, lageGelesen = false;   // lageGelesen: the banner of a closed live set waits for the first answer, so it never flashes while the page starts
/** Reads GET /lage and shows its places. A stale answer (a newer read started meanwhile) is dropped. */
export async function holeLage() {
  const nr = ++lageNr;
  try {
    const j = await (await fetch('/lage')).json();
    if (nr !== lageNr) return;
    zustand.plaetze = plaetzeAusLage(j);
    zustand.container = Array.isArray(j.container) ? j.container : null;
    zustand.inputs = Array.isArray(j.inputs) ? j.inputs : [];
    lageGelesen = true;
    setBeatAvailable(j.drum_pattern !== false);
    setNotesAvailable(j.note_pattern !== false);
    wendePlaetzeAn();
  } catch { /* the next event or the next click reads again */ }
}

// ---------- nodes: one body per place ----------
const KNOTEN = () => [...$$('#pult .deck'), $('#deck-c'), $('#platz-remix'), ...$$('#pult .seqplatz'), ...$$('#pult .stemsplatz'), ...$$('#pult .maschplatz'),
  ...$$('#pult .inputplatz'), ...$$('#pult .platzleer')];
// D1: one body per place type. Each entry finds the node of its body; an empty place of an open live set has its dashed box. The bodies do not know each other.
const PLATZ_ANSICHT = {
  leer: (n) => (zustand.plaetze ? $(`#pult .platzleer[data-platz-leer="${n}"]`) : null),
  track: (n) => $(`.deck[data-deck="${playerVon(n)}"]`),
  strudel: () => $('#deck-c'),
  seq: (n) => $(`section.seqplatz[data-seq="${n}"]`),
  loops: () => null,   // the loop player has its own view in the band
  stems: (n) => $(`section.stemsplatz[data-stems="${n}"]`),
  maschine: (n) => $(`section.maschplatz[data-maschine="${n}"]`),
  input: (n) => $(`section.inputplatz[data-input="${n}"]`),
};
const knotenVon = (n) => PLATZ_ANSICHT[typVon(zustand.plaetze, n)]?.(n) ?? null;
const knotenAmPlatz = (p) => $(`#pult [data-platz="${p}"]`);
// Only attributes change: data-platz (the grid cell), hidden and platz-aus, so the node objects, their listeners and the Strudel editors stay as they are.
function ordneKnoten() {
  const platz = new Map();
  for (const n of PLAETZE) { const k = knotenVon(n); if (k) platz.set(k, n); }
  for (const k of KNOTEN()) {
    if (!k) continue;
    const p = platz.get(k);
    if (p === undefined) { delete k.dataset.platz; k.hidden = true; k.classList.add('platz-aus'); }
    else {   // a place that no field shows keeps its node (state, listeners) but is hidden
      const gezeigt = !!feldVonPlatz(SEITE, gezeigteFelder(), p);
      k.dataset.platz = String(p); k.style.setProperty('--platz-farbe', platzFarbe(SEITE, p)); k.hidden = !gezeigt; k.classList.remove('platz-aus'); k.classList.toggle('bank-aus', !gezeigt);
      if (k.id === 'deck-c') zeigeStrudelOrt(k, p);
    }
  }
}
// The Strudel body is one node for every place: it shows the letter and the colour of the place that holds it.
function zeigeStrudelOrt(k, platz) {
  const b = k.querySelector('.deckkopf .buchstabe');
  if (b) b.textContent = pultPlaceIds[platz - 1];
  k.style.setProperty('--farbe', platzFarbe(SEITE, platz));
}
const zeigeMini = () => wendeMiniAn($, typen(), platzMini, knotenAmPlatz, KNOTEN());
// The strip heads name the container letter and the type ("C strudel"); the strips are the container strips of the places
function zeigeZugKoepfe() {
  for (const n of PLAETZE) {
    const k = $(`.zug[data-kanalzug="${pfadVonPlatz(n)}"] .zugname`);
    if (!k) continue;
    k.textContent = zugKopf(zustand.plaetze, n);
    const eingang = typVon(zustand.plaetze, n) === 'input';   // a device name can be long: one line, cut, whole in the title
    k.classList.toggle('zug-eingang', eingang);
    k.title = eingang ? k.textContent : '';
  }
}
// The one entry point after a /lage answer: attributes of existing nodes only
export function wendePlaetzeAn() {
  ordneKnoten();
  ordneSeqStudio(typen());   // the Studio view places the SEQ nodes by their order
  ordneStrudelGross(zustand.plaetze ? typen() : null);   // the large Strudel deck follows the layout; before /lage answered there is none (the stored choice stays)
  ordneSpalten($, knotenAmPlatz, seitenSpalten(SEITE, gezeigteFelder()));
  zeigeMini();
  zeigeZugKoepfe();
  zeigeLoopsSperre();
  zeigePlaetze();
  zeichneSeq();
  zeichneStems();
  zeigeStromZeilen();   // the rows of the Strudel module follow the project
  zeigeLoopPlayer();   // the loop player reads its stand when it shows
  zeigeMaschinen();   // a machine place shows: read its stand, build the frame nodes
  zeichneInputs();   // input places: device name, connection, level
  folgeGeraeteSpektrum();   // the device page of a stream follows the place of the Strudel module
  if (remixFenster) { const r = $('#platz-remix'); r.hidden = false; r.classList.remove('platz-aus'); }   // the Remix window shows the plate
  zeigeRemix();
  fensterHaken?.(zustand.plaetze);   // after the views drew: a window of a place opens the large one of the type
}

// ---------- heads ----------
const TYP_KOPF = { leer: 'EMPTY', strudel: 'STRUDEL', stems: 'STEMS' };
function kopfText(platz) {
  if (fest(platz)) return '';   // the player band names itself
  const typ = typVon(zustand.plaetze, platz);
  if (TYP_KOPF[typ]) return TYP_KOPF[typ];
  if (typ === 'maschine') return maschinenKopf(platz);
  if (typ === 'input') return `INPUT ${platzWort(platz)} · ${zustand.plaetze[platz - 1].device}`;
  if (typ === 'seq') { const a = seqAnsicht(live.projekt, platz); return `SEQ ${platzWort(platz)} · ${a.vorhanden ? `${a.folgen.length} pattern${a.folgen.length === 1 ? '' : 's'}` : 'empty'}`; }
  const n = playerVon(platz), z = zustand.decks[n], id = z?.material_id ?? zustand.geladen[n], e = id ? eintragVon(id) : null;
  if (!id) return `TRACK ${platzWort(platz)} · no track loaded`;
  const g = z ?? zustand.geladenFelder?.[n] ?? e, bpm = Number(g?.basis_bpm ?? e?.basis_bpm);
  return [`TRACK ${platzWort(platz)}`,e?.titel ?? id, e?.camelot, Number.isFinite(bpm) ? String(Math.round(bpm)) : null].filter(Boolean).join(' · ');
}
// A place that holds a SEQ deck is parked by the server, not emptied: the still rule does not hold it (same exemption as POST /plaetze)
const parkt = (platz) => ['seq', 'maschine'].includes(typVon(zustand.plaetze, platz));
// The key of the banner opens the live set through this hook (app.js wires the opener of live_view.js: it asks, reports its own result and re-reads); no import cycle
let oeffnenHaken = null;
export function setzeLiveOeffnen(f) { oeffnenHaken = typeof f === 'function' ? f : null; }
function zeigeLiveZu(offen) {
  const b = $('#live-zu');
  if (!b) return;
  const z = !lageGelesen ? null : live.gelesen ? liveZuText({ offen, anderesProjekt: live.anderes !== null }) : (live.lesefehler && !offen ? { text: 'The state of the live set could not be read.', knopf: 'OPEN LIVE SET' } : null);
  b.hidden = !z;
  if (!z) return;
  $('[data-live-text]', b).textContent = z.text;
  $('[data-live-oeffnen]', b).textContent = z.knopf;
}
// Which side of the S8 shows the place (s8_view.js), on its head or chip: page_build.css writes it from data-s8.
function zeigeS8Marke(knoten, platz) {
  const marke = s8Marke(platz);
  if (marke) knoten.dataset.s8 = marke; else delete knoten.dataset.s8;
}
export function zeigePlaetze() {
  zeigeLadeSperre();
  const offen = !!zustand.plaetze;
  zeigeLiveZu(offen);
  for (const c of $$('[data-bank-chip]')) {   // a place that is not shown: its type, dimmed while it is empty or its fader is down
    const n = Number(c.dataset.bankChip), typ = typVon(zustand.plaetze, n), t = $('[data-bank-typ]', c);
    if (t) t.textContent = (typ === 'maschine' && maschinenName(n)) || (PLATZ_WORT[typ] ?? '');   // a machine by its name, as its head
    c.classList.toggle('dim', typ === 'leer' || (zustand.regler[`${pfadVonPlatz(n)}/fader`] ?? 0) <= STUMM_DB);
    zeigeS8Marke(c, n);
  }
  for (const platz of PLAETZE) {
    const k = fest(platz) ? null : $(`.platzkopf[data-platz-kopf="${platz}"]`);   // a place of a fixed kind (the loop player) has no head
    if (!k) continue;
    const kt = $('[data-platz-text]', k); kt.textContent = kopfText(platz); kt.title = kt.textContent;   // a cut head keeps its full text
    const s = still(zustand.plaetze, platz, zustand.regler), frei = s.still || parkt(platz);
    const hinweis = $('[data-platz-hinweis]', k);
    hinweis.textContent = hinweis.title = !offen || frei ? '' : `${s.text}: close it to switch`;   // the title: a narrow head cuts the text
    const aktuell = typVon(zustand.plaetze, platz);
    const grabKey = $('[data-platz-grab]', k);   // nothing to take from an empty place; a track deck has its key beside BEAT (its head has no room left)
    if (grabKey) grabKey.hidden = !offen || aktuell === 'leer' || aktuell === 'track';
    for (const b of $$('[data-platz-typ]', k)) {
      const typ = b.dataset.platzTyp, an = offen && typ === aktuell;
      // an input is heard the moment it sits on the strip: it needs a closed one, also where a SEQ deck or a machine would be parked
      const bereit = typ === 'input' ? s.still : frei;
      b.classList.toggle('an', an);
      b.setAttribute('aria-pressed', String(an));
      b.disabled = !offen || (!an && (!erlaubt(zustand.plaetze, platz, typ) || !bereit));
      const wort = PLATZ_WORT[typ] ?? typ;
      b.title = !offen ? 'Open the live set first' : an ? (typ === 'input' ? `Choose the device of place ${platzWort(platz)}` : `Place ${platzWort(platz)} shows ${wort}`)
        : !erlaubt(zustand.plaetze, platz, typ) ? `${wort} is already shown in another place`
        : !bereit ? `Not silent: ${s.text}` : `Show ${wort} here`;
    }
    zeigeS8Marke(k, platz);
  }
}
// The library's load buttons and the deck export load through /loopdeck/laden; only the busy state of the imports is shown here
function zeigeLoopsSperre() {
  zeichneZielKnoepfe();   // the loop row buttons name their cell and follow the stand (loopdeck/target_knoepfe.js)
  for (const n of DECKS) zeigeExport(n);
}
// The LOAD buttons exist for four decks; only a deck whose place N is a Track place can be loaded: disabled with a hint, not hidden
export const hinweisTrack = (platz) => `LOAD is off: switch place ${platzWort(platz)} to TRACK`;
function zeigeLadeSperre() {
  for (const b of $$('button.laden[data-deck]')) {
    const platz = platzVonPlayer(Number(b.dataset.deck)), da = typVon(zustand.plaetze, platz) === 'track';
    b.disabled = !da;
    b.title = da ? '' : hinweisTrack(platz);
  }
}
let plaetzeFrist = 0;
// The live project is read apart from /lage: when it arrives or changes, the heads are drawn again.
export function zeigePlaetzeSpaeter() { if (!plaetzeFrist) plaetzeFrist = requestAnimationFrame(() => { plaetzeFrist = 0; zeigePlaetze(); }); }

// ---------- switching ----------
async function wechsle(platz, typ, input) {
  if (!zustand.plaetze || (typ === typVon(zustand.plaetze, platz) && (typ !== 'input' || zustand.plaetze[platz - 1].device === input?.device))) return;
  const s = still(zustand.plaetze, platz, zustand.regler);
  if (!s.still && (typ === 'input' || !parkt(platz))) { melde(`Place ${platzWort(platz)}: not silent, ${s.text}`, true); zeigePlaetze(); return; }
  let r;
  try {
    const a = await fetch('/plaetze', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(wechselKoerper(platz, typ, input)) });
    r = { ok: a.ok, j: await a.json().catch(() => ({})) };
  } catch (e) { r = { ok: false, j: { text: `page server unreachable: ${e.message}` } }; }
  if (!r.ok) { melde(`Place ${platzWort(platz)}: ${r.j.text ?? r.j.fehler ?? 'refused'}`, true); zeigePlaetze(); return; }   // no optimistic head: the server said no
  await holeLage();   // the head follows the next /lage, not the answer
}
// A new machine or box needs an EMPTY or TRACK place. SEQ, LOOPS, STRUDEL and STEMS are switched away first, as the EMPTY key would do (wechsle; whether it
// worked is read from the places after its /lage); the returned zurueck() brings that group back by its id when the server then refuses the machine.
// A machine on the place is not switched away here: the write carries `ersetzen`, so the server swaps old for new in ONE undo step and a refusal leaves
// the old machine as it was (no undo of ours, nothing to bring back).
async function machePlatzFrei(platz) {
  const typ = typVon(zustand.plaetze, platz), gruppe = gruppeVon(zustand.plaetze, platz);
  if (typ === 'leer' || typ === 'track') return { ok: true, zurueck: null };
  if (typ === 'maschine') return { ok: true, zurueck: null, ersetzen: true };
  const input = typ === 'input' ? { device: zustand.plaetze[platz - 1].device, pair: zustand.plaetze[platz - 1].pair } : null;
  await wechsle(platz, 'leer');
  if (typVon(zustand.plaetze, platz) !== 'leer') return { ok: false };
  const koerper = { ...wechselKoerper(platz, typ, input), ...(gruppe ? { gruppe_id: gruppe } : {}), restore: true };   // the old content back: no new content, its GAIN stays
  return { ok: true, zurueck: () => fetch('/plaetze', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(koerper) }).catch(() => undefined) };
}
export function bindePlaetze() {
  bindeTypMenue(document);
  setzeBankHaken(wendePlaetzeAn);   // a bank switch lays the bodies out again (attributes and columns only)
  const oeffnen = $('#live-zu [data-live-oeffnen]');
  oeffnen?.addEventListener('click', async () => {
    if (!oeffnenHaken || oeffnen.disabled) return;
    oeffnen.disabled = true;
    try { await oeffnenHaken(); } finally { oeffnen.disabled = false; }   // a refusal was reported by the opener; the banner stays and nothing is sent again
  });
  for (const k of $$('.platzkopf')) {
    const platz = Number(k.dataset.platzKopf);
    for (const b of $$('[data-platz-typ]', k)) b.addEventListener('click', () => {
      if (b.disabled) return;
      // MACHINE opens the choice (RB-338, TAKT-16, parked machines, boxes) instead of switching, on a machine place too: that is how a place
      // changes from one machine to another (the old one goes with its tracks, a box keeps its patterns)
      if (b.dataset.platzTyp === 'maschine') { schliesseEingangsWahl(); oeffneWahl(b, platz, holeLage, () => machePlatzFrei(platz)); return; }
      schliesseWahl();
      // INPUT opens the devices by name, on an input place too: that is how a place changes to another device
      if (b.dataset.platzTyp === 'input') { oeffneEingangsWahl(b, platz, (input) => wechsle(platz, 'input', input)); return; }
      schliesseEingangsWahl();
      wechsle(platz, b.dataset.platzTyp);
    });
  }
  for (const k of $$('.platzkopf')) {   // MINI in the head, or a double click on the head text, folds a Track place
    const platz = Number(k.dataset.platzKopf);
    const falte = () => {
      if (typVon(zustand.plaetze, platz) !== 'track') return;
      platzMini = umschalten(platzMini, platz);
      speichereMini(speicherOderNull(), platzMini);
      zeigeMini();
    };
    $('[data-platz-grab]', k)?.addEventListener('click', (e) => openGrabMenu(e.currentTarget, platz));
    $('[data-platz-mini]', k)?.addEventListener('click', falte);
    $('[data-platz-text]', k)?.addEventListener('dblclick', falte);
  }
  wendePlaetzeAn();   // nothing placed yet: every node hides until /lage answers
  holeLage();
}
