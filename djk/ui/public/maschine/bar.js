// TAKT face of a machine, part 1: 16 trig keys over 8 pages, page dots, LEN and SPEED of the selected track's cell, the parameter page keys and the
// TRIG page (NOTE, VEL, LEN, PROB, COND, RETRIG). It edits the cell of the selected track (`ctx.spur()`, 1..16) in the edit pattern through
// bar_model.js and writes the WHOLE cell with POST /maschine/zelle (one gesture = one write). The drawing follows an edit at once (optimistic).
// GRID (S-FEIN): the step of the track's cell, 1/16 (default) or 1/32 (`schritt: 0.125`), next to LEN and SPEED. Switching keeps the TIME: the beats of notes and lock
// points stay, the steps double or halve (schritt_grid.js `verfeinere` / `vergroebere`); a switch that would lose or round something is locked with a title. A step is
// `schritt` beats everywhere in this file (trig beat = step * sb, LEN writes L * sb); a cell without `schritt` computes as it always did.
// Face API (see gross.js): baueTaktFace(slot, ctx) -> { zeichne(), schliesse(), gehalten() }. `gehalten()` = the held trig steps (absolute, sorted).
// Part 2: the SRC/FLTR/AMP/FX/MOD pages show the knobs, selectors and switches of the panel `takt-stimme` (no knob number or name in this file). A knob turn without a held
// trig sets the KIT of the cell (`regler.k<n>`), with held trigs a LOCK on those steps (a lane `geraet.k<n>`); either is written once at gesture end.
// Cutoff, Reso, Volume and Pan (k9, k10, k23, k24) lock through their latched partners k42..k45 as an offset. A knob turned without a held trig is
// also sent live (`ctx.live('k<n>', position)`). A knob shows the value that sounds (stand `werte`), else the kit.
// UNDO / REDO (pattern_history.js, `ctx.verlauf` of the housing, else its own): every hand edit of the pattern (trigs, trig fields, locks, euclid, LEN, SPEED)
// keeps the cell before it; a kit knob does not, and UNDO leaves the kit as the hand left it. API: `zurueck()`, `vor()`, `kann(aktion)`, `merkeMuster(slot,
// aktion)` (the housing: COPY / CLEAR of a pattern of the selected track keep that cell; returns what takes the answer of the request).
import { el } from '../page_state.js';
import { baueLaengenWahl, zeigeLaenge, gewaehlteLaenge } from './length_choice.js';
import { knopf } from '../session/strip.js';
import { wertText, parameterVon } from '../panel.js';
import { formatiereWert, diskretWert, diskretIndex } from '../panel_skala.js';
import { trigWertText } from './button_value.js';
import { merkeGrundfarben, meldeGehaeuse } from '../ctl_grundfarbe.js';
import { starteTakt } from '../session/waves.js';
import { laufSchritt, RASTER_M, TYP_WORT } from './model.js';
import { gesteEnde } from './write.js';
import { neuerNotenSchreiber } from './notes_writer.js';
import { neuerMusterVerlauf, verlaufSchluessel } from './pattern_history.js';
import { tonName } from './rb338.js';
import { EUKLID_OPS, EUKLID_VORGABE, euklidTreffer, euklidSchluessel, setzeEuklid, euklidSchritte } from './bar_euklid.js';
import { geisterSchritte } from './recording_leiste.js';
import { GRID_WAHL, schrittBeats, taktKlassen, verfeinere, vergroebere, gridSperre } from './schritt_grid.js';
import { baueArtFeld } from './bar_kind.js';
import { aendereSchritt, setzeSchritt, toeneImSchritt } from './bar_kind_model.js';
import { LOCK_NEUTRAL, LAENGEN, RETRIG_RATEN, TRIG_VORGABE, trigVorgabe, seitenZahl, trigsAusZelle, setzeTrig, normalisiereLocks, seitenAusPanel, einzelRegler, kitWert, lockWert, setzeLock, setzeKit,
  lockPartnerVon, lockPositionAusWert, wertAusLockPosition, cutoffHz, cutoffPos } from './bar_model.js';

export const HALTEN_MS = 250;
export const PSEITEN = [['trig', 'TRIG'], ['src', 'SRC'], ['fltr', 'FLTR'], ['amp', 'AMP'], ['fx', 'FX'], ['mod', 'MOD']];
export const SPEEDS = [['1/8', 0.125], ['1/4', 0.25], ['1/2', 0.5], ['3/4', 0.75], ['1', 1], ['3/2', 1.5], ['2', 2]];
export const BED_LISTE = ['pre', '!pre', 'nei', '!nei', '1st', '!1st', 'lst', '!lst', 'fill', '!fill',
  ...[...Array(8).keys()].flatMap((a0) => { const a = a0 + 1; return Array.from({ length: 8 - a + 1 }, (_, k) => `${a}:${a + k}`); }),
  ...[...Array(8).keys()].flatMap((a0) => { const a = a0 + 1; return Array.from({ length: 8 - a + 1 }, (_, k) => `!${a}:${a + k}`); })];
const LEN_TITEL = 'Length of the track in steps: 4, 8, 16 or 32';
const LEN_TITEL_FEIN = 'Length of the track in steps: 4, 8, 16 or 32 (at 1/32 that is at most 4 beats)';
const GRID_TITEL = 'Step grid of the track: 1/16 or 1/32. The time stays, only the steps are split or joined';
const GRID_REC_TITEL = 'Stop REC to change the grid';
const gleich = (a, b) => Math.abs(a - b) < 1e-9;
// the name of a step in beats: the GRID choices, else the other steps a pattern can carry from outside (text, import)
const gridText = (sb) => GRID_WAHL.find(([, b]) => gleich(b, sb))?.[0] ?? (gleich(sb, 0.5) ? '1/8' : gleich(sb, 1 / 6) ? '1/16T' : `${Math.round(sb * 1000) / 1000} beat`);
const LAENGEN_TEXT = {
  0.0625: '1/64', 0.125: '1/32', 0.25: '1/16', 0.5: '1/8', 0.75: '3/16', 1: '1/4', 1.5: '3/8', 2: '1/2', 3: '3/4', 4: '1 bar', 8: '2 bars', 16: '4 bars',
};

