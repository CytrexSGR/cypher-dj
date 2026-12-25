// Machine frame (DOM): the compact frame of a DJ place. Nodes are built once and updated in place.
import { el } from '../page_state.js';
import { cueAn, cueKlick, cueMarke, cueTaste } from '../cue.js';
import { RASTER_M, bearbeitMuster } from './model.js';
import { knopf as drehknopf } from '../session/strip.js';
import { baueKanal } from './channel.js';
import { baueSpurenFeld } from './tracks_field.js';
import { baueKetteTaste, ketteText } from './chain_key.js';
import { baueMusterTasten } from './pattern_key.js';
import { baueBereichWahl } from './area_choice.js';
import { baueSequenzFenster } from './sequenz_window.js';
import { baueDeckKnoepfe } from './deck_knoepfe.js';
import { createScope } from '../scope/view.js';
import { placeWave } from '../scope/machine_wave.js';
import { pultPlaceIds } from '../pult.js';
import { baueLife } from './life.js';
import { baueGroove } from './groove.js';

const EINHEIT_KNOEPFE = [['cutoff', 'CUTOFF'], ['resonanz', 'RESO'], ['env_mod', 'ENV MOD'], ['decay', 'DECAY']];   // live keys of a 303 unit
const KNOPF_MITTE = 0.5;

let grossHaken = null;
/** The pop-up hook (set by the pop-up task): called as `f(platz, anker)`. Without a hook the ⤢ key is hidden. */
export function setzeMaschineGrossHaken(f) { grossHaken = typeof f === 'function' ? f : null; }

const knopf = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };

/**
 * Builds the frame into `wurzel`. `opt.sende(pfad, daten)` is the write chain of the place. `opt.kompakt` (default true): false builds the full frame
 * (track select and the face slot) for the pop-up. `opt.seite` is the page state of the place `{gewaehlt, spur}` (edit pattern, selected track), shared by
 * the compact and the full frame; `opt.beiAenderung()` is called when a key changes it (the owner redraws every frame of the place).
 * `opt.fokus(einheit?)` (optional) is called when a unit row, a row of the sequence window (compact frame) or a track key (full frame) is touched, with the 1-based track number.
 * Compact frame of an RB-338 only: one row per unit (`opt.live(platz, spur, key, wert)` for the four knobs, `opt.stand()` = the stand entry of the place
 * for the values that sound, `opt.melde` for refusals of the strip).
 * Returns `{zeichne(ansicht, info), bearbeit(), spur(), face}` (`face` is the face slot of the full frame, else null).
 */
