// TAKT-16 face in the housing (also the face of a free box, where the middle follows the kind of the selected track: an RB-338 track shows the 303 unit
// of rb_unit.js with its own REC, bank and strip, the right column then keeps the master only):
// three columns like the RB-338 box. Left: the track column (16 rows: name, playing slot, MUTE, MIX; a click selects the
// track). Middle: the TAKT face of the selected track (bar.js, unchanged). Right: the head `TRACK <n>`, the strip of the selected track (MIX, PAN,
// DELAY send, MUTE: a TAKT track has no stage of its own) and the master column (full set, DELAY FBACK). Strip writes are POST /maschine/kanal, never
// /maschine/live; a stand entry of an old stored box without master stages reads "off" and the first write creates the stage (the server does that).
// baueTaktGehaeuse(slot, ctx) -> { zeichne(), schliesse(), gehalten() }; ctx is the face context of gross.js plus `seite` (page state, `seite.spur`)
// and `beiAenderung?()` (the frame's redraw).
// A free box also has + TRACK, SWAP and REMOVE under the column, shows the instrument of each row, and while it is empty the starting sets instead of
// the three columns (free_tracks.js).
// REC (the play-in bar above the overview, recording_leiste.js, like the RB-338 unit): arms the take of the selected track (POST /maschine/aufnahme),
// ODUB/REPL is the mode of the next arm, UNDO PASS takes back the newest pass, REC ALL arms every track, the bar also holds the raster, STRENGTH, SWING, START and CLICK; UNDO / REDO (in the bar) (and Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y) take back / redo the hand edits of the
// pattern of the selected track (pattern_history.js: trigs, locks, euclid, LEN, SPEED, the overview, COPY and CLEAR; the kit knobs stay as the hand left them); while REC is lit the face's trig keys are pads (bar_eingabe.js) and the held
// pads are released before the disarm is posted and when the housing closes. Optional ctx: `fokus?(spur_id)`, `noten?` (the note sender).
// Track bank (right column, like an RB-338 unit): 16 keys of the selected track, track START/STOP, CHAIN, COPY, CLEAR, all with `spur: <track>`. A click on a
// filled key launches that track and clears the pin; shift or an empty key pins the pattern for editing (page state `seite.einheiten[nr].gewaehlt`). The face
// edits the pinned pattern, else the one the track waits for or plays, else the machine's edit pattern (bearbeitZiel). The frame bank launches the whole row.
import { el } from '../page_state.js';
import { cueMarke, cueMusterKlick } from '../cue.js';
import { baueKanal, TAKT_FELDER } from './channel.js';
import { baueSpurenSpalte } from './tracks_spalte.js';
import { deviceShort } from '../device_names.js';
import { baueTaktFace, panelVorgaben } from './bar.js';
import { baueTaktUebersicht } from './bar_uebersicht.js';
import { baueRbEinheit } from './rb_unit.js';
import { baueTaktEingabe } from './bar_eingabe.js';
import { neuerNotenSender } from './write.js';
import { baueKetteTaste } from './chain_key.js';
import { baueMusterTasten } from './pattern_key.js';
import { maschineAnsicht, bearbeitZiel } from './model.js';
import { neuerMusterVerlauf, verlaufTasten } from './pattern_history.js';
import { baueAufnahmeLeiste, pruefZelle } from './recording_leiste.js';
import { bkSpuren } from '../bk_slot.js';
import { bauePresetWahl } from './preset_choice.js';
import { baueKlangLeiste, bindeKlangAblage } from './bar_sound.js';
import { baueFreiSpuren } from './free_tracks.js';

/** The learn path of a track without the knob, "spur/<slot>/bk/" (bk_slot.js: the playback's bk tracks); '' where the core does not list the track. */
function lernBasis(projekt, spurId) {
  const i = bkSpuren(projekt).findIndex((s) => s.id === spurId);
  return i < 0 ? '' : `spur/${i + 1}/bk/`;
}
const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };

