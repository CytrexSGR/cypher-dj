// Held send throws: the dub move for a button or pad. A learned key on `modul/throw/<strip>/send/<1-4>` opens that send of a strip while it is held and
// puts it back where it was on release, so one word, one snare or one chord goes into the echo and nothing else. The return behind the send keeps
// ringing by itself. The core knows these as page targets of the prefix `modul/` (mapping.cpp, section 7.2): it runs nothing and reports press
// (wert 1) and release (wert 0) as `/e/seitenziel`; a press and a release are Andreas' grip on the send, written like a desk key (hand_rows.ts).
// A gesture per send: the value before the press is what release restores. A second press while held keeps it (a lost release, two keys on one send).
// A send the agent holds with hold_beats goes back to what it was before the agent's hold, and a controller that is gone lets go what its keys hold.
// A release the core did not carry out is kept, and the next greeting of the core puts the send back.
// What is held is kept in a file: a server that starts again never hears the release of a pad let go while it was down, so it puts the send back once the
// core has told its values, where the send still stands open.
import fs from 'node:fs';
import { schreibeAtomar } from '../../atomar.ts';
import type { HandRows } from '../../hand_rows.ts';
import { Ledger, MEMORY_MS, THROW_HOLDER } from '../desk/ledger.ts';
import { pultPlaceIds, pultContainerPfad, pultPlaceKinds, pultBusse, pultSendNumbers, listPattern } from '../../../contract/pult.ts';

export const THROW_LEVEL_DB = 0;     // a throw is the send fully open
const OFF_DB = -200;                 // a send nothing is known about rests off
const SETTLE_MS = 1500;              // after a start: wait for the values of the core

const PLACE_PATHS: readonly string[] = pultContainerPfad;
const STRIPS: readonly string[] = [...PLACE_PATHS, ...Array.from({ length: pultBusse }, (_, i) => `bus/${i + 1}`)];
/** Every target, strip by strip and send by send: modul/throw/deck/1/send/1 ... modul/throw/bus/4/send/4. */
export const THROW_PATHS: readonly string[] = STRIPS.flatMap((s) => pultSendNumbers.map((n) => `modul/throw/${s}/send/${n}`));
const KNOWN = new Set(THROW_PATHS);
export const THROW_PREFIX = 'modul/throw/';

/** The core row a throw target drives (deck/1/send/3), or null for any other path. */
export function throwTarget(p: unknown): string | null {
  return typeof p === 'string' && KNOWN.has(p) ? p.slice(THROW_PREFIX.length) : null;
}

const FORM = new RegExp(`^(.+)/send/(${listPattern(pultSendNumbers)})$`);
function stripName(strip: string): string {
  const i = PLACE_PATHS.indexOf(strip);
  if (i < 0) return `bus ${strip.split('/')[1]}`;
  return pultPlaceKinds[i] === 'loops' ? 'loop player' : pultPlaceIds[i]!;
}
/** What a person reads for a throw target ("Throw A into send 3 (held)"), or null for any other path. */
export function throwName(p: unknown): string | null {
  const row = throwTarget(p);
  const m = row === null ? null : FORM.exec(row);
  return m ? `Throw ${stripName(m[1]!)} into send ${m[2]} (held)` : null;
}

/** The control table as this module needs it: the last known value of a core row, and a write of it. `grip`: his hand is on it (false when the
 *  server only tidies up). Resolves to whether the core carried the write out. */
export interface ThrowAccess {
  lies(pfad: string): number | undefined;
  setze(pfad: string, nach: number, grip: boolean): Promise<boolean>;
}
export interface ThrowOptions {
  zugang: () => ThrowAccess | undefined;
  log: (zeile: Record<string, unknown>) => void;
  /** Called once per press with whether the send could be opened. */
  fertig?: (ok: boolean) => void;
  /** The file the held throws are kept in; without it they live only as long as this server. */
  datei?: () => string | undefined;
  /** The held keys of his grip (hand_rows.ts), shared with the desk so that both know the value from before; without it the throws keep their own. */
  hand?: HandRows;
  /** The value from before an agent's hold_beats on this row, which the press takes over; undefined when the agent holds nothing there. */
  agentBack?: (row: string) => number | undefined;
  /** Test hook for the settle timer. */
  spaeter?: (f: () => void, ms: number) => void;
}

export class SendThrows {
  private readonly o: ThrowOptions;
  private readonly held = new Map<string, number>();                        // row -> value to restore
  private readonly ledger: Ledger;
  private readonly chain = new Map<string, Promise<void>>();                // writes of one row one after the other
  private readonly left = new Map<string, number>();                        // held by an earlier life of this server: row -> value to restore
  private readonly from = new Map<string, number>();                        // row -> core input of the key holding it (1..8 = midi_ein)
  private inputs = 0;                                                       // the connected mask of /zustand/ein
  constructor(o: ThrowOptions) { this.o = o; this.ledger = o.hand?.ledger ?? new Ledger(); this.load(); }

