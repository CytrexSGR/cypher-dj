// Workbench region START: the first step of an empty module. A module with no track and no machine used to show an empty note grid and nothing else; this panel
// takes the place of the grid and offers the ways to begin: an instrument track (the picker of the TRACKS panel), the INSTRUMENTS tab of the shelf, or a groove
// machine inside this module. It goes away with the first track or machine and comes back when the last one is gone. UI texts English.
import { MASCHINE_TEXT, MASCHINEN_TYPEN, maschinenGruppe } from './machine.js';
import { NEU_TEXT } from './tracks.js';
import { TYP_WORT } from '../maschine/model.js';

export const START_TEXT = {
  titel: 'This module is empty',
  text: 'Start with an instrument or a groove machine. Whatever you add stays in this module; the SHELF holds more sounds.',
  regal: 'SHELF: INSTRUMENTS',
  regalTitel: 'Open the shelf on the INSTRUMENTS tab: every instrument has a TO TRACK button',
  maschinen: 'Or a groove machine in this module',
};

/** An open module with no track at all and no machine group has nothing to edit yet. */
export const modulLeer = (p) => !!p && (p.spuren ?? []).length === 0 && !maschinenGruppe(p);

const el = (tag, klasse, text) => { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text !== undefined) e.textContent = text; return e; };

export function bindeStart(ctx) {
  const { st, $ } = ctx;
  const host = $('start');
  const titel = el('h3', 'w-titel', START_TEXT.titel);
  const text = el('p', 'w-start-text', START_TEXT.text);
  const haupt = el('div', 'w-start-zeile');
  const spur = el('button', 'tb w-start-haupt', NEU_TEXT.knopf); spur.type = 'button'; spur.setAttribute('data-w', 'start-spur');
  spur.setAttribute('title', 'Pick an instrument for the first track of this module');
  spur.addEventListener('click', () => ctx.spurNeuMenue?.(spur));
  const regal = el('button', 'tb', START_TEXT.regal); regal.type = 'button'; regal.setAttribute('data-w', 'start-regal'); regal.setAttribute('title', START_TEXT.regalTitel);
  regal.addEventListener('click', () => ctx.regalOeffnen?.('instrumente'));
  haupt.append(spur, regal);
  const maschinen = el('div', 'w-start-zeile');
  for (const typ of MASCHINEN_TYPEN) {
    const b = el('button', 'tb', MASCHINE_TEXT.neu(typ)); b.type = 'button';
    b.setAttribute('data-w', 'start-maschine'); b.setAttribute('data-typ', typ); b.setAttribute('title', MASCHINE_TEXT.neuTitel(typ, true));
    b.addEventListener('click', () => ctx.neueMaschine?.({ name: `${TYP_WORT[typ]} Machine`, typ }));
    maschinen.append(b);
  }
  host.append(titel, text, haupt, el('p', 'w-start-text w-start-klein', START_TEXT.maschinen), maschinen);

  const zeige = (p) => {
    const leer = modulLeer(p);
    host.hidden = !leer;
    if (p) $('noten').hidden = leer;   // the note grid has nothing to show before the first track
  };
  ctx.beimProjekt.push((p) => zeige(p));
}
