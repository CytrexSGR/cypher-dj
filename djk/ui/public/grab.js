// GRAB: what a place (A to H) or the loop player plays becomes a new break track in a groove box. The GRAB key of a place head, of a track deck (beside
// BEAT) and of the loop player opens one small menu: 8 or 16 slices, then 1, 2 or 4 bars; a press on a length starts at once. POST /grab does the work: it takes the next bars
// (1 bar from the next bar line, 2 and 4 from the next block of that length), so the answer comes when the take is through. Its sentence says which
// box and track, and what to open.
import { el, melde, zustand } from './page_state.js';
import { chipGruppe } from './bedien/chip.js';
import { pultContainerPlayer, pultPlaceIds } from './pult.js';

const LENGTHS = [1, 2, 4];       // bars, as GRAB_BARS of the server (areas/live/grab.ts)
let slices = 16;                 // the last chosen number of slices stays for the next grab
let open = null;                 // {menu, anchor}
let busy = false;

export function closeGrabMenu() {
  if (!open) return;
  open.menu.remove();
  globalThis.document?.removeEventListener?.('pointerdown', outside, true);
  open = null;
}
function outside(e) { if (open && !open.menu.contains(e.target) && !open.anchor.contains(e.target)) closeGrabMenu(); }

// where a take of this length begins: the recorder starts on a multiple of its length
const startsAt = (bars) => (bars === 1 ? 'from the next bar line' : `from the next ${bars} bar block`);

/** Takes `bars` bars of place `place` (9: the loop player) and says the outcome on the page. */
export async function grab(place, bars) {
  if (busy) { melde('A grab is running already.'); return; }
  busy = true;
  const from = pultPlaceIds[place - 1];
  melde(`Grabbing ${bars} bar${bars === 1 ? '' : 's'} of ${from}, ${startsAt(bars)} …`, false, true);
  try {
    let status = 0, j;
    try {
      const r = await fetch('/grab', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ place, bars, slices }) });
      status = r.status;
      j = await r.json().catch(() => ({}));
    } catch (e) { j = { fehler: `page server unreachable: ${e.message}` }; }
    const ok = status === 200 && j?.ok === true;
    melde(ok ? j.text : `GRAB ${from}: ${j?.text ?? j?.fehler ?? 'refused'}`, !ok);
  } finally { busy = false; }
}

function row(menu, title, items) {
  const head = el('div', 'menue-gruppe', title);
  const line = el('div', 'beat-zeile');
  line.append(...items);
  menu.append(head, line);
}

/** The GRAB key of track deck n, beside its BEAT key. */
export function grabKey(n) {
  const b = el('button', 'tb tb-klein grabknopf', 'GRAB');
  b.setAttribute('type', 'button');
  b.dataset.grab = String(n);
  b.title = 'Grab 1, 2 or 4 bars of what this deck plays as a break track in a groove box';
  b.addEventListener('click', () => {
    if (!(Number(zustand.decks[n]?.status) >= 1)) { melde('Load a track on this deck first.'); return; }
    openGrabMenu(b, pultContainerPlayer.indexOf(n) + 1);
  });
  return b;
}

/** Opens the menu under `anchor` for a place. A second press on the same key closes it. */
export function openGrabMenu(anchor, place) {
  const again = open?.anchor === anchor;
  closeGrabMenu();
  if (again) return null;
  const menu = el('div', 'menue beat-menue grab-menue');   // the look and the rows of the BEAT menu (drum_pattern.css)
  menu.setAttribute('role', 'menu');
  const count = chipGruppe([{ wert: 8, text: '8' }, { wert: 16, text: '16' }],
    { wert: slices, beiWahl: (v) => { slices = v; }, beschriftung: 'Number of slices', datenName: 'grabSlices' });
  row(menu, 'Slices', [count.knoten]);
  row(menu, `Grab ${pultPlaceIds[place - 1]} into a groove box`, LENGTHS.map((bars) => {
    const b = el('button', 'tb tb-klein', `${bars} bar${bars === 1 ? '' : 's'}`);
    b.setAttribute('type', 'button');
    b.dataset.grabBars = String(bars);
    b.title = `${bars} bar${bars === 1 ? '' : 's'} of what sounds here, ${startsAt(bars)}, as a break track playing in time`;
    b.addEventListener('click', () => { closeGrabMenu(); grab(place, bars); });
    return b;
  }));
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeGrabMenu(); });
  (document.body ?? document.querySelector('body')).append(menu);
  open = { menu, anchor };
  // under the key, inside the window
  const a = anchor.getBoundingClientRect(), m = menu.getBoundingClientRect();
  const w = globalThis.innerWidth ?? 1920, h = globalThis.innerHeight ?? 1080;
  menu.style.left = `${Math.round(Math.max(4, Math.min(a.left, w - m.width - 4)))}px`;
  menu.style.top = `${Math.round(a.bottom + m.height + 4 <= h ? a.bottom + 4 : Math.max(4, a.top - m.height - 4))}px`;
  globalThis.document?.addEventListener?.('pointerdown', outside, true);
  return menu;
}
