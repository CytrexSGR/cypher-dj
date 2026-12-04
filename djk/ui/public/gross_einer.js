// Only one large view at a time (SEQ place or Strudel deck). Each large view registers a closer under its own name; when one opens it calls
// `meldeGross(wer)` and every other registered closer runs. No DOM, no events on `document`.
const hoerer = new Map();

// Register the closer `fn` of the large view `wer` (a second registration under the same name replaces the first).
export function beiGrossOffen(wer, fn) { hoerer.set(wer, fn); }

// The large view `wer` has opened: every other large view closes.
export function meldeGross(wer) {
  for (const [name, fn] of [...hoerer]) if (name !== wer) fn();
}
