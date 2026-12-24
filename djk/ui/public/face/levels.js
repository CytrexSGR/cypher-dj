// The level events (/pegel) for pictures that show one channel's measured peak. The reports of a channel can stop (most channels are listed only while
// they sound; a return until it is gone or the core is), so a subscriber hears null then: a picture never keeps an old value.
export const LEVEL_STALE_MS = 500;
const subscribers = new Map();   // channel -> Set of listener records

/** Every level event of the page (wired to the level stream in app.js). */
export function noteLevel(channel, db) {
  for (const s of subscribers.get(channel) ?? []) s.hear(db);
}

/** fn(db | null) for one channel; returns the function that ends it. timers: {set, clear} (a test counts them). */
export function subscribeLevel(channel, fn, timers = { set: (f, ms) => setTimeout(f, ms), clear: (h) => clearTimeout(h) }) {
  let timer = null;
  const stop = () => { if (timer !== null) { timers.clear(timer); timer = null; } };
  const record = {
    hear(db) {
      stop();
      timer = timers.set(() => { timer = null; fn(null); }, LEVEL_STALE_MS);
      fn(typeof db === 'number' && Number.isFinite(db) ? db : null);
    },
  };
  if (!subscribers.has(channel)) subscribers.set(channel, new Set());
  subscribers.get(channel).add(record);
  return () => { stop(); subscribers.get(channel)?.delete(record); };
}
