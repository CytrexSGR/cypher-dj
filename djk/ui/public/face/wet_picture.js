// The measured picture of an echo or a reverb tail, rolling with the music: the level over time of the live tap (scope/tap_feed.js, GET
// /scope/samples?env=) behind the effect and, where there is a tap, in front of it. Echo: the left side upwards, the right side downwards, on the
// beat grid. Tail: level over time in three bands, so the damping shows. What is computed (the model) stands faintly behind what is measured.
// Drawn only when the feed delivers, so only while visible, at most 30 times a second; no signal is a quiet empty picture.
import { pageTapFeed } from '../scope/tap_feed.js';
import { quietText } from '../scope/wave.js';
import { createTimeline, onsets, echoGhosts, matchEcho, tailFall, crowded, levelOf, HOLE, RATE } from './wet_model.js';

const FRAME_MS = 1000 / 30;
const KEEP = 10 * RATE;               // the longest window of a picture: 8 beats at 48 BPM
const ECHO_BEATS = 8, ECHO_SECONDS = 4, ECHO_FLOOR = -48;
const TAIL_SECONDS = 6, TAIL_FLOOR = -60;
const SILENT = -66;                   // nothing louder in the window: the picture is empty
const HIT_HEAD = 2400;                // frames of the input drawn at each hit of a steady beat: its first 50 ms
const COLOURS = { out: ['--fa', '#2fd6c3'], right: ['--d3', '#7fb6ff'], high: ['--warn', '#ffb020'], grid: ['--line', '#2a2d36'],
  text: ['--text', '#e8e9ee'], dim: ['--dim', '#8a8d98'], ground: ['--wv-ground', '#0b0c10'] };
const BANDS = [['lo', 'right', 'LOW'], ['mid', 'out', 'MID'], ['hi', 'high', 'HIGH']];
const SMALL = '10px system-ui, sans-serif', BOLD = '700 10px system-ui, sans-serif';

const minus = (s) => String(s).replace('-', '−');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// The clock of the beat grid: the page sets it once (app.js); without one (a test, a page without the clock) the pictures count seconds.
let page = null;
export const setWetClock = (clock) => { page = clock; };
export const wetClock = { bpm: () => page?.bpm() ?? 0, beat: (now) => page?.beat(now) ?? null, perBar: () => page?.perBar() ?? 4 };

// ---------- drawing ----------
// A line through the columns. Where some never arrived (HOLE) it breaks off instead of drawing across, and along the floor nothing is drawn: a
// step shows only when one of its two ends is above it.
function trace(g, list, px, value, floor, y) {
  g.beginPath();
  let pen = false;
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1], b = list[i];
    const show = b.t - a.t <= HOLE && (value(a) > floor || value(b) > floor);
    if (show) { if (!pen) g.moveTo(px(a), y(value(a))); g.lineTo(px(b), y(value(b))); }
    pen = show;
  }
  g.stroke();
}

// the grid both pictures share: beat lines (bars stronger) when the clock runs, else second marks counted from the right edge
function timeGrid(g, { w, h, x, tNow, span, beatOf, perBar, c, numbers }) {
  g.font = SMALL; g.lineWidth = 1;
  if (beatOf) {
    for (let b = Math.ceil(beatOf(tNow - span)); b <= beatOf(tNow); b++) {
      const bar = ((b % perBar) + perBar) % perBar === 0, at = Math.round(x(tNow - (beatOf(tNow) - b) * beatOf.frames)) + 0.5;
      g.globalAlpha = bar ? 0.9 : 0.4; g.strokeStyle = bar ? c.dim : c.grid;
      g.beginPath(); g.moveTo(at, 0); g.lineTo(at, h); g.stroke();
      g.globalAlpha = 0.8; g.fillStyle = c.dim; g.fillText(String((((b % perBar) + perBar) % perBar) + 1), at + 3, numbers);
    }
  } else {
    for (let s = 1; s * RATE < span; s++) {
      const at = Math.round(x(tNow - s * RATE)) + 0.5;
      g.globalAlpha = 0.6; g.strokeStyle = c.grid;
      g.beginPath(); g.moveTo(at, 0); g.lineTo(at, h); g.stroke();
      g.globalAlpha = 0.8; g.fillStyle = c.dim; g.fillText(`−${s} s`, at + 3, numbers);
    }
  }
  g.globalAlpha = 1;
}

