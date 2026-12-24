// The EQ and filter picture of one channel strip: the curve of its three band gains, kills and filter in front of the running spectrum of that
// strip: 120 bands from the sample tap of the strip, else the 29 of the core's one shared source. The curve is computed (the formulas of core/dsp isolator.cpp, biquad.cpp and djfilter.cpp at 48 kHz, pinned to the real code by
// tests/face_eq_channel.test.mjs), the spectrum is measured behind EQ and filter (before the fader), so it is the result, not the input.
import { pegelParsen, bandMitteHz, bandText, quellenText, SPEKTRUM_BAENDER, SPEKTRUM_MIN_DB, SPEKTRUM_MAX_DB, SPEKTRUM_FRIST_MS } from '../spectrum.js';
import { COLOR_ARTEN } from '../color_kinds.js';

const RATE = 48000;                      // core/dsp values.h kAbtastrate
const XOVER_LOW = 246, XOVER_HIGH = 2484;   // isolator.h
const Q1 = 1 / (2 * Math.sin(Math.PI / 8)), Q2 = 1 / (2 * Math.sin(3 * Math.PI / 8));   // Butterworth 4th order poles (biquad.cpp)
const DEAD_ZONE = 0.05;                  // djfilter.cpp kTotzone
export const EQ_FILTER_Q_DEFAULT = 0.707;   // djfilter.h kGueteVorgabe
const SILENT_DB = -120;                  // values.h: at or below is silent

export const EQ_HZ = { min: 20, max: 20000 };
export const EQ_DB = { min: -36, max: 15 };   // the gain axis of the curve: +6 dB of the knobs and the resonance of Q 4 fit
const FRAME_MS = 1000 / 30;              // at most 30 pictures per second (1 ms of slack for the jitter of frame stamps)
const FINE_BANDS = 120;                  // the 1/12 octave bands of the sample tap (project/tap_analysis.ts)
const TAKEN_AFTER_MS = 300;              // a shorter mismatch is the own write on its way
const RISE_MS = 40, FALL_DB_S = 36, PEAK_HOLD_MS = 900, PEAK_FALL_DB_S = 14;

// ---------- the maths ----------
const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const cinv = (a) => { const n = a[0] * a[0] + a[1] * a[1]; return [a[0] / n, -a[1] / n]; };
/** Denominator of a second order section at w (frequency over corner, both prewarped): 1 - w² + j w/q. */
const nenner = (w, q) => [1 - w * w, w / q];
/** LR8 low and high pass (Butterworth 4th order twice) at w. */
function lr8(w) {
  const d = cinv(cmul(nenner(w, Q1), nenner(w, Q2)));
  const lp = cmul(d, d);
  const w8 = w ** 8;
  return { lp, hp: [lp[0] * w8, lp[1] * w8] };
}
const warp = (hz) => Math.tan((Math.PI * hz) / RATE);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Corner frequency of the DJ filter at knob k (djfilter.cpp koeffizienten). */
export const filterCornerHz = (k) => (k < 0 ? 20000 * (60 / 20000) ** Math.min(1, -k) : 20 * (8000 / 20) ** Math.min(1, k));

/** Magnitude of the whole chain Isolator + DJ filter at `hz` as a complex number. state = {low, mid, high (linear gains), k (-1..1), q}. */
function response(hz, { low, mid, high, k, q }) {
  const t = warp(hz);
  let h = [1, 0];
  if (!(low === 1 && mid === 1 && high === 1)) {   // neutral: the core bypasses the split (bit identical)
    const hi = lr8(t / warp(XOVER_HIGH)), lo = lr8(t / warp(XOVER_LOW));
    const a = [low * lo.lp[0] + mid * lo.hp[0], low * lo.lp[1] + mid * lo.hp[1]];
    const b = [high * lo.hp[0], high * lo.hp[1]];
    const s1 = cmul(hi.lp, a), s2 = cmul(hi.hp, b);
    h = [s1[0] + s2[0], s1[1] + s2[1]];
  }
  if (k !== 0) {
    const w = t / warp(filterCornerHz(k));
    let f = cinv(nenner(w, q));                  // low pass
    if (k > 0) f = [-w * w * f[0], -w * w * f[1]];   // high pass
    const n = Math.min(1, Math.abs(k) / DEAD_ZONE);
    h = cmul(h, [1 - n + n * f[0], n * f[1]]);
  }
  return h;
}
export function eqMagnitudeDb(hz, state) {
  const [re, im] = response(hz, state);
  const m = Math.hypot(re, im);
  return m > 1e-10 ? 20 * Math.log10(m) : -200;
}

