// One pointer gesture on an element (DOM events only): a press that stays within a few pixels is a CLICK, a press that moves vertically is a DRAG.
// The element keeps the pointer (setPointerCapture), so a drag goes on outside it. The caller decides what a press means: `start(e)` returns the context of the
// gesture (what was under the pointer, the cell before it) or null for "not mine, do nothing".
//   bindeZeiger(ziel, { start(e) -> ctx | null, klick(ctx, e), zug(ctx, dy, e), ende(ctx, dy, e), abbruch?(ctx) }, laufend?)
// `dy` is the vertical distance from the press in px (negative = up). `zug` runs on every move once the press is a drag, `ende` once when the pointer is lifted
// after a drag, `klick` once when it is lifted without one; `abbruch` when the system takes the pointer away (pointercancel).
// `laufend` (an optional Set) holds the cancel function of every gesture that is running, so the owner can end them from outside (the grid is rebuilt
// under a drag: `for (const f of laufend) f()` calls `abbruch` once for each, and the later pointer-up finds no gesture).
import { ZUG_SCHWELLE } from './deck_gesten.js';

export function bindeZeiger(ziel, o, laufend = null) {
  let g = null;
  ziel.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const ctx = o.start(e);
    if (!ctx) { g = null; return; }
    g = { ctx, y0: e.clientY, zug: false, id: e.pointerId };
    laufend?.add(abbrich);
    try { ziel.setPointerCapture?.(e.pointerId); } catch { /* a pointer that is gone: the gesture still ends with pointerup */ }
    doc()?.addEventListener?.('pointerup', hoch); doc()?.addEventListener?.('pointercancel', ab);
  });
  ziel.addEventListener('pointermove', (e) => {
    if (!g) return;
    const dy = e.clientY - g.y0;
    if (!g.zug && Math.abs(dy) < ZUG_SCHWELLE) return;
    g.zug = true;
    o.zug(g.ctx, dy, e);
  });
  // The press ends on the element, or on the document when the element went away mid-gesture (the grid is rebuilt when the window turns a page): without
  // that the pointer-up never arrives and the drag preview of the caller would stay. `ende` runs once; the second call finds no gesture.
  const doc = () => ziel.ownerDocument ?? null;
  const ende = (e, abbruch) => {
    if (!g) return;
    const x = g; g = null;
    laufend?.delete(abbrich);
    doc()?.removeEventListener?.('pointerup', hoch); doc()?.removeEventListener?.('pointercancel', ab);
    try { ziel.releasePointerCapture?.(x.id); } catch { /* already released */ }
    if (abbruch) o.abbruch?.(x.ctx);
    else if (x.zug) o.ende(x.ctx, e.clientY - x.y0, e);
    else o.klick(x.ctx, e);
  };
  const hoch = (e) => ende(e, false), ab = (e) => ende(e, true), abbrich = () => ende(null, true);
  ziel.addEventListener('pointerup', hoch);
  ziel.addEventListener('pointercancel', ab);
}