function paintEcho(g, view) {
  const { w, h, c, out, inp, ghosts, hits, steady, framesPerBeat, x, colW, tNow, span } = view;
  const mid = Math.round(h / 2), half = mid - 14;
  const up = (db) => mid - 1 - (clamp(db, ECHO_FLOOR, 0) - ECHO_FLOOR) / -ECHO_FLOOR * half;
  const down = (db) => 2 * mid - up(db);
  timeGrid(g, { ...view, numbers: h - 3 });
  g.strokeStyle = c.grid; g.fillStyle = c.dim; g.font = SMALL;
  const marks = [-12, -24, -36];
  for (const db of marks) {
    for (const y of [up(db), down(db)]) { g.globalAlpha = 0.55; g.beginPath(); g.moveTo(0, Math.round(y) + 0.5); g.lineTo(w, Math.round(y) + 0.5); g.stroke(); }
  }
  g.globalAlpha = 1; g.strokeStyle = c.dim; g.beginPath(); g.moveTo(0, mid + 0.5); g.lineTo(w, mid + 0.5); g.stroke();
  // the computed repeats: dashed outlines behind everything measured
  g.setLineDash?.([3, 3]); g.strokeStyle = c.text; g.globalAlpha = 0.45;
  for (const e of ghosts) {
    if (e.t <= tNow - span || e.t > tNow + 480) continue;
    const at = x(e.t) - colW * 3, width = Math.max(6, colW * 6), y = e.side === 'R' ? down(e.db) : up(e.db);
    g.strokeRect(at, Math.min(mid, y), width, Math.abs(y - mid));
  }
  g.setLineDash?.([]);
  // what left the effect: filled, the left side up, the right side down
  for (const [side, colour, y] of [['pl', c.out, up], ['pr', c.right, down]]) {
    g.fillStyle = colour; g.globalAlpha = 0.85;
    for (const v of out) {
      if (v[side] <= ECHO_FLOOR) continue;
      const top = y(v[side]);
      g.fillRect(x(v.t) - colW, Math.min(mid, top), colW + 0.5, Math.abs(top - mid));
    }
  }
  // what went in: a thin white outline; with a steady beat only where each hit starts, else it scribbles over the whole picture
  if (inp.length) {
    const shown = steady ? inp.filter((v) => hits.some((hit) => v.t >= hit.t - 480 && v.t <= hit.t + HIT_HEAD)) : inp;
    g.strokeStyle = c.text; g.globalAlpha = 0.75; g.lineWidth = 1; g.lineJoin = 'round';
    for (const [side, y] of [['pl', up], ['pr', down]]) trace(g, shown, (v) => x(v.t) - colW / 2, (v) => v[side], ECHO_FLOOR, y);
  }
  // the level marks on top of the fill, each on its own dark ground: under the fill they could not be read
  g.font = SMALL;
  for (const db of marks) {
    g.globalAlpha = 0.7; g.fillStyle = c.ground; g.fillRect(2, up(db) - 11, 36, 11);
    g.globalAlpha = 0.9; g.fillStyle = c.dim; g.fillText(`${minus(db)} dB`, 4, up(db) - 2);
  }
  // the names of the repeats: beats after the hit and the level
  g.globalAlpha = 1; g.font = BOLD; g.fillStyle = c.text;
  const used = { L: -1e9, R: -1e9 };
  for (const hit of steady ? [] : onsets(out)) {
    const m = matchEcho(hit, { ghosts, hits, framesPerBeat });
    if (inp.length && !m) continue;   // the hit itself
    const lanes = hit.side ? [hit.side] : ['L'];
    for (const lane of lanes) {
      const text = m ? `+${m.beats} · ${minus(Math.round(hit.db))}` : `${minus(Math.round(hit.db))} dB`;
      const at = clamp(x(hit.t) - colW - 2, 40, w - 6 * text.length - 12);
      if (at - used[lane] < 6 * text.length + 8) continue;
      used[lane] = at;
      g.fillText(text, at, lane === 'R' ? Math.min(h - 14, down(hit.db) + 11) : Math.max(10, up(hit.db) - 4));
    }
  }
  g.font = BOLD; g.fillStyle = c.out; g.fillText('L', w - 12, 12);
  g.fillStyle = c.right; g.fillText('R', w - 12, h - 14);
}

