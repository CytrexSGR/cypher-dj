// INHALT (content lane, C13): drawing of the lane into a 2d context it is given. No DOM. Rows: ticks (bar lines with numbers), key segments, chords;
// every segment and bar line carries a grade mark: hollow for `initial` / `erkannt`, filled for `justiert` / `bestaetigt`. The tuning sits top right.
// An unsure chord (konf under the threshold) is drawn as an outline with a greyed name; a name that does not fit its segment is left out.
import { istKorrigiert } from './geometrie.js';

export const STIL = {
  hintergrund: '#0b0d11', zeile: '#141821', takt: 'rgba(255, 255, 255, 0.32)', schlag: 'rgba(255, 255, 255, 0.12)', text: '#d9dce2',
  tonart: '#2f6f8f', akkord: '#4f8f6a', rand: 'rgba(0, 0, 0, 0.5)', marke: '#ffffff', stimmung: '#d9dce2', unsicher: 'rgba(217, 220, 226, 0.45)', schrift: '10px ui-monospace, monospace',
};
const RADIUS = 3;

function marke(g, x, y, grad, f) {
  g.beginPath(); g.arc(x, y, RADIUS, 0, Math.PI * 2);
  if (istKorrigiert(grad)) { g.fillStyle = f.marke; g.fill(); }
  else { g.strokeStyle = f.marke; g.lineWidth = 1; g.stroke(); }
}

function reihe(g, segs, [y0, y1], farbe, f) {
  for (const s of segs) {
    const w = Math.max(0, s.x1 - s.x0 - 1);
    if (s.unsicher) { g.strokeStyle = farbe; g.lineWidth = 1; g.strokeRect(s.x0 + 0.5, y0 + 1.5, Math.max(0, w - 1), y1 - y0 - 3); }
    else { g.fillStyle = farbe; g.fillRect(s.x0, y0 + 1, w, y1 - y0 - 2); }
    g.fillStyle = f.rand; g.fillRect(s.x0, y0 + 1, 1, y1 - y0 - 2);
    if (2 * RADIUS + 7 + g.measureText(s.name).width <= w) { g.fillStyle = s.unsicher ? f.unsicher : f.text; g.fillText(s.name, s.x0 + 2 * RADIUS + 5, (y0 + y1) / 2 + 3); }
    marke(g, s.x0 + RADIUS + 2, (y0 + y1) / 2, s.grad, f);
  }
}

/** @param {{ breite?: number, hoehe?: number, [k: string]: any }} [stil] colours replace those of STIL; `breite` / `hoehe` default to the lane's own size */
export function zeichneLane(g, lane, stil = {}) {
  const f = { ...STIL, ...stil }, breite = stil.breite ?? lane.breite, hoehe = stil.hoehe ?? lane.hoehe;
  g.fillStyle = f.hintergrund; g.fillRect(0, 0, breite, hoehe);
  for (const z of [lane.zeilen.tonart, lane.zeilen.akkord]) { g.fillStyle = f.zeile; g.fillRect(0, z[0], breite, z[1] - z[0]); }
  g.font = f.schrift;
  const [t0, t1] = lane.zeilen.ticks;
  for (const takt of [false, true]) {
    g.strokeStyle = takt ? f.takt : f.schlag; g.lineWidth = 1; g.beginPath();
    for (const t of lane.ticks) if ((t.art === 'takt') === takt) { const x = Math.round(t.x) + 0.5; g.moveTo(x, takt ? t0 : t0 + (t1 - t0) / 2); g.lineTo(x, t1); }
    g.stroke();
  }
  // Bar numbers with their marks: every bar while they fit, else every 2nd, 4th, 8th ... (1, 1 + step, ...), and none that would run under the
  // tuning box. The bar lines above stay for every bar. A whole clip in the detail strip has 150 bars and more on one row (seen 2026-12-02).
  const takte = lane.ticks.filter((t) => t.art === 'takt');
  const stimmungW = lane.stimmung ? g.measureText(lane.stimmung.text).width : 0, stimmungX = lane.stimmung ? breite - stimmungW - 2 * RADIUS - 8 : Infinity;
  const platz = (t) => 2 * RADIUS + 3 + g.measureText(String(t.nr)).width + 6;
  let schritt = 1;
  if (takte.length > 1) {
    const abstand = (takte[takte.length - 1].x - takte[0].x) / (takte.length - 1), noetig = Math.max(...takte.map(platz));
    while (abstand * schritt < noetig && schritt < takte.length) schritt *= 2;
  }
  for (const t of takte) {
    if ((t.nr - 1) % schritt !== 0 || t.x + platz(t) - 6 > stimmungX - 4) continue;
    g.fillStyle = f.text; g.fillText(String(t.nr), t.x + 2 * RADIUS + 3, t0 + 10);
    marke(g, t.x + RADIUS + 1, t0 + 6, t.grad, f);
  }
  reihe(g, lane.tonarten, lane.zeilen.tonart, f.tonart, f);
  reihe(g, lane.akkorde, lane.zeilen.akkord, f.akkord, f);
  if (lane.stimmung) {
    const x = stimmungX;
    g.fillStyle = f.hintergrund; g.fillRect(x - 4, t0, breite - x + 4, 13);   // its own box over the bar lines
    g.fillStyle = f.stimmung; g.fillText(lane.stimmung.text, x, t0 + 10);
    marke(g, breite - RADIUS - 3, t0 + 6, lane.stimmung.grad, f);
  }
}
