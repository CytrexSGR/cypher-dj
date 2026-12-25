// Controller write-back for project tracks: a value a controller put on the core row spur/<slot>/bk/<k> reaches the project as ONE geraet_param_setzen
// per knob once it has rested (400 ms), label "Controller", as Andreas' own change (undoable). The same holds for a rack macro row rack/<slot>/m<n>:
// the value reaches the strip that carries the rack on that slot as ONE rack_makro (a lane on rack.m<n> of that strip wins and is never overwritten).
//
// Origin: the kern event /e/regler carries `halter` (INTERFACES 5.7: frei | mensch | plan:<id> | <source>). `mensch` is set ONLY by the stellwerk's hand
// path (a controller grip through a mapping table, hand.cpp hand_anwenden); everything the page server writes goes out as /k/teil with the holder
// `andreas` or `cypher` (core_path.ts teile), and a /k/teil on a row the hand holds is refused (regler_beim_menschen) and sends no value event.
// The arrangement is a sink of the row, never a source: a playback rebuild and a lane emit no /e/regler for the row (arr_output.cpp
// bk_ueber_*); a clip envelope on a cell mirrors the value it applies as /e/regler with halter `huelle` (S1b K2, display only, never `mensch`), and spur_bk rows are not stored in the state file, so a kern restart restores none. The session's own mixer return path (session.ts
// rueckweg) relies on the same field. So: only events with halter `mensch` are taken, and only when the value differs from the one seen before
// (a touch without a move repeats the value) and from the project's value (an echo of what the project holds).
//
// A machine track (a track of a groove machine, S4) is written like a housing knob, not as a project value: the hand value goes out as /k/arr/geraet_wert with the live
// map and the event (BereichKontext.maschine.schreibeHand, the route of POST /maschine/live) and holds until the next start of a cell that names the knob in its kit
// (the core ends the written row spur/<n>/bk/<k> then; core change bk_ueber_frei, so the core must be restarted together with this server). The kit of a cell is NOT written: the
// page may edit another cell than the one that plays (pin, edit pattern), and only the page knows that. A cell envelope of the cell the track plays or waits for
// (huellkurven of the mzellen) locks the knob like a lane of a project track.
// A knob that a lane or a clip envelope of its track drives is never written back (the lane wins in the core; the stored value would not sound).
// The hand holds the row for 32 beats after the last grip and the core refuses a /k/teil on it, so before the write the hold is released with
// /k/hand/frei (source andreas, only that row); the controller's next grip takes it again.
import type { BereichKontext } from '../../http/router.ts';
import { REV_JETZT } from '../proj/session_helpers.ts';
import { alleRacks } from '../../project/model_ids.ts';
import { BK_KNOPF_VORGABE, bkSpuren, BK_LIVE_SLOTS, type Projekt } from '../../project/model.ts';

export const RUHE_MS = 400;
const ZEILE = /^spur\/([1-9][0-9]?)\/bk\/([1-9][0-9]?)$/;   // the slot range itself is BK_LIVE_SLOTS (spurDerZeile)
const RACK_ZEILE = /^rack\/([1-9][0-9]?)\/m([1-4])$/;
const EPS = 1e-6;

export interface ZurueckZugang {
  offen(): { slug?: string; projekt: Projekt } | null;
  aendern(d: Record<string, unknown>, quelle: 'andreas' | 'cypher', slug?: string): Promise<unknown>;
}

/** The track (id) of a core row spur/<slot>/bk/<k> in the project, or null (no such bk track, slot beyond the live rows). */
export function spurDerZeile(p: Projekt, slot: number): { id: string; spur: Projekt['spuren'][number] } | null {
  const s = bkSpuren(p)[slot - 1];   // the core numbers the tracks of the playback: a parked track has no slot
  return s && slot <= BK_LIVE_SLOTS ? { id: s.id, spur: s } : null;
}

/** True when a lane, a clip envelope or (machine track) an envelope of a cell drives the knob. `zelle` (1..16): only that cell counts (the one a machine track plays or waits
 *  for; 0 = it plays nothing, so no cell leads); absent: every cell of the track counts. A cell envelope without points leads nothing (as the housing shows it). */
export function laneTreibt(spur: Projekt['spuren'][number], param: string, zelle?: number): boolean {
  const ziel = `geraet.${param}`;
  if ((spur.automation ?? []).some((l) => (l.ziel as unknown) === ziel)) return true;
  if ((spur.clips ?? []).some((c) => ((c as { huellkurven?: { ziel: string }[] }).huellkurven ?? []).some((h) => h.ziel === ziel))) return true;
  const zellen = zelle === undefined ? spur.mzellen ?? [] : zelle > 0 ? [spur.mzellen?.[zelle - 1] ?? null] : [];
  return zellen.some((z) => (z?.huellkurven ?? []).some((h) => h.ziel === ziel && (h.punkte?.length ?? 0) > 0));
}

