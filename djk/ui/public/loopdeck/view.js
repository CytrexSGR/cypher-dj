// Loop player view (plan loop deck P2, changed over to the one player by plan L-P5): draws the player with its tracks into `.loopdeck[data-player]` of the
// player band. State comes from GET /loopdeck/stand (`player`; read when the view shows, on every 'proj' event and after an own change) and from the SSE
// event { a: 'loopdeck', f: { track, lauf } } (run state of one track). The nodes are built once and only updated afterwards, so focus and drags survive a
// redraw. Head row (name, grid, record lengths, STOP ALL, CLEAR, set menu, STRIP, large view), one column per track, the scene column at the right.
import { $$, el, melde } from '../page_state.js';
import { pultPlaceIds, pultFixedPlaces } from '../pult.js';
import { bestaetige } from '../dock/bestaetigen.js';
import { leereWellen, starteTakt } from '../session/waves.js';
import { baueSpalte } from '../session/spalte.js';
import { cueTaste, cueZellen } from '../cue.js';
import { KERN, kernAusX, kernZuX } from '../curves.js';
import { knopf, EQ_OPT, SEND_OPT, EQ_BAENDER, FX_EINHEITEN } from '../session/strip.js';
import { markDoor } from '../face/wet_door.js';
import { zeigeColorName } from '../color_kinds.js';
import { baueMenue } from './menue.js';
import { openBeatMenu, openNotesMenu } from '../drum_pattern.js';
import { openGrabMenu } from '../grab.js';
import { baueSetMenue } from './sets.js';
import { schreibeZelle } from './drag.js';
import { baueEffektFach, ladeEffekte, zuruecksetzenEffekte } from './effect.js';
import { HAELFTE, PADS, baueRiserLeiste } from './riser.js';
import { drawRecordLengths } from '../record_lengths.js';
import { RASTER, SPUREN, ZELLEN, beatJetzt, playerAnsicht, laufEreignis, ladeMeldung, ladeZiel, neueUhr, spurFarbe, uhrMelde, zielLang } from './model.js';
import { inHand } from '../slider_hand.js';

const jetzt = () => performance.now();
const stand = { player: null, geladen: false };
const uhr = neueUhr();
let ansicht = null;           // the built view: { wurzel, spuren: [...], ziel: { track, zelle } | null, ... }
const hoerer = new Set();     // called after every change of the stand or of the load target (the export keys redraw themselves)
let ladend = false, nochmal = false, veraltet = false, schleifeAb = null;   // schleifeAb: unsubscribes from the shared animation loop (waves.js)
let standAngefragt = false;    // the stand was asked for once (an export key asks when the player view does not show)
const exportLaeuft = new Set();   // sources with an export request in flight
// The live container belongs to live_view.js (which imports this module): it registers how to read "is it open" and how to open it (with its own
// confirmation). Without it (tests of this view alone) the container counts as closed and opening fails.
const haken = { liveOffen: () => false, oeffneLive: async () => ({ ok: false }), frage: (t) => bestaetige(t, { ok: 'OK' }) };
export function setzeLiveHaken(h) { Object.assign(haken, h); }
// The large view of the player (gross.js, the pop-up) registers how to open it: the head button and a double click on the name call it.
let grossHaken = null;
export function setzeGrossHaken(f) { grossHaken = typeof f === 'function' ? f : null; }
const GROSS_TITEL = 'Open the loop player large: cells, strips and the clip editor';
// Reasons the page words itself when the server sends none (the server's `text` wins).
const GRUND_TEXTE = { zelle_laedt: 'That cell is still loading.', nichts_gespielt: 'Nothing played on that track yet.', kein_platz: 'No room for another effect stage or return.', graph_unbekannt: 'That effect cannot be used on a loop player track.', nur_loop: 'A one-shot has no slices to jump to.' };
export const FRAGE_PROJEKT = 'Opening the live container closes the open project. Continue?';

// ---------- requests ----------
// Every write of this view goes through here. `projekt_offen` (a project other than the live container is open, the server never closes one by
// itself): ask once; on Yes open the live container the page's usual way and repeat the call once; on No nothing more happens.
async function senden(weg, daten, { wiederholt = false, leise = [] } = {}) {
  try {
    const r = await fetch(weg, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(daten) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 409 && j.grund === 'projekt_offen' && !wiederholt) {
      if (!(await haken.frage(FRAGE_PROJEKT))) return { ok: false, j, abgelehnt: true };
      const o = await haken.oeffneLive();
      if (!o?.ok) return { ok: false, j, abgelehnt: true };
      return senden(weg, daten, { wiederholt: true });
    }
    if (!r.ok || j.ok === false) { if (leise.includes(j.grund)) return { ok: false, j }; melde(`Loop player: ${j.text ?? GRUND_TEXTE[j.grund] ?? j.grund ?? `refused (${r.status})`}`, true); return { ok: false, j }; }
    return { ok: true, j };
  } catch (e) { melde(`Loop player: page server unreachable: ${e.message}`, true); return { ok: false, j: {} }; }
}
// Continuous controls (slider, knob): one request in flight per control, the latest value follows it.
const fluege = new Map();
function schickeLetzten(schluessel, weg, daten) {
  const f = fluege.get(schluessel) ?? { laeuft: false, spaeter: null };
  fluege.set(schluessel, f);
  if (f.laeuft) { f.spaeter = daten; return; }
  f.laeuft = true;
  senden(weg, daten).finally(() => {
    f.laeuft = false;
    if (f.spaeter) { const d = f.spaeter; f.spaeter = null; schickeLetzten(schluessel, weg, d); }
  });
}

