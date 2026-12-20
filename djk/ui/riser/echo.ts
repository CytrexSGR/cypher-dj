// Riser-Sampler, Reverse Echo taps (spec behaviour 1 and 2). Pure: no program, no file.
// Copy k (1 = nearest the word) of the slice starts k * spacing before the word with gain ((n + 1 - k) / n)^2 and is cut at the word onset,
// the same result as forward taps on the reversed slice, reversed back.

/** Constant-power gains (left, right) of a pan position -1 (left) .. 1 (right). */
function schwenk(pan: number): [number, number] {
  const w = (pan + 1) * Math.PI / 4;
  return [Math.cos(w), Math.sin(w)];
}

/**
 * The echo swell of `slice` (interleaved stereo): `n` copies, `abstandFrames` apart, `n * abstandFrames` frames long, the word onset at its end.
 * Copies overlap and sum when the slice is longer than the spacing. Ping-pong pans copy k to (-1)^(k+1) * (k - 1) / (n - 1): odd right, even left,
 * centred at the word, widest far back.
 */
export function echoSwell(slice: Float32Array, n: number, abstandFrames: number, pingpong: boolean): Float32Array {
  const laenge = n * abstandFrames, aus = new Float32Array(2 * laenge), frames = slice.length / 2;
  for (let k = 1; k <= n; k++) {
    const start = (n - k) * abstandFrames, g = ((n + 1 - k) / n) ** 2;
    const [gl, gr] = pingpong && n > 1 ? schwenk((k % 2 === 1 ? 1 : -1) * (k - 1) / (n - 1)) : [1, 1];
    const kopie = Math.min(frames, laenge - start);                  // cut at the word onset (the end of the buffer)
    for (let i = 0; i < kopie; i++) {
      aus[2 * (start + i)] += slice[2 * i] * g * gl;
      aus[2 * (start + i) + 1] += slice[2 * i + 1] * g * gr;
    }
  }
  return aus;
}
