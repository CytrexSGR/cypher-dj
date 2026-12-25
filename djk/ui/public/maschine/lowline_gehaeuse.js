// LOWLINE housing (bass machine, one track `M<place>.1`): the head line (name, tempo, bank 1..16, START, STOP, CHAIN, COPY, CLEAR,
// and the pattern fields direction, length, swing) and the play-in bar (recording_leiste.js: REC, ODUB, UNDO PASS, UNDO, REDO, raster, STRENGTH, SWING, START, CLICK), the sound field k1..k21 drawn from the panel `lowline-stimme` (names, readouts, selectors as selects),
// the step row with its editor (lowline.js) and the strip of the track with the master column. TO DECK and TO STUDIO stay in the frame (gross.js).
// baueLowlineGehaeuse(slot, ctx) -> { zeichne(), schliesse(), gehalten() }; ctx is the face context of gross.js (platz, stand(), projekt(), editMuster(),
// sende, melde, live?(key, value, track), beat(), bpm(), fokus?(id), seite, beiAenderung?()).
// Knobs: while turned `ctx.live('k<n>', position, 1)` lets the sound follow; the cell kit (`regler`) is written once when the gesture ends. A knob of ten
// labels (Mod shape k20, Mod division k21) snaps to the ten stages i/9: the graph itself reads k21 as a continuous number of beats, the housing never
// offers one between two stages. A selector of n options writes its position i/(n-1). Locks: a knob marked `lock` is led by points of the pattern (a lane
// of its own in the cell; the accent switch k25 when a step has an accent), `lock` in its title says so.
import { el } from '../page_state.js';
import { cueMarke, cueMusterKlick } from '../cue.js';
import { bkSpuren } from '../bk_slot.js';
import { knopf } from '../session/strip.js';
import { steuerungen, parameterVon, vorgabeK, wertText } from '../panel.js';
import { diskretWert, diskretIndex } from '../panel_skala.js';
import { baueKanal, TAKT_FELDER } from './channel.js';
import { baueKetteTaste } from './chain_key.js';
import { baueMusterTasten } from './pattern_key.js';
import { gesteEnde } from './write.js';
import { maschineAnsicht, bearbeitZiel } from './model.js';
import { baueLowlineFace, baueZellenSchreiber, bauePlatzVerlauf, LL_BAHNEN, stufeVon, stufenPos } from './lowline.js';
import { verlaufTasten, verlaufSchluessel } from './pattern_history.js';
import { schrittBeats, SCHRITT_VORGABE } from './schritt_grid.js';
import { baueAufnahmeLeiste, pruefZelle } from './recording_leiste.js';
import { bauePresetWahl } from './preset_choice.js';
import { merkeGrundfarben, meldeGehaeuse } from '../ctl_grundfarbe.js';

export const LL_PANEL = 'lowline-stimme';
const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };
const EPS = 1e-6;
/** The learn path of the track without the knob, "spur/<slot>/bk/", the slot as the core numbers it (bk_slot.js: the playback's bk tracks); '' where the core does not list the track. */
function lernBasis(projekt, spurId) {
  const i = bkSpuren(projekt).findIndex((s) => s.id === spurId);
  return i < 0 ? '' : `spur/${i + 1}/bk/`;
}

const panelHol = new Map();   // panel name -> Promise<{panel, regler} | null>, read once per page load
/** For tests: forget the cached panels. */
export function vergissPanel() { panelHol.clear(); }
export function holePanel(name) {
  if (!panelHol.has(name)) panelHol.set(name, (async () => {
    try {
      const r = await fetch(`/graphen/panel?name=${encodeURIComponent(name)}`);
      if (!r.ok) return null;
      const j = await r.json();
      if (j?.panel) merkeGrundfarben(name, j.farben);   // ADR 048: the fixed colour of every box, shown even when no controller drives it
      return j?.panel ? { panel: j.panel, regler: j.regler ?? {} } : null;
    } catch { panelHol.delete(name); return null; }   // the page server is gone: ask again at the next open
  })());
  return panelHol.get(name);
}

/** The knob positions of the stage knobs: label count n (> 1) -> snaps to i/(n-1). */
const stufenZahl = (c) => (Array.isArray(c.scale?.labels) && c.scale.labels.length > 1 ? c.scale.labels.length : 0);

