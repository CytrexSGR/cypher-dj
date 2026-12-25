// Recording takes of machine units (groovebox housing plan 2, task 3; live play-in S2). A take is armed per machine track; notes played into the unit are put
// on the cell that plays through the play-in engine (project/einspiel.ts: raster, strength, swing, `versatz`, latency), kept per (track, slot) and written
// ONCE per pass with one `maschine_noten_setzen`, so one pass is one undo step. A note played after the flush point waits for the flush of the next pass; a
// unit that stops or is relaunched flushes into the slot the notes were played into. A new core generation and a cleared machine end the takes without a
// write; closing the project ends them too. machine.ts keeps the mirror and feeds `tick` on every /uhr and every mirror change.
//
// Live play-in (plan 2026-12-16 live-einspielen, S2):
// - SETTINGS per track (`einspiel`: raster, staerke, swing, vel; `start`; the continuous `klick`): they outlive a take. The defaults (ZELLE, 100, =M, roh, SOFORT)
//   are today's behaviour exactly. A raster the playing cell cannot carry (project/einspiel.ts `tragbar`) is refused when it is set (raster_nicht_tragbar) and
//   falls back to ZELLE for a note that meets such a cell later (another slot, a cell change).
// - LATENCY: the player plays to what he hears, so every note is moved back by `ausgang_vorhalt` of /zustand/rec (the PDC is in it) plus, for a key or a pad of a
//   MIDI device, `midi.versatz_samples` (AufHost.latenz). A note of the screen pad has no device part.
// - START: SOFORT records from the next note; LOOP waits for the next start of a pass of the playing cell; VORZ counts in over /k/live/klick (at least one bar of
//   the project meter) and records from the next pass start after it. A note before the start is played but not recorded.
// - REPL replaces per pass only the range between the first and the last played step (project/machine_recording.ts `flushBefehl`); an empty pass removes nothing.
// - QUANT LETZTE (`nachquantisiere`): the raw events of the newest take (kept per level, at most STUFEN_MAX) are quantised again with the setting now in force and
//   written as ONE level; the passes of that take are merged into it, so one UNDO PASS takes the whole take back.
import type { Projekt, Spur } from '../../project/model.ts';
import type { MaschinenZelle, Note } from '../../project/model_types.ts';
import { artenVon } from '../../project/machine_kind.ts';
import { pultPlaceIds } from '../../../contract/pult.ts';
import { flushBefehl, flushFaellig, inhaltsUnterschied, laengeSchritte, spieleTakeNach, type AufModus, type AufNote, type NoteOhneId } from '../../project/machine_recording.ts';
import {
  durchlaufBeats, EINSPIEL_VORGABE, einspielNote, einzaehlStart, einzaehlZahl, latenzBeats, latenzSamples, naechsterDurchlauf, rasterBeats, tragbar,
  zellSchrittBeats, type EinspielEinstellung, type RohEreignis,
} from '../../project/einspiel.ts';
import { RETRIG_D } from '../../project/machine_ausrollen.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { Spiegel } from './machine_run.ts';
import type { NotenHost, PlatzNr, Quelle } from './machine_notes.ts';

export type StartArt = 'sofort' | 'loop' | 'vorz';
export const START_ARTEN: readonly StartArt[] = ['sofort', 'loop', 'vorz'];
/** Where a played note came from: a key or a pad of a MIDI device (`/e/note`, has the device latency) or the screen pad (`POST /maschine/note`). */
export type NotenQuelle = 'geraet' | 'seite';
/** What the host knows about the latency of the path to the ear: sample rate, tempo, `ausgang_vorhalt`, and the device part (0 for the screen pad). */
export interface Latenz { rate: number; bpm: number; vorhalt_samples: number; versatz_samples: number }

export type AufStand = {
  modus: AufModus; offen: number; schritte: number;
  quant: EinspielEinstellung;                  // the setting in force
  start: StartArt;                             // how the take starts
  ab_beat: number | null;                      // core beat the recording starts at (LOOP, VORZ); null: from the next note
  einzaehl: number | null;                     // the count-in number now (VORZ, whole beats left to ab_beat); null outside the count-in
  pass: number;                                // the pass of the playing cell now, 1-based, counted from the start of the take (0: silent unit or not started)
  geister: { schritt: number; ton: number }[]; // the notes played and not written yet (the written ones are in the cell)
  klick: boolean;                              // the continuous click is on
};
export interface AufHost {
  schreibe: NotenHost['schreibe'];
  maschineDa(p: Projekt, platz: PlatzNr): { spuren: Spur[]; m: { typ: string; swing?: number } };
  projekt(): Projekt | undefined;
  spiegel(spur_id: string): Spiegel | undefined;
  pass(platz: PlatzNr, spur_id: string, slot: number): number | null;   // the length of one pass of that cell in core beats
  beatJetzt(): number | null;
  verteile(f: Record<string, unknown>): void;
  log(o: Record<string, unknown>): void;
  latenz?(quelle: NotenQuelle): Latenz | null;                           // absent or null: no correction
  proTakt?(): number;                                                    // beats per bar of the project meter (2..12); absent: 4
  klick?(a: { an: 0 | 1; ab_beat: number; takte: number }, quelle: Quelle): void;   // /k/live/klick; absent: no click
  beiOffen?(): void;   // the set of tracks that hold an open take changed (S5: the controller area lets go of or takes hold of the keys and the pad map)
}