function paintTail(g, view) {
  const { w, h, c, out, inp, fall, t60, x, tNow, span, colW } = view;
  const top = 8, base = h - 16;
  const y = (db) => top + (clamp(db, TAIL_FLOOR, 0) / TAIL_FLOOR) * (base - top);
  timeGrid(g, { ...view, numbers: h - 4 });
  g.font = SMALL; g.strokeStyle = c.grid; g.fillStyle = c.dim;
  for (const db of [0, -12, -24, -36, -48, -60]) {
    g.globalAlpha = 0.7; g.beginPath(); g.moveTo(0, Math.round(y(db)) + 0.5); g.lineTo(w, Math.round(y(db)) + 0.5); g.stroke();
    if (db < 0 && db > -60) { g.globalAlpha = 0.9; g.fillText(`${minus(db)} dB`, 4, y(db) - 2); }
  }
  // the whole level behind the bands
  if (out.length) {
    g.fillStyle = c.text; g.globalAlpha = 0.12;
    for (const v of out) { const l = levelOf(v); if (l > TAIL_FLOOR) g.fillRect(x(v.t) - colW, y(l), colW + 0.5, base - y(l)); }
  }
  // the computed decay of each band from the last loud moment, dashed
  if (fall && t60) {
    g.setLineDash?.([5, 4]); g.lineWidth = 1.2; g.globalAlpha = 0.6;
    for (const [band, colour] of BANDS) {
      const from = fall.peak[band], seconds = (from - TAIL_FLOOR) / 60 * t60[band];
      if (from <= TAIL_FLOOR) continue;
      g.strokeStyle = c[colour];
      g.beginPath(); g.moveTo(x(fall.t), y(from)); g.lineTo(x(fall.t + seconds * RATE), y(TAIL_FLOOR)); g.stroke();
    }
    g.setLineDash?.([]);
  }
  const line = (list, value) => trace(g, list, (v) => x(v.t) - colW / 2, value, TAIL_FLOOR, y);
  g.lineJoin = 'round';
  if (inp.length) { g.strokeStyle = c.dim; g.globalAlpha = 0.9; g.lineWidth = 1; line(inp, levelOf); }
  g.lineWidth = 1.8; g.globalAlpha = 0.95;
  for (const [band, colour] of BANDS) { g.strokeStyle = c[colour]; line(out, (v) => v[band]); }
  g.globalAlpha = 1;
}

/** The measured fall in words. */
export function fallText(fall) {
  if (!fall) return '';
  if (BANDS.every(([b]) => fall.drop[b] === null)) return fall.gap ? 'samples missing: no fall time' : 'ringing: not yet 20 dB under its peak';
  return `20 dB down after ${BANDS.map(([b, , name]) => `${name} ${fall.drop[b] === null ? '–' : `${fall.drop[b].toFixed(2)} s`}`).join(' · ')}`;
}

// ---------- the picture ----------
/**
 * The picture into `host`. {mode: 'echo' | 'tail', title, out() -> tap id | null, input?() -> tap id | null, quiet?() -> a reason to show nothing
 * (no tap is claimed then) | null, model?() -> {echo: {beats, fb, level}} | {t60: {lo, mid, hi}} | null, clock?: {bpm(), beat(now) | null,
 * perBar()} (default: the page's), note (what the two points are), feed}. Returns {node, refresh(), destroy()}; refresh() after anything its
 * functions read changed.
 */