/** True when a lane of the strip drives rack macro `nr` (1..4). */
export function rackLaneTreibt(strang: { automation?: { ziel: unknown }[] }, nr: number): boolean {
  return (strang.automation ?? []).some((l) => (l.ziel as unknown) === `rack.m${nr}`);
}

export class ReglerZurueck {
  private readonly ctx: BereichKontext;
  private readonly zugang: ZurueckZugang;
  private readonly ruheMs: number;
  private readonly letzt = new Map<string, number>();                       // path -> last value seen in any /e/regler event
  private readonly wartend = new Map<string, { wert: number; timer: NodeJS.Timeout }>();
  private readonly schreibend = new Map<string, number>();                          // rows whose write-back is in flight
  private kette: Promise<unknown> = Promise.resolve();

  constructor(ctx: BereichKontext, zugang: ZurueckZugang, ruheMs = RUHE_MS) { this.ctx = ctx; this.zugang = zugang; this.ruheMs = ruheMs; }

  ereignis(f: Record<string, unknown>): void {
    const pfad = f.pfad, wert = f.wert;
    if (typeof pfad !== 'string' || typeof wert !== 'number' || !Number.isFinite(wert)) return;
    const m = ZEILE.exec(pfad);
    if (m ? Number(m[2]) > 64 : !RACK_ZEILE.test(pfad)) return;
    const vorher = this.letzt.get(pfad);
    this.letzt.set(pfad, wert);
    if (f.halter !== 'mensch') return;                                        // the page, a plan, a release: never a controller grip
    if (vorher !== undefined && Math.abs(vorher - wert) < EPS) return;        // a touch without a move, a repeated report
    const alt = this.wartend.get(pfad);
    if (alt) clearTimeout(alt.timer);
    this.griff(pfad, wert);
    this.zeigeHand(pfad, wert);
    const timer = setTimeout(() => {
      this.wartend.delete(pfad);
      this.schreibend.set(pfad, (this.schreibend.get(pfad) ?? 0) + 1);
      this.kette = this.kette.then(() => this.schreibe(pfad, wert)).finally(() => { const n = (this.schreibend.get(pfad) ?? 1) - 1; if (n > 0) this.schreibend.set(pfad, n); else this.schreibend.delete(pfad); this.vergissHand(pfad); }).catch((e) => this.ctx.log({ typ: 'controller_zurueck_fehler', pfad, fehler: (e as Error).message }));
    }, this.ruheMs);
    timer.unref();
    this.wartend.set(pfad, { wert, timer });
  }

  /** True while a controller value for the row waits for its write-back (a grip that has not rested yet, or one being written). */
  wartet(pfad: string): boolean { return this.wartend.has(pfad) || this.schreibend.has(pfad); }

  /** Forget a waiting value (the project was closed or replaced). */
  verwirf(): void { for (const [pfad, w] of this.wartend) { clearTimeout(w.timer); this.vergissHand(pfad); } this.wartend.clear(); }

  // A machine knob shows the grip while it moves: the row sounds at once in the core, but the live map (what the page shows and the learn list reads) only learns the value
  // when the grip rests. Without this the full view and the learn list stand still for the whole grip and then jump.
  private handZiel(pfad: string): { mw: NonNullable<BereichKontext['maschine']>; id: string; param: string } | null {
    const m = ZEILE.exec(pfad), mw = this.ctx.maschine, o = this.zugang.offen();
    if (!m || !mw || !o) return null;
    const z = spurDerZeile(o.projekt, Number(m[1]));
    if (!z || !mw.istMaschinenSpur(z.id)) return null;
    const param = `k${Number(m[2])}`;
    return laneTreibt(z.spur, param, mw.bearbeiteteZelle(z.id)) ? null : { mw, id: z.id, param };
  }
  // a machine knob is his from the first move, also one a lane leads: what Cypher moves there ends now, not when the grip rests
  private griff(pfad: string, wert: number): void {
    const m = ZEILE.exec(pfad), mw = this.ctx.maschine, o = this.zugang.offen();
    const z = m && mw && o ? spurDerZeile(o.projekt, Number(m[1])) : null;
    if (m && mw && z && mw.istMaschinenSpur(z.id)) mw.griff?.(z.id, `k${Number(m[2])}`, wert);
  }
  private zeigeHand(pfad: string, wert: number): void { const h = this.handZiel(pfad); if (h) h.mw.zeigeHand(h.id, h.param, Math.min(1, Math.max(0, wert))); }
  private vergissHand(pfad: string): void { const h = this.handZiel(pfad); if (h) h.mw.vergissHand(h.id, h.param); }

