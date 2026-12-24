// The measured spectrum of an instrument behind a drawn filter curve of its front panel. Same frequency axis as the curve (20 Hz to 20 kHz, log);
// its own level scale over the height (-90 to 0 dB), not the gain axis of the curve. The curve is the model, the area is the measured output.
import { pageTapFeed } from './tap_feed.js';

const F_MIN = 20, F_MAX = 20000, DB_MIN = -90, DB_MAX = 0;
const NS = 'http://www.w3.org/2000/svg';
export const MEASURED_TITLE = ' · measured output behind';

/** Draws into `svg` (viewBox width x height, `pad` of margin) as its first child; `title` (an element) says so while there is a picture. Returns a
 *  function that gives the tap back. */
export function spectrumBehind(svg, { tap, width, height, pad, title = null, feed = pageTapFeed(), doc = globalThis.document }) {
  const path = doc.createElementNS(NS, 'path');
  path.setAttribute('class', 'fp-kurve-spektrum');
  if (svg.prepend) svg.prepend(path); else svg.replaceChildren(path, ...(svg.kinder ?? []));
  const w = width - 2 * pad, h = height - 2 * pad, words = title?.textContent ?? '';
  const say = (on) => { if (title) { const t = on ? words + MEASURED_TITLE : words; if (title.textContent !== t) title.textContent = t; } };
  const x = (hz) => pad + (w * Math.log(Math.min(F_MAX, Math.max(F_MIN, hz)) / F_MIN)) / Math.log(F_MAX / F_MIN);
  const y = (db) => pad + h * (1 - (Math.min(DB_MAX, Math.max(DB_MIN, db)) - DB_MIN) / (DB_MAX - DB_MIN));
  function draw(s) {
    const spec = s.state === 'live' && !s.silent ? s.spectrum : null;
    say(!!spec);
    if (!spec) { path.setAttribute('d', ''); return; }
    const floor = (pad + h).toFixed(1);
    let d = `M${x(spec.hz[0]).toFixed(1)} ${floor}`;
    for (let i = 0; i < spec.hz.length; i++) d += `L${x(spec.hz[i]).toFixed(1)} ${y(spec.db[i]).toFixed(1)}`;
    path.setAttribute('d', `${d}L${x(spec.hz.at(-1)).toFixed(1)} ${floor}Z`);
  }
  const handle = feed?.add({ el: svg, tap: () => tap, front: true, draw }) ?? null;
  return () => handle?.remove();
}
