// Sequence window of a machine place (DOM): fills the lower part of the compact frame and runs with the machine. TAKT-16 / free box: a grid of tracks x steps
// (a label per track, click = MUTE). RB-338: one step row per unit with note names, accent, slide and tie. RAWLINE / LOWLINE: a small piano roll.
// The steps are drawn with the master design of the step (bedien/schritt.css: .sz-raster .sz-zeile .sz-kopf .sz); the roll has bar styles of its own.
// The model is sequenz_model.js. The steps are edited by hand here (deck_bindung.js: click, drag, shift / alt; deck_bearbeiten.js: the write paths of the large
// faces and the UNDO history); the label of a track is MUTE.
// Nodes are built when the structure changes (rows, window, columns); a content change only sets classes, and the playhead (requestAnimationFrame, only
// while the place is visible and a pattern plays) only moves one class per row.
// baueSequenzFenster(slot, { sende(pfad, daten), platz, stand() -> MEintrag | null, projekt() -> live project, beat() -> beat | null, seite, beiAenderung(),
//   sichtbar(), fokus?(nr) }) -> { knoten, zeichne(ansicht), schliesse() }
import { el, melde } from '../page_state.js';
import { pultPlaceIds } from '../pult.js';
import { sequenzAnsicht, kopfSchritt, fensterVon, zellKlasse } from './sequenz_model.js';
import { bearbeitMuster } from './model.js';
import { bereichVon } from './area_choice.js';
import { feldLabel } from './tracks_field.js';
import { taktKlassen } from './schritt_grid.js';
import { geisterSchritte, geisterNoten, baueEinzaehler } from './recording_leiste.js';
import { baueBearbeiter } from './deck_bearbeiten.js';
import { baueBindung } from './deck_bindung.js';
import { verlaufTasten } from './pattern_history.js';
const DICHT_AB = 2 * 16;   // more than two bars of steps: the grid draws dense cells (step count, not a knob limit)

const hatRaf = () => typeof requestAnimationFrame === 'function';

