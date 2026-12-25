// Opens the window of a place (platz_window.js). Without an opener (noopener): a window with one shares the main thread of the page that opened it, and
// with several of them every window, the main page too, showed the state many seconds late. So there is no handle: whether the window came up, and whether
// one is open already, window_remember.js sees by the lock the window holds. A leaf: only the window helper.
import { oeffneFensterRoh } from './window_open.js';

export const FENSTER_BREITE = 1600, FENSTER_HOEHE = 1000;
export const platzFensterName = (key) => `djk-platz-${key}`;
export const platzFensterAdresse = (key) => `/#platz=${key}`;

/** `key`: the letter of the place. `lage` = {x, y, w, h}: where the window was (window_remember.js), it goes back there. opt: { lage, fenster, schirm }. */
export function oeffnePlatzFenster(key, opt = {}) {
  oeffneFensterRoh({ adresse: platzFensterAdresse(key), name: platzFensterName(key), breite: FENSTER_BREITE, hoehe: FENSTER_HOEHE,
    lage: opt.lage, ohneGriff: true, fenster: opt.fenster, schirm: opt.schirm });
}
