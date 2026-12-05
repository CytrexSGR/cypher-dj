// PRODUCTION: the tempo lane above the marker strip. DOM elements (not canvas): one <button data-p="tempo-punkt" data-beat> per entry of the project field
// `tempo_karte` (and a bar <i data-p="tempo-rampe"> behind a ramp), sitting in the strip `tempo-leiste` (16 px, the same column as the ruler, so an entry is at
// beatZuX(st.ansicht, beat)). Pattern of marker_operation.js; the pure part (geometry, command lists, texts) is tempo_track.js.
//   drag           from 4 px, snapped to the arrangement GRID, display only until release, then ONE proj_aendern call with tempo_punkt_weg + tempo_punkt
//   double click   on an entry: in-place editor with bpm and ramp length (Enter keeps, Escape leaves); on the empty lane: a new entry at the snapped beat
//                  with the tempo that plays there
//   Delete/Backspace on a focused entry: tempo_punkt_weg
// While the core reports the map as `aus` or `uebersteuert` (`st.arr.tempo_karte`, task 18; absent before) the lane is greyed, says why and has the button
// that sends proj_transport {aktion: 'tempo_karte_an'}. The lane has two columns (wave 29 T2): the entry area `tempo-flaeche` (position relative, clips what
// scrolls out of it) and, only while there is something to say, the strip `tempo-streifen` with the status text and the button. The strip is beside the
// entries, never over them, so no entry lies under it at any scroll position. The lane changes the project only through ctx.aendere (the checker has the last word).
import { xZuBeat, rasten, rasterBeats, beatsProTakt } from './timeline.js';
import { tempoMarken, tempoLeisteZustand, tempoZielBeat, tempoZugErkannt, tempoZugBefehle, tempoEditorBefehle, tempoNeuBefehle, tempoLoeschBefehle,
  TEMPO_AN_AKTION, TEMPO_AN_TEXT } from './tempo_track.js';

