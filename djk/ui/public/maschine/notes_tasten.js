// The keys played on the MIDI keyboards, as the page hears them (core event /e/note, handed on by maschine/platz.js). A step face listens to take
// a chord for a held step.
const hoerer = new Set();
export function meldeNote(f) {
  for (const h of hoerer) { try { h(f); } catch (e) { console.error('Played note:', e); } }
}
/** Calls `fn({ton, vel})` for every key, vel 0 = released; returns the function that stops it. */
export function hoereNoten(fn) {
  hoerer.add(fn);
  return () => { hoerer.delete(fn); };
}
