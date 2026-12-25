// A track that comes into a playing machine joins the play. The core holds a launch per track: a track that was added to a free box, or brought back by
// UNDO, has none, and a track of any machine whose pattern was empty at the launch was stopped there; without this its first step stays silent until the
// next PLAY. Joining is the same /k/arr/zelle_start the launches send, on the next pass start of its own cell counted from the run of the others, so it
// comes in on time and in phase. Only a pattern that plays (or waits to play) counts, and a machine that stands or is stopping stays quiet.
// `changed` is told every stand of the open project, `tick` every clock report (the core may not have loaded the new track yet: then it is sent again).
import { MASCHINEN_ZELLEN, type Projekt } from '../../project/model.ts';
import { pultPlaceNumbers } from '../../../contract/pult.ts';
import { einheitPass, maschineAm } from './machine_am.ts';
import { naechsterStart } from './machine_chain.ts';
import type { Spiegel } from './machine_run.ts';
import { LOOP_VORLAUF_MS } from './loopdeck_bar.ts';
import type { PlatzNr, Quelle } from './machine_notes.ts';

export interface JoinHost {
  projekt(): Projekt | undefined;
  spiegel: Map<string, Spiegel>;
  beatJetzt(): number | null;
  bpm(): number | null;
  jetzt(): number;
  quelle(): Quelle;
  sende(adresse: string, felder: Record<string, unknown>): number;
  quittung(id: number): Promise<number>;                                       // throws on a refusal
  kit(platz: PlatzNr, nr: number, muster: number, ab_beat: number): void;     // the kit rule of a launched cell
}

const DEADLINE_MS = 10000;   // a core that refuses for longer does not take it
type Due = { platz: PlatzNr; slots: Set<number>; quelle: Quelle; until: number; busy: boolean };
type Seen = { box: string; tracks: Map<string, boolean[]> };

export class MachineJoin {
  private readonly seen = new Map<PlatzNr, Seen>();
  private readonly due = new Map<string, Due>();
  private readonly h: JoinHost;
  constructor(h: JoinHost) { this.h = h; }

  forget(): void { this.due.clear(); }

  /** Which tracks of a machine have a cell they did not have before (a new or restored track: every cell it has). */
  changed(p: Projekt, slug: string): void {
    for (const platz of pultPlaceNumbers) {
      const e = maschineAm(p, platz);
      if (!e) { this.seen.delete(platz); continue; }
      const box = `${slug}/${e.g.id}`, before = this.seen.get(platz);
      const tracks = new Map(e.spuren.map((s) => [s.id, Array.from({ length: MASCHINEN_ZELLEN }, (_, i) => (s.mzellen?.[i] ?? null) !== null)]));
      this.seen.set(platz, { box, tracks });
      if (before?.box !== box) continue;   // a machine that was just made or loaded starts with PLAY
      for (const [id, filled] of tracks) {
        const was = before.tracks.get(id);
        if (!was) this.h.spiegel.delete(id);   // what the core said about it before it went is history
        const slots = filled.flatMap((full, i) => (full && !was?.[i] ? [i + 1] : []));
        if (slots.length === 0) continue;
        this.due.set(id, { platz, slots: new Set([...this.due.get(id)?.slots ?? [], ...slots]), quelle: this.h.quelle(), until: this.h.jetzt() + DEADLINE_MS,
          busy: false });
      }
    }
  }

  tick(): void {
    if (this.due.size === 0) return;
    const p = this.h.projekt(), beat = this.h.beatJetzt(), bpm = this.h.bpm(), jetzt = this.h.jetzt();
    if (!p || beat === null || bpm === null) return;
    for (const [id, d] of this.due) {
      if (d.busy) continue;
      const e = maschineAm(p, d.platz), nr = (e?.spuren.findIndex((s) => s.id === id) ?? -1) + 1, s = e?.spuren[nr - 1];
      const own = this.h.spiegel.get(id);
      if (!e || !s || jetzt > d.until || (own && (own.zelle > 0 || own.wartend > 0))) { this.due.delete(id); continue; }
      const others = e.spuren.filter((x) => x.id !== id).flatMap((x) => this.h.spiegel.get(x.id) ?? []);
      const waiting = others.find((x) => x.wartend > 0 && d.slots.has(x.wartend));
      const running = others.find((x) => x.zelle > 0 && x.wartend < 0 && d.slots.has(x.zelle));
      const muster = waiting?.wartend ?? running?.zelle;
      const pass = muster === undefined ? null : einheitPass(e.m, s, muster);
      if (muster === undefined || pass === null || !(pass > 0) || !s.mzellen?.[muster - 1]) { this.due.delete(id); continue; }
      const ab = waiting ? waiting.wartend_ab
        : naechsterStart({ ab_beat: running!.ab_beat, durchlaeufe: 0, passBeats: pass, beatJetzt: beat, vorlaufBeats: LOOP_VORLAUF_MS * bpm / 60000 });
      d.busy = true;
      const sent = this.h.sende('/k/arr/zelle_start', { quelle: d.quelle, spur: id, zelle: muster, ab_beat: ab, versatz_beats: 0 });
      this.h.quittung(sent).then(() => {
        this.due.delete(id);
        this.h.kit(d.platz, nr, muster, ab);
      }, () => { d.busy = false; });
    }
  }
}
