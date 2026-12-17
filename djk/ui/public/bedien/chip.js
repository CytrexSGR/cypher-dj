// MASTER CHIP: the behaviour of a row of chips (structure + state). The look comes only from CSS tokens (chip.css: --chip-*, colour --farbe of the area).
//
// chipGruppe(optionen, { wert, beiWahl(wert), art, titel, datenName, beschriftung }) -> { knoten, chips, setze(wert), wert() }
//   optionen   [{ wert, text, titel? }] or plain values; the text defaults to String(wert)
//   art        'auswahl' (default: one active, a filled chip) | 'reiter' (tabs: the view of data) | 'schalter' (each chip on/off on its own)
//   Tabs (art 'reiter'): one tab stop (the active tab, tabindex roving), arrow keys / Home / End move to and select a tab; { tafel: id } on an option
//              sets aria-controls (the owner gives the panel role=tabpanel).
//   wert       the active value (auswahl, reiter) or an array of active values (schalter; an auswahl also takes an array when several chips show
//              a range, e.g. the visible bars of a strip: a click then sets the clicked value alone)
//   klein      (auswahl, schalter) the small chip size (.chip-klein) for row meta chips
//   option     { aus: true } disables the chip; { ausbau(button) } is called once after the chip is built, so the owner can add data attributes,
//              a class or an inner mark (the owner of a delegated click handler marks its chips here)
//   datenName  the data attribute set on every chip with its value, e.g. 'maBereich' -> data-ma-bereich
//   beschriftung  the aria-label of the group
// A click calls beiWahl(wert) AFTER the state changed (an auswahl/reiter chip that is already active is still reported: the owner decides).
// setze(wert) changes the state without calling beiWahl.
import { el } from '../page_state.js';
import { reiterZiel } from './reiter_tasten.js';

const KLASSE = { auswahl: 'chip', reiter: 'chip chip-tab', schalter: 'chip chip-schalter' };

export function chipGruppe(optionen, opt = {}) {
  const art = KLASSE[opt.art] ? opt.art : 'auswahl';
  const wurzel = el('span', art === 'reiter' ? 'chip-gruppe chip-reiter' : 'chip-gruppe');
  wurzel.setAttribute('role', art === 'reiter' ? 'tablist' : 'group');
  if (opt.beschriftung) wurzel.setAttribute('aria-label', opt.beschriftung);
  if (opt.titel) wurzel.title = opt.titel;
  let aktiv = art === 'schalter' ? new Set([].concat(opt.wert ?? [])) : opt.wert;
  const liste = optionen.map((o) => (o !== null && typeof o === 'object' ? o : { wert: o }));
  const chips = liste.map((o) => {
    const b = el('button', opt.klein && art !== 'reiter' ? `${KLASSE[art]} chip-klein` : KLASSE[art], o.text ?? String(o.wert));
    b.setAttribute('type', 'button');
    if (o.aus) b.setAttribute('disabled', '');
    if (art === 'reiter') b.setAttribute('role', 'tab');
    if (opt.datenName) b.dataset[opt.datenName] = String(o.wert);
    if (o.titel) b.title = o.titel;
    if (art === 'reiter' && o.tafel) b.setAttribute('aria-controls', o.tafel);
    o.ausbau?.(b);
    const waehle = () => {
      if (art === 'schalter') { if (aktiv.has(o.wert)) aktiv.delete(o.wert); else aktiv.add(o.wert); } else aktiv = o.wert;
      zeichne();
      opt.beiWahl?.(o.wert);
    };
    b.addEventListener('click', waehle);
    if (art === 'reiter') b.addEventListener('keydown', (e) => {
      const i = chips.indexOf(b);
      const ziel = reiterZiel(e.key, i, chips.length);
      if (ziel === undefined) return;
      e.preventDefault?.();
      const c = chips[ziel];
      c.focus?.(); c.click();
    });
    wurzel.append(b);
    return b;
  });
  function zeichne() {
    chips.forEach((b, i) => {
      const w = liste[i].wert;
      const an = art === 'schalter' ? aktiv.has(w) : Array.isArray(aktiv) ? aktiv.includes(w) : aktiv === w;
      b.classList.toggle('an', an);
      b.setAttribute(art === 'reiter' ? 'aria-selected' : 'aria-pressed', String(an));
      if (art === 'reiter') b.setAttribute('tabindex', an || (i === 0 && !chips.some((_, j) => aktiv === liste[j].wert)) ? '0' : '-1');
    });
  }
  zeichne();
  return {
    knoten: wurzel, chips,
    setze(w) { aktiv = art === 'schalter' ? new Set([].concat(w ?? [])) : w; zeichne(); },
    wert: () => (art === 'schalter' ? [...aktiv] : aktiv),
  };
}
