// A slider the page redraws from the studio, unless the hand is on it. Focus is no measure for that: a range input keeps it after the mouse is released,
// and then showed the old value for good after somebody else had changed it, and the next grab sent the old level back.
export const SETTLE_MS = 600;   // after the last step or release the answer to his own value is still on the way
const down = new Map();   // pointerId -> the element under that pointer (two fingers may hold two faders)
const moved = new WeakMap();   // element -> the time of its last input
const now = () => globalThis.performance?.now?.() ?? Date.now();
const listen = (type, f) => globalThis.document?.addEventListener?.(type, f, true);
listen('pointerdown', (e) => down.set(e.pointerId, e.target));
for (const type of ['pointerup', 'pointercancel']) listen(type, (e) => { const el = down.get(e.pointerId); if (el) moved.set(el, now()); down.delete(e.pointerId); });
listen('input', (e) => moved.set(e.target, now()));
/** True while a pointer holds `el`, and for a moment after its last step (arrow keys, wheel) or release. */
export const inHand = (el) => [...down.values()].includes(el) || now() - (moved.get(el) ?? -Infinity) < SETTLE_MS;
