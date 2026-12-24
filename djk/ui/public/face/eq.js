// Device faces: the EQ. The maths of the drawn response (pure, pinned to eq_dsp by the golden table djk/instruments/eq_dsp/tests/data/eq_soll.csv) and the builder of
// the face: the response display with one draggable handle per band above the knob plate of the selected band.
//
// What is drawn is the TARGET response of the DSP (what eq_dsp's tests call `soll_db`: the RBJ analogue prototypes, cuts as Butterworth cascades). eq_dsp designs its
// digital filters by least squares and its own test requires them to follow this target within 0.5 dB up to 20 kHz; the face says so on the display.
import { EQ_TYPEN, EQ_STEIL, EQ_PLATZ, EQ_BAENDER, EQ_BAND_PARAMETER, EQ_KOPF_PARAMETER, EQ_BAND_TYP_VORGABE, EQ_BAND_FREQ_VORGABE, EQ_DYN_PARAMETER, EQ_DYN_KOPF, EQ_DYN_MODI, EQ_DYN_TYPEN, EQ_DYN_HINWEIS, eqDynHinweisSichtbar,
  eqBandName, eqDynName, eqTitel, parameterVon } from '../production/inserts.js';
import { baueAnzeige, ziehbar } from './display.js';
import { baueReglerPlatte } from './frame.js';
import { klemme } from '../util.js';
import { SPEKTRUM_MIN_DB, SPEKTRUM_MAX_DB } from '../spectrum.js';

export const EQ_ACHSEN = { x: { min: 10, max: 22000, log: true }, y: { min: -30, max: 30 } };
export const EQ_BODEN_DB = -120;   // a notch at exactly its centre is minus infinity in the formula
// the clamps of band.rs (FREQ_MIN/MAX, GAIN_MAX, Q_MIN/MAX)
const FREQ = [10, 22000], GAIN = 24, Q = [0.1, 18];
const WURZEL_HALBE = Math.SQRT1_2;   // Rust FRAC_1_SQRT_2: the Q of the last cut section is scaled by q / this (0.707 typed gives -3.0116 instead of -3.0103 at the cut)
const endlich = (x) => typeof x === 'number' && Number.isFinite(x);
const oder = (x, vorgabe) => (endlich(x) ? x : vorgabe);

/** comp. band.rs proportional_q: a bell gets narrower the more it cuts or boosts: q at 12 dB, half of it at 0 dB, one and a half times at 24 dB. */
export const eqProportionalQ = (q, gain) => klemme(q * (0.5 + Math.abs(gain) / 24), Q[0], Q[1]);

/** |H(jx)|^2 of the analogue prototype n/d (coefficients [c2, c1, c0]) at x = f / f0. */
const betrag2 = (n, d, x) => {
  const qu = (c) => { const re = c[2] - c[0] * x * x, im = c[1] * x; return re * re + im * im; };
  return qu(n) / qu(d);
};
const proto = (art, gain, q) => {
  const a = 10 ** (gain / 40), sa = Math.sqrt(a);
  switch (art) {
    case 'glocke': return { n: [1, a / q, 1], d: [1, 1 / (a * q), 1] };
    case 'lowshelf': return { n: [a, a * sa / q, a * a], d: [a, sa / q, 1] };
    case 'highshelf': return { n: [a * a, a * sa / q, a], d: [1, sa / q, a] };
    case 'tiefpass': return { n: [0, 0, 1], d: [1, 1 / q, 1] };
    case 'hochpass': return { n: [1, 0, 0], d: [1, 1 / q, 1] };
    case 'kerbe': return { n: [1, 0, 1], d: [1, 1 / q, 1] };
    default: return { n: [0, 1 / q, 0], d: [1, 1 / q, 1] };   // band pass
  }
};
const db = (art, gain, q, x) => { const p = proto(art, gain, q); return 10 * Math.log10(betrag2(p.n, p.d, x)); };
const ART = ['glocke', 'lowshelf', 'highshelf', 'hochpass', 'tiefpass', 'kerbe', 'bandpass'];   // EQ_TYPEN order = the core's type index

