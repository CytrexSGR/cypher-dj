// INSTRUMENT MAP wave: pure column and loop-line math plus a small draw function. The drawing paints only what these return.
const RATE = 48000;
const klemme = (v) => Math.max(-1, Math.min(1, Number.isFinite(v) ? v : 0));

// Peaks {min, max} -> one {x, oben, unten} per pixel. Several points per pixel merge; fewer points than pixels stretch.
export function wellenSpalten(spitzen, breite) {
  const n = Math.min(spitzen?.min?.length ?? 0, spitzen?.max?.length ?? 0);
  const b = Math.floor(breite);
  if (!n || !(b > 0)) return [];
  const spalten = [];
  for (let x = 0; x < b; x++) {
    const von = Math.floor((x * n) / b);
    const bis = Math.max(von + 1, Math.floor(((x + 1) * n) / b));
    let oben = -Infinity, unten = Infinity;
    for (let i = von; i < Math.min(bis, n); i++) { oben = Math.max(oben, spitzen.max[i]); unten = Math.min(unten, spitzen.min[i]); }
    spalten.push({ x, oben: klemme(oben), unten: klemme(unten) });
  }
  return spalten;
}

// Zone-relative loop [start, end] -> pixel positions, or null without a usable loop.
export function loopLinien(loop, laenge, breite) {
  if (!Array.isArray(loop) || !(laenge > 0) || !(breite > 0)) return null;
  const [a, e] = loop;
  if (!(e > a)) return null;
  const px = (f) => Math.round((Math.max(0, Math.min(laenge, f)) / laenge) * breite);
  return { x0: px(a), x1: px(e) };
}

export const laengeText = (laenge) => `${(laenge / RATE).toFixed(2)} s`;

// spitzen: {min, max, laenge?}; b, h in CSS pixels, dpr scales the backing store.
export function zeichneWelle(g, spitzen, loop, b, h, dpr = 1) {
  g.save?.();
  g.scale?.(dpr, dpr);
  g.fillStyle = '#10151b';
  g.fillRect(0, 0, b, h);
  const mitte = h / 2;
  g.fillStyle = '#2a343f';
  g.fillRect(0, Math.floor(mitte), b, 1);
  g.fillStyle = '#7fb4e0';
  for (const c of wellenSpalten(spitzen, b)) {
    const y0 = mitte - c.oben * mitte, y1 = mitte - c.unten * mitte;
    g.fillRect(c.x, y0, 1, Math.max(1, y1 - y0));
  }
  const l = loopLinien(loop, spitzen?.laenge, b);
  if (l) {
    g.fillStyle = 'rgba(255, 190, 80, 0.18)';
    g.fillRect(l.x0, 0, l.x1 - l.x0, h);
    g.fillStyle = '#ffbe50';
    g.fillRect(l.x0, 0, 1, h);
    g.fillRect(Math.max(0, l.x1 - 1), 0, 1, h);
  }
  if (spitzen?.laenge > 0) {
    g.fillStyle = '#9aa7b4';
    g.font = '10px sans-serif';
    g.textAlign = 'right';
    g.fillText(laengeText(spitzen.laenge), b - 4, 11);
  }
  g.restore?.();
}
