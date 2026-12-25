// The picture of one Beat FX unit: the computed model (beat_fx_model.js) on the beat grid, over the measured envelope of the channel the unit sits on
// (the shared feed, scope/feed.js). Computed and measured share the grid, not the level reference: the model is relative to the hit, the envelope is dBFS.
// The echo and reverb types also show what really comes out, above the model (face/wet_picture.js, from the sample tap): the master, or a channel
// whose effect sits in front of the tap (FX routing INSERT). It lives in its own window only: the unit cards of the mixer column have no free row
// (a strip there pushes the COLOR keys out of view).
import { beatFxModel, envelopeColumns, gateGain, curveOf, vinylSpeed, reverbDb, beatText, FX_ARTEN } from './beat_fx_model.js';
import { pageFeed, WINDOW_MS } from './scope/feed.js';
import { pageTapFeed } from './scope/tap_feed.js';
import { createWetPicture } from './face/wet_picture.js';
import { containerName, CONTAINER } from './kanaele.js';

const FRAME_MS = 1000 / 30;
const COLUMNS = 360;
const DB_FLOOR = -36;
const PALETTE = { '--fa': '#2fd6c3', '--fa-grund': '#0e0f12', '--fa-gitter': '#242730', '--dim': '#8a8d98', '--text': '#e8e9ee', '--d3': '#7fb6ff' };
const QUIET = { still: 'the envelope stands still', off: 'no envelope data', missing: 'no envelope for this channel on this core' };
const SMALL = '10px system-ui, sans-serif', BOLD = '700 10px system-ui, sans-serif';

const palette = (el) => {
  const g = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
  return Object.fromEntries(Object.entries(PALETTE).map(([k, v]) => [k, g?.getPropertyValue(k)?.trim() || v]));
};
const channelName = (c) => (containerName(c) !== null ? `channel ${containerName(c)}` : c);
const kilo = (v) => (v >= 1000 ? `${v / 1000}k` : String(v));

