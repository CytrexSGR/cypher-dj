// INSTRUMENT MAP window (shelf INSTRUMENTS, button MAP): the zones of a stored instrument as a grid, keys across, velocity up.
// Route: GET /sampler/instrument/zonen?id= {id, name, frames, blenden?, zonen: [{nr, datei, laenge, grund, lo, hi, vlo, vhi, gain_db, pan, lage?, rr?, art?,
// loop?}]}.
// Layout, hit list, cycling and texts are decided in instrument_grid.js; this file only reads, paints and wires the click.
import { rasterVon, zellRechteck, treffer, naechste, kopfText, detailText, zahlMarke, hoehen } from './instrument_grid.js';
import { zeichneWelle } from './instrument_wave.js';
import { istSchwarz, tonName } from '../noten/view.js';

export const KARTE_TEXT = {
  liest: 'Reading the zones…',
  keinFenster: 'The window layer is not available on this page',
  kein: 'This instrument has no zones.',
  rasterTitel: 'Zones: keys across, velocity up. Click a cell to select a zone; click again to cycle through zones that share the spot',
};
const BREITE = 600, RASTER_H = 220, STREIFEN_H = 28, WELLE_H = 90, MAX_PUNKTE = 2000;
const FARBEN = { zelle: '#2fa6d6', release: '#d68a2f', linie: '#0b1b24', wahl: '#ffffff', klaviatur: '#e8e8e8', schwarz: '#222', text: '#111', platte: 'rgba(11, 27, 36, 0.9)', platteText: '#fff' };

const el = (tag, klasse, w, text) => {
  const e = document.createElement(tag);
  if (klasse) e.className = klasse;
  if (w) e.setAttribute('data-w', w);
  if (text !== undefined) e.textContent = text;
  return e;
};
// a canvas sized in device pixels for its CSS size; returns the 2d context scaled to CSS pixels
function leinwand(c, b, h) {
  const dpr = globalThis.devicePixelRatio || 1;
  c.width = Math.round(b * dpr); c.height = Math.round(h * dpr);
  c.style.width = `${b}px`; c.style.height = `${h}px`;
  const g = c.getContext('2d'); g.setTransform?.(dpr, 0, 0, dpr, 0, 0);
  return g;
}

// The first selection: the first played zone of the lowest cell (so the detail line is never empty).
export function ersteWahl(zonen, raster) {
  const unten = [...raster.zellen].sort((a, b) => a.lo - b.lo || a.vlo - b.vlo)[0];
  if (!unten) return null;
  const gespielt = unten.nr.find((n) => zonen.find((z) => z.nr === n)?.art !== 'release');
  return gespielt ?? unten.nr[0];
}

function zeichneRaster(g, raster, zonen, wahl, b, h) {
  g.clearRect(0, 0, b, h);
  for (const c of raster.zellen) {
    const r = zellRechteck(c, raster, b, h);
    g.globalAlpha = c.teilweise ? 0.5 : 0.85;
    g.fillStyle = c.gespielt ? FARBEN.zelle : FARBEN.release;
    g.fillRect(r.x, r.y, r.b, r.h);
    g.globalAlpha = 1;
    g.strokeStyle = FARBEN.linie; g.lineWidth = 1; g.strokeRect(r.x + 0.5, r.y + 0.5, Math.max(0, r.b - 1), Math.max(0, r.h - 1));
    if (c.release) {   // hatching: diagonal lines across the cell
      g.save(); g.beginPath(); g.rect(r.x, r.y, r.b, r.h); g.clip();
      g.strokeStyle = FARBEN.linie; g.beginPath();
      for (let k = -r.h; k < r.b; k += 6) { g.moveTo(r.x + k, r.y + r.h); g.lineTo(r.x + k + r.h, r.y); }
      g.stroke(); g.restore();
    }
  }
  const z = zonen.find((q) => q.nr === wahl);
  if (z) {
    const r = zellRechteck(z, raster, b, h);
    g.strokeStyle = FARBEN.wahl; g.lineWidth = 2;
    g.strokeRect(r.x + 1, r.y + 1, Math.max(0, r.b - 2), Math.max(0, r.h - 2));
  }
  // count marks last, on a small plate, so no neighbour cell and no frame paints over them; a cell too small for a plate has none (the detail line says the count)
  g.font = 'bold 11px sans-serif'; g.textBaseline = 'middle';
  for (const c of raster.zellen) {
    const r = zellRechteck(c, raster, b, h), m = zahlMarke(c, r);
    if (!m) continue;
    g.fillStyle = FARBEN.platte; g.fillRect(r.x + 4, r.y + 4, m.b, m.h);
    g.fillStyle = FARBEN.platteText; g.fillText(m.text, r.x + 4 + 4, r.y + 4 + m.h / 2);
  }
}

function zeichneStreifen(g, raster, b, h) {
  const n = raster.hi - raster.lo + 1, br = b / n;
  g.clearRect(0, 0, b, h);
  for (let k = raster.lo; k <= raster.hi; k++) {
    const x = (k - raster.lo) * br;
    g.fillStyle = istSchwarz(k) ? FARBEN.schwarz : FARBEN.klaviatur;
    g.fillRect(x, 0, br, h);
    g.strokeStyle = FARBEN.linie; g.lineWidth = 1; g.strokeRect(x + 0.5, 0.5, Math.max(0, br - 1), h - 1);
    if (k % 12 === 0) { g.fillStyle = FARBEN.text; g.font = '9px sans-serif'; g.textBaseline = 'bottom'; g.fillText(tonName(k), x + 2, h - 2); }
  }
}

