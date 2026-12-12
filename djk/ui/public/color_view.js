// Sound color FX (zeigeColor, bindeColor).
import { colorKnopf } from './mischer_mitte.js';   // mixer middle column, knob look
import { $, $$, melde, zustand } from './page_state.js';
import { COLOR_ARTEN, colorArt, colorArtVon, zeigeColorName } from './color_kinds.js';

// SOUND COLOR FX (2026-10-11, wie am XDJ-XZ): Art und PARAMETER global über /regler (sofort, Quelle andreas), angezeigt aus
// /e/regler. Der COLOR-Regler jedes Kanals ist `filter`; seine Beschriftung zeigt die gewählte Art.
/** The target of the type buttons: '' = the global type (all channels without an own type), else a strip path whose own type <path>/color/art the buttons set. */
const ziel = () => $('#colorziel')?.value ?? '';
/** The type the buttons light for the current target: the global one, or the own one of the chosen strip (-1 = none lit, the strip follows the global type). */
function gewaehlt() {
  const z = ziel();
  if (!z) return colorArt();
  const w = zustand.regler?.[`${z}/color/art`];
  return typeof w === 'number' ? Math.round(w) : -1;
}
export function zeigeColor() {
  const a = gewaehlt();
  for (const b of $$('[data-colorart]')) { const an = Number(b.dataset.colorart) === a; b.classList.toggle('an', an); b.setAttribute('aria-checked', String(an)); }
  const folgen = $('[data-colorfolgen]');
  if (folgen) { folgen.hidden = ziel() === ''; folgen.classList.toggle('an', a === -1); }
  for (const kn of $$('.knopf[data-teil="filter"]')) {   // each channel's COLOR knob names its own type, or the global one it follows
    const l = $('.beschrift label', kn.parentElement) ?? kn.nextElementSibling?.querySelector('label');
    if (!l) continue;
    const art = kn.dataset.pfad ? colorArtVon(kn.dataset.pfad.replace(/\/filter$/, '')) : colorArt();
    l.textContent = COLOR_ARTEN[art] ?? 'FILTER'; l.classList.toggle('color-an', art !== 0);
  }
  for (const l of $$('[data-colorname]')) zeigeColorName(l);   // the loop lane strips (pop-up and DJ place): their COLOR knob names the same art
  const p = zustand.regler?.['color/param'];
  const s = $('#colorparam');
  if (s && typeof p === 'number' && !document.querySelector('.colorknopf.gegriffen')) { s.value = String(p); zeichneColorKnopf(); }
  const o = $('[data-colorparam]');
  if (o) o.textContent = `${Math.round((typeof p === 'number' ? p : Number(s?.value ?? 0.5)) * 100)}%`;
  $('#colorfx')?.classList.toggle('filter-art', a === 0);   // PARAMETER does nothing on FILTER (colorfx.cpp): shown dimmed with a note
}
let zeichneColorKnopf = () => {};
async function setzeColor(pfad, nach) {
  try {
    const r = await fetch('/regler', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pfad, nach, ab: 'jetzt' }) });
    const j = await r.json();
    window.djkGesendet.push({ [pfad]: nach, code: r.status, antwort: j });
    if (r.status !== 200) melde(`Color FX refused: ${j?.fehler ?? r.status}`, true);
    else if (j?.quittung?.status === 6) melde(`Color FX refused: ${j.quittung.grund}`, true);
  } catch (e) { melde(`Page server unreachable: ${e.message}`, true); }
}
export function bindeColor() {
  for (const b of $$('[data-colorart]')) {
    b.addEventListener('click', () => {
      const n = Number(b.dataset.colorart);
      const z = ziel();
      if (z) setzeColor(`${z}/color/art`, n === gewaehlt() ? -1 : n);   // one channel: the lit type again = follow the global type
      else setzeColor('color/art', n === colorArt() ? 0 : n);   // wie am Pult: die leuchtende Taste noch einmal = zurück auf FILTER
    });
  }
  $('[data-colorfolgen]')?.addEventListener('click', () => { const z = ziel(); if (z) setzeColor(`${z}/color/art`, -1); });
  $('#colorziel')?.addEventListener('change', zeigeColor);
  const s = $('#colorparam');
  zeichneColorKnopf = colorKnopf(s);
  let warte = null;
  s?.addEventListener('input', () => {
    const o = $('[data-colorparam]'); if (o) o.textContent = `${Math.round(Number(s.value) * 100)}%`;
    if (warte) return;
    warte = setTimeout(() => { warte = null; setzeColor('color/param', Number(s.value)); }, 40);
  });
  zeigeColor();
}
