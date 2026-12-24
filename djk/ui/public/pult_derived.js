// Values derived from the generated pult module (contract/pult.json, one source) that the page and the page server share.
// Leaf module: it imports only pult.js. Nothing here is a number of its own.
import { pultStreamNumbers, pultStreamKind } from './pult.js';

/** The same pattern with every capturing group made non-capturing: each '(' that does not start '(?' becomes '(?:'.
 *  The generated builders (numberPattern, listPattern, entityAlternation) never write an escaped '('. */
export const uncaptured = (pattern) => pattern.replace(/\((?!\?)/g, '(?:');

const ofKind = (...kinds) => Object.freeze(pultStreamNumbers.filter((n) => kinds.includes(pultStreamKind[n])));
/** The streams of kind kit (the drum kit stream). */
export const KIT_STREAMS = ofKind('kit');
/** The streams of kind instrument (the two host instrument streams). */
export const INSTRUMENT_KIND_STREAMS = ofKind('instrument');
/** The studio streams: kind kit or instrument, ascending. */
export const STUDIO_STREAMS = ofKind('kit', 'instrument');
