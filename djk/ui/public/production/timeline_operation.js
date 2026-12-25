// PRODUCTION (D1 V1): Zeitachse bedienen und zeichnen. Ansicht (Zoom, Scroll), Raster-Wahl GRID, FOLLOW-Schalter,
// Rad (Rad: waagrecht · Strg+Rad: Zoom um den Zeiger · Umschalt+Rad: Spuren) und das Arrangement-Canvas. Zoom, Raster
// und FOLLOW sind Bequemlichkeit je Browser (localStorage), nie Projektdaten (L7).
import { neueAnsicht, zoomUm, scrolle, RASTER, RASTER_VORGABE, PX_PRO_BEAT_VORGABE, projektEnde, leiste, ausLeiste } from './timeline.js';
import { zeilenFuer, zeilenHoehe } from './layout.js';
import { offeneIndizes } from './lanes.js';
import { takeZeilenVon } from './takes.js';
import { neueWellen } from './waves.js';
import { Arrangement } from './arrangement.js';

// Argumente für das Bild des Arrangements aus dem Seitenstand (rein, getestet: stems geht mit)
// content model slice 1 (C13): the indices of the audio tracks whose content lane row is open (st.inhaltOffen holds track ids, page state like laneOffen)
export const inhaltIndizes = (st, projekt = st.projektEntwurf ?? st.projekt) => new Set((projekt?.spuren ?? []).flatMap((s, i) => (s.art === 'audio' && st.inhaltOffen?.has(s.id) ? [i] : [])));
export const arrBild = (st) => ({ takeZeilen: takeZeilenVon(st, st.projektEntwurf ?? st.projekt), lanen: offeneIndizes(st.projektEntwurf ?? st.projekt, st.laneOffen), ansicht: st.ansicht, laneZiel: st.laneZiel, inhalt: inhaltIndizes(st), projekt: st.projektEntwurf ?? st.projekt, loop: st.loopEntwurf ?? st.projekt?.loop ?? null, loopZug: (st.loopEntwurf ?? null) !== null, straenge: st.laneOffen,
  kopfBeat: st.kopfBeat, startBeat: st.start, geist: st.geist, stems: st.stems, ueber: st.autoUeber ?? [] });