export function oeffneKarte(ctx, { id, name }) {
  if (!ctx.fenster) { ctx.melde(KARTE_TEXT.keinFenster, true); return null; }
  function bauen(koerper) {
    let zu = false, abhoeren = () => {};
    koerper.replaceChildren(el('div', 'w-ik-lese', 'instrument-karte-lese', KARTE_TEXT.liest));
    (async () => {
      const r = await ctx.holeGet('/sampler/instrument/zonen?id=' + encodeURIComponent(id));
      if (zu) return;
      if (r.status !== 200 || !Array.isArray(r.j?.zonen)) {
        const text = typeof r.j?.text === 'string' && r.j.text !== '' && r.status < 500 ? r.j.text : ctx.antwortText(r);
        koerper.replaceChildren(el('div', 'w-ik-fehler', 'instrument-karte-fehler', text));
        return;
      }
      const karte = r.j, zonen = karte.zonen, raster = rasterVon(zonen);
      const kopf = el('div', 'w-ik-kopf', 'instrument-karte-kopf', kopfText(karte));
      const flaeche = el('canvas', 'w-ik-raster', 'instrument-karte-raster'); flaeche.setAttribute('title', KARTE_TEXT.rasterTitel);
      const streifen = el('canvas', 'w-ik-streifen', 'instrument-karte-streifen');
      const detail = el('div', 'w-ik-detail', 'instrument-karte-detail');
      const welle = el('div', 'w-ik-welle', 'instrument-karte-welle');   // slot for the wave of the selected zone
      koerper.replaceChildren(kopf, flaeche, streifen, detail, welle);
      if (!zonen.length) { detail.textContent = KARTE_TEXT.kein; return; }
      const b = Math.min(BREITE, koerper.clientWidth || BREITE);
      const gs = leinwand(streifen, b, STREIFEN_H);
      // the window fits its content: the grid shrinks first by what the body overflows, the wave slot keeps its height (css min-height)
      let rh = RASTER_H, wh = WELLE_H, gr = null;
      const stelleHoehe = (h) => {
        rh = h.raster; wh = h.welle; gr = leinwand(flaeche, b, rh);
        welle.style.minHeight = `${wh + 2}px`;   // the slot keeps the wave's height before its answer: the body is measured with it
      };
      const passeHoehe = () => {
        stelleHoehe(hoehen(0, { raster: RASTER_H, welle: WELLE_H }));
        stelleHoehe(hoehen(koerper.scrollHeight - koerper.clientHeight, { raster: RASTER_H, welle: WELLE_H }));
      };
      let wahl = ersteWahl(zonen, raster), folge = 0;
      detail.textContent = detailText(zonen.find((q) => q.nr === wahl) ?? zonen[0], raster);   // the body is measured with its detail line (it may wrap)
      passeHoehe();
      // the wave of the selected zone: the latest request wins, a late answer of an older one is dropped
      const ladeWelle = async () => {
        const mein = ++folge, nr = wahl;
        const dpr = globalThis.devicePixelRatio || 1, punkte = Math.max(16, Math.min(MAX_PUNKTE, Math.round(b * dpr)));
        const q = `/sampler/instrument/spitzen?id=${encodeURIComponent(id)}&zone=${nr}&punkte=${punkte}`;
        const a = await ctx.holeGet(q);
        if (zu || mein !== folge) return;
        if (a.status !== 200 || !Array.isArray(a.j?.max) || !Array.isArray(a.j?.min)) {
          const text = typeof a.j?.text === 'string' && a.j.text !== '' && a.status < 500 ? a.j.text : ctx.antwortText(a);
          welle.replaceChildren(el('div', 'w-ik-fehler', 'instrument-karte-welle-fehler', text));
          return;
        }
        const c = el('canvas', 'w-ik-wellenflaeche', 'instrument-karte-wellenflaeche');
        c.width = Math.round(b * dpr); c.height = Math.round(wh * dpr);
        c.style.width = `${b}px`; c.style.height = `${wh}px`;
        c.setAttribute('data-zone', String(nr));
        zeichneWelle(c.getContext('2d'), a.j, a.j.loop ?? null, b, wh, dpr);
        welle.replaceChildren(c);
      };
      const zeige = () => {
        zeichneRaster(gr, raster, zonen, wahl, b, rh);
        const z = zonen.find((q) => q.nr === wahl);
        detail.textContent = z ? detailText(z, raster) : '';
      };
      zeichneStreifen(gs, raster, b, STREIFEN_H); zeige(); ladeWelle();
      const klick = (ev) => {
        const liste = treffer(zonen, raster, ev.offsetX ?? 0, ev.offsetY ?? 0, b, rh);
        const n = naechste(wahl, liste);
        if (n === null) return;
        const neu = n !== wahl;
        wahl = n; zeige();
        if (neu) ladeWelle();
      };
      flaeche.addEventListener('pointerdown', klick);
      const neuPassen = () => { passeHoehe(); zeige(); ladeWelle(); };
      globalThis.addEventListener?.('resize', neuPassen);
      abhoeren = () => { flaeche.removeEventListener('pointerdown', klick); globalThis.removeEventListener?.('resize', neuPassen); };
    })();
    return { zerstoere() { zu = true; abhoeren(); } };
  }
  return ctx.fenster.oeffne({ id: 'map:' + id, titel: name, untertitel: 'MAP', art: 'instrument-map', ohneModul: true, bauen });
}
