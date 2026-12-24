// The door to the EQ and filter picture: the letter at the top of every channel strip (the places and the loop player, from the pult table) opens it.
// One picture at a time (one device face per page). Its spectrum comes from the sample tap of the strip (scope/tap_feed.js); while no tap is to be
// had it borrows the one spectrum source of the core through the page's lease and gives it back on close.
import { CONTAINER } from './kanaele.js';
import { pultPlaceColour } from './pult.js';
import { zustand } from './page_state.js';
import { colorArtVon } from './color_kinds.js';
import { spektrumIndex } from './spectrum.js';
import { spektrumAnsichten, spektrumAnmelden, spektrumLeihe } from './effects_gemeinsam.js';
import { oeffneFace, offenesFace } from './face/frame.js';
import { baueEqBild, spectrumSource } from './face/eq_channel.js';
import { pageTapFeed } from './scope/tap_feed.js';
import { createWetPicture } from './face/wet_picture.js';

/** The filter Q of the core (kern.toml, passed on by the page server), null while unknown. */
async function ladeGuete() {
  try { const q = (await (await fetch('/konfig')).json()).filter_guete; return typeof q === 'number' ? q : null; } catch { return null; }
}

function oeffne(doc, nr, anker, leihe, feed) {
  const { pfad, id } = CONTAINER[nr];
  const face = `eq:${pfad}`, wer = `picture:${pfad}`, mein = spektrumIndex(pfad);
  const toggle = offenesFace(doc)?.id === face;
  const source = spectrumSource({ leihe, pfad, wer });
  // Without a sample tap in this browser the source is borrowed at once. Claim before the picture that is open closes: its release then finds
  // another holder and sends nothing that could overtake this selection.
  if (!toggle && feed === null) source.draw({ state: 'unavailable' });
  const rechts = anker.getBoundingClientRect().left > (doc.defaultView?.innerWidth ?? 0) / 2;
  let q = null, bild = null, tap = null, wet = null, wetArt = 0;
  // SOUND COLOR FX with a tail of its own (colorfx.h: 1 SPACE a reverb, 2 DUB ECHO an echo) shows it below the curve; both sit in the strip, so
  // the tap of the strip carries them (the same point as the spectrum: no further slot)
  const followWet = (host) => {
    const art = colorArtVon(pfad) === 1 || colorArtVon(pfad) === 2 ? colorArtVon(pfad) : 0;
    if (art === wetArt) return;
    wetArt = art;
    wet?.destroy();
    wet = art === 0 ? null : createWetPicture(host, { mode: art === 1 ? 'tail' : 'echo', title: art === 1 ? 'MEASURED TAIL · SPACE' : 'MEASURED REPEATS · DUB ECHO',
      out: () => pfad, note: 'The whole channel strip in front of its fader: the dry sound with the color effect in it.' });
  };
  let wetHost = null;
  const f = oeffneFace({
    id: face, titel: 'EQ · FILTER', untertitel: `CHANNEL ${id}`, wurzel: doc,
    bauen(inhalt) {
      // before the picture is built: it reads its size and its colour from the frame once
      const el = inhalt.parentElement;
      el.style.setProperty('--fa', pultPlaceColour[nr]);
      el.classList.add('eq-face');
      if (rechts) el.classList.add('eq-left');   // the picture does not cover the strip it belongs to
      bild = baueEqBild(inhalt, {
        kanal: pfad,
        regler: (teil) => zustand.regler?.[`${pfad}/${teil}`],
        colorArt: () => colorArtVon(pfad),
        q: () => q,
        fine: () => source.latest(),
        taken: () => source.borrowed() && (leihe.genommen || (leihe.index !== 0 && leihe.index !== mein)),
        wahl: () => (leihe.genommen ? zustand.regler?.['spektrum/kanal'] : leihe.index),
        takeBack: () => source.takeBack(),
      });
      spektrumAnmelden(bild);
      tap = feed?.add({ el: inhalt, tap: () => pfad, front: true, draw: (s) => source.draw(s) }) ?? null;
      wetHost = doc.createElement('div');
      wetHost.className = 'eq-wet';
      inhalt.append(wetHost);
      followWet(wetHost);
      return { zerstoere() { wet?.destroy(); tap?.remove(); spektrumAnsichten.delete(bild); source.close(); bild.zerstoere(); } };
    },
    live: (jetzt) => { followWet(wetHost); return bild.live(jetzt); },
  });
  if (!f) return;
  ladeGuete().then((x) => { q = x; });
}

export function bindeEqBild(doc = document, leihe = spektrumLeihe, feed = pageTapFeed()) {
  CONTAINER.forEach(({ pfad, id }, nr) => {
    const name = doc.querySelector(`.zug[data-kanalzug="${pfad}"] .zugname`);
    if (!name) return;
    name.classList.add('eq-open');
    name.setAttribute('role', 'button');
    name.setAttribute('tabindex', '0');
    name.setAttribute('title', `Show EQ and filter of channel ${id}`);
    name.addEventListener('click', () => oeffne(doc, nr, name, leihe, feed));
    name.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      oeffne(doc, nr, name, leihe, feed);
    });
  });
}
