// TAKT-16 / free box large view, overview: ALL tracks x the steps of the chosen range in one grid (drum machine style). A row is a track (its name selects the
// track for the detail editor below), a lit cell is a trig (brightness = velocity), a click on a cell sets or clears the trig of that track through the same
// edit as the face (bar_model.js `setzeTrig`, one whole-cell POST /maschine/zelle). Each track shows the pattern it edits (the pinned one, else the one it
// plays or waits for: bearbeitZiel), the running light of each track follows its own run state. The range chips are those of area_choice.js
// (`ctx.seite.bereich`), the page keys pin the window that holds a page.
// baueTaktUebersicht(slot, ctx, { waehle(nr), vorgabe?(nr) -> {ton, vel, laenge} }) -> { zeichne(), schliesse() }
// ctx is the face context of gross.js (stand(), projekt(), editMuster(), sende, melde, beat(), seite, beiAenderung?(), verlauf?: the pattern history of the
// housing, pattern_history.js: a click keeps the cell of THAT track and slot for UNDO; UNDO acts on the selected track).
// Mixed steps (S-FEIN): a track can stand on 1/32 next to tracks on 1/16. The columns are the FINEST step of the tracks (`viSb`), a coarser track spans `spanne` columns
// per cell, so equal times stand under each other; the window (the range chips, the page keys) counts in these view steps = the same beats for every row, and a bar
// is 4 / viSb view steps. A click on a cell writes the step of THAT track (its own step), a trig of a 1/32 track lasts one 1/32 step.
import { el } from '../page_state.js';
import { starteTakt } from '../session/waves.js';
import { laufSchritt, bearbeitZiel } from './model.js';
import { trigsAusZelle, setzeTrig, trigVorgabe } from './bar_model.js';
import { euklidSchluessel, euklidSchritte } from './bar_euklid.js';
import { schrittBeats } from './schritt_grid.js';
import { baueBereichWahl, bereichVon } from './area_choice.js';
import { baueGitter } from './gross_gitter.js';
import { fensterVon, spaltenFuer, seiteZuSchritt, seitenImFenster, trigZelle, laengeMax } from './gross_sequenz.js';
import { geisterSchritte, baueEinzaehler } from './recording_leiste.js';
import { neuerMusterVerlauf, verlaufSchluessel } from './pattern_history.js';
import { rowLabel } from './tracks_field.js';

const zelleSchritte = (z) => euklidSchritte(z);   // the steps of the cell at its own step, 2..128
const KOPF_PX = 72;