const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };
const waehler = (klasse, optionen, titel) => {
  const s = el('select', klasse); if (titel) s.title = titel;
  for (const [wert, text] of optionen) { const o = el('option', '', text); o.setAttribute('value', String(wert)); s.append(o); }
  return s;
};
const feld = (text, ...kinder) => { const l = el('label', 'tk-feld'); l.append(el('span', 'tk-feld-name', text), ...kinder); return l; };
const zelleSchritte = (z) => euklidSchritte(z);   // the steps of the cell at its own step (4 beats = 16 steps at 1/16, 32 at 1/32), 2..128
const zwei = (n) => String(n).padStart(2, '0');
// Knob position 0..1 <-> the real unit the lock offset is computed in (k9 Hz on a log scale, k10 0..1, k23 factor 0..2, k24 -1..1).
const EINHEIT = {
  9: { aus: cutoffHz, nach: cutoffPos },
  10: { aus: (p) => p, nach: (v) => v },
  23: { aus: (p) => p * 2, nach: (v) => v / 2 },
  24: { aus: (p) => p * 2 - 1, nach: (v) => (v + 1) / 2 },
};
const KLEMME01 = (v) => Math.min(1, Math.max(0, v));
const PANEL_NAME = 'takt-stimme';
const PANEL_SEITEN = PSEITEN.filter(([id]) => id !== 'trig').map(([id]) => id);
// The panel of the selected track's graph. A graph derived from the TAKT voice (`tk-*`) carries the same knobs and uses the `takt-stimme` panel.
// The lock offset partners (k9/k10/k23/k24 -> k42..k45) belong to the TAKT voice and its derived graphs only.
const panelNameVon = (graph) => (!graph ? null : /^tk-/.test(graph) ? PANEL_NAME : graph);   // no graph (e.g. a kit): no panel
const panelHol = new Map();   // panel name -> Promise<{seiten, text(nr, pos)} | null>, read once per page load and graph
/** For tests: forget the cached panels. */
export function vergissPanel() { panelHol.clear(); }
function holePanel(name) {
  if (!panelHol.has(name)) panelHol.set(name, (async () => {
    try {
      const r = await fetch(`/graphen/panel?name=${encodeURIComponent(name)}`);
      if (!r.ok) return null;
      const j = await r.json();
      if (!j?.panel) return null;
      merkeGrundfarben(name, j.farben);   // ADR 048: the fixed colour of every box, shown even when no controller drives it
      // the pages and the readout of a knob: each control of the panel reads like its knob on the LOWLINE deck (range and unit of the graph, panel.js wertText)
      const steu = new Map((j.panel.sections ?? []).flatMap((s) => einzelRegler(s).map((c) => [parameterVon(c)[0], c])));
      const text = (nr, pos) => { const c = steu.get(`k${nr}`); return c ? wertText(c, `k${nr}`, pos, j.regler ?? {}, null) : formatiereWert(pos, 'percent'); };
      return { seiten: seitenAusPanel(j.panel, j.regler ?? {}, j.regler_namen), text };
    } catch { panelHol.delete(name); return null; }   // the page server is gone: ask again at the next open
  })());
  return panelHol.get(name);
}
/** Where the knobs of a graph stand without a kit: {k<n>: default of its panel}; {} while there is no panel. */
export async function panelVorgaben(graph) {
  const name = panelNameVon(graph), p = name ? await holePanel(name) : null;
  return Object.fromEntries(Object.values(p?.seiten ?? {}).flat().map((k) => [`k${k.nr}`, k.vorgabe]));
}
const rasterText = (r) => RASTER_M.find(([w]) => w === r)?.[1] ?? '';

