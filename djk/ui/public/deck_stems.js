// The stem row of a deck: for a track with stems four keys DRUMS, BASS, VOCALS, OTHER (click = mute or open), SOLO and a level slider each; for a track
// without stems the key MAKE STEMS with the progress of the separation. These are the four parts of the LOADED TRACK (deck/<n>/stem/*), not the STEMS
// place type, which holds a live module. The bar in a key is read from the stem file at the play position (computed, not metered).
import { $, BUCHSTABE, deckAnsicht, el, melde, zustand } from './page_state.js';
import { playerKanal } from './kanaele.js';
import { STEMS, OFF, isMuted, toggle, solo, isSolo, dbOfSlider, sliderOfDb, levelAt } from './deck_stems_model.js';
import { inHand } from './slider_hand.js';

const POLL_MS = 700;
const FRAME_MS = 33;                 // at most 30 pictures per second
const PENDING_MS = 1500;             // a sent value shows until the core reports it, at most this long
const SR = 48000;
const REFUSED = new Set([4, 6, 7, 8]);   // receipt states of the core that mean: not carried out
const rows = new Map();              // deck -> the row and its state
const pending = new Map();           // path -> { value, until }
const flying = new Map();            // path -> the value that goes out after the one in flight, or undefined
let hooks = { load: null, reload: null };

/** `load(deck, entry)` loads a library entry, `reload()` reads the library list again (both from deck_view.js). */
export function setStemHooks(h) { hooks = h; }

const path = (n, stem) => `${playerKanal(n)}/stem/${stem}`;
function valueOf(n, stem) {
  const p = path(n, stem), mine = pending.get(p), core = zustand.regler[p];
  if (mine) {
    if (performance.now() > mine.until || (typeof core === 'number' && Math.abs(core - mine.value) < 0.01)) pending.delete(p);
    else return mine.value;
  }
  return typeof core === 'number' ? core : 0;
}
const valuesOf = (n) => Object.fromEntries(STEMS.map((s) => [s, valueOf(n, s)]));

// One request per control at a time; while it flies only the latest value is kept (a slider drag sends what the server can take).
async function send(p, value) {
  pending.set(p, { value, until: performance.now() + PENDING_MS });
  if (flying.has(p)) { flying.set(p, value); return; }
  flying.set(p, undefined);
  let next = value;
  while (next !== undefined) {
    try {
      const r = await fetch('/regler', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pfad: p, nach: next, ab: 'jetzt' }) });
      const j = await r.json();
      window.djkGesendet?.push({ pfad: p, nach: next, code: r.status, antwort: j });
      // 200 only says the order went out: the core's receipt says whether it was carried out (4 too late, 6 refused, 7/8 dropped; none = no answer)
      const word = `Stem ${p.split('/').pop().toUpperCase()}`;
      const refused = !r.ok ? `Stem control refused: ${j.text ?? j.fehler}`
        : !j.quittung ? `${word}: no answer from the audio core`
          : REFUSED.has(j.quittung.status) ? `${word} refused by the audio core: ${j.quittung.grund}` : null;
      if (refused) { pending.delete(p); melde(refused, true); }
    } catch { pending.delete(p); melde('Stem control: page server unreachable', true); }
    next = flying.get(p);
    flying.set(p, undefined);
  }
  flying.delete(p);
}
const sendAll = (n, changes) => { for (const [stem, v] of Object.entries(changes)) send(path(n, stem), v); };

function button(className, text, title, onPress) {
  const b = el('button', `tb tb-klein ${className}`, text);
  b.type = 'button'; b.title = title;
  b.addEventListener('click', onPress);
  return b;
}

