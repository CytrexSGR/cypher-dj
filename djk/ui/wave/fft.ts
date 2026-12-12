// Wave edit core, extended: a small radix-2 FFT for the spectral view (design docs/wave-editor-design.md §6.2, §9: no FFT library in the server).
// In place on separate real and imaginary arrays; `n` is a power of two. Twiddle tables are built once per size.

const tabellen = new Map<number, { cos: Float64Array; sin: Float64Array; rev: Uint32Array }>();

function tabelle(n: number): { cos: Float64Array; sin: Float64Array; rev: Uint32Array } {
  let t = tabellen.get(n);
  if (t) return t;
  if (n < 2 || (n & (n - 1)) !== 0) throw new RangeError(`fft: n must be a power of two, got ${n}`);
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), rev = new Uint32Array(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = -Math.sin(2 * Math.PI * i / n); }
  const bits = Math.log2(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r; }
  t = { cos, sin, rev };
  tabellen.set(n, t);
  return t;
}

/** Forward FFT (e^{-i...}), in place. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length, t = tabelle(n);
  for (let i = 0; i < n; i++) {
    const j = t.rev[i];
    if (j > i) { const a = re[i]; re[i] = re[j]; re[j] = a; const b = im[i]; im[i] = im[j]; im[j] = b; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, schritt = n / len;
    for (let start = 0; start < n; start += len) {
      for (let k = 0; k < half; k++) {
        const wr = t.cos[k * schritt], wi = t.sin[k * schritt];
        const a = start + k, b = a + half;
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

/** Hann window of n points (periodic). */
export function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n);
  return w;
}