const zahl = (v, vor) => (typeof v === 'number' && Number.isFinite(v) ? v : vor);
/** The state of the chain from the control rows of one strip. get(part) -> value of `<channel>/<part>`. Another COLOR art than FILTER takes the filter knob
 *  away from the DJ filter (it drives that effect), so k is 0 then. */
export function stateFromControls(get, { q = null, colorArt = 0 } = {}) {
  const gain = (band) => {
    const db = zahl(get(`eq/${band}`), 0);
    const kill = clamp(zahl(get(`kill/${band}`), 0), 0, 1);
    return (db <= SILENT_DB ? 0 : 10 ** (db / 20)) * (1 - kill);
  };
  return { low: gain('tief'), mid: gain('mitte'), high: gain('hoch'), k: colorArt ? 0 : clamp(zahl(get('filter'), 0), -1, 1), q: zahl(q, EQ_FILTER_Q_DEFAULT) };
}

const hzText = (f) => (f >= 1000 ? `${(f / 1000).toFixed(1)} kHz` : `${Math.round(f)} Hz`);
export function filterText(k) {
  if (!(Math.abs(k) >= 0.005)) return 'OFF';
  return `${k < 0 ? 'LP' : 'HP'} ${hzText(filterCornerHz(k))}`;
}

// ---------- the motion of the spectrum ----------
/** Soft rise, slow fall and a held peak line over the bands (the 29 of the core, or `n` finer ones). step(target | null, dtMs) -> true while
 *  something moved; null empties the picture. */
export class SpectrumMotion {
  constructor(n = SPEKTRUM_BAENDER) {
    this.db = Array(n).fill(SPEKTRUM_MIN_DB);
    this.peak = this.db.slice();
    this.hold = Array(n).fill(0);
  }
  step(target, dtMs) {
    const dt = clamp(dtMs, 0, 200);
    let moved = false;
    for (let i = 0; i < this.db.length; i++) {
      const old = this.db[i], oldPeak = this.peak[i];
      if (!target) { this.db[i] = SPEKTRUM_MIN_DB; this.peak[i] = SPEKTRUM_MIN_DB; this.hold[i] = 0; }
      else {
        const t = clamp(zahl(target[i], SPEKTRUM_MIN_DB), SPEKTRUM_MIN_DB, SPEKTRUM_MAX_DB);
        let d = old < t ? old + (t - old) * Math.min(1, dt / RISE_MS) : Math.max(t, old - (FALL_DB_S * dt) / 1000);
        if (Math.abs(d - t) < 0.05) d = t;
        this.db[i] = d;
        if (d >= this.peak[i]) { this.peak[i] = d; this.hold[i] = PEAK_HOLD_MS; }
        else if (this.hold[i] > 0) this.hold[i] -= dt;
        else this.peak[i] = Math.max(d, this.peak[i] - (PEAK_FALL_DB_S * dt) / 1000);
      }
      if (this.db[i] !== old || this.peak[i] !== oldPeak) moved = true;
    }
    return moved;
  }
}

// ---------- where the spectrum comes from ----------
const NO_TAP = ['busy', 'waiting', 'unavailable'];
/** The picture's source: draw(snapshot) is the consumer of the sample tap. While the tap has nothing to give, the one spectrum source of the core
 *  is borrowed (leihe, holder `wer`); it goes back as soon as the tap delivers, and at close. */
