// Listener-side analysis of the long-run (plan task 24): finds silent runs and phase jumps in a decoded tone, without keeping the audio.
//
// The long-run plays a constant tone whose period divides the length of the deck loop, so the decoded read-back of the broadcast is one
// continuous sine as long as nothing is lost. `SignalPruefer` takes decoded mono float32 samples as they arrive and reports
//   - `stille`: a run of at least `minStilleBloecke` blocks below `stilleDb` (the studio was away and the sender fed silence, or a dropout),
//   - `sprung`: the tone's phase moved by more than `sprungRad` between two neighbouring blocks (frames of the master were skipped, a
//     ring overrun or a restart of the core), measured against the sample count of the decoded stream, not against the clock.
// The phase is the argument of the correlation of one block with e^(-i w n), n counted from the first sample of the stream, so a stall
// of the byte stream (no data for a while) changes nothing: only content that is missing moves the phase.
export const RATE = 48000;

export class SignalPruefer {
  /** @param {{ hz?: number, block?: number, stilleDb?: number, sprungRad?: number, minStilleBloecke?: number }} [o] */
  constructor(o = {}) {
    this.hz = o.hz ?? 384;
    this.block = o.block ?? 2400;                    // 50 ms
    this.stilleDb = o.stilleDb ?? -70;
    this.sprungRad = o.sprungRad ?? 0.35;
    this.minStille = o.minStilleBloecke ?? 2;        // 100 ms
    this.periode = RATE / this.hz;
    if (!Number.isInteger(this.periode)) throw new Error(`the tone period must be a whole number of samples (${RATE} / ${this.hz})`);
    this.cos = new Float64Array(this.periode);
    this.sin = new Float64Array(this.periode);
    for (let n = 0; n < this.periode; n++) {
      this.cos[n] = Math.cos((2 * Math.PI * n) / this.periode);
      this.sin[n] = Math.sin((2 * Math.PI * n) / this.periode);
    }
    this.puffer = new Float32Array(this.block);
    this.fuell = 0;
    this.gesamt = 0;            // samples handed over so far
    this.bloecke = 0;           // blocks analysed so far
    this.letztePhase = null;    // phase of the last non-silent block; null at the start and after a silent run
    this.stilleBeginn = -1;     // block index where the open silent run began
    this.ereignisse = [];       // { typ, t_s, ... }, t_s = position in the decoded stream
    this.spitzenDb = -200;
  }

  /** @param {Float32Array} samples */
  push(samples) {
    let i = 0;
    while (i < samples.length) {
      const n = Math.min(this.block - this.fuell, samples.length - i);
      this.puffer.set(samples.subarray(i, i + n), this.fuell);
      this.fuell += n;
      this.gesamt += n;
      i += n;
      if (this.fuell === this.block) { this.#block(); this.fuell = 0; }
    }
  }

  #block() {
    const x = this.puffer;
    const start = this.bloecke * this.block;
    let q = 0, re = 0, im = 0;
    for (let n = 0; n < this.block; n++) {
      const v = x[n];
      q += v * v;
      const k = (start + n) % this.periode;
      re += v * this.cos[k];
      im -= v * this.sin[k];
    }
    const db = 10 * Math.log10(q / this.block + 1e-20);
    if (db > this.spitzenDb) this.spitzenDb = db;
    const t = start / RATE;
    if (db < this.stilleDb) {
      if (this.stilleBeginn < 0) this.stilleBeginn = this.bloecke;
      this.letztePhase = null;
    } else {
      this.#stilleSchliessen(this.bloecke);
      const p = Math.atan2(im, re);
      if (this.letztePhase !== null) {
        let d = p - this.letztePhase;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        if (Math.abs(d) > this.sprungRad) this.ereignisse.push({ typ: 'sprung', t_s: t, rad: Math.round(d * 1000) / 1000 });
      }
      this.letztePhase = p;
    }
    this.bloecke += 1;
  }

  #stilleSchliessen(bisBlock) {
    if (this.stilleBeginn < 0) return;
    const laenge = bisBlock - this.stilleBeginn;
    if (laenge >= this.minStille) this.ereignisse.push({ typ: 'stille', t_s: (this.stilleBeginn * this.block) / RATE, dauer_s: (laenge * this.block) / RATE });
    this.stilleBeginn = -1;
  }

  /** Close a silent run that lasts to the end of the data and return all events (a copy). */
  ende() {
    this.#stilleSchliessen(this.bloecke);
    return this.ereignisse.slice();
  }

  zaehle(typ) { return this.ereignisse.filter((e) => e.typ === typ).length; }

  /**
   * The events merged into disturbances: events less than `abstandS` apart belong to one disturbance (a restart of the core is a silent run
   * followed by a few unsettled blocks while the deck starts and loops). Each: { t_s, ende_s, dauer_s, stille_s, spruenge, rad_summe }.
   */
  stoerungen(abstandS = 3) {
    const aus = [];
    for (const e of this.ereignisse.slice().sort((x, y) => x.t_s - y.t_s)) {
      const ende = e.t_s + (e.typ === 'stille' ? e.dauer_s : this.block / RATE);
      const g = aus.at(-1);
      if (g && e.t_s - g.ende_s <= abstandS) {
        g.ende_s = Math.max(g.ende_s, ende);
      } else {
        aus.push({ t_s: e.t_s, ende_s: ende, dauer_s: 0, stille_s: 0, spruenge: 0, rad_summe: 0 });
      }
      const k = aus.at(-1);
      if (e.typ === 'stille') k.stille_s += e.dauer_s; else { k.spruenge += 1; k.rad_summe += e.rad; }
    }
    for (const g of aus) {
      g.dauer_s = Math.round((g.ende_s - g.t_s) * 100) / 100;
      g.stille_s = Math.round(g.stille_s * 100) / 100;
      g.rad_summe = Math.round(wickle(g.rad_summe) * 1000) / 1000;
    }
    return aus;
  }
}

/** An angle wrapped into (-pi, pi]. */
export function wickle(x) {
  let d = x;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

/** The phase step of a tone with `periode` samples per cycle when `frames` frames of the master are skipped (what a listener measures at an overrun). */
export function erwarteterSprung(frames, periode) { return wickle((2 * Math.PI * (frames % periode)) / periode); }

/** The tone of the long-run as stereo float32 bytes: `frames` frames of a sine of `hz` at amplitude `amp`; it restarts its phase every period. */
export function sinusBytes(frames, hz = 384, amp = 0.2) {
  const f = new Float32Array(frames * 2);
  const periode = RATE / hz;
  for (let i = 0; i < frames; i++) { const v = amp * Math.sin((2 * Math.PI * (i % periode)) / periode); f[2 * i] = v; f[2 * i + 1] = v; }
  return Buffer.from(f.buffer);
}

/** Linear regression slope of y over x (units of y per unit of x); 0 for fewer than two points. */
export function steigung(xs, ys) {
  const n = xs.length;
  if (n < 2) return 0;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let zaehler = 0, nenner = 0;
  for (let i = 0; i < n; i++) { zaehler += (xs[i] - mx) * (ys[i] - my); nenner += (xs[i] - mx) ** 2; }
  return nenner === 0 ? 0 : zaehler / nenner;
}

export function median(zahlen) {
  if (zahlen.length === 0) return NaN;
  const s = zahlen.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