export function baueTaktUebersicht(slot, ctx, opt) {
  let zu = false, fest = null, gitter = null, gitterKey = '', fenster = { ab: 0, n: 16 }, breite = 0, abo = null, offen = 0;
  const eigeneSeite = {}, seite = ctx.seite ?? eigeneSeite;
  const verlauf = ctx.verlauf ?? neuerMusterVerlauf();
  const lokal = new Map();   // track -> { slot, basis, zelle }: the cell as written, until the project shows the server's version
  const wurzel = el('div', 'tu-uebersicht');
  const kopf = el('div', 'tu-kopf'), seitenReihe = el('div', 'tu-seiten'), gitterSlot = el('div', 'tu-gitter');
  const wort = el('span', 'tu-wort', 'OVERVIEW');
  const hinweis = el('span', 'tu-hinweis', 'Click a cell to set or clear a trig, a track name to edit it below');
  const wahl = baueBereichWahl(null, { seite, beiAenderung: () => { fest = null; if (ctx.beiAenderung) ctx.beiAenderung(); else zeichne(); } });
  const einzaehler = baueEinzaehler();
  kopf.append(wort, wahl.knoten, seitenReihe, einzaehler.knoten, hinweis);
  wurzel.append(kopf, gitterSlot);
  slot.append(wurzel);
  const seitenTasten = [];

  const stand = () => ctx.stand();
  const spuren = () => stand()?.spuren ?? [];
  function spurObjekt(nr) {
    const gid = stand()?.gruppe_id;
    return (ctx.projekt?.()?.spuren ?? []).filter((s) => s.ausgang?.art === 'gruppe' && s.ausgang.id === gid).sort((a, b) => a.nr - b.nr)[nr - 1] ?? null;
  }
  const gepinnt = (nr) => seite.einheiten?.[nr]?.gewaehlt ?? null;
  const laufVon = (nr) => spuren()[nr - 1]?.lauf ?? stand()?.lauf ?? null;
  const slotVon = (nr) => bearbeitZiel(spuren()[nr - 1]?.lauf, gepinnt(nr), ctx.editMuster());
  const projektZelle = (nr) => spurObjekt(nr)?.mzellen?.[slotVon(nr) - 1] ?? null;
  function zelleVon(nr) {
    const l = lokal.get(nr);
    if (l && l.slot === slotVon(nr)) return l.zelle;
    return projektZelle(nr);
  }

  // the new trig of step i on track nr: the selected track's TRIG defaults; a drum kit starts with its kick, a break track plays the slice of its place
  function stepVorgabe(nr, i) {
    const face = spuren()[nr - 1]?.face, v = opt.vorgabe?.(nr) ?? {};
    if (face?.kind === 'slice') return { ...v, ton: i % face.slices };
    if (face?.kind === 'drum' && v.ton === undefined) return { ...v, ton: (face.lanes.find((l) => l.ton === 36) ?? face.lanes[0]).ton };
    return v;
  }

  // ---------- writing: the same edit as the face (setzeTrig on the cell of the track, the whole cell once) ----------
  function schalte(nr, i) {
    const z = zelleVon(nr) ?? { name: `P${slotVon(nr)}`, farbe: slotVon(nr) - 1, art: 'midi', laenge_beats: 4, noten: [] };
    if (euklidSchluessel(z) !== null) { ctx.melde?.('Euclid is on for this track: switch it off to edit trigs'); return; }
    if (i >= zelleSchritte(z)) return;
    const trigs = trigsAusZelle(z, zelleSchritte(z));
    const sl = slotVon(nr);
    let neu;
    if (trigs[i]) neu = setzeTrig(z, i, null);
    else {
      const v = { ...trigVorgabe(z), ...stepVorgabe(nr, i) };
      const felder = {};
      for (const k of ['chance', 'bed', 'retrig']) if (v[k] !== undefined) felder[k] = v[k];
      neu = setzeTrig(z, i, felder, { ton: v.ton, vel: v.vel, laenge: v.laenge });
    }
    const merke = verlauf.merke(verlaufSchluessel(ctx.platz, nr, sl, ctx.stand?.()?.gruppe_id), zelleVon(nr), neu);   // the cell as it is now (null: nothing there yet)
    lokal.set(nr, { slot: sl, basis: projektZelle(nr), zelle: neu });
    offen++;
    zeichne();
    return ctx.sende('/maschine/zelle', { platz: ctx.platz, spur: nr, slot: sl, zelle: neu }).then((r) => {
      offen--;
      if (!r?.ok) { lokal.delete(nr); verlauf.verwirf(verlaufSchluessel(ctx.platz, nr, sl, ctx.stand?.()?.gruppe_id), merke); }
      zeichne();
    });
  }

  // ---------- drawing ----------
  // the view step: the finest step of all tracks; a track with a coarser step spans `spanne` view steps per cell (1 for all tracks of one step)
  const zeilenSb = () => spuren().map((_, i) => schrittBeats(zelleVon(i + 1)));
  // (only 1/16 and 1/32 are views: a step from outside, 1/6 or 1/2, draws as one cell per step or two, never mis-sized)
  const viSb = () => (zeilenSb().some((sb) => Math.abs(sb - 0.125) < 1e-9) ? 0.125 : 0.25);
  const spanneVon = (nr, sb = viSb()) => Math.max(1, Math.round(schrittBeats(zelleVon(nr)) / sb));
  // the longest track in view steps (at least one bar of the view step)
  function laengeAlle() { const sb = viSb(); return laengeMax(spuren().map((_, i) => zelleSchritte(zelleVon(i + 1)) * spanneVon(i + 1, sb)), sb); }
  // the playhead the window follows: that of the first playing track
  function lichtFenster() {
    for (let i = 0; i < spuren().length; i++) {
      const l = laufVon(i + 1);
      if (l && l.muster != null && l.muster === slotVon(i + 1)) { const st = laufSchritt(l, zelleVon(i + 1), ctx.beat?.()); return st === null ? null : st * spanneVon(i + 1); }   // in view steps
    }
    return null;
  }
  function aufbau() {
    const sp = spuren(), bereich = bereichVon(seite), L = laengeAlle(), sb = viSb();
    fenster = fensterVon({ bereich, laenge: L, lauf: lichtFenster(), fest, sb });
    const spalten = spaltenFuer({ n: fenster.n, breite: breite || 900, kopf: KOPF_PX, sb });
    const spannen = sp.map((_, i) => spanneVon(i + 1, sb));
    const key = [sp.map((s, i) => `${s.name ?? i}:${s.sample ?? ''}:${s.label ?? ''}`).join(','), fenster.ab, fenster.n, spalten, bereich, sb, spannen.join('')].join('/');
    if (gitter && key === gitterKey) return;
    gitter?.schliesse();
    gitterKey = key;
    gitter = baueGitter(gitterSlot, {
      zeilen: sp.map((s, i) => ({ kopf: rowLabel(s, i + 1), titel: s.sample || s.name || `Track ${i + 1}`, beiKopf: () => opt.waehle(i + 1), spanne: spannen[i], sb: schrittBeats(zelleVon(i + 1)) })),
      fenster, spalten, sb, dicht: sp.length > 16, beiZelle: (zi, s) => schalte(zi + 1, s),
    });
  }
  function seitenTasteBauen(anzahl) {
    while (seitenTasten.length < anzahl) {
      const p = seitenTasten.length, b = el('button', 'tu-seite tb tb-klein', String(p + 1));
      b.setAttribute('type', 'button'); b.title = `Steps ${p * 16 + 1} to ${p * 16 + 16}`;
      b.addEventListener('click', () => { fest = seiteZuSchritt(p); zeichne(); });
      seitenTasten.push(b); seitenReihe.append(b);
    }
    while (seitenTasten.length > anzahl) seitenTasten.pop().remove();
  }
  function zellen() {
    const sel = ctx.spur();
    spuren().forEach((s, i) => {
      const nr = i + 1, z = zelleVon(nr), L = zelleSchritte(z), trigs = trigsAusZelle(z, L), sp = spanneVon(nr);
      // the steps of THIS track inside the window (view steps / spanne)
      const geister = geisterSchritte(stand(), nr);   // the open notes of the take of this track
      for (let st = Math.floor(fenster.ab / sp); st < Math.ceil((fenster.ab + fenster.n) / sp); st++) gitter.setze(i, st, st >= L ? { aus: true } : { ...trigZelle(trigs[st]), geist: geister.has(st) });
      gitter.kopfZeigen(i, nr === sel);
      gitter.kopfStumm(i, !!stand()?.kanal?.[String(nr)]?.mute);
    });
  }
  function licht() {
    if (zu || !gitter) return;
    spuren().forEach((_, i) => {
      const nr = i + 1, l = laufVon(nr), z = zelleVon(nr);
      const spielt = !!l && l.muster != null && l.muster === slotVon(nr);
      const s = spielt ? laufSchritt(l, z, ctx.beat?.()) : null, sp = spanneVon(nr);   // s: the step of the track; its view step is s * sp
      gitter.lauf(i, s !== null && s * sp >= fenster.ab && s * sp < fenster.ab + fenster.n ? s : null);
    });
    if (fest === null) {   // the window follows the playhead
      const p = lichtFenster();
      if (p !== null && bereichVon(seite) !== 'all') {
        const neu = fensterVon({ bereich: bereichVon(seite), laenge: laengeAlle(), lauf: p, sb: viSb() });
        if (neu.ab !== fenster.ab) zeichne();
      }
    }
  }
  function takt() {
    const soll = spuren().some((_, i) => { const l = laufVon(i + 1); return !!l && l.muster != null; });
    if (soll && !abo) abo = starteTakt(licht);
    else if (!soll && abo) { abo(); abo = null; }
  }
  function zeichne() {
    if (zu) return;
    for (const [nr, l] of [...lokal]) if (offen === 0 && projektZelle(nr) !== l.basis) lokal.delete(nr);   // the project has the server's version
    breite = gitterSlot.clientWidth || breite;
    aufbau();
    seitenTasteBauen(Math.ceil(laengeAlle() / 16));
    const lit = new Set(seitenImFenster(fenster));
    seitenTasten.forEach((b, p) => { b.classList.toggle('an', lit.has(p)); b.setAttribute('aria-pressed', String(lit.has(p))); });
    wahl.zeichne();
    zellen();
    // the count-in of the armed unit: the selected one, else the first that counts
    einzaehler.zeige(stand(), spuren().some((x, i) => i + 1 === ctx.spur() && x?.aufnahme?.einzaehl != null) ? ctx.spur() : spuren().findIndex((x) => x?.aufnahme?.einzaehl != null) + 1);
    takt();
    licht();
  }
  const beobachter = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const b = gitterSlot.clientWidth;
    if (!zu && b && Math.abs(b - breite) > 8) zeichne();
  }) : null;
  beobachter?.observe(gitterSlot);
  return {
    zeichne,
    schliesse() { zu = true; beobachter?.disconnect(); if (abo) { abo(); abo = null; } wahl.schliesse(); gitter?.schliesse(); wurzel.remove(); },
  };
}
