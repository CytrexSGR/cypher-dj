// RAWLINE housing, the page shell: the knob groups of the pages VOICE, STACK and BANDS, ALL visible at once (no tabs: knobs that are turned while playing
// never hide behind a tab, see bedien/README.md rule 4). The ONE interface other tasks use:
//   SEITEN_BAUER[name] = (slot, kontext) => ({ zeichne(), schliesse() })      name: 'VOICE' | 'STACK' | 'BANDS'
// `slot` is the element of the page to fill (its boxes flow into one shared, wrapping field of groups); `kontext` = { ctx (the face context of gross.js),
// schreiber (the cell writer of lowline.js: zelle(), neueZelle(), schreibe(zelle), mSlot()), knoepfe (the knob field of rawline_knoepfe.js: gruppe([knob numbers],
// opt), zeichne(), schreibe(nr, pos), wert(nr)), spur0() (the stand of the track), rasterSlot (the element below the groups, for the step face) }.
// All pages are built at once and drawn with the housing, and closed with it. A name without a builder shows a placeholder.
import { el } from '../page_state.js';

export const SEITEN = ['VOICE', 'STACK', 'BANDS'];
export const SEITEN_BAUER = {};

/** baueSeitenRahmen(seitenSlot, kontext) -> { zeichne(), schliesse() }. Every page is `.rw-seite[data-seite]` in `seitenSlot` (display: contents, see rawline.css). */
export function baueSeitenRahmen(seitenSlot, kontext) {
  let zu = false;
  const gebaut = {};
  for (const name of SEITEN) {
    const s = el('div', 'rw-seite'); s.dataset.seite = name;
    seitenSlot.append(s);
    const bauer = SEITEN_BAUER[name];
    if (bauer) gebaut[name] = bauer(s, kontext);
    else { s.append(el('p', 'rw-platz', `${name}: this page is not built yet`)); gebaut[name] = { zeichne() {}, schliesse() {} }; }
  }
  function zeichne() {
    if (zu) return;
    for (const g of Object.values(gebaut)) g.zeichne();
  }
  function schliesse() {
    if (zu) return;
    zu = true;
    for (const g of Object.values(gebaut)) g.schliesse();
  }
  return { zeichne, schliesse };
}
