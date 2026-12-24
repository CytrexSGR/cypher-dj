// DJ view: the two side columns and the mini view of a Track place (2026-11-14).
// Each side column of the DJ view is a flex column of its own (.seitenspalte in index.html): head and node of the top place, then of the bottom place.
// A place can therefore shrink without touching the mixer strips beside it (they keep their grid rows). The Studio view gives the columns
// display: contents, so its grid areas still see the nodes. Moving a node keeps its listeners and state (canvases size themselves per frame).
// A Track place can fold to a mini view (MINI first in its head, or a double click on the head text): the running waveform, low, with bar and
// time left beside it; everything else folds away. The other place of the column takes the height. The state lives in the browser.
import { pultPlaceNumbers } from './pult.js';
import { SEITE, seitenSpalten } from './page_layout.js';
const SCHLUESSEL = 'djk-platz-mini';

export function ladeMini(speicher) {
  try {
    const a = JSON.parse(speicher?.getItem(SCHLUESSEL) ?? '[]');
    return new Set(Array.isArray(a) ? a.filter((n) => pultPlaceNumbers.includes(n)) : []);
  } catch { return new Set(); }
}
export function speichereMini(speicher, mini) {
  try { speicher?.setItem(SCHLUESSEL, JSON.stringify([...mini].sort())); } catch { /* private window: the state lives until reload */ }
}

// Moves head and node of every place into its side column, top place first. knotenVon(platz) returns the node shown in that place or null.
// `spalten` is { l: [places], r: [places] } of the shown bank (page_layout.js seitenSpalten); the first bank when it is not given.
export function ordneSpalten($, knotenVon, spalten = seitenSpalten(SEITE, 0)) {
  for (const [seite, plaetze] of Object.entries(spalten)) {
    const spalte = $(`.seitenspalte[data-seite="${seite}"]`);
    if (!spalte || typeof spalte.append !== 'function') continue;   // the fake DOM of the page tests has no append
    const soll = [];
    for (const p of plaetze) {
      const kopf = $(`.platzkopf[data-platz-kopf="${p}"]`), knoten = knotenVon(p);
      if (kopf) soll.push(kopf);
      if (knoten) soll.push(knoten);
    }
    // Moving a node releases the pointer capture of every knob and fader in it: a drag that is running stops (Andreas 2026-12-18, PAN and the sends
    // stuck while the layout was applied again after a /lage answer). So nothing moves when the column already holds the nodes in this order.
    const ist = spalte.children ? [...spalte.children].filter((c) => soll.includes(c)) : null;
    if (ist && ist.length === soll.length && ist.every((c, i) => c === soll[i])) continue;
    for (const k of soll) spalte.append(k);
  }
}

// Which places are folded: only a place that shows a track can be mini.
export const istMini = (layout, mini, platz) => layout[platz - 1] === 'track' && mini.has(platz);

// Sets .mini on the placed nodes and the MINI key of each head. knotenVon as above; alle = every node that can be a place.
export function wendeMiniAn($, layout, mini, knotenVon, alle) {
  for (const k of alle) k?.classList.remove('mini');
  for (const p of pultPlaceNumbers) {
    const an = istMini(layout, mini, p);
    knotenVon(p)?.classList.toggle('mini', an);
    const b = $(`.platzkopf[data-platz-kopf="${p}"] [data-platz-mini]`);
    if (!b) continue;
    b.hidden = layout[p - 1] !== 'track';
    b.classList.toggle('an', an);
    b.setAttribute('aria-pressed', String(an));
    b.textContent = an ? '▾ FULL' : '▴ MINI';
    b.title = an ? 'Unfold: show the full deck again' : 'Fold this deck to one strip: the other place of the column gets the height';
  }
}

export function umschalten(mini, platz) {
  const neu = new Set(mini);
  if (neu.has(platz)) neu.delete(platz); else neu.add(platz);
  return neu;
}
