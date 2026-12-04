// The nearest names to a wrong name: for a refusal that says "did you mean ...". Pure, no state.
// A candidate counts when it contains the wrong name or is contained in it (von_beat -> beat),
// else by edit distance (at most a third of the longer name, rounded up).
function abstand(a: string, b: string): number {
  const d: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const alt = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = alt;
    }
  }
  return d[b.length];
}

export function aehnlicheNamen(falsch: string, kandidaten: readonly string[], max = 3): string[] {
  const f = falsch.toLowerCase();
  const bewertet: { n: string; w: number }[] = [];
  for (const n of kandidaten) {
    const k = n.toLowerCase();
    if (k === f) continue;
    if (f.length >= 3 && k.length >= 3 && (k.includes(f) || f.includes(k))) { bewertet.push({ n, w: 0 }); continue; }
    const ab = abstand(f, k);
    if (ab <= Math.max(1, Math.ceil(Math.max(f.length, k.length) / 3))) bewertet.push({ n, w: ab });
  }
  return bewertet.sort((x, y) => x.w - y.w || x.n.localeCompare(y.n)).slice(0, max).map((x) => x.n);
}