/** Fills the `[data-stemrow]` node of a deck section once. */
export function buildStemRow(n, section) {
  const node = $('[data-stemrow]', section);
  if (!node) return;
  const row = { n, section, node, key: null, info: null, levels: null, memory: {}, cells: {}, timer: 0, shown: '', coming: null };
  rows.set(n, row);
  const keys = el('div', 'st-keys');
  const head = el('label', 'st-label', 'TRACK STEMS');
  head.title = 'The four parts of the loaded track. The bars are read from the stem files at the play position.';
  keys.append(head);
  for (const stem of STEMS) {
    const cell = el('div', 'st-cell');
    cell.dataset.stem = stem;
    const key = button('st-key', '', `${stem.toUpperCase()}: click to mute or open`, () => sendAll(n, toggle(valuesOf(n), stem, row.memory)));
    const bar = el('i');
    key.append(el('span', '', stem.toUpperCase()), bar);
    const s = button('st-solo', 'S', `SOLO ${stem}: only this stem; press again for all four`, () => sendAll(n, solo(valuesOf(n), stem, row.memory)));
    const slider = el('input', 'st-slider');
    slider.type = 'range'; slider.min = '0'; slider.max = '1'; slider.step = '0.01'; slider.setAttribute('aria-label', `${stem} level`);
    slider.title = `${stem} level: top is unity, bottom is off; double click = unity`;
    slider.addEventListener('input', () => send(path(n, stem), dbOfSlider(Number(slider.value))));
    slider.addEventListener('dblclick', () => send(path(n, stem), 0));
    cell.append(key, s, slider);
    keys.append(cell);
    row.cells[stem] = { cell, key, bar, solo: s, slider, last: '' };
  }
  const make = el('div', 'st-make');
  row.make = button('st-do', 'MAKE STEMS', 'Separate this track into drums, bass, vocals and the rest, on the GPU (about 30 s). The deck keeps playing.',
    () => makeStems(row));
  row.text = el('span', 'st-text');
  row.progress = el('div', 'st-progress');
  row.progress.append(el('i'));
  row.now = button('st-now', 'LOAD NOW', 'Load this track again with its stems (only while the deck stands)', () => loadNow(row));
  make.append(row.make, row.progress, row.text, row.now);
  node.append(keys, make);
  row.keys = keys; row.makeBox = make;
}

async function makeStems(row) {
  row.make.disabled = true;
  try {
    const r = await fetch('/deck/stems/make', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deck: row.n }) });
    const j = await r.json();
    if (!r.ok) melde(`Make stems: ${j.text ?? j.fehler}`, true);
  } catch { melde('Make stems: page server unreachable', true); }
  row.make.disabled = false;
  fetchState(row);
}
async function loadNow(row) {
  await hooks.reload?.();
  const z = zustand.decks[row.n];
  const bpm = (z?.material_id ? z : zustand.geladenFelder?.[row.n])?.basis_bpm;
  const milli = (x) => Math.round(x * 1000);
  // the version just made: the newest stems version at the deck's tempo (the list is ordered oldest first and keeps the older ones)
  const [e] = zustand.bestand.filter((x) => x.material_id === row.info?.material_id && x.stems && (!bpm || milli(x.basis_bpm) === milli(bpm)))
    .sort((a, b) => b.fassung - a.fassung);
  if (!e) return melde('The stems are not in the library list yet', true);
  await hooks.load?.(row.n, e);
}

async function fetchState(row) {
  clearTimeout(row.timer);
  const key = row.key;
  if (!key) return;
  let j;
  try { j = await (await fetch(`/deck/stems?deck=${row.n}`)).json(); } catch { row.timer = setTimeout(() => fetchState(row), POLL_MS * 4); return; }
  if (row.key !== key) return;
  // the server may still hold the version before the one the page already shows: ask again
  if (`${j.material_id}|${j.fassung}` !== key) { row.timer = setTimeout(() => fetchState(row), POLL_MS); return; }
  const becameReady = j.ready && !j.swap_failed && row.info && !row.info.ready;
  const onTheWay = j.swapping && !row.info?.swapping;
  row.info = j;
  if (becameReady) melde(`Deck ${BUCHSTABE[row.n]}: stems are ready, load the track again to use them`);
  if (becameReady || onTheWay) hooks.reload?.();   // the library list learns the new version
  if (j.stems && row.coming === j.material_id) melde(`Deck ${BUCHSTABE[row.n]}: the stem keys are on`);
  row.coming = !j.stems && (j.swapping || j.job) ? j.material_id : null;
  if (j.levels && j.levels !== 'pending') {
    row.levels = { rate: j.levels.rate, bytes: Object.fromEntries(STEMS.map((s) => [s, Uint8Array.from(atob(j.levels[s] ?? ''), (c) => c.charCodeAt(0))])) };
  }
  show(row);
  if (j.levels === 'pending' || j.swapping || j.job?.state === 'waiting' || j.job?.state === 'running') row.timer = setTimeout(() => fetchState(row), POLL_MS);
}

