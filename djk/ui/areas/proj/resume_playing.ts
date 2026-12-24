// What played when the core died, started again on the new one. A core restart keeps decks, knobs and graphs, but no launched cell (groove
// machines, loop decks) and no running transport (SEQ decks): without this they stay silent until somebody presses PLAY again.
import type { Quelle } from './core_path.ts';
import type { ProjSitzung } from './session.ts';
import type { Offen } from './session_helpers.ts';
import { takteProLive } from '../../project/taktart_live.ts';

interface Cell { cell: number; ab_beat: number; versatz: number }
export interface Lost { cells: Map<string, Cell>; running: boolean }

export class PlayMemory {
  private generation: number | null = null;
  private readonly cells = new Map<string, Cell>();   // track id -> the cell that sounds or waits for its start
  private running = false;
  private lost: Lost | null = null;   // until the restore sends it: stops and new launches take from it, a second restart adds to it

  get current(): number | null { return this.generation; }

  take(adresse: string, f: Record<string, unknown>): void {
    if (adresse === '/zustand/zelle') {
      const id = String(f.spur), zelle = Number(f.zelle), wartend = Number(f.wartend);
      if (wartend >= 0 || zelle > 0) this.lost?.cells.delete(id);   // the new core has its own order for this track (a controller's STOP is wartend 0)
      if (wartend > 0) this.cells.set(id, { cell: wartend, ab_beat: Number(f.wartend_ab), versatz: 0 });
      else if (wartend === 0 || !(zelle > 0)) this.cells.delete(id);
      else this.cells.set(id, { cell: zelle, ab_beat: Number(f.ab_beat), versatz: Number(f.versatz_beats) });
      return;
    }
    if (adresse === '/zustand/arr') {
      this.running = Number(f.status) === 1 || Number(f.status) === 2;
      if (this.running && this.lost) this.lost.running = false;   // somebody started the transport already
      return;
    }
    if (adresse !== '/k/willkommen' && adresse !== '/e/neustart') return;
    const g = Number(f.generation), alt = this.generation;
    this.generation = g;
    if (alt === null || g === alt) return;
    // a higher generation continues the set; a lower one is the braked start of a crash loop, which discards it on purpose
    this.lost = g > alt ? { cells: new Map([...(this.lost?.cells ?? []), ...this.cells]), running: this.running || this.lost?.running === true } : null;
    this.cells.clear(); this.running = false;
  }

  /** A start or stop this server orders. It outranks what a restart silenced, also while the new core does not answer yet. */
  sent(adresse: string, f: Record<string, unknown>): void {
    if (adresse === '/k/arr/zelle_start' || adresse === '/k/arr/zelle_stopp') {
      this.cells.delete(String(f.spur)); this.lost?.cells.delete(String(f.spur));
    } else if (adresse === '/k/arr/start' || adresse === '/k/arr/stopp') {
      this.running = false;
      if (this.lost) this.lost.running = false;
    }
  }

  /** What the restarts silenced, once. Null when a restart newer than `seen` has arrived: the restore queued for that one takes it. */
  claim(seen: number | null): Lost | null {
    if (seen !== this.generation) return null;
    const l = this.lost; this.lost = null; return l;
  }

  /** What the restore has just sent counts as playing until the core says otherwise: a restart before that report keeps it. */
  expectCell(id: string, cell: Cell): void { this.cells.set(id, cell); }
  expectTransport(): void { this.running = true; }
}

/** Starts the lost cells on the next bar, and the transport of the live set (its SEQ decks) if it ran. */
export async function resumePlaying(this: ProjSitzung, o: Offen, lost: Lost, transport: Quelle | null): Promise<Record<string, unknown>> {
  const u = this.lage.uhr, n = takteProLive(o.projekt.taktart), quelle: Quelle = transport ?? 'andreas';
  const out: Record<string, unknown> = {};
  if (u && lost.cells.size) {
    let ab = (Math.floor(u.beat / n + 1e-6) + 1) * n;
    if (ab - u.beat < 0.5) ab += n;
    const sent = [...lost.cells].flatMap(([id, c]) => {
      const s = o.projekt.spuren.find((x) => x.id === id);
      if (!s) return [];
      // a loop goes on in the phase it had; a machine track has no offset
      const z = s.zellen?.[c.cell - 1] as { art?: string; beats?: number } | null | undefined;
      const len = z && z.art === 'loop' ? Number(z.beats) || 0 : 0;
      const versatz = len > 0 ? (((ab - c.ab_beat + c.versatz) % len) + len) % len : 0;
      const num = this.ctx.sende('/k/arr/zelle_start', { quelle: 'andreas', spur: id, zelle: c.cell, ab_beat: ab, versatz_beats: versatz });
      this.playMemory.expectCell(id, { cell: c.cell, ab_beat: ab, versatz });
      return [{ id, num }];
    });
    const answers = await Promise.all(sent.map((x) => this.ctx.warteQuittung(x.num)));
    out.cells = sent.length;
    const refused = sent.flatMap((x, i) => (answers[i]?.status === 6 ? [{ spur: x.id, grund: answers[i]!.grund }] : []));
    if (refused.length) out.refused = refused;
  }
  if (lost.running && o.projekt.live) {
    this.transportQuelle = quelle;
    const started = this.kern.start(0, 2, quelle);
    this.playMemory.expectTransport();
    out.transport = await started;
  }
  return out;
}