const STUFEN_MAX = 16;
const EPS = 1e-9;
/** One played note as it was heard: the raw event, the anchor of the cell it was played on and the latency that was in force. Enough to quantise it again. */
type Roh = { ev: RohEreignis; anker: number; swingM?: number; typ?: string; latenz?: { rate: number; bpm: number; vorhalt_samples: number }; fest?: true };   // fest: a roll hit, never quantised again
type Eintrag = { note: AufNote; roh: Roh };
type Offen = { eintrag: Eintrag; anBeat: number; slot: number; pad: boolean; quelle: NotenQuelle };   // pad: put in by a pad hit (/e/pad), not a key: only its own kind of off closes it
/** A unit of a call: the machine place, its 1-based number and the track id. */
export type Einheit = { platz: PlatzNr; nr: number; spur_id: string };
type TorPlan = { art: StartArt; tore: Map<string, { ab: number | null; zaehlt: boolean }>; klick: { an: 1; ab_beat: number; takte: number } | null };
type Gruppe = { ersetzen: boolean; eintraege: Eintrag[] };   // what one flush wrote and the mode it was written in
type Kopie = Omit<Note, 'id'> & { alt: string };   // a removed note with the id it had
// what one flush added (ids) and removed (copies); `lauf` = the take run, `gruppen` = the raw passes (QUANT LETZTE)
type Stufe = { slot: number; hinzu: string[]; entfernt: Kopie[]; lauf: number; gruppen: Gruppe[] };
const ohneAlt = ({ alt: _alt, ...rest }: Kopie): Omit<Note, 'id'> => rest;
const inhalt = (n: Omit<Note, 'id'>): string => JSON.stringify(Object.entries(n).sort(([a], [b]) => (a < b ? -1 : 1)));
// the removed copies that are not back in `noten` already (a project undo or anyone else may have restored them): a note of the cell stands for one copy
const fehlende = (noten: readonly Note[], entfernt: readonly Kopie[]): Kopie[] => {
  const da = new Map<string, number>();
  for (const { id: _id, ...rest } of noten) da.set(inhalt(rest), (da.get(inhalt(rest)) ?? 0) + 1);
  return entfernt.filter((k) => { const key = inhalt(ohneAlt(k)), n = da.get(key) ?? 0; da.set(key, n - 1); return n <= 0; });
};
interface Take {
  platz: PlatzNr; nr: number; spur_id: string; modus: AufModus; quelle: Quelle; lauf: number;
  pend: Map<number, Eintrag[]>;      // slot -> notes waiting for their flush
  offen: Map<number, Offen>;         // pitch -> the note that is still held
  geflusht: Map<number, string>;     // slot -> the pass (anchor/pass number) flushed last
  gesperrt: Map<number, { mal: number; ab_ms: number }>;   // slot -> refusals by a lock in a row, and when the next tick may try again
  stufen: Stufe[]; flug: Promise<unknown>; zu: boolean; verworfen: boolean; gesendet: string;
  stand: Map<number, string> | null;   // an ended take: slot -> the cell as this take's own last write left it (a different cell later = hand work)
  eigen: boolean;                       // the write in flight is this take's own (flush or undo)
  ueberholt: boolean;                   // the levels were dropped because a hand edit changed a recorded pattern
  ab: number | null;                    // the start gate (core beat), null = no gate
  zaehlt: boolean;                      // the gate came from a count-in (VORZ)
  passKey: string; passN: number;       // the pass of the playing cell last seen and how many passes the take has seen since its gate opened
}

// the slot and anchor a note played at `beat` belongs to: a launch that is due (`wartend_ab` reached) already counts; a pending stop is silence
function wirksam(x: Spiegel, beat: number | null): { slot: number; ab: number } | null {
  if (beat !== null && x.wartend >= 0 && x.wartend_ab <= beat) return x.wartend > 0 ? { slot: x.wartend, ab: x.wartend_ab } : null;
  return x.zelle > 0 ? { slot: x.zelle, ab: x.ab_beat } : null;
}

export class MaschinenAufnahme {
  private readonly takes = new Map<string, Take>();
  private readonly nachzuegler = new Set<Take>();   // ended takes whose last notes wait for the load lock to go
  private readonly einst = new Map<string, EinspielEinstellung>();   // per track: what the play-in bar holds (outlives a take)
  private readonly startArt = new Map<string, StartArt>();
  private klickAn = false;
  private laeufe = 0;
  private readonly h: AufHost;
  constructor(h: AufHost) { this.h = h; }

  /** What the play-in bar holds for a track, also without a take. */
  einspiel(spur_id: string): { quant: EinspielEinstellung; start: StartArt; klick: boolean } {
    return { quant: { ...(this.einst.get(spur_id) ?? EINSPIEL_VORGABE) }, start: this.startArt.get(spur_id) ?? 'sofort', klick: this.klickAn };
  }

  stand(spur_id: string): AufStand | null {
    const t = this.takes.get(spur_id);
    if (!t || t.zu) return null;   // an ended take is kept only for its undo levels
    let offen = 0;
    const geister: { schritt: number; ton: number }[] = [];
    for (const l of t.pend.values()) for (const e of l) { offen++; geister.push({ schritt: e.note.schritt, ton: e.note.ton }); }
    const jetzt = this.h.beatJetzt();
    const e = this.einspiel(spur_id);
    return { modus: t.modus, offen, schritte: t.stufen.length, quant: e.quant, start: e.start, ab_beat: t.ab,
      einzaehl: t.zaehlt && t.ab !== null && jetzt !== null ? einzaehlZahl(jetzt, t.ab, this.h.proTakt?.() ?? 4) : null, pass: t.passN, geister, klick: this.klickAn };
  }

  /** The tracks that hold an open take, in the order they were armed (S5: while there are any, the controller keys and the pad map stay where they are). */
  offeneSpuren(): string[] { return [...this.takes.values()].filter((t) => !t.zu).map((t) => t.spur_id); }
  private offenText = '';
  private offenGeaendert(): void {
    const text = this.offeneSpuren().join('\n');
    if (text === this.offenText) return;
    this.offenText = text;
    try { this.h.beiOffen?.(); } catch (e) { this.h.log({ ereignis: 'maschine_bei_offen_fehler', text: String(e) }); }
  }

  /** True when the track keeps a newest take that QUANT LETZTE (and UNDO PASS) can still work on: an open or ended take with at least one written pass. */
  letzterTake(spur_id: string): boolean {
    const st = this.takes.get(spur_id)?.stufen.at(-1);
    return st !== undefined && st.gruppen.length > 0;
  }

  // the event carries `letzter_take` with the take: it flips when a pass is written, undone or dropped, also after the take ended (aufnahme is then null)
  private melde(t: Take, ende = false): void {
    this.offenGeaendert();
    const a = ende ? null : this.stand(t.spur_id), letzter = this.letzterTake(t.spur_id), text = JSON.stringify([a, letzter]);
    if (t.gesendet === text) return;
    t.gesendet = text;
    this.h.verteile({ platz: t.platz, spur: t.nr, aufnahme: a, letzter_take: letzter });
  }

  // the cell a raster has to fit: the one the unit plays now, else the first filled one (null: nothing to check against)
  private pruefZelle(spur_id: string): MaschinenZelle | null {
    const x = this.h.spiegel(spur_id), w = x ? wirksam(x, this.h.beatJetzt()) : null;
    const z = w ? this.zelle(spur_id, w.slot) : null;
    if (z) return z;
    return this.h.projekt()?.spuren.find((q) => q.id === spur_id)?.mzellen?.find((c) => c) ?? null;
  }

