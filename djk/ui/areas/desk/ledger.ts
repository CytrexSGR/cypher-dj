// What the dub desk holds: per control row the value from before the first grip and the grips that hold it. A release writes that value again.
//
// The core reports a row a moment after it was written. A second tap inside that moment would read the held value, or a step of the ramp on the way,
// as "from before" and leave the send open for good, so a restored row is remembered for a few seconds: while the reported value lies between the
// old and the held one and no other hand has touched the row, the old value counts. Pure bookkeeping, no I/O: the caller writes the rows it gets back.
export interface Row { pfad: string; wert: number }
interface Held { base: number; holders: Map<string, number> }   // holder -> the value it wants, in the order of the presses
interface Restored { base: number; wert: number; bis: number }

export const MEMORY_MS = 3000;
/** A learned send throw holds here too, under a holder of its own with this prefix: it shares the value from before with the desk's keys, but it
 *  is kept in its own file and never put on again by the desk (the core's pad is what releases it). */
export const THROW_HOLDER = 'throw:';
const desk = (h: Held): boolean => [...h.holders.keys()].some((k) => !k.startsWith(THROW_HOLDER));
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-3;

export class Ledger {
  private readonly held = new Map<string, Held>();
  private readonly restored = new Map<string, Restored>();

  /** The rows to write for a press. `current(path)` is the value the core last reported, `fallback` the value of a row it never reported. */
  press(holder: string, rows: readonly Row[], current: (pfad: string) => number | undefined, fallback: (pfad: string) => number, now: number): Row[] {
    for (const { pfad, wert } of rows) {
      let h = this.held.get(pfad);
      if (!h) {
        h = { base: this.baseOf(pfad, current(pfad), fallback, now), holders: new Map() };
        this.held.set(pfad, h);
      }
      h.holders.set(holder, wert);
    }
    return [...rows];
  }

  private baseOf(pfad: string, seen: number | undefined, fallback: (pfad: string) => number, now: number): number {
    const r = this.restored.get(pfad);
    // anything from the old value to the held one is this grip still on its way: a switching ramp reports its steps
    if (r && now < r.bis && (seen === undefined || (seen >= Math.min(r.base, r.wert) - 1e-3 && seen <= Math.max(r.base, r.wert) + 1e-3))) return r.base;
    this.restored.delete(pfad);
    return seen ?? fallback(pfad);
  }

  /** The rows to write when a holder lets go: the old value of a row nobody holds any more, else what the latest other holder wants. */
  release(holder: string, now: number): Row[] {
    const aus: Row[] = [];
    for (const [pfad, h] of this.held) {
      const had = h.holders.get(holder);
      if (had === undefined) continue;
      h.holders.delete(holder);
      if (h.holders.size === 0) {
        aus.push({ pfad, wert: h.base });
        this.restored.set(pfad, { base: h.base, wert: had, bis: now + MEMORY_MS });
        this.held.delete(pfad);
      } else {
        const next = [...h.holders.values()].at(-1) as number;
        if (!near(next, had)) aus.push({ pfad, wert: next });
      }
    }
    return aus;
  }

  has(pfad: string): boolean { return this.held.has(pfad); }

  /** Another hand has put the row somewhere since the release: what the core reports now is its value. */
  forget(pfad: string): void { this.restored.delete(pfad); }

  /** The value from before the first grip of a held row. */
  base(pfad: string): number | undefined { return this.held.get(pfad)?.base; }

  /** Every row the desk holds with the value it has now (the latest holder's). */
  values(): Row[] { return [...this.held].filter(([, h]) => desk(h)).map(([pfad, h]) => ({ pfad, wert: [...h.holders.values()].at(-1) as number })); }

  /** For the desk's file that survives a restart: path -> value from before and value held. */
  dump(): Record<string, { base: number; wert: number }> {
    return Object.fromEntries([...this.held].filter(([, h]) => desk(h)).map(([pfad, h]) => [pfad, { base: h.base, wert: [...h.holders.values()].at(-1) as number }]));
  }

  /** A row another life of this server held: a grip that comes before it is restored keeps its old value. */
  remember(pfad: string, base: number, wert: number, bis: number): void { this.restored.set(pfad, { base, wert, bis }); }
}
