// Recording takes of machine units (groovebox housing plan 2, task 3). A take is armed per machine track; notes played into the unit are quantised
// against the cell that plays (pure rules in project/machine_recording.ts), kept per (track, slot) and written ONCE per pass with one
// `maschine_noten_setzen`, so one pass is one undo step. A note played after the flush point waits for the flush of the next pass; a unit that
// stops or is relaunched flushes into the slot the notes were played into. A new core generation and a cleared machine end the takes without a
// write. machine.ts keeps the mirror and feeds `tick` on every /uhr and every mirror change.
import type { Projekt, Spur } from '../../project/model.ts';
import type { MaschinenZelle, Note } from '../../project/model_types.ts';
import { artenVon } from '../../project/machine_kind.ts';
import { flushBefehl, flushFaellig, laengeSchritte, quantisiere, type AufModus, type AufNote } from '../../project/machine_recording.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { Spiegel } from './machine_run.ts';
import type { NotenHost, PlatzNr, Quelle } from './machine_notes.ts';

export type AufStand = { modus: AufModus; offen: number; schritte: number };
export interface AufHost {
  schreibe: NotenHost['schreibe'];
  maschineDa(p: Projekt, platz: PlatzNr): { spuren: Spur[]; m: { typ: string } };
  projekt(): Projekt | undefined;
  spiegel(spur_id: string): Spiegel | undefined;
  pass(platz: PlatzNr, spur_id: string, slot: number): number | null;   // the length of one pass of that cell in core beats
  beatJetzt(): number | null;
  verteile(f: Record<string, unknown>): void;
  log(o: Record<string, unknown>): void;
}

const STUFEN_MAX = 16;
const EPS = 1e-9;
type Offen = { note: AufNote; anBeat: number; slot: number };
type Kopie = Omit<Note, 'id'> & { alt: string };   // a removed note with the id it had
type Stufe = { slot: number; hinzu: string[]; entfernt: Kopie[] };   // what one flush added (ids) and removed (copies)
const ohneAlt = ({ alt: _alt, ...rest }: Kopie): Omit<Note, 'id'> => rest;
const inhalt = (n: Omit<Note, 'id'>): string => JSON.stringify(Object.entries(n).sort(([a], [b]) => (a < b ? -1 : 1)));
interface Take {
  platz: PlatzNr; nr: number; spur_id: string; modus: AufModus; quelle: Quelle;
  pend: Map<number, AufNote[]>;      // slot -> notes waiting for their flush
  offen: Map<number, Offen>;         // pitch -> the note that is still held
  geleert: Set<number>;              // slots already cleared by this take's replace (replace clears once per slot, again after a change to replace)
  geflusht: Map<number, string>;     // slot -> the pass (anchor/pass number) flushed last
  stufen: Stufe[]; flug: Promise<unknown>; zu: boolean; verworfen: boolean; gesendet: string;
  stand: Map<number, string> | null;   // an ended take: slot -> the cell as this take's own last write left it (a different cell later = hand work)
  eigen: boolean;                       // the write in flight is this take's own (flush or undo)
  ueberholt: boolean;                   // the levels were dropped because a hand edit changed a recorded pattern
}

// the slot and anchor a note played at `beat` belongs to: a launch that is due (`wartend_ab` reached) already counts; a pending stop is silence
function wirksam(x: Spiegel, beat: number | null): { slot: number; ab: number } | null {
  if (beat !== null && x.wartend >= 0 && x.wartend_ab <= beat) return x.wartend > 0 ? { slot: x.wartend, ab: x.wartend_ab } : null;
  return x.zelle > 0 ? { slot: x.zelle, ab: x.ab_beat } : null;
}

export class MaschinenAufnahme {
  private readonly takes = new Map<string, Take>();
  private readonly h: AufHost;
  constructor(h: AufHost) { this.h = h; }

  stand(spur_id: string): AufStand | null {
    const t = this.takes.get(spur_id);
    if (!t || t.zu) return null;   // an ended take is kept only for its undo levels
    let offen = 0;
    for (const l of t.pend.values()) offen += l.length;
    return { modus: t.modus, offen, schritte: t.stufen.length };
  }

  private melde(t: Take, ende = false): void {
    const a = ende ? null : this.stand(t.spur_id), text = JSON.stringify(a);
    if (t.gesendet === text) return;
    t.gesendet = text;
    this.h.verteile({ platz: t.platz, spur: t.nr, aufnahme: a });
  }