// null / undefined / '' are no number (Number(null) would be 0: a clock at beat 0 that never was)
const zahl = (x) => (x === null || x === undefined || x === '' ? NaN : Number(x));
export async function ladeStand() {
  standAngefragt = true;
  if (ladend) { nochmal = true; return; }
  ladend = true;
  try {
    do {
      nochmal = false; veraltet = false;
      try {
        const r = await fetch('/loopdeck/stand');
        if (r.ok) {
          const j = await r.json();
          stand.player = j.player ?? null; stand.geladen = true;
          uhrMelde(uhr, zahl(j.beat), zahl(j.bpm), jetzt());
        }
      } catch { /* the next event or redraw reads again */ }
      zeichneAlle();
      meldeExport();
      if (stand.player) for (const r of ansicht?.riser ?? []) r.aktualisiere();   // a RISER bar shows when its tracks hold riser pads
    } while (nochmal);
  } finally { ladend = false; }
}

// ---------- building ----------
// ---------- strip row: HI MID LOW, COLOR HALL DLY knobs and the keys 1 2 3 per lane (M and the fader sit on the lane's foot) ----------
export const STRIP_VORGABE = false;   // collapsed by default: measured at 1920 x 1080 with the dock open, the place is 765 x 302 px and each of the 8 cell rows
                                      // is 17 px; a 28 px strip would push them under the 14 px minimum. The STRIP toggle shows it. Flip here if the place grows.
const COLOR_TITEL = 'COLOR: the effect chosen at the main mixer (FILTER: low-pass left, high-pass right); centre is dry (double click: centre)';
const STRIP_SCHLUESSEL = 'loopplayer.strip';
function leseStrip() {
  try { const w = globalThis.localStorage?.getItem(STRIP_SCHLUESSEL); if (w === '1') return true; if (w === '0') return false; } catch { /* storage blocked: the default */ }
  return STRIP_VORGABE;
}
function schreibeStrip(an) { try { globalThis.localStorage?.setItem(STRIP_SCHLUESSEL, an ? '1' : '0'); } catch { /* storage blocked: not remembered */ } }
const spurStand = (s) => stand.player?.tracks?.[s] ?? null;

function baueStrip(s) {
  const strip = el('div', 'ld-strip'), baender = {}, sends = {};
  const einheit = (klasse, k, text) => { const e = el('div', `ld-einheit ${klasse}`); const n = el('span', 'ld-sendname', text); e.append(k.knoten, n); strip.append(e); return n; };
  for (const [band, text] of EQ_BAENDER) {
    const k = knopf(0, (db) => {
      const sp = spurStand(s);
      const loese = !!sp?.kill?.[band];   // a killed band shows its knob fully left; turning it takes the kill off in the same request
      if (sp) { sp.eq = { ...(sp.eq ?? {}), [band]: db }; if (loese) sp.kill = { ...sp.kill, [band]: false }; }
      schickeLetzten(`eq/${s}/${band}`, '/loopdeck/spur', { track: s + 1, eq: { [band]: db }, ...(loese ? { kill: { [band]: false } } : {}) });
    }, { ...EQ_OPT, klasse: 'knopf ld-mini', label: `${text} EQ`, titel: `${text}: band gain in dB, fully left is off (double click: 0 dB)` });
    einheit('ld-band-einheit', k, text); baender[band] = { knopf: k };
  }
  // COLOR is the track's `filter` (-1..+1, centre = dry); its label names the art chosen at the main mixer
  const color = knopf(0, (v) => {
    const sp = spurStand(s); if (sp) sp.filter = v;
    schickeLetzten(`filter/${s}`, '/loopdeck/spur', { track: s + 1, filter: v });
  }, { klasse: 'knopf ld-mini', label: 'COLOR', titel: COLOR_TITEL });
  const colorName = einheit('ld-color', color, 'COLOR'); colorName.dataset.colorname = '1'; zeigeColorName(colorName);
  for (const [art, text] of [['hall', 'HALL'], ['delay', 'DLY']]) {
    const k = knopf(-200, (db) => {
      const sp = spurStand(s); if (sp) sp.send = { ...(sp.send ?? {}), [art]: db };
      schickeLetzten(`send/${s}/${art}`, '/loopdeck/spur', { track: s + 1, send: { [art]: db } });
    }, { ...SEND_OPT, klasse: 'knopf ld-mini', label: `${text} send`, titel: `${text} send in dB (double click: off)` });
    const sendName = einheit('ld-send', k, text); markDoor(sendName, art, 'loopdeck'); sendName.parentElement.dataset.send = art; sends[art] = k;
  }
  // keys 1 2 3: Beat FX 1, Beat FX 2 and FX3 (Remix) of this track, lit = assigned (the look of the 1 2 3 keys of a mixer channel)
  const fxTasten = {}, fxReihe = el('div', 'ld-fxreihe');
  for (const u of FX_EINHEITEN) {
    const b = el('button', 'ld-fxtaste tb tb-klein tb-fx', u); b.type = 'button'; b.dataset.einheit = u; b.setAttribute('aria-pressed', 'false');
    b.title = `Assign this track to ${u === '3' ? 'FX3 (Remix)' : `Beat FX ${u}`}`;
    b.addEventListener('click', () => {
      const sp = spurStand(s);
      const alt = !!sp?.fx?.[u], neu = !alt;
      if (sp) sp.fx = { ...(sp.fx ?? {}), [u]: neu };
      zeichneSpieler();
      senden('/loopdeck/spur', { track: s + 1, fx: { [u]: neu } }).then((r) => {
        if (!r.ok && sp && !!sp.fx?.[u] === neu) { sp.fx = { ...sp.fx, [u]: alt }; zeichneSpieler(); }
      });
    });
    fxReihe.append(b); fxTasten[u] = b;
  }
  strip.append(fxReihe);
  // the effect slot of the track (second line of the strip row): menu and on/off key, see effect.js
  const effekt = baueEffektFach({
    effekt: () => spurStand(s)?.effekt ?? null,
    setze: (slot) => { const sp = spurStand(s); if (sp) sp.effekt = slot; zeichneSpieler(); },
    sende: (daten) => senden('/loopdeck/effekt', { track: s + 1, ...daten }),
  });
  strip.append(effekt.knoten);
  return { strip, baender, sends, color, colorName, fxTasten, effekt };
}

