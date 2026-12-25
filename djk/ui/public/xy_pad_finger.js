// The finger on the XY pad's field (xy_pad.js): which pointer holds it, what goes to the server and in what order. Only the pointer that came first
// counts; the others are ignored. One request is on its way at a time, so the release of a tap can never arrive after the touch that follows it. A
// resting finger says its point again every BEAT_MS: the server lets go by itself after silence (areas/xy_pad), a page that is gone says nothing.
export const SEND_MS = 30;
export const BEAT_MS = 500;

/** `send(body)` posts to /xy-pad and resolves when answered; the timer functions are for tests. */
export function padFinger({ send, after = (fn, ms) => setTimeout(fn, ms), cancel = (t) => clearTimeout(t), every = (fn, ms) => setInterval(fn, ms), stop = (t) => clearInterval(t) }) {
  let id = null, point = null;   // the pointer that lies on the field and where
  let waiting = null, lifted = false, busy = false, timer = null, beat = null;

  async function pump() {
    cancel(timer); timer = null;
    if (busy || (!waiting && !lifted)) return;
    const body = waiting ? { touch: waiting } : { release: true };   // the last point first, then the lift
    if (waiting) waiting = null; else lifted = false;
    busy = true;
    try { await send(body); } finally { busy = false; }
    if (waiting) timer ??= after(() => void pump(), SEND_MS);
    else if (lifted) void pump();
  }

  return {
    point: () => point,
    down(pointer, p) {
      if (id !== null) return false;
      id = pointer; point = waiting = p; lifted = false;   // a finger lies again: no release is owed
      beat = every(() => { waiting = point; void pump(); }, BEAT_MS);
      void pump();
      return true;
    },
    move(pointer, p) {
      if (pointer !== id) return false;
      point = waiting = p;
      timer ??= after(() => void pump(), SEND_MS);
      return true;
    },
    up(pointer) {
      if (pointer !== id) return false;
      id = null; point = null; lifted = true;
      stop(beat);
      void pump();
      return true;
    },
  };
}