  async arm(platz: PlatzNr, nr: number, spur_id: string, an: boolean, modus: AufModus, quelle: Quelle = 'andreas'): Promise<void> {
    const alt = this.takes.get(spur_id);
    if (!an) { if (alt) await this.beende(alt); return; }
    if (alt && !alt.zu) {
      // a change to replace during the take: the next flush of each slot clears it once, as if the take had started in replace now;
      // a change to overdub only stops clearing (the flush reads the mode)
      if (modus === 'ersetzen' && alt.modus !== 'ersetzen') alt.geleert.clear();
      alt.modus = modus; alt.quelle = quelle; this.melde(alt); return;
    }
    const t: Take = { platz, nr, spur_id, modus, quelle, pend: new Map(), offen: new Map(), geleert: new Set(), geflusht: new Map(), stufen: alt?.stufen ?? [],   // a re-arm continues the levels of the ended take
      flug: alt?.flug ?? Promise.resolve(), zu: false, verworfen: false, gesendet: '', stand: null, eigen: false, ueberholt: false };
    this.takes.set(spur_id, t);
    this.melde(t);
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
    if (this.takes.get(t.spur_id) === t) { if (t.stufen.length === 0) this.takes.delete(t.spur_id); else this.merkeStand(t); this.melde(t, true); }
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
    }
  }

  private zelle(spur_id: string, slot: number): MaschinenZelle | null {
    return this.h.projekt()?.spuren.find((s) => s.id === spur_id)?.mzellen?.[slot - 1] ?? null;
  }

  private schliesse(t: Take, o: Offen, beat: number): void {
    const z = this.zelle(t.spur_id, o.slot);
    if (z) o.note.schritte = laengeSchritte(o.anBeat, beat, z);
    t.offen.delete(o.note.ton);
  }

  // a controller note of /e/note ({quelle, ton, vel, beat}): an on goes into the take of the focused track (nothing when no track holds the focus or it has no
  // take); an off closes the note in whichever take holds that pitch open, whatever the focus is now (a touch can move it while the key is held).
  // The core played the key on the armed track already, so nothing is sent to it.
  controller(f: Record<string, unknown>, spur_id: string | null): boolean {
    const ton = Number(f.ton), vel = Number(f.vel), beat = Number(f.beat);
    if (!Number.isInteger(ton) || !Number.isInteger(vel) || ton < 0 || ton > 127 || vel < 0 || vel > 127) return false;
    if (vel === 0) {
      let zu = false;
      for (const t of [...this.takes.values()]) if (t.offen.has(ton) && this.note(1, t.spur_id, ton, 0, beat)) zu = true;
      return zu;
    }
    return spur_id ? this.note(1, spur_id, ton, vel, beat) : false;
  }

  // a played note (vel 0 = off) at the core beat of its arrival; true when a note was recorded (on) or ended (off)
  note(_platz: PlatzNr, spur_id: string, ton: number, vel: number, beat: number): boolean {
    const t = this.takes.get(spur_id);
    if (!t || t.zu || !Number.isFinite(beat)) return false;
    if (vel <= 0) {
      const o = t.offen.get(ton);
      if (!o) return false;
      this.schliesse(t, o, beat);
      return true;
    }
    const x = this.h.spiegel(spur_id), w = x ? wirksam(x, beat) : null;
    if (!w) return false;   // a silent unit records nothing
    const z = this.zelle(spur_id, w.slot);
    if (!z) return false;
    try {
      const alt = t.offen.get(ton);
      if (alt) this.schliesse(t, alt, beat);
      const q = quantisiere({ beat, ab_beat: w.ab, zelle: z });
      const note: AufNote = { schritt: q.schritt, durchlauf: q.durchlauf, ton, vel, schritte: 1 };
      const l = t.pend.get(w.slot) ?? [];
      l.push(note); t.pend.set(w.slot, l);
      t.offen.set(ton, { note, anBeat: beat, slot: w.slot });
    } catch (e) {
      if (e instanceof RangeError) return false;   // a cell without a usable length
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
      for (const slot of [...t.pend.keys()]) {
        if (!t.pend.get(slot)?.length) continue;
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
    }
  }

  // take the notes of a slot out of the take and queue ONE write; at most one flush (or undo) in flight per track, the next waits for it
  private flushe(t: Take, slot: number): void {
    const noten = t.pend.get(slot) ?? [];
    t.pend.delete(slot);
    const beat = this.h.beatJetzt();
    for (const o of [...t.offen.values()]) {
      if (o.slot !== slot) continue;
      if (beat !== null) this.schliesse(t, o, beat); else t.offen.delete(o.note.ton);   // written with the length held so far
    }
    const leeren = t.modus === 'ersetzen' && !t.geleert.has(slot);
    t.geleert.add(slot);
    this.melde(t);
    if (noten.length === 0) return;
    t.flug = t.flug.then(() => (t.verworfen ? undefined : this.schreibeFlush(t, slot, noten, leeren)));
  }

  private async schreibeFlush(t: Take, slot: number, noten: AufNote[], leeren: boolean): Promise<void> {
    let vorher = new Set<string>(), entfernt: Kopie[] = [], geplant = false;
    let a: Antwort;
    try {
      a = await this.h.schreibe(t.platz, t.quelle, `Machine ${t.platz}: record unit ${t.nr}`, (p) => {
        t.eigen = true;
        vorher = new Set(); entfernt = []; geplant = false;
        const e = this.h.maschineDa(p, t.platz);
        const s = e.spuren.find((x) => x.id === t.spur_id), z = s?.mzellen?.[slot - 1];
        if (!s || !z) return [];
        const cmd = flushBefehl({ spur_id: s.id, slot, zelle: z, noten, rb: artenVon(e.m, [s])[0] === 'rb', leeren });
        if (!cmd) return [];
        const weg = new Set(cmd.weg as string[]);
        vorher = new Set(z.noten.map((n) => n.id)); geplant = true;
        entfernt = z.noten.filter((n) => weg.has(n.id)).map(({ id, ...rest }) => ({ ...rest, alt: id }));
        return [cmd];
      });
    } catch (e) { t.eigen = false; this.h.log({ ereignis: 'maschine_aufnahme_fehler', text: String(e) }); return; }
    t.eigen = false;
    if (a.code !== 200) {
      const grund = (a.j as { fehler?: string } | null)?.fehler ?? String(a.code);
      this.h.log({ ereignis: 'maschine_aufnahme_abgelehnt', text: `flush of unit ${t.nr} slot ${slot} refused: ${grund}` });
      if (grund === 'beschaeftigt' && !t.verworfen) {   // transient: the notes wait for the next pass
        t.pend.set(slot, [...noten, ...(t.pend.get(slot) ?? [])]);
        if (leeren) t.geleert.delete(slot);
        t.geflusht.delete(slot);
        this.melde(t);
      }
      return;
    }
    if (!geplant) return;
    const z = (a.j as { projekt?: Projekt }).projekt?.spuren.find((x) => x.id === t.spur_id)?.mzellen?.[slot - 1];
    const hinzu = (z?.noten ?? []).filter((n) => !vorher.has(n.id)).map((n) => n.id);
    if (hinzu.length === 0 && entfernt.length === 0) return;
    t.stufen.push({ slot, hinzu, entfernt });
    if (t.stufen.length > STUFEN_MAX) t.stufen.shift();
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
        a = await this.h.schreibe(platz, quelle, `Machine ${platz}: undo recorded pass`, (p) => {
        t.eigen = true;
        vorher = new Set();
        const s = this.h.maschineDa(p, platz).spuren.find((x) => x.id === spur_id), z = s?.mzellen?.[st.slot - 1];
        if (!s || !z) return [];
        const da = new Set(z.noten.map((n) => n.id)), weg = st.hinzu.filter((id) => da.has(id));
        if (weg.length === 0 && st.entfernt.length === 0) return [];
        vorher = da;
        return [{ befehl: 'maschine_noten_setzen', spur_id: s.id, slot: st.slot, weg, dazu: st.entfernt.map(ohneAlt) }];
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

  // a new core generation: every take ends, nothing is written
  vergiss(): void { this.behalte(new Set()); }

  // after a project write: a take whose track is gone (a cleared or replaced machine) ends without a write
  behalte(ids: Set<string>): void {
    for (const [id, t] of [...this.takes]) {
      if (ids.has(id)) continue;
      t.verworfen = true; t.zu = true;
      this.takes.delete(id);
      this.melde(t, true);
    }
  }
}
