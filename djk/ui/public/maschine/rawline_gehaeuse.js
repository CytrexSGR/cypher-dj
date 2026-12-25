// RAWLINE housing (bass machine, one track `M<place>.1`): the head line (name, tempo, START, STOP, ECHO, FOLLOW; REC, ODUB, UNDO PASS and the play-in setting are the play-in bar, recording_leiste.js; transpose k17 and
// volume k23 are the OUTPUT box; the pattern keys 1..16 and CHAIN are those of the frame of gross.js, not repeated here), the knob groups of VOICE, STACK
// and BANDS ALL visible at once (no tabs, rawline_frame.js), the step face below them, and the strip of the track with the master column as a column on the right.
// The VOICE page (registered below) holds the knobs of the voice (rawline_knoepfe.js, bound to the knob table); the step face (rawline_schritte.js) goes to kontext.rasterSlot.
// baueRawlineGehaeuse(slot, ctx) -> { zeichne(), schliesse(), gehalten() }; ctx is the face context of gross.js (platz, stand(), projekt(), editMuster(),
// sende, melde, live?(key, value, track), beat(), bpm(), fokus?(id), seite, beiAenderung?()). TO DECK and TO STUDIO stay in the frame (gross.js).
// Knobs: while turned `ctx.live('k<n>', position, 1)` lets the sound follow; the cell kit (`regler`) is written once when the gesture ends.
// Locks: a knob is marked `lock` when a lane of the cell leads it (points that are not neutral); `lock` in its title says so.
import { bauePresetWahl } from './preset_choice.js';
import { el } from '../page_state.js';
import { bkSpuren } from '../bk_slot.js';
import { baueKanal, TAKT_FELDER } from './channel.js';
import { maschineAnsicht, bearbeitZiel } from './model.js';
import { baueZellenSchreiber } from './lowline.js';
import { RW_BAHNEN } from './rawline.js';
import { baueKnopfFeld } from './rawline_knoepfe.js';
import { baueRawlineFlaeche } from './rawline_schritte.js';
import { verlaufSchluessel, verlaufTasten } from './pattern_history.js';
import { baueSeitenRahmen, SEITEN_BAUER } from './rawline_frame.js';
import { RAWLINE_SEITEN } from './rawline_pages.js';
import { holeGrundfarben, meldeGehaeuse } from '../ctl_grundfarbe.js';
import { baueAufnahmeLeiste, pruefZelle } from './recording_leiste.js';

