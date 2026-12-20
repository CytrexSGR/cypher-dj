// Workbench breadcrumb of the top bar: module > machine. A machine is an element of its module (place 1), so the bar shows where the person is: on the
// machine level the machine region stands above the tracks, on the module level it is closed and the tracks, the grid and the dock have the room.
// The module crumb, the BACK key of the machine region and the machine crumb switch the level; a module that is opened, or a machine that arrives, starts on
// the machine level. A module without a machine shows only its name. UI texts English.
import { maschinenGruppe } from './machine.js';
import { TYP_WORT } from '../maschine/model.js';

export const KRUME_TEXT = {
  modulTitel: 'Module level: tracks, grid and dock (closes the machine region)',
  maschineTitel: 'Machine level: the frame and the face of the machine of this module',
  zurueck: (name) => `\u25C2 ${name}`,
  zurueckTitel: 'Back to the module level (closes the machine region; the machine stays in the module)',
};
export const maschinenWort = (p) => { const t = maschinenGruppe(p)?.maschine?.typ; return t ? TYP_WORT[t] ?? t : null; };

const el = (tag, klasse, text) => { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text !== undefined) e.textContent = text; return e; };

export function bindeKrume(ctx) {
  const { st, $ } = ctx;
  const name = $('name');
  const gruppe = el('span', 'w-krume'); gruppe.setAttribute('data-w', 'krume'); gruppe.hidden = true;
  const modul = el('button', 'w-krume-knopf'); modul.type = 'button'; modul.setAttribute('data-w', 'krume-modul'); modul.setAttribute('title', KRUME_TEXT.modulTitel);
  const trenner = el('span', 'w-krume-trenner', '\u203A'); trenner.setAttribute('aria-hidden', 'true');
  const maschine = el('button', 'w-krume-knopf'); maschine.type = 'button'; maschine.setAttribute('data-w', 'krume-maschine'); maschine.setAttribute('title', KRUME_TEXT.maschineTitel);
  maschine.hidden = true;
  gruppe.append(modul, trenner, maschine);
  name.after(gruppe);

  let ebene = 'maschine', hatte = false, zurueck = null;
  const zeige = () => {
    const wort = maschinenWort(st.projekt);
    const da = wort !== null;
    gruppe.hidden = !da; maschine.hidden = !da; name.hidden = da;
    modul.textContent = st.projekt?.name ?? ''; maschine.textContent = wort ?? '';
    modul.setAttribute('aria-current', String(da && ebene === 'modul')); maschine.setAttribute('aria-current', String(da && ebene === 'maschine'));
    modul.classList.toggle('an', da && ebene === 'modul'); maschine.classList.toggle('an', da && ebene === 'maschine');
    $('maschine').classList.toggle('w-ma-zu', da && ebene === 'modul');
    if (zurueck) zurueck.textContent = KRUME_TEXT.zurueck(st.projekt?.name ?? '');
  };
  const setze = (neu) => { ebene = neu; zeige(); };
  modul.addEventListener('click', () => setze('modul'));
  maschine.addEventListener('click', () => setze('maschine'));
  ctx.zeigeMaschine = () => setze('maschine');
  // the BACK key sits at the head of the machine region (machine.js builds the region and asks for it every time it builds it)
  ctx.maschineZurueck = () => {
    zurueck = el('button', 'w-ma-zurueck tb tb-klein', KRUME_TEXT.zurueck(st.projekt?.name ?? '')); zurueck.type = 'button';
    zurueck.setAttribute('data-w', 'ma-zurueck'); zurueck.setAttribute('title', KRUME_TEXT.zurueckTitel);
    zurueck.addEventListener('click', () => setze('modul'));
    return zurueck;
  };
  ctx.beimProjekt.push((p, wechsel) => {
    const da = maschinenWort(p) !== null;
    if (wechsel || (da && !hatte)) ebene = 'maschine';
    hatte = da;
    zeige();
  });
  zeige();
}
