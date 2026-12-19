// The fixed colour of a box on the screen (ADR 047). GET /lernen gives an assignment on a box with a schema `farbe`: RGB 0..127, the scale of the Launch
// Control LEDs, ONE colour per schema family (instruments/modular_dsp/schemas/index.json is the only place the colours are written; the page keeps no
// palette of its own for them). These pure helpers turn that triple into what the page paints: the exact LED colour, the text that reads on it and a
// readable tone for small text on the dark panel. No imports, so a test can load it alone.

/** An RGB triple of integers 0..127, or null (the field is missing, damaged or from an older server). */
export function farbeVon(z) {
  const f = z?.farbe;
  return Array.isArray(f) && f.length === 3 && f.every((c) => Number.isInteger(c) && c >= 0 && c <= 127) ? f : null;
}

const hex = (rgb) => `#${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')}`;

/** The exact LED colour as CSS: 0..127 scaled to 0..255 (what lc3.py sends, in the scale the old CTL_LED list used). */
export function ledHex(rgb) { return hex(rgb.map((c) => (c * 255) / 127)); }

/** The text colour that reads on the LED colour: black on light, white on dark (relative luminance of the scaled colour). */
export function ledText(rgb) {
  const [r, g, b] = rgb.map((c) => c / 127);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.35 ? '#000' : '#fff';
}

/** A tone of the same hue for small text on the dark panel: the brightest channel is lifted to full and a quarter of white is mixed in (a dark shade of a family reads the same as its full colour). */
export function lesbarHex(rgb) {
  const m = Math.max(...rgb, 1);
  return hex(rgb.map((c) => ((c / m) * 255) * 0.75 + 255 * 0.25));
}

/** The key the page stores in data-ctl-farbe for a fixed colour (the family and the exact triple, so a darker second box of the family repaints). */
export function farbSchluessel(z) {
  const f = farbeVon(z);
  return f === null ? null : `${typeof z.familie === 'string' ? z.familie : 'f'}:${f.join('-')}`;
}

/** What the page paints for one assignment: { schluessel, led, text, lesbar }, or null without a fixed colour. */
export function festeFarbe(z) {
  const f = farbeVon(z);
  return f === null ? null : { schluessel: farbSchluessel(z), led: ledHex(f), text: ledText(f), lesbar: lesbarHex(f) };
}