export function baueTaktGehaeuse(slot, ctx) {
  let zu = false, spurGebaut = null;
  const wurzel = el('div', 'tg-gehaeuse');
  const links = el('div', 'tg-spalte tg-links'), mitte = el('div', 'tg-spalte tg-mitte'), rechts = el('div', 'tg-spalte tg-rechts');
  const kopf = el('div', 'kz-kopf tg-kopf', `TRACK ${ctx.spur()}`);
  const streifenSlot = el('div', 'tg-streifen'), masterSlot = el('div', 'tg-master');
  const undo = taste('tb tg-undo', 'UNDO', 'Take back the last edit of the pattern of this track (Ctrl+Z)');
  const redo = taste('tb tg-redo', 'REDO', 'Do the edit again (Ctrl+Shift+Z)');
  const bankBlock = el('div', 'tg-bank-block'), bank = el('div', 'tg-bank'), bankReihe = el('div', 'tg-bank-reihe');
  const startTaste = taste('tb tg-start tb-play', 'START', 'Start this track with the selected pattern');
  const stoppTaste = taste('tb tg-stopp tb-stop', 'STOP', 'Stop this track at the grid');
  bankBlock.append(bank, bankReihe);
  rechts.append(kopf, bankBlock, streifenSlot, masterSlot);
  wurzel.append(links, mitte, rechts);
  slot.append(wurzel);

  const stand = () => ctx.stand();
  // choosing a track (column or overview): the page state changes, then the track is the controller focus
  function waehleSpur(nr) {
    if (ctx.seite) ctx.seite.spur = nr;
    if (ctx.beiAenderung) ctx.beiAenderung(); else zeichne();
    const id = stand()?.spuren?.[nr - 1]?.spur_id;
    if (id) ctx.fokus?.(id);
  }
  // the instrument of a track of a free box, named in the track column: the title of a Cypher Modular graph, else RB-338
  const geraetVon = (nr) => (ctx.projekt?.()?.spuren ?? []).find((x) => x.id === stand()?.spuren?.[nr - 1]?.spur_id)?.geraet;
  const spalte = baueSpurenSpalte(links, { sende: ctx.sende, platz: ctx.platz, melde: ctx.melde, stand, gewaehlt: () => ctx.spur(),
    waehle: (nr) => waehleSpur(nr),
    name: (nr) => { const g = stand()?.typ === 'frei' ? geraetVon(nr) : null; return !g ? '' : g.name === 'rb338' ? 'RB-338' : deviceShort(g.graph); } });
  // a free box gets its tracks here (free_tracks.js): + TRACK, SWAP, REMOVE under the column, the starting sets while it is empty
  const frei = ctx.typ === 'frei' || stand()?.typ === 'frei' ? baueFreiSpuren({ platz: ctx.platz, sende: ctx.sende, stand, spur: () => ctx.spur(), oeffneWahl: ctx.oeffneWahl,
    waehle: (nr) => waehleSpur(nr), graphVon: (nr) => { const g = geraetVon(nr); return g?.name === 'bk' ? g.graph : null; } }) : null;
  if (frei) { links.append(frei.fuss); frei.leer.hidden = true; wurzel.insertBefore?.(frei.leer, mitte); }
  const istLeer = () => !!frei && (stand()?.spuren?.length ?? 0) === 0;
  let recZuletzt = false;
  const aufn = () => stand()?.spuren?.[ctx.spur() - 1]?.aufnahme ?? null;
  const spurId = () => stand()?.spuren?.[ctx.spur() - 1]?.spur_id ?? null;
  // touching the housing makes the selected track the controller focus; a 303 unit (free box) reports its own track and is left alone here
  // A row of the track column or the overview selects its track on click (waehleSpur reports the new one), so the touch on it is left alone: else the old track
  // would go out first and the controller target would flutter. The strip inside a row does not select: it reports the selected track.
  wurzel.addEventListener('pointerdown', (e) => {
    const t = e?.target;
    if (t?.closest?.('.rb-einheit')) return;
    if (t?.closest?.('.ma-spur-zeile, .sz-kopf') && !t.closest('.ma-spur-streifen')) return;
    const id = spurId(); if (id) ctx.fokus?.(id);
  });
  let face = null;
  const verlauf = ctx.verlauf ?? neuerMusterVerlauf();   // the pattern history of this housing: one per place + track + slot
  const eigeneSeite = {};   // the pin without ctx.seite
  const pin = () => { const e = ctx.seite ? (ctx.seite.einheiten ??= {}) : eigeneSeite; return (e[ctx.spur()] ??= { gewaehlt: null }); };
  const lauf = () => stand()?.spuren?.[ctx.spur() - 1]?.lauf ?? null;
  const mSlot = () => bearbeitZiel(lauf(), pin().gewaehlt, ctx.editMuster());
  const ansicht = () => maschineAnsicht(stand(), ctx.platz).spuren[ctx.spur() - 1] ?? null;
  const kette = baueKetteTaste({ klasse: 'tg-kette tb', titel: 'Chain of this track: press pattern keys, press again to launch them in turn (Esc clears)',
    sende: (liste) => ctx.sende('/maschine/start', { platz: ctx.platz, kette: liste, spur: ctx.spur() }),
    stand: () => stand()?.spuren?.[ctx.spur() - 1]?.kette ?? null, beiAn: () => kopie.escape(), beiAenderung: () => zeichne() });
  const kopie = baueMusterTasten({ klasse: 'tg-kopie tb', beiAn: () => kette.escape(), beiAenderung: () => zeichne(),
    sende: (daten) => {
      // CLEAR or COPY onto a pattern of this track: the cell before it is kept for UNDO (taken out again when the server refuses)
      const beantwortet = face?.merkeMuster?.(daten.aktion === 'leeren' ? daten.muster : daten.nach, daten.aktion) ?? null;
      return Promise.resolve(ctx.sende('/maschine/muster', { platz: ctx.platz, ...daten, spur: ctx.spur(), nach_spur: ctx.spur() }))
        .then((r) => { beantwortet?.(r); return r; });
    },
    markiere: (r) => bankTasten?.forEach((b, i) => b.classList.toggle('quelle', r === i + 1)) });
  kopie.kopieren.classList.add('tg-kopie'); kopie.leeren.classList.add('tg-leeren', 'tb-gefahr');
  const bankTasten = Array.from({ length: 16 }, (_, i) => {
    const r = i + 1, b = taste('tg-muster tb tb-fuellt', String(r), `Pattern ${r} of this track`);
    b.dataset.muster = String(r);
    b.addEventListener('click', (e) => {
      if (kopie.nimm(r) || kette.nimm(r) || cueMusterKlick(e, ctx, r, ansicht()?.muster?.[i]?.zustand ?? 'leer', ctx.spur())) return;
      const startet = !e?.shiftKey && (ansicht()?.muster?.[i]?.zustand ?? 'leer') !== 'leer';
      pin().gewaehlt = startet ? null : r;   // a launch hands the edit target to the play state; shift or an empty key pins
      if (startet) ctx.sende('/maschine/start', { platz: ctx.platz, muster: r, spur: ctx.spur() });
      zeichne();
    });
    bank.append(b);
    return b;
  });
  startTaste.addEventListener('click', () => ctx.sende('/maschine/start', { platz: ctx.platz, muster: mSlot(), spur: ctx.spur() }));
  stoppTaste.addEventListener('click', () => ctx.sende('/maschine/stopp', { platz: ctx.platz, spur: ctx.spur() }));
  bankReihe.append(startTaste, stoppTaste, kette.knoten, kopie.kopieren, kopie.leeren);
  wurzel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (kopie.escape() || kette.escape())) { e.preventDefault?.(); e.stopPropagation?.(); }
  });
  const eingabe = baueTaktEingabe({ sender: ctx.noten ?? neuerNotenSender({ melde: ctx.melde }), platz: ctx.platz, spur: () => ctx.spur(),
    ton: () => face?.vorgabe?.().ton ?? 60, vel: () => face?.vorgabe?.().vel ?? 100 });
  // preset chooser of the selected TAKT track (preset_choice.js); hidden while no preset exists for the voice graph, and not on a 303 unit (it has its own)
  const presetWahl = bauePresetWahl({ ctx, nr: () => ctx.spur(), slots: () => [mSlot(), lauf()?.muster], speichern: false, grund: panelVorgaben });
  kopf.after(presetWahl.knoten);
  // the play-in bar of the selected track (recording_leiste.js) heads the middle column; a 303 unit of a free box has its own (rb_unit.js) and this one hides
  const leiste = baueAufnahmeLeiste({ platz: ctx.platz, nr: () => ctx.spur(), sende: ctx.sende, stand, pruef: () => pruefVon(ctx.spur()), editSlot: () => mSlot(),
    klassen: { reihe: 'tg-rec-reihe', rec: 'tg-rec', modus: 'tg-modus', undoPass: 'tg-undo-pass' }, nachTasten: [undo, redo],
    alle: () => true, vorAus: () => eingabe.aus(), beiScharf: () => { const id = spurId(); if (id) ctx.fokus?.(id); } });
  // the cell the raster has to fit, as the server checks it (pruefZelle): the one the selected track plays, else its first filled one
  function pruefVon(nr) {
    const sp = (ctx.projekt?.()?.spuren ?? []).find((x) => x.id === stand()?.spuren?.[nr - 1]?.spur_id);
    return pruefZelle(sp, stand()?.spuren?.[nr - 1]?.lauf);
  }
  // The middle face follows the kind of the selected track (a free box mixes both): an RB-338 track is a 303 unit with its own bank, REC, CHAIN and
  // strip, every other track the TAKT face. The unit is built for one track number, the TAKT face follows ctx.spur(); each is rebuilt only when needed.
  let mitteArt = null, mitteNr = 0, mitteBox = null;
  function artVon(nr) {
    if (stand()?.typ !== 'frei') return 'bk';
    const id = stand()?.spuren?.[nr - 1]?.spur_id, g = (ctx.projekt?.()?.spuren ?? []).find((x) => x.id === id)?.geraet;
    return g?.art === 'intern' && g?.name === 'rb338' ? 'rb' : 'bk';
  }
  function stelleMitte(art, nr) {
    if (art === mitteArt && (art === 'bk' || nr === mitteNr)) return;
    eingabe.aus(); recZuletzt = false;   // no pad stays down when the face changes
    face?.schliesse?.(); mitteBox?.remove();
    mitteBox = el('div', `tg-mitte-box tg-${art}`); mitte.append(mitteBox);
    face = art === 'rb' ? baueRbEinheit(mitteBox, { ...ctx, verlauf }, nr)
      : baueTaktFace(mitteBox, { ...ctx, verlauf, editMuster: mSlot, rec: () => (aufn() ? eingabe : null) });
    mitteArt = art; mitteNr = nr;
  }
  // the SAMPLE bar of the selected track (bar_sound.js) stands between the overview and the face; sounds dropped on a track land there too
  const klang = baueKlangLeiste({ platz: ctx.platz, nr: () => ctx.spur(), sende: ctx.sende, melde: ctx.melde, graph: () => stand()?.spuren?.[ctx.spur() - 1]?.klang ?? null });
  mitte.prepend(klang.knoten);
  bindeKlangAblage(wurzel, { gewaehlt: () => ctx.spur(), laden: (spur, felder) => klang.lade(spur, felder) });
  // overview of ALL tracks x the chosen range above the detail editor: a click on a cell sets a trig, a click on a name selects the track
  const uebersichtSlot = el('div', 'tg-uebersicht');
  mitte.prepend(uebersichtSlot);
  mitte.prepend(leiste.knoten);   // the play-in bar above the overview
  let leisteDa = true;
  const uebersicht = baueTaktUebersicht(uebersichtSlot, { ...ctx, verlauf }, {
    waehle: (nr) => waehleSpur(nr),
    vorgabe: (nr) => (nr === ctx.spur() ? face?.vorgabe?.() : null),
  });
  if (!istLeer()) stelleMitte(artVon(ctx.spur()), ctx.spur());
  undo.addEventListener('click', () => { if (!undo.disabled) face?.zurueck?.(); });
  redo.addEventListener('click', () => { if (!redo.disabled) face?.vor?.(); });
  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y anywhere in the housing (not in a field, not while REC is lit; the 303 unit of a free box has its own)
  wurzel.tabIndex = -1; wurzel.setAttribute('tabindex', '-1');   // a click on a blank spot keeps the focus in the housing
  verlaufTasten(wurzel, { aus: () => ctx.projektUndo === true || mitteArt === 'rb', bereit: (a) => !aufn() && !!face?.kann?.(a), zurueck: () => face?.zurueck?.(),
    vor: () => face?.vor?.() });
  const master = baueKanal(masterSlot, { sende: ctx.sende, platz: ctx.platz, ziel: 'master', melde: ctx.melde, stand: () => stand()?.kanal?.master ?? null });
  let streifen = null;

  // a TAKT track has no stage of its own; where a box (or the agent) gave one DIST, PCF or COMP, the strip shows it too and keeps it while the track
  // stays selected
  let streifenFelder = [];
  function felderVon(nr) {
    const k = stand()?.kanal?.[String(nr)];
    return [...TAKT_FELDER, ...(k?.dist > 0 ? ['dist'] : []), ...(k?.pcf?.an ? ['pcf'] : []), ...(k?.komp > 0 ? ['komp'] : [])];
  }
  function baueStreifen(nr) {
    streifen?.schliesse(); streifenSlot.replaceChildren();
    streifenFelder = felderVon(nr);
    streifen = baueKanal(streifenSlot, { sende: ctx.sende, platz: ctx.platz, ziel: nr, felder: streifenFelder, kopf: null, melde: ctx.melde,
      stand: () => stand()?.kanal?.[String(nr)] ?? null });
    spurGebaut = nr;
  }
  // the buttons follow every change of the history (a write of the face does not redraw the housing)
  function verlaufKnoepfe() {
    const scharf = aufn() !== null;
    undo.disabled = scharf || !face?.kann?.('zurueck'); redo.disabled = scharf || !face?.kann?.('vor');
  }
  const abmelden = verlauf.abonniere(verlaufKnoepfe);
  function zeichne() {
    if (zu) return;
    if (frei) {
      const leer = istLeer(), n = stand()?.spuren?.length ?? 0;
      frei.zeichne();
      frei.leer.hidden = !leer; links.hidden = mitte.hidden = rechts.hidden = leer;
      if (leer) { spalte.zeichne(); return; }
      if (ctx.spur() > n && ctx.seite) ctx.seite.spur = n;   // the selected track was removed
    }
    const nr = ctx.spur(), art = artVon(nr);
    stelleMitte(art, nr);
    for (const k of [kopf, bankBlock, streifenSlot]) k.hidden = art === 'rb';   // the unit brings its own head, bank and strip
    // ... and its own play-in bar: this one leaves the DOM (no second REC key, not even a hidden one) and comes back with the next TAKT track
    if (art === 'rb') { if (leisteDa) { leiste.knoten.remove(); leisteDa = false; } } else if (!leisteDa) { mitte.prepend(leiste.knoten); leisteDa = true; }
    if (nr !== spurGebaut || felderVon(nr).some((f) => !streifenFelder.includes(f))) baueStreifen(nr);
    kopf.textContent = `TRACK ${nr}`;
    kopf.dataset.ctlSpuren = spurId() ?? '';   // the CTL mark finds the head by track id
    // the colours of the controller (ctl_farben_stream.js faerbeGehaeuse): the knobs of the TAKT voice take the LED colour of their box; an RB-338 unit has no learn rows
    wurzel.dataset.ctlGrund = art === 'rb' ? '' : 'takt-stimme';   // ADR 048: the box colours of the TAKT voice panel (bar.js reads it for every tk-<cutid> graph too)
    const basis = art === 'rb' ? '' : lernBasis(ctx.projekt?.(), spurId());
    if ((wurzel.dataset.ctlBasis ?? '') !== basis) {
      wurzel.dataset.ctlBasis = basis;
      try { wurzel.dispatchEvent(new CustomEvent('ctl-gehaeuse', { bubbles: true })); } catch { /* no events here */ }
    }
    const a = aufn(), scharf = a !== null;
    if (recZuletzt && !scharf) eingabe.aus();   // REC went off elsewhere (the hand, a refusal): no pad stays down
    recZuletzt = scharf;
    leiste.zeichne();
    if (art === 'rb') presetWahl.knoten.hidden = true; else presetWahl.zeichne();
    verlaufKnoepfe();
    const ans = ansicht(), be = mSlot();
    bankTasten.forEach((b, i) => {
      const m = ans?.muster?.[i], wartetAuf = m?.zustand === 'spielt' && lauf()?.aendert === true;
      b.className = `tg-muster tb tb-fuellt ${m?.zustand ?? 'leer'}${i + 1 === be ? ' bearbeitet' : ''}${wartetAuf ? ' aendert' : ''}`;
      b.title = wartetAuf ? 'Your edit sounds from the next pass' : `Pattern ${i + 1} of this track`;
      b.setAttribute('aria-pressed', String(m?.zustand === 'spielt'));
      if (m?.farbe) b.style.setProperty('--ma-farbe', m.farbe);
      if (!ctx.keinCue) cueMarke(b, { maschine: { platz: ctx.platz, muster: i + 1, spur: ctx.spur() } });
    });
    startTaste.disabled = (ans?.muster?.[be - 1]?.zustand ?? 'leer') === 'leer';
    kette.zeichne(); kopie.zeichne();
    spalte.zeichne();
    klang.zeichne();
    uebersicht.zeichne();
    face.zeichne?.();
    streifen.zeichne(stand()?.kanal?.[String(nr)] ?? null);
    master.zeichne(stand()?.kanal?.master ?? null);
  }
  function schliesse() {
    if (zu) return;
    zu = true;
    abmelden(); eingabe.aus(); leiste.schliesse(); presetWahl.schliesse(); face?.schliesse?.(); uebersicht.schliesse(); spalte.schliesse(); streifen?.schliesse(); master.schliesse();
    klang.schliesse(); frei?.schliesse();
    wurzel.remove();
  }
  return { zeichne, schliesse, gehalten: () => face?.gehalten?.() ?? false };
}
