// Plays the plugin parameter lanes (`plugin.<host stage id>.<index>`, plan strand 2 slice 1): on every `/zustand/arr` while the transport runs the lane
// values are evaluated one tick ahead and handed to the host manager. The core never sees these lanes. Not sample-accurate (plan section 0.4).
import { alleStraenge, pluginZielVon, type Projekt } from '../project/model.ts';
import { laneWert } from '../project/lane.ts';
import { modVersatz, modWert } from '../project/mod_formula.ts';

/** one tick ahead (20 ms at 48 kHz, 960 samples): a value lands within about +/- 10 ms of its beat, see plan strand 2 section 0.4 */
export const VORLAUF_S = 0.02;
const AENDERUNG = 1e-4, SPRUNG_BEATS = 1;

export interface LanenAbhaengig {
  projekt(): Projekt | null;
  /** beats per second at the current position */
  beatsProSekunde(beat: number): number;
  senden(insertId: string, werte: Record<string, number>): void;
  /** strand 6 task 4.3: the plugin's current value of one parameter (0..1) when a modulated parameter has no lane and no value is known yet; optional */
  parameterWert?(insertId: string, index: number): Promise<number | undefined>;
  /** clock in ms (tests); default Date.now */
  jetzt?(): number;
  /** the open project (stage ids repeat across projects, so what is known about a parameter belongs to one project); default: one project */
  kennung?(): string | null;
}

/** strand 6 task 4.3: no `/zustand/mod` for this long: the modulator is treated as gone, the base goes out once */
export const MOD_FRIST_MS = 500;
/** the modulation timer while the transport stands (50 Hz) */
export const MOD_TAKT_MS = 20;
/** a knob in the second mapping on a modulated parameter: the modulation rests this long after the last value, then the plugin is asked */
export const GRIFF_HALTE_MS = 150;
const klemme01 = { min: 0, max: 1 };

interface ModZielPlugin { insert: string; index: number; versatz: number | null }   // versatz null: a modulator of it fell silent

export class PluginLanenSpieler {
  private readonly dep: LanenAbhaengig;
  private zuletzt = new Map<string, number>();   // `${insert}.${index}` -> last value sent
  private letzterBeat: number | null = null;
  private readonly modAus = new Map<number, { wert: number; ms: number }>();   // nr -> the latest /zustand/mod output and when it came
  private readonly basisJe = new Map<string, Map<string, number>>();            // project -> `${insert}.${index}` -> the unmodulated value (lane, knob, plugin)
  private readonly basisFrage = new Set<string>();
  private kennung = '';
  private readonly versetzt = new Set<string>();   // moved away from the base by a modulator: the base goes back when the modulator leaves
  private readonly zurueck = new Set<string>();    // given back to the base (sent again if the host drops it); the plugin is asked anew next time
  private readonly halte = new Map<string, number>();   // a hand is on it: no modulation before this time
  private readonly unterwegs = new Map<string, number>();   // hand values sent to the host and not answered yet: no modulation meanwhile
  private readonly griffe = new Map<string, number>();  // counts the hand values per parameter, so an older question to the plugin is dropped
  private modTimer: ReturnType<typeof setInterval> | null = null;

  constructor(dep: LanenAbhaengig) { this.dep = dep; }

  /** the transport plays (the last `/zustand/arr` said so): plugin lanes are in charge of their parameters */
  spielt(): boolean { return this.letzterBeat !== null; }

