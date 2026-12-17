// Scene "ruhe": the idle picture. Large spectrum (29 bars), big bpm and bar counter, the newest 3 regie labels fading.
// Reads the store only. Colours come from the CSS tokens of sende.css.
const BAENDER = 29, DB_MIN = -60, DB_MAX = -12;
let el = null, cv = null, g = null, glatt = new Float32Array(BAENDER).fill(0), farben = {};

function token(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
function alter(e, jetzt) { return Math.max(0, jetzt - (Number(e.t) || jetzt)); }

export default {
  id: 'ruhe',
  will() { return 0; },   // never wins by itself: the director falls back to it
  mount(stage) {
    el = stage;
    farben = { text: token('--text'), dim: token('--dim'), a: token('--a'), b: token('--b'), line: token('--line') };
    cv = document.createElement('canvas'); cv.width = 1920; cv.height = 880; cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    el.appendChild(cv); g = cv.getContext('2d'); glatt.fill(0);
  },
  update(z, dt) {
    if (!g) return;
    g.clearRect(0, 0, 1920, 880);
    // spectrum
    const x0 = 160, breite = 1600, bw = breite / BAENDER, boden = 500, hoch = 360;
    const k = 1 - Math.exp(-(dt || 33) / 90);
    for (let i = 0; i < BAENDER; i++) {
      const db = z.spektrum ? z.spektrum[i] : DB_MIN;
      const ziel = Math.min(1, Math.max(0, (db - DB_MIN) / (DB_MAX - DB_MIN)));
      glatt[i] += (ziel - glatt[i]) * k;
      const h = Math.max(4, glatt[i] * hoch);
      g.fillStyle = i % 2 ? farben.a : farben.b; g.globalAlpha = 0.35 + 0.65 * glatt[i];
      g.fillRect(x0 + i * bw + 5, boden - h, bw - 10, h);
    }
    g.globalAlpha = 1;
    // bpm and bar counter
    const u = z.uhr, n = Array.isArray(u.taktart) ? u.taktart[0] : 4, schlag = (((Math.floor(u.beat) % n) + n) % n) + 1;
    g.fillStyle = farben.text; g.textBaseline = 'alphabetic';
    g.font = '700 96px system-ui, sans-serif'; g.textAlign = 'left';
    const bpm = u.bpm ? u.bpm.toFixed(0) : '--';
    g.fillText(bpm, 160, 620); const bw0 = g.measureText(bpm).width;
    g.font = '500 30px system-ui, sans-serif'; g.fillStyle = farben.dim; g.fillText('BPM', 160 + bw0 + 24, 620);
    g.textAlign = 'right'; g.fillStyle = farben.text; g.font = '700 96px system-ui, sans-serif';
    g.fillText(`BAR ${Number(u.takt) - (Number.isFinite(u.takt0) ? u.takt0 : 0) + 1} · ${schlag}`, 1760, 620);
    // newest 3 regie labels, fading with age
    const jetzt = Date.now();
    g.textAlign = 'left'; g.font = '500 30px system-ui, sans-serif';
    z.letzte.slice(0, 3).forEach((e, i) => {
      if (typeof e.label !== 'string') return;
      const a = Math.max(0, 1 - alter(e, jetzt) / 30000) * (1 - i * 0.25);
      if (a <= 0.02) return;
      g.globalAlpha = a; g.fillStyle = farben.text; g.fillText(e.label, 160, 690 + i * 44);
      g.globalAlpha = 1;
    });
  },
  unmount() { cv?.remove(); el = cv = g = null; },
};
