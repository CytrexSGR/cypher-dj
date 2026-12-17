// The waveform of the selected pad: the min/max pairs of GET /kits/welle drawn as vertical bars on a canvas. The colour is the token --pad-welle of
// bedien/pad.css (the area colour --farbe by default), so a theme restyles it; nothing is drawn with a colour of its own.

/** Pure: the bars of the waveform. min/max are the pairs (-1..1), the picture is breite x hoehe; the bars are scaled so the loudest peak touches the edge (a quiet sound stays readable).
 *  -> [{ x, y, h }] one per pair, at least 1 px high (a silent pair is a line in the middle). */
export function welleSaeulen(min, max, breite, hoehe) {
  const n = Math.min(min?.length ?? 0, max?.length ?? 0);
  if (!n || !(breite > 0) || !(hoehe > 0)) return [];
  let spitze = 0;
  for (let i = 0; i < n; i++) spitze = Math.max(spitze, Math.abs(min[i]), Math.abs(max[i]));
  const mass = spitze > 0 ? (hoehe / 2) / spitze : 0;
  const breiteSaeule = breite / n;
  const aus = [];
  for (let i = 0; i < n; i++) {
    const oben = hoehe / 2 - Math.max(0, max[i]) * mass, unten = hoehe / 2 - Math.min(0, min[i]) * mass;
    aus.push({ x: i * breiteSaeule, y: oben, h: Math.max(1, unten - oben), b: Math.max(1, breiteSaeule - 0.5) });
  }
  return aus;
}

/** Draws the peaks on `canvas` (the size comes from its box in CSS), or just an empty line while `daten` is null. */
export function zeichneWelle(canvas, daten) {
  const dpr = globalThis.devicePixelRatio || 1;
  const b = Math.max(1, Math.round((canvas.clientWidth || canvas.width || 240) * dpr)), h = Math.max(1, Math.round((canvas.clientHeight || canvas.height || 44) * dpr));
  if (canvas.width !== b) canvas.width = b;
  if (canvas.height !== h) canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) return;
  g.clearRect(0, 0, b, h);
  g.fillStyle = getComputedStyle(canvas).getPropertyValue('--pad-welle').trim() || '#2fd6c3';
  if (!daten) { g.globalAlpha = 0.3; g.fillRect(0, h / 2, b, 1); g.globalAlpha = 1; return; }
  for (const s of welleSaeulen(daten.min, daten.max, b, h)) g.fillRect(s.x, s.y, s.b, s.h);
}