  // the raster refusal alone, without a change: a raster the playing cell cannot carry is raster_nicht_tragbar
  private pruefeRaster(spur_id: string, teil: Partial<EinspielEinstellung>): void {
    if (teil.raster === undefined) return;
    const neu: EinspielEinstellung = { ...(this.einst.get(spur_id) ?? EINSPIEL_VORGABE), ...teil };
    const z = this.pruefZelle(spur_id);
    if (z && !tragbar(neu.raster, z)) {
      throw new ProjFehler(409, 'raster_nicht_tragbar', { text: `raster ${neu.raster} does not fit the cell (${Math.round(1 / zellSchrittBeats(z) * 100) / 100} steps per beat); pick a coarser raster or CELL` });
    }
  }

  // the change of the setting itself (no check): stored, shown, and the take in flight takes it from the next note
  private setzeEinst(platz: PlatzNr, nr: number, spur_id: string, teil: Partial<EinspielEinstellung>, start?: StartArt): { quant: EinspielEinstellung; start: StartArt } {
    this.einst.set(spur_id, { ...(this.einst.get(spur_id) ?? EINSPIEL_VORGABE), ...teil });
    if (start !== undefined) this.startArt.set(spur_id, start);
    const e = this.einspiel(spur_id);
    this.h.verteile({ platz, spur: nr, einspiel: { quant: e.quant, start: e.start, klick: e.klick } });
    const t = this.takes.get(spur_id);
    if (t && !t.zu) this.melde(t);
    return { quant: e.quant, start: e.start };
  }

  /**
   * Changes the setting of a track (any subset). A raster the cell cannot carry is refused (raster_nicht_tragbar). The take in flight takes it from the next
   * note. A `start` on a take in flight moves its start gate like `arm` does (a new gate, the pass counter from 0); a refusal changes nothing (also not the click).
   */
  setzeEinspiel(platz: PlatzNr, nr: number, spur_id: string, teil: Partial<EinspielEinstellung>, start?: StartArt, quelle: Quelle = 'andreas', klick?: boolean): { quant: EinspielEinstellung; start: StartArt } {
    this.pruefeRaster(spur_id, teil);
    const t = this.takes.get(spur_id);
    const plan = start !== undefined && t && !t.zu ? this.torPlan([{ platz, nr, spur_id }], start) : null;
    if (klick !== undefined) this.setzeKlick(klick, quelle);   // only after every check
    const r = this.setzeEinst(platz, nr, spur_id, teil, start);
    if (plan && t) { this.torSetzen(t, plan.tore.get(spur_id)); this.melde(t); this.klickEinzaehl(plan, quelle); }
    return r;
  }

  /** The continuous click of /k/live/klick on or off (takte 0), for the player's own timing. */
  setzeKlick(an: boolean, quelle: Quelle): void {
    this.klickAn = an;
    this.h.klick?.({ an: an ? 1 : 0, ab_beat: this.h.beatJetzt() ?? 0, takte: 0 }, quelle);
    for (const t of this.takes.values()) if (!t.zu) this.melde(t);
  }

  // the start gates of units (nothing is changed, nothing is sent): null = from the next note; LOOP the next pass start; VORZ a count-in of at least one bar, then
  // the next pass start. Several units share ONE gate (and so one count-in): the first beat that is a pass start of every playing unit (a unit of another pass
  // length takes its own next pass start after it). A silent unit takes the shared gate too, when at least one unit of the call plays; otherwise
  // kein_muster_laeuft.
  private torPlan(einh: Einheit[], art: StartArt): TorPlan {
    const tore = new Map<string, { ab: number | null; zaehlt: boolean }>();
    if (art === 'sofort') { for (const e of einh) tore.set(e.spur_id, { ab: null, zaehlt: false }); return { art, tore, klick: null }; }
    const jetzt = this.h.beatJetzt(), proTakt = this.h.proTakt?.() ?? 4;
    const spielt: { id: string; anker: number; pb: number }[] = [];
    if (jetzt !== null) {
      for (const e of einh) {
        const x = this.h.spiegel(e.spur_id), w = x ? wirksam(x, jetzt) : null, z = w ? this.zelle(e.spur_id, w.slot) : null;
        if (w && z) spielt.push({ id: e.spur_id, anker: w.ab, pb: this.h.pass(e.platz, e.spur_id, w.slot) ?? durchlaufBeats(z) });
      }
    }
    if (jetzt === null || spielt.length === 0) throw new ProjFehler(409, 'kein_muster_laeuft', { text: 'LOOP and COUNT-IN need a pattern that is playing on this unit (launch a cell first)' });
    const erster = (u: { anker: number; pb: number }, von: number): number => (art === 'loop' ? naechsterDurchlauf(von, u.anker, u.pb) : einzaehlStart({ jetzt: von, anker: u.anker, durchlaufBeat: u.pb, proTakt }).ab_beat);
    const naechster = (u: { anker: number; pb: number }, von: number): number => naechsterDurchlauf(von, u.anker, u.pb);
    let ab = Math.max(...spielt.map((u) => erster(u, jetzt)));
    for (let i = 0; i < 8; i++) { const m = Math.max(...spielt.map((u) => naechster(u, ab))); if (m - ab < 1e-6) break; ab = m; }
    const eigen = new Map(spielt.map((u) => [u.id, naechster(u, ab) - ab < 1e-6 ? ab : naechster(u, ab)]));
    for (const e of einh) tore.set(e.spur_id, { ab: eigen.get(e.spur_id) ?? ab, zaehlt: art === 'vorz' });
    const takte = Math.min(16, Math.max(1, Math.ceil((ab - jetzt) / proTakt - 1e-9)));
    return { art, tore, klick: art === 'vorz' ? { an: 1, ab_beat: ab, takte } : null };
  }

  private torSetzen(t: Take, g: { ab: number | null; zaehlt: boolean } | undefined): void {
    t.ab = g?.ab ?? null; t.zaehlt = g?.zaehlt ?? false; t.passKey = ''; t.passN = 0;
  }

  private klickEinzaehl(plan: TorPlan, quelle: Quelle): void {
    if (plan.klick) this.h.klick?.(plan.klick, quelle);
  }

