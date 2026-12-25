// The record control of a channel strip (plans L-P4 and R-P6): on the strips of the places, of the loop player and on the master it records into a track of
// the loop player. REC starts on the next grid point into the first free cell of the target track, a second press ends an open recording on the bar line.
// The key "->L<n>" opens the menu of the eight tracks, PRE / POST choose the tap before or behind the fader. Target and tap are remembered per strip in
// this browser; the length (record_lengths.js, in the head of the player view) is one choice for all strips. The server keeps the orders (channel_export.ts);
// this view only sends presses and draws the list it gets back (GET /loopdeck/mitschnitt, SSE kanal_export).
import { CONTAINER } from './kanaele.js';
import { letzterBeat, taktText } from './loop_rec_view.js';
import { $$, el, jsonPost, melde } from './page_state.js';
import { proTaktJetzt } from './bar_live.js';
import { chosenBeats, drawRecordLengths, drawnAt, resetRecordLengths } from './record_lengths.js';
export { drawRecordLengths };
import { pultFencedLoopTracks } from './pult.js';

const TRACKS = pultFencedLoopTracks;
const RESULT_MS = 4000;
const BUSY_TITLE = 'Recorder busy: this press waits its turn';
const MASTER_TITLE = 'Records the master after the limiter. Loop player cells that play are in it (resampling).';
let orders = { auftraege: [], belegt: false };
let lastSync = 0;
const results = new Map();        // source -> { state: 'done' | 'refused', reason, short, track, cell }: what an ended order or a refused press shows for 4 s
const seen = new Set();           // id:name of ended orders already on a strip (the ids start at 1 again after a server restart, the name has the time)
const chosen = new Map();         // source -> { track?, tap? } of this page run (also when storage is blocked)
let menu = null;                  // the open target menu: { node, source }

const stored = (k) => { try { return globalThis.localStorage?.getItem(k) ?? null; } catch { return null; } };
const store = (k, v) => { try { globalThis.localStorage?.setItem(k, v); } catch { /* storage blocked: the choice lasts until the page reloads */ } };
const placeOf = (source) => Number(/^container\/(\d+)$/.exec(source)?.[1] ?? NaN);

/** The loop player track a strip records into: the stored choice, else the number of its place; a place beyond the tracks and the master take the last one. */
export function targetOf(source) {
  const n = Number(chosen.get(source)?.track ?? stored(`rec.target.${source}`));
  if (Number.isInteger(n) && n >= 1 && n <= TRACKS) return n;
  const p = placeOf(source);
  return p >= 1 && p <= TRACKS ? p : TRACKS;
}
function setTarget(source, track) {
  chosen.set(source, { ...chosen.get(source), track });
  store(`rec.target.${source}`, String(track));
  draw();
}
const tapOf = (source) => {
  if (source === 'master') return 'hinter_fader';
  const t = chosen.get(source)?.tap ?? stored(`rec.tap.${source}`);
  return t === 'hinter_fader' ? t : 'vor_fader';
};
function setTap(source, tap) {
  chosen.set(source, { ...chosen.get(source), tap });
  store(`rec.tap.${source}`, tap);
  draw();
}

// ---------- the target menu ----------
export function closeTargetMenu() { menu?.node.remove(); menu = null; }
function openTargetMenu(source, anchor) {
  const was = menu?.source === source;
  closeTargetMenu();
  if (was) return;
  const node = el('div', 'rec-menu'); node.setAttribute('role', 'menu'); node.setAttribute('aria-label', 'Target track of the recording');
  const current = targetOf(source);
  for (let t = 1; t <= TRACKS; t++) {
    const b = el('button', `tb tb-klein${t === current ? ' an' : ''}`, `L${t}`); b.type = 'button'; b.dataset.recTrack = String(t);
    b.title = `Record into track ${t} of the loop player`;
    b.addEventListener('click', () => { closeTargetMenu(); setTarget(source, t); });
    node.append(b);
  }
  document.body.append(node);
  const r = anchor.getBoundingClientRect?.(), m = node.getBoundingClientRect?.();
  if (r && m) {   // above the key when there is no room below; inside the window
    const h = m.height || 0, w = m.width || 0, winH = globalThis.innerHeight ?? 0, winW = globalThis.innerWidth ?? 0;
    node.style.top = `${Math.max(2, winH && r.bottom + h > winH ? r.top - h - 2 : r.bottom + 2)}px`;
    node.style.left = `${Math.max(2, Math.min(r.left, (winW || r.left + w + 2) - w - 2))}px`;
  }
  menu = { node, source, anchor };
}

