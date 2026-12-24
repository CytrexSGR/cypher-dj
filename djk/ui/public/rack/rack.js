// The drum rack of the large Strudel view (plan 2026-12-16, W1-D): in the sound part of a kit stream it shows the grid of the running kit (4 x 4 pads, pages of 16),
// the selected pad with its waveform, the kit picker (quick chips and the menu of all global kits) and the knobs of the selected pad (pad_knoepfe.js). The state is the
// shared store of the stream (rack_store.js); this file only draws it and calls its verbs. A click on a pad previews it, Alt + click only selects it.
// The grid helpers (`zeichneGitter`, `zeichneKitMenue`) are shared with the compact deck (rack_kompakt.js); the pad cell is the master of bedien/pad.css.
import { el } from '../page_state.js';
import { chipGruppe } from '../bedien/chip.js';
import { rackSpeicher } from './rack_store.js';
import { bindePadRaster } from './rack_storage.js';
import { SEITE_PADS, padText, basisKit, anschlagAusHoehe, teilVonNote } from './rack_model.js';
import { klangZiehbar } from '../maschine/sound_drag.js';
import { zeichneWelle } from './pad_wave.js';
import { baueKnopfGruppen } from './pad_knoepfe.js';
import { bindeRackFokus } from './rack_fokus.js';
import { baueEinspiel } from './rack_einspiel.js';
import { baueResample } from './rack_resample.js';

const SPIELT_MS = 160;   // how long a pad cell shows `.spielt` after a hit

const spieltAus = new WeakMap();
/** Lights the cell of `note` in `gitter` at once (a press of the mouse or a hit of the core). */
export function blitz(gitter, note) {
  const b = gitter.querySelector(`.pad[data-note="${note}"]:not(.leer)`);
  if (!b) return;
  b.classList.add('spielt');
  clearTimeout(spieltAus.get(b));
  spieltAus.set(b, setTimeout(() => b.classList.remove('spielt'), SPIELT_MS));
}

/** Draws the cells of one page into `gitter` (rebuilt when the cells change, else only the selection marks follow). Pads are `button.pad[data-note]`, an empty cell has `.leer`
 *  and the note a drop on it would set (W1-E binds its drop targets to `.pad`). */
export function zeichneGitter(gitter, sp, pro, seite, klein = false) {
  const zellen = sp.zellen(pro, seite), pads = sp.z?.pads ?? [];
  const sig = `${klein ? 'k' : 'g'}|${zellen.length}|` + zellen.map((z) => (z.pad ? `${z.pad.note}:${padText(z.pad, pads)}` : `-${z.note}`)).join('|');
  if (gitter.dataset.sig !== sig) {
    gitter.dataset.sig = sig;
    gitter.replaceChildren(...zellen.map((z) => {
      const b = el('button', `pad rack-pad${klein ? ' pad-klein' : ''}${z.pad ? '' : ' leer'}`);
      b.type = 'button';
      b.dataset.note = String(z.pad ? z.pad.note : z.note);
      if (z.pad) {
        b.append(el('span', 'pad-name', padText(z.pad, pads)), el('span', 'pad-note', String(z.pad.note)));
        b.title = `${padText(z.pad, pads)} · note ${z.pad.note} · press plays (higher is harder), Alt + click only selects`;
        // the sound of a pad can be dragged onto a track of the drum machine
        klangZiehbar(b, () => { const t = teilVonNote(sp.z, z.pad.note); return t.name ? { pad: { kit: t.name, note: t.note } } : null; });
      } else {
        b.append(el('span', 'pad-name', '+'));
        b.title = `Empty cell (note ${z.note}) · click to choose it for RESAMPLE, or drop a sound on it`;
      }
      return b;
    }));
  }
  for (const b of gitter.children) b.classList.toggle('an', Number(b.dataset.note) === sp.auswahl);
}
/** The handlers of a grid: a press selects and plays (velocity from the height of the press), Alt + click only selects, Enter and Space play; a click on an empty cell
 *  selects it; a hit of the core lights the cell. */
