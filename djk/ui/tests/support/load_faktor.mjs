// Load factor of the machine for tests with hard absolute time limits: the time of a fixed reference workload (min of 3 runs) against the
// time the same workload takes on an idle machine. A limit written for an idle machine is multiplied by it, so a loaded CI runner
// (16 test processes, one starved core) moves the measurement and the limit alike. The factor never drops below 1.
const LEER_MS = 33;   // measured on an idle core, 100000 objects: build, Map, lookup, sort
const referenz = () => {
  const a = Array.from({ length: 100000 }, (_, i) => ({ id: `n${i}`, w: i % 97 }));
  const m = new Map(a.map((x) => [x.id, x])); let s = 0;
  for (const x of a) s += m.get(x.id).w;
  a.sort((x, y) => y.w - x.w);
  return s;
};
export function lastFaktor() {
  let best = Infinity;
  for (let k = 0; k < 3; k++) { const t0 = performance.now(); referenz(); best = Math.min(best, performance.now() - t0); }
  return Math.max(1, best / LEER_MS);
}
