// Stream chips and arc line of the Strudel place (strand 11, task 8.2; compact since 2026-12-16).
// The chips are the stream tabs of strudel_module.js (number, role, short name, level bar, activity dot): this module feeds them the short name of the
// stream (`bezeichnung`, else the pattern start, dimmed) and the activity blink (a level jump on the channel makes the chip blink), and it draws the
// running Cypher arc line above them (GET /spur `bogen`, computed by the server: no arc logic here).
import { $, el } from './page_state.js';
import { beiPegel } from './deck_view.js';
import { beiSpurListe } from './track_tape_view.js';

const BLINK_DB = 6, BLINK_MS = 160, BODEN_DB_PRO_S = 1, BODEN_ABSTAND_MAX_DB = 30, STILLE_DB = -90;
const strom = new Map();   // n -> { bezeichnung, text }
const boden = new Map();   // kanal -> { db, t } the running floor of the level
const blinker = new Map(); // kanal -> timer
let bogen = null;
let jetzt = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
/** Test seam: replaces the clock (ms). */
export function setzeUhr(f) { jetzt = f; boden.clear(); }

const wurzel = () => $('#kanalband');
const chip = (n) => $(`.strom-reiter-tab[data-strom-reiter="${n}"]`);
const anfang = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);

/** The short name of stream n: its label, else the start of its pattern (dimmed by the caller), else "silent". */
export function kurzName(n) {
  const s = strom.get(n) ?? {};
  const bez = typeof s.bezeichnung === 'string' && s.bezeichnung ? s.bezeichnung : null;
  return { text: bez ?? (anfang(s.text) || 'silent'), ohneBezeichnung: bez === null };
}
/** Writes the short name into the chip of stream n (a chip that does not exist yet reads kurzName when it is built). */
export function zeigeKurzName(n, c = chip(n)) {
  const t = c && $('.kanalname', c);
  if (!t) return;
  const k = kurzName(n);
  if (t.textContent !== k.text) t.textContent = k.text;
  t.classList.toggle('ohne-bezeichnung', k.ohneBezeichnung);
  c.title = `${k.text} (stream ${n})`;
}
/** Hand-over from instanzen.js: the answer of GET /strudel?strom=n. */
export function meldeStrom(n, bezeichnung, text) {
  strom.set(n, { bezeichnung, text });
  zeigeKurzName(n);
}

/** The arc line from the GET /spur list: the first run that carries a `bogen`. */
export function zeigeBogen(liste) {
  const b = (Array.isArray(liste) ? liste : []).find((l) => l?.bogen)?.bogen ?? null;
  bogen = b;
  const w = wurzel();
  if (!w) return;
  let k = $('.kanalbogen', w);
  if (!k) { k = el('div', 'kanalbogen'); w.prepend(k); }
  k.hidden = !b;
  if (!b) { k.textContent = ''; return; }
  const im = b.takt_im_bogen > 0 ? `${b.takt_im_bogen}/${b.takte}` : `–/${b.takte}`;
  const n = b.naechste;
  const danach = n ? `in ${n.in_takten} ${n.in_takten === 1 ? 'bar' : 'bars'}: ${n.text}` : 'last section';
  k.textContent = `${b.name}  ${im}  ·  ${danach}`;
}

/** One level event: the floor follows down at once and rises 1 dB/s, but never sits more than 30 dB below the level; 6 dB above it blinks the cell.
 *  From silence (floor at or below -90 dB) the first audible level blinks once and becomes the floor, so a steady level does not keep blinking. */
export function pegelEreignis(kanal, db) {
  const m = /^erz\/(\d+)$/.exec(kanal);
  if (!m || !Number.isFinite(db)) return;
  const t = jetzt(), b = boden.get(kanal);
  const ausStille = !!b && b.db <= STILLE_DB && db > STILLE_DB;
  const fl = !b || ausStille ? db : Math.max(db - BODEN_ABSTAND_MAX_DB, Math.min(db, b.db + ((t - b.t) / 1000) * BODEN_DB_PRO_S));
  boden.set(kanal, { db: fl, t });
  if (db <= -199 || (!ausStille && db - fl < BLINK_DB)) return;
  const z = chip(Number(m[1]));
  if (!z) return;
  z.classList.add('blinkt');
  clearTimeout(blinker.get(kanal));
  blinker.set(kanal, setTimeout(() => z.classList.remove('blinkt'), BLINK_MS));
}

export const kanalbandSichtbar = () => { const w = wurzel(); return !!w && !w.hidden && w.offsetParent !== null; };
export function bindeKanalband() {
  beiPegel(pegelEreignis);
  beiSpurListe(zeigeBogen, kanalbandSichtbar);
}
export const stand = () => ({ bogen });