export function spectrumSource({ leihe, pfad, wer }) {
  let latest = null, borrowed = false;
  const borrow = (on) => {
    if (on === borrowed) return;
    borrowed = on;
    if (on) leihe.oeffnen(pfad, wer); else leihe.schliessen(wer);
  };
  return {
    draw(s) {
      latest = s;
      if (NO_TAP.includes(s.state)) borrow(true);
      else if (s.state === 'live') borrow(false);
    },
    latest: () => latest,
    borrowed: () => borrowed,
    takeBack: () => { borrowed = true; leihe.oeffnen(pfad, wer); },
    close: () => borrow(false),
  };
}

// ---------- the picture ----------
const GRID_HZ = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
const GRID_DB = [12, 0, -12, -24];
const logX = (hz, w) => (Math.log(hz / EQ_HZ.min) / Math.log(EQ_HZ.max / EQ_HZ.min)) * w;
const gainY = (db, h) => ((EQ_DB.max - clamp(db, EQ_DB.min, EQ_DB.max)) / (EQ_DB.max - EQ_DB.min)) * h;
const specY = (db, h) => h - ((clamp(db, SPEKTRUM_MIN_DB, SPEKTRUM_MAX_DB) - SPEKTRUM_MIN_DB) / (SPEKTRUM_MAX_DB - SPEKTRUM_MIN_DB)) * h;

/** A smooth line through the band values, from the left to the right edge (quadratic segments through the midpoints). `hz`: the band centres of a
 *  fine spectrum; without it the 29 bands of the core. */
function spectrumPath(ctx, db, w, h, hz = null) {
  const p = db.map((d, i) => [logX(hz ? hz[i] : bandMitteHz(i), w), specY(d, h)]);
  p.unshift([0, p[0][1]]); p.push([w, p[p.length - 1][1]]);
  ctx.moveTo(p[0][0], p[0][1]);
  for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
  ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
}

const PALETTE = { '--fa': '#2fd6c3', '--fa-grund': '#0e0f12', '--fa-gitter': '#242730', '--dim': '#8a8d98', '--text': '#e8e9ee', '--ak-rot': '#e0524a' };
function palette(el) {
  const g = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
  return Object.fromEntries(Object.entries(PALETTE).map(([k, v]) => [k, g?.getPropertyValue(k)?.trim() || v]));
}