  /**
   * Arms (or ends) one or more units in ONE step: every check runs before anything changes, so a refusal (raster_nicht_tragbar, kein_muster_laeuft) leaves
   * every unit, the setting and the click as they were. `start` also moves the gate of a take in flight; `standardStart` only decides for units WITHOUT a take in
   * flight (REC ALLE without a start in the call: the start of the selected unit). The count-in click is sent once for the whole call.
   */
  async schalte(einh: Einheit[], o: { an: boolean; modus?: AufModus; teil?: Partial<EinspielEinstellung>; start?: StartArt; standardStart?: StartArt; klick?: boolean }, quelle: Quelle = 'andreas'): Promise<void> {
    const teil = o.teil ?? {}, modus = o.modus ?? 'overdub';
    if (!o.an) {
      if (o.klick !== undefined) this.setzeKlick(o.klick, quelle);
      for (const e of einh) { const alt = this.takes.get(e.spur_id); if (alt) await this.beende(alt); }
      return;
    }
    const laeuft = (id: string): boolean => { const t = this.takes.get(id); return t !== undefined && !t.zu; };
    const artVon = (e: Einheit): StartArt | undefined => (laeuft(e.spur_id) ? o.start : o.start ?? o.standardStart ?? this.startArt.get(e.spur_id) ?? 'sofort');
    for (const e of einh) this.pruefeRaster(e.spur_id, teil);
    const gruppen = new Map<StartArt, Einheit[]>();
    for (const e of einh) { const a = artVon(e); if (a !== undefined) gruppen.set(a, [...(gruppen.get(a) ?? []), e]); }
    const plaene = [...gruppen].map(([art, liste]) => this.torPlan(liste, art));
    const tor = (id: string): { ab: number | null; zaehlt: boolean } | undefined => { for (const p of plaene) { const g = p.tore.get(id); if (g) return g; } return undefined; };
    // everything is checked: from here the call changes things
    if (o.klick !== undefined) this.setzeKlick(o.klick, quelle);
    for (const e of einh) {
      const a = artVon(e);
      const eigenStart = o.start ?? (laeuft(e.spur_id) ? undefined : o.standardStart);
      if (Object.keys(teil).length > 0 || eigenStart !== undefined) this.setzeEinst(e.platz, e.nr, e.spur_id, teil, eigenStart);
      const alt = this.takes.get(e.spur_id);
      if (alt && !alt.zu) {
        // a change of the mode during the take: the flush reads it (replace works per pass, so there is nothing to clear once)
        alt.modus = modus; alt.quelle = quelle;
        if (a !== undefined) this.torSetzen(alt, tor(e.spur_id));
        this.melde(alt); continue;
      }
      const g = tor(e.spur_id) ?? { ab: null, zaehlt: false };
      const t: Take = { platz: e.platz, nr: e.nr, spur_id: e.spur_id, modus, quelle, lauf: ++this.laeufe, pend: new Map(), offen: new Map(), geflusht: new Map(), gesperrt: new Map(), stufen: alt?.stufen ?? [],   // a re-arm continues the levels of the ended take
        flug: alt?.flug ?? Promise.resolve(), zu: false, verworfen: false, gesendet: '', stand: null, eigen: false, ueberholt: false, ab: g.ab, zaehlt: g.zaehlt,
        passKey: '', passN: 0 };
      this.takes.set(e.spur_id, t);
      this.melde(t);
    }
    for (const p of plaene) this.klickEinzaehl(p, quelle);
  }

  async arm(platz: PlatzNr, nr: number, spur_id: string, an: boolean, modus: AufModus, quelle: Quelle = 'andreas', start?: StartArt): Promise<void> {
    await this.schalte([{ platz, nr, spur_id }], { an, modus, start }, quelle);
  }

  // resolves when every queued flush and undo has run (the chain of each take, repeated until no new link was added)
  async ruhe(): Promise<void> {
    for (;;) {
      const ketten = [...this.takes.values()].map((t) => t.flug);
      await Promise.all(ketten);
      if ([...this.takes.values()].every((t, i) => t.flug === ketten[i])) return;
    }
  }

  // disarm: what is pending is written, then the take ends (its undo levels stay)
  private async beende(t: Take): Promise<void> {
    t.zu = true;
    for (const slot of [...t.pend.keys()]) this.flushe(t, slot);
    await t.flug;
    // the take ends, its undo levels stay (aufnahme_zurueck) until the machine goes (behalte) or a new core generation (vergiss)
    if (this.takes.get(t.spur_id) === t) {
      if (t.stufen.length === 0 && !this.nachzuegler.has(t)) this.takes.delete(t.spur_id); else this.merkeStand(t);
      this.melde(t, true);
    }
  }

  // the cells of the slots an ended take recorded into, as they are now
  private merkeStand(t: Take): void {
    t.stand = new Map([...new Set(t.stufen.map((x) => x.slot))].map((slot) => [slot, JSON.stringify(this.zelle(t.spur_id, slot))]));
  }

  // after a project write: an ended take whose recorded pattern was changed by anything but its own write loses its undo levels, so aufnahme_zurueck never
  // overwrites newer hand work (the refusal says why)
  nachSchreiben(): void {
    for (const t of this.takes.values()) {
      if (!t.zu || t.eigen || t.stand === null || t.stufen.length === 0) continue;
      if ([...t.stand].every(([slot, j]) => JSON.stringify(this.zelle(t.spur_id, slot)) === j)) continue;
      t.stufen = []; t.stand = null; t.ueberholt = true;
      this.melde(t);
    }
  }

  private zelle(spur_id: string, slot: number): MaschinenZelle | null {
    return this.h.projekt()?.spuren.find((s) => s.id === spur_id)?.mzellen?.[slot - 1] ?? null;
  }

  private istRb(platz: PlatzNr, spur_id: string): boolean {
    try {
      const p = this.h.projekt();
      if (!p) return false;
      const e = this.h.maschineDa(p, platz), s = e.spuren.find((x) => x.id === spur_id);
      return s !== undefined && artenVon(e.m as Parameters<typeof artenVon>[0], [s])[0] === 'rb';
    } catch { return false; }
  }

  // the setting in force for one cell: a raster the cell cannot carry becomes ZELLE; the velocity curve does not apply to an RB-338 (it has two levels)
  private wirkEinst(spur_id: string, z: MaschinenZelle, rb: boolean): EinspielEinstellung {
    const e = { ...(this.einst.get(spur_id) ?? EINSPIEL_VORGABE) };
    if (!tragbar(e.raster, z)) e.raster = 'zelle';
    if (rb) e.vel = 'roh';
    return e;
  }

