// WHO MAY WRITE A CONTROL, AND WHAT A RELEASE WRITES BACK: the one rule of the page server for the writers that are neither POST /regler
// (areas/live/controls.ts, which marks his knob the same way) nor the project (areas/proj/core_path.ts).
//
//  - His gesture (a desk or throw key pressed or let go, the morph fader, the XY pad) is a GRIP: source andreas, /k/teil field 12 `hand`, so a ramp of
//    cypher on the row ends instead of refusing him (core sort_in.cpp); politik 1, so a late part runs instead of being dropped; and a row a
//    hardware knob holds is let free first (the core refuses a part on it for 32 beats).
//  - The page server putting a value on again by itself (after a restart) is no grip: a ramp of cypher there goes on.
//  - The agent is never a grip and never frees his hand.
//  - Held keys (desk and send throws together) share ONE ledger: a release writes the value from before the FIRST grip once nobody holds the row,
//    else what the latest other holder wants.
//  - Every part gets a beat of its own, a hair after the one asked for: two sets on a row at the same beat overlap and the core refuses the second.
import { Ledger, type Row } from './areas/desk/ledger.ts';
import { HAND_GRIP } from './areas/proj/core_path.ts';

/** Sends one command to the core and returns its id (BereichKontext.sende). */
export type RowSender = (address: '/k/hand/frei' | '/k/teil', fields: Record<string, unknown>) => number;
export interface RowWrite {
  beat?: number;                     // 0: at once
  grip?: boolean;                    // false: the server's own tidying up
  quelle?: 'andreas' | 'cypher';
  plan?: string;
}

export class HandRows {
  readonly ledger = new Ledger();   // the desk's keys and the send throws (areas/lernziele/send_throw.ts)
  readonly holder = new Map<string, string>();   // row -> who the core last said holds it (fed by the desk from /e/regler and /e/halter)
  private parts = 0;

  /** Writes the rows at once (or at `beat`) and returns the ids of the parts. */
  write(send: RowSender, rows: readonly Row[], { beat = 0, grip = true, quelle = 'andreas', plan = '' }: RowWrite = {}): number[] {
    if (rows.length === 0) return [];
    const hand = quelle === 'andreas';
    const held = hand ? rows.filter((r) => this.holder.get(r.pfad) === 'mensch').map((r) => r.pfad) : [];
    if (held.length) send('/k/hand/frei', { quelle, pfade: held.join(',') });
    return rows.map((r) => {
      this.parts = this.parts % 100_000 + 1;
      return send('/k/teil', { quelle, plan, teil: 0, pfad: r.pfad, ab_beat: beat + this.parts * 1e-9, dauer_beats: 0, nach: r.wert,
        form: 0, politik: 1, gruppe: '', hoerschein: hand && grip ? HAND_GRIP : '' });
    });
  }
}
