// TAKT euclid (spec 3.4): the single source of the generator; the server unroller (project/machine_ausrollen.ts) imports it too.
// Pulses k over n steps, the standard Bjorklund pairing, first pulse on step 0 (E(3,8) = x..x..x., E(5,8) = x.xx.xx.).
// n is the step count of the CELL at its own step (S-FEIN): a bar is 16 steps at 1/16 and 32 at 1/32 (euklidSchritte); the unroller counts the same.
import { zellSchritte } from './schritt_grid.js';

export const EUKLID_OPS = ['or', 'xor', 'and', 'sub'];
export const EUKLID_VORGABE = { p1: 4, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' };

/** Bjorklund: k pulses over n steps, first pulse on step 0. */
export function bjorklund(k, n) {
  if (n <= 0) return [];
  if (k <= 0) return Array.from({ length: n }, () => false);
  if (k >= n) return Array.from({ length: n }, () => true);
  let a = Array.from({ length: k }, () => [1]);
  let b = Array.from({ length: n - k }, () => [0]);
  while (b.length > 1) {
    const m = Math.min(a.length, b.length);
    const paare = [];
    for (let i = 0; i < m; i++) paare.push([...a[i], ...b[i]]);
    const rest = a.length > m ? a.slice(m) : b.slice(m);
    a = paare; b = rest;
  }
  return [...a, ...b].flat().map((x) => x === 1);
}

/** Rotate later by r steps (positive = later), modulo n. */
export function drehe(g, r) {
  const n = g.length, out = Array.from({ length: n }, () => false);
  for (let i = 0; i < n; i++) out[(((i + r) % n) + n) % n] = g[i];
  return out;
}

/** The hit pattern over n steps: generator 1 rotated by r1, generator 2 by r2, both by tro, combined by op (sub = g1 and not g2). */
export function euklidMuster(e, n) {
  const g1 = drehe(drehe(bjorklund(Math.min(e.p1, n), n), e.r1), e.tro);
  const g2 = drehe(drehe(bjorklund(Math.min(e.p2, n), n), e.r2), e.tro);
  return g1.map((x, i) => {
    const y = g2[i];
    switch (e.op) {
      case 'or': return x || y;
      case 'xor': return x !== y;
      case 'and': return x && y;
      default: return x && !y;
    }
  });
}

/** Sorted step indices of the hits. */
export function euklidTreffer(e, n) {
  const out = [];
  euklidMuster(e, n).forEach((an, i) => { if (an) out.push(i); });
  return out;
}

/** The pitch key of the euclid row of a cell: the row that already has `euklid`, else null. */
export function euklidSchluessel(zelle) {
  for (const [key, zeile] of Object.entries(zelle?.zeilen ?? {})) if (zeile?.euklid) return Number(key);
  return null;
}

/** A new cell with the euclid row of pitch `ton` set to `e`, or removed when `e` is null (the `zeilen` entry goes when it becomes empty). */
export function setzeEuklid(zelle, ton, e) {
  const zeilen = { ...(zelle.zeilen ?? {}) };
  const key = String(ton);
  const zeile = { ...(zeilen[key] ?? {}) };
  if (e) zeile.euklid = { ...e }; else delete zeile.euklid;
  if (Object.keys(zeile).length > 0) zeilen[key] = zeile; else delete zeilen[key];
  const neu = { ...zelle, zeilen };
  if (Object.keys(zeilen).length === 0) delete neu.zeilen;
  return neu;
}

/** The steps the generator of a cell spreads over: the cell length in its own steps (the unroller's `Lz / sb`), 2..128; 32 over a bar at 1/32. */
export const euklidSchritte = (zelle) => zellSchritte(zelle, 128);
