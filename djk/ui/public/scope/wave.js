// The oscilloscope picture of one tapped point: the standing waveform of what sounds there with a short afterglow, and next to it the stereo
// picture (side sideways, mid up) with correlation and width. Everything on it is measured from the real samples (GET /scope/samples); the window is
// triggered on the pitch the page server finds, so it stands still. Data comes from the shared tap feed; drawn only when the feed delivers.
import { pageTapFeed, tapText } from './tap_feed.js';

export const TRACES = 6;            // traces of the afterglow, the newest included
const VECTOR_TRACES = 4;
const MIN_REF = 0.001;              // full height is at least −60 dBFS: silence is not blown up into noise
const REF_FALL = 0.9;               // the height follows a falling level slowly, a rising one at once
const STEREO_AT = 0.04;             // sides this far apart (of the height) draw the right channel as its own line
const LETTERS_FROM = 56;            // a stereo field smaller than this has no room for M, L and R

const minus = (s) => s.replace('-', '−');
const db = (v) => minus(v.toFixed(1));

/** The text at the top right of a live picture: note, cents, frequency, peak. */
export function readoutText(s) {
  if (s.state !== 'live' || s.silent || !s.scope) return '';
  const p = s.scope.hz ? `${s.scope.note} ${s.scope.cents >= 0 ? '+' : '−'}${Math.abs(s.scope.cents)} ct · ${s.scope.hz.toFixed(1)} Hz` : 'no pitch';
  return `${p} · peak ${db(s.peak_db)} dB`;
}

/** The words in the middle of a quiet picture; '' on a picture with a signal. */
export function quietText(s) {
  const who = () => (s.taps ?? []).map(tapText).join(', ');
  switch (s.state) {
    case 'live': return s.silent ? 'SILENT' : '';
    case 'connecting': return 'CONNECTING';
    case 'waiting': return `TWO PICTURES ARE LIVE: ${who()} · CLICK TO WATCH THIS ONE`;
    case 'busy': return `BOTH SAMPLE TAPS LENT ELSEWHERE: ${who()}`;
    case 'gone': return 'NOTHING HERE TO LISTEN TO';
    case 'still': return 'CORE STOPPED';
    case 'unavailable': return 'NO SAMPLES FROM THE CORE';
    default: return '';
  }
}

/** The line under the stereo picture; the compact one has room for the numbers only. */
export function corrText(st, compact = false) {
  const corr = `${st.correlation >= 0 ? '+' : '−'}${Math.abs(st.correlation).toFixed(2)}`, width = `${st.width_db <= -60 ? '−∞' : minus(String(Math.round(st.width_db)))} dB`;
  return compact ? `${corr} · ${width}` : `CORR ${corr} · WIDTH ${width}`;
}

const COLOURS = { main: ['--wv', '#2fd6c3'], right: ['--d3', '#7fb6ff'], grid: ['--line', '#2a2d36'], text: ['--text', '#e8e9ee'], dim: ['--dim', '#8a8d98'],
  ground: ['--wv-ground', '#0b0c10'] };

// ---------- drawing ----------
function waveLine(g, a, w, mid, half, ref, step = 1) {
  g.beginPath();
  const n = a.length;
  for (let i = 0; i < n; i += step) {
    const x = (i / (n - 1)) * w, y = mid - Math.max(-1.02, Math.min(1.02, a[i] / ref)) * half;
    if (i) g.lineTo(x, y); else g.moveTo(x, y);
  }
}
const midOf = (t) => Float32Array.from(t.l, (v, i) => (v + t.r[i]) / 2);
const spread = (t) => t.l.reduce((m, v, i) => Math.max(m, Math.abs(v - t.r[i])), 0);

