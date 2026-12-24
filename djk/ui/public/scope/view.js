// The live scope picture: the rolling 1 ms envelope of one ring channel (the last WINDOW_MS, newest at the right), mirrored around the centre
// line, coloured by the six envelope bands in three groups. It shows the SUM of a place or a stream, before the fader, not a single voice and not
// samples. Data comes from the shared feed (feed.js); a canvas is drawn only when that feed delivers, that is only while it is visible.
import { pageFeed } from './feed.js';
import { containerName, stromVonKanal } from '../kanaele.js';

const BAR_PITCH = 3;   // css px per bar: 2 wide, 1 apart
const COLOURS = { low: ['--kill', '#ff5a1f'], mid: ['--a', '#2fd6c3'], high: ['--d3', '#7fb6ff'], line: ['--line', '#2a2d36'] };
const STATE_TEXT = { off: 'no envelope data', missing: 'no picture for this stream on this core' };

/** The words on a picture, or null for a name that has no picture (a track of the arrangement has no ring channel). */
export function channelText(channel) {
  const place = containerName(channel);
  if (place !== null && channel.split('/').length === 2) return `PLACE ${place} · SUM OF THE PLACE, PRE-FADER`;
  const stream = stromVonKanal(channel);
  return stream === null ? null : `STREAM ${stream} · SUM OF THE STREAM, PRE-FADER`;
}

/** `count` bars over the window of a snapshot, oldest first: {peak, low, mid, high} as bytes. A bar keeps the maximum of its span; the spans are
 *  aligned on the absolute point index, so the picture scrolls without shimmering. low = sub and low band, mid = low mid and mid, high = presence and air. */
export function bars({ buf, cap, stride, head }, count) {
  const out = Array.from({ length: count }, () => ({ peak: 0, low: 0, mid: 0, high: 0 }));
  if (!cap || !head) return out;
  const first = Math.floor(((head - 1) * count) / cap) - count + 1;
  for (let i = Math.max(0, head - cap); i < head; i++) {
    const bar = out[Math.floor((i * count) / cap) - first];
    if (!bar) continue;
    const o = (i % cap) * stride;
    bar.peak = Math.max(bar.peak, buf[o]);
    bar.low = Math.max(bar.low, buf[o + 1], buf[o + 2]);
    bar.mid = Math.max(bar.mid, buf[o + 3], buf[o + 4]);
    bar.high = Math.max(bar.high, buf[o + 5], buf[o + 6]);
  }
  return out;
}

function paint(g, w, h, snap, colours) {
  g.clearRect(0, 0, w, h);
  const mid = h / 2;
  g.globalAlpha = 1;
  g.fillStyle = colours.line;
  g.fillRect(0, Math.floor(mid), w, 1);
  if (!snap.head) return;
  const count = Math.max(1, Math.min(snap.cap, Math.floor(w / BAR_PITCH)));
  const pitch = w / count;
  bars(snap, count).forEach((b, i) => {
    if (b.peak === 0) return;
    const full = Math.max(1, (b.peak / 255) ** 1.7 * (mid - 1));   // bytes are sqrt amplitude: about amplitude ^ 0.85, so a hit stands out
    const top = Math.max(b.low, b.mid, b.high, 1);
    g.globalAlpha = 0.4 + 0.6 * ((i + 1) / count) ** 2;   // older is fainter, the newest stands out
    // the largest group first and tallest: every group stays visible inside the one before it
    for (const [key, v] of [['low', b.low], ['mid', b.mid], ['high', b.high]].sort((x, y) => y[1] - x[1])) {
      const half = full * (v / top);
      if (half <= 0) continue;
      g.fillStyle = colours[key];
      g.fillRect(i * pitch, mid - half, Math.max(1, pitch - 1), half * 2);
    }
  });
  g.globalAlpha = 1;
}

/** Appends a scope to `host`. `large` (device page) writes the full words and the colour key on the picture, the small one carries them as its title.
 *  Returns {node, set(channel | null), destroy()}; a channel without a picture hides it. */
export function createScope(host, { large = false, feed = pageFeed() } = {}) {
  const d = host.ownerDocument ?? globalThis.document;
  const mk = (tag, cls, text) => { const e = d.createElement(tag); e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const node = mk('div', large ? 'sc sc-large' : 'sc');
  const canvas = mk('canvas', 'sc-canvas');
  const name = mk('span', 'sc-name'), note = mk('span', 'sc-note');
  node.append(canvas, name, note);
  if (large) {
    const key = mk('span', 'sc-key');
    key.append(mk('i', 'sc-low', 'LOW'), mk('i', 'sc-mid', 'MID'), mk('i', 'sc-high', 'HIGH'));
    node.append(key);
  }
  node.hidden = true;
  host.append(node);

  let channel = null, last = null, colours = null, width = 0, height = 0, remove = null, resize = null;
  function draw(snap = last) {
    if (snap === null) return;
    last = snap;
    const text = STATE_TEXT[snap.state] ?? '';
    if (note.textContent !== text) note.textContent = text;
    const g = canvas.getContext?.('2d');
    if (!g || !width || !height) return;
    if (colours === null) {
      const css = globalThis.getComputedStyle?.(node);
      colours = Object.fromEntries(Object.entries(COLOURS).map(([k, [v, fallback]]) => [k, css?.getPropertyValue(v).trim() || fallback]));
    }
    paint(g, width, height, snap, colours);
  }
  function start() {
    if (remove !== null || feed === null) return;
    if (typeof globalThis.ResizeObserver === 'function') {
      resize = new ResizeObserver(([e]) => {   // the size comes from the observer: no layout read per frame
        const ratio = globalThis.devicePixelRatio || 1;
        width = Math.round(e.contentRect.width); height = Math.round(e.contentRect.height);
        canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
        canvas.getContext('2d')?.setTransform(ratio, 0, 0, ratio, 0, 0);
        draw();
      });
      resize.observe(canvas);
    }
    remove = feed.add({ el: node, channel: () => channel, draw });
  }
  function destroy() {
    remove?.(); remove = null;
    resize?.disconnect(); resize = null;
  }
  function set(next) {
    const text = next === null || next === undefined ? null : channelText(next);
    const value = text === null ? null : next;
    if (value === channel) return;
    channel = value;
    last = null;
    node.hidden = value === null;
    if (value === null) return destroy();
    name.textContent = large ? text : '';
    node.title = `${text}. Envelope of the last seconds, newest right.`;
    destroy();   // a new channel registers anew: the feed looks at once
    start();
  }
  return { node, set, destroy };
}
