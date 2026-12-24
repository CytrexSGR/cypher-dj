// Device faces: the saturator. The maths of the drawn transfer curve (pure, pinned to saett_dsp by the golden table
// djk/instruments/sat_dsp/tests/data/saett_kennlinie.csv, which the Rust test sat_dsp/tests/kennlinie.rs recomputes from the real DSP) and the builder of the face.
// The curve is the STEADY-STATE one: c * f(drive * x / c) * out with c = the ceiling (linear) and f = tanh, a soft clip or a hard clip, mixed against the dry path
// (sat_dsp/src/lib.rs, Saett::block). It is not the audible harmonics, only the shape. The one live value is the clip readout (the stage's /e/ins_gr).
import { SAETT_PARAMETER } from '../production/inserts.js';
import { baueAnzeige } from './display.js';
import { baueReglerPlatte } from './frame.js';
import { createWave, sharedHeight } from '../scope/wave.js';

export const SAETT_ACHSEN = { x: { min: -1, max: 1 }, y: { min: -1.25, max: 1.25 } };

/** The saturator values the curve needs: a missing, NaN or out-of-range entry becomes the default of SAETT_PARAMETER or is clamped into its range. */
export function saettEinstellung(werte = {}) {
  const aus = {};
  for (const q of SAETT_PARAMETER) {
    const v = werte?.[q.name];
    aus[q.name] = typeof v === 'number' && Number.isFinite(v) ? Math.min(q.max, Math.max(q.min, v)) : q.vorgabe;
  }
  return aus;
}

export const SAETT_KURVEN = ['Tanh', 'Soft clip', 'Hard clip'];
/** The shape f of a curve (0 tanh, 1 soft clip 1.5u - 0.5u^3 inside |u| <= 1, 2 hard clip), unit ceiling. */
const form = (kurve, u, knie = 0) => (kurve === 1 ? (Math.abs(u) <= 1 ? 1.5 * u - 0.5 * u * u * u : Math.sign(u)) : kurve === 2 ? hart(u, knie) : Math.tanh(u));
/** The Hard clip with a knee (knie in dB, 0..12): k = min(0.75, 1 - 10^(-knie/20)); f(a) = a up to 1-k, a - (a-(1-k))^2/(4k) up to 1+k, 1 above; odd. */
function hart(u, knie) {
  const k = Math.min(0.75, 1 - 10 ** (-knie / 20)), a = Math.abs(u);
  const f = k <= 0 ? Math.min(1, a) : a <= 1 - k ? a : a < 1 + k ? a - (a - (1 - k)) ** 2 / (4 * k) : 1;
  return Math.sign(u) * f;
}
/** True when the knee knob applies: only the Hard clip curve has a knee. */
export const saettHatKnie = (kurve) => Math.round(kurve) === 2;
/** The face title of the stage: the clip curves are the Cypher Clipper. */
export const saettTitel = (kurve) => (kurve > 0 ? 'Cypher Clipper' : 'Cypher Saturation');

/** Steady-state output for the input amplitude x (linear, 1 = full scale): x + mix * (out_lin * c * f(drive_lin * x / c) - x), c = 10^(ceiling / 20). */
export function saettAusgang(x, e) {
  const { drive, out, mix, kurve, decke, knie } = saettEinstellung(e);
  const c = 10 ** (decke / 20);
  return x + mix * (10 ** (out / 20) * c * form(Math.round(kurve), 10 ** (drive / 20) * x / c, knie) - x);
}

/** The curve from -1 to 1, both ends included: [[x, y]] with n points. */
export function saettKurve(e, n = 201) {
  const aus = [];
  for (let i = 0; i < n; i++) { const x = -1 + (2 * i) / (n - 1); aus.push([x, saettAusgang(x, e)]); }
  return aus;
}

/** {name: {name, label, min, max, log, einheit, vorgabe}} for the knob plate (all knobs are linear). */
export const saettParameterTabelle = (liste = SAETT_PARAMETER) => Object.fromEntries(liste.map((q) => [q.name, { name: q.name, label: q.label, min: q.min, max: q.max, log: false, einheit: q.einheit, vorgabe: q.vorgabe }]));

const LOKAL_MS = 800;   // a value the hand just set is shown for this long, before the project echoes it

/** The clip readout text: "clip 3.2 dB", or "clip -" without a fresh reading. */
export const klippText = (gr) => (typeof gr === 'number' && Number.isFinite(gr) ? `clip ${gr.toFixed(1)} dB` : 'clip -');

const SIGNAL_MS = 1000 / 30;   // at most 30 pictures a second
const DOT_STEP = 3;            // every third sample of the input window is a dot on the curve
const SWEEP = 11;              // samples the wandering point moves per picture: the 512 of a window in about a second and a half

