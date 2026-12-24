// What the SNAP popover reads from the page itself (the rest it asks the studio for): controls, decks, tempo, whether the live container is open, and which
// SEQ places play. A SEQ deck plays while the transport of the live container runs and its group is not muted (seq_field.js deckSpielt). No DOM.
import { pultPlaceNumbers } from '../pult.js';
const PLAETZE = pultPlaceNumbers;

/** `zustand` = the shared page state, `projekt` = the live project the page holds (or null), `laeuft` = the transport runs, `deckSpielt(projekt, platz, laeuft)`. */
export function snapLage({ zustand, projekt, laeuft, deckSpielt }) {
  const seq = {};
  for (const n of PLAETZE) if (deckSpielt(projekt, n, laeuft)) seq[n] = true;
  return { regler: zustand.regler, decks: zustand.decks, bpm: zustand.bpm ?? null, liveOffen: !!projekt?.live, seq };
}
