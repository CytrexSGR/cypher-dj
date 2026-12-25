// The windows of the places remember screen and position, and RESTORE WINDOWS opens them again (screens wish 2026-12-23).
// A window writes where it is and holds a browser lock while it lives. The main window keeps the set of windows to restore: every window that is open
// joins it; one that is closed leaves it after a minute in which the studio page and another window stayed open. So closing the studio (or the computer)
// keeps the set, and a window put away for good is forgotten.
// A window is opened without a handle (platz_open.js), so the lock is also how this side knows it: a held one means the window is there (it is called
// instead of opened a second time), one that does not appear means the browser did not let the window come up. A leaf: no imports but the opener.
import { oeffnePlatzFenster } from './platz_open.js';

export const VERGESSEN_MS = 60000;
export const ANKUNFT_MS = 15000;   // a window that holds no lock by then did not come up (on a loaded computer a window took 13 s to be ready)
const ANKUNFT_TAKT_MS = 200;
const MENGE = 'djk-windows';
const ORT = (key) => `djk-window-at-${key}`;
const SCHLOSS = 'djk-platz-';
const KANAL = 'djk-windows';   // BroadcastChannel: calls a window that is open already
const TAKT_MS = 1000;
const unterwegs = new Set();   // the keys of windows asked for and not there yet: no second one meanwhile

const json = (speicher, k) => { try { return JSON.parse(speicher.getItem(k) ?? 'null'); } catch { return null; } };
const schreib = (speicher, k, v) => { try { const s = JSON.stringify(v); if (speicher.getItem(k) !== s) speicher.setItem(k, s); } catch { /* no storage */ } };
const speicherJetzt = () => { try { return localStorage; } catch { return null; } };

export const gemerkteFenster = (speicher) => { const a = json(speicher, MENGE); return Array.isArray(a) ? a.filter((k) => typeof k === 'string' && /^[A-Z]$/.test(k)) : []; };
export function gemerkteLage(speicher, key) {
  const l = json(speicher, ORT(key));
  return l && [l.x, l.y, l.w, l.h].every(Number.isFinite) && l.w >= 200 && l.h >= 150 ? l : null;
}
// What a window writes about itself: the corner of the window and the size of its page, as window.open takes them.
export function merkeLage(speicher, key, f) {
  schreib(speicher, ORT(key), { x: Math.round(f.screenX), y: Math.round(f.screenY), w: Math.round(f.innerWidth), h: Math.round(f.innerHeight) });
}

/** The set after one look. `offen`: the keys of the windows that live; `zu`: key -> since when a window seen by this page is gone. Pure. */
export function naechsteMenge(gemerkt, offen, zu, jetzt) {
  const menge = new Set([...gemerkt, ...offen]);
  if (offen.length) for (const [k, seit] of zu) if (!offen.includes(k) && jetzt - seit >= VERGESSEN_MS) menge.delete(k);
  return [...menge].sort();
}

/** Inside a window of a place: holds the lock of `key`, writes the position (a window has no event for a move) and hears a call (`beiRuf`). Returns the end of
 *  the writing and listening (tests). */
export function meldeFensterAn(key, f = window, speicher = speicherJetzt(), locks = globalThis.navigator?.locks, { Kanal = globalThis.BroadcastChannel, beiRuf } = {}) {
  locks?.request(SCHLOSS + key, () => new Promise(() => {}));
  const funk = Kanal ? new Kanal(KANAL) : null;
  if (funk) funk.onmessage = (m) => { if (m.data?.ruf === key) beiRuf?.(); };
  const merke = () => merkeLage(speicher, key, f);
  f.addEventListener('resize', merke);
  f.addEventListener('pagehide', merke);
  const takt = setInterval(merke, TAKT_MS);
  return () => { clearInterval(takt); funk?.close(); };
}

export async function offeneFenster(locks = globalThis.navigator?.locks) {
  if (!locks) return [];
  return [...new Set((await locks.query()).held.filter((l) => l.name.startsWith(SCHLOSS)).map((l) => l.name.slice(SCHLOSS.length)))].sort();
}

// The keys of `keys` whose windows are still not there after `frist` ms; returns as soon as all are.
async function ausgeblieben(keys, locks, { frist = ANKUNFT_MS, takt = ANKUNFT_TAKT_MS } = {}) {
  if (!locks) return [];
  for (const ende = Date.now() + frist; ;) {
    const offen = await offeneFenster(locks), fehlt = keys.filter((k) => !offen.includes(k));
    if (!fehlt.length || Date.now() >= ende) return fehlt;
    await new Promise((r) => setTimeout(r, takt));
  }
}
// Opens the window of `key` where it was last.
const oeffneAmOrt = (key, opt) => oeffnePlatzFenster(key, { ...opt, lage: gemerkteLage(opt.speicher ?? speicherJetzt(), key) ?? undefined });

