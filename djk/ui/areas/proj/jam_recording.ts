// Studio jam: the log of one take (plan I-L, B6). A take starts when the transport reaches status 2 and ends at the stop, when the module is closed or
// when another project is opened. Its bars are counted on the kern beat (jam_bar.ts); every line goes to <project folder>/jam.jsonl (jam_log.ts).
// The writers: the swap of a pending change (`schalte`, at its bar), the bar check (`beiUhr`: what sounds now against the last logged state of each track)
// and the tempo of the project. Nothing in here changes the project or the kern.
import type { Projekt, Spur } from '../../project/model.ts';
import { instrumentText, jamLoopClip, standGleich, standVon, type JamStand } from '../../project/jam_state.ts';
import { type Ersetzt, type JamQuelleAutor, endeZeile, haengeAn, naechsterTake, standZeile, szenenZeile, takeZeile, tempoZeile } from './jam_log.ts';
import { jamTakt, phaseTakte, projektBeatAmTakt, startKernBeat, type TakeUhr } from './jam_bar.ts';
import { FahrtSammler } from './jam_ride.ts';
import type { KernLage } from './state.ts';
import { taktBeats } from './szenen_bar.ts';

export interface AufnahmeDeps {
  lage: KernLage;
  verteile(ereignis: { a: string; f: unknown }): void;
  log(zeile: Record<string, unknown>): void;
  // true for a track whose change waits or is being swapped (swapped in the kern, not yet logged): the bar check leaves it to the swap
  ueberspringen(spurId: string): boolean;
}
export type Geschaltet = { spurId: string; quelle: JamQuelleAutor; bezeichnung?: string; ersetzt?: Ersetzt };

type Take = {
  // offset: kern beat minus project beat at the start, the fallback when the clock shows no pair of beats (the project beat wraps at the loop seam,
  // the kern beat does not, and a loop that PD19 raises moves the pair: the phase of a line reads the pair of that moment, see `standAm`)
  nr: number; ordner: string; uhr: TakeUhr; offset: number;
  takt: number; geprueft: number; bpm: number; zuletzt: Map<string, JamStand>;   // takt: the last bar seen; geprueft: the last bar that was checked
  phasen: Map<string, { takt: number; phase: number }>;   // the bar and phase of the last line per track: the phase the next bars should show
  fahrt: FahrtSammler;    // the rides of the take (jam_ride.ts)
};

// The snap to the bar line is a span of time (the jitter of the clock is), so its length in beats follows the tempo; the cap keeps it small at high tempo.
const SNAP_MS = 50, SNAP_MAX_BEATS = 0.25;

export class JamAufnahme {
  private t: Take | null = null;
  private readonly d: AufnahmeDeps;
  constructor(d: AufnahmeDeps) { this.d = d; }

  get nr(): number | null { return this.t?.nr ?? null; }
  get uhr(): TakeUhr | null { return this.t?.uhr ?? null; }
  get takt(): number | null { return this.t?.takt ?? null; }
  laeuft(): boolean { return this.t !== null; }

  // The first /zustand/arr with status 2: the head of the take. `f` is that event; false when the clock cannot be read yet (no pair of beats known)
  beginne(f: Record<string, unknown>, p: Projekt, ordner: string): boolean {
    const z = this.d.lage.zielLage({ von_beat: 0, bis_beat: 0 }), pb = Number(f.projekt_beat), start = Number(f.start_beat);
    if (!z || !Number.isFinite(pb) || !Number.isFinite(start)) return false;
    const tb = taktBeats(p.taktart);
    const nr = naechsterTake(ordner);
    const t: Take = { nr, ordner, uhr: { startKernBeat: startKernBeat(z.offset + pb, pb, start), taktBeats: tb }, offset: z.offset,
      takt: 1, geprueft: 1, bpm: p.tempo_bpm, zuletzt: new Map(), phasen: new Map(),
      fahrt: new FahrtSammler(nr, p, () => this.t?.bpm ?? p.tempo_bpm) };
    const spuren = this.spuren(p).map((s) => {
      const stand = this.standAm(s, p, t, 1);
      this.merke(t, s.id, stand, 1);
      return { id: s.id, name: s.name, instrument: instrumentText(s), stand };
    });
    this.t = t;
    this.schreibe(takeZeile(t.nr, new Date().toISOString(), p.tempo_bpm, tb, spuren));
    return true;
  }

  // The take is over (stop, close, another project): `ende` with the bars it touched
  beende(): void {
    const t = this.t;
    if (!t) return;
    this.t = null;
    for (const z of t.fahrt.rest()) this.schreibe(z, t);
    const beat = this.d.lage.uhr?.beat;
    this.schreibe(endeZeile(t.nr, Math.max(t.takt, beat !== undefined && Number.isFinite(beat) ? jamTakt(t.uhr, beat) : 1)), t);
  }

