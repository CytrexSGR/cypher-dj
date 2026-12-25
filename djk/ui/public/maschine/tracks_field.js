// Compact track field of a place. The TAKT-16 / free box tiles are gone: the sequence window (sequenz_window.js) has the track labels (MUTE per click).
// What stays here: the label rule of a track (feldLabel) and the RAWLINE one-track field (rawline_spurfeld.js).
// baueSpurenFeld(slot, { sende(pfad, daten), platz, stand() -> MEintrag | null }) -> { zeichne(ansicht), schliesse() }.
import { baueRawlineSpurFeld } from './rawline_spurfeld.js';
import { pultPlaceIds } from '../pult.js';
import { el } from '../page_state.js';

const LABEL_MAX = 8;
// T<nr> for a track without an own name: no name, T<nr>, or the default name <letter>.<nr> (M<place>.<nr> in older projects; any place when none is given)
export const feldLabel = (s, nr, platz) => {
  const n = typeof s?.name === 'string' ? s.name.trim() : '';
  const orte = platz === undefined ? `M\\d+|${pultPlaceIds.join('|')}` : `M${platz}|${pultPlaceIds[platz - 1]}`;
  const standard = new RegExp(`^(${orte})\\.${nr}$`).test(n);
  return !n || n === `T${nr}` || standard ? `T${nr}` : n.length > LABEL_MAX ? `${n.slice(0, LABEL_MAX - 1)}…` : n;
};

/** The label of a step row: the own name of the track, else its number and what it plays (`label` of the stand, areas/live/track_label.ts). */
export const rowLabel = (s, nr, platz) => { const l = feldLabel(s, nr, platz); return l === `T${nr}` && s?.label ? `${nr} ${s.label}` : l; };

export function baueSpurenFeld(slot, opt) {
  let zu = false;
  const rawline = baueRawlineSpurFeld(slot, opt);   // a RAWLINE machine: its one track (level, mute, pattern) in a field of its own
  const leer = el('p', 'ma-frei-leer', 'Empty box: open it with ⤢ and pick a starting set or + TRACK');
  leer.hidden = true;
  slot.append(leer);
  return {
    zeichne(a) { if (zu) return; rawline.zeichne(a); leer.hidden = !(a?.typ === 'frei' && a.spuren.length === 0); },
    schliesse() { zu = true; rawline.schliesse(); leer.remove(); },
  };
}
