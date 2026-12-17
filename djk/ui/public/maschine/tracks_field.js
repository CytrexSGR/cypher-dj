// Compact track field of a place. The TAKT-16 / free box tiles are gone: the sequence window (sequenz_window.js) has the track labels (MUTE per click).
// What stays here: the label rule of a track (feldLabel) and the RAWLINE one-track field (rawline_spurfeld.js).
// baueSpurenFeld(slot, { sende(pfad, daten), platz, stand() -> MEintrag | null }) -> { zeichne(ansicht), schliesse() }.
import { baueRawlineSpurFeld } from './rawline_spurfeld.js';

const LABEL_MAX = 5;
// T<nr> for a track without an own name: no name, T<nr>, or the default name M<place>.<nr> (any place number when the place is not given)
export const feldLabel = (s, nr, platz) => {
  const n = typeof s?.name === 'string' ? s.name.trim() : '';
  const standard = platz === undefined ? new RegExp(`^M\\d+\\.${nr}$`).test(n) : n === `M${platz}.${nr}`;
  return !n || n === `T${nr}` || standard ? `T${nr}` : n.length > LABEL_MAX ? `${n.slice(0, LABEL_MAX - 1)}…` : n;
};

export function baueSpurenFeld(slot, opt) {
  let zu = false;
  const rawline = baueRawlineSpurFeld(slot, opt);   // a RAWLINE machine: its one track (level, mute, pattern) in a field of its own
  return {
    zeichne(a) { if (!zu) rawline.zeichne(a); },
    schliesse() { zu = true; rawline.schliesse(); },
  };
}