/** Draws everything into ctx (width x height in CSS pixels). */
function paint(ctx, w, h, { state, motion, spectrum, hz, colors, killed }) {
  const c = colors;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = c['--fa-grund'];
  ctx.fillRect(0, 0, w, h);
  // grid
  ctx.lineWidth = 1;
  ctx.strokeStyle = c['--fa-gitter'];
  ctx.fillStyle = c['--dim'];
  ctx.font = '10px system-ui, sans-serif';
  for (const f of GRID_HZ) {
    const x = Math.round(logX(f, w)) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    ctx.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x + 3, h - 4);
  }
  for (const d of GRID_DB) {
    const y = Math.round(gainY(d, h)) + 0.5;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    ctx.fillText(`${d > 0 ? '+' : ''}${d}`, 4, y - 3);
  }
  // the measured result behind the curve
  if (spectrum) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, c['--fa']); g.addColorStop(1, c['--fa-grund']);
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = g;
    ctx.beginPath(); spectrumPath(ctx, motion.db, w, h, hz); ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 0.8;
    ctx.strokeStyle = c['--fa']; ctx.lineWidth = 1.2;
    ctx.beginPath(); spectrumPath(ctx, motion.db, w, h, hz); ctx.stroke();
    ctx.globalAlpha = 0.4;
    ctx.strokeStyle = c['--text']; ctx.lineWidth = 1;
    ctx.beginPath(); spectrumPath(ctx, motion.peak, w, h, hz); ctx.stroke();
    ctx.restore();
  }
  // crossovers and the three regions
  ctx.save();
  ctx.strokeStyle = c['--dim']; ctx.globalAlpha = 0.45; ctx.setLineDash([3, 5]);
  for (const f of [XOVER_LOW, XOVER_HIGH]) { const x = Math.round(logX(f, w)) + 0.5; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.font = '700 10px system-ui, sans-serif';
  const regions = [['LOW', EQ_HZ.min, XOVER_LOW], ['MID', XOVER_LOW, XOVER_HIGH], ['HIGH', XOVER_HIGH, EQ_HZ.max]];
  regions.forEach(([name, a, b], i) => {
    ctx.fillStyle = killed[i] ? c['--ak-rot'] : c['--dim'];
    ctx.fillText(killed[i] ? `${name} KILL` : name, (logX(a, w) + logX(b, w)) / 2, 14);
  });
  ctx.textAlign = 'start';
  // the curve: the area between it and 0 dB shows what is taken away or added
  const n = Math.max(2, Math.round(w / 2));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const x = (i / n) * w;
    pts.push([x, gainY(eqMagnitudeDb(EQ_HZ.min * (EQ_HZ.max / EQ_HZ.min) ** (i / n), state), h)]);
  }
  const line = () => { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); };
  const zero = gainY(0, h);
  ctx.save();
  ctx.globalAlpha = 0.2;
  ctx.fillStyle = c['--fa'];
  line(); ctx.lineTo(w, zero); ctx.lineTo(0, zero); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.shadowColor = c['--fa']; ctx.shadowBlur = 12;
  ctx.strokeStyle = c['--fa']; ctx.lineWidth = 4;
  line(); ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = c['--text']; ctx.lineWidth = 1.6;
  line(); ctx.stroke();
  ctx.restore();
}

/**
 * The picture into `host`. quelle = {kanal, regler(part), colorArt(), q() (null: unknown), taken(), wahl() (selector value), takeBack(), hidden()?}.
 * Returns the view: live(now) once per animation frame, aufnehmen(frame) for /zustand/spektrum frames, zerstoere(). setzeQuelle and zeichne exist so
 * that the page can hand it to the set of spectrum views.
 */
