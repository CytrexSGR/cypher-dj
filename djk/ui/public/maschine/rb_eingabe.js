// REC keyboard of an RB-338 unit: the face keyboard (pointer) and the computer keys play the unit through `sender` (POST /maschine/note). While on, a
// held note is remembered with the pitch it was sent with, so its off always matches its on (an octave change or leaving REC never strands a note).
// Computer keys (keydown on the unit face, so they never reach a text field elsewhere or the page shortcuts):
// the physical keys Z S X D C V G B H N J M and Comma = keys 0..12.
import { RB_BASIS } from './rb_schritte.js';

// physical keys (KeyboardEvent.code), the same places on QWERTY and QWERTZ; keydown and keyup use the code, so Shift never changes the key
export const RECHNER_CODES = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM', 'Comma'];
const tippFeld = (t) => { const tag = String(t?.tagName ?? '').toUpperCase(); return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
  || t?.isContentEditable === true; };

/** `o`: { tasten (13 key elements), wurzel, oktave(), akzent(), sender: { an, aus }, platz, nr }. Returns { an(), aus(), schliesse() }. */
export function baueRbEingabe(o) {
  let an = false;
  const gehalten = new Map();   // source ('p0'..'p12' pointer keys, 'k:<key>' computer keys) -> pitch sent
  const ton = (t) => RB_BASIS + 12 * o.oktave() + t;
  function druecke(quelle, t) {
    if (!an || gehalten.has(quelle)) return;
    const hoehe = ton(t);
    gehalten.set(quelle, hoehe);
    o.sender.an(o.platz, o.nr, hoehe, o.akzent() ? 127 : 100);
  }
  function loese(quelle) {
    if (!gehalten.has(quelle)) return Promise.resolve();
    const hoehe = gehalten.get(quelle);
    gehalten.delete(quelle);
    return o.sender.aus(o.platz, o.nr, hoehe);
  }
  function alleAus() { return Promise.all([...gehalten.keys()].map(loese)); }

  const zeiger = [];
  o.tasten.forEach((b, t) => {
    const q = `p${t}`;
    const unten = (e) => { if (!an) return; e?.preventDefault?.(); druecke(q, t); };
    const oben = () => { loese(q); };
    b.addEventListener('pointerdown', unten);
    for (const art of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(art, oben);
    zeiger.push(b);
  });
  const taste = (e) => {
    if (!an || e.ctrlKey || e.metaKey || e.altKey || tippFeld(e.target)) return;
    const t = RECHNER_CODES.indexOf(e.code);
    if (t < 0) return;
    e.preventDefault?.(); e.stopPropagation?.();   // a played key is no page shortcut (G, S, L)
    if (e.repeat) return;
    druecke(`k:${e.code}`, t);
  };
  const los = (e) => {
    loese(`k:${e.code}`);   // whatever modifier is down now, the note held by this physical key ends
  };
  const weg = () => { alleAus(); };   // focus left the unit: no keyup will come
  o.wurzel.addEventListener('keydown', taste);
  o.wurzel.addEventListener('keyup', los);
  o.wurzel.addEventListener('focusout', (e) => { if (!o.wurzel.contains?.(e.relatedTarget)) weg(); });
  globalThis.window?.addEventListener?.('blur', weg);

  return {
    an() { an = true; },
    /** Ends the mode; the promise is done when every held note has its off posted. */
    aus() { an = false; return alleAus(); },
    schliesse() { an = false; alleAus(); globalThis.window?.removeEventListener?.('blur', weg); },
  };
}
