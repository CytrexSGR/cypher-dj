// What the two screens of the Kontrol S8 show, as the controller bridge reports it (POST /controller/s8/view, the event `s8` of /strom). A press at the S8
// that takes a place brings that place into its field of the DJ view (the field of its partner); the last press wins. A report without a press (the bridge
// repeats its state, the page server was restarted) only marks the chips. Nothing goes back: the keys of the S8 reach every place anyway.
import { gezeigteFelder, holePlatz } from './bank_switch.js';

let stand = null;   // { left: { place, view } | null, right: ... }
const SEITEN = [['left', 'L'], ['right', 'R']];
/** The sides of the S8 that show this place: '', 'L', 'R' or 'L R'. */
export const s8Marke = (platz) => SEITEN.filter(([s]) => stand?.[s]?.view === 'place' && stand[s].place === platz).map(([, zeichen]) => zeichen).join(' ');
/** Does a side of the S8 show this place? */
export const s8Zeigt = (platz) => s8Marke(platz) !== '';

// Only the main page (no address) follows: the Remix, Controllers and device windows built the DJ view too, unseen, with the fields of the moment they
// loaded; following there stored that old choice over the main page's.
const hauptseite = () => (globalThis.location?.hash ?? '') === '';

export function s8Ereignis(f, doc = globalThis.document) {
  stand = f;
  const s = f?.pressed && hauptseite() ? f[f.pressed] : null;
  if (s?.view === 'place' && !gezeigteFelder().includes(s.place)) holePlatz(doc, s.place);
}
