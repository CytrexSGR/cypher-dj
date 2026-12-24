// The door to the Beat FX picture: the name FX1 / FX2 of a unit opens it (one device face per page).
import { $, zustand } from './page_state.js';
import { fxState } from './beat_fx_view.js';
import { proTaktJetzt } from './bar_live.js';
import { uhrKopf } from './loop_rec_view.js';
import { oeffneFace } from './face/frame.js';
import { baueBeatFxBild } from './beat_fx_picture.js';

const quelle = (u) => ({ unit: () => fxState(u), beat: (now) => uhrKopf.beat(now), bpm: () => zustand.bpm, perBar: () => proTaktJetzt() });

function oeffne(doc, u) {
  let bild = null;
  oeffneFace({
    id: `beatfx:${u + 1}`, titel: `BEAT FX ${u + 1}`, wurzel: doc,
    bauen(inhalt) {
      inhalt.parentElement.classList.add('bfx-face');
      inhalt.parentElement.style.setProperty('--fa', u ? 'var(--warn)' : 'var(--text)');   // the unit's colour of the page (#fx-1, #fx-2)
      bild = baueBeatFxBild(inhalt, quelle(u));
      return { zerstoere: () => bild.zerstoere() };
    },
    live: (now) => bild.live(now),
  });
}

export function bindeBeatFxBild(doc = document) {
  for (let u = 0; u < 2; u++) {
    const name = $(`#fx-${u + 1} > label`);
    if (!name) continue;
    name.classList.add('bfx-open');
    name.setAttribute('role', 'button');
    name.setAttribute('tabindex', '0');
    name.setAttribute('title', `Show the picture of Beat FX ${u + 1}`);
    name.addEventListener('click', () => oeffne(doc, u));
    name.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      oeffne(doc, u);
    });
  }
}