/** Draws one picture into a 2d context of w x h css pixels. */
function paint(g, w, h, { model, unit, cols, beatNow, colors: c }) {
  const top = 16, base = h - 14, { span, perBar } = model;
  const x = (beat) => (beat / span) * w;
  const yDb = (db) => top + (Math.min(0, Math.max(DB_FLOOR, db)) / DB_FLOOR) * (base - top);
  const yLin = (v) => base - Math.min(1, Math.max(0, v)) * (base - top);
  const start = beatNow === null ? 0 : Math.floor(beatNow / span) * span;
  g.globalAlpha = 1;
  g.clearRect(0, 0, w, h);
  g.fillStyle = c['--fa-grund'];
  g.fillRect(0, 0, w, h);
  // the measured sound, behind everything
  if (cols) {
    g.fillStyle = c['--dim'];
    g.globalAlpha = 0.42;
    const step = w / cols.length;
    cols.forEach((v, i) => {
      if (v === 0) return;
      const y = yDb(40 * Math.log10(v / 255));   // the byte is 255 * sqrt(amplitude)
      if (y < base) g.fillRect(i * step, y, Math.max(1, step), base - y);
    });
  }
  // the beat grid
  g.font = SMALL;
  for (let b = 0; b <= span; b++) {
    const bar = b % perBar === 0;
    g.globalAlpha = bar ? 1 : 0.55;
    g.fillStyle = bar ? c['--dim'] : c['--fa-gitter'];
    g.fillRect(Math.min(w - 1, Math.floor(x(b))), top - 4, 1, base - top + 4);
    if (b < span) { g.fillStyle = c['--dim']; g.fillText(String((b % perBar) + 1), x(b) + 3, h - 3); }
  }
  g.globalAlpha = 1;
  g.lineWidth = 1;
  if (model.kind === 'repeats' || model.kind === 'decay' || model.kind === 'roll') {
    g.strokeStyle = c['--fa-gitter'];
    g.fillStyle = c['--dim'];
    for (const db of [0, -12, -24]) {
      g.beginPath(); g.moveTo(0, yDb(db) + 0.5); g.lineTo(w, yDb(db) + 0.5); g.stroke();
      g.fillText(`${db} dB`, w - 36, yDb(db) - 2);
    }
  }
  const fade = unit.an ? 1 : 0.35;
  g.globalAlpha = fade;
  const line = (f) => {   // f(beat) -> y
    g.strokeStyle = c['--fa']; g.lineWidth = 2.2; g.lineJoin = 'round';
    g.beginPath();
    const n = Math.max(2, Math.round(w));
    for (let i = 0; i <= n; i++) { const b = (i / n) * span * (1 - 1e-9), y = f(b); if (i) g.lineTo(x(b), y); else g.moveTo(x(b), y); }
    g.stroke();
  };
  if (model.kind === 'repeats') {
    let labelled = -1e9;
    model.hits.forEach((hit, n) => {
      if (hit.beat >= span) return;
      const px = Math.min(w - 6, x(hit.beat)), y = yDb(20 * Math.log10(hit.level));
      g.fillStyle = n === 0 ? c['--text'] : hit.side === 'R' ? c['--d3'] : c['--fa'];
      if (hit.smear > 0) { g.globalAlpha = 0.2 * fade; g.fillRect(px, y, Math.max(6, x(hit.smear)), base - y); g.globalAlpha = fade; }
      g.fillRect(px, y, 6, base - y);
      g.fillRect(px - 3, y - 2, 12, 4);
      if (px - labelled < 34) return;
      labelled = px;
      g.font = BOLD;
      g.fillText(n === 0 ? 'HIT' : `${hit.side ? `${hit.side} ` : ''}${Math.round(20 * Math.log10(hit.level))}`, Math.max(2, px - 2), Math.max(11, y - 5));
    });
  } else if (model.kind === 'roll') {
    model.hits.forEach((hit, n) => {
      if (hit.beat >= span) return;
      const px = x(hit.beat), width = Math.max(1, x(Math.min(unit.beats, span - hit.beat)) - 2), y = yDb(20 * Math.log10(hit.level));
      g.fillStyle = g.strokeStyle = n === 0 ? c['--text'] : c['--fa'];
      g.globalAlpha = 0.14 * fade; g.fillRect(px + 1, y, width, base - y);
      g.globalAlpha = fade; g.lineWidth = 1.5; g.strokeRect(px + 1.5, y + 0.5, width - 1, base - y - 1);
      if (width > 34) { g.font = BOLD; g.fillText(n === 0 ? 'TAKEN' : 'AGAIN', px + 6, y + 13); }
    });
  } else if (model.kind === 'decay') {
    line((b) => yDb(reverbDb(unit, b)));
    g.lineTo(x(span), base); g.lineTo(0, base); g.closePath();
    g.globalAlpha = 0.16 * fade; g.fillStyle = c['--fa']; g.fill();
    g.globalAlpha = fade; g.fillStyle = c['--text']; g.fillRect(0, yDb(0), 6, base - yDb(0));
  } else if (model.kind === 'gate') {
    line((b) => yLin(gateGain(unit, start + b)));
  } else if (model.kind === 'vinyl') {
    line((b) => yLin(vinylSpeed(unit.beats, b)));
    g.fillStyle = c['--fa']; g.font = BOLD;
    g.fillText('SPEED: 100 % at ON, stopped after BEAT', 14, top + 2);
  } else {
    const r = curveOf(unit.art, unit.beats, 0);
    const at = (v) => yLin(r.log ? Math.log(v / r.min) / Math.log(r.max / r.min) : (v - r.min) / (r.max - r.min));
    line((b) => at(curveOf(unit.art, unit.beats, start + b).value));
    g.fillStyle = c['--dim']; g.font = SMALL;
    g.fillText(kilo(r.max), w - 30, at(r.max) + 10);
    g.fillText(kilo(r.min), w - 30, at(r.min) - 3);
    g.fillText(r.unit, w - 110, top - 6);
    if (beatNow !== null) {
      g.fillStyle = c['--text'];
      g.beginPath(); g.arc(x(beatNow - start), at(curveOf(unit.art, unit.beats, beatNow).value), 4, 0, 2 * Math.PI); g.fill();
    }
  }
  // where the clock stands: left of it belongs to this sweep, right of it to the one before
  if (beatNow !== null) {
    g.fillStyle = c['--text']; g.globalAlpha = 0.5;
    g.fillRect(x(beatNow - start), top - 4, 1, base - top + 4);
  }
  g.globalAlpha = 1;
}

const MEASURED_KIND = { 1: 'echo', 5: 'tail', 6: 'echo', 7: 'echo', 12: 'echo' };   // ECHO, REVERB, DELAY, PING PONG, SPIRAL

/** Where the measured picture of a unit listens: {tap} or {why} there is nothing to measure. The master output carries its effect; a channel
 *  strip carries it only with FX routing INSERT, after the fader the effect sits behind the tap. */
export function measuredSource(unit) {
  if (unit.channels.includes('master')) return { tap: 'master' };
  const strip = unit.channels.find((c) => CONTAINER.some((x) => x.pfad === c));
  if (strip === undefined) return { why: unit.channels.length ? 'NO SAMPLE TAP FOR THIS CHANNEL' : 'NO CHANNEL ON THIS UNIT' };
  return unit.insert ? { tap: strip } : { why: 'POST FADER: THE EFFECT SITS BEHIND THE TAP · FX ROUTING INSERT SHOWS IT' };
}

/**
 * The picture into `host`. quelle = {unit() -> {art, beats, wet, param1, an, channels: [ring channel names], insert}, beat(now), bpm(), perBar(), hidden?()}.
 * Returns {live(now), zerstoere()}; live is one frame, reads the unit anew and draws at most 30 times a second.
 */
