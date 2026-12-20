// Hot swap from the library (B5): the swap button of a loop row and the armed swap mode.
// The button swaps this loop into the track that plays (selected cell of a playing track, else the only playing track) and arms the mode:
// while armed, every loop row you land on with the arrow keys or a click swaps into that track after a short pause (the latest row wins, so
// holding the arrow key does not fire a swap per row). The chip "SWAP LOOP 1.2 x" or Esc ends the mode.
import { el, melde } from './page_state.js';
import { tauschZielJetzt, tauscheSpur } from './loopdeck/view.js';

export const SWAP_PAUSE_MS = 250;
let ziel = null;          // { deck, spur } while armed
let nr = 0;               // one number per swap request: a newer row or ending the mode overtakes an older one
let chip = null;

export const swapAktiv = () => ziel !== null;
export const swapZielText = (z) => `LOOP ${z.deck}.${z.spur}`;

function zeigeChip() {
  chip ??= document.getElementById('swap-chip');
  if (!chip) return;
  chip.hidden = !ziel;
  if (ziel) chip.textContent = `SWAP ${swapZielText(ziel)} ✕`;
}
export function swapAus() { ziel = null; nr++; zeigeChip(); }

async function tausche(t, wartenMs) {
  const mein = ++nr;
  if (wartenMs > 0) await new Promise((ok) => setTimeout(ok, wartenMs));
  if (mein !== nr || !ziel) return false;
  const z = ziel;
  const ok = await tauscheSpur(z, { sha: t.sha });
  if (ok && mein === nr) melde(`Swapped in ${swapZielText(z)}: ${t.name ?? t.sha?.slice(0, 8)}`);
  return ok;
}

// Click on the swap button of a loop row: pick the track (or ask), arm the mode and swap this row in at once.
export async function swapKnopfKlick(t) {
  if (!t?.sha) return;
  if (!ziel) {
    const z = await tauschZielJetzt();
    if (!z) return melde('Nothing to swap: start a loop in the loop deck, or select the playing cell first', true);
    ziel = z; zeigeChip();
  }
  await tausche(t, 0);
}
// The selection of the library list moved to row t (arrow keys, click): in swap mode a loop row swaps in after the pause.
export function swapBeiWahl(t) {
  if (!ziel || !t || t.typ !== 'loop' || !t.sha || t.nur_live) return;
  tausche(t, SWAP_PAUSE_MS);
}
export function baueSwapKnopf(sp, t) {
  const b = el('button', 'laden tb tb-klein tb-bereich in-swap', '⇄ SWAP');
  b.title = 'Swap this loop into the playing loop deck cell on the next grid point, at the same phase, without a gap. Then the arrow keys swap the next loops until you press Esc.';
  b.addEventListener('click', (e) => { e.stopPropagation(); swapKnopfKlick(t); });
  sp.append(b);
  return b;
}
export function initSwap() {
  zeigeChip();
  chip?.addEventListener('click', swapAus);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ziel) swapAus(); });
}