/** The target key of a source, for places that record or export without the whole control (the SEQ head). Returns { node, draw() }. */
export function buildTargetKey(source) {
  const node = el('button', 'rec-target tb tb-klein', `→L${targetOf(source)}`); node.type = 'button'; node.dataset.recSource = source;
  node.title = 'Target track in the loop player: click to choose';
  node.addEventListener('click', (e) => { e.stopPropagation?.(); openTargetMenu(source, node); });
  return { node, draw: () => { node.textContent = `→L${targetOf(source)}`; } };
}

// ---------- the control ----------
const controls = () => $$('[data-rec]').filter((n) => n.dataset.recSource);
const sourceOf = (node) => {
  if (node.dataset.rec === 'master') return 'master';
  const strip = node.closest('.zug');
  const c = CONTAINER.find((x) => x.pfad === strip?.dataset.kanalzug);
  return c ? `container/${c.platz}` : null;
};
const openOrders = (source) => orders.auftraege.filter((a) => a.quelle === source && (a.zustand === 'wartet' || a.zustand === 'laeuft'));

function refuse(source, short, reason, message) {
  show(source, { state: 'refused', reason, short });
  melde(message, true);
}
async function press(source) {
  const open = openOrders(source).find((a) => a.beats === 0 && a.zustand === 'laeuft');
  const track = targetOf(source);
  try {
    const r = open ? await jsonPost('/loopdeck/mitschnitt_ende', { id: open.id })
      : await jsonPost('/loopdeck/mitschnitt', { track, quelle: source, beats: chosenBeats(), abgriff: tapOf(source) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok !== false) return;
    const reason = j.grund ?? j.fehler;
    if (reason === 'deck_voll') refuse(source, `L${track} is full`, reason, `Track ${track} of the loop player is full`);
    else refuse(source, 'refused', j.text ?? reason ?? String(r.status), `Recording refused: ${j.text ?? reason ?? r.status}`);
  } catch (e) { melde(`Page server unreachable: ${e.message}`, true); }
}

function show(source, result) {
  results.set(source, result);
  draw();
  setTimeout(() => { if (results.get(source) === result) { results.delete(source); draw(); } }, RESULT_MS);
}

function build(node, source) {
  node.dataset.recSource = source;
  const key = el('button', 'rec-key tb tb-klein', '● REC'); key.type = 'button';
  key.addEventListener('click', () => press(source));
  const target = buildTargetKey(source);
  const taps = ['vor_fader', 'hinter_fader'].map((t) => {
    const b = el('button', 'rec-tap tb tb-klein', t === 'vor_fader' ? 'PRE' : 'POST'); b.type = 'button'; b.dataset.recTap = t;
    b.title = t === 'vor_fader' ? 'Tap before the fader: records what the strip plays, also while it is faded out' : 'Tap behind the fader';
    if (source === 'master' && t === 'vor_fader') { b.disabled = true; b.title = 'The master is recorded behind the limiter'; }
    b.addEventListener('click', () => setTap(source, t));
    return b;
  });
  const status = el('output', 'rec-status', '');
  node.replaceChildren(key, target.node, ...taps, status);
  if (source === 'master') node.title = MASTER_TITLE;
}

// ---------- drawing ----------
function draw(beat = letzterBeat) {
  const n = proTaktJetzt();
  const running = orders.belegt || orders.auftraege.some((a) => a.zustand === 'laeuft');
  // the player view marks the tracks a recording is queued for or runs into (the cell itself appears when it is done)
  // A data attribute: the player view writes the class names of its columns on every redraw.
  $$('.loopdeck[data-player] .ld-spur').forEach((s, k) => {
    if (orders.auftraege.some((a) => a.track === k + 1 && (a.zustand === 'wartet' || a.zustand === 'laeuft'))) s.setAttribute('data-nimmt-auf', '1');
    else s.removeAttribute('data-nimmt-auf');
  });
  for (const b of $$('.rec-target[data-rec-source]')) b.textContent = `→L${targetOf(b.dataset.recSource)}`;
  for (const node of controls()) {
    const source = node.dataset.recSource, open = openOrders(source);
    const a = open.find((x) => x.zustand === 'laeuft') ?? open.find((x) => x.track === targetOf(source)) ?? open[0];
    const result = results.get(source);
    const key = node.querySelector('.rec-key'), status = node.querySelector('.rec-status');
    let state = 'idle', text = '● REC', line = '', title = `Record ${source === 'master' ? 'the master' : `channel ${source.slice(source.indexOf('/') + 1)}`} into track ${targetOf(source)} of the loop player`;
    if (a) {
      title = `Loop player track ${a.track}, ${a.beats ? `${a.beats} beats` : 'open length'}`;
      const prefix = a.track === targetOf(source) ? '' : `L${a.track} · `;
      if (a.zustand === 'wartet' || a.ab_beat === undefined || beat === null || beat === undefined) { state = 'waiting'; text = 'WAIT'; line = `${prefix}queued`; }
      else if (beat < a.ab_beat) { state = 'waiting'; text = `WAIT ${Math.max(1, Math.ceil(a.ab_beat - beat))}`; line = `${prefix}next grid point`; }
      else if (a.beats === 0) { state = 'open'; text = '■ END'; line = `${prefix}${Math.floor((beat - a.ab_beat) / n) + 1} BARS · OPEN`; title = 'End the recording on the bar line'; }
      else { const total = Math.max(1, Math.ceil(a.beats / n)); state = 'recording'; text = '● REC'; line = `${prefix}${Math.min(total, Math.floor((beat - a.ab_beat) / n) + 1)} / ${total} BARS`; }
      if (open.length > 1) line += ` +${open.length - 1}`;
    } else if (result) {
      state = result.state;
      if (state === 'done') { text = '✓'; line = `L${result.track} · row ${result.cell ?? '?'}`; }
      else { text = 'FAILED'; line = result.short; title = result.reason ?? 'FAILED'; }
    } else if (running) title = BUSY_TITLE;
    node.dataset.state = state;
    key.textContent = text; key.title = title; status.textContent = line; status.title = line;
    key.classList.toggle('wartet', state === 'waiting'); key.classList.toggle('an', state === 'recording' || state === 'open');
    key.classList.toggle('fertig', state === 'done'); key.classList.toggle('gescheitert', state === 'refused');
    key.classList.toggle('belegt', state === 'idle' && running);
    for (const t of node.querySelectorAll('[data-rec-tap]')) {
      const on = t.dataset.recTap === tapOf(source);
      t.classList.toggle('an', on); t.setAttribute('aria-pressed', String(on));
    }
  }
}

export function showRecordOrders(f) {
  orders = { auftraege: f?.auftraege ?? [], belegt: !!f?.belegt };
  for (const a of orders.auftraege) {
    if ((a.zustand !== 'fertig' && a.zustand !== 'gescheitert') || seen.has(`${a.id}:${a.name}`)) continue;
    seen.add(`${a.id}:${a.name}`);
    if (a.zustand === 'fertig' && a.titel) melde(`Loop “${a.titel}” recorded (${taktText(a.beats, proTaktJetzt())})`);
    show(a.quelle, a.zustand === 'fertig' ? { state: 'done', track: a.track, cell: a.zelle } : { state: 'refused', reason: a.grund, short: a.grund ?? 'failed' });
  }
  draw();
}

async function fetchOrders() {
  try {
    const r = await fetch('/loopdeck/mitschnitt');
    if (r.ok) showRecordOrders(await r.json());
  } catch { /* the next event brings the list */ }
}

// A running order whose start lies further away than any wait can be, or whose recording is long over, is a leftover of a restarted server: ask again (at most every 2 s).
function checkStale(beat) {
  if (beat === null || beat === undefined) return;
  const stale = orders.auftraege.some((a) => a.zustand === 'laeuft' && a.ab_beat !== undefined && (a.ab_beat - beat > 65 || (a.beats > 0 && beat > a.ab_beat + a.beats + 8)));
  if (stale && Date.now() - lastSync > 2000) { lastSync = Date.now(); fetchOrders(); }
}

function onEvent(a, f) {
  if (a === 'kanal_export') showRecordOrders(f);
  else if (a === 'kern') fetchOrders();   // the kern (re)connected: the server may have restarted, its list is the truth
  else if (a === '/uhr') { if (proTaktJetzt() !== drawnAt()) drawRecordLengths(); draw(f?.beat); checkStale(f?.beat); }
}

/** For tests: forget the list, the 4 s messages and the chosen length. */
export function reset() {
  orders = { auftraege: [], belegt: false }; resetRecordLengths(); lastSync = 0; results.clear(); seen.clear(); chosen.clear(); menu = null;
}

export function buildRecordControls() {
  for (const node of $$('[data-rec]')) {
    const source = sourceOf(node);
    if (source) build(node, source);
  }
  drawRecordLengths();
  if (typeof document !== 'undefined') {
    document.addEventListener?.('pointerdown', (e) => { if (menu && !menu.node.contains(e.target) && e.target !== menu.anchor) closeTargetMenu(); });
    document.addEventListener?.('keydown', (e) => { if (e.key === 'Escape') closeTargetMenu(); });
  }
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('djk:ereignis', (e) => onEvent(e.detail?.a, e.detail?.f));
  draw();
  fetchOrders();
}
