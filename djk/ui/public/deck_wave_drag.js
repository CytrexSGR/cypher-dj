// Hand work on the zoomed deck wave and the loop row: Shift+drag moves the beat grid (the lines follow the hand under a still wave, one request on
// release), the IN and OUT flags of a loop can be dragged, and the keys IN and OUT of the loop row. Esc cancels a drag.
import { $, el, deckAnsicht, zustand } from './page_state.js';

const GRAB_PX = 8;                 // how close to a loop flag the hand grabs it
const GRAB_RUNNING_PX = 32;        // the flags of a running loop move with the wave: a grab beside one still takes it
const LABEL_H = 14;                // the IN / OUT box at the top of the wave (wave.js marke), right of its line:
const LABEL_W = { in: 21, out: 28 };   // its width in pixels, the line included
const GRID_MAX = 192000;           // frames, the bound of /k/deck/raster
const GRID_FRAMES_PER_PX = 48;     // a grid drag is never coarser than 1 ms a pixel,
const GRID_ZOOM_SHARE = 8;         // and finer in a zoomed wave: an eighth of what a pixel shows
const GRID_SLOP_PX = 3;            // less is a click: it must not move the grid or a loop edge
const KEY_LENGTHS = [1, 2, 4, 8, 16, 32, 64];
export const msText = (frames) => { const ms = frames / 48; return `${ms > 0 ? '+' : ms < 0 ? '−' : ''}${Math.abs(ms).toFixed(1)} ms`; };
const snapStep = (raster) => (raster > 0 ? Math.min(raster, 1) : 0);   // snap on: beats (a quarter beat on the 1/4 grid)
const beatsText = (b) => `${Math.round(b * 100) / 100} beat${b === 1 ? '' : 's'}`;

/** The IN key is lit while IN waits for OUT; a loop whose length has no key of its own shows its beats. */
export function showLoopKeys(n) {
  const d = $(`.deck[data-deck="${n}"]`), a = deckAnsicht[n];
  if (!d || !a) return;
  $('[data-loopedge="in"]', d)?.classList.toggle('an', !a.loop?.laenge && a.loop?.in !== undefined);
  const out = $('[data-looplen]', d);
  if (!out) return;
  const odd = !!a.loop?.laenge && !KEY_LENGTHS.includes(a.loop.laenge);
  out.hidden = !odd;
  out.textContent = odd ? beatsText(a.loop.laenge) : '';
}

/** The keys IN, OUT and the length display for the loop row of deck n. `post(path, body, what)` answers the JSON or null. */
export function loopEdgeKeys(n, post, refresh) {
  const a = deckAnsicht[n];
  const keys = ['in', 'out'].map((edge) => {
    const b = el('button', 'tb tb-klein tb-loop', edge.toUpperCase());
    b.dataset.loopedge = edge;
    b.title = edge === 'in' ? 'Loop IN: mark the start here (running loop: move its start here)'
      : 'Loop OUT: close the loop here (running loop: move its end here; the IN and OUT flags in the wave can be dragged)';
    b.addEventListener('click', async () => {
      const j = await post('/deck/loop', { deck: n, edge, quell_beat: a.kopf.beat(performance.now()), raster: a.rasterWahl }, `Loop ${edge.toUpperCase()}`);
      if (!j) return refresh(n);   // refused: show what the page server still holds (a waiting IN, or nothing)
      if (j.loop) a.loop = j.loop; else if (j.in !== undefined) a.loop = { in: j.in };
      showLoopKeys(n);
      if (j.loop) setTimeout(() => refresh(n), 400);   // the core's word, once it has the new loop
    });
    return b;
  });
  const len = el('output', 'loop-len');
  len.dataset.looplen = ''; len.hidden = true; len.title = 'Length of the loop';
  const out = el('span', 'loop-out');   // the number floats over the OUT key: in the row it would push ROLL and the grid keys away
  out.append(keys[1], len);
  return [keys[0], out];
}

/**
 * The two drags of the zoomed wave of deck n. The caller's pointer listeners ask first: `down`, `move` and `up` answer true when the pointer
 * belongs to one of them. `post` as above, `showGrid(n, answer)` draws a grid answer, `refresh(n)` reads the loop again.
 */
