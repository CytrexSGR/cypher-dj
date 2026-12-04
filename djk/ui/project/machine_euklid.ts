// Groove machines S3: Euclidean rows (spec 3.4). Pure functions; no project access.
// bjorklund(k, n): pulses k over n steps, the standard Bjorklund pairing, first pulse on step 0 (E(3,8) = x..x..x., E(5,8) = x.xx.xx.).
import type { Euklid } from './model.ts';

export function bjorklund(k: number, n: number): boolean[] {
  if (n <= 0) return [];
  if (k <= 0) return Array.from({ length: n }, () => false);
  if (k >= n) return Array.from({ length: n }, () => true);
  let a: number[][] = Array.from({ length: k }, () => [1]);
  let b: number[][] = Array.from({ length: n - k }, () => [0]);
  while (b.length > 1) {
    const m = Math.min(a.length, b.length);
    const paare: number[][] = [];
    for (let i = 0; i < m; i++) paare.push([...a[i], ...b[i]]);
    const rest = a.length > m ? a.slice(m) : b.slice(m);
    a = paare; b = rest;
  }
  return [...a, ...b].flat().map((x) => x === 1);
}

/** rotate later by r steps (positive = later), modulo n */
export function drehe(g: readonly boolean[], r: number): boolean[] {
  const n = g.length, out = Array.from({ length: n }, () => false);
  if (n === 0) return out;
  for (let i = 0; i < n; i++) out[(((i + r) % n) + n) % n] = g[i];
  return out;
}

/** The hit pattern of an euclid row over n steps: generator 1 rotated by r1, generator 2 by r2, both by tro, combined by op (sub = g1 and not g2). */
export function euklidMuster(e: Euklid, n: number): boolean[] {
  const g1 = drehe(drehe(bjorklund(Math.min(e.p1, n), n), e.r1), e.tro);
  const g2 = drehe(drehe(bjorklund(Math.min(e.p2, n), n), e.r2), e.tro);
  return g1.map((x, i) => {
    const y = g2[i];
    switch (e.op) {
      case 'or': return x || y;
      case 'xor': return x !== y;
      case 'and': return x && y;
      default: return x && !y;   // sub
    }
  });
}
