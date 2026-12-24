// The drum rack of the compact Strudel deck (plan 2026-12-16, W1-D): the strip that takes the place of the old kit hint ("sample kit: the pattern names the sounds") in the
// sound card of a kit stream. It is as high as the strip beside it (the band keeps its height): one row with the kit menu and the page keys, then eight pads in two rows.
// The state is the store of the stream (rack_store.js), the same one the large view draws. The card hides itself for a stream that is no kit.
import { el } from '../page_state.js';
import { zaehlText } from '../format_text.js';
import { rackSpeicher } from './rack_store.js';
import { KOMPAKT_PADS } from './rack_model.js';
import { zeichneGitter, bindeGitter, zeichneKitMenue, baueKitMenue, baueHier } from './rack.js';
import { bindeRackFokus } from './rack_fokus.js';

/** The strip of stream `strom` (hidden until `auffrische(true)`): { wurzel, auffrische(kit) }. */
export function baueRackKompakt(strom) {
  const sp = rackSpeicher(strom);
  const w = el('div', 'rack-kompakt');
  w.dataset.strom = String(strom);
  w.hidden = true;
  const menue = baueKitMenue(sp, 'rack-kmenue');
  const knopf = (richtung, text, titel) => {
    const b = el('button', 'tb tb-klein rack-kseite', text);
    b.type = 'button'; b.dataset.richtung = String(richtung); b.title = titel;
    return b;
  };
  const zurueck = knopf(-1, '‹', 'Previous eight pads'), vor = knopf(1, '›', 'Next eight pads');
  const gitter = el('div', 'rack-kgitter');
  gitter.setAttribute('role', 'group'); gitter.setAttribute('aria-label', 'Pads');
  const kopf = el('div', 'rack-kkopf');
  const hier = baueHier(sp, () => w, 'tb tb-klein rack-khier', true);
  kopf.append(zurueck, menue, vor, hier.knoten);
  w.append(kopf, gitter);
  let seite = 0;
  const gehe = (d) => { seite = Math.max(0, Math.min(sp.seitenZahl(KOMPAKT_PADS) - 1, seite + d)); zeichne(); };
  zurueck.addEventListener('click', () => gehe(-1));
  vor.addEventListener('click', () => gehe(1));
  bindeGitter(gitter, sp);
  const rf = bindeRackFokus({ wurzel: w, strom, pro: KOMPAKT_PADS, seite: () => seite, noten: () => sp.z?.pads });   // W3-C: the controller pads play the page shown here
  function zeichne() {
    seite = Math.min(seite, sp.seitenZahl(KOMPAKT_PADS) - 1);
    zeichneKitMenue(menue, sp);
    hier.zeige();
    zeichneGitter(gitter, sp, KOMPAKT_PADS, seite, true);
    zurueck.disabled = seite === 0;
    vor.disabled = seite >= sp.seitenZahl(KOMPAKT_PADS) - 1;
    menue.title = sp.z ? `Kit ${sp.z.kit}: ${zaehlText(sp.z.pads.length, 'pad')}, page ${seite + 1} of ${sp.seitenZahl(KOMPAKT_PADS)}` : 'The rack does not answer';
    rf.pruefe();
  }
  sp.abonniere(() => { if (w.isConnected && !w.hidden) zeichne(); });
  return {
    wurzel: w,
    auffrische(kit) {
      if (w.hidden === kit) { w.hidden = !kit; if (kit && !w.dataset.gezeichnet) { w.dataset.gezeichnet = '1'; zeichne(); } }
      if (kit && w.offsetParent !== null) sp.brauche();
    },
  };
}
