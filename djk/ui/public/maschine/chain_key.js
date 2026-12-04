// CHAIN key (DOM): a latch that collects pattern numbers (at most 16) instead of launching, then posts them as one chain.
// On: a pattern key calls `nimm(r)` (true = taken, the caller launches and pins nothing). Off with entries: `sende(daten)` is the POST /maschine/start
// of the owner (`{platz, kette}`, a unit adds `spur`); a refusal keeps the latch on with its list (the write chain shows the server sentence).
// While a chain runs (stand `kette {muster, pos}`) the key reads `CHAIN 1 1 [2] 3`.
import { el } from '../page_state.js';

export const KETTE_MAX = 16;

/** `CHAIN 1 1 [2] 3` for a stand chain `{muster, pos}`; '' for none. */
export function ketteText(kette) {
  if (!kette || !Array.isArray(kette.muster) || kette.muster.length === 0) return '';
  return `CHAIN ${kette.muster.map((m, i) => (i === kette.pos ? `[${m}]` : String(m))).join(' ')}`;
}

/**
 * opt: `{klasse, titel, sende(daten) -> Promise<{ok}>, stand() -> {muster, pos} | null, beiAn() (the latch went on: others go off), beiAenderung()}`.
 * Returns `{knoten, nimm(r), escape(), zeichne()}`. */
export function baueKetteTaste(opt) {
  let an = false, liste = [], offen = false;
  const knoten = el('button', opt.klasse, 'CHAIN');
  knoten.setAttribute('type', 'button');
  knoten.title = opt.titel;
  knoten.setAttribute('aria-pressed', 'false');
  function zeichne() {
    knoten.classList.toggle('an', an);
    knoten.setAttribute('aria-pressed', String(an));
    knoten.textContent = an ? `CHAIN${liste.length ? ` ${liste.join(' ')}` : ''}` : ketteText(opt.stand?.()) || 'CHAIN';
  }
  knoten.addEventListener('click', async () => {
    if (offen) return;
    if (!an) { an = true; liste = []; opt.beiAn?.(); opt.beiAenderung?.(); return; }
    if (liste.length === 0) { an = false; opt.beiAenderung?.(); return; }
    offen = true;
    let r = null;
    try { r = await opt.sende(liste.slice()); } finally { offen = false; }
    if (r?.ok) { an = false; liste = []; }
    opt.beiAenderung?.();
  });
  return {
    knoten, zeichne,
    nimm(r) {
      if (!an) return false;
      if (liste.length < KETTE_MAX) liste.push(r);
      opt.beiAenderung?.();
      return true;
    },
    /** Escape: clears the list and leaves the latch; true when it was on. */
    escape() {
      if (!an) return false;
      an = false; liste = [];
      opt.beiAenderung?.();
      return true;
    },
  };
}
