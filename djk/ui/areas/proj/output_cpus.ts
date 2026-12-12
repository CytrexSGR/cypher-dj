// The CPU list of the parallel track renders of proj_analyse (split out of output.ts, which is at its size ceiling).

/** The number of CPUs a taskset list names ("4-7,12-15" or "4-7 12-15" is 8); 0 for a blank or unreadable list. */
export function zaehleCpus(maske: string): number {
  let n = 0;
  for (const t of maske.split(/[\s,]+/).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(t);
    if (!m) return 0;
    const a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2]);
    if (b < a) return 0;
    n += b - a + 1;
  }
  return n;
}
