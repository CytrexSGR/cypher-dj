// Device faces: the peak history of a dynamics stage, the last 8 seconds, running from right to left: the input peak as a filled area, the output peak as a line,
// the gain reduction hanging in a lane of its own above them (heavy reduction hides no level), the threshold (or ceiling) as a line on the level scale. One module for the channel compressor, the insert compressor,
// the limiter and the multiband (there one reduction lane per band).
// It is NOT a waveform: every point is the peak of one report (10 to 20 a second), placed at the time the report arrived; a pause in the reports stays a hole.
import { PEGEL_ACHSE } from './display.js';

export const HISTORY_MS = 8000;
export const GAP_MS = 350;       // two points further apart than this are not joined (the reports come every 50 to 100 ms)
export const FRESH_MS = 500;     // the freshness rule of the meters: an older reading in a store is not new data
export const GR_SCALE_DB = 24;   // the gain reduction scale of the main picture and of a band lane
const FRAME_MS = 33;             // at most 30 pictures a second
const BANDS = ['LOW', 'MID', 'HIGH'];

/** The points of one stage or channel: series `level` ({t, in, out}), `gr` and `b1`..`b3` ({t, db}). `key` names the source; see collect(). */
export function createHistory() {
  const series = new Map();
  return {
    key: undefined,
    series: (name) => series.get(name) ?? [],
    push(name, point) {
      let s = series.get(name);
      if (!s) series.set(name, s = []);
      if (s.length && !(point.t > s[s.length - 1].t)) return;   // the same report again
      s.push(point);
      // one point older than the window stays, so the line reaches the left edge
      while (s.length > 1 && s[1].t < point.t - HISTORY_MS) s.shift();
    },
    clear() { series.clear(); },
  };
}

/** Takes the latest readings of a source into the history. r = {key?, pegel?: {ein, aus, t}, gr?: {db, t}, bands?: [{db, t} | null, ...]}, as the stores hold them.
 *  A reading counts once (its arrival time) and only while fresh. Another `key` is another device: the old points go. With band readings the stage value is left out. */
export function collect(history, r, now) {
  if (!r) return history;
  if (r.key !== history.key) { history.clear(); history.key = r.key; }
  const fresh = (x) => !!x && now - x.t < FRESH_MS;
  if (fresh(r.pegel)) history.push('level', { t: r.pegel.t, in: r.pegel.ein, out: r.pegel.aus });
  const bands = (r.bands ?? []).map((b) => (fresh(b) ? b : null));
  bands.forEach((b, i) => { if (b) history.push(`b${i + 1}`, { t: b.t, db: b.db }); });
  if (fresh(r.gr) && !bands.some(Boolean)) history.push('gr', { t: r.gr.t, db: r.gr.db });
  return history;
}

const channels = new Map();
/** The history of a channel compressor: one per channel for the page, filled all the time (effects_bindung.js), so that opening the picture shows the last seconds.
 *  An insert stage has none here: its face keeps its own while it is open. */
export function channelHistory(channel) {
  let h = channels.get(channel);
  if (!h) channels.set(channel, h = createHistory());
  return h;
}

/** The points split at the holes: [[point, ...], ...]. */
export function segments(points) {
  const out = [];
  let last = null;
  for (const p of points) {
    if (!last || p.t - last.t > GAP_MS) out.push([]);
    out[out.length - 1].push(p);
    last = p;
  }
  return out;
}

const GR_PART = 0.3;   // the lane of the gain reduction: the upper 30 percent of the main picture (with band lanes only when a stage value comes without bands)
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const dbText = (db) => String(Math.round(db * 10) / 10).replace('-', '−');

/** Builds the picture into `host`. opts = {bands?: boolean (three reduction lanes below), line?() -> {db, label} | null (threshold or ceiling on the level scale),
 *  canvasClass?, width?, mainHeight?, laneHeight? (logical canvas units; the picture scales with the width of its box)}. Returns {draw(history, now), destroy()}; draw() does nothing while the picture is hidden or the last one is younger than 33 ms. */
