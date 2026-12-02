// Time signature phase 2 (INTERFACES §4.2 `/k/taktart`): the core counts bars of n beats, n = 2 to 12, from core beat 0. The stand-in holds n in
// the Kern (taktBeats), applies it at the start of the next block (before the /takt bars of that block are laid out, like the core reads its command ring
// first in the callback) and answers 1 on accept and 3 at that block (no 2). Outside 2 to 12 the answer is 6 ausserhalb_bereich and n stays. A restart forgets it.

export default {
  name: 'taktart',
  befehle: {
    '/k/taktart': (K, a, b) => {
      if (!Number.isInteger(a.beats) || a.beats < 2 || a.beats > 12) return K.q(b, 6, 'ausserhalb_bereich');
      K.q(b, 1);
      K.taktartQ.push({ b, beats: a.beats });
    },
  },
};