/** A band as the DSP sees it: a missing or non-finite entry becomes the default, the rest is clamped as band.rs does. b = {typ, freq, gain, q, steil}. */
export function eqBand(b = {}) {
  return {
    typ: klemme(Math.round(oder(b.typ, 0)), 0, 6),
    freq: klemme(oder(b.freq, 1000), FREQ[0], FREQ[1]),
    gain: klemme(oder(b.gain, 0), -GAIN, GAIN),
    q: klemme(oder(b.q, WURZEL_HALBE), Q[0], Q[1]),
    steil: klemme(Math.round(oder(b.steil, 0)), 0, 3),
  };
}

/** The target response of ONE band in dB at f Hz (the `soll_db` of eq_dsp/tests/eq.rs), floored at -120 dB. propQ: a bell's Q goes through proportional_q first. */
export function eqBandDb(band, f, propQ = false) {
  const b = eqBand(band), x = f / b.freq, art = ART[b.typ];
  let v;
  if (art === 'hochpass' || art === 'tiefpass') {
    const n = b.steil + 1;
    if (n === 1) v = db(art, 0, b.q, x);
    else {
      v = 0;
      for (let i = 0; i < n; i++) {
        let qi = 1 / (2 * Math.cos(Math.PI * (2 * i + 1) / (4 * n)));
        if (i === n - 1) qi *= b.q / WURZEL_HALBE;
        v += db(art, 0, klemme(qi, Q[0], Q[1]), x);   // the DSP clamps a section's Q (band.rs, entwirf)
      }
    }
  } else if (art === 'kerbe' || art === 'bandpass') v = db(art, 0, b.q, x);
  else v = db(art, b.gain, art === 'glocke' && propQ ? eqProportionalQ(b.q, b.gain) : b.q, x);
  if (Number.isNaN(v)) return 0;
  return Math.max(EQ_BODEN_DB, v);
}

/** The band m (1..8) from the flat values of a stage ('b3/freq' ...): defaults of the plug-in for what is missing. */
export function eqBandWerte(werte, m) {
  const w = (n, vorgabe) => oder(werte?.[eqBandName(m, n)], vorgabe);
  const dw = (n, vorgabe) => oder(werte?.[eqDynName(m, n)], vorgabe);
  return { an: w('an', 0) >= 0.5, typ: w('typ', EQ_BAND_TYP_VORGABE[m - 1]), freq: w('freq', EQ_BAND_FREQ_VORGABE[m - 1]), gain: w('gain', 0), q: w('q', WURZEL_HALBE), steil: w('steil', 0), platz: Math.round(w('platz', 0)),
    dyn: klemme(Math.round(dw('dyn', 0)), 0, 4), schwelle: dw('schwelle', -24), bereich: dw('bereich', 0) };
}

/** The dynamic change of a band for the stage's reading `gr` (the deepest change, positive = cut, negative = boost): a cutting range follows a cut up to its size, a boosting range a boost. */
export function eqDynDelta(gr, bereich) {
  if (!endlich(gr) || !endlich(bereich)) return 0;
  if (bereich < 0 && gr > 0) return -Math.min(-bereich, gr);
  if (bereich > 0 && gr < 0) return Math.min(bereich, -gr);
  return 0;
}
/** Does the band's type have a dynamic part (Bell, Low shelf, High shelf)? The face shows the DYNAMIC row for these only. */
export const eqDynMoeglich = (typ) => EQ_DYN_TYPEN.has(Math.round(typ));

/** The response of the whole stage in dB at f: the bands that are on and whose placement applies (`mitte`: Stereo and Mid; `seite`: Stereo and Side), plus the output gain. */
export function eqSummeDb(werte, f, platz = 'mitte', dynGr = null) {
  const prop = oder(werte?.propq, 0) >= 0.5;
  let s = klemme(oder(werte?.out, 0), -24, 24);
  for (let m = 1; m <= EQ_BAENDER; m++) {
    const b = eqBandWerte(werte, m);
    if (!b.an) continue;
    const gilt = b.platz === 0 || b.platz === (platz === 'seite' ? 2 : 1);
    if (!gilt) continue;
    // the moving curve: a dynamic band's gain moves by the stage's reading (dynGr null: the static curve)
    s += eqBandDb(dynGr !== null && b.dyn > 0 && eqDynMoeglich(b.typ) ? { ...b, gain: klemme(b.gain + eqDynDelta(dynGr, b.bereich), -GAIN, GAIN) } : b, f, prop);
  }
  return s;
}