/** The "WINDOW ↗" key of a place: opens its window where it was, or calls the one that is open. opt: { melde, speicher, locks } and for tests
 *  { fenster, schirm, Kanal, frist, takt }. */
export async function oeffneGemerkt(key, opt = {}) {
  const { melde, locks = globalThis.navigator?.locks, Kanal = globalThis.BroadcastChannel } = opt;
  if (unterwegs.has(key)) { melde?.(`The window of place ${key} is still coming up`); return; }
  unterwegs.add(key);
  try {
    if ((await offeneFenster(locks)).includes(key)) {
      // a page cannot bring another window forward without its handle: that window flashes, so it is found
      if (Kanal) { const funk = new Kanal(KANAL); funk.postMessage({ ruf: key }); funk.close(); }
      melde?.(`Place ${key} already has a window (its title starts with “djk ${key}”): it flashes now`);
      return;
    }
    oeffneAmOrt(key, opt);
    if ((await ausgeblieben([key], locks, opt)).length) melde?.(`The window of place ${key} did not come up: allow pop-ups for this page`, true);
  } finally { unterwegs.delete(key); }
}

// Placing a window on another screen needs the permission `window-management`. While the browser has not asked yet it asks now; the click is then used up,
// so the person presses once more. Returns false in that case. Without the API (or once decided either way) the windows are opened right away.
async function darfPlatzieren(f) {
  if (typeof f.getScreenDetails !== 'function') return true;
  try {
    if ((await f.navigator.permissions.query({ name: 'window-management' })).state !== 'prompt') return true;
    await f.getScreenDetails();
  } catch { /* refused or unknown to this browser: open them where the browser puts them */ return true; }
  return false;
}

/** The RESTORE WINDOWS key. */
export async function stelleWiederHer(melde, { speicher = speicherJetzt(), locks = globalThis.navigator?.locks, fenster = globalThis.window, oeffne = oeffneAmOrt, frist, takt } = {}) {
  const gemerkt = gemerkteFenster(speicher);
  if (!gemerkt.length) { melde('No window to restore yet: open one with WINDOW ↗ on a place'); return; }
  if (!(await darfPlatzieren(fenster))) { melde('Press RESTORE WINDOWS once more: the windows go back to their screens'); return; }
  const offen = await offeneFenster(locks), zu = gemerkt.filter((k) => !offen.includes(k)), fehlen = zu.filter((k) => !unterwegs.has(k));
  if (!fehlen.length) { melde(zu.length ? 'Your windows are still coming up' : 'All your windows are open already'); return; }
  for (const k of fehlen) { unterwegs.add(k); oeffne(k, { speicher, fenster }); }
  let blockiert;
  try { blockiert = await ausgeblieben(fehlen, locks, { frist, takt }); } finally { for (const k of fehlen) unterwegs.delete(k); }
  // without the pop-up permission the first window.open of a click uses the click up: the others are blocked, and the next press gets the next one
  if (blockiert.length) melde(`${blockiert.length} of ${fehlen.length} windows did not come up: allow pop-ups for this page (without it each press opens one more window)`, true);
}

/** Is a window of the set not open? Then, and only then, the key shows. */
export const fehltEins = (gemerkt, offen) => gemerkt.some((k) => !offen.includes(k));

/** The main window: keeps the set and binds the key. */
export function bindeFensterMerken({ knopf, melde, speicher = speicherJetzt(), locks = globalThis.navigator?.locks }) {
  const gesehen = new Set(), zu = new Map();
  const zeige = (offen) => { if (knopf) knopf.hidden = !fehltEins(gemerkteFenster(speicher), offen); };
  void offeneFenster(locks).then(zeige);
  const takt = locks && setInterval(async () => {
    const offen = await offeneFenster(locks), jetzt = Date.now();
    for (const k of offen) { gesehen.add(k); zu.delete(k); }
    for (const k of gesehen) if (!offen.includes(k) && !zu.has(k)) zu.set(k, jetzt);
    schreib(speicher, MENGE, naechsteMenge(gemerkteFenster(speicher), offen, zu, jetzt));
    zeige(offen);
  }, TAKT_MS);
  knopf?.addEventListener('click', () => { void stelleWiederHer(melde, { speicher, locks }); });
  return () => clearInterval(takt);
}