export function bindeGitter(gitter, sp) {
  // a library one-shot dropped on a cell (empty or not) becomes that pad's sound (W1-E); the store reloads the pads after the server took it
  bindePadRaster(gitter, { zelle: '.pad', strom: () => sp.strom, beiErfolg: () => { sp.hole(); } });
  const zelle = (e) => { const b = e.target.closest?.('.pad'); return b && !b.classList.contains('leer') ? b : null; };
  const spiele = (note, vel) => { sp.waehlePad(note); blitz(gitter, note); sp.spiele(note, vel); };
  gitter.addEventListener('pointerdown', (e) => {
    const b = e.button === 0 && !e.altKey ? zelle(e) : null;
    if (!b) return;
    const r = b.getBoundingClientRect();
    spiele(Number(b.dataset.note), anschlagAusHoehe(e.clientY - r.top, r.height));
  });
  gitter.addEventListener('click', (e) => {
    const leer = e.target.closest?.('.pad.leer');
    if (leer) { sp.waehlePad(Number(leer.dataset.note)); return; }
    const b = zelle(e);
    if (!b) return;
    if (e.altKey) sp.waehlePad(Number(b.dataset.note));
    else if (e.detail === 0) spiele(Number(b.dataset.note), 100);   // a key press: the pointer press of a mouse click has played already
  });
  sp.beiSchlag((note) => blitz(gitter, note));
}
/** The menu of all global kits (the current one is always in it). */
export function zeichneKitMenue(menue, sp) {
  const aktuell = basisKit(sp.z);
  const namen = [...new Set([...(sp.kits ?? []), aktuell].filter(Boolean))].sort();
  const sig = namen.join('|');
  if (menue.dataset.sig !== sig) {
    menue.dataset.sig = sig;
    menue.replaceChildren(...namen.map((n) => { const o = el('option', '', n); o.value = n; return o; }));
  }
  if (aktuell && menue.value !== aktuell) menue.value = aktuell;
  menue.disabled = !sp.z;
}
export function baueKitMenue(sp, klasse = 'rack-kitmenue') {
  const m = el('select', klasse);
  m.title = 'The kit of this stream (the additional kits stay)';
  m.setAttribute('aria-label', 'Kit');
  m.addEventListener('change', () => { sp.waehleKit(m.value); m.blur(); });   // a menu that keeps the focus would count as an open field and hold the selection
  return m;
}

const HIER_TEXT = { hier: 'PADS HERE', weg: 'tap to play from pads', ohne: 'NO PAD CONTROLLER' };
/** The head mark of the pads: whether the pads of a controller play this rack now; a tap puts them here (rack_fokus.js). Hidden while unknown and for streams the pads never play.
 *  `kurz` (the compact deck) shows the word PADS only, the sentence is its tooltip. Returns { knoten, zeige() }. */
export function baueHier(sp, wurzel, klasse, kurz = false) {
  const b = el('button', klasse);
  b.type = 'button'; b.hidden = true;
  b.addEventListener('click', () => { wurzel()._rackFokus?.(); });
  return {
    knoten: b,
    zeige() {
      const ort = sp.padsOrt();
      b.hidden = ort === null;
      if (ort === null) return;
      const text = kurz ? 'PADS' : HIER_TEXT[ort];
      if (b.textContent !== text) b.textContent = text;
      b.title = ort === 'hier' ? 'The controller pads play this rack' : ort === 'ohne' ? 'The rack is in front, but no connected controller has pads' : 'Tap to play this rack from the controller pads';
      b.classList.toggle('an', ort === 'hier');
    },
  };
}