/** The measured input of the stage on its drawn curve: the samples of the tap in front of it as dots, and one point that wanders through them in
 *  their order, with its input and output read off the two axes. The input values are measured, their height is read from the curve. `ds` is the
 *  curve's display, `curve()` the current settings. */
function signalOnCurve(ds, curve) {
  const dots = ds.pfad('fa-signal', []), cross = ds.pfad('fa-signal-cross', []), now = ds.pfad('fa-signal-now', []);
  let samples = null, at = 0, last = null;
  const where = (x) => { const c = Math.max(-1, Math.min(1, x)); return [ds.px(c).toFixed(1), ds.py(saettAusgang(c, curve())).toFixed(1)]; };
  const spot = (x) => where(x).join();
  const clear = () => { for (const p of [dots, cross, now]) p.setAttribute('d', ''); };
  return {
    take(snap) {
      samples = snap.state === 'live' && !snap.silent && snap.scope ? snap.scope.l : null;
      if (!samples) clear();
    },
    step(time) {
      if (!samples || (last !== null && time - last < SIGNAL_MS - 1)) return false;
      last = time;
      let d = '';
      for (let i = 0; i < samples.length; i += DOT_STEP) d += `M${spot(samples[i])}h0.01`;
      dots.setAttribute('d', d);
      at = (at + SWEEP) % samples.length;
      let trail = `M${spot(samples[at])}`;
      for (let i = 1; i <= SWEEP; i++) trail += `L${spot(samples[(at + i) % samples.length])}`;
      const [x, y] = where(samples[(at + SWEEP) % samples.length]);
      now.setAttribute('d', `${trail}M${x},${y}h0.01`);
      cross.setAttribute('d', `M${x},${ds.innen.y1}L${x},${y}L${ds.innen.x0},${y}`);
      return true;
    },
  };
}

/** The saturator face into `host`: the title and the CURVE selector, the curve display and the knobs (drive, output, mix, ceiling).
 *  quelle = {parameter, get(name), set(name, v), ende?(), gesperrt?(name), gr?(jetzt), an: {get(), set(b)}, taps?: {slot}, feed?}; gr is the stage's
 *  clip amount in dB (or null). With `taps` the face listens in front of and behind the stage: the two waveforms, and the input running on the curve.
 *  Returns {aktualisiere(), live(jetzt), zerstoere()}; live is one frame: true when the readout or the running point changed. */
