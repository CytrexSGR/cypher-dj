// Tempo and keylock controls.
import { keylockStand, keylockAnfrage, keylockMeldung } from './messages.js';
import { linkText, linkKlassen, linkAnfrage, linkMeldung, clockStand, clockAnfrage, clockMeldung, clockText } from './link_clock.js';
import { $, melde, zustand } from './page_state.js';
import { proTaktJetzt } from './bar_live.js';

// Plan Tempo-Folge: Master-Tempo. Enter im Feld oder − / + (Shift: 0,1); der Kern fährt es ab der nächsten Eins
// über einen Takt. Die Ablehnung steht als Meldung da. Laufende Decks folgen im Varispeed (Welle 3, ADR 028).
const TEMPO_GRUND = { bereich: '60 to 200 BPM', ueberlappung: 'a tempo change is already running', karte_voll: 'too many tempo changes queued' };
// Code-Review F6: - / + count from the ordered target while that ramp waits or runs, not from the value inside the ramp. Audit DJ-1: only then. The order is
// dropped once its time is over (wait for the next bar, 4 beats of ramp, 2 beats to spare) or the tempo is outside the span it passes through: someone else
// moved it. An order given while the one before still holds keeps that one's span too: the tempo is still on the earlier ramp.
let bestellt = null;   // { tief, hoch, ziel, bis }
const eigene = (bpm) => (bestellt && performance.now() < bestellt.bis && bpm >= bestellt.tief - 0.005 && bpm <= bestellt.hoch + 0.005 ? bestellt : null);
function tempoBasis() {
  const bpm = zustand.bpm ?? 128, b = eigene(bpm);
  if (b) return b.ziel;
  bestellt = null;
  return bpm;
}
async function setzeTempo(bpm) {
  const von = zustand.bpm ?? 128;
  try {
    const r = await fetch('/tempo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bpm }) });
    const j = await r.json();
    window.djkGesendet.push({ tempo: bpm, code: r.status, antwort: j });
    if (!r.ok) melde(`Tempo refused: ${TEMPO_GRUND[j.fehler] ?? j.fehler}`, true);
    else if (j.quittung?.status === 6) melde(`Tempo refused: ${TEMPO_GRUND[j.quittung.grund] ?? j.quittung.grund}`, true);
    else if (!j.quittung) melde('Tempo: no answer from the core', true);   // Code-Review F5
    else {
      const vorher = eigene(von);
      bestellt = { tief: Math.min(von, bpm, vorher?.tief ?? von), hoch: Math.max(von, bpm, vorher?.hoch ?? von), ziel: bpm,
        bis: performance.now() + (proTaktJetzt() + 6) * 60000 / Math.min(von, bpm) };
    }
  } catch (e) { melde(`Page server unreachable: ${e.message}`, true); }
}
// Keylock 3 (Plan 2026-10-06-keylock-echtzeit.md, Fassung 4): EIN globaler Knopf `keylock` (Vorgabe an) für Decks und
// Loop-Boxen; gesetzt über /regler (sofort, Quelle andreas), angezeigt aus /e/regler. 3b: ohne Meldung unbekannt (KEY ?).
export function zeigeKeylock() {
  const k = $('#keylock');
  if (!k) return;
  const an = keylockStand(zustand.regler);
  k.classList.toggle('an', an === true);
  k.classList.toggle('unbekannt', an === null);
  k.textContent = an === null ? 'KEY ?' : 'KEY';
  k.setAttribute('aria-pressed', an === null ? 'mixed' : String(an));
}
async function schalteKeylock() {
  const body = keylockAnfrage(keylockStand(zustand.regler));
  try {
    const r = await fetch('/regler', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    window.djkGesendet.push({ keylock: body.nach, code: r.status, antwort: j });
    const m = keylockMeldung(r.status, j);
    if (m) melde(m, true);
  } catch (e) { melde(`Page server unreachable: ${e.message}`, true); }
}

// LINK: the Link bridge's state ({laeuft, an, teilnehmer}) comes in the start frame and as an SSE event `link`; a click asks the page server to switch.
export function zeigeLink(stand) {
  if (stand) zustand.link = stand;
  const k = $('#link');
  if (!k) return;
  const s = zustand.link;
  k.textContent = linkText(s);
  for (const c of ['an', 'fehlt']) k.classList.toggle(c, linkKlassen(s).includes(c));
  k.setAttribute('aria-pressed', String(!!(s?.laeuft && s.an)));
}
async function schalteLink() {
  const body = linkAnfrage(zustand.link);
  try {
    const r = await fetch('/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    window.djkGesendet.push({ link: body.an, code: r.status, antwort: j });
    const m = linkMeldung(r.status, j);
    if (m) melde(m, true);
  } catch (e) { melde(`Page server unreachable: ${e.message}`, true); }
}

// CLOCK: the MIDI clock switch, the row `clock`; set over /regler, shown from the core's own report (unknown until it reported).
export function zeigeClock() {
  const k = $('#clock');
  if (!k) return;
  const an = clockStand(zustand.regler);
  k.classList.toggle('an', an === true);
  k.classList.toggle('unbekannt', an === null);
  k.textContent = clockText(an);
  k.setAttribute('aria-pressed', an === null ? 'mixed' : String(an));
}
async function schalteClock() {
  const body = clockAnfrage(clockStand(zustand.regler));
  try {
    const r = await fetch('/regler', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    window.djkGesendet.push({ clock: body.nach, code: r.status, antwort: j });
    const m = clockMeldung(r.status, j);
    if (m) melde(m, true);
  } catch (e) { melde(`Page server unreachable: ${e.message}`, true); }
}

export function bindeTempo() {
  $('#clock')?.addEventListener('click', schalteClock);
  zeigeClock();
  $('#link')?.addEventListener('click', schalteLink);
  $('#keylock')?.addEventListener('click', schalteKeylock);
  zeigeKeylock();
  const f = $('#bpm');
  f.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const v = Number(f.value.replace(',', '.')); f.blur(); if (Number.isFinite(v)) setzeTempo(v); else melde('Tempo: not a number', true); }
    if (e.key === 'Escape') f.blur();
  });
  f.addEventListener('focus', () => f.select());
  for (const [id, d] of [['#bpm-minus', -1], ['#bpm-plus', 1]]) {
    $(id).addEventListener('click', (e) => setzeTempo(Math.round((tempoBasis() + d * (e.shiftKey ? 0.1 : 1)) * 100) / 100));
  }
}
