// Synthetic audio -> envelope ring records, the way the kern does it in spirit: six band-pass filters (the six bands of INTERFACES 6.2),
// RMS per 48-sample window (1 kHz record rate at 48 kHz). The filters are RBJ band-passes, so the skirts are gentle; tests keep wide margins.
export const FS = 48000;
export const BAND_HZ = [[30, 90], [90, 250], [250, 800], [800, 2000], [2000, 6000], [6000, 16000]];

function bandpass(lo, hi) {
  const f0 = Math.sqrt(lo * hi), q = f0 / (hi - lo), w = 2 * Math.PI * f0 / FS, al = Math.sin(w) / (2 * q), c = Math.cos(w);
  const a0 = 1 + al;
  return { b0: al / a0, b1: 0, b2: -al / a0, a1: -2 * c / a0, a2: (1 - al) / a0 };
}
// two cascaded sections per band: steeper skirts, closer to a real filter bank
function filtere(x, lo, hi) {
  let y = x;
  for (let pass = 0; pass < 2; ++pass) {
    const f = bandpass(lo, hi), o = new Float32Array(y.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < y.length; ++i) {
      const v = f.b0 * y[i] + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
      x2 = x1; x1 = y[i]; y2 = y1; y1 = v; o[i] = v;
    }
    y = o;
  }
  return y;
}

// sig: Float32Array at 48 kHz. bpm: tempo of the master clock; beat0: master beat of the first record. Returns Satz[] (one per ms).
export function huellkurve(sig, { bpm = 120, beat0 = 0 } = {}) {
  const n = Math.floor(sig.length / 48);
  const baender = BAND_HZ.map(([lo, hi]) => filtere(sig, lo, hi));
  const aus = [];
  for (let i = 0; i < n; ++i) {
    const band = baender.map((b) => { let s = 0; for (let k = i * 48; k < (i + 1) * 48; ++k) s += b[k] * b[k]; return Math.sqrt(s / 48); });
    let spitze = 0;
    for (let k = i * 48; k < (i + 1) * 48; ++k) spitze = Math.max(spitze, Math.abs(sig[k]));
    aus.push({ sample: i * 48, beat: beat0 + (i / 1000) * bpm / 60, quell: NaN, band, k: 0, spitze });
  }
  return aus;
}

// Building blocks (all mono, amplitude a). A deterministic noise source keeps the tests reproducible.
export const sek = (s) => new Float32Array(Math.round(s * FS));
export function sinus(s, hz, a) { const x = sek(s); for (let i = 0; i < x.length; ++i) x[i] = a * Math.sin(2 * Math.PI * hz * i / FS); return x; }
export function saege(s, hz, a) { const x = sek(s); for (let i = 0; i < x.length; ++i) x[i] = a * (2 * ((hz * i / FS) % 1) - 1); return x; }
export function rauschen(s, a, seed = 1) { const x = sek(s); let r = seed >>> 0; for (let i = 0; i < x.length; ++i) { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; x[i] = a * ((r / 2 ** 31) - 1); } return x; }
export const mische = (...q) => { const x = new Float32Array(Math.max(...q.map((v) => v.length))); for (const v of q) for (let i = 0; i < v.length; ++i) x[i] += v[i]; return x; };
// short decaying hits at every `periode` seconds (a click-like tone burst of `hz`, decay `tau` s)
export function treffer(s, periode, hz, a, tau = 0.04, phase = 0) {
  const x = sek(s);
  for (let t0 = phase; t0 < s; t0 += periode) {
    const i0 = Math.round(t0 * FS);
    for (let i = 0; i + i0 < x.length && i < FS * tau * 6; ++i) x[i0 + i] += a * Math.exp(-i / FS / tau) * Math.sin(2 * Math.PI * hz * i / FS);
  }
  return x;
}