export function baueRahmen(wurzel, platz, opt = {}) {
  const { sende } = opt;
  const kompakt = opt.kompakt !== false;
  const seite = opt.seite ?? { gewaehlt: null, spur: 1 };
  let ansicht = null, halt = false, momentan = false;
  const bearbeit = () => bearbeitMuster(ansicht, seite.gewaehlt);
  const geaendert = () => { if (opt.beiAenderung) opt.beiAenderung(); else if (ansicht) zeichne(ansicht, info0); };

  const kopf = el('div', 'ma-kopf');
  const buchstabe = el('span', 'ma-buchstabe'), wort = el('span', 'ma-wort'), gruppe = el('span', 'ma-gruppe');
  const gross = knopf('ma-gross', '⤢', 'Open the machine large: pattern editing and the face');
  gross.hidden = true;
  if (kompakt) gross.addEventListener('click', () => grossHaken?.(platz, wurzel));
  const ketteKopf = el('span', 'ma-kette');   // compact frame: the running machine chain as text
  ketteKopf.hidden = true;
  kopf.append(buchstabe, wort, gruppe, ketteKopf);
  const mitCue = opt.cue !== false;   // the CUE key of this place, the face keys follow it; a workbench module has no place to preview
  if (mitCue) kopf.append(cueTaste(`maschine:${platz}`));
  kopf.append(gross);
  // live picture of the sum of the place (scope/view.js); only where the caller names the ring channel (a workbench module has none)
  const scope = opt.scopeChannel ? createScope(kopf) : null;
  if (scope) kopf.insertBefore?.(scope.node, ketteKopf);
  // the oscilloscope of the place (scope/machine_wave.js): large in the pop-up, in the compact frame behind the WAVE key
  const wave = opt.scopeChannel ? placeWave(platz, opt.scopeChannel, { compact: kompakt }) : null;
  if (wave?.key) kopf.insertBefore?.(wave.key, gross);
  // compact frame: the visible range chips (bars 1 2 4 all) of the sequence window, right of the ⤢ key; the choice lives in `seite.bereich` (shared with the pop-up)
  const bereich = kompakt ? baueBereichWahl(kopf, { seite, beiAenderung: () => geaendert() }) : null;

  // full frame: CHAIN latch (collects bank keys, then posts the chain); the compact frame only shows a running chain
  const kette = kompakt ? null : baueKetteTaste({ klasse: 'ma-kette tb', titel: 'Chain: press pattern keys, press again to launch them in turn (Esc clears)',
    sende: (liste) => sende('/maschine/start', { platz, kette: liste }), stand: () => ansicht?.kette ?? null,
    beiAn: () => kopie?.escape(), beiAenderung: () => geaendert() });
  // full frame: COPY and CLEAR latches take the pattern keys too (a row is copied or cleared on every track)
  const kopie = kompakt ? null : baueMusterTasten({ klasse: 'ma-kopie tb', beiAn: () => kette?.escape(), beiAenderung: () => geaendert(),
    // the cells the row write replaces go into the pattern history first (opt.merkeMuster, gross.js), so UNDO of a housing takes a row COPY / CLEAR back
    sende: async (daten) => {
      const beantwortet = opt.merkeMuster?.(daten) ?? null;
      const r = await sende('/maschine/muster', { platz, ...daten });
      beantwortet?.(r);
      return r;
    }, markiere: (r) => muster?.forEach((b, i) => b.classList.toggle('quelle', r === i + 1)) });
  kopie?.leeren.classList.add('tb-gefahr');
  const bank = el('div', 'ma-bank');
  const muster = Array.from({ length: 16 }, (_, i) => {
    const r = i + 1, b = knopf('ma-muster tb tb-fuellt', String(r));
    b.dataset.muster = String(r);
    b.addEventListener('click', (e) => {
      if (kopie?.nimm(r) || kette?.nimm(r)) return;
      const zustand = ansicht?.muster?.[i]?.zustand ?? 'leer';
      seite.gewaehlt = r;
      if (!e?.shiftKey && zustand !== 'leer') {
        if (mitCue && cueAn(`maschine:${platz}`)) cueKlick({ maschine: { platz, muster: r } });
        else sende('/maschine/start', { platz, muster: r });
      }
      geaendert();
    });
    if (mitCue) cueMarke(b, { maschine: { platz, muster: r } });
    bank.append(b);
    return b;
  });

  const steuer = el('div', 'ma-steuer');
  const play = knopf('ma-play tb tb-play', 'PLAY', 'Start the edit pattern');
  play.addEventListener('click', () => { if (!play.disabled) sende('/maschine/start', { platz, muster: bearbeit() }); });
  const stopp = knopf('ma-stopp tb tb-stop', 'STOP', 'Stop the machine at the grid');
  stopp.addEventListener('click', () => sende('/maschine/stopp', { platz }));
  const raster = el('span', 'ma-raster');
  const rasterKnoepfe = RASTER_M.map(([wert, text]) => {
    const b = knopf('ma-r tb tb-klein', text, `Launch grid ${text}`);
    b.dataset.raster = wert;
    b.addEventListener('click', () => sende('/maschine/raster', { platz, raster: wert }));
    raster.append(b);
    return b;
  });
  const fill = knopf('ma-fill tb tb-fill', 'FILL', 'Fill while held; Enter toggles');
  const fillHalt = knopf('ma-fill-halt tb tb-fill', 'LATCH', 'Keep the fill on');
  const haltUm = () => {
    halt = !halt; momentan = false;
    fillHalt.setAttribute('aria-pressed', String(halt)); fillHalt.classList.toggle('an', halt);
    sende('/maschine/fill', { platz, an: halt ? 1 : 0 });
  };
  fill.addEventListener('pointerdown', (e) => {
    try { e?.target?.setPointerCapture?.(e.pointerId); } catch { /* no capture: the pointerup of the key still ends it */ }
    if (halt || momentan) return;
    momentan = true; sende('/maschine/fill', { platz, an: 1 });
  });
  const los = () => { if (!momentan) return; momentan = false; if (!halt) sende('/maschine/fill', { platz, an: 0 }); };
  for (const art of ['pointerup', 'pointercancel', 'lostpointercapture']) fill.addEventListener(art, los);
  fill.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault?.(); if (!e.repeat) haltUm(); } });
  fillHalt.addEventListener('click', haltUm);
  const perform = knopf('ma-perform tb', 'PERFORM', 'Perform: a launched pattern does not apply its kit (knob snapshot); your live knob settings stay');
  perform.addEventListener('click', () => sende('/maschine/befehle', { platz, label: 'Perform',
    befehle: [{ befehl: 'maschine_aendern', platz, perform: ansicht?.perform ? null : true }] }));
  steuer.append(play, stopp, raster, fill, fillHalt, perform);
  if (kette) {
    steuer.append(kette.knoten, kopie.kopieren, kopie.leeren);
    wurzel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && (kopie.escape() || kette.escape())) { e.preventDefault?.(); e.stopPropagation?.(); }
    });
  }
  wurzel.append(kopf);
  // LIFE and KEEP, under the head of every machine (compact, pop-up and workbench)
  const life = baueLife(platz, { sende, melde: opt.melde, beat: () => opt.beat?.() ?? null, muster: () => (ansicht ? bearbeit() : 1) });
  // GROOVE (groove.js): at the end of the LIFE row, so the head keeps its height
  const groove = baueGroove(platz, { sende });
  life.knoten.append(groove.knoten);
  wurzel.append(life.knoten);
  if (wave) wurzel.append(wave.box);
  wurzel.append(bank, steuer);
  // a compact place in a low window (1920 x 1080): LIFE stands at the end of the transport row, so the pattern below keeps its height
  const low = kompakt ? globalThis.matchMedia?.('(max-height: 1150px)') : null;
  const placeLife = () => { if (low.matches) steuer.append(life.knoten); else kopf.after(life.knoten); };
  if (low?.matches) placeLife();
  low?.addEventListener?.('change', placeLife);

  // compact frame of an RB-338: one row per unit with its playing slot, MUTE and MIX (the strip, /maschine/kanal) and four live knobs (/maschine/live)
  const einheitenBox = el('div', 'ma-einheiten');
  const einheiten = [];   // { nr, wurzel, lauf, streifen, knoepfe: { key: { k, gezeigt } } }
  function baueEinheit(nr) {
    const wurzelE = el('div', 'ma-einheit'); wurzelE.dataset.einheit = String(nr);
    wurzelE.addEventListener('pointerdown', () => opt.fokus?.(nr));   // touching a unit row: its track is the controller focus
    const kopfE = el('div', 'ma-einheit-kopf');
    const lauf = el('span', 'ma-einheit-lauf', '·');
    const ketteE = el('span', 'ma-einheit-kette'); ketteE.hidden = true;
    kopfE.append(el('span', 'ma-einheit-nr', `U${nr}`), lauf, ketteE);
    const kanalSlot = el('div', 'ma-einheit-kanal');
    const streifen = baueKanal(kanalSlot, { sende, platz, ziel: nr, kompakt: true, melde: opt.melde, stand: () => ansicht?.kanal?.[String(nr)] ?? null });
    const reihe = el('div', 'ma-einheit-knoepfe'), knoepfe = {};
    for (const [key, text] of EINHEIT_KNOEPFE) {
      const box = el('div', 'ma-knopf-box dk-box');   // the look of the knob row of the other machines (deck_knoepfe.js)
      const k = drehknopf(KNOPF_MITTE, (v) => opt.live?.(platz, nr, key, v),
        { klasse: 'knopf ma-knopf dk-knopf', label: text, titel: text, min: 0, max: 1, neutral: KNOPF_MITTE, schritt: 0.02, rund: 1000 });
      k.knoten.dataset.regler = key;
      const beschriftung = el('span', 'dk-text'); beschriftung.append(el('span', 'ma-knopf-name dk-name', text));
      box.append(k.knoten, beschriftung);
      reihe.append(box);
      knoepfe[key] = { k, gezeigt: null };
    }
    wurzelE.append(kopfE, kanalSlot, reihe);
    einheitenBox.append(wurzelE);
    return { nr, wurzel: wurzelE, lauf, ketteE, streifen, knoepfe };
  }
  function zeichneEinheiten(a) {
    const n = a.typ === 'rb338' ? Math.max(1, Math.min(2, a.spuren.length)) : 0;
    einheitenBox.hidden = n === 0;
    while (einheiten.length < n) einheiten.push(baueEinheit(einheiten.length + 1));
    while (einheiten.length > n) { const e = einheiten.pop(); e.streifen.schliesse(); e.wurzel.remove(); }
    for (const e of einheiten) {
      const s = a.spuren[e.nr - 1];
      e.lauf.textContent = s?.spielt ? String(s.spielt) : '·';
      e.ketteE.textContent = ketteText(s?.kette); e.ketteE.hidden = !e.ketteE.textContent;
      e.streifen.zeichne(a.kanal?.[String(e.nr)] ?? null);
      // a knob follows the value that sounds (the stand `werte`) when that value changed; a knob in the hand is left alone
      const werte = opt.stand?.()?.spuren?.[e.nr - 1]?.werte ?? {};
      for (const [key, r] of Object.entries(e.knoepfe)) {
        const w = werte[key];
        if (typeof w !== 'number' || !Number.isFinite(w) || w === r.gezeigt || r.k.gegriffen()) continue;
        r.gezeigt = w; r.k.setze(w);
      }
    }
  }
  if (kompakt) { einheitenBox.hidden = true; wurzel.append(einheitenBox); }
  // compact frame of a TAKT-16 or a free box: the small track field (tiles, MUTE per click), no knobs
  const spurFeld = kompakt ? baueSpurenFeld(wurzel, { sende, platz, stand: () => opt.stand?.() ?? null }) : null;
  // compact frame of a RAWLINE, LOWLINE, TAKT-16 or free box: the live knob row (deck_knoepfe.js) between the transport rows and the sequence window
  const deckKnoepfe = kompakt ? baueDeckKnoepfe(wurzel, { sende, platz, live: opt.live, stand: () => opt.stand?.() ?? null, projekt: () => opt.projekt?.() ?? null,
    editMuster: () => bearbeit(), seite, beiAenderung: () => geaendert(), melde: opt.melde }) : null;
  // compact frame: the live sequence window under the rows (fills the rest of the place)
  const sequenz = kompakt ? baueSequenzFenster(wurzel, { sende, platz, seite, fokus: opt.fokus, stand: () => opt.stand?.() ?? null, projekt: () => opt.projekt?.() ?? null,
    beat: () => opt.beat?.() ?? null, beiAenderung: () => geaendert(),
    sichtbar: () => !wurzel.hidden && !(typeof document !== 'undefined' && document.hidden === true) }) : null;

  // full frame only: track select (hidden for a one-track machine) and the face slot
  let spurTasten = [], spurUnterschrift = '', face = null, spuren = null;
  if (!kompakt) {
    spuren = el('div', 'ma-spuren');
    spuren.setAttribute('role', 'group'); spuren.setAttribute('aria-label', 'Track');
    face = el('div', 'ma-face');
    wurzel.append(spuren, face);
  }
  function zeichneSpuren(a) {
    const eigene = a.typ === 'rb338' ? [] : a.spuren;
    const u = JSON.stringify(eigene.map((s) => [s.nr, s.name]));
    if (u !== spurUnterschrift) {
      spurUnterschrift = u;
      spuren.replaceChildren();
      spurTasten = eigene.map((s) => {
        const b = knopf('ma-spur tb tb-klein', s.name || `T${s.nr}`, `${pultPlaceIds[platz - 1]}.${s.nr}`);
        b.dataset.spur = String(s.nr);
        b.addEventListener('click', () => { seite.spur = s.nr; opt.fokus?.(s.nr); geaendert(); });
        spuren.append(b);
        return b;
      });
    }
    // the TAKT housing (also a free box) draws its own track column, a one-track LOWLINE has no row; a RAWLINE keeps its one track key (not hidden)
    spuren.hidden = eigene.length === 0 || a.typ === 'takt16' || a.typ === 'frei' || a.typ === 'lowline';
    if (!a.spuren.some((s) => s.nr === seite.spur)) seite.spur = 1;
    for (const b of spurTasten) { const an = Number(b.dataset.spur) === seite.spur; b.classList.toggle('an', an); b.setAttribute('aria-pressed', String(an)); }
  }

  let info0 = {};
  function zeichne(a, info = {}) {
    ansicht = a; info0 = info;
    buchstabe.textContent = info.buchstabe ?? '';
    wort.textContent = a.wort;
    gruppe.textContent = info.gruppe ?? '';
    kopf.dataset.ctlSpuren = a.spuren.map((s) => s.spur_id).filter((id) => typeof id === 'string' && id !== '').join(' ');   // the CTL mark finds the head by track id
    ketteKopf.textContent = ketteText(a.kette); ketteKopf.hidden = !kompakt || !ketteKopf.textContent;
    kette?.zeichne(); kopie?.zeichne();
    life.zeichne(a);
    groove.zeichne(a);
    gross.hidden = !kompakt || !grossHaken || !a.da;
    scope?.set(a.da ? opt.scopeChannel : null);
    wave?.set(a.da);
    const be = bearbeit();
    muster.forEach((b, i) => {
      const m = a.muster[i];
      b.className = `ma-muster tb tb-fuellt ${m.zustand}${m.nr === be ? ' bearbeitet' : ''}`;
      b.setAttribute('aria-pressed', String(m.zustand === 'spielt'));
      if (m.farbe) b.style.setProperty('--ma-farbe', m.farbe);
    });
    play.disabled = !a.da || a.muster[be - 1].zustand === 'leer';
    stopp.classList.toggle('wartend', a.stoppWartet);
    rasterKnoepfe.forEach((b) => { const an = b.dataset.raster === a.raster; b.classList.toggle('an', an); b.setAttribute('aria-pressed', String(an)); });
    fill.classList.toggle('an', a.fill);
    perform.classList.toggle('an', a.perform);
    perform.setAttribute('aria-pressed', String(a.perform));
    if (kompakt) { zeichneEinheiten(a); spurFeld.zeichne(a); deckKnoepfe.zeichne(a); bereich.zeichne(); sequenz.zeichne(a); } else zeichneSpuren(a);
  }
  return { zeichne, bearbeit, spur: () => seite.spur, face };
}
