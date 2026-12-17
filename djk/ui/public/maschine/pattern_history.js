// The pattern history (UNDO / REDO) of the groove machines, shared by RAWLINE, TAKT-16, LOWLINE and the 303 unit (no DOM except `verlaufTasten`).
// Before a hand edit of a pattern the face keeps the cell as it was (`merke`); UNDO writes that cell back, REDO the one it replaced. At most 50 steps per
// cell, a new edit empties REDO. The history belongs to ONE cell: place + track + pattern slot (`verlaufSchluessel`), so a bank or track change never
// writes a cell into the wrong pattern. The knobs of the cell (`regler`, the kit) stay as the hand left them (`zelleNachVerlauf`).
// It is NOT the project undo: it only knows the edits of this page and never touches what other writers (places, loop deck, other machines) did.
// Recorded passes belong to UNDO PASS (/maschine/aufnahme_zurueck), not here.
export const VERLAUF_MAX = 50;
const KARTE_MAX = 64;   // cells kept at once (the oldest touched go first)

/** The key of one cell: the machine (its group id, so another machine of the same type on the place starts with an empty history), place, track (1..n)
 *  and pattern slot (1..16). */
export const verlaufSchluessel = (platz, spur, slot, gruppe = null) => `${gruppe ?? '-'}/${platz}/${spur}/${slot}`;

/** The cell UNDO / REDO writes: the pattern parts of `ziel` (null = an empty cell from `neueZelle()`), the knobs (`regler`) of the cell as it is now. */
export function zelleNachVerlauf(ziel, jetzt, neueZelle) {
  const z = { ...(ziel ?? neueZelle()) };
  if (jetzt?.regler) z.regler = jetzt.regler; else delete z.regler;
  return z;
}

/**
 * `einzeln`: only the cell chosen last (`waehle`) keeps its history, every other is dropped (RAWLINE: its history ends with a pattern change).
 * Without it each cell keeps its own (TAKT-16: the overview edits other tracks than the selected one).
 */
export function neuerMusterVerlauf({ max = VERLAUF_MAX, einzeln = false } = {}) {
  const karte = new Map();   // key -> { rueck: [{ zelle }], vor: [{ zelle }] }
  const hoerer = new Set();   // `abonniere`: told after every change (the buttons of a housing follow)
  const melde = () => { for (const f of hoerer) f(); };
  function stapel(k) {
    let s = karte.get(k);
    if (s) karte.delete(k); else s = { rueck: [], vor: [] };
    karte.set(k, s);   // touched last
    if (karte.size > KARTE_MAX) karte.delete(karte.keys().next().value);
    return s;
  }
  return {
    /** The cell as it is BEFORE an edit. Returns the entry (give it to `verwirf` when the write is refused). */
    merke(k, zelle) {
      const s = stapel(k), e = { zelle: zelle ?? null };
      s.rueck.push(e); s.vor.length = 0;
      if (s.rueck.length > max) s.rueck.shift();
      melde();
      return e;
    },
    /** Takes an entry back out (the write it belonged to was refused). */
    verwirf(k, e) {
      const s = karte.get(k), i = s ? s.rueck.lastIndexOf(e) : -1;
      if (i >= 0) { s.rueck.splice(i, 1); melde(); }
    },
    /** UNDO: the cell to write (the pattern before the last edit, the knobs of `jetzt`), or null when there is nothing to take back. */
    zurueck(k, jetzt, neueZelle) {
      const s = karte.get(k);
      if (!s?.rueck.length) return null;
      const e = s.rueck.pop();
      s.vor.push({ zelle: jetzt ?? null });
      melde();
      return zelleNachVerlauf(e.zelle, jetzt, neueZelle);
    },
    /** REDO: the cell to write, or null. */
    vor(k, jetzt, neueZelle) {
      const s = karte.get(k);
      if (!s?.vor.length) return null;
      const e = s.vor.pop();
      s.rueck.push({ zelle: jetzt ?? null });
      melde();
      return zelleNachVerlauf(e.zelle, jetzt, neueZelle);
    },
    kannZurueck: (k) => (karte.get(k)?.rueck.length ?? 0) > 0,
    kannVor: (k) => (karte.get(k)?.vor.length ?? 0) > 0,
    /** Forgets the history of one cell. */
    leere(k) { karte.delete(k); melde(); },
    /** `f()` is called after every change of any history; returns the function that stops it. */
    abonniere(f) { hoerer.add(f); return () => hoerer.delete(f); },
    /** The cell chosen now; with `einzeln` every other history is dropped. */
    waehle(k) { if (einzeln) for (const andere of [...karte.keys()]) if (andere !== k) karte.delete(andere); },
  };
}