  // `beat` is a raw core beat (arrival). The length is measured between the beats the player HEARD (latency taken off the off as it was taken off the on,
  // `anBeat`), the same two beats einspielNote measures when the take is quantised again.
  private schliesse(t: Take, o: Offen, beat: number): void {
    const z = this.zelle(t.spur_id, o.slot);
    if (z && !o.eintrag.note.retrig) {   // a note a roll made dense keeps the window of the roll
      const l = this.h.latenz?.(o.quelle) ?? null;
      const gehoert = l ? beat - latenzBeats(latenzSamples(l.vorhalt_samples, l.versatz_samples), l.rate, l.bpm) : beat;
      o.eintrag.note.schritte = laengeSchritte(o.anBeat, gehoert, z);
    }
    o.eintrag.roh.ev.aus_beat = beat;
    t.offen.delete(o.eintrag.note.ton);
  }

  // a controller note of /e/note ({quelle, ton, vel, beat}): an on goes into the take of the focused track (nothing when no track holds the focus or it has no
  // take); an off closes the note in whichever take holds that pitch open, whatever the focus is now (a touch can move it while the key is held).
  // The core played the key on the armed track already, so nothing is sent to it. A key has the latency of the device.
  controller(f: Record<string, unknown>, spur_id: string | null): boolean {
    const ton = Number(f.ton), vel = Number(f.vel), beat = Number(f.beat);
    if (!Number.isInteger(ton) || !Number.isInteger(vel) || ton < 0 || ton > 127 || vel < 0 || vel > 127) return false;
    if (vel === 0) {
      let zu = false;
      // a key off closes only notes that a KEY opened: a pad hit that is still held on the same pitch (ton_ziel 60 or 36) of another unit stays open
      for (const t of [...this.takes.values()]) if (t.offen.get(ton)?.pad === false && this.note(1, t.spur_id, ton, 0, beat, 'geraet', false)) zu = true;
      return zu;
    }
    return spur_id ? this.note(1, spur_id, ton, vel, beat, 'geraet') : false;
  }

  // a pad hit of /e/pad ({kanal, ton, vel, spur, ton_ziel, beat}): the kern played it on the track `spur` (the project track number) at the pitch `ton_ziel` and
  // reports it here only. It is recorded when THAT track holds an open take (REC ALL: every unit; REC: only the armed one, the others are only heard), whatever
  // the focus is; an off carries the track and the pitch of its on and closes the note in that take. Never given to the take of another track.
  pad(f: Record<string, unknown>): boolean {
    const spur = Number(f.spur), ton = Number(f.ton_ziel), vel = Number(f.vel), beat = Number(f.beat);
    if (!Number.isInteger(spur) || !Number.isInteger(ton) || !Number.isInteger(vel) || ton < 0 || ton > 127 || vel < 0 || vel > 127) return false;
    const id = this.h.projekt()?.spuren.find((s) => s.nr === spur)?.id;
    return id !== undefined && this.note(1, id, ton, vel, beat, 'geraet', true);
  }

  // a played note (vel 0 = off) at the core beat of its arrival; true when a note was recorded (on) or ended (off)
  note(_platz: PlatzNr, spur_id: string, ton: number, vel: number, beat: number, quelle: NotenQuelle = 'seite', pad = false): boolean {
    const t = this.takes.get(spur_id);
    if (!t || t.zu || !Number.isFinite(beat)) return false;
    if (vel <= 0) {
      const o = t.offen.get(ton);
      if (!o || o.pad !== pad) return false;   // an off closes a note of its own kind (a key off never a pad hit and the other way round)
      this.schliesse(t, o, beat);
      return true;
    }
    // the player plays to what he hears: the slot and the anchor are those of the moment the note belongs to (the latency taken off), not of the moment it arrived
    const l = this.h.latenz?.(quelle) ?? null;
    const gehoert = l ? beat - latenzBeats(latenzSamples(l.vorhalt_samples, l.versatz_samples), l.rate, l.bpm) : beat;
    const x = this.h.spiegel(spur_id), w = x ? wirksam(x, gehoert) : null;
    if (!w) return false;   // a silent unit records nothing
    const z = this.zelle(spur_id, w.slot);
    if (!z) return false;
    try {
      const rb = this.istRb(t.platz, spur_id), einst = this.wirkEinst(spur_id, z, rb);
      const latenz = l ? { rate: l.rate, bpm: l.bpm, vorhalt_samples: l.vorhalt_samples } : undefined;
      // a note heard before the cell it is put on began (a launch within the latency of the note) belongs to the start of that cell, not to a pass before it
      const vor = Math.max(0, w.ab - gehoert);
      const ev: RohEreignis = { beat: beat + vor, ton, vel, ...(l && l.versatz_samples ? { versatz_samples: l.versatz_samples } : {}) };
      let swingM: number | undefined, typ: string | undefined;
      try { const p = this.h.projekt(); const m = p ? this.h.maschineDa(p, t.platz).m : undefined; swingM = m?.swing; typ = m?.typ; } catch { swingM = undefined; typ = undefined; }
      // the start gate: a note that lands before the start (corrected for the latency) is played but not recorded; half a slot before the gate and later still
      // counts (the tolerance is inclusive: a note exactly half a slot before the gate is recorded, on the first step of the first pass)
      if (t.ab !== null) {
        const halb = Math.max(zellSchrittBeats(z), rasterBeats(einst.raster) ?? 0) / 2;
        if (gehoert < t.ab - halb - EPS) return false;
      }
      const alt = t.offen.get(ton);
      if (alt) this.schliesse(t, alt, beat);
      const n = einspielNote(ev, einst, { anker: w.ab, zelle: z, swingM, typ, latenz });
      const note: AufNote = { schritt: n.schritt, durchlauf: n.durchlauf, ton, vel: n.vel, schritte: 1, ...(n.versatz ? { versatz: n.versatz } : {}) };
      const eintrag: Eintrag = { note, roh: { ev, anker: w.ab, swingM, typ, latenz } };
      const li = t.pend.get(w.slot) ?? [];
      li.push(eintrag); t.pend.set(w.slot, li);
      t.offen.set(ton, { eintrag, anBeat: gehoert + vor, slot: w.slot, pad, quelle });
    } catch (e) {
      if (e instanceof RangeError) return false;   // a cell without a usable length
      throw e;
    }
    this.melde(t);
    return true;
  }

