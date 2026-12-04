// The diff between two note lists of one cell by content (pure, no DOM). A note of `alt` whose content (every field but `id`) equals an unmatched note of
// `neu` stays; the other `alt` ids go to `weg`, the unmatched `neu` notes to `dazu` without `id`.
// Equal notes count once each (two equal notes need two matches).
// This is the body of POST /maschine/noten: it names only what changed, so a note another writer added in the meantime is never touched.

const ohneId = (n) => { const { id: _id, ...rest } = n; return rest; };
// the content as a string, keys sorted: the same note with another key order is the same note
const inhalt = (n) => JSON.stringify(Object.fromEntries(Object.entries(ohneId(n)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));

/** @param {object[]} alt @param {object[]} neu @returns {{weg: string[], dazu: object[]}} */
export function notenDiff(alt, neu) {
  const wunsch = new Map();   // content -> how many notes of `neu` still wait for a match
  for (const n of neu ?? []) wunsch.set(inhalt(n), (wunsch.get(inhalt(n)) ?? 0) + 1);
  const bleibt = new Map();   // content -> how many matches were made
  const weg = [];
  for (const n of alt ?? []) {
    const k = inhalt(n);
    if ((wunsch.get(k) ?? 0) > 0) { wunsch.set(k, wunsch.get(k) - 1); bleibt.set(k, (bleibt.get(k) ?? 0) + 1); } else weg.push(n.id);
  }
  const dazu = [];
  for (const n of neu ?? []) {
    const k = inhalt(n);
    if ((bleibt.get(k) ?? 0) > 0) bleibt.set(k, bleibt.get(k) - 1); else dazu.push(ohneId(n));
  }
  return { weg, dazu };
}