function baueSpur(s) {
  const spur = el('div', 'ld-spur');
  spur.style.setProperty('--farbe', spurFarbe(s + 1));
  // the column and cell component (session/spalte.js, shared with the pop-up), compact: head, now-playing strip, eight cells, stop; the strip row goes into its zug-slot
  const spalte = baueSpalte(spur, {
    variante: 'kompakt',
    beiStart: (zelle) => klickZelle(s, zelle),   // a filled cell launches
    beiWahl: (zelle) => klickZelle(s, zelle, true),    // the name of a filled cell or an empty cell is selected as load target (a second click lets go)
    vorhoeren: cueZellen(s + 1),
    beiStopp: () => senden('/loopdeck/stopp', { track: s + 1 }),
    beiAblegen: (zelle, inhalt) => ablegen(s + 1, zelle, inhalt),
    beiWelleKlick: (anteil) => klickWelle(s, anteil),
    beiMenue: (zelle, anker) => oeffneZellmenue(s, zelle, anker),
    beiZiehen: (zelle, e) => schreibeZelle(e, { track: s + 1, zelle }),
  });
  const fuss = el('div', 'ld-fuss');
  const mute = el('button', 'ld-mute tb tb-mute tb-klein', 'M'); mute.type = 'button'; mute.title = 'Mute'; mute.setAttribute('aria-pressed', 'false');
  const fader = el('input', 'live-regler ld-fader'); fader.type = 'range'; fader.setAttribute('type', 'range'); fader.min = '-60'; fader.max = '6'; fader.step = '0.5'; fader.value = '0'; fader.title = 'Track volume (dB)';
  mute.addEventListener('click', () => {
    const sp = spurStand(s);
    const alt = sp?.mute ?? false, neu = !alt;
    if (sp) sp.mute = neu;
    zeichneSpieler();
    senden('/loopdeck/spur', { track: s + 1, mute: neu }).then((r) => { if (!r.ok && sp && sp.mute === neu) { sp.mute = alt; zeichneSpieler(); } });
  });
  fader.addEventListener('input', () => {
    const v = Number(fader.value), sp = spurStand(s);
    if (sp) sp.fader_db = v;
    schickeLetzten(`fader/${s}`, '/loopdeck/spur', { track: s + 1, fader_db: v });
  });
  fuss.append(mute, fader);   // COLOR lives in the STRIP row only
  const kz = baueStrip(s);
  spur.querySelector('.zug-slot').append(kz.strip);
  spur.append(fuss);
  return { spur, spalte, mute, fader, strip: kz };
}

