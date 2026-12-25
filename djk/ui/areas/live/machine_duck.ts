// DUCK follows the tempo the core runs at (INTERFACES 20.42). The project holds the release for its own tempo (project/machine_room.ts); the
// tempo fader of the mixer, a scene or a deck move the core tempo without a project write. So this sends the release rows of the live machines to
// the core when the two differ, without a write, a revision or an undo step.
import { alleInserts, type Projekt } from '../../project/model.ts';
import { duckReleaseMs } from '../../project/machine_room.ts';

/** How long a changed project has to have reached the core before its release rows are overruled. */
export const DUCK_SETTLE_MS = 500;

export interface DuckTempoHost {
  projekt(): Projekt | undefined;
  bpm(): number | null;
  beat(): number | null;
  jetzt(): number;
  sende(adresse: string, felder: Record<string, unknown>): unknown;
}

export class DuckTempo {
  private seen: Projekt | undefined;
  private since = 0;
  private sent = 0;   // the release the core holds (ms)

  private readonly h: DuckTempoHost;
  constructor(h: DuckTempoHost) { this.h = h; }

  /** A new core: it gets the rows of the project again. */
  forget(): void { this.seen = undefined; }

  /** On every clock word of the core. */
  tick(): void {
    const p = this.h.projekt(), bpm = this.h.bpm();
    if (!p?.live || bpm === null || !(bpm > 0)) return;
    if (p !== this.seen) { this.seen = p; this.since = this.h.jetzt(); this.sent = duckReleaseMs(p.tempo_bpm); }
    const want = duckReleaseMs(bpm);
    if (want === this.sent || this.h.jetzt() - this.since < DUCK_SETTLE_MS) return;
    this.sent = want;
    for (const { insert } of alleInserts(p)) {
      if (insert.duck !== 'sync') continue;
      this.h.sende('/k/teil', { quelle: 'andreas', plan: '', teil: 0, pfad: `ins/komp/${insert.slot}/release`, ab_beat: this.h.beat() ?? 0,
        dauer_beats: 0, nach: want, form: 0, politik: 1, gruppe: '', hoerschein: '' });
    }
  }
}