export function baueBeatFxBild(host, quelle, { feed = pageFeed(), tapFeed = pageTapFeed() } = {}) {
  const d = host.ownerDocument ?? globalThis.document;
  const mk = (tag, cls, text) => { const e = d.createElement(tag); e.setAttribute('class', cls); if (text !== undefined) e.textContent = text; return e; };
  const root = mk('div', 'bfx'), top = mk('div', 'bfx-top'), head = mk('b', 'bfx-head');
  const canvas = mk('canvas', 'bfx-canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Beat FX on the beat grid: computed model over the measured envelope of the channel');
  const text = mk('div', 'bfx-text'), measured = mk('div', 'bfx-measured'), wetHost = mk('div', 'bfx-wet');
  // the legend right above the picture it explains: white and grey mean something else in the measured picture of the sample tap above it
  const keys = mk('div', 'bfx-keys');
  top.append(head);
  keys.append(mk('span', 'bfx-key bfx-key-computed', 'computed'), mk('span', 'bfx-key bfx-key-measured', 'measured'));
  root.append(top, wetHost, keys, canvas, text, measured);
  host.append(root);

  // the measured picture of the echo and reverb types; built for the kind the unit has, its point follows the channels and the routing
  let wet = null, wetMode = null, wetKey = '', source = null;
  function followWet(unit) {
    const mode = MEASURED_KIND[unit.art] ?? null;
    source = mode ? measuredSource(unit) : null;
    const key = `${mode}|${source?.tap ?? ''}|${source?.why ?? ''}`;
    if (mode !== wetMode) {
      wet?.destroy();
      wetMode = mode;
      wet = mode === null ? null : createWetPicture(wetHost, {
        mode, title: mode === 'tail' ? 'MEASURED TAIL' : 'MEASURED REPEATS', out: () => source?.tap ?? null, quiet: () => source?.why ?? null,
        model: () => (mode === 'tail' && quelle.bpm() > 0 ? { t60: { lo: seconds(), mid: seconds(), hi: seconds() } } : null),
        clock: { bpm: () => quelle.bpm(), beat: (now) => quelle.beat(now), perBar: () => quelle.perBar() },
        note: 'The output of the strip in front of its fader, or of the master: the dry sound with the effect in it.',
        feed: tapFeed,
      });
    } else if (key !== wetKey) wet?.refresh();
    wetKey = key;
  }
  const seconds = () => (quelle.unit().beats * 60) / quelle.bpm();   // the reverb of a unit falls 60 dB in BEAT

  let channel = null, remove = null, snapshot = null, last = null, size = null, colors = null;
  const set = (el, value) => { if (el.textContent !== value) el.textContent = value; };
  function listen(next) {
    if (next === channel) return;
    channel = next;
    remove?.(); remove = null;
    snapshot = null;
    if (next === null || !feed) return;
    remove = feed.add({ el: canvas, channel: () => channel, draw: (s) => { snapshot = { ...s, beatAtHead: quelle.beat(globalThis.performance?.now?.() ?? 0) }; } });
  }
  function measure() {   // once: no layout reads per frame
    if (size) return size;
    const w = canvas.clientWidth || 760, h = canvas.clientHeight || 260;
    const dpr = d.defaultView?.devicePixelRatio ?? 1;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    const g = canvas.getContext?.('2d');
    g?.setTransform(dpr, 0, 0, dpr, 0, 0);
    colors = palette(root);
    size = { w, h, g };
    return size;
  }
  const measuredText = (unit, kind) => {
    if (channel === null) return 'no channel on this unit: nothing measured (assign one with the number key on its strip)';
    if (snapshot && snapshot.state !== 'live') return QUIET[snapshot.state] ?? 'no envelope data';
    const more = unit.channels.length > 1 ? ` (first of ${unit.channels.length})` : '';
    return `measured: envelope of ${channelName(channel)}${more}, last ${WINDOW_MS / 1000} s, before the fader, ${unit.insert ? 'with the effect in it (INSERT)' : 'before the effect (POST FADER)'}`
      + (kind === 'roll' || kind === 'vinyl' ? ' · on the beat grid, not aligned to ON' : '');
  };
  function live(now) {
    if (quelle.hidden ? quelle.hidden() : d.hidden) return false;
    if (last !== null && now - last < FRAME_MS - 2) return false;
    last = now;
    const unit = quelle.unit();
    followWet(unit);
    listen(unit.channels[0] ?? null);
    const bpm = quelle.bpm(), perBar = quelle.perBar(), running = bpm > 0;
    const model = { ...beatFxModel(unit, { perBar, bpm: running ? bpm : 128 }), perBar };
    const name = FX_ARTEN.find((a) => a.art === unit.art)?.name ?? 'ECHO';
    set(head, `${name} · ${beatText(unit.beats)} beat${unit.beats > 1 ? 's' : ''} · ${unit.an ? 'ON' : 'OFF'}`);
    set(text, model.text);
    set(measured, measuredText(unit, model.kind));
    const cols = running && snapshot?.state === 'live' ? envelopeColumns(snapshot, { beatAtHead: snapshot.beatAtHead, bpm, span: model.span, count: COLUMNS }) : null;
    const { w, h, g } = measure();
    if (g) paint(g, w, h, { model, unit, cols, beatNow: running ? quelle.beat(now) : null, colors });
    return true;
  }
  return { live, zerstoere() { listen(null); wet?.destroy(); root.remove?.(); } };
}