function bauePlayer(wurzel) {
  wurzel.classList.add('loopdeck-bau');
  const kopf = el('div', 'ld-kopfzeile');
  const name = el('span', 'ld-deckname', 'LOOP PLAYER');
  const raster = el('span', 'ld-raster'); raster.setAttribute('role', 'group'); raster.setAttribute('aria-label', 'Launch grid');
  const rasterKnoepfe = RASTER.map(([wert, text]) => {
    const b = el('button', 'ld-r tb tb-klein', text); b.type = 'button'; b.dataset.raster = wert; b.title = `Launch on the next grid point: ${text}`;
    b.addEventListener('click', () => {
      const d = stand.player, alt = d?.raster;
      if (d) { d.raster = wert; zeichneSpieler(); }
      senden('/loopdeck/raster', { raster: wert }).then((r) => { if (!r.ok && d && d.raster === wert) { d.raster = alt; zeichneSpieler(); } });
    });
    raster.append(b); return b;
  });
  const stopAlle = el('button', 'ld-stopall tb tb-stop', 'STOP ALL'); stopAlle.type = 'button'; stopAlle.title = 'Stop every track on the next grid point';
  stopAlle.addEventListener('click', () => senden('/loopdeck/stopp', {}));
  const set = el('button', 'ld-set tb', 'SET'); set.type = 'button'; set.title = 'Set menu'; set.setAttribute('aria-haspopup', 'true');
  const menue = el('div', 'ld-setmenu'); menue.hidden = true;
  const schliesseSet = () => { menue.hidden = true; set.classList.remove('an'); };
  const setMenue = baueSetMenue(menue, {
    schliesse: schliesseSet, frage: (t) => haken.frage(t), liste: holeSets,
    belegt: () => (stand.player?.tracks ?? []).flatMap((t, i) => (t.zellen?.some(Boolean) ? [i + 1] : [])),
    speichern: (n) => speichereSet(n), laden: (n) => ladeSet(n), leeren: () => leerePlayer(),
  });
  set.addEventListener('click', () => { menue.hidden = !menue.hidden; set.classList.toggle('an', !menue.hidden); if (!menue.hidden) setMenue.zuruecksetzen(); });
  // without an open live project: one line and the way to open it, nothing else
  const zu = el('div', 'ld-zu'); zu.hidden = true;
  const hinweis = el('span', 'ld-hinweis', 'The live set is not open: the loop player needs it.');
  const oeffnen = el('button', 'ld-oeffnen tb', 'OPEN LIVE SET'); oeffnen.type = 'button';
  oeffnen.addEventListener('click', async () => { const o = await haken.oeffneLive(); if (o?.ok) await ladeStand(); });
  zu.append(hinweis, oeffnen);
  const stripTaste = el('button', 'ld-strip-taste tb', 'STRIP'); stripTaste.type = 'button'; stripTaste.title = 'Show or hide the track strip row (EQ, COLOR, sends, FX 1 2 3)';
  const setzeStrip = (an) => { wurzel.classList.toggle('mit-strip', an); stripTaste.classList.toggle('an', an); stripTaste.setAttribute('aria-pressed', String(an)); };
  setzeStrip(leseStrip());
  stripTaste.addEventListener('click', () => { const an = !wurzel.classList.contains('mit-strip'); setzeStrip(an); schreibeStrip(an); });
  const leeren = el('button', 'ld-clear tb tb-gefahr', '✕ CLEAR'); leeren.type = 'button'; leeren.disabled = true;
  leeren.title = 'Select a filled cell (click its name), then clear it. Delete or Backspace does the same.';
  leeren.addEventListener('click', () => loescheZelle());
  const gross = el('button', 'ld-gross tb', '⤢'); gross.type = 'button'; gross.title = GROSS_TITEL;
  gross.addEventListener('click', () => grossHaken?.(gross));
  name.addEventListener('dblclick', () => grossHaken?.(gross));
  name.title = GROSS_TITEL;
  const laengen = el('span', 'ld-laengen'); laengen.dataset.recLengths = '1';
  const fenster = el('button', 'platzfenster-auf tb', 'WINDOW ↗'); fenster.type = 'button'; fenster.title = 'Open the loop player in its own window';
  fenster.dataset.platzFenster = pultPlaceIds[pultFixedPlaces[0] - 1];
  const grabTaste = el('button', 'ld-grab tb', 'GRAB'); grabTaste.type = 'button';   // the loop player as a break track (grab.js)
  grabTaste.title = 'Grab 1, 2 or 4 bars of the loop player as a break track in a groove box';
  grabTaste.addEventListener('click', () => openGrabMenu(grabTaste, pultFixedPlaces[0]));
  kopf.append(name, raster, laengen, cueTaste('loop'), grabTaste, stopAlle, leeren, set, stripTaste, fenster, gross);
  const rumpf = el('div', 'ld-rumpf');
  // the scene column has the row template of a track (head, strip, cell rows, stop, [strip row], foot): its buttons sit exactly beside the cell rows
  const szenen = el('div', 'ld-szenen'), szenenZeilen = el('div', 'ld-szenenzeilen');
  szenenZeilen.style.setProperty('--zellen', String(ZELLEN));   // the same row template as the cells beside it
  for (let z = 1; z <= ZELLEN; z++) {
    const b = el('button', 'ld-szene tb tb-klein', String(z)); b.type = 'button'; b.dataset.zeile = String(z); b.title = `Launch row ${z} of all tracks`;
    b.addEventListener('click', () => senden('/loopdeck/szene', { zeile: z }));
    szenenZeilen.append(b);
  }
  szenen.append(el('span', 'ld-szenenluecke ld-szenenkopf', 'SCENE'), el('span', 'ld-szenenluecke ld-szenenwelle'), szenenZeilen, el('span', 'ld-szenenluecke'), el('span', 'ld-szenenluecke ld-szenenstrip'), el('span', 'ld-szenenluecke ld-szenenfuss'));
  const spurenKnoten = el('div', 'ld-spuren');
  spurenKnoten.style.setProperty('--spuren', String(SPUREN));
  const spuren = Array.from({ length: SPUREN }, (_, s) => { const x = baueSpur(s); spurenKnoten.append(x.spur); return x; });
  rumpf.append(spurenKnoten, szenen);
  // cells have a smallest height: when the player is lower, the rows scroll (all tracks and the scene column together) instead of lying under STOP
  let gleiche = false;
  rumpf.addEventListener('scroll', (e) => {
    if (gleiche || !(e.target instanceof Element) || !e.target.matches('.zellen, .ld-szenenzeilen')) return;
    gleiche = true;
    for (const z of rumpf.querySelectorAll('.zellen, .ld-szenenzeilen')) if (z !== e.target) z.scrollTop = e.target.scrollTop;
    gleiche = false;
    markiereSchnitt();
  }, true);
  // cut hint (UI check M1): `ld-schnitt` on the body while rows lie below the visible area; the CSS fades the lower edge of the rows
  const markiereSchnitt = () => {
    const z = rumpf.querySelector('.zellen');
    rumpf.classList.toggle('ld-schnitt', !!z && z.scrollHeight > z.clientHeight + 2 && z.scrollTop + z.clientHeight < z.scrollHeight - 2);
  };
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { markiereSchnitt(); zeigeSpielende(); }).observe(rumpf);
  const zellmenue = baueMenue((koerper) => { const m = zellmenue.ctx; if (m) zelleAendern(m, koerper); },
    (anker) => { const m = zellmenue.ctx; if (m && anker) openBeatMenu(anker, { loop_track: m.track, cell: m.zelle }); },
      (anker) => { const m = zellmenue.ctx; if (m && anker) openNotesMenu(anker, { loop_track: m.track, cell: m.zelle }); });
  zellmenue.ctx = null;
  // one RISER bar per half of the player (riser.js): the word cell of pad p is row ((p - 1) mod 8) + 1 of track ceil(p / 8) of the half
  const riser = Array.from({ length: SPUREN / HAELFTE }, (_, h) => {
    const erste = h * HAELFTE + 1;
    return baueRiserLeiste(erste, { senden, zelle: (pad) => (pad >= 1 && pad <= PADS
      ? spuren[erste - 1 + Math.ceil(pad / ZELLEN) - 1]?.spur.querySelector(`.zelle[data-zelle="${((pad - 1) % ZELLEN) + 1}"]`) ?? null : null) });
  });
  wurzel.append(kopf, menue, ...riser.map((r) => r.knoten), zu, rumpf, zellmenue.knoten);
  drawRecordLengths();
  return { wurzel, name, rasterKnoepfe, zu, leeren, menue, zellmenue, spuren, riser, rumpf, ziel: null, zielLeer: true, gezeigt: '' };
}