export function buildHistory(host, { bands = false, line = () => null, canvasClass = '', width: W = 492, mainHeight: H = 150, laneHeight: LANE = 40 } = {}) {
  const d = host.ownerDocument ?? globalThis.document;
  const mk = (tag, cls, text) => { const e = d.createElement(tag); e.setAttribute('class', cls); if (text !== undefined) e.textContent = text; return e; };
  const root = mk('div', 'fa-history'), head = mk('div', 'fa-history-head'), legend = mk('span', 'fa-history-legend');
  head.append(mk('span', 'fa-history-title', 'PEAK HISTORY · LAST 8 S'), legend);
  const [, , grKey] = [['in', 'IN'], ['out', 'OUT'], ['gr', 'REDUCTION']].map(([cls, text]) => { const k = mk('span', `fa-history-key fa-history-${cls}`, text); legend.append(k); return k; });
  const canvas = mk('canvas', `fa-history-canvas${canvasClass ? ` ${canvasClass}` : ''}`);
  const height = H + (bands ? 3 * LANE : 0), dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1));
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(height * dpr);
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Peak history of the last 8 seconds: input, output and gain reduction');
  root.append(head, canvas);
  host.append(root);
  const g = canvas.getContext?.('2d') ?? null;
  let colours = null, drawnAt = -Infinity;
  const readColours = () => {
    const style = globalThis.getComputedStyle?.(canvas);
    const v = (name, fallback) => style?.getPropertyValue(name).trim() || fallback;
    return { accent: v('--fa', '#e8a33c'), text: v('--text', '#e6e7ea'), dim: v('--dim', '#8a8f9c'), gr: v('--ak-rot', '#ff5a5f'), grid: v('--fa-gitter', '#242730'), back: v('--fa-grund', '#0e0f12'), font: v('font-family', 'sans-serif') };
  };
  let top0 = 0;   // where the level scale starts: below the reduction lane
  const levelY = (db) => top0 + (1 - (clamp(db, PEGEL_ACHSE.min, PEGEL_ACHSE.max) - PEGEL_ACHSE.min) / (PEGEL_ACHSE.max - PEGEL_ACHSE.min)) * (H - top0);

  const text = (s, x, y, colour, align = 'left') => { g.fillStyle = colour; g.textAlign = align; g.fillText(s, x, y); };
  const rule = (y, colour) => { g.strokeStyle = colour; g.lineWidth = 1; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); };
  /** every segment as an outline at yOf(point), filled down (or up) to `base` when a fill alpha is given */
  const trace = (parts, xOf, yOf, colour, { base = null, alpha = 0, width = 1.5 } = {}) => {
    for (const part of parts) {
      const path = () => {
        g.beginPath();
        part.forEach((p, i) => { if (i) g.lineTo(xOf(p.t), yOf(p)); else g.moveTo(xOf(p.t), yOf(p)); });
        if (part.length === 1) g.lineTo(xOf(part[0].t) + 1.5, yOf(part[0]));   // a single report is a short dash
      };
      if (base !== null) {
        path();
        g.lineTo(xOf(part[part.length - 1].t), base); g.lineTo(xOf(part[0].t), base); g.closePath();
        g.globalAlpha = alpha; g.fillStyle = colour; g.fill(); g.globalAlpha = 1;
      }
      if (width > 0) { path(); g.strokeStyle = colour; g.lineWidth = width; g.stroke(); }
    }
  };

  return {
    draw(history, now) {
      if (!g || d.hidden || canvas.offsetParent === null || now - drawnAt < FRAME_MS) return;
      drawnAt = now;
      colours ??= readColours();
      const c = colours, xOf = (t) => W - ((now - t) / HISTORY_MS) * W;
      const visible = (name) => history.series(name).filter((p) => p.t >= now - HISTORY_MS - GAP_MS);
      g.setTransform?.(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, height);
      g.fillStyle = c.back; g.fillRect(0, 0, W, height);
      g.font = `600 9px ${c.font}`;
      const gr = visible('gr');
      top0 = bands && !gr.length ? 0 : H * GR_PART;
      for (let db = 0; db >= -48; db -= 12) { rule(levelY(db), c.grid); text(dbText(db), 3, levelY(db) - 2, c.dim); }
      const level = segments(visible('level'));
      trace(level, xOf, (p) => levelY(p.in), c.accent, { base: H, alpha: 0.28, width: 0 });
      trace(level, xOf, (p) => levelY(p.out), c.text, { width: 1.4 });
      const l = line();
      if (l && Number.isFinite(l.db)) {
        g.setLineDash?.([5, 4]); rule(levelY(l.db), c.accent); g.setLineDash?.([]);
        text(`${l.label} ${dbText(l.db)}`, 26, levelY(l.db) - 3, c.accent);
      }
      const grY = (p) => (clamp(p.db, 0, GR_SCALE_DB) / GR_SCALE_DB) * top0;
      if (top0) rule(Math.round(top0) + 0.5, c.dim);
      trace(segments(gr), xOf, grY, c.gr, { base: 0, alpha: 0.45, width: 1.5 });
      if (top0) for (const db of [6, 18]) text(`−${db}`, W - 3, grY({ db }) + 3, c.gr, 'right');
      const newest = gr[gr.length - 1];
      // the current value stands in the legend, where no trace runs through it
      const reading = newest && now - newest.t < FRESH_MS ? `REDUCTION ${newest.db.toFixed(1)} dB` : 'REDUCTION';
      if (grKey.textContent !== reading) grKey.textContent = reading;
      let any = level.length > 0 || gr.length > 0;
      if (bands) BANDS.forEach((name, i) => {
        const top = H + i * LANE, points = visible(`b${i + 1}`);
        any ||= points.length > 0;
        rule(top + 0.5, c.dim);
        const parts = segments(points);
        const down = (p) => top + (clamp(p.db, 0, GR_SCALE_DB) / GR_SCALE_DB) * LANE;                    // reduction hangs from the top of the lane
        const up = (p) => top + LANE - (clamp(-p.db, 0, GR_SCALE_DB) / GR_SCALE_DB) * LANE;              // upward lift stands on its bottom
        trace(parts, xOf, down, c.gr, { base: top, alpha: 0.45, width: 1.2 });
        if (points.some((p) => p.db < 0)) trace(parts, xOf, up, c.text, { width: 1 });
        text(`${name} · 0 to −${GR_SCALE_DB} dB`, 3, top + LANE - 4, c.dim);
        const last = points[points.length - 1];
        if (last && now - last.t < FRESH_MS) text(`${last.db < 0 ? 'LIFT' : 'REDUCTION'} ${Math.abs(last.db).toFixed(1)} dB`, W - 3, top + 12, c.gr, 'right');
      });
      if (!any) text('NO SIGNAL', W / 2, H / 2 - 4, c.dim, 'center');
    },
    destroy() { root.remove?.(); },
  };
}
