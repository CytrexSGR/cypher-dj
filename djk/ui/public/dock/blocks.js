// The DOM building blocks of the dock: element helpers, the front knobs of a panel, the colour field, the meter, the OPEN button, the stage chip and the row frame.
// A leaf module (imports only ../panel.js): the project cards (karten.js, parts.js, ...) and the generic cards of a live host build from the same blocks.
import { steuerungen } from '../panel.js';

export const mk = (tag, klasse, w, text) => {
  const e = document.createElement(tag);
  if (klasse) e.className = klasse;
  if (w) e.setAttribute('data-w', w);
  if (text !== undefined) e.textContent = text;
  return e;
};
export const knopfEl = (klasse, w, text, titel) => { const b = mk('button', klasse, w, text); b.type = 'button'; if (titel) b.title = titel; return b; };

export const MAX_FRONT = 6;

/** The knob controls shown on a card: the `front` list of the panel (params in that order), else the first knob controls in section order (a Mix knob beyond the cut takes the last place). */
export function frontKnoepfe(panel, max = MAX_FRONT) {
  const knoepfe = steuerungen(panel).filter((c) => c.type === 'knob' && typeof c.bind?.param === 'string' && c.bind.param !== '');
  const front = Array.isArray(panel?.front) ? panel.front : null;
  if (front) return front.map((p) => knoepfe.find((c) => c.bind.param === p)).filter(Boolean).slice(0, max);
  // without a front list the first knobs in section order, but a Mix (or Wet) knob that the cut would drop takes the last place: an effect card without its wet knob is
  // the one thing the card cannot leave out
  const mix = knoepfe.findIndex((c) => /^(mix|wet)$/i.test(String(c.label ?? '').trim()));
  if (max > 0 && mix >= max) return [...knoepfe.slice(0, max - 1), knoepfe[mix]];
  return knoepfe.slice(0, max);
}

export const farbFeld = (kurz, farbe) => { const b = mk('span', 'w-buchstabe', null, kurz); b.style.background = farbe; return b; };

export const meterEl = (kanal) => { const m = mk('div', 'meter senkrecht'); m.setAttribute('data-kanal', kanal); m.append(document.createElement('i')); return m; };

// OPEN: the click handler gets the button itself (the window layer anchors a popover on it). `T` carries the texts `auf` and `aufTitel`.
export const aufKnopf = (T, klick, aus = false) => {
  const b = knopfEl('w-karte-auf tb tb-klein', 'karte-auf', T.auf, T.aufTitel);
  b.disabled = aus; b.addEventListener('click', () => klick(b));
  return b;
};

/** Does the card menu stand back for this right click? Yes for a click that comes from a stage chip: the chip has its own menu (parts.js teilMenue). The target is
 *  tested instead of `defaultPrevented`, because the chip handler only prevents the default once it has found its stage (a hall chip or a stale chip does not),
 *  and the decision then no longer depends on the order of the listeners. */
export function kartenMenueWeicht(ziel) {
  return !!ziel?.closest?.('[data-w="karte-teil"]');
}

/** The DOM of a stage chip without any project lookup: `{ teil, text, an, titel }`, `{ klick(button, event), menue(event) }`. The caller appends dots, marks or bars. */
export function chipEl({ teil, text, an, titel }, { klick, menue }) {
  const b = knopfEl(`w-chip-teil chip chip-schalter ${an ? 'an' : 'aus'}`, 'karte-teil', text, titel);
  b.setAttribute('data-teil', teil);
  b.addEventListener('click', (e) => { e.stopPropagation?.(); klick?.(b, e); });
  b.addEventListener('contextmenu', (e) => menue?.(e));
  return b;
}

const RAD_ZEILE_PX = 40;   // one wheel "line" in pixels (Firefox reports deltaMode 1)

/** The wheel over a dock row (Andreas 2026-12-19: the row bars are hard to grab, and the wheel did nothing): a plain wheel or Shift+wheel moves the row sideways.
 *  It does nothing, and leaves the event to the browser (the dock or the page scrolls on), when a knob or fader has taken the wheel already (`defaultPrevented`, the knob's listener
 *  runs first), with Ctrl, for a sideways gesture (the browser scrolls those itself), for a row that does not overflow, and at the end of the row in the wheel direction.
 *  A PLAIN wheel also leaves the event alone while the dock itself scrolls vertically (`dock` overflows its height, e.g. 1366x768): the wheel is then the way down to the next row,
 *  and only Shift+wheel moves the row. `reihe` is the scroll container; returns whether it took the event. */
export function radSchiebtReihe(ev, reihe, dock) {
  if (ev.defaultPrevented || ev.ctrlKey || ev.altKey || ev.metaKey) return false;
  if (!ev.shiftKey && dock && dock.scrollHeight - dock.clientHeight > 1) return false;
  const max = reihe.scrollWidth - reihe.clientWidth;
  if (!(max > 0)) return false;
  const dx = ev.deltaX || 0;
  const dy = ev.deltaY || (ev.shiftKey ? dx : 0);   // Shift+wheel arrives as deltaX on some systems
  if (!dy || (!ev.shiftKey && Math.abs(dx) > Math.abs(dy))) return false;
  const px = dy * (ev.deltaMode === 1 ? RAD_ZEILE_PX : ev.deltaMode === 2 ? reihe.clientWidth : 1);
  if ((px > 0 && reihe.scrollLeft >= max - 0.5) || (px < 0 && reihe.scrollLeft <= 0)) return false;
  reihe.scrollLeft = Math.min(max, Math.max(0, reihe.scrollLeft + px));
  ev.preventDefault?.();
  return true;
}

/** The row frame of a dock: `zeilen = [{ key, titel, w }]` become `div.w-dock-zeile` rows; with `masterSpalte` the rows sit in `div.w-dock-reihen` beside the column
 *  `div.w-dock-master[data-w="dock-master"]` and `dockEl` gets `w-dock-geteilt`. Returns the row containers by key and the master column (or null). */
export function baueReihen(dockEl, zeilen, masterSpalte) {
  const reihen = {};
  const rahmen = zeilen.map((z) => {
    const zeile = mk('div', 'w-dock-zeile');
    zeile.append(mk('span', 'w-dock-etikett', null, z.titel));
    const karten = mk('div', 'w-dock-karten', z.w);
    zeile.append(karten);
    zeile.addEventListener('wheel', (ev) => radSchiebtReihe(ev, karten, dockEl), { passive: false });   // on the zeile: the label, the cards and the gaps; a knob's own wheel runs first and wins
    reihen[z.key] = karten;
    return zeile;
  });
  let master = null;
  if (masterSpalte) {
    const inhalt = mk('div', 'w-dock-reihen');
    inhalt.append(...rahmen);
    master = mk('div', 'w-dock-master', 'dock-master');
    dockEl.replaceChildren(inhalt, master);
  } else dockEl.replaceChildren(...rahmen);
  dockEl.classList.toggle('w-dock-geteilt', !!masterSpalte);
  return { reihen, master };
}