export function baueTaktFace(slot, ctx) {
  let zu = false, lokal = null, offen = 0, abo = null, zelleFlug = 0;   // zelleFlug: whole-cell writes in flight
  let seite = 0, schluessel = null;
  const verlauf = ctx.verlauf ?? neuerMusterVerlauf();   // the pattern history; a cell is place + track + slot
  const latch = new Set();          // steps latched by Shift + click
  const griff = new Set();          // steps held by a pointer that stays down
  const vorgaben = new Map();       // track -> TRIG defaults (page state, no write)
  const lokalWerte = {}, schmutzig = new Set();
  const timer = new Map();          // step -> pending hold timer
  let imZeiger = false;
  const pads = new Map();           // trig key -> the REC pad object it was pressed on (its off goes there, also after REC went off)
  const padLos = (i) => { const r = pads.get(i); if (!r) return false; pads.delete(i); r.los(i); return true; };

  const wurzel = el('div', 'tk-face'); wurzel.tabIndex = 0; wurzel.setAttribute('tabindex', '0');
  const kopf = el('div', 'tk-kopf');
  const kopfMuster = el('span', 'tk-kopf-muster'), kopfTyp = el('span', 'tk-kopf-typ'), kopfRaster = el('span', 'tk-kopf-raster'), kopfGrid = el('span', 'tk-kopf-grid');
  const kopfTempo = el('span', 'tk-kopf-tempo');
  kopf.append(kopfMuster, kopfTyp, kopfRaster, kopfGrid, kopfTempo);

  // ---------- trig keys, page dots ----------
  const trigReihe = el('div', 'tk-trigs sz-vars'), trigTasten = [];   // the trig keys are master steps (bedien/schritt.css)
  for (let i = 0; i < 16; i++) {
    const b = taste('sz tk-trig', '', `Trig ${i + 1}`); b.dataset.schritt = String(i);
    b.addEventListener('pointerdown', (e) => {
      if (e?.button) return;   // only the primary button starts a hold
      try { b.setPointerCapture?.(e?.pointerId); } catch { /* no capture: pointerup or cancel of the key still ends it */ }
      const r = ctx.rec?.();   // REC lit: the key is a pad, it never holds or edits
      if (r) { if (b.disabled) return; imZeiger = true; pads.set(i, r); r.druck(i); return; }
      beiDruck(b);
    });
    b.addEventListener('pointerup', (e) => { if (!padLos(i)) beiLos(b, e); });
    b.addEventListener('pointercancel', () => { imZeiger = false; if (!padLos(i)) beiAbbruch(b); });
    b.addEventListener('lostpointercapture', () => { if (!padLos(i)) beiAbbruch(b); });
    b.addEventListener('click', () => {
      if (imZeiger) { imZeiger = false; return; }
      if (ctx.rec?.()) return;   // REC lit: a keyboard activation edits nothing either
      if (!b.disabled) schalteTrig(nrVon(b));
    });   // keyboard activation
    trigTasten.push(b); trigReihe.append(b);
  }
  const punkte = el('div', 'tk-seiten'), punktTasten = [];
  for (let s = 0; s < 8; s++) {
    const b = taste('tk-seite tb tb-klein', String(s + 1), `Page ${s + 1}`); b.dataset.seite = String(s);
    b.addEventListener('click', () => { if (b.disabled) return; seite = s; latch.clear(); zeichne(); });
    punktTasten.push(b); punkte.append(b);
  }

  // ---------- LEN, SPEED ----------
  const lenFeld = baueLaengenWahl('tk-len', LEN_TITEL);
  lenFeld.addEventListener('change', () => aendereLaenge(gewaehlteLaenge(lenFeld)));
  const gridWahl = waehler('tk-grid', GRID_WAHL.map(([t, b]) => [b, t]), GRID_TITEL);
  gridWahl.dataset.zeigt = '';
  gridWahl.addEventListener('change', () => aendereGrid(Number(gridWahl.value)));
  const speed = waehler('tk-speed', SPEEDS.map(([t]) => [t, t]), 'Speed of the track');
  speed.addEventListener('change', () => aendereSpeed(speed.value));
  const lenSpeed = el('div', 'tk-lenspeed'); lenSpeed.append(feld('LEN', lenFeld), feld('GRID', gridWahl), feld('SPEED', speed));

  // (no tabs: every parameter group of the selected track stands in its own box at the same time, see `gruppen` below)
  // ---------- TRIG page ----------
  const trigSeite = el('div', 'tk-trigseite');
  const noteWahl = waehler('tk-note', Array.from({ length: 128 }, (_, t) => [t, `${tonName(t)} (${t})`]), 'Note');
  noteWahl.addEventListener('change', () => aendereTrig({ ton: Number(noteWahl.value) }));
  const laengeWahl = waehler('tk-laenge', LAENGEN.map((l) => [l, LAENGEN_TEXT[l] ?? String(l)]), 'Length of the note');
  laengeWahl.addEventListener('change', () => aendereTrig({ laenge: Number(laengeWahl.value) }));
  const bedWahl = waehler('tk-bed', [['', '—'], ...BED_LISTE.map((b) => [b, b])], 'Condition');
  bedWahl.addEventListener('change', () => aendereTrig({ bed: bedWahl.value }));
  const retrigWahl = waehler('tk-retrig', [['aus', 'off'], ...RETRIG_RATEN.map((t, i) => [i, t])], 'Retrig rate');
  retrigWahl.addEventListener('change', () => {
    const w = retrigWahl.value;
    aendereTrig({ retrig: w === 'aus' ? null : { rate: Number(w), vfad: ansichtWerte().retrig?.vfad ?? 0 } });
  });
  const knoepfe = {};
  const wertSpans = {};   // knob key -> its readout under the name (like the value under a LOWLINE knob)
  const wertTexte = {};   // knob key -> (position or value) => text
  const zeigeWert = (key, v) => { if (wertSpans[key]) wertSpans[key].textContent = wertTexte[key](v); };
  function baueKnopf(key, text, opt, beiEnde, beiBewegung, wertFn) {
    const box = el('div', 'tk-knopf-box'); box.dataset.regler = key;
    wertTexte[key] = wertFn ?? ((v) => trigWertText(key, v));
    const wert = wertSpans[key] = el('span', 'tk-knopf-wert', wertTexte[key](opt.start));
    const k = knopf(opt.start, (v) => { lokalWerte[key] = v; schmutzig.add(key); zeigeWert(key, v); beiBewegung?.(v); },
      { klasse: 'knopf tk-knopf', label: text, titel: text, rund: 1, schritt: 1, ...opt });
    k.knoten.dataset.regler = key;
    gesteEnde(k.knoten, () => { if (schmutzig.has(key)) { schmutzig.delete(key); beiEnde(lokalWerte[key]); } });
    k.knoten.addEventListener('dblclick', () => { schmutzig.delete(key); lokalWerte[key] = opt.neutral; beiEnde(opt.neutral, true); });
    knoepfe[key] = k;
    box.append(k.knoten, el('span', 'tk-knopf-name', text), wert);
    return box;
  }
  const velBox = baueKnopf('vel', 'VEL', { min: 1, max: 127, neutral: 100, start: 100 }, (v) => aendereTrig({ vel: v }));
  const probBox = baueKnopf('prob', 'PROB', { min: 1, max: 100, neutral: 100, start: 100 }, (v) => aendereTrig({ chance: v }));
  const vfadBox = baueKnopf('vfad', 'VFAD', { min: -64, max: 64, neutral: 0, start: 0 },
    (v) => aendereTrig({ retrig: { rate: ansichtWerte().retrig?.rate ?? 0, vfad: v } }));
  vfadBox.classList.add('tk-vfad');
  trigSeite.append(feld('NOTE', noteWahl), velBox, feld('LEN', laengeWahl), probBox, feld('COND', bedWahl), feld('RETRIG', retrigWahl), vfadBox);
  // The boxes: TRIG (defaults for new trigs) and one per parameter page (SRC FLTR AMP FX MOD), all visible at once and wrapping into more rows (like the
  // FILTER / TONE / ENVELOPE boxes of the RAWLINE housing). Live use: a knob never hides behind a tab.
  const sektion = (name, id, inhalt) => { const k = el('div', 'gruppe-box tk-sektion'); k.dataset.pseite = id; k.append(el('span', 'gruppe-name tk-sektion-name', name), inhalt); return k; };
  const trigBox = sektion('TRIG', 'trig', trigSeite);
  const leerFlaeche = el('div', 'tk-knoepfe');   // holds the boxes of the panel pages (display: contents, they join the row of `gruppen`)
  // ---------- parameter pages (SRC FLTR AMP FX MOD): built from the panel once it has arrived ----------
  let panelSeiten = null, panelText = null, panelZustand = 'laedt', panelName;   // 'laedt' | 'da' | 'fehlt'; panelName: the panel the knobs were built from
  const pKnoepfe = [];                              // {nr, name, lockbar, vorgabe, box, knopf, seite}
  const seitenFlaechen = {};
  const hinweisPanel = el('p', 'tk-hinweis tk-panelhinweis', '');
  leerFlaeche.append(hinweisPanel);
  const vorgabenKarte = () => {
    const m = {};
    if (panelName === PANEL_NAME) for (const p of [42, 43, 44, 45]) m[p] = LOCK_NEUTRAL;   // partner lanes hold the neutral position (TAKT voice only)
    for (const k of pKnoepfe) m[k.nr] = grundVon(k);
    return m;
  };
  const partnerVon = (nr) => (panelName === PANEL_NAME ? lockPartnerVon(nr) : null);
  // Reads and builds the panel of the selected track's graph; a change of graph drops the old knobs first. Called from zeichne().
  function stellePanel() {
    const name = panelNameVon(spurObjekt()?.geraet?.graph);
    if (name === panelName) return;
    panelName = name; panelSeiten = null; panelText = null; panelZustand = name ? 'laedt' : 'fehlt';
    for (const f of Object.values(seitenFlaechen)) f.remove();
    for (const k of Object.keys(seitenFlaechen)) delete seitenFlaechen[k];
    for (const k of pKnoepfe) { delete knoepfe[`k${k.nr}`]; schmutzig.delete(`k${k.nr}`); delete lokalWerte[`k${k.nr}`]; }
    pKnoepfe.length = 0;
    if (!name) return;
    holePanel(name).then((p) => {
      if (zu || panelName !== name) return;
      const seiten = p?.seiten ?? null;
      panelSeiten = seiten; panelText = p?.text ?? null; panelZustand = seiten ? 'da' : 'fehlt';
      if (seiten) for (const id of PANEL_SEITEN) baueParameterSeite(id, seiten[id.toUpperCase()] ?? []);
      zeichne();
      meldeGehaeuse(wurzel);   // the knob boxes stand now: paint the fixed colours (they may have arrived before, a cached panel arrives at once)
    });
  }
  // A selector or switch of the panel: a select where a knob stands. A pick is one whole gesture: heard at once (without a held step), then written like a knob.
  function baueWahl(e, beiEnde) {
    const box = el('div', 'tk-knopf-box tk-wahl-box'); box.dataset.regler = `k${e.nr}`;
    const wahl = waehler('tk-wahl', e.wahl.map((text, i) => [i, text]), e.name);
    wahl.dataset.regler = `k${e.nr}`;
    const stelle = (pos) => (e.wahl.length === 2 && e.mitteAus ? (pos > 0.5 ? 1 : 0) : diskretIndex(pos, e.wahl.length));
    wahl.addEventListener('change', () => {
      const pos = diskretWert(Number(wahl.value), e.wahl.length);
      if (haltZiele().length === 0) ctx.live?.(`k${e.nr}`, pos);
      beiEnde(pos);
    });
    box.append(wahl, el('span', 'tk-knopf-name', e.name));
    const setze = (pos) => { const i = String(stelle(pos)); if (wahl.value !== i) wahl.value = i; };
    setze(e.vorgabe);
    return { box, knopf: { knoten: wahl, setze, gegriffen: () => false } };
  }
  function baueParameterSeite(id, liste) {
    const flaeche = el('div', 'tk-pknoepfe'); flaeche.dataset.pseite = id;
    const box = sektion(PSEITEN.find(([i]) => i === id)?.[1] ?? id.toUpperCase(), id, flaeche);
    box.hidden = liste.length === 0;
    seitenFlaechen[id] = box;
    for (const e of liste) {
      const lockbar = e.rastet || partnerVon(e.nr) !== null;
      const key = `k${e.nr}`;
      const ende = (v, doppel) => beiParameterEnde(e, lockbar, v, doppel);
      const wahl = e.wahl ? baueWahl(e, ende) : null;
      const box = wahl?.box ?? baueKnopf(key, e.name, { min: 0, max: 1, neutral: e.vorgabe, start: e.vorgabe, rund: 1000, schritt: 0.02 },
        ende, (v) => { if (haltZiele().length === 0) ctx.live?.(key, v); },
        (pos) => panelText?.(e.nr, pos) ?? formatiereWert(pos, 'percent'));
      const teil = wahl?.knopf ?? knoepfe[key];
      if (!lockbar) {
        box.classList.add('nicht-lockbar'); box.title = `${e.name}: kit only (not latched in the voice)`;
        teil.knoten.classList.add('nicht-lockbar'); teil.knoten.title = box.title;
      }
      pKnoepfe.push({ nr: e.nr, name: e.name, lockbar, vorgabe: e.vorgabe, box, knopf: teil, seite: id });
      flaeche.append(box);
    }
    leerFlaeche.append(box);
  }
  const hinweisHalten = el('p', 'tk-hinweis', '');

  // ---------- EUCLID strip (per track): P1 P2 R1 R2 TRO OP, row `zeilen[ton].euklid` of the cell ----------
  let euOffen = false;
  const euTaste = taste('tk-euklid', 'EUCLID', 'Euclid generator of the selected track');
  euTaste.addEventListener('click', () => { euOffen = !euOffen; zeichne(); });
  const euStreifen = el('div', 'tk-euklid-streifen'); euStreifen.hidden = true;
  const euAn = taste('tk-eu-an', 'ON', 'Switch euclid on or off for this track'); euAn.addEventListener('click', () => schalteEuklid());
  const euFelder = {};
  euStreifen.append(euAn);
  for (const [key, text, min] of [['p1', 'P1', 0], ['p2', 'P2', 0], ['r1', 'R1', -127], ['r2', 'R2', -127], ['tro', 'TRO', -127]]) {
    const inp = el('input', `tk-eu-${key}`); inp.setAttribute('type', 'number'); inp.setAttribute('step', '1'); inp.setAttribute('min', String(min));
    inp.addEventListener('change', () => aendereEuklid(key, Number(inp.value)));
    euFelder[key] = inp; euStreifen.append(feld(text, inp));
  }
  const euOp = waehler('tk-eu-op', EUKLID_OPS.map((o) => [o, o]), 'Combination of the two generators');
  euOp.addEventListener('change', () => aendereEuklid('op', euOp.value));
  euFelder.op = euOp; euStreifen.append(feld('OP', euOp));

  const gruppen = el('div', 'tk-gruppen');
  gruppen.append(trigBox, leerFlaeche);
  // drum lanes, chords or slice numbers, by the face of the track (bar_kind.js); hidden for every other instrument
  const art = () => ctx.stand()?.spuren?.[spurNr() - 1]?.face ?? null;
  const artFeld = baueArtFeld({ art, tonart: () => ctx.projekt()?.tonart, zelle: () => zelleJetzt(), neueZelle: () => neueZelle(), spur: () => spurNr(),
    seite: () => seite, schritte: () => zelleSchritte(zelleJetzt()), gehalten: () => gehaltenListe(),
    vorgabe: () => ({ vel: vorgabe().vel, laenge: vorgabeLaenge() }), schreibe: (z) => schreibeZelle(z), zeichne: () => zeichne(), melde: (t) => ctx.melde?.(t) });
  wurzel.append(kopf, trigReihe, punkte, artFeld.knoten, lenSpeed, euTaste, euStreifen, gruppen, hinweisHalten);
  slot.append(wurzel);

  // ---------- reading ----------
  const mSlot = () => ctx.editMuster();
  const spurNr = () => ctx.spur();
  function spurObjekt(p = ctx.projekt()) {
    const gid = ctx.stand()?.gruppe_id;
    return (p?.spuren ?? []).filter((s) => s.ausgang?.art === 'gruppe' && s.ausgang.id === gid).sort((a, b) => a.nr - b.nr)[spurNr() - 1] ?? null;
  }
  const projektZelle = () => spurObjekt()?.mzellen?.[mSlot() - 1] ?? null;
  function zelleJetzt() {
    if (lokal && lokal.slot === mSlot() && lokal.spur === spurNr()) return lokal.zelle;
    return projektZelle();
  }
  const nrVon = (b) => seite * 16 + Number(b.dataset.schritt);
  // the TRIG defaults of the track: `laenge` is set only once the hand chose one; until then a new trig lasts one step of the cell (1/16 or 1/32)
  const vorgabe = () => { const k = spurNr(); if (!vorgaben.has(k)) { const { ton, vel } = TRIG_VORGABE; vorgaben.set(k, { ton, vel }); } return vorgaben.get(k); };
  const vorgabeLaenge = (v = vorgabe(), z = zelleJetzt()) => v.laenge ?? trigVorgabe(z).laenge;
  const gehaltenListe = () => [...new Set([...latch, ...griff])].sort((a, b) => a - b);
  // the trig of every step; on a drum kit the hits of the picked lane only
  const trigsVon = (z) => trigsAusZelle(z, zelleSchritte(z), artFeld.ton());
  // held steps that carry a trig (only those count for locks)
  function haltZiele() {
    const z = zelleJetzt();
    const trigs = trigsVon(z);
    return gehaltenListe().filter((i) => trigs[i]);
  }
  // where a knob stands while its pattern has no kit: the value of the track (a PRESET picked before the first pattern), else the panel's default
  const grundVon = (k) => spurObjekt()?.geraet?.parameter?.[`k${k.nr}`] ?? k.vorgabe;
  const reell = (nr, pos) => (EINHEIT[nr] ? EINHEIT[nr].aus(pos) : pos);
  // the value that sounds: `werte.k<n>` of this track in the stand (live value or device value); null without one (then the kit shows)
  const standWert = (nr) => {
    const v = ctx.stand()?.spuren?.[spurNr() - 1]?.werte?.[`k${nr}`];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  // the position the knob shows for step i: the lock (partner: kit + offset) or the kit value
  function knopfAnsicht(k, z, i) {
    const kit = kitWert(z, k.nr, grundVon(k));
    if (i === undefined) return standWert(k.nr) ?? kit;
    const partner = partnerVon(k.nr);
    if (partner !== null) {
      const lp = lockWert(z, i, partner, LOCK_NEUTRAL);
      if (lp === null) return kit;
      return KLEMME01(EINHEIT[k.nr].nach(wertAusLockPosition(k.nr, lp, reell(k.nr, kit))));
    }
    return lockWert(z, i, k.nr, grundVon(k)) ?? kit;
  }
  // any lane geraet.k<n> with a lock on step i (also for knobs the panel does not show)
  function andereLock(z, i) {
    for (const h of z?.huellkurven ?? []) {
      const m = /^geraet\.k(\d+)$/.exec(h.ziel);
      if (m && lockWert(z, i, +m[1], vorgabenKarte()[+m[1]]) !== null) return true;
    }
    return false;
  }
  // the knob has a lock on step i
  function hatLock(k, z, i) {
    const partner = partnerVon(k.nr);
    return (partner !== null ? lockWert(z, i, partner, LOCK_NEUTRAL) : lockWert(z, i, k.nr, grundVon(k))) !== null;
  }

  // what the TRIG page controls show: the first held trig, else the defaults
  function ansichtWerte() {
    const z = zelleJetzt(), trigs = trigsVon(z);
    const t = gehaltenListe().map((i) => trigs[i]).find(Boolean);
    return t ?? { ...vorgabe(), ton: artFeld.ton() ?? vorgabe().ton, laenge: vorgabeLaenge(vorgabe(), z) };
  }

  // ---------- writing ----------
  // The same cell without its notes: an edit that changes only the notes of a cell the server has goes out as a note diff
  // (POST /maschine/noten), so it never overwrites what another writer put there; anything else stays a whole-cell write.
  const ohneNoten = (z) => JSON.stringify({ ...z, noten: undefined });
  const noten = neuerNotenSchreiber({
    sende: (u, k) => ctx.sende(u, k), kopf: () => ({ platz: ctx.platz, spur: spurNr() }), lokal: () => lokal, projektZelle: () => projektZelle(),
    offen: (d) => { offen += d; }, danach: () => zeichne(),
    fehler: () => { lokal = null; },
  });
  const vKey = (sp = spurNr(), s = mSlot()) => verlaufSchluessel(ctx.platz, sp, s, ctx.stand?.()?.gruppe_id);
  // `opt.verlauf === false`: the write is no pattern edit of the hand (a kit knob, UNDO / REDO itself): the cell before it is not kept
  function schreibeZelle(zelle, opt = {}) {
    const s = mSlot(), sp = spurNr();
    zelle = normalisiereLocks(zelle, vorgabenKarte());
    const alt = zelleJetzt();
    const merke = opt.verlauf === false ? null : verlauf.merke(vKey(sp, s), alt ?? null, zelle);
    const nurNoten = !!alt && !!projektZelle() && zelleFlug === 0 && ohneNoten(alt) === ohneNoten(zelle);
    if (!lokal || lokal.slot !== s || lokal.spur !== sp) { lokal = { slot: s, spur: sp, basis: projektZelle(), zelle }; noten.vergiss(); }
    lokal.zelle = zelle;
    if (nurNoten) { zeichne(); return noten.sende(); }
    offen++; zelleFlug++;
    zeichne();
    return ctx.sende('/maschine/zelle', { platz: ctx.platz, spur: sp, slot: s, zelle }).then((r) => {
      offen--; zelleFlug--; noten.vergiss();
      if (!r?.ok) { lokal = null; if (merke) verlauf.verwirf(vKey(sp, s), merke); }
      zeichne();
    });
  }
  // UNDO / REDO: the pattern parts come back, the kit knobs of the cell stay as the hand left them
  function verlaufSchritt(art) {
    const z = verlauf[art](vKey(), zelleJetzt(), neueZelle);
    if (z) schreibeZelle(z, { verlauf: false });
  }
  // COPY / CLEAR of pattern `slot` of this track (the server writes the cell): keep it for UNDO; returns what takes the answer of the request, or null
  function merkeMuster(slot, aktion) {
    const vorher = slot === mSlot() ? zelleJetzt() : (spurObjekt()?.mzellen?.[slot - 1] ?? null);
    if (aktion === 'leeren' && !vorher) return null;
    return verlauf.merkeServer(vKey(spurNr(), slot), vorher ?? null);
  }
  const neueZelle = () => ({ name: `P${mSlot()}`, farbe: mSlot() - 1, art: 'midi', laenge_beats: 4, noten: [] });

  // euclid of the selected track: the row key (pitch) and the entry, or null while euclid is off
  function euklidJetzt(z) {
    const key = euklidSchluessel(z);
    return key === null ? null : { ton: key, e: z.zeilen[String(key)].euklid };
  }
  // pitch for a new euclid row: the first trig of the track, else the TRIG default note
  function euklidTon(z) {
    const first = trigsVon(z).find(Boolean);
    return first?.ton ?? artFeld.ton() ?? vorgabe().ton;
  }
  function schalteEuklid() {
    const z = zelleJetzt() ?? neueZelle();
    const jetzt = euklidJetzt(z);
    schreibeZelle(jetzt ? setzeEuklid(z, jetzt.ton, null) : setzeEuklid(z, euklidTon(z), EUKLID_VORGABE));
  }
  function aendereEuklid(feldName, wert) {
    const z = zelleJetzt(), jetzt = euklidJetzt(z);
    if (!jetzt) { zeichne(); return; }
    let neu;
    if (feldName === 'op') neu = EUKLID_OPS.includes(wert) ? wert : jetzt.e.op;
    else {
      if (!Number.isFinite(wert)) { zeichne(); return; }
      const pk = feldName === 'p1' || feldName === 'p2';
      neu = Math.min(pk ? zelleSchritte(z) : 127, Math.max(pk ? 0 : -127, Math.round(wert)));
    }
    if (neu === jetzt.e[feldName]) { zeichne(); return; }
    schreibeZelle(setzeEuklid(z, jetzt.ton, { ...jetzt.e, [feldName]: neu }));
  }

  function schalteTrig(i) {
    const z = zelleJetzt() ?? neueZelle();
    if (euklidJetzt(z)) { ctx.melde?.('Euclid is on for this track: switch it off to edit trigs'); return; }
    const da = trigsVon(z)[i];
    if (i >= zelleSchritte(z)) return;
    const v = vorgabe();
    const felder = {};
    for (const k of ['chance', 'bed', 'retrig']) if (v[k] !== undefined) felder[k] = v[k];
    const basis = { vel: v.vel, laenge: vorgabeLaenge(v, z) };
    if (da && !artFeld.ersetzt(toeneImSchritt(z, i))) { schreibeZelle(setzeTrig(z, i, null, undefined, artFeld.ton())); return; }
    const toene = artFeld.toeneNeu(i);
    if (art()?.kind === 'slice' || (art()?.kind === 'poly' && toene)) { schreibeZelle(setzeSchritt(z, i, toene, { ...basis, ...felder })); return; }
    schreibeZelle(setzeTrig(z, i, felder, { ...basis, ton: toene?.[0] ?? v.ton }, artFeld.ton()));
  }
  function aendereTrig(felder) {
    const z = zelleJetzt();
    const trigs = trigsVon(z);
    const ziele = gehaltenListe().filter((i) => trigs[i]);
    if (!z || ziele.length === 0) {   // no held trig: the defaults for new trigs, no write
      const v = vorgabe();
      for (const [k, w] of Object.entries(felder)) {
        if (k === 'chance') { if (w >= 100 || w == null) delete v.chance; else v.chance = Math.round(w); }
        else if (k === 'bed') { if (w === '') delete v.bed; else v.bed = w; }
        else if (k === 'retrig') { if (w == null) delete v.retrig; else v.retrig = { ...w }; }
        else v[k] = w;
      }
      zeichne();
      return;
    }
    let neu = z;
    for (const i of ziele) neu = art()?.kind === 'poly' ? aendereSchritt(neu, i, felder) : setzeTrig(neu, i, felder, undefined, artFeld.ton());
    schreibeZelle(neu);
  }
  function aendereLaenge(n) {
    const z = zelleJetzt();
    if (n === null) { zeichne(); return; }
    const L = n;
    if (z && L === zelleSchritte(z)) { zeichne(); return; }
    const basis = z ?? neueZelle(), sb = schrittBeats(basis), beats = L * sb;
    schreibeZelle({ ...basis, laenge_beats: beats, noten: (basis.noten ?? []).filter((nt) => nt.beat < beats - 1e-6) });
  }
  // GRID: the cell at the other step with the TIME kept (notes and lock points stay on their beats), or a message why not. An empty slot takes either step.
  function aendereGrid(sb) {
    const z = zelleJetzt();
    if (!(sb > 0) || (z && gleich(sb, schrittBeats(z))) || (!z && gleich(sb, 0.25)) || ctx.rec?.()) { zeichne(); return; }
    if (!z) { schreibeZelle({ ...neueZelle(), schritt: sb }); return; }
    const sperre = gridSperre(z, sb, ctx.stand()?.swing ?? 50);
    const r = sperre ? null : (sb < schrittBeats(z) ? verfeinere : vergroebere)(z, ctx.stand()?.swing ?? 50);
    if (!r?.zelle) { ctx.melde?.(sperre ?? 'This grid cannot be chosen', true); zeichne(); return; }
    schreibeZelle(r.zelle);
  }
  function aendereSpeed(text) {
    const f = SPEEDS.find(([t]) => t === text)?.[1] ?? 1;
    const basis = { ...(zelleJetzt() ?? neueZelle()) };
    if (f === 1) delete basis.tempo_faktor; else basis.tempo_faktor = f;
    schreibeZelle(basis);
  }

  // ---------- parameter knobs: kit or lock, written once at gesture end ----------
  function beiParameterEnde(k, lockbar, v, doppel) {
    const z = zelleJetzt();
    const ziele = haltZiele();
    if (ziele.length === 0) {   // kit
      if (panelName === PANEL_NAME && partnerVon(k.nr) === null && k.nr >= 42 && k.nr <= 45) { zeichne(); return; }   // the lock partners have no kit (their base is neutral)
      const wert = doppel ? k.vorgabe : v;
      schreibeZelle(setzeKit(z ?? neueZelle(), k.nr, wert, grundVon(k)), { verlauf: false });
      return;
    }
    if (!lockbar) { ctx.melde?.(`${k.name} cannot be locked; release the trig to change the kit`, true); zeichne(); return; }
    const partner = partnerVon(k.nr);
    const ziel = partner ?? k.nr;
    const kit = kitWert(z, k.nr, grundVon(k));
    let wert;
    if (doppel) wert = null;
    else if (partner !== null) wert = lockPositionAusWert(k.nr, reell(k.nr, v), reell(k.nr, kit));
    else wert = v;
    schreibeZelle(setzeLock(z, ziele, ziel, wert, partner !== null ? LOCK_NEUTRAL : grundVon(k)));
  }

  // ---------- trig key gestures ----------
  function beiDruck(b) {
    if (b.disabled) return;
    imZeiger = true;
    const i = nrVon(b);
    clearTimeout(timer.get(i));
    timer.set(i, setTimeout(() => { timer.set(i, null); griff.add(i); zeichne(); }, HALTEN_MS));
  }
  function beiLos(b, e) {
    if (b.disabled) return;
    const i = nrVon(b);
    const offenerTimer = timer.get(i);
    timer.delete(i);
    if (offenerTimer) {   // short click
      clearTimeout(offenerTimer);
      if (e?.shiftKey) { if (!latch.delete(i)) latch.add(i); zeichne(); } else schalteTrig(i);
    } else if (griff.delete(i)) zeichne();   // end of a hold
  }
  function beiAbbruch(b) {
    const i = nrVon(b), t = timer.get(i);
    if (t) clearTimeout(t);
    timer.delete(i);
    if (griff.delete(i)) zeichne();
  }
  function leereHalten() { for (const t of timer.values()) if (t) clearTimeout(t); timer.clear(); latch.clear(); griff.clear(); }
  wurzel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (latch.size > 0 || griff.size > 0 || [...timer.values()].some(Boolean))) {
      e.preventDefault?.(); e.stopPropagation?.(); leereHalten(); zeichne();
    }
  });

  // ---------- running light ----------
  // the selected track's own run state; a stand without a per-track entry (an old stand-in) falls back to the machine's
  const laufJetzt = () => ctx.stand()?.spuren?.[spurNr() - 1]?.lauf ?? ctx.stand()?.lauf;
  function licht() {
    if (zu) return;
    const lauf = laufJetzt();
    const z = zelleJetzt();
    const spielt = !!lauf && lauf.muster != null && lauf.muster === mSlot();
    const i = spielt ? laufSchritt(lauf, z, ctx.beat()) : null;
    trigTasten.forEach((b, n) => b.classList.toggle('lauf', i !== null && i === seite * 16 + n));
    punktTasten.forEach((b, s) => b.classList.toggle('blinkt', i !== null && Math.floor(i / 16) === s));
  }
  function takt() {
    const lauf = laufJetzt();
    const soll = !!lauf && lauf.muster != null && lauf.muster === mSlot();
    if (soll && !abo) abo = starteTakt(licht);
    else if (!soll && abo) { abo(); abo = null; }
  }

  // ---------- drawing ----------
  // The GRID select: the two steps of GRID_WAHL, a step from outside (1/8, 1/16T) as one more disabled option; an option the cell cannot take is disabled with its reason
  function zeigeGrid(z, sb, recAn) {
    const fremd = !GRID_WAHL.some(([, b]) => gleich(b, sb));
    const schluessel = fremd ? `+${sb}` : '';
    if (gridWahl.dataset.zeigt !== schluessel) {
      const liste = GRID_WAHL.map(([t, b]) => [b, t]);
      if (fremd) liste.push([sb, gridText(sb)]);
      gridWahl.replaceChildren(...liste.sort((a, b) => b[0] - a[0]).map(([b, t]) => { const o = el('option', '', t); o.setAttribute('value', String(b)); return o; }));
      gridWahl.dataset.zeigt = schluessel;
    }
    for (const o of gridWahl.children) {
      const b = Number(o.value);
      const sperre = gleich(b, sb) ? null : recAn ? GRID_REC_TITEL : !GRID_WAHL.some(([, w]) => gleich(w, b)) ? 'Not a grid to choose: the pattern has it from before'
        : gridSperre(z, b, ctx.stand()?.swing ?? 50);
      o.disabled = sperre !== null; o.title = sperre ?? '';
    }
    gridWahl.disabled = recAn;
    gridWahl.title = recAn ? GRID_REC_TITEL : GRID_TITEL;
    if (gridWahl.value !== String(sb)) gridWahl.value = String(sb);
  }
  function zeichne() {
    if (zu) return;
    stellePanel();
    const pz = projektZelle();
    // the project has the server's version
    if (lokal && offen === 0 && (lokal.slot !== mSlot() || lokal.spur !== spurNr() || pz !== lokal.basis)) { lokal = null; noten.vergiss(); }
    const neuerSchluessel = `${mSlot()}/${spurNr()}`;
    if (schluessel !== null && schluessel !== neuerSchluessel) { leereHalten(); seite = 0; }
    schluessel = neuerSchluessel;
    const z = zelleJetzt();
    const L = zelleSchritte(z), seiten = seitenZahl(L), sb = schrittBeats(z);
    if (seite >= seiten) seite = seiten - 1;
    const trigs = trigsVon(z);
    const gehalten = new Set(gehaltenListe());
    const eu = euklidJetzt(z);
    const treffer = eu ? new Set(euklidTreffer(eu.e, L)) : null;
    const geister = geisterSchritte(ctx.stand(), spurNr());   // the open notes of the take: dashed keys
    trigTasten.forEach((b, i) => {
      const nr = seite * 16 + i, aus = nr >= L;
      b.disabled = aus;
      b.classList.toggle('aus', aus);
      b.classList.toggle('an', !aus && !!trigs[nr]);
      b.classList.toggle('euklid', !aus && !!treffer?.has(nr));
      b.classList.toggle('verdeckt', !aus && !!eu && trigs[nr]?.ton === eu.ton);
      b.classList.toggle('lock', !aus && !!trigs[nr] && andereLock(z, nr));
      b.classList.toggle('gehalten', !aus && gehalten.has(nr));
      b.classList.toggle('geist', !aus && geister.has(nr));
      b.classList.toggle('gewaehlt', !aus && gehalten.has(nr));   // a held trig is the step being edited: the master mark
      const wort = aus || !trigs[nr] ? null : artFeld.text(toeneImSchritt(z, nr));   // a chord name or slice numbers instead of the step
      b.textContent = aus ? '' : wort ?? String(nr + 1);
      b.title = wort ? `Step ${nr + 1}: ${wort}` : `Trig ${i + 1}`;
      b.classList.toggle('tk-wort', wort !== null);
      b.setAttribute('aria-pressed', String(!aus && !!trigs[nr]));
      b.dataset.nr = String(nr);
      const marke = taktKlassen(nr, sb);   // the bar and beat starts (and on 1/32 the eighths) are marked: a beat is every 4th key at 1/16, every 8th at 1/32
      for (const m of ['takt', 'viertel', 'achtel']) b.classList.toggle(`tk-${m}`, !aus && marke === m);
    });
    punktTasten.forEach((b, s) => {
      b.disabled = s >= seiten;
      b.classList.toggle('aus', s >= seiten);
      b.classList.toggle('an', s === seite);
      b.setAttribute('aria-pressed', String(s === seite));
    });
    kopfMuster.textContent = `A${zwei(mSlot())}`;
    kopfTyp.textContent = TYP_WORT[ctx.stand()?.typ] ?? 'TAKT-16';
    kopfRaster.textContent = rasterText(ctx.stand()?.raster) || '';
    kopfGrid.textContent = gleich(sb, 0.25) ? '' : gridText(sb);   // the step is shown next to the pattern, unless it is the usual 1/16
    const bpm = ctx.bpm?.();
    kopfTempo.textContent = Number.isFinite(bpm) ? `${Math.round(bpm)} BPM` : '';
    euTaste.classList.toggle('an', euOffen); euTaste.setAttribute('aria-pressed', String(euOffen));
    euStreifen.hidden = !euOffen;
    euAn.textContent = eu ? 'OFF' : 'ON'; euAn.classList.toggle('an', !!eu);
    for (const key of ['p1', 'p2', 'r1', 'r2', 'tro']) {
      const v = eu ? eu.e[key] : EUKLID_VORGABE[key];
      euFelder[key].disabled = !eu;
      euFelder[key].setAttribute('max', key === 'p1' || key === 'p2' ? String(L) : '127');
      euFelder[key].value = String(key === 'r1' || key === 'r2' ? ((v % L) + L) % L : v);   // rotations are shown modulo L
    }
    euFelder.op.disabled = !eu; euFelder.op.value = eu?.e.op ?? EUKLID_VORGABE.op;
    const recAn = !!ctx.rec?.();
    lenFeld.disabled = recAn; speed.disabled = recAn;
    zeigeGrid(z, sb, recAn);
    lenFeld.title = recAn ? 'Stop REC to change the length' : gleich(sb, 0.25) ? LEN_TITEL : LEN_TITEL_FEIN; speed.title = recAn ? 'Stop REC to change the length' : 'Speed of the track';
    zeigeLaenge(lenFeld, L);
    speed.value = SPEEDS.find(([, f]) => f === (z?.tempo_faktor ?? 1))?.[0] ?? '1';
    hinweisPanel.textContent = panelZustand === 'fehlt' ? 'No panel for this instrument' : '';
    const ziele = haltZiele();
    for (const k of pKnoepfe) {
      const key = `k${k.nr}`;
      const gelockt = ziele.length > 0 && k.lockbar && hatLock(k, z, ziele[0]);
      k.box.classList.toggle('lock', gelockt);
      const pos = knopfAnsicht(k, z, ziele.length ? ziele[0] : undefined);
      if (!schmutzig.has(key) && !k.knopf.gegriffen()) { delete lokalWerte[key]; k.knopf.setze(pos); }
      if (!k.knopf.gegriffen()) zeigeWert(key, lokalWerte[key] ?? pos);
    }
    const w = ansichtWerte();
    noteWahl.value = String(w.ton ?? TRIG_VORGABE.ton);
    laengeWahl.value = String(w.laenge ?? trigVorgabe(z).laenge);
    bedWahl.value = w.bed ?? '';
    retrigWahl.value = w.retrig ? String(w.retrig.rate) : 'aus';
    vfadBox.hidden = !w.retrig;
    const sicht = { vel: w.vel ?? 100, prob: w.chance ?? 100, vfad: w.retrig?.vfad ?? 0 };
    for (const key of Object.keys(sicht)) {
      if (!schmutzig.has(key) && !knoepfe[key].gegriffen()) delete lokalWerte[key];
      if (!knoepfe[key].gegriffen()) { knoepfe[key].setze(sicht[key]); zeigeWert(key, sicht[key]); }
    }
    hinweisHalten.textContent = gehalten.size ? `Editing ${gehalten.size} held trig${gehalten.size > 1 ? 's' : ''}` : 'Defaults for new trigs';
    artFeld.zeichne();
    takt();
    licht();
  }

  return {
    zeichne,
    zurueck: () => verlaufSchritt('zurueck'), vor: () => verlaufSchritt('vor'), merkeMuster,
    /** True when UNDO ('zurueck') or REDO ('vor') of the edited cell has a step. */
    kann: (aktion) => (aktion === 'zurueck' ? verlauf.kannZurueck(vKey()) : verlauf.kannVor(vKey())),
    gehalten: gehaltenListe,
    // the TRIG defaults of the selected track (the REC pads play its note and velocity: the picked drum of a kit, the picked slice of a break)
    vorgabe: () => ({ ...vorgabe(), ...(art() && art().kind !== 'poly' ? { ton: artFeld.toeneNeu(0)[0] } : {}), laenge: vorgabeLaenge() }),
    schliesse() { zu = true; for (const i of [...pads.keys()]) padLos(i); leereHalten(); if (abo) { abo(); abo = null; } artFeld.schliesse(); wurzel.remove(); },
  };
}