function paintWave(g, w, h, traces, ref, periods, c) {
  g.clearRect(0, 0, w, h);
  const mid = h / 2, half = h / 2 - Math.min(20, h * 0.14);   // room for the words above and below the trace
  g.lineWidth = 1;
  g.strokeStyle = c.grid;
  g.globalAlpha = 1;
  for (const y of [mid, mid - half / 2, mid + half / 2]) { g.beginPath(); g.moveTo(0, Math.round(y) + 0.5); g.lineTo(w, Math.round(y) + 0.5); g.stroke(); }
  if (periods > 1) {   // where one cycle of the pitch ends and the next begins
    for (let i = 1; i < periods; i++) { const x = Math.round((i / periods) * w) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  }
  if (!traces.length) return;
  g.lineJoin = 'bevel';   // round joins of a wide stroke over hundreds of points cost several times as much to rasterise
  // the afterglow: older traces fainter, every second point is enough for them
  for (let i = 0; i < traces.length - 1; i++) {
    g.globalAlpha = 0.07 + 0.25 * ((i + 1) / traces.length) ** 2;
    g.strokeStyle = c.main; g.lineWidth = 1;
    waveLine(g, traces[i].mono, w, mid, half, ref, 2); g.stroke();
  }
  const t = traces[traces.length - 1];
  g.globalAlpha = 0.16;   // the body between the newest trace and the centre line
  g.fillStyle = c.main;
  waveLine(g, t.mono, w, mid, half, ref); g.lineTo(w, mid); g.lineTo(0, mid); g.closePath(); g.fill();
  const stereo = spread(t) > STEREO_AT * ref;
  const first = stereo ? t.l : t.mono;
  g.strokeStyle = c.main;
  g.globalAlpha = 0.24; g.lineWidth = 5; waveLine(g, first, w, mid, half, ref); g.stroke();
  g.globalAlpha = 1; g.lineWidth = 2; waveLine(g, first, w, mid, half, ref); g.stroke();
  if (stereo) { g.strokeStyle = c.right; g.globalAlpha = 0.85; g.lineWidth = 1.3; waveLine(g, t.r, w, mid, half, ref); g.stroke(); }
  g.globalAlpha = 1;
}

function paintVector(g, size, clouds, radius, c) {
  g.clearRect(0, 0, size, size);
  const lettered = size >= LETTERS_FROM, mid = size / 2, r = Math.max(2, size / 2 - (lettered ? 10 : 2));
  g.lineWidth = 1; g.strokeStyle = c.grid; g.globalAlpha = 1;
  for (const [x, y] of [[0, 1], [0.707, 0.707], [-0.707, 0.707]]) { g.beginPath(); g.moveTo(mid - x * r, mid + y * r); g.lineTo(mid + x * r, mid - y * r); g.stroke(); }
  g.beginPath(); g.arc(mid, mid, r, 0, 2 * Math.PI); g.stroke();
  if (lettered) {
    g.fillStyle = c.dim; g.font = '700 10px system-ui, sans-serif'; g.textAlign = 'center';
    g.fillText('M', mid, 9); g.fillText('L', mid - 0.707 * r - 6, mid - 0.707 * r); g.fillText('R', mid + 0.707 * r + 6, mid - 0.707 * r);
  }
  g.fillStyle = c.main;
  clouds.forEach((v, k) => {
    g.globalAlpha = k === clouds.length - 1 ? 0.85 : 0.1 + 0.1 * k;
    g.beginPath();   // one fill per cloud, not one per point
    for (let i = 0; i + 1 < v.length; i += 2) g.rect(mid + (v[i] / radius) * r - 0.8, mid - (v[i + 1] / radius) * r - 0.8, 1.6, 1.6);
    g.fill();
  });
  g.globalAlpha = 1;
}

// ---------- the picture ----------
/** One full height for the pictures that are compared (before and after a stage): the loudest of them sets it for all, so a level change is seen.
 *  set(repaint, height | null) says what one picture alone would take (null: it shows no signal) and repaints the others when the height changes. */
export function sharedHeight() {
  const wanted = new Map();
  let full = MIN_REF;
  return {
    get: () => full,
    set(repaint, height) {
      if (height === null) wanted.delete(repaint); else wanted.set(repaint, height);
      const next = Math.max(MIN_REF, ...wanted.values());
      if (next === full) return;
      full = next;
      for (const other of wanted.keys()) if (other !== repaint) other();
    },
  };
}

/**
 * The picture into `host`. {tap, label, size: 'large' | 'compact', front (opened on purpose: it gets a slot first), stereo (false: no stereo
 * picture), onSnap(snapshot) (every one, also the quiet ones), heights (a sharedHeight() of pictures to compare), feed}.
 * Returns {node, set(tap | null, label), promote(), destroy(), kept() (traces held, for tests)}. A null tap hides the picture.
 */
export function createWave(host, { tap = null, label = '', size = 'large', front = false, stereo = true, onSnap = null, heights = sharedHeight(),
  feed = pageTapFeed() } = {}) {
  const d = host.ownerDocument ?? globalThis.document;
  const mk = (tag, cls, text) => { const e = d.createElement(tag); e.setAttribute('class', cls); if (text !== undefined) e.textContent = text; return e; };
  const node = mk('div', `wv wv-${size}`);
  const main = mk('div', 'wv-main'), canvas = mk('canvas', 'wv-wave'), name = mk('span', 'wv-name', label), read = mk('span', 'wv-read'), note = mk('span', 'wv-note'), height = mk('span', 'wv-scale');
  main.append(canvas, name, read, note, height);
  const side = mk('div', 'wv-side'), vec = mk('canvas', 'wv-vec'), corr = mk('span', 'wv-corr');
  side.append(vec, corr);
  node.append(main);
  if (stereo) node.append(side);
  node.setAttribute('title', 'The waveform and stereo picture of the sound at this point, measured from its samples. Click to give it a live tap.');
  host.append(node);

  let point = tap, traces = [], clouds = [], ref = MIN_REF, radius = 8, colours = null, periods = 0, last = null;
  let w = 0, h = 0, vw = 0;
  const set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  const colour = () => {
    if (colours === null) {
      const css = globalThis.getComputedStyle?.(node);
      colours = Object.fromEntries(Object.entries(COLOURS).map(([k, [v, fallback]]) => [k, css?.getPropertyValue(v).trim() || fallback]));
    }
    return colours;
  };
  function paint() {
    // the words for the full height, which another picture of the same comparison may set
    if (traces.length) {
      const full = db(20 * Math.log10(heights.get())), ms = last.scope.span_ms;
      set(height, size === 'compact' ? `full ${full} dB` : `full height ${full} dBFS${periods ? ` · ${periods} cycles` : ` · ${Math.round(ms)} ms`}`);
    } else set(height, '');
    const g = canvas.getContext?.('2d');
    if (g && w && h) paintWave(g, w, h, traces, heights.get(), periods, colour());
    const v = vec.getContext?.('2d');
    if (v && vw) paintVector(v, vw, clouds, radius, colour());
  }
  function draw(s) {
    last = s;
    onSnap?.(s);
    const signal = s.state === 'live' && !s.silent && s.scope;
    set(note, quietText(s));
    node.classList.toggle('wv-waiting', s.state === 'waiting');
    set(read, readoutText(s));
    if (!signal) {
      traces = []; clouds = []; ref = MIN_REF; radius = 8; periods = 0;
      set(corr, '');
      heights.set(paint, null);
      paint();
      return;
    }
    const mono = midOf(s.scope);
    let peak = 0;
    for (let i = 0; i < mono.length; i++) peak = Math.max(peak, Math.abs(s.scope.l[i]), Math.abs(s.scope.r[i]));
    ref = Math.max(peak, ref * REF_FALL, MIN_REF);
    periods = s.scope.periods ?? 0;
    traces = [...traces, { l: s.scope.l, r: s.scope.r, mono }].slice(-TRACES);
    const v = s.stereo?.vector ?? new Int8Array(0);
    let far = 8;
    for (let i = 0; i + 1 < v.length; i += 2) far = Math.max(far, Math.hypot(v[i], v[i + 1]));
    radius = Math.max(far, radius * REF_FALL);
    clouds = [...clouds, v].slice(-VECTOR_TRACES);
    set(corr, s.stereo ? corrText(s.stereo, size === 'compact') : '');
    heights.set(paint, ref);
    paint();
  }

  let resize = null;
  if (typeof globalThis.ResizeObserver === 'function') {
    resize = new ResizeObserver((entries) => {   // the sizes come from the observer: no layout read per frame
      const ratio = globalThis.devicePixelRatio || 1;
      for (const e of entries) {
        const cw = Math.round(e.contentRect.width), ch = Math.round(e.contentRect.height);
        e.target.width = Math.round(cw * ratio); e.target.height = Math.round(ch * ratio);
        e.target.getContext('2d')?.setTransform(ratio, 0, 0, ratio, 0, 0);
        if (e.target === canvas) { w = cw; h = ch; } else vw = Math.min(cw, ch);
      }
      paint();
    });
    resize.observe(canvas); resize.observe(vec);
  }
  node.hidden = point === null;
  const consumer = feed?.add({ el: node, tap: () => point, front, draw }) ?? null;
  node.addEventListener('click', () => consumer?.promote());

  return {
    node,
    set(next, text = label) {
      set(name, text);
      if (next === point) return;
      point = next;
      node.hidden = point === null;
      draw({ state: point === null ? 'none' : 'connecting' });
      consumer?.changed();
    },
    promote() { consumer?.promote(); },
    destroy() { consumer?.remove(); resize?.disconnect(); heights.set(paint, null); node.remove?.(); },
    kept: () => traces.length,
    last: () => last,
  };
}