  zustand(f: Record<string, unknown>): void {
    // status 2: the transport plays; status 3: a special run of the core (real-time export, freeze, tap) reports 3 but carries the true run beat (core arrangement.cpp zustand)
    this.projektPruefen();
    const st = Number(f.status);
    if (st !== 2 && st !== 3) { this.zuletzt.clear(); this.letzterBeat = null; this.modPruefen(); return; }
    const jetzt = Number(f.projekt_beat);
    if (!Number.isFinite(jetzt)) return;
    if (this.letzterBeat === null || jetzt < this.letzterBeat || jetzt - this.letzterBeat > SPRUNG_BEATS) this.zuletzt.clear();   // start, wrap or jump
    this.letzterBeat = jetzt;
    const p = this.dep.projekt();
    if (!p) return;
    const beat = jetzt + VORLAUF_S * this.dep.beatsProSekunde(jetzt);
    const aus = new Map<string, Record<string, number>>();
    const modZiele = this.modZiele(p);
    const mitLane = new Set<string>();
    this.modPruefen();
    for (const { strang } of alleStraenge(p)) {
      for (const l of strang.automation ?? []) {
        const z = pluginZielVon(l.ziel);
        if (!z || !strang.inserts?.some((i) => i.id === z.insert && i.art === 'host') || l.punkte.length === 0) continue;
        const roh = laneWert(l.punkte, beat, l.ziel);
        const schluessel = `${z.insert}.${z.index}`, alt = this.zuletzt.get(schluessel);
        this.basis.set(schluessel, roh);
        mitLane.add(schluessel);
        this.zurueck.delete(schluessel);   // the lane carries it now: an older give-back is over
        const v = modZiele.get(schluessel)?.versatz;
        const w = v === undefined || v === null ? roh : modWert(roh, v, klemme01);
        if (v === undefined || v === null) this.versetzt.delete(schluessel); else this.versetzt.add(schluessel);
        if (alt !== undefined && Math.abs(alt - w) <= AENDERUNG) continue;
        this.zuletzt.set(schluessel, w);
        const m = aus.get(z.insert) ?? {};
        m[String(z.index)] = w;
        aus.set(z.insert, m);
      }
    }
    this.modSchritt(modZiele, mitLane, aus);
    this.schicken(aus);
  }

  /** `/zustand/mod` (strand 6): the core's output of modulator `nr` (-1..1 before depth; the follower 0..1) */
  mod(f: Record<string, unknown>): void {
    const nr = Number(f.nr), wert = Number(f.wert);
    if (!Number.isFinite(nr) || !Number.isFinite(wert)) return;
    this.modAus.set(nr, { wert, ms: this.jetzt() });
    this.modPruefen();
  }

  /** a basis that the server learned from elsewhere (the knob rows forward a value to the plugin): the modulation swings around it */
  basisSetzen(insertId: string, werte: Record<string, number>): void {
    this.projektPruefen();
    for (const [i, w] of Object.entries(werte)) {
      if (!Number.isFinite(w)) continue;
      this.basis.set(`${insertId}.${i}`, w);
      this.zurueck.delete(`${insertId}.${i}`);
    }
  }

  /** a hand value reached the plugin (panel, agent, knob): the modulation swings around it from now on. `abbildung: 1`: the position is one of the
   *  described mapping, not the value the lanes and modulators mean: the modulation rests and then asks the plugin what it reads */
  handGriff(insertId: string, werte: Record<string, number>, abbildung: 0 | 1 = 0): void {
    this.projektPruefen();
    const p = this.dep.projekt();
    const ziele = p ? this.modZiele(p) : new Map<string, ModZielPlugin>();
    for (const [i, w] of Object.entries(werte)) {
      const schluessel = `${insertId}.${i}`;
      this.versetzt.delete(schluessel);
      this.zurueck.delete(schluessel);
      this.griffe.set(schluessel, (this.griffe.get(schluessel) ?? 0) + 1);
      // nothing swings: no centre is kept (the value may be turned in the plugin window), the plugin is asked when a modulator comes
      if (!ziele.has(schluessel)) { this.halte.delete(schluessel); this.basis.delete(schluessel); continue; }
      this.zuletzt.delete(schluessel);
      if (abbildung !== 1) { this.halte.delete(schluessel); this.basis.set(schluessel, Math.min(1, Math.max(0, w))); }
      else this.halte.set(schluessel, this.jetzt() + GRIFF_HALTE_MS);
    }
  }

