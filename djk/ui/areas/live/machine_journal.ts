// What the machine area tells the set journal (areas/mitschnitt/set_buch.ts) while a set is recorded: every knob value that reaches the sound, the run
// entry of a place when it changes, the content of a machine that goes away, and the knob values and open run at the start. The journal only listens:
// nothing here may break a knob, a launch or a write, so every call to it is guarded.
import type { Projekt, Spur } from '../../project/model.ts';
import type { Lauf } from '../../project/machine_history.ts';
import { RB_VORGABE_NORM7 } from '../../project/rb_mapping.ts';
import { pultPlaceNumbers } from '../../../contract/pult.ts';
import { maschineAm } from './machine_am.ts';
import { artenVon } from '../../project/machine_kind.ts';
import type { PlatzNr } from './machine_arg.ts';
import type { Spiegel } from './machine_run.ts';
import { geraetWerte, LIVE_BEREICH, type WerteKarte } from './machine_values.ts';

/** The part of the set book the machine area writes to; each call does nothing while nothing is recorded. */
export interface SetJournal {
  maschineWert(platz: number, spur: string, nr: number, werte: Record<string, number>, bereich?: string): void;
  maschineLauf(platz: number, lauf: Lauf | null): void;
  vermerke(art: string, felder: Record<string, unknown>): void;
}
export interface MaschinenJournalHost {
  buch(): SetJournal | undefined;
  werte: WerteKarte;
  spiegel(id: string): Spiegel | undefined;
  lauf(platz: PlatzNr): Lauf | null;
  log(o: Record<string, unknown>): void;
}
type Maschine = NonNullable<ReturnType<typeof maschineAm>>;
// a machine of the live container as last seen (references into that stand of the project; a write makes new objects)
type Gesehen = { kennung: string; e: Maschine };

// Which machine stands there: the group, its kind, its tracks and their sounds. Ids are never given out twice (project/model_ids.ts), so another
// machine always differs here; the cells are not compared, a write that changes all of them is an edit.
const kennung = (e: Maschine): string => JSON.stringify([e.g.id, e.m.typ, e.spuren.map((s) => {
  const g = s.geraet as { name?: string; graph?: string; kit?: string } | undefined;
  return [s.id, g?.name ?? null, g?.graph ?? null, g?.kit ?? null];
})]);

export class MaschinenJournal {
  private readonly h: MaschinenJournalHost;
  private readonly gesehen = new Map<PlatzNr, Gesehen>();
  private readonly geraete = new Map<string, Record<string, number>>();   // place|track id -> device values
  private bereit = false;
  constructor(h: MaschinenJournalHost) { this.h = h; }

  private melde(f: (b: SetJournal) => void): void {
    try { const b = this.h.buch(); if (b) f(b); } catch (e) { this.h.log({ typ: 'set_buch_fehler', fehler: (e as Error)?.message ?? String(e) }); }
  }

  wert(bereich: string, platz: number, spur: string, nr: number, werte: Record<string, number>): void {
    this.melde((b) => b.maschineWert(platz, spur, nr, werte, bereich === LIVE_BEREICH ? undefined : bereich));
  }
  lauf(platz: number, lauf: Lauf | null): void { this.melde((b) => b.maschineLauf(platz, lauf)); }

  /** A new stand of the open project. Only the live container counts: a device value that a write changed (box or scene load, undo, a parameter) is a
   *  knob value that now sounds, and a machine that is removed or replaced leaves its notes and kit behind for a later conversion. */
  stand(p: Projekt): void {
    if (!p.live) return;
    try {
      for (const platz of pultPlaceNumbers) this.standVon(p, platz);
      this.bereit = true;
    } catch (e) { this.h.log({ typ: 'set_buch_fehler', fehler: (e as Error)?.message ?? String(e) }); }
  }

  private standVon(p: Projekt, platz: PlatzNr): void {
    const e = maschineAm(p, platz), alt = this.gesehen.get(platz), neu = e ? kennung(e) : null;
    if (alt && (!e || alt.kennung !== neu)) {
      // the whole group and its tracks, with their strips: the converter rebuilds the box as it stood (set to project)
      this.melde((b) => b.vermerke('maschine_inhalt', { platz, gruppe_id: alt.e.g.id, name: alt.e.g.name, maschine: alt.e.m, gruppe: alt.e.g,
        spuren: alt.e.spuren }));
      for (const s of alt.e.spuren) this.geraete.delete(`${platz}|${s.id}`);
    }
    if (!e) { this.gesehen.delete(platz); return; }
    this.gesehen.set(platz, { kennung: neu!, e });
    const rb = artenVon(e.m, e.spuren);
    e.spuren.forEach((s, i) => {
      const key = `${platz}|${s.id}`, war = this.geraete.get(key), ist = geraetWerte(s);
      this.geraete.set(key, ist);
      if (!this.bereit) return;   // the first stand after the start of the server is what the head of a journal tells
      const anders: Record<string, number> = {};
      for (const [k, v] of Object.entries(ist)) if (war?.[k] !== v) anders[k] = v;
      // a value taken back: the knob stands at its default again
      const vorgabe = rb[i] === 'rb' ? RB_VORGABE_NORM7 as Record<string, number> : {};
      for (const k of Object.keys(war ?? {})) if (!(k in ist) && k in vorgabe) anders[k] = vorgabe[k];
      if (Object.keys(anders).length > 0) this.wert(LIVE_BEREICH, platz, s.id, i + 1, anders);
    });
  }

  /** The head of a journal for the machine of `platz`: per track the knob values known now (hand, else the kit of the running cell, else the device)
   *  and the run that is open. */
  kopf(p: Projekt, platz: number): Record<string, unknown> {
    const nr = platz as PlatzNr, e = maschineAm(p, nr);
    if (!e) return {};
    this.standVon(p, nr);
    const rb = artenVon(e.m, e.spuren);
    const spuren = e.spuren.map((s: Spur, i) => {
      const werte = this.h.werte.lies(LIVE_BEREICH, s, rb[i] === 'rb');
      const zelle = this.h.spiegel(s.id)?.zelle ?? 0;
      const kit = !e.m.perform && zelle > 0 ? s.mzellen?.[zelle - 1]?.regler ?? {} : {};
      for (const [k, v] of Object.entries(kit)) if (this.h.werte.live(LIVE_BEREICH, s, k) === undefined) werte[k] = v;
      return { spur: s.id, nr: i + 1, werte };
    });
    const lauf = this.h.lauf(nr);
    return { typ: e.m.typ, gruppe_id: e.g.id, spuren, ...(lauf ? { lauf } : {}) };
  }
}