  private async schreibe(pfad: string, wert: number): Promise<void> {
    if (RACK_ZEILE.test(pfad)) return this.schreibeRack(pfad, wert);
    const m = ZEILE.exec(pfad);
    const o = this.zugang.offen();
    if (!m || !o) return;
    const z = spurDerZeile(o.projekt, Number(m[1]));
    if (!z) return;
    const param = `k${Number(m[2])}`;
    const mw = this.ctx.maschine?.istMaschinenSpur(z.id) ? this.ctx.maschine : null;
    if (laneTreibt(z.spur, param, mw?.bearbeiteteZelle(z.id))) return;
    const w = Math.min(1, Math.max(0, wert));
    if (mw) return this.schreibeMaschine(mw, pfad, o, z, param, w);
    const ist = (z.spur.geraet as { parameter?: Record<string, number> } | undefined)?.parameter?.[param] ?? BK_KNOPF_VORGABE;
    if (Math.abs(ist - w) < EPS) return;
    const id = this.ctx.sende('/k/hand/frei', { quelle: 'andreas', pfade: pfad });
    await this.ctx.warteQuittung(id);
    const jetzt = this.zugang.offen();
    if (!jetzt || jetzt.slug !== o.slug) return;                               // the project was closed or replaced meanwhile
    const p = jetzt.projekt;                                                   // it may have changed while the hold was released: look again
    const z2 = spurDerZeile(p, Number(m[1]));
    if (!z2 || z2.id !== z.id || laneTreibt(z2.spur, param)) return;
    // REV_JETZT: a change that runs ahead of this one in the queue must not drop the knob. The slug: an OPEN that runs ahead must not receive it
    // (two projects name their tracks alike)
    await this.zugang.aendern({ rev: REV_JETZT, label: 'Controller', befehle: [{ befehl: 'geraet_param_setzen', spur_id: z.id, param, wert: w }] }, 'andreas', o.slug);
  }

  // A machine track: the hand value only; no geraet_param_setzen (the project value of a machine knob is the device value, the sound is the live map).
  private async schreibeMaschine(mw: NonNullable<BereichKontext['maschine']>, pfad: string, o: { slug?: string; projekt: Projekt }, z: { id: string }, param: string, w: number): Promise<void> {
    const ist = mw.klingenderWert(z.id, param, true) ?? BK_KNOPF_VORGABE;   // what sounds, not what the moving grip showed
    if (Math.abs(ist - w) < EPS) return;                                       // an echo of what sounds
    const id = this.ctx.sende('/k/hand/frei', { quelle: 'andreas', pfade: pfad });
    await this.ctx.warteQuittung(id);
    const jetzt = this.zugang.offen();
    if (!jetzt || jetzt.slug !== o.slug) return;                               // the project was closed or replaced meanwhile
    const z2 = spurDerZeile(jetzt.projekt, Number(ZEILE.exec(pfad)?.[1]));
    if (!z2 || z2.id !== z.id || !mw.istMaschinenSpur(z.id) || laneTreibt(z2.spur, param, mw.bearbeiteteZelle(z.id))) return;
    await mw.schreibeHand(z.id, param, w);
  }

  private async schreibeRack(pfad: string, wert: number): Promise<void> {
    const m = RACK_ZEILE.exec(pfad);
    const o = this.zugang.offen();
    if (!m || !o) return;
    const slot = Number(m[1]), nr = Number(m[2]);
    const x = alleRacks(o.projekt).find((r) => r.rack.slot === slot);
    if (!x || rackLaneTreibt(x.strang, nr)) return;
    const w = Math.min(1, Math.max(0, wert));
    if (Math.abs((x.rack.werte[nr - 1] ?? 0) - w) < EPS) return;
    const id = this.ctx.sende('/k/hand/frei', { quelle: 'andreas', pfade: pfad });
    await this.ctx.warteQuittung(id);
    const jetzt = this.zugang.offen();
    if (!jetzt || jetzt.slug !== o.slug) return;                               // the project was closed or replaced meanwhile
    const p = jetzt.projekt;                                                   // it may have changed while the hold was released: look again
    const x2 = alleRacks(p).find((r) => r.rack.slot === slot);
    if (!x2 || x2.strangId !== x.strangId || rackLaneTreibt(x2.strang, nr)) return;
    await this.zugang.aendern({ rev: REV_JETZT, label: 'Controller', befehle: [{ befehl: 'rack_makro', strang_id: x.strangId, nr, wert: w }] }, 'andreas', o.slug);
  }
}
