// Large views of the machines, DOM part: a step grid in the master design of the sequencer step (bedien/schritt.css). It only sets classes and variables on
// `.sz-*` nodes. Built per layout (window, width, rows); `setze` and `lauf` afterwards only toggle classes (nothing is rebuilt while a pattern runs).
// baueGitter(slot, { zeilen: [{ kopf, titel?, beiKopf?(), stumm?, spanne?, sb? }], fenster: { ab, n }, spalten, beiZelle?(zeile, schritt, ereignis), text?, dicht? })
//   zeile.spanne? = columns one cell of the row spans (default 1; 2 for a 1/16 row under a 1/32 view, so equal times stand under each other): the row's steps are then
//   its OWN steps (window step / spanne), every call (`zellen`, `setze`, `lauf`, `beiZelle`) counts in them; zeile.sb? = the step of the row for its marks (default opt.sb)
//   opt.sb? = the step in beats (default 0.25): the bar, beat and eighth marks follow it (taktKlassen: 'takt', 'viertel', and 'achtel' on 1/32),
//   opt.klasse? = extra class of every cell button, opt.textKlasse? = extra class of the text, opt.minSpalten? = rows have at least this many columns (the rest are
//   disabled `aus` cells), opt.beiZelleDoppel?(zeile, schritt) = double click
//   -> { knoten, zellen(zeile) -> button[] of the window, setze(zeile, schritt, zustand), lauf(zeile, schritt|null), kopfZeigen(zeile, an), schliesse() }
import { el } from '../page_state.js';
import { zeilenVon, zellSchluessel } from './gross_sequenz.js';
import { taktKlassen } from './schritt_grid.js';

export function baueGitter(slot, opt) {
  const wurzel = el('div', 'sz-bloecke');
  const zellen = opt.zeilen.map(() => new Map());   // zeile -> (absolute step -> button)
  const koepfe = opt.zeilen.map(() => []);
  const stand = opt.zeilen.map(() => new Map());    // zeile -> (step -> state key)
  const laeufer = opt.zeilen.map(() => null);
  const segmente = zeilenVon(opt.fenster, opt.spalten);
  for (const seg of segmente) {
    const raster = el('div', `sz-raster${opt.dicht ? ' dicht' : ''}`);
    raster.style.setProperty('--sz-spalten', String(Math.max(opt.spalten, opt.minSpalten ?? 0)));
    if (segmente.length > 1) raster.dataset.ab = String(seg.ab);
    opt.zeilen.forEach((z, zi) => {
      const zeile = el('div', 'sz-zeile'); zeile.dataset.zeile = String(zi);
      if (z.kopf != null) {
        const k = el(z.beiKopf ? 'button' : 'span', 'sz-kopf', z.kopf);
        if (z.beiKopf) { k.setAttribute('type', 'button'); k.addEventListener('click', () => z.beiKopf(zi)); }
        if (z.titel) k.title = z.titel;
        koepfe[zi].push({ k, zeile });
        zeile.append(k);
      }
      const span = Math.max(1, Math.round(z.spanne ?? 1));
      for (let i = 0; i < Math.max(opt.spalten, opt.minSpalten ?? 0); i += span) {
        const s = Math.floor((seg.ab + i) / span);   // the step of the ROW (a window step without spanne)
        if (i >= seg.n) {   // a short last row keeps the column width of the rows above
          const rest = el('button', `sz aus${opt.klasse ? ` ${opt.klasse}` : ''}`); rest.setAttribute('type', 'button'); rest.disabled = true;
          if (span > 1) rest.style.gridColumn = `span ${span}`;
          zeile.append(rest); continue;
        }
        const b = el('button', `sz${opt.klasse ? ` ${opt.klasse}` : ''}`); b.setAttribute('type', 'button'); b.dataset.schritt = String(s); b.dataset.zeile = String(zi);
        b.title = `Step ${s + 1}`;
        if (span > 1) b.style.gridColumn = `span ${span}`;
        const marke = taktKlassen(s, z.sb ?? opt.sb ?? 0.25);
        if (marke) b.classList.add(marke);
        b.addEventListener('click', (e) => opt.beiZelle?.(zi, s, e));
        if (opt.beiZelleDoppel) b.addEventListener('dblclick', () => opt.beiZelleDoppel(zi, s));
        zellen[zi].set(s, b);
        zeile.append(b);
      }
      raster.append(zeile);
    });
    wurzel.append(raster);
  }
  slot.append(wurzel);

  function setze(zi, s, z) {
    const b = zellen[zi].get(s);
    if (!b) return;
    const key = zellSchluessel(z);
    if (stand[zi].get(s) === key) return;
    stand[zi].set(s, key);
    for (const k of ['an', 'akzent', 'slide', 'halten', 'gewaehlt', 'geist']) b.classList.toggle(k, !!z[k]);
    b.classList.toggle('aus', !!z.aus);
    b.disabled = !!z.aus;
    if (z.vel !== undefined) b.style.setProperty('--sz-vel', String(z.vel)); else b.style.removeProperty('--sz-vel');
    let t = b.firstChild;
    if (opt.text && z.text) { if (!t) { t = el('span', `sz-text${opt.textKlasse ? ` ${opt.textKlasse}` : ''}`); b.append(t); } if (t.textContent !== z.text) t.textContent = z.text; }
    else if (t) t.remove();
    b.setAttribute('aria-pressed', String(!!z.an));
  }
  function lauf(zi, s) {
    const alt = laeufer[zi];
    if (alt === s) return;
    if (alt !== null) zellen[zi].get(alt)?.classList.remove('lauf');
    if (s !== null) zellen[zi].get(s)?.classList.add('lauf');
    laeufer[zi] = s;
  }
  function kopfZeigen(zi, an) { for (const { k, zeile } of koepfe[zi]) { k.classList.toggle('gewaehlt', an); zeile.classList.toggle('gewaehlt', an); } }
  function kopfStumm(zi, an) { for (const { zeile } of koepfe[zi]) zeile.classList.toggle('stumm', an); }
  return { knoten: wurzel, zellen: (zi) => [...zellen[zi].values()], setze, lauf, kopfZeigen, kopfStumm, schliesse() { wurzel.remove(); } };
}
