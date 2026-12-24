// The oscilloscope of a groove machine: the sum of its place behind the channel strip, in front of the fader. In the pop-up it is always there; in
// the compact frame the WAVE key in the head shows or hides it, remembered per place. It asks for a tap only while the machine is there and shown.
import { createWave } from './wave.js';
import { containerName } from '../kanaele.js';
import { pultPlaceColour } from '../pult.js';

const KEY = 'djk-wave-';
// Off until asked for in the compact frame: a picture there takes room from the sequence window, and a place of the DJ view must not scroll on its own.
const read = (platz, store) => { try { return store?.getItem(KEY + platz) === '1'; } catch { return false; } };
const storage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

/** {box (the element to put into the frame), key (the WAVE key, compact only), set(there)}. */
export function placeWave(platz, channel, { compact, store = storage(), feed, doc = globalThis.document } = {}) {
  const box = doc.createElement('div');
  box.setAttribute('class', `ma-wave${compact ? '' : ' ma-wave-large'}`);
  const label = compact ? `SUM OF PLACE ${containerName(channel)} · PRE-FADER` : `PLACE ${containerName(channel)} · SUM OF THE MACHINE, BEFORE THE FADER`;
  // the compact picture sits on the page all the time; the pop-up one is opened on purpose and takes a slot first
  const wave = createWave(box, { tap: null, label, size: compact ? 'compact' : 'large', front: !compact, ...(feed === undefined ? {} : { feed }) });
  wave.node.style.setProperty('--wv', pultPlaceColour[platz - 1]);
  wave.node.setAttribute('title', `${label}. Waveform and stereo picture, measured from the samples. Click to give it a live tap.`);
  let on = compact ? read(platz, store) : true, there = false, key = null;
  const show = () => {
    wave.set(on && there ? channel : null);
    box.hidden = !(on && there);
    if (key) { key.classList.toggle('an', on); key.setAttribute('aria-pressed', String(on)); }
  };
  if (compact) {
    key = doc.createElement('button');
    key.setAttribute('type', 'button');
    key.setAttribute('class', 'ma-wave-key tb tb-klein');
    key.textContent = 'WAVE';
    key.title = 'Show the waveform of this machine (at most two pictures are live at a time)';
    key.addEventListener('click', () => {
      on = !on;
      try { store?.setItem(KEY + platz, on ? '1' : '0'); } catch { /* without storage: only now */ }
      show();
      if (on) wave.promote();
    });
  }
  box.hidden = true;
  return { box, key, set(next) { if (next !== there) { there = next; show(); } else if (!there) box.hidden = true; } };
}
