// COPY and CLEAR keys (DOM): two latches that take pattern keys instead of launching them (groovebox housing plan 2, task 9).
// COPY: the first pattern key is the source (it blinks), the second is the target -> `sende({aktion: 'kopieren', muster, nach})`; COPY again or Escape cancels.
// CLEAR: the next pattern key is cleared -> `sende({aktion: 'leeren', muster})` (no question: the write is one undo step). Neither launches anything.
// The latch ends after the post, answered or refused (the write chain shows a refusal sentence).
import { el } from '../page_state.js';

/** opt: `{klasse, titel, sende(daten) -> Promise, markiere(r | null), beiAn(), beiAenderung()}`. Returns `{kopieren, leeren, nimm(r), escape(), zeichne()}`. */
export function baueMusterTasten(opt) {
  let modus = null, quelle = null, offen = false;
  const taste = (text, titel) => {
    const k = el('button', opt.klasse, text);
    k.setAttribute('type', 'button'); k.title = titel; k.setAttribute('aria-pressed', 'false');
    return k;
  };
  const kopieren = taste('COPY', 'Copy a pattern: press the source key, then the target key (Esc cancels)');
  const leeren = taste('CLEAR', 'Clear a pattern: press its key (undo restores it)');
  function zeichne() {
    kopieren.classList.toggle('an', modus === 'kopieren'); kopieren.setAttribute('aria-pressed', String(modus === 'kopieren'));
    leeren.classList.toggle('an', modus === 'leeren'); leeren.setAttribute('aria-pressed', String(modus === 'leeren'));
    opt.markiere?.(modus === 'kopieren' ? quelle : null);
  }
  const setze = (m) => {
    modus = modus === m ? null : m; quelle = null;
    if (modus) opt.beiAn?.();
    zeichne(); opt.beiAenderung?.();
  };
  kopieren.addEventListener('click', () => setze('kopieren'));
  leeren.addEventListener('click', () => setze('leeren'));
  async function ende(daten) {
    modus = null; quelle = null; offen = true; zeichne();
    try { await opt.sende(daten); } finally { offen = false; opt.beiAenderung?.(); }
  }
  return {
    kopieren, leeren, zeichne,
    /** A pattern key while a latch is on: true = taken (the caller launches nothing). */
    nimm(r) {
      if (!modus) return false;
      if (offen) return true;
      if (modus === 'leeren') ende({ aktion: 'leeren', muster: r });
      else if (quelle === null) { quelle = r; zeichne(); }
      else ende({ aktion: 'kopieren', muster: quelle, nach: r });
      return true;
    },
    escape() {
      if (!modus) return false;
      modus = null; quelle = null; zeichne(); opt.beiAenderung?.();
      return true;
    },
  };
}