  /** a hand value in the described mapping is on its way to the plugin: the modulation rests from now on, not only once the host answered (a swing
   *  value sent in between would overwrite it and then be learned as the centre). `halten`: the modulated indices; `fertig`: the answer is here */
  griffKommt(insertId: string, werte: Record<string, number>, abbildung: 0 | 1): { halten: string[]; fertig(): void } | undefined {
    if (abbildung !== 1) return undefined;   // the older mapping: the value itself becomes the centre, a swing sent in between does no harm
    this.projektPruefen();
    const p = this.dep.projekt();
    const ziele = p ? this.modZiele(p) : null;
    const halten = Object.keys(werte).filter((i) => ziele?.has(`${insertId}.${i}`));
    const schluessel = halten.map((i) => `${insertId}.${i}`);
    for (const k of schluessel) this.unterwegs.set(k, (this.unterwegs.get(k) ?? 0) + 1);
    return { halten, fertig: () => {
      for (const k of schluessel) {
        const n = (this.unterwegs.get(k) ?? 1) - 1;
        if (n > 0) this.unterwegs.set(k, n); else this.unterwegs.delete(k);
        this.zuletzt.delete(k);   // a waiting value was dropped for the hand: what holds now is sent again
      }
    } };
  }

  /** what was sent did not arrive (a starting, restarted or slow host): the next step sends it again. Without `indizes` the host turned ready anew:
   *  a base that was given back once stays given back, its parameter may have been turned in the plugin window since */
  vergiss(insertId: string, indizes?: readonly string[]): void {
    const gemeint = (k: string): boolean => k.startsWith(`${insertId}.`) && (!indizes || indizes.includes(k.slice(insertId.length + 1)));
    for (const k of [...this.zuletzt.keys()]) if (gemeint(k)) this.zuletzt.delete(k);
    if (!indizes) return;
    for (const k of [...this.zurueck]) if (gemeint(k)) { this.zurueck.delete(k); this.versetzt.add(k); }
  }

  modTimerLaeuft(): boolean { return this.modTimer !== null; }

  /** stops the timer (shutdown) */
  halt(): void { if (this.modTimer) { clearInterval(this.modTimer); this.modTimer = null; } }

  /** one modulation step while the transport stands (the timer; while it plays `zustand` carries the modulation) */
  modTick(): void {
    this.projektPruefen();
    if (this.letzterBeat !== null) return;
    const p = this.dep.projekt();
    if (!p) return;
    const aus = new Map<string, Record<string, number>>();
    this.modSchritt(this.modZiele(p), new Set(), aus);
    this.schicken(aus);
  }

  private jetzt(): number { return this.dep.jetzt ? this.dep.jetzt() : Date.now(); }

  private get basis(): Map<string, number> {
    let m = this.basisJe.get(this.kennung);
    if (!m) { m = new Map(); this.basisJe.set(this.kennung, m); }
    return m;
  }

  /** another project (or none): what was sent, moved or held belongs to the one before */
  private projektPruefen(): void {
    const k = this.dep.kennung?.() ?? '';
    if (k === this.kennung) return;
    this.kennung = k;
    this.zuletzt.clear(); this.versetzt.clear(); this.zurueck.clear(); this.halte.clear();
  }

  private schicken(aus: Map<string, Record<string, number>>): void {
    for (const [id, werte] of aus) this.dep.senden(id, werte);
  }

  private dazu(aus: Map<string, Record<string, number>>, schluessel: string, w: number): void {
    this.zuletzt.set(schluessel, w);
    const punkt = schluessel.lastIndexOf('.'), insert = schluessel.slice(0, punkt);
    const m = aus.get(insert) ?? {};
    m[schluessel.slice(punkt + 1)] = w;
    aus.set(insert, m);
  }

  /** a modulator was switched off or removed: its parameters go back to their base, once */
  private zurueckgeben(ziele: Map<string, ModZielPlugin>, mitLane: Set<string>, aus: Map<string, Record<string, number>>): void {
    for (const schluessel of [...this.versetzt]) {
      if (ziele.has(schluessel) || mitLane.has(schluessel) || this.unterwegs.has(schluessel)) continue;
      this.versetzt.delete(schluessel);
      const b = this.basis.get(schluessel);
      if (b === undefined) continue;
      this.zurueck.add(schluessel);
      this.dazu(aus, schluessel, b);
    }
  }