// ---------- actions ----------
// A click in the strip jumps the track to the slice under the pointer (the playing cell, else the last one that played; the server decides).
// A one-shot has no slices: nothing is posted. Without any cell known the server answers nichts_gespielt, which the page shows.
function klickWelle(s, anteil) {
  const sp = spurStand(s);
  const n = sp?.lauf?.zelle ?? sp?.lauf?.zuletzt ?? null;
  if (n !== null && sp?.zellen?.[n - 1]?.art === 'einmal') return;
  const slice = Math.min(8, Math.max(1, Math.floor(anteil * 8) + 1));
  senden('/loopdeck/sprung', { track: s + 1, slice });
}
function klickZelle(s, zelle, waehlen = false) {
  const sp = spurStand(s), belegt = !!sp?.zellen?.[zelle - 1];
  if (belegt && !waehlen) { senden('/loopdeck/start', { track: s + 1, zelle }); return; }
  const a = ansicht;
  if (!a) return;
  if (a.ziel && a.ziel.track === s + 1 && a.ziel.zelle === zelle) a.ziel = null;   // the selected cell clicked again: let go
  else { a.ziel = { track: s + 1, zelle }; a.zielLeer = !belegt; }   // ONE load target in all: an occupied cell too (LOAD then replaces it, or swaps when it plays)
  zeichneSpieler();
  meldeExport();
}
// Drop on a cell: a library row / module entry loads into it, a cell of any track moves into it. The target changes only after the server said ok
// (the stand is read again); a drop on the cell the drag started from does nothing and posts nothing.
let ablageLaeuft = false;
async function ablegen(track, zelle, inhalt) {
  if (ablageLaeuft) return;
  if (inhalt.art === 'zelle') {
    const von = inhalt.von;
    if (von.track === track && von.zelle === zelle) return;
    ablageLaeuft = true;
    try {
      const r = await senden('/loopdeck/bewegen', { von, nach: { track, zelle } });
      if (!r.ok) return;
      melde(`Moved to ${zielLang({ track, zelle })}`);
      await ladeStand();
    } finally { ablageLaeuft = false; }
    return;
  }
  ablageLaeuft = true;
  try { await ladeInZelle(track, zelle, inhalt.quelle); } finally { ablageLaeuft = false; }
}
async function ladeInZelle(track, zelle, quelle) {
  const r = await senden('/loopdeck/laden', { track, zelle, quelle });
  if (!r.ok) return false;
  melde(`Loaded into ${zielLang({ track: r.j.track ?? track, zelle: r.j.zelle ?? zelle })}`);
  await ladeStand();
  return true;
}