  /** The swing (50..80) that moves the hits of a note repeat on this unit: that of the playing cell, else the machine's. */
  swingVon(platz: PlatzNr, spur_id: string): number {
    const x = this.h.spiegel(spur_id), w = x ? wirksam(x, this.h.beatJetzt()) : null;
    const z = w ? this.zelle(spur_id, w.slot) : null;
    let m: number | undefined;
    try { const p = this.h.projekt(); m = p ? this.h.maschineDa(p, platz).m.swing : undefined; } catch { m = undefined; }
    return z?.swing ?? m ?? 50;
  }

  // One hit of a note repeat (machine_roll.ts) at its own grid beat: no latency and no play-in raster (it is on the grid already). Hits finer than the step of
  // the cell share one note with a retrig: the window is the shortest run of steps that holds a whole number of hits.
  rollHit(spur_id: string, ton: number, vel: number, beat: number, len: number): boolean {
    const t = this.takes.get(spur_id);
    if (!t || t.zu || !Number.isFinite(beat)) return false;
    const x = this.h.spiegel(spur_id), w = x ? wirksam(x, beat) : null;
    if (!w) return false;
    const z = this.zelle(spur_id, w.slot);
    if (!z) return false;
    try {
      const sb = zellSchrittBeats(z);
      if (t.ab !== null && beat < t.ab - Math.max(sb, len) / 2 - EPS) return false;
      const einst: EinspielEinstellung = { ...this.wirkEinst(spur_id, z, this.istRb(t.platz, spur_id)), raster: 'off' };
      let swingM: number | undefined, typ: string | undefined;
      try { const p = this.h.projekt(); const m = p ? this.h.maschineDa(p, t.platz).m : undefined; swingM = m?.swing; typ = m?.typ; } catch { swingM = undefined; typ = undefined; }
      const fein = len < sb - EPS;
      let fenster = sb;
      if (fein) while (Math.abs(fenster / len - Math.round(fenster / len)) > 1e-4 && fenster < 8 * sb) fenster += sb;
      const at = fein ? w.ab + Math.floor((beat - w.ab) / fenster + 1e-4) * fenster : beat;
      const ev: RohEreignis = { beat: Math.max(at, w.ab), ton, vel };
      const n = einspielNote(ev, einst, { anker: w.ab, zelle: z, swingM, typ });
      const rate = fein ? RETRIG_D.indexOf(Math.round(4 / (len * (z.tempo_faktor ?? 1)))) : -1;   // the table counts in beats of the cell
      const note: AufNote = { schritt: n.schritt, durchlauf: n.durchlauf, ton, vel: n.vel, schritte: rate >= 0 ? Math.max(1, Math.round(fenster / sb)) : 1,
        ...(n.versatz ? { versatz: n.versatz } : {}), ...(rate >= 0 ? { retrig: { rate, vfad: 0 } } : {}) };
      const li = t.pend.get(w.slot) ?? [];
      const da = li.find((e) => e.note.schritt === note.schritt && e.note.durchlauf === note.durchlauf && e.note.ton === ton);
      if (da) {   // one note per step: it keeps the louder velocity and the denser retrig, on the roll's grid
        const { retrig, schritte, versatz } = note;
        if (retrig && (!da.note.retrig || retrig.rate > da.note.retrig.rate)) {
          da.note = Object.assign(da.note, { retrig, schritte, versatz });
          if (!versatz) delete da.note.versatz;
          da.roh.fest = true;   // a hit played by hand on this step is not quantised again, that would drop the retrig
        }
        da.note.vel = Math.max(da.note.vel, note.vel); return true;
      }
      li.push({ note, roh: { ev, anker: w.ab, swingM, typ, fest: true } }); t.pend.set(w.slot, li);
    } catch (e) {
      if (e instanceof RangeError) return false;
      throw e;
    }
    this.melde(t);
    return true;
  }

  // flush what is due: once per pass of the track while it plays the slot, at once when it no longer does
  tick(): void {
    if (this.takes.size === 0) return;
    const jetzt = this.h.beatJetzt();
    for (const t of this.takes.values()) {
      if (t.zu) continue;
      const x0 = this.h.spiegel(t.spur_id), w0 = x0 ? wirksam(x0, jetzt) : null;
      if (w0 && jetzt !== null && (t.ab === null || jetzt >= t.ab - EPS)) {   // the pass counter of the stand
        const pb = this.h.pass(t.platz, t.spur_id, w0.slot);
        if (pb !== null && pb > 0) {
          const key = `${w0.ab}/${Math.max(0, Math.floor((jetzt - w0.ab) / pb + EPS))}`;
          if (key !== t.passKey) { t.passKey = key; t.passN++; }
        }
      }
      for (const slot of [...t.pend.keys()]) {
        if (!t.pend.get(slot)?.length || Date.now() < (t.gesperrt.get(slot)?.ab_ms ?? 0)) continue;
        const x = this.h.spiegel(t.spur_id), w = x ? wirksam(x, jetzt) : null;
        if (x && w && w.slot === slot) {
          const pb = this.h.pass(t.platz, t.spur_id, slot);
          if (jetzt === null || pb === null || !(pb > 0)) continue;
          const dl = Math.max(0, Math.floor((jetzt - w.ab) / pb + EPS)), key = `${w.ab}/${dl}`;
          if (t.geflusht.get(slot) === key || !flushFaellig({ beatJetzt: jetzt, ab_beat: w.ab, passBeats: pb, durchlauf: dl })) continue;
          t.geflusht.set(slot, key);
        }
        this.flushe(t, slot);
      }
      this.melde(t);
    }
  }

  // take the notes of a slot out of the take and queue ONE write; at most one flush (or undo) in flight per track, the next waits for it
  private flushe(t: Take, slot: number): void {
    const eintraege = t.pend.get(slot) ?? [];
    t.pend.delete(slot);
    const beat = this.h.beatJetzt();
    for (const o of [...t.offen.values()]) {
      if (o.slot !== slot) continue;
      if (beat !== null) this.schliesse(t, o, beat); else t.offen.delete(o.eintrag.note.ton);   // written with the length held so far
    }
    const ersetzen = t.modus === 'ersetzen';
    this.melde(t);
    if (eintraege.length === 0) return;   // a pass that played nothing writes nothing, replace or not
    t.flug = t.flug.then(() => (t.verworfen ? undefined : this.schreibeFlush(t, slot, eintraege, ersetzen)));
  }