  /** The core greets this server: close what an earlier life held, as soon as the values are there. */
  willkommen(): void {
    if (this.left.size === 0) return;
    // a key that comes down on such a send before it is closed (a desk key too) finds the old value here
    for (const [row, wert] of this.left) this.ledger.remember(row, wert, THROW_LEVEL_DB, Date.now() + SETTLE_MS + MEMORY_MS);
    const later = this.o.spaeter ?? ((f: () => void, ms: number) => { setTimeout(f, ms).unref(); });
    later(() => { for (const row of this.left.keys()) this.queue(row, () => this.restore(row)); }, SETTLE_MS);
  }

  behandle(ziel: string, wert: number, input = 0): void {
    const row = throwTarget(ziel);
    if (row === null || !Number.isFinite(wert)) return;
    if (wert === 1) this.from.set(row, input); else this.from.delete(row);
    this.queue(row, () => (wert === 1 ? this.press(row) : this.release(row)));
  }

  /** The core's `/zustand/ein`: a controller that is gone releases what its keys hold (input n is bit 7+n of the connected mask). */
  eingaenge(mask: number): void {
    for (const [row, input] of this.from) {
      const bit = input >= 1 ? 1 << (7 + input) : 0;
      if ((this.inputs & bit) === 0 || (mask & bit) !== 0) continue;
      this.from.delete(row);
      this.queue(row, () => this.release(row));
    }
    this.inputs = mask;
  }

  private queue(row: string, f: () => Promise<void>): void {
    const next = (this.chain.get(row) ?? Promise.resolve()).then(f);
    this.chain.set(row, next);
    void next.finally(() => { if (this.chain.get(row) === next) this.chain.delete(row); });
  }

  /** Resolves when every press and release so far has been written (tests). */
  leer(): Promise<void> { return Promise.all([...this.chain.values()]).then(() => undefined); }

  private async press(row: string): Promise<void> {
    const z = this.o.zugang();
    if (!z) return;
    if (!this.held.has(row)) {
      // the first grip on a row names the value from before, desk key or throw (ledger.ts, which also remembers it while the report lags).
      // A send still open since before this server started reports the open value: the kept one counts.
      const agent = this.ledger.has(row) ? undefined : this.o.agentBack?.(row);
      if (agent !== undefined) this.ledger.forget(row);   // known for sure: no older memory of the row counts
      const jetzt = (p: string) => { const v = agent ?? z.lies(p); return v === THROW_LEVEL_DB ? this.left.get(p) ?? v : v; };
      this.ledger.press(THROW_HOLDER + row, [{ pfad: row, wert: THROW_LEVEL_DB }], jetzt, () => OFF_DB, Date.now());
      this.left.delete(row);
      this.held.set(row, this.ledger.base(row)!);
      this.save();
    }
    const ok = await this.write(z, row, THROW_LEVEL_DB);
    this.o.fertig?.(ok);
  }

  private async release(row: string): Promise<void> {
    const z = this.o.zugang();
    const wert = this.held.get(row);
    if (!z || wert === undefined) return;
    this.held.delete(row);
    this.save();
    const [zurueck] = this.ledger.release(THROW_HOLDER + row, Date.now());   // nothing while a desk key still holds the send
    if (zurueck && !(await this.write(z, row, zurueck.wert))) this.keep(row, wert);
  }

  private keep(row: string, wert: number): void {
    this.left.set(row, wert);
    this.save();
  }

  private async restore(row: string): Promise<void> {
    const z = this.o.zugang(), wert = this.left.get(row);
    if (!z || wert === undefined || this.ledger.has(row)) return;   // a key holds it: its release is not this one's to overrule
    this.left.delete(row);
    this.save();
    if (z.lies(row) !== THROW_LEVEL_DB || wert === THROW_LEVEL_DB) return;   // moved since: his value stays
    if (!(await this.write(z, row, wert, false))) this.keep(row, wert);
  }

  private load(): void {
    const file = this.o.datei?.();
    if (!file) return;
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { v?: number; sends?: Record<string, unknown> };
      if (j.v !== 1 || !j.sends) return;
      for (const [row, wert] of Object.entries(j.sends)) if (typeof wert === 'number' && KNOWN.has(THROW_PREFIX + row)) this.left.set(row, wert);
    } catch { /* no file: nothing was held */ }
  }

  private save(): void {
    const file = this.o.datei?.();
    if (!file) return;
    try {
      if (this.held.size === 0 && this.left.size === 0) fs.rmSync(file, { force: true });
      else schreibeAtomar(file, JSON.stringify({ v: 1, sends: Object.fromEntries([...this.left, ...this.held]) }), { endung: 'neu' });
    } catch (e) { this.o.log({ typ: 'throw_file_failed', fehler: (e as Error).message }); }
  }

  private async write(z: ThrowAccess, row: string, wert: number, grip = true): Promise<boolean> {
    try {
      const ok = await z.setze(row, wert, grip);
      if (!ok) this.o.log({ typ: 'throw_refused', pfad: row, wert });
      return ok;
    } catch (e) {
      this.o.log({ typ: 'throw_error', pfad: row, fehler: (e as Error)?.message ?? String(e) });
      return false;
    }
  }
}