// ---------- sets ----------
async function holeSets() {
  try {
    const r = await fetch('/loopsets');
    if (!r.ok) return null;
    const j = await r.json();
    return Array.isArray(j.sets) ? j.sets : null;
  } catch { return null; }
}
async function speichereSet(name) {
  const r = await senden('/loopset/speichern', { name });
  if (r.ok) melde(`Set "${name}" saved from the loop player`);
  return r.ok;
}
async function ladeSet(name) {
  const r = await senden('/loopset/laden', { name });
  if (!r.ok) return false;
  // tracks that sound keep their mixer (the server's `mixer_kept`): said in one short line
  const behalten = Array.isArray(r.j.mixer_kept) && r.j.mixer_kept.length ? `. Track${r.j.mixer_kept.length > 1 ? 's' : ''} ${r.j.mixer_kept.join(', ')} kept the mixer (playing)` : '';
  melde(`Set "${name}" loaded into the loop player${behalten}`);
  await ladeStand();
  return true;
}
async function leerePlayer() {
  const r = await senden('/loopdeck/leeren', {});
  if (!r.ok) return false;
  melde('Loop player cleared');
  await ladeStand();
  return true;
}

// The launch grid of the player (the large view shows the same value); null before the stand is read.
export const playerRaster = () => stand.player?.raster ?? null;
// The chosen target cell ({ track, zelle }) or null: the one cell the owner clicked in the player.
export const zielWahl = () => (ansicht?.ziel ? { ...ansicht.ziel } : null);
// The export keys and the library buttons share this one target: the selected cell, else nothing (the server takes the first empty cell).
export const exportZiel = () => zielWahl() ?? { track: null, zelle: null };
export function beiExportAenderung(f) { hoerer.add(f); }
function meldeExport() { for (const f of hoerer) f(); }
// Click again or Esc: let go of the target (the first empty cell of the player is the target again).
export function loeseZiel() {
  if (!ansicht?.ziel) return false;
  ansicht.ziel = null; zeichneSpieler(); meldeExport();
  return true;
}
// What the one target is right now, and what LOAD does there (model.js ladeZiel): from the stand as the page holds it.
export const aktuellesZiel = () => ladeZiel(stand.player, zielWahl());
export function escTaste(e) {
  if (e.key !== 'Escape' || e.defaultPrevented || inFeld(e) || !zielWahl()) return false;
  loeseZiel(); e.stopPropagation?.();   // the first Esc only lets go of the target (a second one closes the drawer)
  return true;
}
if (typeof document !== 'undefined') document.addEventListener?.('keydown', escTaste, true);
// Loads `quelle` ({ sha } | { loop } ...) into the cell `ziel` ({ track, zelle }); always sent, so the target line says what happens.
// Without `ziel` (the MODULES tab): the selected cell, else the server picks the first empty one.
export async function ladeInPlayer(quelle, ziel = null, art = 'laden') {
  const z = ziel ?? zielWahl();
  const r = await senden('/loopdeck/laden', z ? { track: z.track, zelle: z.zelle, quelle } : { quelle });
  if (!r.ok) return false;
  if (ansicht) ansicht.ziel = null;
  melde(ladeMeldung(art, { track: z?.track ?? r.j.track ?? '?', zelle: z?.zelle ?? r.j.zelle ?? '?' }));
  await ladeStand();
  return true;
}

// Hot swap from the library: POST /loopdeck/tausch loads `quelle` into the cell that plays and restarts it on the grid at the phase the old audio has,
// without a gap. Returns true (done), false (refused, the reason is on the page) or 'still' (nothing plays there any more: say nothing, the caller replaces).
export async function tauscheSpur(ziel, quelle) {
  const r = await senden('/loopdeck/tausch', { track: ziel.track, quelle }, { leise: ['spur_still'] });
  if (!r.ok) return r.j?.grund === 'spur_still' ? 'still' : false;
  await ladeStand();
  return true;
}
// The stand as the page holds it (null: no live project or not read yet) and whether it was read at all.
export const standPlayer = () => stand.player;
export const standGeladen = () => stand.geladen;

// EXPORT of track deck `von`: the running loop goes into the first empty cell of the player. The server opens or creates
// the live container. `track` (the SEQ head's target key): into that track (cell: the selected one when it lies there, else the first empty one).
export const exportBusy = (von) => exportLaeuft.has(von);
// The stand is read once for the export keys even when the player view does not show (the target needs it).
export function sorgeFuerStand() { if (!standAngefragt) ladeStand(); }
export async function exportiereVonDeck(von, track = null) {
  return schickeExport(von, { von_deck: von }, track, () => 'Loop exported');
}
// SEQ place -> loop player: the same request with the deck rendered offline as the source (POST /loopdeck/laden { quelle: { von_seq } }).
// The busy key is `seq<platz>`, apart from the track deck numbers.
export async function exportiereVonSeq(platz, track = null) {
  return schickeExport(`seq${platz}`, { von_seq: platz }, track, () => `SEQ ${pultPlaceIds[platz - 1] ?? platz} exported`);
}
async function schickeExport(schluessel, quelle, track, wort) {
  if (exportLaeuft.has(schluessel)) return false;   // one request per source: a double click does not fill two cells
  exportLaeuft.add(schluessel); meldeExport();
  try { return await sendeExport(quelle, track, wort); } finally { exportLaeuft.delete(schluessel); meldeExport(); }
}
async function sendeExport(quelle, track, wort) {
  const ziel = exportZiel();
  const koerper = { quelle };
  if (track !== null) { koerper.track = track; if (ziel.track === track) koerper.zelle = ziel.zelle; }
  const r = await senden('/loopdeck/laden', koerper);
  if (!r.ok) return false;
  if (ansicht) ansicht.ziel = null;
  // `hinweis` is the server's warning that the cell is not the plain loop asked for (a capped SEQ render): it is shown with the confirmation, in the error
  // style so it is not mistaken for a clean export.
  const hinweis = typeof r.j.hinweis === 'string' && r.j.hinweis ? `. ${r.j.hinweis}` : '';
  melde(`${wort()} to loop player, track ${r.j.track ?? koerper.track ?? '?'}, row ${r.j.zelle ?? '?'}${hinweis}`, hinweis !== '');
  await ladeStand();
  return true;
}

