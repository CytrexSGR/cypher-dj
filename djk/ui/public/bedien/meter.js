// MASTER METER: the one level bar of the page (structure + driving). The look comes only from CSS tokens (meter.css: --meter-*, colour --farbe),
// so another style is another set of values, never a JS switch.
// Markup (the contract every user shares, also static markup in index.html):
//   div.meter.senkrecht | .waagrecht [data-kanal]  >  i (the bar, size 0..100 % along the axis)  [ + u (peak hold marker) ]
// Modifiers (classes on the .meter): .einfarbig (one colour, --farbe of the area, instead of green/yellow/red), .haengend (the bar hangs from the top / the
// right end: gain reduction). The green/yellow/red gradient lies over the bar itself (it is squeezed with the bar), as in the mixer from the start.
// Driving: setzeBalken(i, anteil) is the hot path (deck_view.js, once per frame); setzeMeter(meter, anteil, halt) is the same with a hold marker.
// Built on the master (class .meter): the mixer and everything that makes a div.meter (index.html, kanalband.js, dock/blocks.js, strudel_module.js, session/strip.js ...).
// Also on the master: the gain-reduction bars of the bus strips and the gate (.gr: .haengend.einfarbig, effects.js, live_dock) and the production master meter
// (.p-mm-balken: .einfarbig + hold marker), and the face meters (face/display.js). Still own variants, to move onto this master: none known.
// The lane meter of the loop deck pop-up and the session column (session/strip.js) is on the master (tokens in loopdeck/gross.css).

/** Fraction 0..1 of a level in dB on the scale `min`..`max` (default -60..0 dB, as the mixer shows it); at or below `min`, or not a number -> 0. */
export function pegelAnteil(db, min = -60, max = 0) {
  if (!(db > min)) return 0;   // also NaN
  return Math.min(1, (db - min) / (max - min || 1));
}

const klemme = (x) => (x > 1 ? 1 : x > 0 ? x : 0);
const prozent = (x) => `${klemme(x) * 100}%`;

/** Sets the bar `balken` (the <i> of a .meter) to the fraction `anteil` (0..1): the height of a .senkrecht meter, else the width. */
export function setzeBalken(balken, anteil) {
  const p = prozent(anteil);
  if (balken.parentElement?.classList.contains('senkrecht')) balken.style.height = p; else balken.style.width = p;
}

/** Sets a whole meter: the bar to `anteil` and the hold marker (<u>) to `halt` (0..1; null/undefined hides it). A meter without <u> ignores `halt`. */
export function setzeMeter(meter, anteil, halt = null) {
  const balken = meter.querySelector('i');
  if (balken) setzeBalken(balken, anteil);
  const marke = meter.querySelector('u');
  if (marke) setzeHalt(marke, halt);
}

/** Sets the hold marker `marke` (the <u> of a .meter) to `halt` (0..1); null/undefined/not a number hides it. */
export function setzeHalt(marke, halt) {
  if (halt === null || halt === undefined || !Number.isFinite(halt)) { marke.hidden = true; return; }
  marke.hidden = false; marke.style.setProperty('--halt', String(klemme(halt)));
}

/** Builds a meter. `kanal`: value of data-kanal (omit for none); `richtung`: 'senkrecht' (default) | 'waagrecht'; `halter`: add the hold marker;
 *  `einfarbig`, `haengend`: the modifiers; `klasse`: extra class names of the host (e.g. 'w-karte-gr'). Returns { knoten, balken, marke, setze(anteil, halt) }. */
export function neuerMeter({ kanal, richtung = 'senkrecht', halter = false, einfarbig = false, haengend = false, klasse = '', erzeuge = (tag) => document.createElement(tag) } = {}) {
  const knoten = erzeuge('div');
  knoten.className = ['meter', richtung, einfarbig && 'einfarbig', haengend && 'haengend', klasse].filter(Boolean).join(' ');
  if (kanal !== undefined) knoten.setAttribute('data-kanal', kanal);
  const balken = erzeuge('i');
  knoten.append(balken);
  let marke = null;
  if (halter) { marke = erzeuge('u'); marke.hidden = true; knoten.append(marke); }
  return { knoten, balken, marke, setze: (anteil, halt = null) => setzeMeter(knoten, anteil, halt) };
}
