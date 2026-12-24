// SAVE LOOP at a deck (UI gap: POST /deck/loop/sichern): the running deck loop is cut from the rendering of the track and written into the loop library as
// a loop of its own (name a|b-HHMMSS-<beats>b). EXPORT (live_view.js) puts the same cut into a loop deck cell of the live set; this key only fills the library.
import { el } from './page_state.js';

const GRUND = {
  kein_loop: 'No loop is running on this deck: set a loop first.',
  kein_kernstand: 'The deck has no state yet: load a track first.',
  unbekanntes_deck: 'That deck cannot save a loop.',
  schreiben: 'The loop file could not be written',
};
const AUS_TITEL = 'Needs a running loop: set a loop on this deck first';

/** The words for an answer of the page server. */
export function sichernText(r) {
  if (r?.status === 200 && r.j?.ok) return `Loop saved to the library as “${r.j.titel ?? r.j.name}”`;   // the name the LOOPS list shows
  const g = GRUND[r?.j?.fehler];
  return `Saving the loop failed: ${g ? g + (r.j.text ? `: ${r.j.text}` : '') : (r?.j?.text ?? r?.j?.fehler ?? 'page server unreachable')}`;
}
/** Saves the loop of deck n; post(path, body) -> {status, j}. Returns true when the loop is in the library. */
export async function sichereDeckLoop(n, post, melde) {
  const r = await post('/deck/loop/sichern', { deck: n });
  const ok = r?.status === 200 && r.j?.ok === true;
  melde(sichernText(r), !ok);
  return ok;
}
/** The key: off until zeigeSichern says a loop runs; one press at a time. */
export function sichernTaste(n, post, melde) {
  const b = el('button', 'tb tb-klein', 'SAVE');
  b.dataset.loopsichern = String(n);
  b.dataset.aus = '1';
  b.title = AUS_TITEL;
  b.disabled = true;
  b.addEventListener('click', async () => {
    if (b.disabled) return;
    b.disabled = true;
    try { await sichereDeckLoop(n, post, melde); } finally { b.disabled = b.dataset.aus === '1'; }
  });
  return b;
}
/** Switch the keys of one deck with the loop state. */
export function zeigeSichern(tasten, loopLaeuft) {
  for (const b of tasten) {
    b.dataset.aus = loopLaeuft ? '0' : '1';
    b.disabled = !loopLaeuft;
    b.title = loopLaeuft ? 'Save the running loop into the loop library (EXPORT puts it into a loop player cell instead)' : AUS_TITEL;
  }
}