/** The response curve, n points log-spaced from 10 Hz to 22 kHz, both ends included: [[f, dB]]. */
export function eqKurve(werte, platz = 'mitte', n = 256, dynGr = null) {
  const lo = Math.log(EQ_ACHSEN.x.min), hi = Math.log(EQ_ACHSEN.x.max), aus = [];
  for (let i = 0; i < n; i++) { const f = Math.exp(lo + (hi - lo) * i / (n - 1)); aus.push([f, eqSummeDb(werte, f, platz, dynGr)]); }
  return aus;
}

const MIT_GAIN = new Set([0, 1, 2]);   // bell, low shelf, high shelf: the gain applies; cuts, notch and band pass have none
/** The handle position of band m: its frequency and, for types with a gain, the gain; `gainFrei` false when it sits on 0 dB and moves sideways only. */
export function eqGriffLage(werte, m) {
  const b = eqBand(eqBandWerte(werte, m));
  const frei = MIT_GAIN.has(b.typ);
  return { freq: b.freq, db: frei ? b.gain : 0, gainFrei: frei };
}

/** The values a drag to {freq, db} sets: {'b<m>/freq', 'b<m>/gain'?}, clamped (gain to 0.1 dB, frequency to 0.01 Hz); no gain for a type without one. */
export function eqGriffZiehen(werte, m, { freq, db: ziel }) {
  const aus = { [eqBandName(m, 'freq')]: Math.round(klemme(oder(freq, 1000), FREQ[0], FREQ[1]) * 100) / 100 };
  if (eqGriffLage(werte, m).gainFrei) aus[eqBandName(m, 'gain')] = Math.round(klemme(oder(ziel, 0), -GAIN, GAIN) * 10) / 10;
  return aus;
}

// ---- the face

const bandParam = (name) => EQ_BAND_PARAMETER.find((x) => x.name === name);
const LOG = new Set(['freq', 'q']);
/** The knob table of a face for the band m (parameter names with the 'b<m>/' prefix) plus the stage's own knobs. */
function parameterTabelle(m) {
  const t = {};
  for (const q of EQ_BAND_PARAMETER) { const v = parameterVon('eq', eqBandName(m, q.name)); t[eqBandName(m, q.name)] = { name: eqBandName(m, q.name), label: q.label, min: q.min, max: q.max, log: LOG.has(q.name), einheit: q.einheit, vorgabe: v.vorgabe }; }
  for (const q of EQ_DYN_PARAMETER) { const n = eqDynName(m, q.name); t[n] = { name: n, label: q.label, min: q.min, max: q.max, log: false, einheit: q.einheit, vorgabe: q.vorgabe }; }
  for (const q of [...EQ_KOPF_PARAMETER, ...EQ_DYN_KOPF]) t[q.name] = { name: q.name, label: q.label, min: q.min, max: q.max, log: false, einheit: q.einheit, vorgabe: q.vorgabe };
  return t;
}
// strand 13 slice 5 (plan D11), changed 2026-12-02: what the LINEAR switch says. A linear stage is a STATIC EQ in both modes: no dynamic bands, no key, while playing and in the export. Linear phase is a render property: while playing the stage
// is the plain EQ (0 ms of extra latency); the export renders it as a 4096-tap FIR filter (no phase shift, the render compensates its 2048 samples).
export const EQ_LINEAR_TITEL = 'LINEAR: static EQ, linear phase in the render, 0 ms extra live. The dynamic bands and the key are off in both modes, so playback and export have the same tone. While playing, the stage is the normal EQ (no extra latency); '
  + 'the export renders it as a linear-phase FIR filter (no phase shift); an export that has to run in real time (plugin stage) keeps the normal EQ. The render accuracy below about 60 Hz is limited by the filter resolution (11.7 Hz steps), so use it for tone shaping, not for deep low cuts.';
export const EQ_LINEAR_ZEILE = 'LINEAR: static EQ, linear phase in the render, 0 ms extra live';
const LOKAL_MS = 800;   // a value the hand just set is shown for this long, before the project echoes it
const RADIUS = 9, KLICK_PX = 3;

/** The header readout: the stage's deepest dynamic change as a gain ("dyn -3.2 dB"), or "dyn -" without a fresh reading. */
export const eqDynText = (gr) => (endlich(gr) ? `dyn ${(-gr).toFixed(1)} dB` : 'dyn -');