export function waveDrag(n, lane, post, showGrid, refresh) {
  let drag = null, label = null, swallow = false;
  const a = () => deckAnsicht[n];
  const framesPerPx = () => a().lauf.takte * 4 * a().raster.framesProBeat / lane.getBoundingClientRect().width;
  const shownFrame = () => (a().ziehBasis ?? a().raster.ersterSchlagFrame + a().kopf.beat(performance.now()) * a().raster.framesProBeat) + (a().zieh ?? 0);
  // the loop flag under the pointer: 'in', 'out' or null. The label of a flag counts like its line; where they meet, OUT is drawn on top
  const flagAt = (e) => {
    const x = a();
    if (!x.raster || !x.lauf.w || !x.loop?.laenge) return null;
    const r = lane.getBoundingClientRect(), at = e.clientX - r.left, mid = shownFrame(), fpp = framesPerPx(), onLabels = e.clientY - r.top <= LABEL_H;
    const distance = (flag, beat) => {
      const right = at - (r.width / 2 + (x.raster.ersterSchlagFrame + beat * x.raster.framesProBeat - mid) / fpp);   // pixels right of the line
      return Math.abs(right) <= 2 || (onLabels && right > 0 && right <= LABEL_W[flag]) ? 0 : Math.abs(right);
    };
    const reach = zustand.decks[n]?.status === 3 ? GRAB_RUNNING_PX : GRAB_PX;
    const near = [['out', distance('out', x.loop.start + x.loop.laenge)], ['in', distance('in', x.loop.start)]].filter(([, d]) => d <= reach).sort((p, q) => p[1] - q[1]);
    return near[0]?.[0] ?? null;
  };
  const say = (text) => {
    if (!label) {
      label = el('div', 'wave-drag');
      label.style.top = `${(lane.offsetTop ?? 0) + 4}px`; label.style.left = `${(lane.offsetLeft ?? 0) + 6}px`;
      lane.parentElement.append(label);
    }
    label.textContent = `${text} · release to set · Esc cancels`;
  };
  const onKey = (e) => {
    if (!drag || e.key !== 'Escape') return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation?.();
    swallow = true;   // the button is still down: the rest of this drag does nothing
    finish(true);
  };
  // Ends the drag; `back` puts the grid or the loop back as it was at the grab
  function finish(back) {
    const g = drag, x = a();
    drag = null;
    if (!g) return;
    document.removeEventListener('keydown', onKey, true);
    label?.remove(); label = null;
    x.welleZug = false; x.zieh = 0; x.ziehBasis = null;
    if (!back || x.raster !== g.raster) return;
    if (g.kind === 'grid') x.raster.ersterSchlagFrame = x.raster.basisSchlag + g.v0;
    else x.loop = g.loop;
  }
  return {
    down(e) {
      swallow = false;
      const x = a();
      if (drag || !x.raster || !x.lauf.w || e.button > 0) return false;
      const flag = e.shiftKey ? null : flagAt(e);
      if (!e.shiftKey && !flag) return false;
      e.preventDefault?.();
      lane.setPointerCapture(e.pointerId);
      const common = { x0: e.clientX, raster: x.raster, fpp: framesPerPx() };
      if (flag) {
        x.ziehBasis = shownFrame(); x.zieh = 0;   // the wave holds still while a flag is in the hand
        const q0 = flag === 'in' ? x.loop.start : x.loop.start + x.loop.laenge;
        drag = { ...common, kind: flag, loop: { ...x.loop }, q0, q: q0, moved: false };
      } else {
        const v0 = x.raster.ersterSchlagFrame - x.raster.basisSchlag;
        drag = { ...common, fpp: Math.min(GRID_FRAMES_PER_PX, common.fpp / GRID_ZOOM_SHARE), kind: 'grid', v0, v: v0, moved: false };
      }
      x.welleZug = true;
      document.addEventListener('keydown', onKey, true);
      return true;
    },
    move(e) {
      if (!drag) {
        if (swallow) return true;
        lane.style.cursor = e.shiftKey ? 'ew-resize' : flagAt(e) ? 'col-resize' : '';
        return false;
      }
      const x = a();
      if (x.raster !== drag.raster) { finish(false); swallow = true; return true; }   // another track was loaded under the hand
      if (!drag.moved && Math.abs(e.clientX - drag.x0) < GRID_SLOP_PX) return true;
      drag.moved = true;
      const frames = (e.clientX - drag.x0) * drag.fpp;
      if (drag.kind === 'grid') {
        drag.v = Math.max(-GRID_MAX, Math.min(GRID_MAX, Math.round(drag.v0 + frames)));
        x.raster.ersterSchlagFrame = x.raster.basisSchlag + drag.v;
        x.zieh = drag.v0 - drag.v;   // the head frame stays where it is on screen: only the lines move
        say(`GRID ${msText(drag.v - drag.v0)} (offset ${msText(drag.v)})`);
        return true;
      }
      const step = snapStep(x.rasterWahl), eins = x.raster.eins ?? 0, least = step || 1 / 32;
      const raw = drag.q0 + frames / x.raster.framesProBeat;
      const snapped = step ? eins + step * Math.round((raw - eins) / step) : raw;
      const start = drag.loop.start, end = start + drag.loop.laenge;
      drag.q = drag.kind === 'in' ? Math.min(snapped, end - least) : Math.max(snapped, start + least);
      x.loop = drag.kind === 'in' ? { start: drag.q, laenge: end - drag.q } : { start, laenge: drag.q - start };
      say(`${drag.kind.toUpperCase()} · ${beatsText(x.loop.laenge)}`);
      return true;
    },
    up() {
      if (swallow) { swallow = false; return true; }
      if (!drag) return false;
      const g = drag, x = a();
      if (x.raster !== g.raster || (g.kind === 'grid' ? g.v === g.v0 : g.q === g.q0)) { finish(true); return true; }
      finish(false);
      (async () => {
        if (g.kind === 'grid') {
          const j = await post('/deck/raster', { deck: n, versatz_frames: g.v }, 'Grid');
          if (j) showGrid(n, j); else if (x.raster === g.raster) x.raster.ersterSchlagFrame = x.raster.basisSchlag + g.v0;
          return;
        }
        const j = await post('/deck/loop', { deck: n, edge: g.kind, quell_beat: g.q, raster: x.rasterWahl }, `Loop ${g.kind.toUpperCase()}`);
        if (!j) x.loop = g.loop;
        showLoopKeys(n);
        refresh(n);
      })();
      return true;
    },
    /** The browser took the pointer away: everything back. */
    cancel() {
      if (swallow) { swallow = false; return true; }
      if (!drag) return false;
      finish(true);
      return true;
    },
  };
}