const taste = (klasse, text, titel) => { const b = el('button', `tb ${klasse}`, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };
const EPS = 1e-6;
/** The learn path of the track without the knob, "spur/<slot>/bk/", the slot as the core numbers it (bk_slot.js: the playback's bk tracks); '' where the core does not list the track. */
function lernBasis(projekt, spurId) {
  const i = bkSpuren(projekt).findIndex((s) => s.id === spurId);
  return i < 0 ? '' : `spur/${i + 1}/bk/`;
}
const ECHO_VORGABE = 0.35;   // the echo mix ECHO switches on to when no mix is remembered

// the sections of the VOICE page: knob numbers; `gross` are the main knobs (one size), all others share the smaller one. The order of the groups on the screen
// is by live importance (rawline.css `order`): FILTER, ENVELOPE, OUTPUT, TONE, then the groups of STACK and BANDS.
const SEKTIONEN = [
  { id: 'filter', name: 'FILTER', knoepfe: [9, 10, 2, 11], gross: [9, 10] },
  { id: 'ton', name: 'TONE', knoepfe: [1, 6, 7, 8], gross: [] },
  { id: 'huelle', name: 'ENVELOPE', knoepfe: [3, 4, 5, 12, 13, 14, 15, 16], gross: [3, 4, 5] },
];
const AUSGABE = { id: 'output', name: 'OUTPUT', knoepfe: [17, 23], gross: [] };   // transpose and volume, in the box style of the sections

/** One box of the knob rows (FILTER, TONE, ...): the name in the accent colour over a row of knob boxes. */
function baueSektion(knoepfe, s, klasse = 'rw-sektion') {
  const sek = el('div', klasse); sek.dataset.sektion = s.id;
  sek.style.setProperty?.('--n', String(s.knoepfe.length));   // free width is shared out by the number of knobs
  sek.append(el('span', 'rw-sektion-name', s.name), knoepfe.gruppe(s.knoepfe, { klasse: 'rw-sektion-reihe', gross: s.gross }));
  return sek;
}

/** The VOICE page: the knob sections (here) and the step face (in kontext.rasterSlot). kontext.flaeche gets the face (the housing reads it for REC). */
function baueVoiceSeite(slot, kontext) {
  const { ctx, schreiber, knoepfe } = kontext;
  const klang = el('div', 'rw-klang');
  for (const s of [...SEKTIONEN, AUSGABE]) klang.append(baueSektion(knoepfe, s));
  slot.append(klang);
  const flaecheSlot = el('div', 'rw-flaeche-slot');
  kontext.rasterSlot.append(flaecheSlot);
  const flaeche = baueRawlineFlaeche(flaecheSlot, ctx, schreiber);
  kontext.flaeche = flaeche;
  return { zeichne: () => flaeche.zeichne(), schliesse: () => { flaeche.schliesse(); kontext.flaeche = null; flaecheSlot.remove(); } };
}
SEITEN_BAUER.VOICE = baueVoiceSeite;

/** The page context of rawline_controls.js (positions 0..1) on the knob field of the housing: reads the sounding value, follows live, one write per gesture. */
function seitenKontext(kontext) {
  const { ctx, knoepfe } = kontext;
  return {
    wert: (nr) => knoepfe.wert(nr),
    live: (nr, pos) => { knoepfe.hand(nr, pos); ctx.live?.(`k${nr}`, pos, 1); },
    schreibe: (werte) => knoepfe.schreibeMehrere(werte),   // one gesture = one cell write = one undo step of the project
    schluessel: () => verlaufSchluessel(ctx.platz, 1, kontext.schreiber.mSlot(), ctx.stand?.()?.gruppe_id),   // the cell the page writes: its history ends with it
  };
}
// STACK and BANDS are built in rawline_stack.js / rawline_bands.js and found through the registry of rawline_pages.js
// (OUTPUT, transpose and volume, exists once: in the VOICE groups)
for (const name of ['stack', 'bands']) {
  SEITEN_BAUER[name.toUpperCase()] = (slot, kontext) => {
    const seite = RAWLINE_SEITEN[name](slot, seitenKontext(kontext));
    kontext.knoepfe.zeichne();   // the values of the new knobs
    return seite;
  };
}

export function baueRawlineGehaeuse(slot, ctx) {
  let zu = false, folge = false, echoMerke = null;
  const wurzel = el('div', 'rw-gehaeuse');
  wurzel.dataset.ctlGrund = 'rawline-stimme';   // the panel whose box colours the housing shows (ctl_farben_stream.js faerbeGehaeuse); the housing asks for them once
  holeGrundfarben('rawline-stimme').then(() => { if (!zu) meldeGehaeuse(wurzel); });   // the boxes stand already: paint when the colours are here
  const kopf = el('div', 'rw-kopf'), kopf1 = el('div', 'rw-kopf-reihe');
  const titel = el('span', 'rw-titel', 'RAWLINE'), tempo = el('span', 'rw-tempo', '–');
  const startTaste = taste('rw-start tb-play', 'START', 'Start the track with the selected pattern');
  const stoppTaste = taste('rw-stopp tb-stop', 'STOP', 'Stop the track at the grid');
  const echoTaste = taste('rw-echo', 'ECHO', 'Echo on or off; on again returns to the mix it had');
  const folgeTaste = taste('rw-folge', 'FOLLOW', 'Edit the pattern that plays (off: a pattern you pinned stays the one edited)');
  const seitenSlot = el('div', 'rw-seiten-slot'), rasterSlot = el('div', 'rw-raster-slot');
  const koerper = el('div', 'rw-koerper'), haupt = el('div', 'rw-haupt');
  const unten = el('div', 'rw-unten'), streifenSlot = el('div', 'rw-streifen'), masterSlot = el('div', 'rw-master');
  kopf.append(kopf1);
  unten.append(streifenSlot, masterSlot);
  haupt.append(seitenSlot, rasterSlot);
  koerper.append(haupt, unten);
  wurzel.append(kopf, koerper);
  slot.append(wurzel);

  const stand = () => ctx.stand();
  const spur0 = () => stand()?.spuren?.[0] ?? null;
  // touching the housing makes its track the controller focus (the REC key does too); the head carries the id for the CTL mark (ctl_track_marker.js)
  wurzel.addEventListener('pointerdown', () => { const id = spur0()?.spur_id; if (id) ctx.fokus?.(id); });
  // the pattern the frame keys pinned (ctx.seite.gewaehlt, set by a click on an empty key or with shift); without a page state of the place: none
  const gewaehlt = () => ctx.seite?.gewaehlt ?? null;
  const lauf = () => spur0()?.lauf ?? null;
  // FOLLOW: the pattern that plays (or waits) is the one edited, a pinned pattern does not count; off: a pinned pattern wins
  const mSlot = () => bearbeitZiel(lauf(), folge ? null : gewaehlt(), ctx.editMuster());
  const ansicht = () => maschineAnsicht(stand(), ctx.platz).spuren[0] ?? null;
  const redraw = () => { if (ctx.beiAenderung) ctx.beiAenderung(); else zeichne(); };
  const w = baueZellenSchreiber(ctx, mSlot, redraw);

  // a knob is locked when the cell leads it: a lane of its own with points that are not neutral
  function sperren(nr) {
    const lane = (w.zelle()?.huellkurven ?? []).find((h) => h.ziel === `geraet.k${nr}`);
    if (!lane?.punkte?.length) return 0;
    const b = RW_BAHNEN.find((x) => x.k === nr);
    if (!b) return lane.punkte.length;
    const neutral = (b.neutral - b.lo) / (b.hi - b.lo);
    return lane.punkte.filter((q) => Math.abs(q.wert - neutral) > EPS).length;
  }
  const knoepfe = baueKnopfFeld({ ctx, w, spur0, sperren });
  const kontext = { ctx, schreiber: w, knoepfe, spur0, flaeche: null, rasterSlot };
  const seiten = baueSeitenRahmen(seitenSlot, kontext);

  // ---------- head line ----------
  startTaste.addEventListener('click', () => ctx.sende('/maschine/start', { platz: ctx.platz, muster: mSlot(), spur: 1 }));
  stoppTaste.addEventListener('click', () => ctx.sende('/maschine/stopp', { platz: ctx.platz, spur: 1 }));
  // ECHO: off writes mix 0 and remembers the mix it had; on writes it back (0.35 when nothing is remembered)
  const echoWert = () => knoepfe.wert(29) ?? 0;
  function setzeEcho(v) { knoepfe.hand(29, v); ctx.live?.('k29', v, 1); knoepfe.schreibe(29, v); }
  echoTaste.addEventListener('click', () => {
    const jetzt = echoWert();
    if (jetzt > 0) { echoMerke = jetzt; setzeEcho(0); } else setzeEcho(echoMerke ?? ECHO_VORGABE);
  });
  folgeTaste.addEventListener('click', () => { folge = !folge; zeichne(); });
  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y anywhere in the housing (not in a field, not while REC is lit): the page history of the step face (pattern_history.js)
  wurzel.tabIndex = -1; wurzel.setAttribute('tabindex', '-1');   // a click on a blank spot keeps the focus in the housing
  verlaufTasten(wurzel, { aus: () => ctx.projektUndo === true, bereit: (a) => kontext.flaeche?.kann(a) ?? false, zurueck: () => kontext.flaeche?.zurueck(),
    vor: () => kontext.flaeche?.vor() });
  // the play-in bar (recording_leiste.js): REC, ODUB/REPL, UNDO PASS, QUANT LAST, the raster, STRENGTH, SWING, START, CLICK; the rate of a RAWLINE cell is RATE
  const leiste = baueAufnahmeLeiste({ platz: ctx.platz, nr: 1, sende: ctx.sende, stand: () => stand(), pruef: () => pruefZelle(w.spurObjekt(), lauf()), editSlot: () => mSlot(), gridWort: 'RATE',
    klassen: { reihe: 'rw-rec-reihe', rec: 'rw-rec', modus: 'rw-modus', undoPass: 'rw-undo-pass' },
    vorAus: () => kontext.flaeche?.recAus(), beiScharf: () => { const id = spur0()?.spur_id; if (id) ctx.fokus?.(id); } });
  kopf1.append(titel, tempo, startTaste, stoppTaste, echoTaste, folgeTaste);
  const presetWahl = bauePresetWahl({ ctx, nr: () => 1, slots: () => [mSlot(), lauf()?.muster] });   // preset chooser (preset_choice.js)
  kopf1.append(presetWahl.knoten);
  kopf.append(leiste.knoten);

  // ---------- strip and master ----------
  const master = baueKanal(masterSlot, { sende: ctx.sende, platz: ctx.platz, ziel: 'master', melde: ctx.melde, stand: () => stand()?.kanal?.master ?? null });
  const streifen = baueKanal(streifenSlot, { sende: ctx.sende, platz: ctx.platz, ziel: 1, felder: TAKT_FELDER, kopf: 'RAWLINE', melde: ctx.melde,
    stand: () => stand()?.kanal?.['1'] ?? null });

  function zeichne() {
    if (zu) return;
    w.abgleich();
    kopf.dataset.ctlSpuren = spur0()?.spur_id ?? '';
    // the colours of the controller (ctl_farben_stream.js faerbeGehaeuse): the housing names the learn path of its track; a change is painted at once
    const basis = lernBasis(ctx.projekt?.(), spur0()?.spur_id);
    if ((wurzel.dataset.ctlBasis ?? '') !== basis) {
      wurzel.dataset.ctlBasis = basis;
      try { wurzel.dispatchEvent(new CustomEvent('ctl-gehaeuse', { bubbles: true })); } catch { /* no events here */ }
    }
    const bpm = ctx.bpm?.();
    tempo.textContent = Number.isFinite(bpm) ? `${Math.round(bpm * 10) / 10} BPM` : '–';
    leiste.zeichne(); presetWahl.zeichne();
    const ans = ansicht(), be = mSlot(), l = lauf();
    startTaste.disabled = (ans?.muster?.[be - 1]?.zustand ?? 'leer') === 'leer';
    const spielt = l?.muster != null && !!w.zelle();
    titel.classList.toggle('rw-spielt', spielt);
    echoTaste.classList.toggle('an', echoWert() > 0); echoTaste.setAttribute('aria-pressed', String(echoWert() > 0));
    folgeTaste.classList.toggle('an', folge); folgeTaste.setAttribute('aria-pressed', String(folge));
    knoepfe.zeichne();
    seiten.zeichne();
    streifen.zeichne(stand()?.kanal?.['1'] ?? null); master.zeichne(stand()?.kanal?.master ?? null);
  }
  function schliesse() {
    if (zu) return;
    zu = true;
    leiste.schliesse(); presetWahl.schliesse(); seiten.schliesse(); streifen.schliesse(); master.schliesse();
    wurzel.remove();
  }
  return { zeichne, schliesse, gehalten: () => false, midiHerein: (datei) => kontext.flaeche?.midiHerein(datei) };
}