/** The EQ face into `host`. quelle = {get(name), gesperrt?(name), set(name, v) -> Promise<boolean>|void, ende?(), gr?(jetzt) -> dB|null, an: {get(), set(b)},
 *  griff(m, werte {name: value}, einschalten) -> Promise<boolean>|void, waehleBand?(m), band?() -> m, schluessel?() -> boolean (the stage has a key: the key note falls away),
 *  spectrum?: {step(now) -> {pre, post: [[hz, db]] | null, note, changed}, close()} (face/stage_spectrum.js: the samples in front of and behind the stage),
 *  linear?: {get() -> boolean, set(b) -> Promise<boolean>|void} (strand 13 slice 5: the LINEAR switch; without it the face has none), beiLinear?(an) (called when the switch state changes)}. Returns {aktualisiere(), live(jetzt), zerstoere()}; live is one frame: true when the readout or the moving curve changed.
 *  The curve and the handle follow the hand while it drags (the values the hand sets are shown at once); a write the project refuses gives the handle back. */
export function baueEqFace(host, quelle) {
  const d = host.ownerDocument ?? globalThis.document;
  const mk = (tag, klasse) => { const e = d.createElement(tag); e.setAttribute('class', klasse); return e; };
  const wurzel = mk('div', 'fa-eq');
  const anzeigeHost = mk('div', 'fa-eq-anzeige'), reiter = mk('div', 'fa-eq-reiter'), platten = mk('div', 'fa-eq-platten'), bandHost = mk('div', 'fa-eq-band'), wahlHost = mk('div', 'fa-eq-wahl'), stufeHost = mk('div', 'fa-eq-stufe');
  reiter.setAttribute('role', 'tablist'); reiter.setAttribute('aria-label', 'EQ bands');
  const linKnopf = mk('button', 'fa-eq-linear chip chip-schalter'), linZeile = mk('div', 'fa-eq-linear-zeile');
  linKnopf.type = 'button'; linKnopf.textContent = 'LINEAR'; linKnopf.title = EQ_LINEAR_TITEL; linKnopf.setAttribute('aria-pressed', 'false');
  linZeile.textContent = EQ_LINEAR_ZEILE; linZeile.hidden = true;
  linKnopf.hidden = !quelle.linear;
  const dynHost = mk('div', 'fa-eq-dyn'), dynKopf = mk('span', 'fa-marke fa-eq-dyn-kopf'), dynNotiz = mk('span', 'fa-eq-dyn-notiz'), dynPlatte = mk('div', 'fa-eq-dyn-platte');
  dynKopf.textContent = 'DYNAMIC'; dynNotiz.textContent = EQ_DYN_HINWEIS;
  dynHost.append(dynKopf, dynPlatte, dynNotiz);
  platten.append(bandHost, wahlHost, stufeHost);
  reiter.append(linKnopf);
  wurzel.append(anzeigeHost, reiter, linZeile, platten, dynHost);
  host.append(wurzel);
  const jetzt = () => globalThis.performance?.now?.() ?? Date.now();

  // what the hand has set and the project has not echoed yet: {name: {v, t}} for knobs, `zug` for a running handle drag
  const lokal = new Map();
  let zug = null;   // {m, werte: {name: v}}
  let linLokal = null;   // {v, t}: the LINEAR switch the hand just set, shown before the project echoes it
  const linear = () => {
    if (!quelle.linear) return false;
    if (linLokal && jetzt() - linLokal.t < LOKAL_MS) return linLokal.v;
    return quelle.linear.get() === true;
  };
  let gewaehlt = Math.min(EQ_BAENDER, Math.max(1, quelle.band?.() ?? 1));
  const wert = (n) => {
    if (zug && n in zug.werte) return zug.werte[n];
    const l = lokal.get(n);
    if (l && jetzt() - l.t < LOKAL_MS) return l.v;
    return quelle.get(n);
  };
  const alleWerte = () => {
    const w = {};
    for (const n of ['out', 'propq', ...EQ_DYN_KOPF.map((q) => q.name)]) w[n] = wert(n);
    for (let m = 1; m <= EQ_BAENDER; m++) for (const q of EQ_BAND_PARAMETER) w[eqBandName(m, q.name)] = wert(eqBandName(m, q.name));
    for (let m = 1; m <= EQ_BAENDER; m++) for (const q of EQ_DYN_PARAMETER) w[eqDynName(m, q.name)] = wert(eqDynName(m, q.name));
    return w;
  };

  // ---- the display
  const ds = baueAnzeige(anzeigeHost, { breite: 720, hoehe: 320, rand: 30, x: EQ_ACHSEN.x, y: EQ_ACHSEN.y, gitterX: [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000],
    gitterY: [-24, -18, -12, -6, 0, 6, 12, 18, 24], titelX: 'FREQUENCY Hz', titelY: 'GAIN dB', label: 'Response of the EQ' });
  // the measured spectrum behind everything: its own level scale over the height of the display, not the gain axis
  const spectrumPath = quelle.spectrum ? ds.pfad('fa-eq-spectrum', []) : null;
  const prePath = quelle.spectrum ? ds.pfad('fa-eq-spectrum-pre', []) : null;
  const spectrumNote = quelle.spectrum ? ds.text('fa-marke fa-eq-spectrum-note', 21, -22.5, '', 'start') : null;
  const spectrumY = (db) => ds.wertY(ds.innen.y1 - ((Math.min(SPEKTRUM_MAX_DB, Math.max(SPEKTRUM_MIN_DB, db)) - SPEKTRUM_MIN_DB) / (SPEKTRUM_MAX_DB - SPEKTRUM_MIN_DB)) * (ds.innen.y1 - ds.innen.y0));
  ds.linieH('fa-eq-null', 0);
  const seitePfad = ds.pfad('fa-eq-seite', []);
  const kurvePfad = ds.pfad('fa-eq-kurve', []);
  const bewegtPfad = ds.pfad('fa-eq-bewegt', []);   // the moving curve: only while the stage reports a dynamic change
  const hinweis = ds.text('fa-marke fa-eq-hinweis', 12, 27, 'TARGET RESPONSE (the filter follows it within 0.5 dB)', 'start');
  // the header: the title (Cypher EQ, Cypher EQ Pro with a dynamic band) and the stage's dynamic readout, drawn into the display (no extra row)
  const titelEl = ds.text('fa-marke fa-eq-titel', 21000, 27, 'Cypher EQ', 'end'), dynEl = ds.text('fa-marke fa-eq-dyn-gr', 21000, 22, 'dyn -', 'end');
  const griffe = [];
  for (let m = 1; m <= EQ_BAENDER; m++) {
    const ring = ds.punkt('fa-griff', 1000, 0, RADIUS), nr = ds.text('fa-griff-nr', 1000, 0, String(m), 'middle');
    ring.dataset.band = String(m);
    ring.setAttribute('role', 'slider'); ring.setAttribute('aria-label', `EQ band ${m}`);
    griffe.push({ ring, nr });
  }
  const setzeGriff = (m, werte) => {
    const g = griffe[m - 1], l = eqGriffLage(werte, m), an = eqBandWerte(werte, m).an;
    const cx = ds.px(l.freq), cy = ds.py(l.db);
    g.ring.setAttribute('cx', cx.toFixed(1)); g.ring.setAttribute('cy', cy.toFixed(1));
    g.nr.setAttribute('x', cx.toFixed(1)); g.nr.setAttribute('y', (cy + 3.2).toFixed(1));
    g.ring.classList.toggle('aus', !an); g.nr.classList.toggle('aus', !an);
    g.ring.classList.toggle('sel', m === gewaehlt); g.nr.classList.toggle('sel', m === gewaehlt);
    g.ring.setAttribute('aria-valuetext', `${Math.round(l.freq)} Hz${l.gainFrei ? `, ${l.db.toFixed(1)} dB` : ''}${an ? '' : ', off'}`);
  };
  let grStand = null;   // the stage's last fresh reading (dB, positive = cut) or null
  const bewegt = (w) => grStand !== null && !linear() && Array.from({ length: EQ_BAENDER }, (_, i) => eqBandWerte(w, i + 1)).some((b) => b.an && b.dyn > 0 && eqDynMoeglich(b.typ) && eqDynDelta(grStand, b.bereich) !== 0);
  const zeichne = () => {
    const w = alleWerte();
    ds.setzePfad(kurvePfad, eqKurve(w, 'mitte'));
    ds.setzePfad(bewegtPfad, bewegt(w) ? eqKurve(w, 'mitte', 256, grStand) : []);
    titelEl.textContent = eqTitel(w);
    zeigeDyn(w);
    zeigeLinear();
    const seite = Array.from({ length: EQ_BAENDER }, (_, i) => eqBandWerte(w, i + 1)).some((b) => b.an && b.platz !== 0);
    seitePfad.setAttribute('class', `fa-eq-seite${seite ? '' : ' fa-eq-leer'}`);
    ds.setzePfad(seitePfad, seite ? eqKurve(w, 'seite') : []);
    for (let m = 1; m <= EQ_BAENDER; m++) setzeGriff(m, w);
  };
  // the selected handle lies on top. Only a change of the selection moves elements: moving the element under a pressed pointer would end its drag
  const nachOben = (m) => ds.svg.append(griffe[m - 1].ring, griffe[m - 1].nr);

  // ---- dragging a handle
  let plattenBand = null, bandPlatte = null, stufePlatte = null;
  let schreibNr = 0, letzte = null, verweigert = false;   // verweigert: the project refused a write of the running drag, the rest of it is ignored
  for (let m = 1; m <= EQ_BAENDER; m++) {
    const g = griffe[m - 1];
    let start = null;
    g.ring.addEventListener('pointerdown', () => waehle(m));   // before ziehbar's own listener: the selection (and its z-order change) is settled before the capture
    ziehbar(g.ring, {
      beiStart: (p) => {
        verweigert = false;
        const w = alleWerte(), l = eqGriffLage(w, m);
        start = { x: ds.px(l.freq), y: ds.py(l.db), an: eqBandWerte(w, m).an, bewegt: false, sperreF: quelle.gesperrt?.(eqBandName(m, 'freq')) === true, sperreG: quelle.gesperrt?.(eqBandName(m, 'gain')) === true, p };
      },
      beiBewegt: (p, dx, dy) => {
        if (!start || verweigert) return;
        if (!start.bewegt && Math.hypot(dx, dy) < KLICK_PX) return;   // a click selects, it does not write
        start.bewegt = true;
        const w = alleWerte();
        const neu = eqGriffZiehen(w, m, { freq: ds.wertX(start.x + dx), db: ds.wertY(start.y + dy) });
        // a parameter a rack macro drives does not move; the other axis does
        const fn = eqBandName(m, 'freq'), gn = eqBandName(m, 'gain');
        if (start.sperreF) delete neu[fn];
        if (start.sperreG) delete neu[gn];
        if (!Object.keys(neu).length) return;
        zug = { m, werte: neu };
        zeichne(); if (plattenBand === m) bandPlatte?.aktualisiere();
        const nr = ++schreibNr;
        // a band that was off is switched on by the same batch, in every batch of the drag (a queued batch is replaced by the next one, the switch must not get lost)
        const p2 = Promise.resolve(quelle.griff(m, { ...neu }, !start.an));
        letzte = p2;
        p2.then((ok) => { if (ok === false) { verweigert = true; zurueck(nr); } }, () => { verweigert = true; zurueck(nr); });
      },
      beiEnde: () => {
        const war = start?.bewegt; start = null;
        if (!war) return;
        const nr = schreibNr;
        // the hand lets go: the project's value is the truth again once the last write is answered (the echo may take a moment)
        Promise.resolve(letzte).catch(() => {}).finally(() => {
          if (zug && schreibNr === nr) {
            for (const [n, v] of Object.entries(zug.werte)) lokal.set(n, { v, t: jetzt() });
            zug = null;
            zeichne(); bandPlatte?.aktualisiere();
          }
        });
      },
    });
  }
  // a write was refused (or failed): everything the hand set but the project did not take goes back to the project's values
  const zurueck = () => { zug = null; lokal.clear(); linLokal = null; zeichne(); bandPlatte?.aktualisiere(); stufePlatte?.aktualisiere(); dynPlatte2?.aktualisiere(); };

  // ---- the band tabs and the plates
  const tabs = [];
  for (let m = 1; m <= EQ_BAENDER; m++) {
    const b = mk('button', 'fa-eq-tab chip');
    b.type = 'button'; b.textContent = String(m); b.setAttribute('role', 'tab'); b.setAttribute('aria-label', `EQ band ${m}`);
    b.addEventListener('click', () => waehle(m));
    reiter.append(b); tabs.push(b);
  }
  const adapter = {
    get: (n) => wert(n),
    set: (n, v) => {
      lokal.set(n, { v, t: jetzt() });
      const nr = ++schreibNr;
      Promise.resolve(quelle.set(n, v)).then((ok) => { if (ok === false) zurueck(nr); }, () => zurueck(nr));
      zeichne();
    },
    gesperrt: (n) => quelle.gesperrt?.(n) === true,
    ...(quelle.modKnopf ? { modKnopf: (n) => quelle.modKnopf(n) } : {}),   // strand 6: the ring of a modulated knob, as on the compressor face
    ende: () => quelle.ende?.(),
  };
  // the DYNAMIC row of the selected band: shown for Bell and shelves only, the key note for the two key modes
  let dynBand = null, dynPlatte2 = null;
  const zeigeDyn = (w) => {
    if (dynBand !== gewaehlt) baueDynPlatte();
    const b = eqBandWerte(w, gewaehlt);
    const sicht = eqDynMoeglich(b.typ);
    dynHost.hidden = !sicht; dynHost.classList.toggle('fa-eq-dyn-aus', !sicht);
    dynNotiz.hidden = !(sicht && eqDynHinweisSichtbar(b.dyn, quelle.schluessel?.() === true));
  };
  // the LINEAR switch and what it takes away: a linear stage is a static EQ in both modes (the core ignores d<m>/* and the key while playing too), so the dynamic row is dimmed and inert, the line under the tabs says what it does
  let linStand = null;
  const zeigeLinear = () => {
    const an = linear();
    linKnopf.setAttribute('aria-pressed', String(an)); linKnopf.classList.toggle('an', an);
    linZeile.hidden = !an;
    dynHost.classList.toggle('fa-eq-dyn-gesperrt', an);
    dynHost.setAttribute('aria-disabled', String(an));
    if (an !== linStand) { linStand = an; quelle.beiLinear?.(an); }
  };
  linKnopf.addEventListener('click', () => {
    if (!quelle.linear) return;
    const neu = !linear();
    linLokal = { v: neu, t: jetzt() };
    const nr = ++schreibNr;
    // the answer of the write ends the local hold: the project's value is the truth again (an undo right after must show at once)
    Promise.resolve(quelle.linear.set(neu)).then((ok) => { linLokal = null; if (ok === false) zurueck(nr); else zeichne(); }, () => { linLokal = null; zurueck(nr); });
    zeichne();
  });
  const baueDynPlatte = () => {
    dynPlatte2?.zerstoere?.();
    dynBand = gewaehlt;
    const m = gewaehlt, n = (x) => eqDynName(m, x);
    dynPlatte2 = baueReglerPlatte(dynPlatte, { titel: '', akzent: 'orange', dokument: d, parameter: parameterTabelle(m), adapter, abschnitte: [
      { id: 'd1', cols: 1, steuer: [{ param: n('dyn'), typ: 'selector', label: 'Mode', optionen: EQ_DYN_MODI }] },
      { id: 'd2', cols: 4, steuer: [{ param: n('schwelle'), typ: 'knob', label: 'Threshold' }, { param: n('bereich'), typ: 'knob', label: 'Range' }, { param: 'dyn_attack', typ: 'knob', label: 'Attack' }, { param: 'dyn_release', typ: 'knob', label: 'Release' }] },
    ] });
  };
  const baueBandPlatte = () => {
    bandPlatte?.zerstoere?.();
    const m = gewaehlt, n = (x) => eqBandName(m, x);
    plattenBand = m;
    const gemeinsam = { titel: '', akzent: 'orange', dokument: d, parameter: parameterTabelle(m), adapter };
    const knoepfe = baueReglerPlatte(bandHost, { ...gemeinsam, abschnitte: [
      { id: 'r1', cols: 3, steuer: [{ param: n('freq'), typ: 'knob', label: 'Frequency' }, { param: n('gain'), typ: 'knob', label: 'Gain' }, { param: n('q'), typ: 'knob', label: 'Q' }] },
      { id: 'r2', cols: 1, steuer: [{ param: n('an'), typ: 'switch', label: `Band ${m} on` }] },
    ] });
    const wahl = baueReglerPlatte(wahlHost, { ...gemeinsam, abschnitte: [
      { id: 'w1', cols: 1, steuer: [{ param: n('typ'), typ: 'selector', label: 'Type', optionen: EQ_TYPEN }] },
      { id: 'w2', cols: 2, steuer: [{ param: n('steil'), typ: 'selector', label: 'Slope dB/oct', optionen: EQ_STEIL.map((t) => t.split(' ')[0]) }, { param: n('platz'), typ: 'selector', label: 'Placement', optionen: EQ_PLATZ }] },
    ] });
    bandPlatte = { aktualisiere() { knoepfe.aktualisiere(); wahl.aktualisiere(); }, zerstoere() { knoepfe.zerstoere?.(); wahl.zerstoere?.(); } };
  };
  const baueStufePlatte = () => {
    stufePlatte = baueReglerPlatte(stufeHost, {
      titel: '', akzent: 'orange', dokument: d, parameter: parameterTabelle(1), adapter,
      abschnitte: [{ id: 's1', cols: 1, steuer: [{ param: 'out', typ: 'knob', label: 'Output' }, { param: 'propq', typ: 'switch', label: 'Prop. Q' }] }],
    });
  };
  function waehle(m) {
    if (m === gewaehlt && bandPlatte) return;
    gewaehlt = m;
    quelle.waehleBand?.(m);
    baueBandPlatte();
    nachOben(m); zeigeReiter(); zeichne();
    dynPlatte2?.aktualisiere();
  }
  const zeigeReiter = () => {
    const w = alleWerte();
    tabs.forEach((b, i) => {
      b.classList.toggle('sel', i + 1 === gewaehlt); b.classList.toggle('an', i + 1 === gewaehlt); b.setAttribute('aria-selected', String(i + 1 === gewaehlt));
      b.classList.toggle('aus', !eqBandWerte(w, i + 1).an);
    });
  };
  let gedimmt = null;
  const dimme = () => {
    const aus = quelle.an ? quelle.an.get() === false : false;
    if (aus !== gedimmt) { gedimmt = aus; wurzel.classList.toggle('fa-aus', aus); }
  };
  const showSpectrum = (zeit) => {
    if (!spectrumPath) return false;
    const s = quelle.spectrum.step(zeit);
    if (!s.changed) return false;
    const onAxis = (points) => (points ?? []).map(([hz, db]) => [Math.min(EQ_ACHSEN.x.max, Math.max(EQ_ACHSEN.x.min, hz)), spectrumY(db)]);
    const pts = onAxis(s.post), floor = spectrumY(SPEKTRUM_MIN_DB);
    ds.setzePfad(spectrumPath, pts.length ? [[pts[0][0], floor], ...pts, [pts.at(-1)[0], floor]] : []);
    ds.setzePfad(prePath, onAxis(s.pre));
    spectrumNote.textContent = s.note;
    return true;
  };
  // the readout: the stage's reading from /e/ins_gr (a bypassed stage shows none)
  let zuletzt;
  const zeigeGr = (zeit) => {
    grStand = gedimmt || linear() ? null : (quelle.gr?.(zeit) ?? null);   // a linear stage is a static EQ: no dynamic change
    const neu = eqDynText(grStand), anders = neu !== zuletzt;
    if (anders) { zuletzt = neu; dynEl.textContent = neu; zeichne(); }
    return anders;
  };
  baueBandPlatte(); baueStufePlatte(); nachOben(gewaehlt); dimme(); zeigeReiter(); zeichne(); zeigeGr(jetzt());
  return {
    aktualisiere() { bandPlatte?.aktualisiere(); stufePlatte?.aktualisiere(); dynPlatte2?.aktualisiere(); zeigeReiter(); dimme(); zeichne(); zeigeGr(jetzt()); },
    live(zeit = jetzt()) { dimme(); const moved = showSpectrum(zeit); return zeigeGr(zeit) || moved; },
    zerstoere() { quelle.spectrum?.close(); bandPlatte?.zerstoere?.(); stufePlatte?.zerstoere?.(); dynPlatte2?.zerstoere?.(); wurzel.remove?.(); },
  };
}
