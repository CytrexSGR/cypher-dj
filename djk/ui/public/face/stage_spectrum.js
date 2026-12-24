// The measured spectrum behind the curve of an EQ stage: the samples in front of the stage and behind it, 1/12 octave, through the two tap slots of
// the core (scope/tap_feed.js). Both are claimed while the face is open and given back when it closes.
import { pageTapFeed } from '../scope/tap_feed.js';
import { quietText } from '../scope/wave.js';

const FRAME_MS = 1000 / 30;          // at most 30 pictures a second
const RISE_MS = 40, FALL_DB_S = 40, FLOOR_DB = -90;

export const STAGE_SPECTRUM_NOTE = 'Measured: input (line) and output (area) of this EQ';

/** Soft rise, slower fall over any number of bands. */
function motion() {
  let db = null;
  return (target, dt) => {
    if (target === null) { const was = db !== null; db = null; return { db, moved: was }; }
    if (db === null || db.length !== target.length) { db = target.map((v) => Math.max(FLOOR_DB, v)); return { db, moved: true }; }
    let moved = false;
    for (let i = 0; i < db.length; i++) {
      const t = Math.max(FLOOR_DB, target[i]), old = db[i];
      const next = old < t ? old + (t - old) * Math.min(1, dt / RISE_MS) : Math.max(t, old - (FALL_DB_S * dt) / 1000);
      db[i] = Math.abs(next - t) < 0.05 ? t : next;
      if (db[i] !== old) moved = true;
    }
    return { db, moved };
  };
}

/** {step(now) -> {pre, post: [[hz, db]] | null, note, changed}, close()} for the stage in pool slot `slot`; `el` is the face, for visibility. */
export function openStageSpectrum(slot, { el, feed = pageTapFeed() } = {}) {
  const sides = ['in', 'out'].map((at) => {
    const side = { snap: { state: 'connecting' }, move: motion(), handle: null };
    side.handle = feed?.add({ el, tap: () => `ins/eq/${slot}:${at}`, front: true, draw: (s) => { side.snap = s; } }) ?? null;
    return side;
  });
  let last = null, shown = { pre: null, post: null, note: '' };
  return {
    step(now) {
      if (last !== null && now - last < FRAME_MS - 2) return { ...shown, changed: false };
      const dt = last === null ? FRAME_MS : Math.min(200, now - last);
      last = now;
      const [pre, post] = sides.map((side) => {
        const s = side.snap, on = s.state === 'live' && !s.silent && s.spectrum;
        const m = side.move(on ? s.spectrum.db : null, dt);
        return { points: m.db && on ? m.db.map((v, i) => [s.spectrum.hz[i], v]) : null, moved: m.moved };
      });
      const s = sides[1].snap;
      const note = feed === null ? 'No live samples in this browser' : s.state === 'live' && !s.silent ? STAGE_SPECTRUM_NOTE : quietText(s);
      const changed = pre.moved || post.moved || note !== shown.note;
      shown = { pre: pre.points, post: post.points, note };
      return { ...shown, changed };
    },
    close() { for (const side of sides) side.handle?.remove(); },
  };
}
