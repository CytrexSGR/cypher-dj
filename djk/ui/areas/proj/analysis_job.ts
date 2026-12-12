// A long analysis run (proj_analyse urteil) as a job that outlives the HTTP request that started it: the run reports progress, a caller waits for it in
// slices (warte) and may cancel it, and a run that nobody has asked about for a long time cancels itself so the output lock does not stay taken.
// One job at a time (the analysis holds the output lock anyway); the last finished job stays readable until the next one starts.
import { AusgabeFehler } from './output_controls.ts';

export type AuftragZustand = 'laeuft' | 'fertig' | 'abgebrochen' | 'fehler';

/** What a running job reports and listens to. */
export interface AuftragHandle {
  /** Set when the job was cancelled (by a caller or as an orphan). */
  readonly signal: AbortSignal;
  /** How many parts the job has (renders to do). */
  gesamt(n: number): void;
  /** One part is done. */
  teilFertig(name: string): void;
}

export interface AuftragStand {
  auftrag_id: number;
  art: string;
  zustand: AuftragZustand;
  gesamt: number;
  fertig: number;
  /** The parts that are done, in the order they finished (the last 40). */
  fertig_teile: string[];
  laeuft_s: number;
  /** Seconds since a caller last asked about the job. */
  still_s: number;
  /** Why a cancelled job ended: 'caller' or 'verwaist' (orphaned). */
  grund?: string;
}

interface Auftrag<T> {
  id: number; art: string; start: number; zuletzt: number; ende: number | null; zustand: AuftragZustand; gesamt: number; fertig: string[]; grund?: string;
  ctl: AbortController; wartende: number; ergebnis?: T; fehler?: unknown; fertigP: Promise<void>;
}

export interface AuftragOptionen {
  /** A running job nobody has asked about for this long is cancelled (Vorgabe 20 min). */
  verwaistMs?: number;
  /** How often the orphan check looks (Vorgabe: a tenth of verwaistMs, at most 30 s). */
  pruefMs?: number;
  jetzt?: () => number;
}
export const VERWAIST_MS = 20 * 60_000;

export class AnalyseAuftraege<T> {
  private aktuell: Auftrag<T> | null = null;
  private zaehler = 0;
  private uhr: NodeJS.Timeout | null = null;
  private readonly verwaistMs: number;
  private readonly pruefMs: number;
  private readonly jetzt: () => number;
  constructor(o: AuftragOptionen = {}) {
    this.verwaistMs = o.verwaistMs ?? VERWAIST_MS;
    this.pruefMs = o.pruefMs ?? Math.max(10, Math.min(30_000, Math.floor(this.verwaistMs / 10)));
    this.jetzt = o.jetzt ?? Date.now;
  }

  /** Starts a job. Refuses (beschaeftigt) while another one runs. */
  starte(art: string, lauf: (h: AuftragHandle) => Promise<T>): AuftragStand {
    const alt = this.aktuell;
    if (alt && alt.zustand === 'laeuft') {
      throw new AusgabeFehler('beschaeftigt',
        `an analysis is running (auftrag_id ${alt.id}); wait for it with that auftrag_id or cancel it with abbrechen: true`);
    }
    const ctl = new AbortController();
    const t = this.jetzt();
    const a: Auftrag<T> = { id: ++this.zaehler, art, start: t, zuletzt: t, ende: null, zustand: 'laeuft', gesamt: 0, fertig: [], ctl, wartende: 0,
      fertigP: Promise.resolve() };
    const h: AuftragHandle = { signal: ctl.signal, gesamt: (n) => { a.gesamt = n; }, teilFertig: (name) => { a.fertig.push(name); } };
    this.aktuell = a;
    // the job body runs in the next microtask turn of this promise chain: a synchronous throw of `lauf` is a failed job, not a throw out of starte
    a.fertigP = Promise.resolve().then(() => lauf(h)).then((r) => { a.ergebnis = r; a.zustand = 'fertig'; }, (e) => {
      a.fehler = e;
      a.zustand = ctl.signal.aborted ? 'abgebrochen' : 'fehler';
    }).finally(() => { a.ende = this.jetzt(); this.stoppeUhr(); });
    this.starteUhr();
    return this.stand(a);
  }