export function baueSequenzFenster(slot, opt) {
  const { sende, platz, seite } = opt;
  let zu = false, ansicht = null, ansichtA = null, bau = null, raf = 0;
  const wurzel = el('div', 'ma-seq'); wurzel.hidden = true;
  wurzel.setAttribute('role', 'group'); wurzel.setAttribute('aria-label', 'Sequence');
  const leiste = el('div', 'ma-seq-leiste');
  const info = el('span', 'ma-seq-info');
  const alle = el('button', 'ma-seq-alle tb tb-klein', 'ALL'); alle.setAttribute('type', 'button'); alle.hidden = true;
  alle.title = 'Show all tracks, also those without a pattern';
  alle.addEventListener('click', () => { seite.alleSpuren = !seite.alleSpuren; opt.beiAenderung?.(); });
  const einzaehler = baueEinzaehler();
  const rueck = el('button', 'ma-seq-undo tb tb-klein', 'UNDO'), vor = el('button', 'ma-seq-redo tb tb-klein', 'REDO');
  for (const [b, t] of [[rueck, 'Take back the last step edit (Ctrl+Z)'], [vor, 'Do the step edit again (Ctrl+Shift+Z)']]) { b.setAttribute('type', 'button'); b.title = t; b.disabled = true; }
  leiste.append(info, einzaehler.knoten, rueck, vor, alle);
  const flaeche = el('div', 'ma-seq-flaeche');
  wurzel.append(leiste, flaeche);
  slot.append(wurzel);

  // ---------- hand edit: the cell writer with its UNDO history, and the gestures on the steps ----------
  const ed = baueBearbeiter({ platz, sende, projekt: () => opt.projekt?.() ?? null, stand: () => opt.stand?.() ?? null, beiAenderung: () => zeichneVon(ansichtA) });
  const bindung = baueBindung({ ed, ansicht: () => ansicht, a: () => ansichtA, bau: () => bau, stand: () => opt.stand?.() ?? null, melde });
  const verlaufKnoepfe = () => { rueck.disabled = !ed.kannZurueck(); vor.disabled = !ed.kannVor(); };
  ed.abonniere(verlaufKnoepfe);
  rueck.addEventListener('click', () => { ed.zurueck(); });
  vor.addEventListener('click', () => { ed.vor(); });
  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y anywhere on the place; not in a text field, and not while a take runs (the take writes). The keys only reach the place when
  // something inside it has the focus: the place takes it (tabindex -1: never a Tab stop) and a press on the steps puts it there, because a cell is no control
  if (!slot.getAttribute?.('tabindex')) slot.setAttribute?.('tabindex', '-1');
  wurzel.addEventListener('pointerdown', () => slot.focus?.({ preventScroll: true }), true);
  verlaufTasten(slot, {
    bereit: (a) => (a === 'zurueck' ? ed.kannZurueck() : ed.kannVor()), zurueck: () => ed.zurueck(), vor: () => ed.vor(),
    aus: () => (opt.stand?.()?.spuren ?? []).some((s) => s?.aufnahme),
  });

  // ---------- building ----------
  const unterschrift = (v, f) => `${v.art}|${f.ab}|${f.n}|${v.sb ?? 0.25}|${v.zeilen.map((z) => `${z.nr}:${z.art ?? ''}:${z.spanne ?? 1}`).join(',')}`;
  function baueRaster(v, f) {
    const raster = el('div', `sz-raster${f.n > DICHT_AB || v.zeilen.length > 8 ? ' dicht' : ''}`);
    raster.style.setProperty('--sz-spalten', String(f.n));
    const zeilen = v.zeilen.map((z) => {
      const zeile = el('div', 'sz-zeile');
      let kopf;
      if (v.art === 'raster') {
        kopf = el('button', 'sz-kopf ma-spur-kachel'); kopf.setAttribute('type', 'button'); kopf.dataset.spur = String(z.nr);
        kopf.addEventListener('click', () => {
          const stumm = !!opt.stand?.()?.kanal?.[String(z.nr)]?.mute;
          sende('/maschine/kanal', { platz, ziel: z.nr, mute: !stumm });
        });
      } else { kopf = el('span', 'sz-kopf', `U${z.nr}`); }
      zeile.append(kopf);
      zeile.addEventListener('pointerdown', () => opt.fokus?.(z.nr));   // touching a row: its track is the controller focus (and the chosen track of the place)
      // a row with a coarser step than the view (1/16 next to 1/32) has one cell per `spanne` columns, so equal times stand under each other
      const spanne = z.spanne ?? 1;
      const zellen = Array.from({ length: Math.ceil(f.n / spanne) }, (_, j) => {
        const c = el('div', 'sz'); if (spanne > 1) c.style.gridColumn = `span ${spanne}`;
        zeile.append(c); bindung.zelle(c, z.nr, j, spanne); return { c, basis: null, vel: null, text: null, lauf: false };
      });
      zeile.dataset.zeile = String(z.nr);
      raster.append(zeile);
      return { nr: z.nr, zeile, kopf, zellen, kopfSchritt: null };
    });
    flaeche.replaceChildren(raster);
    return { art: v.art, raster, zeilen };
  }
  function baueRolle() {
    const box = el('div', 'ma-rolle');
    const gitter = el('div', 'ma-rolle-gitter');
    const kopf = el('div', 'ma-rolle-kopf');
    const balken = el('div', 'ma-rolle-noten');
    kopf.hidden = true;
    box.append(gitter, balken, kopf);
    bindung.rolle(box);
    flaeche.replaceChildren(box);
    return { art: 'rolle', box, gitter, kopf, balken, kopfSchritt: null, inhalt: null };
  }

  // ---------- filling ----------
  function fuelleRaster(v, f) {
    bau.raster.classList.toggle('dicht', f.n > DICHT_AB || v.zeilen.length > 8);
    v.zeilen.forEach((z, r) => {
      const b = bau.zeilen[r];
      b.zeile.classList.toggle('stumm', z.stumm);
      b.zeile.title = `${z.spur?.name || `${pultPlaceIds[platz - 1]}.${z.nr}`} · pattern ${z.slot}${z.stumm ? ' (muted)' : ''}`;
      if (v.art === 'raster') {
        const t = feldLabel(z.spur, z.nr);
        if (b.kopf.textContent !== t) b.kopf.textContent = t;
        b.kopf.classList.toggle('an', z.spielt && z.hat);
        b.kopf.setAttribute('aria-pressed', String(z.stumm));
      } else b.kopf.classList.toggle('an', z.spielt);
      const spanne = z.spanne ?? 1, geister = geisterSchritte(opt.stand?.(), z.nr);   // the open notes of the take: dashed cells
      for (let j = 0; j < b.zellen.length; j++) {
        const i = Math.floor(f.ab / spanne) + j, c = z.zellen[i], k = b.zellen[j];   // i: the step of the ROW (its own step), j: the cell of the window
        const basis = zellKlasse(i, c, z.laenge, z.sb ?? 0.25) + (i < z.laenge && geister.has(i) ? ' geist' : ''), vel = c?.an ? c.vel.toFixed(2) : '', text = c?.text ?? '';
        if (k.basis !== basis || k.vel !== vel || k.text !== text) {
          if (k.vel !== vel) { if (vel) k.c.style.setProperty('--sz-vel', vel); else k.c.style.removeProperty('--sz-vel'); }
          if (k.text !== text) { k.c.replaceChildren(); if (text) k.c.append(el('span', 'sz-text', text)); }
          k.basis = basis; k.vel = vel; k.text = text;
          k.c.className = `sz ${basis}${k.lauf ? ' lauf' : ''}`.trimEnd();
        }
      }
    });
  }
  function fuelleRolle(v, f) {
    const z = v.zeilen[0], hand = bindung.fest(), r = hand ? { ...z.rolle, lo: hand.lo, hi: hand.hi } : z.rolle, hoehe = Math.max(1, r.hi - r.lo + 1);   // a drag holds the pitch range
    bau.lo = r.lo; bau.hi = r.hi;
    const geisterN = geisterNoten(opt.stand?.(), z.nr);
    const sig = JSON.stringify([f.ab, f.n, v.sb ?? 0.25, r.lo, r.hi, r.noten.map((n) => [n.i, n.ton, n.len, n.akzent, n.slide]), geisterN.map((g) => [g.schritt, g.ton])]);
    bau.box.classList.toggle('stumm', z.stumm);
    if (bau.inhalt === sig) return;
    bau.inhalt = sig;
    bau.gitter.replaceChildren();
    for (let t = r.hi; t >= r.lo; t--) {
      const zeile = el('div', `ma-rolle-zeile${[1, 3, 6, 8, 10].includes(((t % 12) + 12) % 12) ? ' schwarz' : ''}${t % 12 === 0 ? ' c' : ''}`);
      zeile.style.top = `${(r.hi - t) / hoehe * 100}%`; zeile.style.height = `${100 / hoehe}%`;
      bau.gitter.append(zeile);
    }
    const proViertel = Math.max(1, Math.round(1 / (v.sb ?? 0.25)));
    for (let i = f.ab; i < f.ab + f.n; i += proViertel) {   // beat and bar lines (a bar = 4 beats)
      const l = el('div', `ma-rolle-linie${taktKlassen(i, v.sb ?? 0.25) === 'takt' ? ' takt' : ''}`);
      l.style.left = `${(i - f.ab) / f.n * 100}%`;
      bau.gitter.append(l);
    }
    bau.balken.replaceChildren();
    for (const n of r.noten) {
      const bis = n.i + n.len;
      if (bis <= f.ab || n.i >= f.ab + f.n) continue;
      const von = Math.max(n.i, f.ab), b = el('div', `ma-rolle-note${n.akzent ? ' akzent' : ''}${n.slide ? ' slide' : ''}`);
      b.style.left = `${(von - f.ab) / f.n * 100}%`; b.style.width = `${(Math.min(bis, f.ab + f.n) - von) / f.n * 100}%`;
      b.style.top = `${(r.hi - n.ton) / hoehe * 100}%`; b.style.height = `${100 / hoehe}%`;
      bau.balken.append(b);
    }
    for (const g of geisterN) {   // open notes of the take: a dashed bar of one step at the pitch
      if (g.schritt < f.ab || g.schritt >= f.ab + f.n || !Number.isFinite(g.ton) || g.ton < r.lo || g.ton > r.hi) continue;
      const b = el('div', 'ma-rolle-note geist');
      b.style.left = `${(g.schritt - f.ab) / f.n * 100}%`; b.style.width = `${1 / f.n * 100}%`;
      b.style.top = `${(r.hi - g.ton) / hoehe * 100}%`; b.style.height = `${100 / hoehe}%`;
      bau.balken.append(b);
    }
    bau.kopf.style.width = `${100 / f.n}%`;
    bau.kopfSchritt = null;
  }

  // ---------- the playhead ----------
  function setzeKopf(f, beat) {
    if (!ansicht || !bau) return;
    if (bau.art === 'rolle') {
      const i = kopfSchritt(ansicht.zeilen[0], beat), im = i !== null && i >= f.ab && i < f.ab + f.n ? i : null;
      if (im !== bau.kopfSchritt) {
        bau.kopfSchritt = im;
        bau.kopf.hidden = im === null;
        if (im !== null) bau.kopf.style.left = `${(im - f.ab) / f.n * 100}%`;
      }
      return;
    }
    ansicht.zeilen.forEach((z, r) => {
      const b = bau.zeilen[r];
      const i = kopfSchritt(z, beat), j = i !== null && i >= f.ab && i < f.ab + f.n ? Math.floor((i - f.ab) / (z.spanne ?? 1)) : null;
      if (j === b.kopfSchritt) return;
      if (b.kopfSchritt !== null) { const k = b.zellen[b.kopfSchritt]; if (k) { k.lauf = false; k.c.classList.remove('lauf'); } }
      if (j !== null) { const k = b.zellen[j]; k.lauf = true; k.c.classList.add('lauf'); }
      b.kopfSchritt = j;
    });
  }
  // the step the window follows: the first row that has a playhead
  function fuehrer(beat) {
    for (const z of ansicht.zeilen) { const i = kopfSchritt(z, beat); if (i !== null) return i; }
    return null;
  }
  const beatJetzt = () => { try { return opt.beat?.() ?? null; } catch { return null; } };
  function lauft() { return !!ansicht && ansicht.zeilen.some((z) => z.spielt && z.zelle); }

  function rahmenLauf() {
    raf = 0;
    if (zu || !ansicht || !opt.sichtbar?.() || !lauft()) return;
    const beat = beatJetzt(), f = fensterVon(bereichVon(seite), ansicht.laenge, fuehrer(beat), ansicht.sb ?? 0.25);
    if (bau && (f.ab !== bau.ab || f.n !== bau.n)) { zeichneVon(ansichtA); return; }   // the playhead turned the page
    if (bau) setzeKopf(f, beat);
    if (hatRaf()) raf = requestAnimationFrame(rahmenLauf);
  }
  const starteLauf = () => { if (!raf && !zu && hatRaf() && opt.sichtbar?.() && lauft()) raf = requestAnimationFrame(rahmenLauf); };

  // ---------- drawing ----------
  function zeichneVon(a) {
    ansichtA = a;
    if (zu) return;
    const e = opt.stand?.() ?? null;
    ed.abgleich();
    const v = a?.da ? sequenzAnsicht(a, e, ed.projektMit(opt.projekt?.() ?? null), { bearbeit: bearbeitMuster(a, seite.gewaehlt), alle: !!seite.alleSpuren }) : null;
    ansicht = v;
    wurzel.hidden = !v;
    if (!v) { bindung.beende(); bau = null; flaeche.replaceChildren(); return; }
    const beat = beatJetzt(), f = fensterVon(bereichVon(seite), v.laenge, fuehrer(beat), v.sb ?? 0.25);
    const sig = unterschrift(v, f);
    if (!bau || bau.sig !== sig) {
      // the grid is rebuilt: a gesture that is still running loses its element (the window turned a page under a drag), so it ends here, its preview is
      // dropped (that redraws, hence the second pass) and the lift later writes nothing
      if (bindung.beende()) { zeichneVon(a); return; }
      bau = v.art === 'rolle' ? baueRolle() : baueRaster(v, f);
      bau.sig = sig;
    }
    bau.ab = f.ab; bau.n = f.n;
    alle.hidden = !v.alle.moeglich;
    alle.classList.toggle('an', v.alle.an); alle.setAttribute('aria-pressed', String(v.alle.an));
    alle.textContent = v.alle.an || !v.alle.versteckt ? 'ALL' : `ALL +${v.alle.versteckt}`;
    const muster = v.art === 'einheiten' ? v.zeilen.map((z) => `U${z.nr} P${z.slot}`).join(' ') : v.zeilen[0] ? `P${v.zeilen[0].slot}` : '';
    info.textContent = `${muster} · ${f.n === v.laenge ? v.laenge : `${f.ab + 1}-${f.ab + f.n} / ${v.laenge}`} steps`;
    if (v.art === 'rolle') fuelleRolle(v, f); else fuelleRaster(v, f);
    setzeKopf(f, beat);
    const eintrag = opt.stand?.() ?? null, zaehlNr = (eintrag?.spuren ?? []).findIndex((x) => x?.aufnahme?.einzaehl != null) + 1;
    einzaehler.zeige(eintrag, zaehlNr);
    verlaufKnoepfe();
    starteLauf();
  }
  return {
    knoten: wurzel,
    zeichne: zeichneVon,
    schliesse() { zu = true; if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf); raf = 0; wurzel.remove(); },
  };
}