  private async schreibeFlush(t: Take, slot: number, eintraege: Eintrag[], ersetzen: boolean, versuch = 0): Promise<void> {
    let vorher = new Set<string>(), entfernt: Kopie[] = [], geplant = false;
    let a: Antwort;
    try {
      a = await this.h.schreibe(t.platz, t.quelle, `Machine ${pultPlaceIds[t.platz - 1]}: record unit ${t.nr}`, (p) => {
        t.eigen = true;
        vorher = new Set(); entfernt = []; geplant = false;
        if (t.verworfen) return [];   // ended while this write was queued (another project, the machine gone)
        const e = this.h.maschineDa(p, t.platz);
        const s = e.spuren.find((x) => x.id === t.spur_id), z = s?.mzellen?.[slot - 1];
        if (!s || !z) return [];
        const cmd = flushBefehl({ spur_id: s.id, slot, zelle: z, noten: eintraege.map((x) => x.note), rb: artenVon(e.m as Parameters<typeof artenVon>[0], [s])[0] === 'rb', ersetzen });
        if (!cmd) return [];
        const weg = new Set(cmd.weg as string[]);
        vorher = new Set(z.noten.map((n) => n.id)); geplant = true;
        entfernt = z.noten.filter((n) => weg.has(n.id)).map(({ id, ...rest }) => ({ ...rest, alt: id }));
        return [cmd];
      });
    } catch (e) {
      // the load lock of a freeze, export, bounce or PLAY+REC throws instead of answering: the same transient refusal
      if (!(e instanceof ProjFehler && e.fehler === 'beschaeftigt')) { t.eigen = false; this.h.log({ ereignis: 'maschine_aufnahme_fehler', text: String(e) }); return; }
      a = { code: e.code, j: { fehler: e.fehler } };
    }
    t.eigen = false;
    if (a.code !== 200) {
      const grund = (a.j as { fehler?: string } | null)?.fehler ?? String(a.code);
      // one line per lock: a running take that is still locked out has said so
      const wieder = grund === 'beschaeftigt' && !t.zu && t.gesperrt.has(slot);
      if (versuch <= 5 && !wieder) this.h.log({ ereignis: 'maschine_aufnahme_abgelehnt', text: `flush of unit ${t.nr} slot ${slot} refused: ${grund}` });
      if (grund === 'beschaeftigt' && !t.verworfen) {   // transient
        if (t.zu) {   // the take has ended, no later pass will flush it: try again shortly, the notes must not be lost
          if (versuch < 5) { await new Promise((r) => setTimeout(r, 100 * (versuch + 1))); return this.schreibeFlush(t, slot, eintraege, ersetzen, versuch + 1); }
          // the lock lasts: come back every second, without holding up the disarm or an undo that wait on this chain
          this.nachzuegler.add(t);
          setTimeout(() => {
            this.nachzuegler.delete(t);
            t.flug = t.flug.then(() => (t.verworfen ? undefined : this.schreibeFlush(t, slot, eintraege, ersetzen, versuch + 1)));
          }, 1000).unref();
          return;
        }
        t.pend.set(slot, [...eintraege, ...(t.pend.get(slot) ?? [])]);   // the notes wait for the next pass
        t.geflusht.delete(slot);
        // the next tick tries once more at once; a lock that lasts is asked once a second, not at every /uhr
        const mal = (t.gesperrt.get(slot)?.mal ?? 0) + 1;
        t.gesperrt.set(slot, { mal, ab_ms: mal > 1 ? Date.now() + 1000 : 0 });
        this.melde(t);
      }
      return;
    }
    t.gesperrt.delete(slot);
    if (!geplant) return;
    const z = (a.j as { projekt?: Projekt }).projekt?.spuren.find((x) => x.id === t.spur_id)?.mzellen?.[slot - 1];
    const hinzu = (z?.noten ?? []).filter((n) => !vorher.has(n.id)).map((n) => n.id);
    if (hinzu.length === 0 && entfernt.length === 0) return;
    t.stufen.push({ slot, hinzu, entfernt, lauf: t.lauf, gruppen: [{ ersetzen, eintraege }] });
    if (t.stufen.length > STUFEN_MAX) t.stufen.shift();
    if (t.zu) this.merkeStand(t);
    this.melde(t);
  }

  // undo the newest flush of the track as one write: its added ids go, the notes it removed come back
  async zurueck(platz: PlatzNr, spur_id: string, quelle: Quelle = 'andreas'): Promise<Antwort> {
    const t = this.takes.get(spur_id);
    if (!t) throw new ProjFehler(409, 'argument_ungueltig', { text: 'nothing recorded to undo' });
    const lauf = t.flug.then(async (): Promise<Antwort> => {
      const st = t.stufen.at(-1);
      if (!st && t.ueberholt) throw new ProjFehler(409, 'aufnahme_ueberholt', { text: 'the recorded pattern was edited after the take ended; undo would overwrite that work (use the project undo)' });
      if (!st) throw new ProjFehler(409, 'argument_ungueltig', { text: 'nothing recorded to undo' });
      let vorher = new Set<string>();
      let a: Antwort;
      try {
        a = await this.h.schreibe(platz, quelle, `Machine ${pultPlaceIds[platz - 1]}: undo recorded pass`, (p) => {
        t.eigen = true;
        vorher = new Set();
        if (t.verworfen) return [];
        const s = this.h.maschineDa(p, platz).spuren.find((x) => x.id === spur_id), z = s?.mzellen?.[st.slot - 1];
        if (!s || !z) return [];
        const da = new Set(z.noten.map((n) => n.id)), weg = st.hinzu.filter((id) => da.has(id));
        const dazu = fehlende(z.noten.filter((n) => !weg.includes(n.id)), st.entfernt);
        if (weg.length === 0 && dazu.length === 0) return [];
        vorher = da;
        return [{ befehl: 'maschine_noten_setzen', spur_id: s.id, slot: st.slot, weg, dazu: dazu.map(ohneAlt) }];
        });
      } finally { t.eigen = false; }
      if (a.code === 200) {
        t.stufen.splice(t.stufen.lastIndexOf(st), 1);
        if (t.zu) this.merkeStand(t);
        // the restored notes got new ids: older levels that named the old ids (they added those notes) follow them
        const z = (a.j as { projekt?: Projekt }).projekt?.spuren.find((x) => x.id === spur_id)?.mzellen?.[st.slot - 1];
        const neu = new Map<string, string[]>();
        for (const n of z?.noten ?? []) if (!vorher.has(n.id)) { const { id, ...rest } = n; neu.set(inhalt(rest), [...(neu.get(inhalt(rest)) ?? []), id]); }
        const karte = new Map<string, string>();
        for (const k of st.entfernt) { const id = neu.get(inhalt(ohneAlt(k)))?.shift(); if (id) karte.set(k.alt, id); }
        for (const o of t.stufen) o.hinzu = o.hinzu.map((id) => karte.get(id) ?? id);
        this.melde(t);
        // the answer is slim: rev and the one changed cell (the project is not sent back, the caller has the project stream)
        const j = a.j as { rev: number; projekt: Projekt; gruppe_id: string };
        const nr = this.h.maschineDa(j.projekt, platz).spuren.findIndex((x) => x.id === spur_id) + 1;
        return { code: 200, j: { ok: true, rev: j.rev, gruppe_id: j.gruppe_id, zellen: z === undefined ? [] : [{ spur: nr, slot: st.slot, zelle: z }] } };
      }
      return a;
    });
    t.flug = lauf.then(() => undefined, () => undefined);
    return lauf;
  }