  /** the 50 Hz timer exists only while a switched-on modulator has a plugin target and the transport stands */
  private modPruefen(): void {
    this.projektPruefen();
    const p = this.dep.projekt();
    const ziele = p ? this.modZiele(p) : null;
    if (this.letzterBeat === null && ziele) {   // while it stands, the last modulator leaving stops the timer: give back first
      const aus = new Map<string, Record<string, number>>();
      this.zurueckgeben(ziele, new Set(), aus);
      this.schicken(aus);
    }
    const noetig = this.letzterBeat === null && !!ziele && ziele.size > 0;
    if (noetig && !this.modTimer) { this.modTimer = setInterval(() => this.modTick(), MOD_TAKT_MS); this.modTimer.unref?.(); }
    else if (!noetig && this.modTimer) { clearInterval(this.modTimer); this.modTimer = null; }
  }

  /** every plugin parameter that a switched-on modulator drives, with the summed offset (null: a contributing modulator has no fresh output) */
  private modZiele(p: Projekt): Map<string, ModZielPlugin> {
    const aus = new Map<string, ModZielPlugin>();
    const jetzt = this.jetzt();
    for (const m of p.modulatoren ?? []) {
      if (m.an === false) continue;
      const o = this.modAus.get(m.nr);
      for (const z of m.ziele) {
        const pz = pluginZielVon(z.ziel);
        if (!pz) continue;
        const strang = alleStraenge(p).find((x) => x.strang.id === z.strang_id)?.strang;
        if (!strang?.inserts?.some((i) => i.id === pz.insert && i.art === 'host')) continue;
        const schluessel = `${pz.insert}.${pz.index}`;
        const alt = aus.get(schluessel);
        const frisch = o !== undefined && jetzt - o.ms <= MOD_FRIST_MS;
        const v = !frisch ? null : m.art === 'folger' ? z.tiefe * o.wert : modVersatz(o.wert, z.tiefe, z.polaritaet === 'uni');
        const summe = alt === undefined ? v : alt.versatz === null || v === null ? null : alt.versatz + v;
        aus.set(schluessel, { insert: pz.insert, index: pz.index, versatz: o === undefined ? null : summe });
      }
    }
    return aus;
  }

  /** sends base + offset for the modulated parameters that no lane carries this tick (unchanged values are not resent); a silent modulator: the base once */
  private modSchritt(ziele: Map<string, ModZielPlugin>, mitLane: Set<string>, aus: Map<string, Record<string, number>>): void {
    for (const [schluessel, z] of ziele) {
      if (mitLane.has(schluessel) || this.unterwegs.has(schluessel)) continue;
      const bis = this.halte.get(schluessel);
      if (bis !== undefined) {
        if (this.jetzt() < bis) continue;
        this.halte.delete(schluessel);
        if (this.dep.parameterWert) this.basis.delete(schluessel);   // the hand is gone: ask what the plugin reads now
      }
      if (this.zurueck.delete(schluessel) && this.dep.parameterWert) this.basis.delete(schluessel);   // back again: it may have been turned since
      const b = this.basis.get(schluessel);
      if (b === undefined) { this.basisHolen(schluessel, z); continue; }
      const w = z.versatz === null ? b : modWert(b, z.versatz, klemme01);
      if (z.versatz === null) this.versetzt.delete(schluessel); else this.versetzt.add(schluessel);
      const alt = this.zuletzt.get(schluessel);
      if (alt !== undefined && Math.abs(alt - w) <= AENDERUNG) continue;
      this.dazu(aus, schluessel, w);
    }
    this.zurueckgeben(ziele, mitLane, aus);
  }

  /** no base known (no lane, no knob move yet): ask the plugin once; modulation starts when the value is here */
  private basisHolen(schluessel: string, z: ModZielPlugin): void {
    const frage = `${this.kennung}|${schluessel}`;
    if (!this.dep.parameterWert || this.basisFrage.has(frage)) return;
    this.basisFrage.add(frage);
    const basis = this.basis, griff = this.griffe.get(schluessel);
    void this.dep.parameterWert(z.insert, z.index).then((w) => {
      if (this.griffe.get(schluessel) !== griff) return;   // a hand value came after the question
      if (typeof w === 'number' && Number.isFinite(w) && !basis.has(schluessel)) basis.set(schluessel, Math.min(1, Math.max(0, w)));
    }).catch(() => undefined).finally(() => this.basisFrage.delete(frage));
  }
}
