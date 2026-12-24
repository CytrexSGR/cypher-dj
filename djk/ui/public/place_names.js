// A place has one name for the person: its letter. Texts from the page server (refusals, log lines) still count places and players; the page
// rewrites them where it shows them. Quoted parts (titles, loop names) are never touched, and neither are tracks, pads, slots or scenes.
import { pultPlaceIds, pultContainerPlayer } from './pult.js';

const WORDS = /\b(deck|place|container|SEQ|MACHINE|RB-338|TAKT-16) ([1-9])(?![\d.])/gi;
const QUOTED = /(“[^”]*”|"[^"]*")/;

const letter = (word, n) => pultPlaceIds[word.toLowerCase() === 'deck' ? pultContainerPlayer.indexOf(n) : n - 1];

export function placeNames(text) {
  return String(text).split(QUOTED).map((part, i) => (i % 2 ? part : part.replace(WORDS, (all, word, n) => {
    const id = letter(word, Number(n));
    return id === undefined ? all : `${word} ${id}`;
  }))).join('');
}