  // QUANT LETZTE: the raw events of the newest take are quantised again with the setting in force now and written as ONE level (the passes of that take are
  // merged into it, so the next undo takes the whole take back). Answers slim like `zurueck`.
  async nachquantisiere(platz: PlatzNr, spur_id: string, quelle: Quelle = 'andreas'): Promise<Antwort> {
    const t = this.takes.get(spur_id);
    if (!t) throw new ProjFehler(409, 'argument_ungueltig', { text: 'nothing recorded to requantise' });
    const lauf = t.flug.then(async (): Promise<Antwort> => {
      const st = t.stufen.at(-1);
      if (!st && t.ueberholt) throw new ProjFehler(409, 'aufnahme_ueberholt', { text: 'the recorded pattern was edited after the take ended; requantising would overwrite that work (use the project undo)' });
      if (!st || st.gruppen.length === 0) throw new ProjFehler(409, 'argument_ungueltig', { text: 'nothing recorded to requantise' });
      let von = t.stufen.length - 1;
      while (von > 0 && t.stufen[von - 1].lauf === st.lauf && t.stufen[von - 1].slot === st.slot && t.stufen[von - 1].gruppen.length > 0) von--;
      const schwanz = t.stufen.slice(von), gruppen = schwanz.flatMap((x) => x.gruppen);
      let basis: Note[] = [], geplant = false;
      let a: Antwort;
      try {
        a = await this.h.schreibe(platz, quelle, `Machine ${pultPlaceIds[platz - 1]}: requantise recorded take`, (p) => {
          t.eigen = true;
          basis = []; geplant = false;
          if (t.verworfen) return [];
          const e = this.h.maschineDa(p, platz), s = e.spuren.find((x) => x.id === spur_id), z = s?.mzellen?.[st.slot - 1];
          if (!s || !z) return [];
          const rb = artenVon(e.m as Parameters<typeof artenVon>[0], [s])[0] === 'rb';
          // the pattern as it was before the take: the levels of the take, newest first, taken back
          let b: Note[] = z.noten.map((n) => ({ ...n }));
          for (const x of [...schwanz].reverse()) {
            const hin = new Set(x.hinzu);
            b = b.filter((n) => !hin.has(n.id));
            b.push(...fehlende(b, x.entfernt).map((k) => ({ ...ohneAlt(k), id: k.alt })));
          }
          const einst = this.wirkEinst(spur_id, z, rb);
          const plan = gruppen.map((g) => ({ ersetzen: g.ersetzen, noten: g.eintraege.map((en): AufNote => {
            if (en.roh.fest) return { ...en.note };
            const n = einspielNote(en.roh.ev, einst, { anker: en.roh.anker, zelle: z, swingM: en.roh.swingM, typ: en.roh.typ ?? e.m.typ, latenz: en.roh.latenz });
            return { schritt: n.schritt, durchlauf: n.durchlauf, ton: n.ton, vel: n.vel, schritte: n.schritte, ...(n.versatz ? { versatz: n.versatz } : {}) };
          }) }));
          const ergebnis = spieleTakeNach({ spur_id: s.id, slot: st.slot, zelle: { ...z, noten: b }, rb, gruppen: plan });
          const { nurA: weg, nurB: dazu } = inhaltsUnterschied(z.noten, ergebnis);
          if (weg.length === 0 && dazu.length === 0) return [];
          basis = b; geplant = true;
          return [{ befehl: 'maschine_noten_setzen', spur_id: s.id, slot: st.slot, weg: weg.map((n) => n.id), dazu }];
        });
      } finally { t.eigen = false; }
      if (a.code !== 200) return a;
      const j = a.j as { rev: number; projekt: Projekt; gruppe_id: string };
      if (!geplant) return { code: 200, j: { ok: true, rev: j.rev, zellen: [] } };   // the same notes again: nothing written
      const z = j.projekt?.spuren.find((x) => x.id === spur_id)?.mzellen?.[st.slot - 1];
      const { nurA: weggefallen, nurB: neu } = inhaltsUnterschied(basis, z?.noten ?? []);
      const merged: Stufe = { slot: st.slot, lauf: st.lauf, gruppen,
        hinzu: neu.map((n) => n.id), entfernt: weggefallen.map(({ id, ...rest }) => ({ ...rest, alt: id })) };
      t.stufen.splice(von, schwanz.length, merged);
      if (t.zu) this.merkeStand(t);
      this.melde(t);
      const nr = this.h.maschineDa(j.projekt, platz).spuren.findIndex((x) => x.id === spur_id) + 1;
      return { code: 200, j: { ok: true, rev: j.rev, gruppe_id: j.gruppe_id, zellen: z === undefined ? [] : [{ spur: nr, slot: st.slot, zelle: z }] } };
    });
    t.flug = lauf.then(() => undefined, () => undefined);
    return lauf;
  }

  // a new core generation: every take ends, nothing is written
  vergiss(): void { this.behalte(new Set()); }

  // after a project write: a take whose track is gone (a cleared or replaced machine) ends without a write
  behalte(ids: Set<string>): void {
    for (const t of this.nachzuegler) if (!ids.has(t.spur_id)) t.verworfen = true;   // re-armed tracks left the take map
    for (const [id, t] of [...this.takes]) {
      if (ids.has(id)) continue;
      t.verworfen = true; t.zu = true;
      this.takes.delete(id);
      this.melde(t, true);
    }
  }
}