/**
 * The history of ONE face: binds a history to the cell the face edits. `o`: { schluessel() -> key of the edited cell, zelle() -> the cell now (or null),
 * schreibe(zelle) -> the write path of the face, neueZelle() -> an empty cell of the edited pattern, neuZeichnen?() -> redraw after a refused write }.
 */
export function bindeVerlauf(verlauf, o) {
  return {
    /** A hand edit: keeps the cell as it is, then writes `neu` (a refused write takes the step back out). */
    schreibe(neu) {
      const k = o.schluessel(), e = verlauf.merke(k, o.zelle() ?? null), r = o.schreibe(neu);
      const zurueck = () => { verlauf.verwirf(k, e); o.neuZeichnen?.(); };   // refused: no step, the buttons follow
      if (typeof r?.then === 'function') r.then((a) => { if (a && !a.ok) zurueck(); }, zurueck);
      return r;
    },
    /** An edit the server makes (RANDOM, MIDI IN, COPY, CLEAR ...): keeps the cell now (or the given cell of another key); the returned function takes it
     *  back out when the request is refused. */
    merke(k = o.schluessel(), zelle = o.zelle()) { const e = verlauf.merke(k, zelle ?? null); return () => verlauf.verwirf(k, e); },
    zurueck() { const z = verlauf.zurueck(o.schluessel(), o.zelle(), o.neueZelle); return z ? o.schreibe(z) : undefined; },
    vor() { const z = verlauf.vor(o.schluessel(), o.zelle(), o.neueZelle); return z ? o.schreibe(z) : undefined; },
    kannZurueck: () => verlauf.kannZurueck(o.schluessel()),
    kannVor: () => verlauf.kannVor(o.schluessel()),
    leere: () => verlauf.leere(o.schluessel()),
    waehle: () => verlauf.waehle(o.schluessel()),
  };
}

const tippFeld = (t) => { const tag = String(t?.tagName ?? '').toUpperCase(); return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
  || t?.isContentEditable === true; };

/** The history key press: 'zurueck' (Ctrl+Z, Cmd+Z), 'vor' (Ctrl+Shift+Z, Ctrl+Y) or null. */
export function verlaufTaste(e) {
  if (!(e?.ctrlKey || e?.metaKey) || e.altKey) return null;
  const k = /^[a-z]$/i.test(String(e.key)) ? String(e.key).toLowerCase() : e.code === 'KeyZ' ? 'z' : e.code === 'KeyY' ? 'y' : '';
  if (k === 'z') return e.shiftKey ? 'vor' : 'zurueck';
  if (k === 'y' && !e.shiftKey) return 'vor';
  return null;
}

/**
 * Binds Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y on the face `wurzel`. Never inside a text field, and only while `opt.bereit(aktion)` says there is something to do
 * (REC lit or an empty history lets the key through untouched). A handled key goes no further, so a page shortcut of the project undo does not fire twice.
 * `opt`: { bereit(aktion) -> boolean, zurueck(), vor(), aus?() -> boolean (the shortcut stands down, e.g. the project undo owns it) }.
 */
export function verlaufTasten(wurzel, opt) {
  wurzel.addEventListener('keydown', (e) => {
    const aktion = verlaufTaste(e);
    if (!aktion || tippFeld(e.target) || opt.aus?.() || !opt.bereit(aktion)) return;
    e.preventDefault?.(); e.stopPropagation?.();
    if (aktion === 'zurueck') opt.zurueck(); else opt.vor();
  });
}