const STAGE_WORD = { laden: 'loading the model', trennen: 'separating', schreiben: 'writing' };
function jobText(job) {
  if (job.waiting_gpu) return 'graphics card busy, trying again';
  if (job.state === 'waiting') return 'waiting for the separation before it';
  return `stems coming: ${STAGE_WORD[job.stage] ?? 'starting'} … ${job.seconds} s`;
}

function show(row) {
  const i = row.info;
  row.node.hidden = !i?.material_id;
  if (!i?.material_id) return;
  row.keys.hidden = !i.stems;
  row.makeBox.hidden = i.stems;
  if (i.stems) return;
  const job = i.job, busy = job?.state === 'waiting' || job?.state === 'running';
  const short = i.swap_failed === 'budget_speicher';   // loading it again would be refused for the same reason
  const again = i.ready && !short;
  row.make.hidden = busy || i.ready || i.swapping;
  row.progress.hidden = !(busy || i.swapping);
  row.progress.firstChild.style.width = `${Math.round((i.swapping ? 1 : job?.part ?? 0) * 100)}%`;
  row.now.hidden = !again;
  row.now.disabled = Number(zustand.decks[row.n]?.status) >= 2;
  row.text.classList.toggle('st-error', job?.state === 'error' || !!job?.waiting_gpu);
  row.text.textContent = i.fallback ? 'not enough memory for the stems: the original is loaded'
    : i.swapping ? 'stems coming'
      : short ? 'not enough memory for the stems'
        : again ? 'STEMS READY · load the track again to use them'
          : busy ? jobText(job)
            : job?.state === 'error' ? `no stems: ${job.text || job.reason}` : 'no stems yet · about 30 s on the GPU';
}

/** Called from zeigeDeck on every deck message: cheap unless the loaded version changed. */
export function showStemRow(n) {
  const row = rows.get(n);
  if (!row) return;
  const z = zustand.decks[n];
  const g = z?.material_id ? z : zustand.geladenFelder?.[n];
  const key = z && Number(z.status) >= 1 && g?.fassung ? `${z.material_id}|${z.fassung}` : null;
  if (key !== row.key) {
    row.key = key; row.info = null; row.levels = null; row.memory = {};
    clearTimeout(row.timer);
    for (const s of STEMS) pending.delete(path(n, s));
    show(row);
    if (key) fetchState(row);
    return;
  }
  if (row.info && !row.info.stems && row.info.ready) row.now.disabled = Number(z?.status) >= 2;
}

/** One picture of the keys: state of the four controls and the level bars. Writes the document only where something changed. */
export function paintStemRows(now = performance.now()) {
  for (const row of rows.values()) {
    if (!row.info?.stems || row.section.hidden) continue;
    const values = valuesOf(row.n), a = deckAnsicht[row.n], playing = Number(zustand.decks[row.n]?.status) >= 2;
    const r = a?.raster;
    const seconds = r && playing ? (r.basisSchlag + a.kopf.beat(now) * r.framesProBeat) / SR : -1;
    for (const stem of STEMS) {
      const c = row.cells[stem], db = values[stem];
      const level = Math.round(levelAt(row.levels, stem, seconds, db) * 50);
      const soloed = isSolo(values, stem);
      const state = `${db}|${soloed}|${level}`;
      if (c.last === state) continue;
      const held = inHand(c.slider);
      c.last = held ? '' : state;   // not painted under the hand: paint it once the hand is off
      c.key.classList.toggle('an', !isMuted(db));
      c.cell.classList.toggle('st-muted', isMuted(db));
      c.key.setAttribute('aria-pressed', String(!isMuted(db)));
      c.solo.classList.toggle('an', soloed);
      c.bar.style.transform = `scaleX(${level / 50})`;
      if (!held) c.slider.value = String(sliderOfDb(db));
      else if (db === OFF) c.slider.value = '0';
    }
  }
}

if (typeof requestAnimationFrame === 'function' && typeof document !== 'undefined') {
  let last = 0;
  const loop = (now) => {
    if (now - last >= FRAME_MS && !document.hidden) { last = now; paintStemRows(now); }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
