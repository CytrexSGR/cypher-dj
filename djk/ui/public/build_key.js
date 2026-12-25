// The big switch of a panel (`big`, panel_bauer.js) and the run it shows (`run`): waiting for the bar line, building with what is left, DROP
// (words and fill: build_run.js keyView). The pictures are computed from the beat clock; a frame loop runs only while a run is shown and the key can
// be seen. Without a run source or a clock the key is just a big key.
import { keyView, lengthText } from './build_run.js';
import { neueSchleife } from './mod_display.js';

const FRAME_MS = 33;       // at most 30 pictures a second
const LOOK_MS = 500;       // how often the loop looks whether the key can still be seen (no layout read per frame)

/** Builds the insides of `b` (which holds the LED and the name already) and answers redraw(). opt: the options of baueFrontplatte
 *  ({ run?: {view(), watch(f)}, beat?(), rahmen?, rahmenAbbrechen?, sichtbar?, jetzt? }). `length()` is the chosen length option or undefined. */
export function bigKey({ d, b, name, label, length, opt, el, aufraeumen }) {
  b.classList.add('fp-bigkey');   // not fp-gross: that is the button that opens the device page, and the tablet view hides it
  const fill = el('i', 'fp-bigkey-fill'), sub = el('span', 'fp-bigkey-sub');
  fill.setAttribute('aria-hidden', 'true');
  b.append(sub, fill);
  const source = opt.run && opt.beat ? opt.run : null;
  const put = (e, text) => { if (e.textContent !== text) e.textContent = text; };
  let phase = null, filled = null;
  const draw = () => {
    const v = source ? keyView(source.view(), opt.beat()) : { phase: 'idle', main: '', sub: '', fill: 0 };
    if (v.phase !== phase) { phase = v.phase; b.dataset.lauf = phase; }
    put(name, phase === 'idle' ? label : v.main);
    b.classList.toggle('fp-zahl', /^\d+$/.test(v.main));   // the last beats are large
    put(sub, phase === 'idle' ? lengthText(length()) : v.sub);
    const f = String(Math.round(v.fill * 1000) / 1000);
    if (f !== filled) { filled = f; b.style.setProperty('--fill', f); }
  };
  if (!source) return draw;
  const clock = opt.jetzt ?? (() => globalThis.performance.now());
  let drawn = -Infinity, looked = -Infinity, seen = true;
  const step = () => {
    const now = clock();
    if (now - looked >= LOOK_MS) { looked = now; seen = b.isConnected !== false && b.offsetParent !== null; }
    if (!seen) return false;
    if (now - drawn >= FRAME_MS) { drawn = now; draw(); }
    return phase !== 'idle';
  };
  const loop = neueSchleife(step, { rahmen: opt.rahmen, abbrechen: opt.rahmenAbbrechen, sichtbar: opt.sichtbar, jetzt: opt.jetzt });
  // drawn now, then by the loop while something runs; also called by aktualisiere(), which finds a key that is shown again
  const redraw = () => { draw(); drawn = clock(); if (phase !== 'idle') { looked = -Infinity; loop.an(); } };
  const stop = () => { loop.aus(); unwatch(); d.removeEventListener?.('visibilitychange', shown); };
  // a panel that was replaced without being taken down lets go at the next word
  const unwatch = source.watch(() => { if (b.isConnected === false) stop(); else redraw(); });
  const shown = () => { if (!d.hidden) redraw(); };
  d.addEventListener?.('visibilitychange', shown);
  aufraeumen.push(stop);
  return redraw;
}
