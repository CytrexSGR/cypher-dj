// Runs async jobs with at most `grenze` in flight at once, results in the order of the jobs. The first failure stops the start of further jobs, calls
// `beiFehler` once (a caller aborts the jobs already running with it), waits until every running job has ended and then throws that first error, so
// nothing is still using the caller's files when it cleans up.
export async function mitGrenze<T>(jobs: ReadonlyArray<() => Promise<T>>, grenze: number, beiFehler?: () => void): Promise<T[]> {
  const ergebnis: T[] = new Array(jobs.length);
  let naechster = 0, fehler: { e: unknown } | null = null;
  const arbeiter = async (): Promise<void> => {
    while (!fehler && naechster < jobs.length) {
      const i = naechster++;
      try { ergebnis[i] = await jobs[i](); } catch (e) {
        if (!fehler) { fehler = { e }; try { beiFehler?.(); } catch { /* the first error is the one to report */ } }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(Math.floor(grenze), jobs.length)) }, arbeiter));
  if (fehler) throw (fehler as { e: unknown }).e;
  return ergebnis;
}