  // Every /uhr: a new jam bar sets off the event and the bar check; a changed project tempo writes a tempo line
  beiUhr(beat: number, p: Projekt): void {
    const t = this.t;
    if (!t || !Number.isFinite(beat)) return;
    const takt = jamTakt(t.uhr, beat);
    if (takt > t.takt) {
      t.takt = takt;
      // the rides before this bar line, then the bar check (a line of the take is never written after the end line)
      for (const z of t.fahrt.bis((takt - 1) * t.uhr.taktBeats)) this.schreibe(z, t);
      this.d.verteile({ a: 'jam', f: { art: 'takt', take: t.nr, takt } });
    }
    if (p.tempo_bpm !== t.bpm) { t.bpm = p.tempo_bpm; this.schreibe(tempoZeile(t.nr, t.takt, p.tempo_bpm)); }
    if (takt >= 1) this.pruefe(t.takt, p);
  }

  // A /e/regler event of the kern (a fader, send or knob row): a point of a ride of this take, placed by the kern's own beat
  regler(f: Record<string, unknown>, p: Projekt): void {
    const t = this.t;
    if (t) t.fahrt.ereignis(f, p, Number(f.beat) - t.uhr.startKernBeat);
  }

  // A scene launch swapped at bar `takt`: its line comes before the `stand` lines of the tracks it changed
  szene(name: string, takt: number): void { this.schreibe(szenenZeile(this.t?.nr ?? 0, takt, name)); }

  // Changes the kern swapped at bar `takt`, now in `p`: one `stand` line per track
  schalte(liste: readonly Geschaltet[], takt: number, p: Projekt): void {
    const t = this.t;
    if (!t) return;
    for (const g of liste) {
      const s = p.spuren.find((x) => x.id === g.spurId);
      if (!s || !jamLoopClip(s)) continue;
      const stand = this.standAm(s, p, t, takt);
      this.merke(t, s.id, stand, takt);
      this.schreibe(standZeile(t.nr, takt, s.id, stand, g.quelle, g.bezeichnung, g.ersetzt));
    }
  }

  // The bar check: every track against its last logged state (a step edit or a mixer mute shows up here, at most one bar after it was heard)
  private pruefe(takt: number, p: Projekt): void {
    const t = this.t;
    if (!t || t.geprueft === takt) return;
    t.geprueft = takt;
    for (const s of this.spuren(p)) {
      if (this.d.ueberspringen(s.id)) continue;
      const stand = this.standAm(s, p, t, takt), alt = t.zuletzt.get(s.id);
      if (alt && standGleich(alt, stand) && !this.phaseAbweicht(t, s.id, stand, takt)) continue;
      this.merke(t, s.id, stand, takt);
      this.schreibe(standZeile(t.nr, takt, s.id, stand, 'andreas'));
    }
  }

  private merke(t: Take, id: string, stand: JamStand, takt: number): void {
    t.zuletzt.set(id, stand);
    if (stand.quelle === 'stumm') t.phasen.delete(id); else t.phasen.set(id, { takt, phase: stand.phase_takte });
  }

  // The same state, but not the phase the last line leads to: the project loop range jumped back (it is shorter than the clip loop), which the
  // builder cannot know from the lines alone. The distance is taken around the loop, so a float error at the seam does not count
  private phaseAbweicht(t: Take, id: string, stand: JamStand, takt: number): boolean {
    const z = t.phasen.get(id);
    if (!z || stand.quelle === 'stumm') return false;
    const l = stand.loop_takte, soll = (((z.phase + takt - z.takt) % l) + l) % l, d = Math.abs(stand.phase_takte - soll);
    return Math.min(d, l - d) > 1e-6;
  }

  private spuren(p: Projekt): Spur[] { return p.spuren.filter((s) => s.art === 'instrument' && jamLoopClip(s) !== null); }

  // The state of a track at the bar line `takt`: the project beat there decides the phase; a mixer mute is the kern's value, else the project's.
  // The project beat comes from the pair of beats the clock shows now (the one state.ts uses live), not from the start of the take: a loop that grew
  // inside the take (PD19) continues the project beat, so the offset of the take head would put the phase beside the real one
  private standAm(s: Spur, p: Projekt, t: Take, takt: number): JamStand {
    const c = jamLoopClip(s), loopTakte = c ? (c.loop_beats ?? c.laenge_beats) / 4 : 1;
    const offset = this.d.lage.zielLage(p.loop)?.offset ?? t.offset;
    // the pair of beats jitters by a few hundredths of a beat: a beat just before the bar line counts as the line (else the phase floors to the bar before)
    const tol = Math.min(SNAP_MS / 1000 * p.tempo_bpm / 60, SNAP_MAX_BEATS);
    const pb = projektBeatAmTakt(t.uhr.startKernBeat + (takt - 1) * t.uhr.taktBeats, offset, p.loop, t.uhr.taktBeats, tol);
    const m = this.d.lage.reglerWert(`spur/${s.nr}/mute`);
    return standVon(s, phaseTakte(pb, loopTakte, t.uhr.taktBeats), m !== null ? m >= 0.5 : s.mute);
  }

  private schreibe(zeile: object, t: Take | null = this.t): void {
    if (!t) return;
    try { haengeAn(t.ordner, zeile); } catch (x) { this.d.log({ typ: 'jam_log_fehler', fehler: (x as Error).message }); }
  }
}
