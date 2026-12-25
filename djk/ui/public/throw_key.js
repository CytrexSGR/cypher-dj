// The held throw key at a send knob of the page: while it is down the send is fully open, on release the page server puts it back to what it was
// (the dub desk, POST /controller/desk/hold, so it agrees with the throw keys of the controllers). The page says every HEARTBEAT_MS what it holds; a
// page that is closed, reloaded or frozen says nothing and the server lets go by itself after two seconds.
import { postJson } from './page_state.js';

const HEARTBEAT_MS = 700;
const hand = `page${Math.random().toString(36).slice(2, 8)}`;
const held = new Map();   // key button -> send row
let beat = null;
let chain = Promise.resolve();   // one report after the other: a release must not overtake its press

function report() {
  const holds = [...new Set(held.values())].map((at) => ({ kind: 'send', at }));
  chain = chain.then(() => postJson('/controller/desk/hold', { hand, holds })).catch(() => { /* the server lets go by itself */ });
}

function down(button, row) {
  if (held.has(button)) return;
  held.set(button, row);
  button.classList.add('held');
  beat ??= setInterval(() => {
    for (const b of held.keys()) if (b.isConnected === false || b.offsetParent === null) up(b);   // its row left the page: no key is under a finger
    if (held.size) report();
  }, HEARTBEAT_MS);
  report();
}

function up(button) {
  if (!held.delete(button)) return;
  button.classList.remove('held');
  if (!held.size) { clearInterval(beat); beat = null; }
  report();
}

const releaseAll = () => { for (const b of [...held.keys()]) up(b); };
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('blur', releaseAll);
  window.addEventListener('pagehide', releaseAll);
}

/** A small key that holds the send `row` (spur/<nr>/send/<n>) open; `name` is what the send is called on the page. */
export function throwKey(row, name) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'throw-key';
  b.dataset.throw = row;
  b.textContent = 'T';
  b.setAttribute('title', `Throw: hold and this stream goes fully into the ${name}, let go and the send returns`);
  b.setAttribute('aria-label', `Throw into the ${name} (hold)`);
  b.addEventListener('pointerdown', (e) => {
    if (e.button) return;   // the left button or a finger
    e.preventDefault();     // no focus: the space bar keeps doing what it did
    b.setPointerCapture?.(e.pointerId);
    down(b, row);
  });
  for (const ende of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) b.addEventListener(ende, () => up(b));
  b.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); down(b, row); } });
  b.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); up(b); } });
  return b;
}