// ---------- clearing a cell ----------
// Takes the loop out of the selected cell (the cell menu's Clear: { leeren: true }, one undo step). The selection stays on the now empty
// cell, so the next load goes there. A cell that plays is cleared like any other: the server leaves the run as it is and the track shows
// "playing (cell cleared)" until it is stopped or another cell starts.
const zielZelle = () => { const z = ansicht?.ziel; return z ? stand.player?.tracks?.[z.track - 1]?.zellen?.[z.zelle - 1] ?? null : null; };
export async function loescheZelle() {
  const z = ansicht?.ziel ? { ...ansicht.ziel } : null;
  if (!z || !zielZelle()) return false;
  const r = await senden('/loopdeck/zelle', { track: z.track, zelle: z.zelle, leeren: true });
  if (!r.ok) return false;
  ansicht.zielLeer = true;
  melde(`Cleared ${zielLang(z)}`);
  await ladeStand();
  return true;
}
// Delete or Backspace clears the selected cell (not while the focus is in a field, and only while the person sees that selection: audit DJ-2). The listener
// sits on the document: another view hides the player by CSS (no offsetParent), and pop-ups and dialogs lie over it (the large player has a selection of
// its own). All of them are removed when they close.
const DARUEBER = '.ldg-overlay, .ma-overlay, .b-dialog-huelle, .hb-huelle, .w-frage-huelle';
const zielSichtbar = () => !!ansicht && sichtbar(ansicht.wurzel) && ansicht.wurzel.offsetParent !== null && !document.body?.querySelector?.(DARUEBER);
const inFeld = (e) => { const t = e?.target; const n = String(t?.tagName ?? '').toLowerCase(); return n === 'input' || n === 'textarea' || n === 'select' || t?.isContentEditable === true; };
export function loescheTaste(e) {
  if ((e.key !== 'Delete' && e.key !== 'Backspace') || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || inFeld(e) || !zielZelle() || !zielSichtbar()) return false;
  e.preventDefault?.();
  loescheZelle();
  return true;
}
if (typeof document !== 'undefined') document.addEventListener?.('keydown', loescheTaste);

// ---------- cell menu ----------
function oeffneZellmenue(s, zelle, anker) {
  const a = ansicht, z = spurStand(s)?.zellen?.[zelle - 1];
  if (!a || !z) return;   // an empty cell has no menu
  a.zellmenue.ctx = { track: s + 1, zelle };
  a.zellmenue.oeffne(z, anker);
}
async function zelleAendern(ctx, koerper) {
  const r = await senden('/loopdeck/zelle', { track: ctx.track, zelle: ctx.zelle, ...koerper });
  if (r.ok) await ladeStand();
}
if (typeof document !== 'undefined') {   // a click outside closes the open menu
  document.addEventListener?.('pointerdown', (e) => {
    if (ansicht?.zellmenue.istOffen() && !ansicht.zellmenue.knoten.contains(e.target)) ansicht.zellmenue.schliesse();
  });
}

