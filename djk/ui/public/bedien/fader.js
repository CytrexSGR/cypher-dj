// MASTER FADER: the one fader of the page (structure + drawing). The look comes only from CSS tokens (bedien.css: --fader-*, colour --farbe).
// Three ways in, one look:
//  1. neuerFader(): builds a fader (groove that fills up to a cap) for hosts that draw their own (device panels, panel_bauer.js).
//  2. zeichneFader(el, x): draws a fader of the static mixer markup (.regler > .bahn > .kappe, index.html, strudel_module.js).
//  3. <input type="range">: stays the value carrier wherever other code reads it; bedien.css gives every range input the same groove and cap.

/** Builds a fader: root.fader[.waagrecht] > i.fader-rille + i.fader-kappe. `extra` adds legacy class names ({ wurzel, rille, kappe }) for hosts that look them up. */
export function neuerFader({ waagrecht = false, extra = {}, erzeuge = (tag, klasse) => { const e = document.createElement(tag); e.className = klasse; return e; } } = {}) {
  const wurzel = erzeuge('div', `fader ${waagrecht ? 'waagrecht' : 'senkrecht'}${extra.wurzel ? ` ${extra.wurzel}` : ''}`);
  const rille = erzeuge('i', `fader-rille${extra.rille ? ` ${extra.rille}` : ''}`), kappe = erzeuge('i', `fader-kappe${extra.kappe ? ` ${extra.kappe}` : ''}`);
  wurzel.append(rille, kappe);
  return { knoten: wurzel, rille, kappe, setze: (x) => wurzel.style.setProperty('--k', String(Math.max(0, Math.min(1, x)))) };
}

/** Draws the position x (0..1) into a fader of the static mixer markup; the groove fills up to the cap (--k). */
export function zeichneFader(el, x) {
  const kappe = el.querySelector('.kappe'), f = Math.max(0, Math.min(1, x));
  if (el.classList.contains('senkrecht')) { kappe.style.bottom = `${f * 100}%`; el.style.setProperty('--k', f.toFixed(3)); }
  else kappe.style.left = `${f * 100}%`;
}