  private stand(a: Auftrag<T>): AuftragStand {
    const t = this.jetzt();
    return { auftrag_id: a.id, art: a.art, zustand: a.zustand, gesamt: a.gesamt, fertig: a.fertig.length, fertig_teile: a.fertig.slice(-40),
      laeuft_s: Math.round(((a.ende ?? t) - a.start) / 100) / 10, still_s: Math.round((t - a.zuletzt) / 1000), ...(a.grund ? { grund: a.grund } : {}) };
  }

  /** Whether a job runs. Not a contact: asking this never keeps an orphan alive. */
  laeuft(): boolean { return this.aktuell?.zustand === 'laeuft'; }

  /** The state of the job `id` (the current one when absent), or null when there is none or `id` is not it. Counts as contact. */
  lies(id?: number): AuftragStand | null {
    const a = this.aktuell;
    if (!a || (id !== undefined && a.id !== id)) return null;
    a.zuletzt = this.jetzt();
    return this.stand(a);
  }

  /** Waits until the job `id` ended or `ms` passed (undefined: until it ended). Returns the state and, for a finished job, its result; a failed or
   *  cancelled job throws its error. null: there is no such job. While a caller waits the job counts as asked about. */
  async warte(id: number | undefined, ms: number | undefined): Promise<{ stand: AuftragStand; ergebnis?: T } | null> {
    const a = this.aktuell;
    if (!a || (id !== undefined && a.id !== id)) return null;
    a.zuletzt = this.jetzt();
    a.wartende++;
    let timer: NodeJS.Timeout | undefined;
    try {
      if (a.zustand === 'laeuft') {
        await (ms === undefined ? a.fertigP : Promise.race([a.fertigP, new Promise<void>((ok) => { timer = setTimeout(ok, Math.max(0, ms)); })]));
      }
    } finally { if (timer) clearTimeout(timer); a.wartende--; a.zuletzt = this.jetzt(); }
    if (a.zustand === 'laeuft') return { stand: this.stand(a) };
    if (a.zustand === 'abgebrochen') {
      throw new AusgabeFehler('abgebrochen',
        a.grund === 'verwaist' ? 'the analysis was cancelled because nobody asked about it for a long time; the lock is free'
        : 'the analysis was cancelled; the lock is free');
    }
    if (a.zustand !== 'fertig') throw a.fehler;
    return { stand: this.stand(a), ergebnis: a.ergebnis };
  }

  /** Cancels the running job. Returns its state, or null when nothing runs (a finished job is not touched). */
  breche(wer: 'caller' | 'verwaist' = 'caller'): AuftragStand | null {
    const a = this.aktuell;
    if (!a || a.zustand !== 'laeuft') return null;
    a.grund = wer;
    a.ctl.abort();
    return this.stand(a);
  }

  /** Server shutdown: cancels a running job and forgets the timer. */
  schliesse(): void { this.breche('caller'); this.stoppeUhr(); }

  /** For tests: resolves when the current job has ended (never throws). */
  async ende(): Promise<void> { await this.aktuell?.fertigP; }

  private starteUhr(): void {
    this.stoppeUhr();
    this.uhr = setInterval(() => {
      const a = this.aktuell;
      if (a && a.zustand === 'laeuft' && a.wartende === 0 && this.jetzt() - a.zuletzt > this.verwaistMs) this.breche('verwaist');
    }, this.pruefMs);
    this.uhr.unref();
  }
  private stoppeUhr(): void { if (this.uhr) { clearInterval(this.uhr); this.uhr = null; } }
}