export function baueSaettFace(host, quelle) {
  const d = host.ownerDocument ?? globalThis.document;
  const mk = (tag, klasse) => { const e = d.createElement(tag); e.setAttribute('class', klasse); return e; };
  const wurzel = mk('div', 'fa-saett'), kopf = mk('div', 'fa-saett-kopf'), titelEl = mk('b', 'fa-saett-titel'), wahlEl = d.createElement('select');
  const kurve = mk('div', 'fa-saett-kurve'), platteHost = mk('div', 'fa-saett-platte'), klippEl = mk('output', 'fa-saett-klipp');
  wahlEl.setAttribute('class', 'fa-saett-wahl'); wahlEl.setAttribute('aria-label', 'Curve');
  SAETT_KURVEN.forEach((n, k) => { const o = d.createElement('option'); o.value = String(k); o.textContent = n; wahlEl.append(o); });
  kopf.append(titelEl, wahlEl, klippEl);
  const oben = mk('div', 'fa-saett-oben'), waves = quelle.taps ? mk('div', 'fa-saett-waves') : null;
  oben.append(kurve);
  if (waves) oben.append(waves);
  wurzel.append(kopf, oben, platteHost);
  host.append(wurzel);
  const jetzt = () => globalThis.performance?.now?.() ?? Date.now();
  const lokal = new Map();
  const wert = (n) => {
    const l = lokal.get(n);
    if (l && jetzt() - l.t < LOKAL_MS) return l.v;
    return quelle.get(n);
  };
  const einstellung = () => saettEinstellung(Object.fromEntries(['drive', 'out', 'mix', 'kurve', 'decke', 'knie'].map((n) => [n, wert(n)])));

  // ---- the display: x -1..1, y -1.25..1.25, the curve is clipped at the frame
  const ds = baueAnzeige(kurve, { breite: 340, hoehe: 340, rand: 30, x: SAETT_ACHSEN.x, y: SAETT_ACHSEN.y, gitterX: [-1, -0.5, 0, 0.5, 1], gitterY: [-1, -0.5, 0, 0.5, 1],
    titelX: 'INPUT (LINEAR)', titelY: 'OUTPUT (LINEAR)', label: 'Static transfer curve of the saturator' });
  ds.linieH('fa-vollaussteuerung', 1); ds.linieH('fa-vollaussteuerung', -1);
  ds.text('fa-marke', 0.96, 1.07, 'FULL SCALE 0 dBFS', 'end');
  ds.text('fa-unterschrift', -0.96, 1.16, 'STATIC CURVE (steady input)', 'start');
  ds.pfad('fa-diagonale', [[-1, -1], [1, 1]]);
  const kurvePfad = ds.pfad('fa-kurve', []);
  const signal = quelle.taps ? signalOnCurve(ds, () => einstellung()) : null;
  const heights = sharedHeight();   // before and after at one full height: what the stage does to the level is seen
  const scopes = waves ? [['in', 'BEFORE', 'fa-wave-in'], ['out', 'AFTER', 'fa-wave-out']].map(([at, label, cls]) => {
    const box = mk('div', cls);
    waves.append(box);
    return createWave(box, { tap: `ins/saett/${quelle.taps.slot}:${at}`, label, size: 'compact', front: true, stereo: false, heights,
      onSnap: at === 'in' ? (s) => signal.take(s) : null, ...(quelle.feed === undefined ? {} : { feed: quelle.feed }) });
  }) : [];
  const zeichne = () => {
    const e = einstellung();
    bauePlatte();
    ds.setzePfad(kurvePfad, saettKurve(e));
    titelEl.textContent = saettTitel(e.kurve);
    if (wahlEl.value !== String(e.kurve)) wahlEl.value = String(e.kurve);
    wahlEl.disabled = quelle.gesperrt?.('kurve') === true;
  };

  // ---- the plate: the Knee knob is there only for the Hard clip curve, so the plate is rebuilt when the curve crosses it
  const platteAdapter = {
    get: (n) => wert(n),
    set: (n, v) => {
      const eintrag = { v, t: jetzt() };
      lokal.set(n, eintrag);
      // a refused write (the source resolves false): the knob goes back to the last confirmed value
      Promise.resolve(quelle.set(n, v)).then((ok) => { if (ok === false && lokal.get(n) === eintrag) { lokal.delete(n); platte.aktualisiere(); zeichne(); } }, () => {});
      zeichne();
    },
    gesperrt: (n) => quelle.gesperrt?.(n) === true,
    ...(quelle.modKnopf ? { modKnopf: (n) => quelle.modKnopf(n) } : {}),
    ende: () => quelle.ende?.(),
  };
  let platte = null, mitKnie = null;
  const bauePlatte = () => {
    const knie = saettHatKnie(einstellung().kurve);
    if (platte && knie === mitKnie) return;
    platte?.zerstoere();
    mitKnie = knie;
    const steuer = SAETT_PARAMETER.filter((q) => q.typ !== 'wahl' && (q.name !== 'knie' || knie) && quelle.parameter[q.name]).map((q) => ({ param: q.name, typ: 'knob', label: quelle.parameter[q.name].label }));
    platte = baueReglerPlatte(platteHost, { titel: '', abschnitte: [{ id: 'r1', cols: Math.max(1, steuer.length), steuer }], parameter: quelle.parameter, akzent: 'rot', dokument: d, adapter: platteAdapter });
  };
  bauePlatte();
  // a bypassed stage does nothing to the signal: the drawing is dimmed
  let gedimmt = null;
  const dimme = () => {
    const aus = quelle.an ? quelle.an.get() === false : false;
    if (aus !== gedimmt) { gedimmt = aus; wurzel.classList.toggle('fa-aus', aus); }
  };
  // the curve selector: a refused write goes back like a knob's
  wahlEl.addEventListener('change', () => {
    const v = Number(wahlEl.value), eintrag = { v, t: jetzt() };
    lokal.set('kurve', eintrag);
    Promise.resolve(quelle.set('kurve', v)).then((ok) => { if (ok === false && lokal.get('kurve') === eintrag) { lokal.delete('kurve'); zeichne(); } }, () => {});
    zeichne(); quelle.ende?.();
  });
  // the clip readout: the stage's clip amount from /e/ins_gr; a bypassed stage shows none
  let zuletzt;
  const zeigeKlipp = (zeit) => {
    const gr = gedimmt ? null : (quelle.gr?.(zeit) ?? null);
    const neu = klippText(gr);
    const anders = neu !== zuletzt;
    if (anders) { zuletzt = neu; klippEl.textContent = neu; }
    return anders;
  };
  zeichne(); dimme(); zeigeKlipp(jetzt());
  return {
    aktualisiere() { bauePlatte(); platte.aktualisiere(); zeichne(); dimme(); zeigeKlipp(jetzt()); },
    live(zeit = jetzt()) { dimme(); const read = zeigeKlipp(zeit), ran = signal?.step(zeit) ?? false; return read || ran; },
    zerstoere() { for (const s of scopes) s.destroy(); platte.zerstoere(); wurzel.remove?.(); },
  };
}