export function baueLowlineGehaeuse(slot, ctx) {
  let zu = false, streifenGebaut = false, klangGebaut = false;
  const wurzel = el('div', 'll-gehaeuse');
  wurzel.dataset.ctlGrund = LL_PANEL;   // the panel whose box colours the housing shows (ctl_farben_stream.js faerbeGehaeuse)
  const kopf = el('div', 'll-kopf'), kopf1 = el('div', 'll-kopf-reihe'), kopf2 = el('div', 'll-kopf-reihe');
  const titel = el('span', 'll-titel', 'LOWLINE'), tempo = el('span', 'll-tempo', '–');
  const raster = el('span', 'll-raster', '1/32'); raster.hidden = true; raster.title = 'Step grid of the edited pattern: 1/32 (GRID in the pattern fields)';   // shown only on a fine cell
  const bank = el('div', 'll-bank');
  const startTaste = taste('tb ll-start tb-play', 'START', 'Start the track with the selected pattern');
  const stoppTaste = taste('tb ll-stopp tb-stop', 'STOP', 'Stop the track at the grid');
  const undo = taste('tb ll-undo', 'UNDO', 'Take back the last edit of the pattern (Ctrl+Z)'), redo = taste('tb ll-redo', 'REDO', 'Do the edit again (Ctrl+Shift+Z)');
  const klang = el('div', 'll-klang'), schritteSlot = el('div', 'll-schritte-slot');
  const unten = el('div', 'll-unten'), streifenSlot = el('div', 'll-streifen'), masterSlot = el('div', 'll-master');
  kopf.append(kopf1, kopf2);   // the play-in bar (REC, ODUB, UNDO PASS, raster, STRENGTH, SWING, START, CLICK) joins as the third row
  unten.append(streifenSlot, masterSlot);
  wurzel.append(kopf, klang, schritteSlot, unten);
  slot.append(wurzel);

  const stand = () => ctx.stand();
  const spur0 = () => stand()?.spuren?.[0] ?? null;
  // touching the housing makes its track the controller focus (the REC key does too); the head carries the id for the CTL mark (ctl_track_marker.js)
  wurzel.addEventListener('pointerdown', () => { const id = spur0()?.spur_id; if (id) ctx.fokus?.(id); });
  const aufn = () => spur0()?.aufnahme ?? null;
  const eigeneSeite = {};   // the pin without ctx.seite
  const pin = () => { const e = ctx.seite ? (ctx.seite.einheiten ??= {}) : eigeneSeite; return (e[1] ??= { gewaehlt: null }); };
  const lauf = () => spur0()?.lauf ?? null;
  const mSlot = () => bearbeitZiel(lauf(), pin().gewaehlt, ctx.editMuster());
  const ansicht = () => maschineAnsicht(stand(), ctx.platz).spuren[0] ?? null;
  const redraw = () => { if (ctx.beiAenderung) ctx.beiAenderung(); else zeichne(); };
  const w = baueZellenSchreiber(ctx, mSlot, redraw);
  // UNDO / REDO of the pattern (pattern_history.js): every hand edit of the step face and COPY / CLEAR of the edited pattern keep the cell before them;
  // recorded passes stay with UNDO PASS, the knobs of the cell stay as the hand left them. The history belongs to place + track + pattern slot.
  const hist = bauePlatzVerlauf(ctx, w);
  const face = baueLowlineFace(schritteSlot, ctx, w, hist);

  // ---------- head line ----------
  const kette = baueKetteTaste({ klasse: 'll-kette tb', titel: 'Chain: press pattern keys, press again to launch them in turn (Esc clears)',
    sende: (liste) => ctx.sende('/maschine/start', { platz: ctx.platz, kette: liste, spur: 1 }), stand: () => spur0()?.kette ?? null,
    beiAn: () => kopie.escape(), beiAenderung: () => zeichne() });
  const kopie = baueMusterTasten({ klasse: 'll-kopie tb', beiAn: () => kette.escape(), beiAenderung: () => zeichne(),
    sende: (daten) => {
      // CLEAR or COPY onto a pattern of this track: the cell before it is kept for UNDO of that pattern (taken out again when the server refuses)
      const ziel = daten.aktion === 'leeren' ? daten.muster : daten.nach;
      const vorher = ziel === mSlot() ? w.zelle() : (w.spurObjekt()?.mzellen?.[ziel - 1] ?? null);
      const beantwortet = daten.aktion === 'leeren' && !vorher ? null : hist.merke(verlaufSchluessel(ctx.platz, 1, ziel, ctx.stand?.()?.gruppe_id), vorher);
      return Promise.resolve(ctx.sende('/maschine/muster', { platz: ctx.platz, ...daten, spur: 1, nach_spur: 1 })).then((r) => { beantwortet?.(r); return r; });
    },
    markiere: (r) => bankTasten?.forEach((b, i) => b.classList.toggle('quelle', r === i + 1)) });
  kopie.kopieren.classList.add('ll-kopie'); kopie.leeren.classList.add('ll-leeren', 'tb-gefahr');
  const bankTasten = Array.from({ length: 16 }, (_, i) => {
    const r = i + 1, b = taste('ll-muster tb tb-fuellt', String(r), `Pattern ${r}`);
    b.dataset.muster = String(r);
    b.addEventListener('click', (e) => {
      if (kopie.nimm(r) || kette.nimm(r) || cueMusterKlick(e, ctx, r, ansicht()?.muster?.[i]?.zustand ?? 'leer', 1)) return;
      const startet = !e?.shiftKey && (ansicht()?.muster?.[i]?.zustand ?? 'leer') !== 'leer';
      pin().gewaehlt = startet ? null : r;   // a launch hands the edit target to the play state; shift or an empty key pins
      if (startet) ctx.sende('/maschine/start', { platz: ctx.platz, muster: r, spur: 1 });
      zeichne();
    });
    bank.append(b);
    return b;
  });
  startTaste.addEventListener('click', () => ctx.sende('/maschine/start', { platz: ctx.platz, muster: mSlot(), spur: 1 }));
  stoppTaste.addEventListener('click', () => ctx.sende('/maschine/stopp', { platz: ctx.platz, spur: 1 }));
  kopf1.append(titel, tempo, raster, bank);
  const presetWahl = bauePresetWahl({ ctx, nr: () => 1, slots: () => [mSlot(), lauf()?.muster] });   // preset chooser (preset_choice.js)
  kopf1.insertBefore(presetWahl.knoten, bank);
  undo.addEventListener('click', () => { if (!undo.disabled) hist.zurueck(); });
  redo.addEventListener('click', () => { if (!redo.disabled) hist.vor(); });
  // the play-in bar of the track (recording_leiste.js): REC, ODUB/REPL, UNDO PASS, then UNDO / REDO of the hand edits, the raster, STRENGTH, SWING, START, CLICK
  const leiste = baueAufnahmeLeiste({ platz: ctx.platz, nr: 1, sende: ctx.sende, stand: () => stand(), pruef: () => pruefZelle(w.spurObjekt(), lauf()), editSlot: () => mSlot(),
    klassen: { reihe: 'll-rec-reihe', rec: 'll-rec', modus: 'll-modus', undoPass: 'll-undo-pass' }, nachTasten: [undo, redo],
    vorAus: () => face.recAus(), beiScharf: () => { const id = spur0()?.spur_id; if (id) ctx.fokus?.(id); } });
  kopf2.append(startTaste, stoppTaste, kette.knoten, kopie.kopieren, kopie.leeren, face.felder);
  kopf.append(leiste.knoten);
  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y anywhere in the housing (not in a field, not while REC is lit)
  wurzel.tabIndex = -1; wurzel.setAttribute('tabindex', '-1');   // a click on a blank spot keeps the focus in the housing
  verlaufTasten(wurzel, { aus: () => ctx.projektUndo === true, bereit: (a) => !aufn() && (a === 'zurueck' ? hist.kannZurueck() : hist.kannVor()),
    zurueck: () => hist.zurueck(), vor: () => hist.vor() });
  wurzel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (kopie.escape() || kette.escape())) { e.preventDefault?.(); e.stopPropagation?.(); }
  });

  // ---------- sound field ----------
  let flug = 0;   // knob writes in flight: the hand value stays until the write is answered
  const lokalWerte = {}, schmutzig = new Set(), knoepfe = {};   // knoepfe[param] = { c, box, wert, k?, wahl?, schalter? }
  let panelDaten = null;
  const zahl = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const zelleJetzt = () => w.zelle();
  // the value a knob shows: the hand > the value that sounds (stand `werte`) > the cell kit > the panel default
  const reglerWert = (param) => zahl(lokalWerte[param]) ?? zahl(spur0()?.werte?.[param]) ?? zahl(zelleJetzt()?.regler?.[param]);
  function schreibeRegler(param, wert) {
    const alt = zelleJetzt() ?? w.neueZelle();
    schmutzig.delete(param);
    flug++;
    return w.schreibe({ ...alt, regler: { ...(alt.regler ?? {}), [param]: wert } }).then((r) => {
      flug--;
      if (!r?.ok) for (const k of Object.keys(lokalWerte)) delete lokalWerte[k];
      zeichneKlang();   // the hand value is dropped here (not while dirty, held or in flight): the knob shows what sounds again
      return r;
    });
  }
  function beiKnopf(param, v) {
    lokalWerte[param] = v; schmutzig.add(param);
    const e = knoepfe[param];
    if (e) e.wert.textContent = wertText(e.c, param, v, panelDaten?.regler, null);
    ctx.live?.(param, v, 1);
  }
  function baueKlang(daten) {
    panelDaten = daten;
    const { panel } = daten;
    const titelText = new Map((panel.sections ?? []).map((s) => [s.id, s.title ?? s.id]));
    for (const s of panel.sections ?? []) {
      const sek = el('div', 'gruppe-box ll-sektion'); sek.dataset.sektion = s.id;
      sek.append(el('span', 'gruppe-name ll-sektion-name', String(titelText.get(s.id)).toUpperCase()));
      const reihe = el('div', 'll-sektion-reihe');
      for (const c of steuerungen({ sections: [s] })) {
        const param = parameterVon(c)[0];
        if (!param || !/^k\d+$/.test(param)) continue;
        const box = el('div', `ll-knopf-box ll-${c.type}`); box.dataset.regler = param;
        const name = el('span', 'll-knopf-name', c.label ?? param), wert = el('span', 'll-wert', '');
        const e = { c, box, wert, param };
        if (c.type === 'selector') {
          const n = (c.options ?? []).length;
          const wahl = el('select', 'll-wahl'); wahl.title = c.label ?? param;
          (c.options ?? []).forEach((o, i) => { const op = el('option', '', String(o)); op.setAttribute('value', String(i)); wahl.append(op); });
          wahl.addEventListener('change', () => {
            const i = Number(wahl.value);
            if (!Number.isInteger(i) || i < 0 || i >= n) { zeichneKlang(); return; }
            const v = diskretWert(i, n);
            lokalWerte[param] = v;
            ctx.live?.(param, v, 1);
            schreibeRegler(param, v);
          });
          e.wahl = wahl; box.append(name, wahl);
        } else if (c.type === 'switch') {
          e.schalter = el('span', 'll-schalter', 'OFF');   // the accent switch is led by the steps (k25): a display, not a hand control
          e.schalter.title = 'Set per step with ACCENT (the step row); this shows what the pattern leads';
          box.append(name, e.schalter);
        } else if (c.type === 'knob') {
          const n = stufenZahl(c);
          const neutral = n ? stufenPos(stufeVon(vorgabeK(c), n), n) : vorgabeK(c);
          const k = knopf(reglerWert(param) ?? vorgabeK(c), (v) => beiKnopf(param, v), { klasse: 'knopf ll-knopf', label: c.label ?? param,
            titel: c.label ?? param, min: 0, max: 1, neutral, rund: n ? 1e9 : 1000, schritt: n ? 1 / (n - 1) : 0.02,
            vonX: n ? (x) => stufenPos(stufeVon(x, n), n) : undefined });
          gesteEnde(k.knoten, () => { if (schmutzig.has(param)) schreibeRegler(param, lokalWerte[param]); });
          // the knob itself already ran beiKnopf(neutral) (strip.js dblclick: lokalWerte, ctx.live); this writes the cell
          k.knoten.addEventListener('dblclick', () => schreibeRegler(param, neutral));
          e.k = k; box.append(k.knoten, name, wert);
        } else continue;
        knoepfe[param] = e;
        reihe.append(box);
      }
      sek.append(reihe);
      klang.append(sek);
    }
    klangGebaut = true;
  }
  // a knob is locked when the cell leads it: a lane of its own with points (the accent switch: a step with an accent)
  function sperrenVon(param) {
    const nr = Number(param.slice(1)), z = zelleJetzt();
    const lane = (z?.huellkurven ?? []).find((h) => h.ziel === `geraet.k${nr}`);
    if (!lane?.punkte?.length) return 0;
    const b = LL_BAHNEN.find((x) => x.k === nr);
    if (!b) return lane.punkte.length;
    const neutral = (b.neutral - b.lo) / (b.hi - b.lo);
    return lane.punkte.filter((q) => Math.abs(q.wert - neutral) > EPS).length;
  }
  function zeichneKlang() {
    if (!klangGebaut) return;
    for (const [param, e] of Object.entries(knoepfe)) {
      if (flug === 0 && !schmutzig.has(param) && !e.k?.gegriffen()) delete lokalWerte[param];
      const { c } = e, v = reglerWert(param) ?? vorgabeK(c);
      const sp = sperrenVon(param);
      e.box.classList.toggle('lock', sp > 0);
      e.box.title = sp > 0 ? `${c.label ?? param}: lock, the pattern leads this knob on ${sp} step${sp === 1 ? '' : 's'}` : (c.label ?? param);
      if (e.wahl) { const i = String(diskretIndex(v, (c.options ?? []).length)); if (e.wahl.value !== i) e.wahl.value = i; }
      else if (e.schalter) { const an = sp > 0; e.schalter.textContent = an ? 'ON' : 'OFF'; e.schalter.classList.toggle('an', an); }
      else {
        if (!e.k.gegriffen()) e.k.setze(v);
        e.wert.textContent = wertText(c, param, v, panelDaten?.regler, null);
      }
    }
  }
  holePanel(LL_PANEL).then((d) => { if (zu || !d || klangGebaut) return; baueKlang(d); zeichneKlang(); meldeGehaeuse(wurzel); });   // the boxes stand now: paint the fixed colours (they may have arrived before)

  // ---------- strip and master ----------
  const master = baueKanal(masterSlot, { sende: ctx.sende, platz: ctx.platz, ziel: 'master', melde: ctx.melde, stand: () => stand()?.kanal?.master ?? null });
  const streifen = baueKanal(streifenSlot, { sende: ctx.sende, platz: ctx.platz, ziel: 1, felder: TAKT_FELDER, kopf: 'BASS', melde: ctx.melde,
    stand: () => stand()?.kanal?.['1'] ?? null });
  streifenGebaut = true;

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
    raster.hidden = !(schrittBeats(w.zelle()) < SCHRITT_VORGABE - EPS);
    const a = aufn(), scharf = a !== null;
    leiste.zeichne(); presetWahl.zeichne();
    undo.disabled = scharf || !hist.kannZurueck(); redo.disabled = scharf || !hist.kannVor();
    const ans = ansicht(), be = mSlot(), l = lauf();
    bankTasten.forEach((b, i) => {
      const m = ans?.muster?.[i], wartetAuf = m?.zustand === 'spielt' && l?.aendert === true;
      b.className = `ll-muster tb tb-fuellt ${m?.zustand ?? 'leer'}${i + 1 === be ? ' bearbeitet' : ''}${wartetAuf ? ' aendert' : ''}`;
      b.title = wartetAuf ? 'Your edit sounds from the next pass' : `Pattern ${i + 1}`;
      b.setAttribute('aria-pressed', String(m?.zustand === 'spielt'));
      if (m?.farbe) b.style.setProperty('--ma-farbe', m.farbe);
      if (!ctx.keinCue) cueMarke(b, { maschine: { platz: ctx.platz, muster: i + 1, spur: 1 } });
    });
    startTaste.disabled = (ans?.muster?.[be - 1]?.zustand ?? 'leer') === 'leer';
    kette.zeichne(); kopie.zeichne();
    zeichneKlang();
    face.zeichne();
    if (streifenGebaut) { streifen.zeichne(stand()?.kanal?.['1'] ?? null); master.zeichne(stand()?.kanal?.master ?? null); }
  }
  function schliesse() {
    if (zu) return;
    zu = true;
    leiste.schliesse(); presetWahl.schliesse(); face.schliesse(); streifen.schliesse(); master.schliesse();
    wurzel.remove();
  }
  return { zeichne, schliesse, gehalten: () => false };
}
