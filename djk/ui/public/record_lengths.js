// The length choice of the record controls (plan R-P6): bars or OPEN, one choice for all strips, drawn into the head of the player view. Its own module
// so the player view can draw it without depending on the record control (which reads the choice).
import { $$, el } from './page_state.js';
import { proTaktJetzt } from './bar_live.js';

/** Lengths in bars. The server takes them up to 32 beats, and 16 bars where the core takes that many beats (project/taktart_live.ts loopRecErlaubt). */
export const BARS = [1, 2, 4, 8, 16];
const offeredBars = (n) => BARS.filter((b) => b * n <= (b === BARS[BARS.length - 1] ? 64 : 32));

let bars = 1;                     // a number of bars or 'open'
let drawnMeter = 4;

/** The beats a press asks for at the current meter: 0 = open length. */
export const chosenBeats = () => (bars === 'open' ? 0 : bars * proTaktJetzt());
/** The meter the length keys were drawn for. */
export const drawnAt = () => drawnMeter;
export function resetRecordLengths() { bars = 1; drawnMeter = 4; }

/** Draws the length keys into every [data-rec-lengths]; a length the meter no longer offers falls back to one bar. */
export function drawRecordLengths() {
  const n = proTaktJetzt();
  drawnMeter = n;
  if (bars !== 'open' && !offeredBars(n).includes(bars)) bars = 1;
  for (const box of $$('[data-rec-lengths]')) {
    box.replaceChildren(el('span', 'rec-label', 'REC'), ...[...offeredBars(n), 'open'].map((b) => {
      const open = b === 'open';
      const k = el('button', 'tb tb-klein', open ? 'OPEN' : String(b)); k.type = 'button';
      k.dataset.recBars = String(b); k.dataset.recBeats = String(open ? 0 : b * n);
      k.title = open ? 'Record until REC is pressed again (at most 16 bars)' : `Record ${b} bar${b > 1 ? 's' : ''} (${b * n} beats)`;
      k.classList.toggle('an', b === bars);
      k.addEventListener('click', () => { bars = b; for (const x of $$('[data-rec-bars]')) x.classList.toggle('an', x.dataset.recBars === String(b)); });
      return k;
    }));
  }
}