// Another project: the chosen lane targets belong to the old one (track ids can repeat), so they are dropped. Returns and the master are collapsed by
// default: their ids (r<n> repeat between projects, 'master' exists in all) leave the open rows on a switch. Tracks and groups keep their open rows
// (a known leftover of slice 1, not changed here). The same project (edit, undo, redo, reload of the same slug) keeps everything.
export function laneZustandBeiProjekt(st, wechsel) {
  if (!wechsel) return;
  st.laneZiel.clear();
  for (const id of [...st.laneOffen]) if (id === 'master' || /^r\d+$/.test(id)) st.laneOffen.delete(id);
}
// Another project starts at its bar 1: where the one before was scrolled to says nothing about it. The zoom is the person's and stays.
export const viewForProject = (view, switched) => (switched ? { ...view, beat0: 0 } : view);
export function bindeZeitachse(ctx) {
  const { st, $ } = ctx;
  st.ansicht = { ...neueAnsicht(), pxProBeat: Number(ctx.lies('djk-prod-zoom', PX_PRO_BEAT_VORGABE)) || PX_PRO_BEAT_VORGABE };
  st.raster = ctx.lies('djk-prod-raster', RASTER_VORGABE);
  st.follow = ctx.lies('djk-prod-follow', 'an') !== 'aus';
  st.geist = null;          // Ablage-Geist beim Ziehen (storage.js)
  st.loopEntwurf = null;    // Loop-Klammer während des Ziehens (transport.js)
  const arr = new Arrangement({ lineal: $('lineal'), spuren: $('spuren'), ueber: $('ueber'), wellen: neueWellen() });
  ctx.breite = () => arr.breite();     // vom ResizeObserver des Zeichners, keine Messung je Bild (FOLLOW fragt jedes Bild)
  ctx.setzeAnsicht = (a) => { st.ansicht = a; ctx.merke('djk-prod-zoom', String(a.pxProBeat)); };
  const zeigeFollow = () => { $('follow').classList.toggle('an', st.follow); $('follow').setAttribute('aria-pressed', String(st.follow)); };
  ctx.setzeFollow = (an) => { st.follow = an; ctx.merke('djk-prod-follow', an ? 'an' : 'aus'); zeigeFollow(); };
  zeigeFollow();
  $('follow').addEventListener('click', () => ctx.setzeFollow(!st.follow));
  for (const r of RASTER) { const o = document.createElement('option'); o.value = r.wert; o.textContent = r.text; $('raster').append(o); }
  if (!RASTER.some((r) => r.wert === st.raster)) st.raster = RASTER_VORGABE;
  $('raster').value = st.raster;
  $('raster').addEventListener('change', () => { st.raster = $('raster').value; ctx.merke('djk-prod-raster', st.raster); });
  $('zoom-ein').addEventListener('click', () => ctx.setzeAnsicht(zoomUm(st.ansicht, 1.5, ctx.breite() / 2)));
  $('zoom-aus').addEventListener('click', () => ctx.setzeAnsicht(zoomUm(st.ansicht, 1 / 1.5, ctx.breite() / 2)));
  const rad = (e) => {
    e.preventDefault();
    if (e.ctrlKey) { ctx.setzeAnsicht(zoomUm(st.ansicht, e.deltaY < 0 ? 1.15 : 1 / 1.15, e.offsetX)); return; }
    if (e.shiftKey) { $('koerper').scrollTop += e.deltaY; return; }
    st.ansicht = scrolle(st.ansicht, e.deltaX || e.deltaY);
    if (st.follow) ctx.setzeFollow(false);
  };
  $('ueber').addEventListener('wheel', rad, { passive: false });
  $('lineal').addEventListener('wheel', rad, { passive: false });
  // the marker strip scrolls and zooms like the ruler under it; offsetX is relative to the target (a flag), so the pointer x comes from clientX
  $('marker-leiste').addEventListener('wheel', (e) => rad({ ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, deltaX: e.deltaX, deltaY: e.deltaY,
    offsetX: e.clientX - $('marker-leiste').getBoundingClientRect().left, preventDefault: () => e.preventDefault() }), { passive: false });
  // Automation S1: the open lane rows live in the page state (a Set of track ids), not in the project: they survive a reload from the server
  st.laneOffen = new Set();
  st.laneZiel = new Map();   // Automation S2: spur_id → the target the open row shows (page state like laneOffen)
  ctx.offeneLanen = () => offeneIndizes(st.projekt, st.laneOffen);
  st.takeOffen = new Set();  // 1.14: the T buttons, spur ids whose take rows are shown (page state like laneOffen)
  st.vorhoeren = {};         // 1.14: {spur_id: take_id} audition map of the last /proj/aktuell (server state, shown by the speaker buttons)
  st.inhaltOffen = new Set();   // content model slice 1 (C13): the C buttons, spur ids whose content lane row is shown (page state like laneOffen)
  ctx.zeilen = () => zeilenFuer(st.projekt, ctx.offeneLanen(), takeZeilenVon(st), st.laneOffen, inhaltIndizes(st, st.projekt));   // 1.10 T3: with the group header rows
  ctx.layoutNeu = () => { $('flaeche').style.height = `${zeilenHoehe(ctx.zeilen())}px`; };
  ctx.beimProjekt.push((p, wechsel) => { laneZustandBeiProjekt(st, wechsel); st.ansicht = viewForProject(st.ansicht, wechsel); if (wechsel) { st.takeOffen.clear(); st.inhaltOffen.clear(); } ctx.layoutNeu(); });   // spur ids repeat between projects
  // Sichtbare Scrollleiste: folgt der Ansicht in jedem Bild; ein Zug an ihr setzt beat0 (und schaltet FOLLOW aus wie das Rad).
  // gesetzt merkt die Lage, die das Bild selbst geschrieben hat: deren scroll-Ereignis ist kein Zug von Hand.
  const hl = $('hleiste'), hi = $('hleiste-inhalt');
  let gesetzt = -1;
  hl.addEventListener('scroll', () => {
    if (Math.abs(hl.scrollLeft - gesetzt) < 1) return;
    st.ansicht = ausLeiste(st.ansicht, hl.scrollLeft);
    if (st.follow) ctx.setzeFollow(false);
  });
  ctx.beimBild.push(() => {
    const l = leiste(st.ansicht, projektEnde(st.projektEntwurf ?? st.projekt), ctx.breite());
    const w = `${l.inhaltPx}px`;
    // a shrinking content clamps the scroll position (loop return, jump back): that scroll event is no pull by hand, so note the clamped place too
    if (hi.style.width !== w) { hi.style.width = w; gesetzt = hl.scrollLeft; }
    if (Math.abs(hl.scrollLeft - l.links) >= 1) { gesetzt = l.links; hl.scrollLeft = l.links; }
  });
  ctx.beimBild.push(() => arr.bild(arrBild(st)));
}