// ---------- drawing ----------
function sichtbar(w) {
  for (let e = w; e; e = e.parentElement) if (e.hidden || e.classList?.contains('platz-aus')) return false;
  return true;
}
export function zeichneSpieler() {
  const a = ansicht;
  if (!a) return;
  const v = playerAnsicht(stand.player);
  const belegt = (z) => !!stand.player?.tracks?.[z.track - 1]?.zellen?.[z.zelle - 1];
  if (a.ziel && a.zielLeer && belegt(a.ziel)) a.ziel = null;   // an empty target got filled meanwhile (by someone else): not selected any more
  if (a.ziel && !stand.player) a.ziel = null;
  { const f = zielZelle();
    a.leeren.disabled = !f;
    a.leeren.title = f ? `Clear ${zielLang(a.ziel)} ("${f.name ?? ''}"); undo restores it. Delete or Backspace does the same.` : 'Select a filled cell (click its name), then clear it. Delete or Backspace does the same.'; }
  if (a.zellmenue.istOffen() && !belegt(a.zellmenue.ctx)) a.zellmenue.schliesse();
  const zu = stand.geladen && !v.da;   // no open live project: the band shows one line and OPEN LIVE SET
  a.zu.hidden = !zu;
  a.wurzel.classList.toggle('leer', zu);
  for (const b of a.rasterKnoepfe) { const an = b.dataset.raster === v.raster; b.classList.toggle('an', an); b.setAttribute('aria-pressed', String(an)); }
  v.spuren.forEach((s, k) => {
    const x = a.spuren[k];
    x.spur.className = `ld-spur${s.spielt ? ' spielt' : ''}${s.verwaist ? ' verwaist' : ''}${s.mute ? ' stumm' : ''}`;
    x.mute.classList.toggle('an', s.mute); x.mute.setAttribute('aria-pressed', String(s.mute));
    if (!inHand(x.fader)) x.fader.value = String(s.faderDb);
    const roh = spurStand(k);
    for (const art of ['hall', 'delay']) if (!x.strip.sends[art].gegriffen()) x.strip.sends[art].setze(Number(roh?.send?.[art] ?? -200));
    if (!x.strip.color.gegriffen()) x.strip.color.setze(s.filter);
    zeigeColorName(x.strip.colorName);
    for (const [band] of EQ_BAENDER) {
      const bd = x.strip.baender[band], gekillt = !!roh?.kill?.[band];
      if (!bd.knopf.gegriffen()) bd.knopf.setze(gekillt ? -200 : Number(roh?.eq?.[band] ?? 0));   // a killed band shows its knob fully left
    }
    x.strip.effekt.zeichne(roh?.effekt ?? null);
    for (const u of FX_EINHEITEN) { const t = x.strip.fxTasten[u], an = !!roh?.fx?.[u]; t.classList.toggle('an', an); t.setAttribute('aria-pressed', String(an)); }
    x.spalte.zeichne({ kurz: `L${k + 1}`, name: s.titel, zellen: roh?.zellen ?? [], lauf: s.lauf }, a.ziel && a.ziel.track === k + 1 ? a.ziel.zelle : null, uhr.bpm);
  });
  zeichnePositionen(jetzt());
  starteSchleife();
  zeigeSpielende();
}
export const zeichneAlle = () => zeichneSpieler();
// What plays is not scrolled away: when the set of playing and waiting rows changes while rows are cut off, the rows scroll to the first of them.
function zeigeSpielende() {
  const a = ansicht;
  const liste = a?.rumpf.querySelector('.zellen');
  if (!liste || !(liste.scrollHeight > liste.clientHeight + 2)) return;
  const zeilen = [...new Set(playerAnsicht(stand.player).spuren.flatMap((s) => s.zellen.filter((z) => z.zustand === 'spielt' || z.zustand === 'wartend').map((z) => z.nr)))].sort((x, y) => x - y);
  if (!zeilen.length) return;
  const hoehe = liste.scrollHeight / ZELLEN, oben = liste.scrollTop, unten = oben + liste.clientHeight;
  if ((zeilen[0] - 1) * hoehe >= oben - 1 && zeilen[zeilen.length - 1] * hoehe <= unten + 1) return;
  const ziel = Math.round((zeilen[0] - 1) * hoehe);
  for (const z of a.rumpf.querySelectorAll('.zellen, .ld-szenenzeilen')) z.scrollTop = ziel;
}

// Play position of every playing track (the head over the waveform and the progress edge of the lit cell).
export function zeichnePositionen(t) {
  const beat = beatJetzt(uhr, t);
  for (const x of ansicht?.spuren ?? []) x.spalte.position(beat, uhr.bpm);
}
const istAktiv = () => !!ansicht && playerAnsicht(stand.player).spuren.some((s) => s.spielt);
function starteSchleife() {
  if (schleifeAb || !istAktiv()) return;
  schleifeAb = starteTakt(() => {
    zeichnePositionen(jetzt());
    if (!istAktiv()) { schleifeAb?.(); schleifeAb = null; }
  });
}

// ---------- entry points ----------
// Called with every redraw of the places (live_view.js zeichneLive and slots_view.js wendePlaetzeAn): builds the nodes once,
// reads the stand when the view shows for the first time or a 'proj' event came while it was not shown.
export function zeigeLoopPlayer() {
  if (!ansicht) {
    const w = $$('.loopdeck[data-player]')[0];
    if (w) { ansicht = bauePlayer(w); zeichneSpieler(); }
  }
  const zeigt = !!ansicht && sichtbar(ansicht.wurzel);
  if (zeigt) ladeEffekte({ einmal: true });   // once: the list of effect graphs for the track menus (read again when a menu opens)
  if (zeigt && (!stand.geladen || veraltet)) { veraltet = false; ladeStand(); }
}
// The page's event stream (stream.js): the run state of one track, the project, the beat clock.
export function playerEreignis(a, f) {
  if (a === '/uhr') { uhrMelde(uhr, zahl(f.beat), zahl(f.bpm), jetzt()); return; }
  if (a === 'riser') { for (const r of ansicht?.riser ?? []) r.ereignis(f); return; }   // a render state of the riser pads changed
  if (a === 'loopdeck') { if (laufEreignis(stand.player, f)) { zeichneSpieler(); meldeExport(); } return; }   // the loop row buttons name the playing cell
  if (a === 'proj' || a === 'stand') {   // 'stand': the stream (re)connected, run states may have changed unseen
    if (hoerer.size > 0 || (ansicht && sichtbar(ansicht.wurzel))) ladeStand();   // library rows (hoerer) name the target from this stand too
    else veraltet = true;
  }
}
// For tests: forget everything built and read so far.
export function zuruecksetzen() {
  zuruecksetzenEffekte(); ansicht = null; stand.player = null; stand.geladen = false; leereWellen(); fluege.clear();
  ladend = false; nochmal = false; veraltet = false; schleifeAb?.(); schleifeAb = null; standAngefragt = false; exportLaeuft.clear(); Object.assign(uhr, neueUhr());
}
