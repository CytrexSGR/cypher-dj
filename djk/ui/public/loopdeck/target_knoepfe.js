// The loop row action, one for both lists (LIBRARY > LOOPS and LIBRARY > BROWSE > LOOPS): ONE LOAD button per row and ONE target line above the list.
// The target is one cell of the loop player (the owner clicks a cell; without one it is the first empty cell). The line names it in
// words and says what LOAD does there (model.js ladeZiel):
//   empty cell                  LOAD loads
//   occupied cell               LOAD replaces it (one undo step)
//   occupied cell that plays    LOAD swaps in without a gap (POST /loopdeck/tausch), only when the freshly read stand says the cell plays
//   player full, no cell chosen LOAD is off
// The line and the buttons follow the player stand and the cell selection (view.js tells every listener), no polling.
import { el, melde } from '../page_state.js';
import { aktuellesZiel, beiExportAenderung, ladeInPlayer, ladeStand, tauscheSpur } from './view.js';
import { ladeMeldung } from './model.js';

const instanzen = new Set();
const ZEILEN = ['ziel-zeile-loops', 'ziel-zeile-lib'];   // the target lines of index.html; the library one is shown by the BROWSE list for loop rows
let laeuft = false;       // one load at a time: while one runs every LOAD is off (no two loads into the same cell)
let verdrahtet = false;

function zeichne(k, z) {
  const b = k.knopf, st = k.status();
  b.disabled = z.aus || laeuft || !st.ok;
  b.dataset.art = z.art;
  b.title = !st.ok ? st.titel : z.aus ? z.text : `LOAD: ${z.text.replace(/^Target: /, '')}`;
}
export function zeichneZielKnoepfe() {
  for (const k of [...instanzen]) if (k.knoten.isConnected === false) instanzen.delete(k);   // rows that were rebuilt
  const z = aktuellesZiel();
  for (const id of ZEILEN) {
    const zeile = typeof document !== 'undefined' ? document.getElementById(id) : null;
    if (zeile) { zeile.textContent = z.text; zeile.dataset.art = z.art; }
  }
  for (const k of instanzen) zeichne(k, z);
}
function verdrahte() {
  if (verdrahtet) return;
  verdrahtet = true;
  beiExportAenderung(zeichneZielKnoepfe);   // the stand was read, the selection moved, a run state changed
}

// LOAD of one source into the target. The stand is read first, so a swap is only taken for a cell that plays right now; if the server still finds
// nothing playing (spur_still, a stop that was just set), the cell is replaced instead of showing a refusal.
async function lade(k) {
  if (laeuft || !k.status().ok) return;
  laeuft = true; zeichneZielKnoepfe();
  try {
    await ladeStand();
    const z = aktuellesZiel();
    if (z.aus) return;
    const q = k.inhalt(), ziel = { track: z.track, zelle: z.zelle };
    if (z.art === 'tausch') {
      const r = await tauscheSpur({ track: z.track }, q);
      if (r === true) melde(ladeMeldung('tausch', z));
      else if (r === 'still') await ladeInPlayer(q, ziel, 'ersetzen');
    } else await ladeInPlayer(q, ziel, z.art);
  } catch (e) { melde(`Loop player: ${e.message}`, true); }
  finally { laeuft = false; zeichneZielKnoepfe(); }
}

// opt: inhalt() the source the server loads ({ sha } | { loop: name }); status() { ok, titel } whether the row can be loaded at all (titel: why not).
// The returned node holds the button; `node.laden()` is the same action for Enter and a double click on the row.
export function baueZielKnoepfe({ inhalt, status = () => ({ ok: true, titel: '' }) }) {
  verdrahte();
  const knoten = el('span', 'loopbox-aktion');
  const knopf = el('button', 'laden tb tb-klein tb-bereich in-box', 'LOAD');
  const k = { knoten, knopf, inhalt, status };
  knopf.addEventListener('click', (e) => { e.stopPropagation(); lade(k); });
  knoten.append(knopf);
  knoten.laden = () => { if (!knopf.disabled) lade(k); };
  instanzen.add(k);
  zeichne(k, aktuellesZiel());
  return knoten;
}
// For tests: forget the registered rows and the busy state.
export function zielKnoepfeZuruecksetzen() { instanzen.clear(); laeuft = false; }