export function createWetPicture(host, { mode, title, out, input = () => null, quiet = () => null, model = () => null, clock = wetClock, note = '',
  feed = pageTapFeed() }) {
  const d = host.ownerDocument ?? globalThis.document;
  const mk = (tag, cls, text) => { const e = d.createElement(tag); e.setAttribute('class', cls); if (text !== undefined) e.textContent = text; return e; };
  const node = mk('div', `wet wet-${mode}`), head = mk('div', 'wet-head'), keys = mk('span', 'wet-keys'), read = mk('span', 'wet-read');
  const canvas = mk('canvas', 'wet-canvas'), note2 = mk('div', 'wet-note', note);
  head.append(mk('b', 'wet-title', title), keys, read);
  node.append(head, canvas, note2);
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', mode === 'echo' ? 'Measured echoes over time, left up, right down' : 'Measured reverb tail over time, three bands');
  host.append(node);

  const sources = Object.fromEntries(['out', 'in'].map((k) => [k, { state: null, slot: null, tap: null, used: null }]));
  sources.in.line = createTimeline({ keep: KEEP });
  sources.out.line = createTimeline({ keep: KEEP, reference: () => sources.in.slot });
  const idOf = (k) => (quiet() ? null : (k === 'out' ? out() : input()) ?? null);
  let size = null, colours = null, drawn = -Infinity, offset = null, keyText = '';

  const set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  // why the line of what went in is not there although there is a point for it (no free tap, mostly); '' while it is
  function inputMissing() {
    const s = idOf('in') === null ? null : sources.in.state;
    if (!s || s.state === 'live' || s.state === 'connecting') return '';
    return s.state === 'busy' || s.state === 'waiting' ? 'no free sample tap' : quietText(s).toLowerCase();
  }
  function legend({ input, computed }) {
    const list = mode === 'echo'
      ? [...(input ? [['in', 'in']] : []), ['left', 'out left'], ['right', 'out right']]
      : [['lo', 'low <250'], ['mid', 'mid'], ['hi', 'high >3k'], ...(input ? [['in', 'in']] : [])];
    if (computed) list.push(['model', 'computed']);
    const text = list.map((x) => x[0]).join();
    if (text === keyText) return;
    keyText = text;
    keys.replaceChildren(...list.map(([k, name]) => mk('span', `wet-key wet-key-${k}`, name)));
  }
  function measure() {   // once it has a size: no layout read per picture
    if (size) return size;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const ratio = d.defaultView?.devicePixelRatio || 1;
    const real = { w: w || 640, h: h || 220, g: canvas.getContext?.('2d') ?? null };
    canvas.width = Math.round(real.w * ratio); canvas.height = Math.round(real.h * ratio);
    real.g?.setTransform?.(ratio, 0, 0, ratio, 0, 0);
    const css = d.defaultView?.getComputedStyle?.(node);
    colours = Object.fromEntries(Object.entries(COLOURS).map(([k, [v, fallback]]) => [k, css?.getPropertyValue(v)?.trim() || fallback]));
    if (w && h) size = real;
    return real;
  }
  // the words in the middle of a picture that has nothing to show
  function message(tNow, span) {
    const why = quiet();
    if (why) return why;
    const s = sources.out.state;
    if (s === null) return 'CONNECTING';
    if (s.state !== 'live') return quietText(s);
    const heard = (k) => sources[k].line.cols().some((v) => v.t > tNow - span && levelOf(v) > SILENT);
    return heard('out') || heard('in') ? '' : 'SILENT';
  }
  function paint(now) {
    drawn = now;
    const { w, h, g } = measure();
    const bpm = clock?.bpm?.() ?? 0, framesPerBeat = bpm > 0 ? (60 / bpm) * RATE : RATE / 2;
    const m = model();
    const span = mode === 'echo' ? (bpm > 0 ? ECHO_BEATS * framesPerBeat : ECHO_SECONDS * RATE)
      : (m?.t60 ? clamp(Math.ceil(1.4 * Math.max(m.t60.lo, m.t60.mid)), 4, 10) : TAIL_SECONDS) * RATE;
    const outCols = sources.out.line.cols(), inCols = sources.in.line.cols();
    const tNow = Math.max(sources.out.line.newest() ?? 0, sources.in.line.newest() ?? 0);
    const words = message(tNow, span);
    node.classList.toggle('wet-quiet', words !== '');
    const missing = words ? '' : inputMissing();
    const hits = mode === 'echo' && !words ? onsets(inCols) : [];
    const steady = crowded(hits, framesPerBeat);
    legend({ input: idOf('in') !== null && !missing, computed: !!m && !missing && !steady });
    if (!g) return;
    const x = (t) => w - ((tNow - t) / span) * w;
    let beatOf = null;
    const beat = bpm > 0 ? clock?.beat?.(now) : null;
    if (typeof beat === 'number') {
      const fresh = beat - tNow / framesPerBeat;
      offset = offset === null || Math.abs(fresh - offset) > 0.5 ? fresh : offset + 0.1 * (fresh - offset);
      beatOf = Object.assign((t) => offset + t / framesPerBeat, { frames: framesPerBeat });
    }
    const view = { g, w, h, c: colours, x, tNow, span, beatOf, perBar: clock?.perBar?.() ?? 4, framesPerBeat, colW: (480 / span) * w,
      out: outCols.filter((v) => v.t > tNow - span), inp: inCols.filter((v) => v.t > tNow - span), ghosts: [], hits, steady, fall: null, t60: m?.t60 ?? null };
    g.globalAlpha = 1;
    g.fillStyle = colours.ground; g.fillRect(0, 0, w, h);
    let text = '';
    if (words) { view.out = []; view.inp = []; }
    const noInput = missing && `input not shown: ${missing}`;
    if (mode === 'echo') {
      if (!words && m?.echo && !steady) view.ghosts = echoGhosts(hits, m.echo, { framesPerBeat, floor: ECHO_FLOOR });
      paintEcho(g, view);
      // only with a point in front is anything known to repeat something
      const names = noInput ? `${noInput} · peaks in dB` : steady ? 'hits too close to name the repeats' : idOf('in') ? 'repeats: beats after the hit · dB' : 'peaks in dB';
      if (!words) text = bpm > 0 ? `last ${ECHO_BEATS} beats · ${names}` : [`last ${ECHO_SECONDS} s`, noInput].filter(Boolean).join(' · ');
    } else {
      view.fall = words ? null : tailFall(view.out);
      paintTail(g, view);
      text = [fallText(view.fall), noInput].filter(Boolean).join(' · ');
    }
    set(read, text);
    if (words) {
      g.globalAlpha = 1; g.fillStyle = colours.dim; g.font = BOLD; g.textAlign = 'center';
      g.fillText(words, w / 2, h / 2 - 6);
      g.textAlign = 'left';
    }
  }
  const clockNow = () => globalThis.performance?.now?.() ?? Date.now();
  const soon = () => { const now = clockNow(); if (now - drawn >= FRAME_MS - 2) paint(now); };

  function onSnap(k, s) {
    const src = sources[k];
    const changed = src.state?.state !== s.state;
    src.state = s;
    if (s.state !== 'live') { src.line.clear(); if (k === 'in') src.slot = null; offset = null; }   // never old data
    if (changed) paint(clockNow());
  }
  function onChunk(k, chunk) {
    if (idOf(k) !== chunk.tap) return;
    const src = sources[k];
    if (k === 'in') src.slot = chunk.slot ?? null;
    else if (src.used !== sources.in.slot) { src.line.clear(); src.used = sources.in.slot; }   // the clock it is shown on changed
    src.line.add(chunk);
    soon();
  }

  const views = [];
  // What leaves the effect is the picture, the input only a line in it: with one free tap it goes to the output. The output is added first, so it
  // is visible and asked for first; the output is promoted last, so it ranks above the input.
  for (const k of ['out', 'in']) {
    sources[k].tap = idOf(k);
    const view = feed?.add({ el: canvas, tap: () => idOf(k), front: true, draw: (s) => onSnap(k, s), envelope: (chunk) => onChunk(k, chunk) });
    if (view) views.push({ k, view });
  }
  const lead = () => { for (const v of [...views].reverse()) v.view.promote(); };
  lead();
  canvas.addEventListener?.('click', lead);
  // a window that changes its width: measure again with the next picture (no layout read per picture)
  const resize = typeof globalThis.ResizeObserver === 'function' && typeof globalThis.Element === 'function' && canvas instanceof globalThis.Element
    ? new globalThis.ResizeObserver(() => { size = null; }) : null;
  resize?.observe(canvas);
  if (!feed) paint(clockNow());

  return {
    node,
    refresh() {
      for (const { k, view } of views) {
        const id = idOf(k), src = sources[k];
        if (id === src.tap) continue;
        src.tap = id; src.state = null; src.line.clear();
        if (k === 'in') src.slot = null;
        view.changed();
      }
      paint(clockNow());
    },
    destroy() { for (const v of views) v.view.remove(); resize?.disconnect(); node.remove?.(); },
  };
}
