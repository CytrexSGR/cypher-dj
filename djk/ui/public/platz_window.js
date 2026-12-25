// Windows of one place (screens wish 2026-12-23): the key "WINDOW ↗" opens one, and inside it the page shows only its place, in the large view of the
// place's type (platz_window.css): the machine and loop player pop-ups, the large SEQ and Strudel views, a large deck for track, stems and input.
// The view follows a change of type. The controller follows the window that has the focus. While a loop player window lives, the main window keeps
// the APC20 on the clip grid (it asks the browser's locks: a closed or crashed window holds none).
import { pultPlaceIds, pultFixedPlaces } from './pult.js';
import { PLATZ_WORT } from './slots.js';
import { platzFensterZiel, fensterTyp, FOKUS_QUELLEN } from './platz_target.js';
import { oeffneGemerkt, meldeFensterAn } from './window_remember.js';
import { fokus } from './controller_fokus.js';
import { spurDesPlatzes } from './maschine/fokus_source.js';
import { maschinenSeite, maschinenStand } from './maschine/platz.js';

export const LOOP_SCHLOSS = 'djk-loop-window';
const FOKUS_TAKT_MS = 500, FOKUS_VERSUCHE = 20, RUF_MS = 2000;

// The synth of the window's place, for the controller. Machine and loop player also report themselves; a track has no synth.
function synth(ziel, typ, doc) {
  if (typ === 'maschine') {
    const spur = spurDesPlatzes(maschinenStand(), ziel.platz, maschinenSeite(ziel.platz));
    return spur ? { spur_id: spur } : null;
  }
  if (typ === 'seq') {
    const id = doc.querySelector(`.seqplatz[data-seq="${ziel.platz}"] .sq-feld [data-folge]`)?.dataset.folge;
    return id ? { spur_id: id } : null;
  }
  return null;
}

/** The window mode of this page. `schau` = { loop: the loop player pop-up, maschine: the machine pop-up }. Returns { folge(plaetze) }. */
export function bindePlatzFenster(schau, ziel = platzFensterZiel, doc = document) {
  let typ = null, versuche = 0, takt = 0;
  doc.body.classList.add('platzfenster');
  fokus.nur(FOKUS_QUELLEN, () => doc.hasFocus());
  fokus.registriere('platz', () => synth(ziel, typ, doc));
  doc.addEventListener('pointerdown', () => fokus.klick(), true);
  // this window lives, and where it is: RESTORE WINDOWS brings it back there. A second press on its WINDOW key calls it: the edge flashes
  let ruf = 0;
  meldeFensterAn(ziel.key, undefined, undefined, undefined, { beiRuf: () => {
    clearTimeout(ruf);
    doc.body.classList.add('pf-ruf');
    ruf = setTimeout(() => doc.body.classList.remove('pf-ruf'), RUF_MS);
    globalThis.focus?.();   // some window managers follow it
  } });
  if (pultFixedPlaces.includes(ziel.platz)) globalThis.navigator?.locks?.request(LOOP_SCHLOSS, { mode: 'shared' }, () => new Promise(() => {}));
  // the data of a view arrives after it opened: ask again until the controller was told once
  function meldeFokus() {
    clearInterval(takt);
    versuche = 0;
    takt = setInterval(() => { if (fokus.klick() || ++versuche >= FOKUS_VERSUCHE) clearInterval(takt); }, FOKUS_TAKT_MS);
  }
  function folge(plaetze) {
    const neu = fensterTyp(ziel, plaetze);
    if (neu !== typ) {
      if (typ) doc.body.classList.remove(`pf-${typ}`);
      if (neu) doc.body.classList.add(`pf-${neu}`);
      typ = neu;
      doc.title = `djk ${pultPlaceIds[ziel.platz - 1]}${neu ? ` · ${(PLATZ_WORT[neu] ?? neu).toUpperCase()}` : ''}`;
      meldeFokus();
    }
    if (typ === 'loops') schau.loop?.oeffne(null); else schau.loop?.schliesse();
    if (typ === 'maschine') schau.maschine?.oeffne(ziel.platz); else schau.maschine?.schliesse();
  }
  folge(null);
  return { folge };
}

/** Every "WINDOW ↗" key of the page (heads of the places, head of the loop player). */
export function bindeFensterTasten(melde, doc = document) {
  doc.addEventListener('click', (e) => {
    const t = e.target?.closest?.('[data-platz-fenster]');
    if (t) void oeffneGemerkt(t.dataset.platzFenster, { melde });
  });
}

/** The main window: `setze(true)` while a window shows the loop player. */
export function beobachteLoopFenster(setze, locks = globalThis.navigator?.locks) {
  if (!locks) return;
  setInterval(async () => { setze((await locks.query()).held.some((l) => l.name === LOOP_SCHLOSS)); }, 1000);
}
