// The static sound parameters of kit.json schema 2 applied to one sound, for the preview (mirror of core kit.h kit_einsatz + kit_voice.h KitLeser):
// window [start, ende), rate 2^(halbton/12) clamped to 1/16..8, Catmull-Rom between the frames (warp_lies: silence outside the file), linear attack and
// release counted in output samples with the shapes (k+1)/(n+1). The preview has no note off: a held sound plays its window and is released at its end.
export type KlangParam = { halbton?: number; start?: number; ende?: number; attack_ms?: number; release_ms?: number };

export const hatKlangParameter = (k: KlangParam): boolean =>
  k.halbton !== undefined || k.start !== undefined || k.ende !== undefined || k.attack_ms !== undefined || k.release_ms !== undefined;

const catmull = (y0: number, y1: number, y2: number, y3: number, x: number): number =>
  Math.fround(y1 + 0.5 * x * (y2 - y0 + x * (2 * y0 - 5 * y1 + 4 * y2 - y3 + x * (3 * (y1 - y2) + y3 - y0))));

/** Interleaved stereo float32 in, the rendered sound out (at most `maxFrames` frames when given). */
export function rendereKlang(d: Float32Array, k: KlangParam, maxFrames = Infinity): Float32Array {
  const n = d.length >> 1;
  const s = Math.min(Math.max(k.start ?? 0, 0), n);
  const e = k.ende !== undefined && k.ende > s && k.ende <= n ? k.ende : n;
  const rate = Math.min(Math.max(2 ** ((k.halbton ?? 0) / 12), 1 / 16), 8);
  const w = e - s;
  let laenge = Math.ceil(w / rate);
  while (laenge > 0 && s + (laenge - 1) * rate >= e) laenge--;
  while (s + laenge * rate < e) laenge++;
  const att = Math.round((k.attack_ms ?? 0) * 48), rel = Math.round((k.release_ms ?? 0) * 48);
  const aus = Math.min(laenge, maxFrames);
  const o = new Float32Array(aus * 2);
  for (let t = 0; t < aus; t++) {
    let g = 1;
    if (rel > 0 && t >= laenge - rel) g = (laenge - t) / (rel + 1);
    if (t < att) g *= (t + 1) / (att + 1);
    const fr = s + t * rate, i1 = Math.floor(fr), x = fr - i1;
    for (let c = 0; c < 2; c++) {
      const y = (i: number): number => (i < 0 || i >= n ? 0 : d[2 * i + c]);
      const v = rate === 1 ? d[2 * (s + t) + c] : catmull(y(i1 - 1), y(i1), y(i1 + 1), y(i1 + 2), x);
      o[2 * t + c] = Math.fround(v * g);
    }
  }
  return o;
}