export function baueEqBild(host, quelle) {
  const d = host.ownerDocument ?? globalThis.document;
  const mk = (tag, cls, text) => { const e = d.createElement(tag); e.setAttribute('class', cls); if (text !== undefined) e.textContent = text; return e; };
  const root = mk('div', 'eq-picture');
  const top = mk('div', 'eq-top');
  const status = mk('span', 'eq-status');
  status.setAttribute('role', 'status');
  const take = mk('button', 'eq-take chip', 'LISTEN HERE');
  take.type = 'button';
  take.title = 'Point the one spectrum source back at this channel';
  take.hidden = true;
  take.addEventListener('click', () => quelle.takeBack());
  top.append(status, take, mk('span', 'eq-legend', 'curve: EQ and filter · spectrum: result after EQ and filter'));
  const canvas = mk('canvas', 'eq-canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'EQ and filter curve over the live spectrum of this channel');
  const read = mk('div', 'eq-read');
  const cell = (cls, label) => { const c = mk('div', 'eq-cell'), v = mk('b', cls); c.append(mk('label', 'eq-label', label), v); read.append(c); return v; };
  const low = cell('eq-low', 'LOW'), mid = cell('eq-mid', 'MID'), high = cell('eq-high', 'HIGH'), filt = cell('eq-filter', 'FILTER');
  const note = mk('div', 'eq-note');
  root.append(top, canvas, read, note);
  host.append(root);

  const colors = palette(root);
  const dpr = d.defaultView?.devicePixelRatio ?? 1;
  const w = canvas.clientWidth || 760, h = canvas.clientHeight || 300;   // read once: no layout reads per frame
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext?.('2d');
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);

  const motion = new SpectrumMotion(), fineMotion = new SpectrumMotion(FINE_BANDS);
  let frame = null, fresh = false, frameAt = null, pending = false, last = null, takenSince = null, signature = '';
  let tapSeen = null, fineNow = false;
  const set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  const bandRead = (part) => {
    if (zahl(quelle.regler(`kill/${part}`), 0) >= 0.5) return 'KILL';
    const db = zahl(quelle.regler(`eq/${part}`), 0);
    return db <= SILENT_DB ? '−∞ dB' : `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;
  };

  function live(now) {
    if (quelle.hidden ? quelle.hidden() : d.hidden) return false;
    if (last !== null && now - last < FRAME_MS - 1) return false;
    const dt = last === null ? FRAME_MS : now - last;
    if (pending) { pending = false; fresh = true; frameAt = now; }
    else if (frameAt !== null && now - frameAt > SPEKTRUM_FRIST_MS) fresh = false;
    // the sample tap of this channel gives the fine spectrum; while there is none, the one shared source of the core gives 29 bands
    const tap = quelle.fine?.() ?? null, fine = tap?.state === 'live';
    if (fine !== fineNow) { fineNow = fine; (fine ? motion : fineMotion).step(null, 0); signature = ''; }
    takenSince = !fine && quelle.taken() ? takenSince ?? now : null;
    const taken = takenSince !== null && now - takenSince >= TAKEN_AFTER_MS;
    if (taken) { fresh = false; frameAt = null; }
    const art = quelle.colorArt();
    const q = quelle.q();
    const state = stateFromControls(quelle.regler, { q, colorArt: art });
    const killed = ['tief', 'mitte', 'hoch'].map((b) => zahl(quelle.regler(`kill/${b}`), 0) >= 0.5);

    const fineBands = fine && !tap.silent ? tap.spectrum : null;
    if (tap !== tapSeen) { tapSeen = tap; if (fine) signature = ''; }
    const shown = fine ? fineBands?.db ?? null : fresh ? frame : null;
    const silent = fine ? !fineBands : fresh && frame.every((x) => x <= SPEKTRUM_MIN_DB);
    const peakBand = shown && !silent ? shown.indexOf(Math.max(...shown)) : -1;
    set(status, taken ? `Spectrum source taken: now ${quellenText(quelle.wahl()) || 'another source'}`
      : !fine && !fresh ? 'Waiting for the spectrum' : silent ? 'No signal'
        : fine ? `Live · 1/12 octave · loudest near ${hzText(fineBands.hz[peakBand])}` : `Live · loudest near ${bandText(peakBand)}`);
    take.hidden = !taken;
    set(low, bandRead('tief')); set(mid, bandRead('mitte')); set(high, bandRead('hoch'));
    set(filt, art ? `${COLOR_ARTEN[art] ?? 'COLOR'} ${Math.round(zahl(quelle.regler('filter'), 0) * 100)}` : filterText(state.k));
    set(note, art ? `COLOR is set to ${COLOR_ARTEN[art] ?? 'an effect'}: the knob drives that effect, which the curve does not draw.`
      : state.k !== 0 && q === null ? 'Filter resonance unknown: the curve at the corner frequency is approximate.' : '');

    const m = fine ? fineMotion : motion;
    const moved = m.step(shown, dt);
    const draws = fine ? !silent : fresh;
    const sig = `${state.low}|${state.mid}|${state.high}|${state.k}|${state.q}|${killed}|${draws && !silent}`;
    last = now;
    if (!moved && sig === signature) return false;
    signature = sig;
    if (ctx) paint(ctx, w, h, { state, motion: m, spectrum: draws, hz: fine ? fineBands?.hz : null, colors, killed });
    return true;
  }

  return {
    l: canvas, fest: true, motion, fineMotion, live,
    aufnehmen(f) {
      if (f?.kanal !== quelle.kanal) return false;
      const db = pegelParsen(f.pegel);
      if (!db) return false;
      frame = db; pending = true;
      return true;
    },
    setzeQuelle() {}, zeichne() {},
    zerstoere() { root.remove?.(); },
  };
}