/** The rack of stream `strom`: { wurzel, auffrische() }. `auffrische` is called by the 250 ms follow-up of the large view while the column is on screen. */
export function baueRack(strom) {
  const sp = rackSpeicher(strom);
  const w = el('div', 'rack');
  w.dataset.strom = String(strom);
  w.innerHTML = '<div class="rack-kopf"><span class="rack-titel">DRUM RACK</span></div>'
    + '<div class="rack-mitte"><div class="rack-grid" role="group" aria-label="Pads"></div>'
    + '<div class="rack-detail"><div class="rack-padkopf"><div class="rack-padname"></div></div><canvas class="rack-welle" aria-label="Waveform of the selected pad"></canvas></div></div>'
    + '<div class="rack-knoepfe"></div><div class="rack-hinweis" role="status"></div>';
  const kopf = w.querySelector('.rack-kopf'), gitter = w.querySelector('.rack-grid'), name = w.querySelector('.rack-padname');
  const welle = w.querySelector('.rack-welle'), hinweis = w.querySelector('.rack-hinweis');
  const menue = baueKitMenue(sp);
  const undo = el('button', 'tb tb-klein rack-undo', 'UNDO');
  undo.type = 'button'; undo.title = 'Take back the last change of a pad';
  undo.addEventListener('click', () => { sp.rueckgaengig(); });
  let kits = null, seiten = null, kitsSig = '', seitenSig = '';
  const hier = baueHier(sp, () => w, 'tb tb-klein rack-hier');
  kopf.append(menue, undo, hier.knoten);   // the mark last: where the head wraps it takes a line of its own, UNDO stays with the pages
  bindeGitter(gitter, sp);
  // HOLD sits with the pad's name: in the AMP group it was below the fold of a 1080 screen
  const gruppen = baueKnopfGruppen(w.querySelector('.rack-knoepfe'), sp, { schalterOrt: w.querySelector('.rack-padkopf') });
  const einspiel = baueEinspiel(strom);   // the play-in bar (W3-D): pad hits become a take block in the stream text
  // the bar sits right under the pads (above the knob groups): below the knobs it was out of sight at 1080 px and the raster could not be seen while playing in
  w.insertBefore(einspiel.wurzel, w.querySelector('.rack-knoepfe'));
  let welleZeichen = '';
  const resample = baueResample(sp);
  w.querySelector('.rack-detail').append(resample.knoten);
  const rf = bindeRackFokus({ wurzel: w, strom, pro: SEITE_PADS, seite: () => sp.seite, noten: () => sp.z?.pads });   // W3-C: the controller pads play the page shown here

  function zeichne() {
    const aktuell = basisKit(sp.z);
    zeichneKitMenue(menue, sp);
    const schnell = sp.schnell();
    if (!kits || kitsSig !== schnell.join('|')) {
      kitsSig = schnell.join('|');
      const neu = chipGruppe(schnell.map((k) => ({ wert: k, text: k })), { art: 'auswahl', klein: true, wert: aktuell, datenName: 'rackKit', beschriftung: 'Kits',
        beiWahl: (k) => { sp.waehleKit(k); } });
      neu.knoten.classList.add('rack-kits');
      if (kits) kits.knoten.replaceWith(neu.knoten); else kopf.insertBefore(neu.knoten, menue);
      kits = neu;
    }
    kits.setze(aktuell);
    const zahl = sp.seitenZahl(SEITE_PADS);
    if (!seiten || seitenSig !== String(zahl)) {
      seitenSig = String(zahl);
      const neu = chipGruppe(Array.from({ length: zahl }, (_, i) => ({ wert: i + 1, text: String(i + 1), titel: `Pads ${i * SEITE_PADS + 1} to ${(i + 1) * SEITE_PADS}` })),
        { art: 'reiter', wert: sp.seite + 1, datenName: 'rackSeite', beschriftung: 'Pages of pads', beiWahl: (n) => { sp.waehleSeite(n - 1); } });
      neu.knoten.classList.add('rack-seiten');
      if (seiten) seiten.knoten.replaceWith(neu.knoten); else kopf.insertBefore(neu.knoten, undo);
      seiten = neu;
    }
    seiten.setze(sp.seite + 1);
    hier.zeige();
    zeichneGitter(gitter, sp, SEITE_PADS, sp.seite);
    const n = sp.z?.rueckgaengig ?? 0;
    undo.textContent = n > 0 ? `UNDO ${n}` : 'UNDO';
    undo.disabled = n === 0;
    const pad = sp.gewaehlt();
    name.textContent = pad ? `${padText(pad, sp.z.pads)} · note ${pad.note}` : sp.z && sp.auswahl !== null ? `empty cell · note ${sp.auswahl}` : '';
    const daten = sp.welle(pad);
    const zeichen = `${pad?.note}|${pad?.welle}|${daten ? 1 : 0}|${welle.clientWidth}x${welle.clientHeight}`;
    if (zeichen !== welleZeichen) { welleZeichen = zeichen; zeichneWelle(welle, daten); }
    gruppen.zeige();
    resample.zeige();
    hinweis.textContent = sp.z ? '' : (sp.fehler ? `The rack does not answer: ${sp.fehler}` : '');
    rf.pruefe();
  }
  sp.abonniere(() => { if (w.isConnected) zeichne(); });
  return { wurzel: w, sp, auffrische() { sp.brauche(); einspiel.auffrische(); if (w.isConnected && !w.dataset.gezeichnet) { w.dataset.gezeichnet = '1'; zeichne(); } } };
}