export function bindeTempoSpur(ctx) {
  const { st, $ } = ctx;
  const leiste = $('tempo-leiste');
  if (!leiste) return;
  const punkte = new Map();     // beat key -> button
  const rampen = new Map();     // beat key -> bar
  let gezeichnet = null;        // JSON of what the buttons show (entries, state)
  let lage = null;              // key of the last positioning (view, width, drag)
  let bearbeitet = null;        // { beat, bpm, rampe } while the editor is open
  let zug = null;               // { beat, x0, aktiv }
  let nachZug = false;
  st.tempoEntwurf = null;       // { beat, ziel }: where a dragged entry is shown (display only)

  const schritt = () => rasterBeats(st.raster, beatsProTakt(st.projekt?.taktart));
  const schluessel = (b) => String(b);
  const zustand = () => tempoLeisteZustand(st.projekt, st.arr);
  const sende = (label, r) => {
    if (r.fehler) { ctx.melde(r.fehler, true); return Promise.resolve(false); }
    return r.befehle.length ? ctx.aendere(label, r.befehle) : Promise.resolve(true);
  };

  const flaeche = document.createElement('div');       // the entries, the ramp bars, the base tempo and the editor: clipped at the strip
  flaeche.className = 'p-tempo-flaeche'; flaeche.setAttribute('data-p', 'tempo-flaeche');
  const streifen = document.createElement('div');      // the status text and the button: a column beside the entry area
  streifen.className = 'p-tempo-streifen'; streifen.setAttribute('data-p', 'tempo-streifen'); streifen.hidden = true;
  const statusFeld = document.createElement('span');
  statusFeld.className = 'p-tempo-status'; statusFeld.setAttribute('data-p', 'tempo-status'); statusFeld.setAttribute('role', 'status'); statusFeld.hidden = true;
  const anKnopf = document.createElement('button');
  anKnopf.setAttribute('type', 'button'); anKnopf.className = 'p-tempo-an'; anKnopf.setAttribute('data-p', 'tempo-an'); anKnopf.textContent = TEMPO_AN_TEXT; anKnopf.hidden = true;
  anKnopf.addEventListener('click', async () => {
    const r = await ctx.holeJson?.('/proj/transport', { aktion: TEMPO_AN_AKTION });
    if (!r) return;
    if (r.status !== 200) ctx.melde(ctx.antwortText ? ctx.antwortText(r) : 'The tempo map could not be switched on', true);
    else if (r.j?.ok === false) ctx.melde(`The tempo map could not be switched on (${r.j.quittung?.grund || 'the core refused it'})`, true);   // 200 with ok:false: the core refused
  });
  const basisFeld = document.createElement('span');   // the base tempo at beat 0 (shown while no entry sits there)
  basisFeld.className = 'p-tempo-basis'; basisFeld.setAttribute('data-p', 'tempo-basis'); basisFeld.hidden = true;
  streifen.append(statusFeld, anKnopf);
  flaeche.append(basisFeld);
  leiste.append(flaeche, streifen);

  function schliesseEditor(zurueck) {
    if (!bearbeitet) return;
    const { beat, bpm, rampe } = bearbeitet;
    bearbeitet = null; lage = null;
    bpm.remove(); rampe.remove();
    const b = punkte.get(schluessel(beat));
    if (b) { b.hidden = false; if (zurueck) b.focus({ preventScroll: true }); }
  }
  function bestaetige() {
    if (!bearbeitet) return;
    const { beat, bpm, rampe } = bearbeitet;
    const r = tempoEditorBefehle(st.projekt, beat, bpm.value, rampe.value);
    if (r.fehler) { ctx.melde(r.fehler, true); return; }   // the editor stays open: the typed text is not lost
    schliesseEditor(true);
    sende('Edit tempo entry', r);
  }
  function oeffneEditor(beat) {
    const e = (st.projekt?.tempo_karte ?? []).find((x) => Math.abs(x.beat - beat) < 1e-9);
    if (!e || zustand().aus) return;
    schliesseEditor(false);
    const feld = (art, wert, titel, breite) => {
      const f = document.createElement('input');
      f.setAttribute('type', 'text'); f.className = 'p-tempo-feld'; f.setAttribute('data-p', `tempo-feld-${art}`); f.setAttribute('aria-label', titel);
      f.title = titel; f.value = wert; f.style.width = `${breite}px`;
      f.addEventListener('keydown', (ev) => {
        ev.stopPropagation();   // typing never reaches the page shortcuts
        if (ev.key === 'Enter') { ev.preventDefault(); bestaetige(); } else if (ev.key === 'Escape') { ev.preventDefault(); schliesseEditor(true); }
      });
      f.addEventListener('blur', () => setTimeout(() => {
        if (bearbeitet && document.activeElement !== bearbeitet.bpm && document.activeElement !== bearbeitet.rampe) schliesseEditor(false);
      }, 0));
      return f;
    };
    const bpm = feld('bpm', String(e.bpm), 'Tempo in BPM', 44), rampe = feld('rampe', e.rampe_beats === undefined ? '' : String(e.rampe_beats), 'Ramp length in beats (empty = a step)', 44);
    flaeche.append(bpm, rampe);
    bearbeitet = { beat: e.beat, bpm, rampe }; lage = null;
    punkte.get(schluessel(e.beat))?.setAttribute('hidden', '');
    bpm.focus();
    bpm.select?.();
  }

  function zugEnde(e, abbruch) {
    const z = zug;
    zug = null;
    if (!z?.aktiv) return;
    nachZug = true;
    setTimeout(() => { nachZug = false; }, 0);
    const ziel = abbruch ? z.beat : tempoZielBeat(z.beat, (e.clientX ?? z.x0) - z.x0, st.ansicht.pxProBeat, schritt());
    const r = tempoZugBefehle(st.projekt, z.beat, ziel);
    if (r.fehler || !r.befehle.length) { st.tempoEntwurf = null; if (r.fehler && !abbruch) ctx.melde(r.fehler, true); return; }
    st.tempoEntwurf = { beat: z.beat, ziel };
    Promise.resolve(ctx.aendere('Move tempo entry', r.befehle)).finally(() => { if (st.tempoEntwurf?.beat === z.beat) st.tempoEntwurf = null; });
  }

  function baueKnopf(beat) {
    const b = document.createElement('button');
    b.setAttribute('type', 'button'); b.className = 'p-tempo-punkt'; b.setAttribute('data-p', 'tempo-punkt'); b.setAttribute('data-beat', String(beat));
    b.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || zustand().aus) return;
      nachZug = false;
      zug = { beat, x0: e.clientX, aktiv: false };
      try { b.setPointerCapture?.(e.pointerId); } catch { /* no capture */ }
    });
    b.addEventListener('pointermove', (e) => {
      if (!zug || zug.beat !== beat) return;
      const dx = e.clientX - zug.x0;
      if (!zug.aktiv && tempoZugErkannt(dx)) zug.aktiv = true;
      if (zug.aktiv) st.tempoEntwurf = { beat, ziel: tempoZielBeat(beat, dx, st.ansicht.pxProBeat, schritt()) };
    });
    b.addEventListener('pointerup', (e) => zugEnde(e, false));
    b.addEventListener('pointercancel', (e) => zugEnde(e, true));
    b.addEventListener('click', () => { if (nachZug) nachZug = false; });
    b.addEventListener('dblclick', () => oeffneEditor(beat));
    b.addEventListener('keydown', (e) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && !zustand().aus) { e.preventDefault(); e.stopPropagation(); sende('Delete tempo entry', tempoLoeschBefehle(beat)); }
      else if (e.key === 'F2') { e.preventDefault(); e.stopPropagation(); oeffneEditor(beat); }
      else if (e.key === ' ') e.preventDefault();
    });
    b.addEventListener('keyup', (e) => { if (e.key === ' ') e.preventDefault(); });
    return b;
  }

  function baueNeu(m) {
    const alt = new Set(m.eintraege.map((e) => schluessel(e.quelle)));
    for (const [k, b] of punkte) if (!alt.has(k)) { b.remove(); punkte.delete(k); rampen.get(k)?.remove(); rampen.delete(k); }
    for (const e of m.eintraege) {
      const k = schluessel(e.quelle);
      let b = punkte.get(k);
      if (!b) { b = baueKnopf(e.quelle); punkte.set(k, b); flaeche.append(b); }
      b.textContent = e.label;   // text, never markup
      b.title = `${e.label} BPM at beat ${e.quelle}`;
      const ramp = e.rampe_beats !== undefined && e.rampe_beats > 1;
      let r = rampen.get(k);
      if (ramp && !r) { r = document.createElement('i'); r.className = 'p-tempo-rampe'; r.setAttribute('data-p', 'tempo-rampe'); rampen.set(k, r); flaeche.append(r); }
      else if (!ramp && r) { r.remove(); rampen.delete(k); }
      if (bearbeitet && Math.abs(bearbeitet.beat - e.quelle) < 1e-9) b.setAttribute('hidden', '');
    }
  }
  function setzeLage(m, z) {
    const a = st.ansicht, breite = ctx.breite(), en = st.tempoEntwurf;
    const key = `${a.beat0}|${a.pxProBeat}|${breite}|${en ? `${en.beat}:${en.ziel}` : ''}|${z.aus}`;
    if (key === lage) return;
    lage = key;
    for (const e of m.eintraege) {
      const k = schluessel(e.quelle), b = punkte.get(k), r = rampen.get(k);
      b.style.left = `${e.x}px`;
      b.hidden = !e.sichtbar || (bearbeitet && Math.abs(bearbeitet.beat - e.quelle) < 1e-9);
      b.classList.toggle('zieht', !!en && Math.abs(en.beat - e.quelle) < 1e-9);
      if (r) { r.style.left = `${e.x}px`; r.style.width = `${e.breite}px`; r.hidden = !e.sichtbar; }
    }
    if (bearbeitet) {
      const e = m.eintraege.find((x) => Math.abs(x.quelle - bearbeitet.beat) < 1e-9);
      if (e) { bearbeitet.bpm.style.left = `${e.x}px`; bearbeitet.rampe.style.left = `${e.x + 46}px`; }
    }
    leiste.classList.toggle('aus', z.aus);
    basisFeld.hidden = !m.basis || !m.basis.sichtbar;
    if (m.basis) { basisFeld.style.left = `${m.basis.x}px`; basisFeld.textContent = m.basis.label; basisFeld.title = `${m.basis.label} BPM at beat 0`; }
  }
  function zeichne() {
    const m = tempoMarken(st.projekt, st.ansicht, ctx.breite(), st.tempoEntwurf), z = zustand();
    const json = JSON.stringify([m.eintraege.map((e) => [e.quelle, e.bpm, e.rampe_beats]), z.aus, z.text]);
    if (json !== gezeichnet) {
      gezeichnet = json; lage = null;
      baueNeu(m);
      if (bearbeitet && !punkte.has(schluessel(bearbeitet.beat))) schliesseEditor(false);   // the entry is gone (deleted elsewhere, undone)
      statusFeld.textContent = z.aus || !m.eintraege.length ? z.text : '';
      statusFeld.hidden = !statusFeld.textContent;
      anKnopf.hidden = !z.aus;
      streifen.hidden = statusFeld.hidden && anKnopf.hidden;
      leiste.title = z.titel;
    }
    setzeLage(m, z);
  }

  leiste.setAttribute('role', 'group'); leiste.setAttribute('aria-label', 'Tempo map');
  leiste.addEventListener('dblclick', (e) => {
    if ((e.target !== leiste && e.target !== flaeche) || !st.projekt || st.projekt.live || zustand().aus) return;   // only the empty lane: an entry has its own double click
    const beat = Math.max(0, rasten(xZuBeat(st.ansicht, e.offsetX), schritt()));
    sende('Add tempo entry', tempoNeuBefehle(st.projekt, beat));
  });
  ctx.beimBild.push(zeichne);
}
