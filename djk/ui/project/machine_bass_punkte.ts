// Groovebox lowline: the six step lanes of the bass voice and the rule every writer of a bass cell keeps (spec 3.5): a `sprung` point on the start
// of every note in each of the six lanes (the neutral value where nothing is written), none where no note starts. Pure: no project access.

/** The six step lanes of the bass voice: the name in `werte`, the latched knob, the range in the unit of the alias, the neutral value (the default of the
 *  knob) and whether the knob is stepped. Compared with the knob table of lowline_vorgaben.py by a test. A lane position is (value - lo) / (hi - lo). */
export const BASS_BAHNEN: readonly { alias: string; k: number; lo: number; hi: number; neutral: number; ganz: boolean }[] = [
  { alias: 'acc', k: 25, lo: 0, hi: 1, neutral: 0, ganz: false },
  { alias: 'slide', k: 26, lo: 0, hi: 1, neutral: 0, ganz: false },
  { alias: 'penv', k: 27, lo: 0, hi: 9, neutral: 0, ganz: true },
  { alias: 'penvd', k: 28, lo: 1, hi: 9, neutral: 5, ganz: true },
  { alias: 'mod', k: 29, lo: -64, hi: 64, neutral: 0, ganz: true },
  { alias: 'tune', k: 30, lo: -50, hi: 50, neutral: 0, ganz: false },
];

const EPS = 1e-6;
const rund6 = (x: number): number => Math.round(x * 1e6) / 1e6;
/** The neutral value of a lane as a lane position (value - lo) / (hi - lo). */
export const bassNeutral = (b: (typeof BASS_BAHNEN)[number]): number => rund6((b.neutral - b.lo) / (b.hi - b.lo));

type Punkt = { beat: number; wert: number; form?: string };
type Bahn = { ziel: string; punkte: Punkt[] };

/** Brings the six lanes of a bass cell (a plain cell object, its notes already changed) in line with a note diff. Every added note start without a
 *  point gets one with the neutral value; a lane the cell does not have yet is created with a point on every note start. The `sprung` points at the
 *  beats of removed notes go unless another note still starts there (a deleted step takes its points), and a lane that ends up without points goes.
 *  Points of the notes that stay, lanes of other knobs and points of another form are not touched: the lanes are the writer's own data.
 *  A note added after the others therefore never inherits a value of the one before. */
export function gleicheBassBahnenAb(zelle: { noten?: unknown; huellkurven?: unknown }, neu: number[], weg: number[]): void {
  const noten = Array.isArray(zelle.noten) ? (zelle.noten as { beat?: unknown }[]) : [];
  const starts = [...new Set(noten.flatMap((n) => (typeof n.beat === 'number' ? [n.beat] : [])))].sort((a, b) => a - b);
  const huell: Bahn[] = Array.isArray(zelle.huellkurven) ? (zelle.huellkurven as Bahn[]) : [];
  const gleich = (a: number, b: number): boolean => Math.abs(a - b) < EPS;
  const hatStart = (t: number): boolean => starts.some((s) => gleich(s, t));
  const gone = weg.filter((t) => !hatStart(t));
  for (const b of BASS_BAHNEN) {
    const ziel = `geraet.k${b.k}`;
    let bahn = huell.find((h) => h.ziel === ziel);
    if (!bahn && starts.length === 0) continue;
    const voll = !bahn;
    if (!bahn) { bahn = { ziel, punkte: [] }; huell.push(bahn); }
    bahn.punkte = bahn.punkte.filter((q) => q.form !== 'sprung' || !gone.some((t) => gleich(t, q.beat)));
    for (const t of voll ? starts : neu) {
      if (!bahn.punkte.some((q) => gleich(q.beat, t))) bahn.punkte.push({ beat: t, wert: bassNeutral(b), form: 'sprung' });
    }
    bahn.punkte.sort((x, y) => x.beat - y.beat);
  }
  const rest = huell.filter((h) => h.punkte.length > 0);
  if (rest.length > 0) zelle.huellkurven = rest; else delete zelle.huellkurven;
}
