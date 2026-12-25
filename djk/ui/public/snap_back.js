// TWEAK AND SNAP BACK on the page: the key "↺ HOLD" of every channel strip. Held down, or tapped to stay lit: whatever he turns on that place glides
// back on the next beat when he lets go (tap again). Two quick taps to let go keep it. The page server does the work (areas/snap_back); this file says
// when the key is down, says so again every half second (a closed page lets go) and lights what the server reports.
import { $$, melde, postJson } from './page_state.js';
import { pultContainerPfad, pultPlaceIds } from './pult.js';

export const HOLD_MS = 350;    // a press longer than this is a hold that ends with the finger; a shorter one stays lit
export const ALIVE_MS = 500;
const KEPT_MS = 900;
export const LABEL = '↺ HOLD';

const hand = `page-${Math.random().toString(36).slice(2, 8)}`;
const mine = new Map();        // place -> { since, latched }: what this window holds
const queue = new Map();       // place -> promise: the messages of a place arrive in the order they were said
const kept = new Map();        // place -> timer of the word KEPT
let held = [];                 // the server's list [{place, by, touched}]
let beat = 0;

export const placeOfStrip = (path) => pultPlaceIds[pultContainerPfad.indexOf(path)] ?? null;
const placeOfKey = (key) => placeOfStrip(key.closest('.zug')?.dataset.kanalzug);

function draw() {
  for (const key of $$('[data-snap-hold]')) {
    const place = placeOfKey(key);
    if (!place) continue;
    const by = held.filter((h) => h.place === place).map((h) => h.by);
    const on = mine.has(place) || by.length > 0;
    key.classList.toggle('an', on);
    key.classList.toggle('snap-ai', !mine.has(place) && by.length > 0 && by.every((b) => b === 'cypher'));
    key.setAttribute('aria-pressed', String(on));
    key.textContent = kept.has(place) ? 'KEPT' : LABEL;
  }
}

function showKept(place) {
  clearTimeout(kept.get(place));
  kept.set(place, setTimeout(() => { kept.delete(place); draw(); }, KEPT_MS));
}

function say(place, action) {
  const next = (queue.get(place) ?? Promise.resolve()).then(async () => {
    const r = await postJson('/snap-back', { place, action, hand });
    if (!r.ok) { mine.delete(place); if (action !== 'alive') melde(r.j.text ?? r.j.fehler, true); }
    else {
      held = r.j.held;
      if (action === 'hold' && r.j.kept) { mine.delete(place); showKept(place); }
      else if (action === 'alive' && !r.j.holding) mine.delete(place);   // the server let go (another project, a restarted core)
    }
    draw();
  }).catch(() => { mine.delete(place); draw(); });
  queue.set(place, next);
}

function pulse() {
  if (beat || mine.size === 0) return;
  beat = setInterval(() => {
    if (mine.size === 0) { clearInterval(beat); beat = 0; return; }
    for (const place of mine.keys()) say(place, 'alive');
  }, ALIVE_MS);
}

function letGo(place) {
  if (!mine.delete(place)) return;
  say(place, 'release');
  draw();
}

function press(place) {
  if (mine.get(place)?.latched) { letGo(place); return false; }
  mine.set(place, { since: performance.now(), latched: false });
  say(place, 'hold');
  pulse();
  draw();
  return true;
}

function lift(place) {
  const m = mine.get(place);
  if (!m || m.latched) return;
  if (performance.now() - m.since >= HOLD_MS) letGo(place); else m.latched = true;
}

export function snapEreignis(a, f) {
  if (a !== 'snap') return;
  held = f.held;
  if (f.kept) { mine.delete(f.kept); showKept(f.kept); }
  draw();
}

export function bindSnapBack() {
  const keyOf = (e) => e.target?.closest?.('[data-snap-hold]');
  const pointers = new Map();   // pointerId -> place: a second finger may hold while the first one turns
  document.addEventListener('pointerdown', (e) => {
    const key = keyOf(e), place = key && placeOfKey(key);
    if (!place || e.button > 0) return;
    e.preventDefault();
    if (press(place)) pointers.set(e.pointerId, place);
  });
  const end = (e, cancelled) => {
    const place = pointers.get(e.pointerId);
    if (!place) return;
    pointers.delete(e.pointerId);
    if (cancelled) letGo(place); else lift(place);
  };
  document.addEventListener('pointerup', (e) => end(e, false), true);
  document.addEventListener('pointercancel', (e) => end(e, true), true);
  document.addEventListener('click', (e) => {   // keyboard only (a mouse or finger click comes with detail 1 and is handled above)
    const key = keyOf(e), place = key && placeOfKey(key);
    if (place && e.detail === 0 && press(place)) mine.get(place).latched = true;
  });
  addEventListener('pagehide', () => {
    for (const place of mine.keys()) navigator.sendBeacon('/snap-back', new Blob([JSON.stringify({ place, action: 'release', hand })], { type: 'application/json' }));
    mine.clear();
  });
  fetch('/snap-back').then((r) => r.json()).then((j) => { if (Array.isArray(j.held)) { held = j.held; draw(); } }).catch(() => { /* an older page server */ });
}
