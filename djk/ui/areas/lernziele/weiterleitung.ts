// Learn page targets: the forwarding. A learn entry whose target the page server owns is not run by the core; the core reports the press as
// `/e/seitenziel` (fields ziel, wert, quelle, sample, beat). Here a press of a hot cue, loop or jump target is carried out through the deck
// functions of the DJ page (same checks, same answers), as Andreas' hand: the Traktor way of the desk (`deck_page.py`), so both meet one behaviour.
// Releases are ignored. A live recorder target (`aufnahme/<aktion>`, S6) goes to areas/lernziele/recording.ts, a drum rack knob (`strom/<n>/rack/<key>`, W1-F) to areas/rack/lernen.ts. Calls of one deck run one after the other (a promise chain per deck); nothing throws out of the event hook. A jump answers only once the
// core has run it on the beat grid, so jump presses that arrive meanwhile are added up into one following jump: none is lost and none waits a grid step of its own.
import type { DeckBruecke } from '../../http/router.ts';
import type { Slot } from '../../project/live.ts';
import type { Stem } from '../../project/stems.ts';
import { BLEND, LOOP_EDGE, grabPlace, PLAN_NOT } from '../learn/targets.ts';
import { AufnahmeAktionen, type AufnahmeZugang, type Ergebnis } from './recording.ts';
import { RISER_PRAEFIX, RiserLernen, type RiserZugang } from './riser.ts';
import { THROW_PREFIX, SendThrows, type ThrowAccess } from './send_throw.ts';
import type { HandRows } from '../../hand_rows.ts';
import { verhaltenZiel } from '../../verhalten/targets.ts';
import { PAD_ZIEL } from '../xy_pad/lernziel.ts';
import { numberPattern, pultContainerPlayer, pultPlaceIds, pultPlayers } from '../../../contract/pult.ts';
import { LIFE_TARGET } from '../../project/machine_life.ts';

export const LOOP_BEATS = 4;     // the desk's default loop size (pult_bridge.py)
export const SPRUNG_BEATS = 4;   // jump +/- in beats
const RASTER = 1;                // the desk works on the beat grid
const GRIFF_RUHE_MS = 400;       // as in areas/live/blend.ts: a knob gesture ends after this long without a value
const LOG_PAUSE_MS = 60_000;     // one "no effect" line per target and minute
/** A learn target of a deck: the player number comes from the pult module; hotcue/<1..8> counts hotcues, not an entity. */
export const DECK_AKTION = new RegExp(String.raw`^deck\/(${numberPattern(1, pultPlayers)})\/(hotcue\/([1-8])|loop|sprung_plus|sprung_minus)$`);

/** A part of the page server with learned keys that are held: press and release reach it. */
export interface HeldKeys { learned(ziel: string, wert: number, input: number): boolean }

export interface LernzielOptionen {
  deck: () => DeckBruecke | undefined;
  log: (zeile: Record<string, unknown>) => void;
  /** The dub desk (areas/desk); without it a `modul/desk/...` target does nothing. */
  desk?: () => HeldKeys | undefined;
  /** Tweak and snap back (areas/snap_back): the held keys modul/snap/<place>. */
  snap?: () => HeldKeys | undefined;
  /** GRAB (areas/live/grab.ts); without it a `modul/grab/<place>` target does nothing. */
  grab?: () => { learned(place: number): void } | undefined;
  /** The blend of the live modules (areas/live/blend.ts); without it a blend target does nothing. */
  blend?: () => { greife(slot: Slot, stem: Stem, wert: number): boolean | void } | undefined;
  /** The learn side of the drum rack (areas/rack/learn.ts); without it a `strom/<n>/rack/<key>` target does nothing. */
  rack?: () => { greife(ziel: string, wert: number): boolean | void } | undefined;
  /** The machine area (areas/live/machine.ts); without it an `aufnahme/<aktion>` target does nothing. */
  aufnahme?: () => AufnahmeZugang | undefined;
  /** The behaviour layer of the Strudel streams (`modul/strudel/...`); without it such a target does nothing. */
  verhalten?: () => { greife(ziel: string, wert: number): boolean | void } | undefined;
  /** The riser sampler area (areas/riser/area.ts); without it a `modul/<X>/riser/...` target does nothing. */
  riser?: () => RiserZugang | undefined;
  /** LIFE of the machine places (areas/live/machine_life.ts); without it a `modul/<X>/life/...` target does nothing. */
  life?: () => { greife(ziel: string, wert: number, refused?: () => void): boolean } | undefined;
  /** The two knobs of the pattern swarm (areas/live/schwarm_button.ts); without it a `modul/schwarm/...` target does nothing. */
  schwarm?: () => { greife(ziel: string, wert: number): boolean | void } | undefined;
  /** Test hook: the quiet time that ends a riser knob gesture (default 600 ms). */
  riserRuheMs?: number;
  /** The XY pad (areas/xy_pad/area.ts); without it a `modul/pad/<x|y>` target does nothing. */
  pad?: () => { lern(achse: 'x' | 'y', wert: number): boolean | void } | undefined;
  /** The control table for held send throws (send_throw.ts); without it a `modul/throw/...` target does nothing. */
  throws?: () => ThrowAccess | undefined;
  /** The file held throws are kept in across a restart of the page server. */
  throwsFile?: () => string | undefined;
  /** The held keys shared with the dub desk (hand_rows.ts): a desk key and a throw on one send know the same value from before. */
  hand?: HandRows;
  /** The agent's holds, so that a learned throw takes one over (send_throw.ts). */
  throwsAgentBack?: (row: string) => number | undefined;
  /** The visible plan (areas/fahrplan); without it the `modul/cypher/not` target does nothing. */
  plan?: () => { taste(): void } | undefined;
}

type Antwort = { code: number; j: unknown };
type Aktion = { deck: number; lauf: (b: DeckBruecke) => Promise<Antwort> };
type Sprung = { deck: number; lauf?: never; schritt: 1 | -1 };
/** Jump presses of one deck that wait together: the net number of jumps and the target of every press. */
type Wartend = { schritte: number; druecke: string[] };

export class LernzielWeiterleitung {
  private readonly o: LernzielOptionen;
  private readonly kette = new Map<number, Promise<void>>();
  private readonly wartend = new Map<number, Wartend>();   // per deck: the queued jump that a further jump press still joins
  private readonly geloggt = new Map<string, number>();
  private readonly griffZeit = new Map<string, number>();   // target -> time of its last blend value
  private readonly zahlen = { ausgefuehrt: 0, abgelehnt: 0, ohne_wirkung: 0 };
  private readonly rec: AufnahmeAktionen;
  private readonly riser: RiserLernen;
  private readonly throws: SendThrows;
  constructor(o: LernzielOptionen) {
    this.o = o; this.rec = new AufnahmeAktionen(() => o.aufnahme?.());
    this.throws = new SendThrows({ zugang: () => o.throws?.(), log: o.log, fertig: (ok) => { if (ok) this.zahlen.ausgefuehrt++; else this.zahlen.abgelehnt++; },
      ...(o.throwsFile ? { datei: o.throwsFile } : {}), ...(o.hand ? { hand: o.hand } : {}), ...(o.throwsAgentBack ? { agentBack: o.throwsAgentBack } : {}) });
    this.riser = new RiserLernen({
      zugang: () => o.riser?.(), fertig: (z, e) => this.riserErgebnis(z, e), ...(o.riserRuheMs === undefined ? {} : { ruheMs: o.riserRuheMs }),
    });
  }

  /** Resolves when every riser press and ended knob gesture so far has run (tests). */
  riserLeer(): Promise<void> { return this.riser.leer(); }
  /** Resolves when every throw press and release so far has been written (tests). */
  throwsIdle(): Promise<void> { return this.throws.leer(); }

  /** Counts since start: carried out, refused (answer >= 400, a throw, or a blend gesture greife() refused; a blend gesture counts once), and targets the page does not act on. */
  zaehler(): { ausgefuehrt: number; abgelehnt: number; ohne_wirkung: number } { return { ...this.zahlen }; }

  ereignis(adresse: string, f: Record<string, unknown>): void {
    if (adresse === '/k/willkommen') { this.throws.willkommen(); return; }   // this server is new to the core: close what an earlier one held
    if (adresse === '/zustand/ein') { this.throws.eingaenge(Number(f.verbunden)); return; }   // unplugged: its held throws let go
    if (adresse !== '/e/seitenziel' || typeof f.ziel !== 'string') return;
    if (f.ziel.startsWith('modul/practice/')) return;   // the practice room hears its key itself (areas/practice/area.ts)
    if (f.ziel.startsWith('modul/desk/')) { this.heldGrip(this.o.desk?.(), f.ziel, Number(f.wert), Number(f.quelle)); return; }
    if (f.ziel.startsWith('modul/snap/')) { this.heldGrip(this.o.snap?.(), f.ziel, Number(f.wert), Number(f.quelle)); return; }
    if (RISER_PRAEFIX.test(f.ziel)) { this.riser.behandle(f.ziel, Number(f.wert)); return; }
    if (PAD_ZIEL.test(f.ziel)) { this.padGriff(f.ziel, Number(f.wert)); return; }
    if (LIFE_TARGET.test(f.ziel)) { this.lifeGriff(f.ziel, Number(f.wert)); return; }   // a release counts too: AGAIN is held
    if (f.ziel.startsWith(THROW_PREFIX)) { this.throws.behandle(f.ziel, Number(f.wert), Number(f.quelle)); return; }
    if (f.ziel.startsWith('modul/strudel/')) { this.verhaltenGriff(f.ziel, Number(f.wert)); return; }
    const grab = grabPlace(f.ziel);
    if (grab !== null) {   // a press grabs; the release says nothing
      if (Number(f.wert) !== 1) return;
      const g = this.o.grab?.();
      if (g) { this.zahlen.ausgefuehrt++; g.learned(grab); } else this.ohneWirkung(f.ziel);
      return;
    }
    if (f.ziel === PLAN_NOT) { if (Number(f.wert) === 1) { this.o.plan?.()?.taste(); this.zahlen.ausgefuehrt++; } return; }   // NOT of the visible plan, on the press
    if (f.ziel.startsWith('modul/schwarm/')) { this.swarmGrip(f.ziel, Number(f.wert)); return; }
    if (f.ziel.startsWith('modul/') && !LOOP_EDGE.test(f.ziel)) { this.blendGriff(f.ziel, Number(f.wert)); return; }
    if (f.ziel.startsWith('strom/')) { this.rackGriff(f.ziel, Number(f.wert)); return; }
    if (Number(f.wert) !== 1) return;
    if (f.ziel.startsWith('aufnahme/')) { void this.aufnahmeLauf(f.ziel); return; }
    const bruecke = this.o.deck();
    if (!bruecke) return;
    const ziel = f.ziel;
    const a = this.aktion(ziel);
    if (!a) { this.ohneWirkung(ziel); return; }
    if ('schritt' in a) { this.springe(ziel, a, bruecke); return; }
    this.wartend.delete(a.deck);   // a jump pressed after this action stays behind it
    this.anstellen(a.deck, () => this.ausfuehren(ziel, a, bruecke));
  }

  private anstellen(deck: number, lauf: () => Promise<void>): void {
    const dran = (this.kette.get(deck) ?? Promise.resolve()).then(lauf);
    this.kette.set(deck, dran);
    void dran.finally(() => { if (this.kette.get(deck) === dran) this.kette.delete(deck); });
  }

  // A jump on a free deck goes at once; behind a running action it waits, and further jump presses join the one that waits.
  private springe(ziel: string, a: Sprung, b: DeckBruecke): void {
    const offen = this.wartend.get(a.deck);
    if (offen) { offen.schritte += a.schritt; offen.druecke.push(ziel); return; }
    const s: Wartend = { schritte: a.schritt, druecke: [ziel] };
    if (this.kette.has(a.deck)) this.wartend.set(a.deck, s);
    this.anstellen(a.deck, () => {
      if (this.wartend.get(a.deck) === s) this.wartend.delete(a.deck);
      return this.sprungLauf(a.deck, s, b);
    });
  }

  private async sprungLauf(deck: number, s: Wartend, b: DeckBruecke): Promise<void> {
    const weite = Math.abs(s.schritte), art = s.schritte > 0 ? 'plus' : 'minus';
    const ziel = s.druecke.findLast((z) => z.endsWith(art)) ?? s.druecke[0]!;
    this.zahlen.ausgefuehrt += s.druecke.length - weite;   // presses of both directions that cancel each other are carried out
    if (weite === 0) return;
    const lauf = (n: number) => (br: DeckBruecke) => br.sprung({ deck, delta: Math.sign(s.schritte) * n * SPRUNG_BEATS, raster: RASTER, quittung: true });
    if (weite === 1) return this.ausfuehren(ziel, { deck, lauf: lauf(1) }, b);
    // The core takes or refuses a jump as a whole: an added-up one that would leave the track is pressed again step by step, as far as it goes.
    let r: Antwort;
    try { r = await lauf(weite)(b); } catch (e) { this.fehler(ziel, e, weite); return; }
    if (!ohneBewegung(r)) { this.verbuche(ziel, r, weite); return; }
    for (let i = 0; i < weite; i++) {
      try { r = await lauf(1)(b); } catch (e) { this.fehler(ziel, e, weite - i); return; }
      if (ohneBewegung(r)) { this.verbuche(ziel, r, weite - i); return; }
      this.verbuche(ziel, r, 1);
    }
  }

  // `modul/desk/...` (dub desk and morph fader) and `modul/snap/...` (tweak and snap back). Press AND release go through: these keys hold. A press counts once.
  private heldGrip(d: HeldKeys | undefined, ziel: string, wert: number, input: number): void {
    if (!d) return;
    try {
      const ok = d.learned(ziel, wert, input);
      if (!ok) this.ohneWirkung(ziel);
      else if (wert === 1) this.zahlen.ausgefuehrt++;
    } catch (e) {
      this.zahlen.abgelehnt++;
      this.o.log({ typ: 'lernziel_fehler', ziel, fehler: (e as Error)?.message ?? String(e) });
    }
  }

  // `modul/schwarm/...`: a knob of the pattern swarm; one gesture counts once
  private swarmGrip(ziel: string, wert: number): void {
    const s = this.o.schwarm?.();
    if (!s || !Number.isFinite(wert)) return;
    const jetzt = Date.now(), zuletzt = this.griffZeit.get(ziel);
    this.griffZeit.set(ziel, jetzt);
    const neu = zuletzt === undefined || jetzt - zuletzt >= GRIFF_RUHE_MS;
    try {
      const ok = s.greife(ziel, wert) !== false;
      if (neu) { if (ok) this.zahlen.ausgefuehrt++; else this.zahlen.abgelehnt++; }
    } catch (e) {
      if (neu) this.zahlen.abgelehnt++;
      this.o.log({ typ: 'lernziel_fehler', ziel, fehler: (e as Error)?.message ?? String(e) });
    }
  }

  // A CC on modul/<X>/blend/<stem>: every value (art absolut, 0..127) is a step of one knob gesture; areas/live/blend.ts writes the model once at rest.
  private blendGriff(ziel: string, wert: number): void {
    const m = BLEND.exec(ziel);
    if (!m || !Number.isFinite(wert)) { this.ohneWirkung(ziel); return; }
    const b = this.o.blend?.();
    if (!b) return;
    // One gesture counts once, by the answer to its first value; greife() answers false when it refuses (no live project, empty place, no new path, ramp running).
    const jetzt = Date.now(), zuletzt = this.griffZeit.get(ziel);
    this.griffZeit.set(ziel, jetzt);
    const neu = zuletzt === undefined || jetzt - zuletzt >= GRIFF_RUHE_MS;
    try {
      const ok = b.greife(m[1] as Slot, m[2] as Stem, Math.min(1, Math.max(0, wert / 127))) !== false;
      if (neu) { if (ok) this.zahlen.ausgefuehrt++; else this.zahlen.abgelehnt++; }
    } catch (e) {
      if (neu) this.zahlen.abgelehnt++;
      this.o.log({ typ: 'lernziel_fehler', ziel, fehler: (e as Error)?.message ?? String(e) });
    }
  }

  // `modul/<place>/life/...`: the knob counts once per gesture, a key per press (AGAIN also takes its release, which is not counted)
  private lifeGriff(ziel: string, wert: number): void {
    const l = this.o.life?.();
    if (!l) return;
    const knob = ziel.endsWith('/amount'), jetzt = Date.now(), zuletzt = this.griffZeit.get(ziel);
    this.griffZeit.set(ziel, jetzt);
    const zaehlt = knob ? zuletzt === undefined || jetzt - zuletzt >= GRIFF_RUHE_MS : wert === 1;
    // a key that turns out to write nothing answers later: its press counts as refused then (a knob writes long after its gesture was counted)
    const ok = l.greife(ziel, wert, zaehlt && !knob ? () => { this.zahlen.ausgefuehrt--; this.zahlen.abgelehnt++; } : undefined);
    if (zaehlt) { if (ok) this.zahlen.ausgefuehrt++; else this.ohneWirkung(ziel); }
  }

  // `modul/strudel/...`: the behaviour layer (verhalten/targets.ts). A knob (art absolut) gesture counts once like a blend gesture; a switch counts per press, a release is ignored.
  private verhaltenGriff(ziel: string, wert: number): void {
    const z = verhaltenZiel(ziel);
    if (!z || !Number.isFinite(wert)) { this.ohneWirkung(ziel); return; }
    if (z.art === 'taste' && wert !== 1) return;
    const v = this.o.verhalten?.();
    if (!v) return;
    const jetzt = Date.now(), zuletzt = this.griffZeit.get(ziel);
    this.griffZeit.set(ziel, jetzt);
    const neu = z.art === 'taste' || zuletzt === undefined || jetzt - zuletzt >= GRIFF_RUHE_MS;
    try {
      const ok = v.greife(ziel, wert) !== false;
      if (neu) { if (ok) this.zahlen.ausgefuehrt++; else this.zahlen.abgelehnt++; }
    } catch (e) {
      if (neu) this.zahlen.abgelehnt++;
      this.o.log({ typ: 'lernziel_fehler', ziel, fehler: (e as Error)?.message ?? String(e) });
    }
  }

  // A CC on modul/pad/<x|y> (art absolut, 0..127): one knob of the XY pad; a gesture counts once, like a blend gesture.
  private padGriff(ziel: string, wert: number): void {
    const p = this.o.pad?.(), m = PAD_ZIEL.exec(ziel);
    if (!p || !m || !Number.isFinite(wert)) return;
    const jetzt = Date.now(), zuletzt = this.griffZeit.get(ziel);
    this.griffZeit.set(ziel, jetzt);
    const neu = zuletzt === undefined || jetzt - zuletzt >= GRIFF_RUHE_MS;
    try {
      const ok = p.lern(m[1] as 'x' | 'y', Math.min(1, Math.max(0, wert / 127))) !== false;
      if (neu) { if (ok) this.zahlen.ausgefuehrt++; else this.zahlen.abgelehnt++; }
    } catch (e) {
      if (neu) this.zahlen.abgelehnt++;
      this.o.log({ typ: 'lernziel_fehler', ziel, fehler: (e as Error)?.message ?? String(e) });
    }
  }

  // A CC on strom/<n>/rack/<key> (art absolut, 0..127): every value is a step of one knob gesture of the selected pad; areas/rack/learn.ts throttles the writes.
  private rackGriff(ziel: string, wert: number): void {
    const r = this.o.rack?.();
    if (!r) return;
    const jetzt = Date.now(), zuletzt = this.griffZeit.get(ziel);
    this.griffZeit.set(ziel, jetzt);
    const neu = zuletzt === undefined || jetzt - zuletzt >= GRIFF_RUHE_MS;
    try {
      const ok = r.greife(ziel, wert) !== false;
      if (neu) { if (ok) this.zahlen.ausgefuehrt++; else this.zahlen.abgelehnt++; }
    } catch (e) {
      if (neu) this.zahlen.abgelehnt++;
      this.o.log({ typ: 'lernziel_fehler', ziel, fehler: (e as Error)?.message ?? String(e) });
    }
  }

  // `aufnahme/<aktion>`: the live recorder of the machine in front (recording.ts); the presses run in one chain there. Nothing leaves the hook as an exception.
  private async aufnahmeLauf(ziel: string): Promise<void> {
    try {
      const r = await this.rec.fuehreAus(ziel.slice('aufnahme/'.length));
      if (r === null) { if (this.o.aufnahme?.()) this.ohneWirkung(ziel); return; }   // an unknown name, or no machine area (a bare forwarder): nothing to count
      if (r.stand === 'ausgefuehrt') this.zahlen.ausgefuehrt++;
      else if (r.stand === 'ohne_wirkung') this.ohneWirkung(ziel);
      else { this.zahlen.abgelehnt++; this.o.log({ typ: 'lernziel_abgelehnt', ziel, code: r.code, fehler: r.fehler }); }
    } catch (e) {
      this.zahlen.abgelehnt++;
      this.o.log({ typ: 'lernziel_fehler', ziel, fehler: (e as Error)?.message ?? String(e) });
    }
  }

  // `modul/<X>/riser/...`: the riser sampler (riser.ts). A press counts once, a knob gesture counts once, when it has ended.
  private riserErgebnis(ziel: string, e: Ergebnis): void {
    if (e.stand === 'ausgefuehrt') this.zahlen.ausgefuehrt++;
    else if (e.stand === 'ohne_wirkung') this.ohneWirkung(ziel);
    else { this.zahlen.abgelehnt++; this.o.log({ typ: 'lernziel_abgelehnt', ziel, code: e.code, fehler: e.fehler }); }
  }

  private aktion(ziel: string): Aktion | Sprung | null {
    const e = LOOP_EDGE.exec(ziel);
    if (e) {
      const deck = pultContainerPlayer[(pultPlaceIds as readonly string[]).indexOf(e[1]!)]!;   // modul/<X>/loop_in: the deck on place X
      return { deck, lauf: (br) => br.loop({ deck, edge: e[2], raster: RASTER }) };
    }
    const m = DECK_AKTION.exec(ziel);
    if (!m) return null;
    const deck = Number(m[1]);
    const art = m[2] as string;
    if (m[3] !== undefined) {
      const nr = Number(m[3]);
      return { deck, lauf: (br) => {
        if (br.hotcueBelegt(deck, nr)) return br.hotcue({ deck, nr, raster: RASTER, aktion: 'spielen' });
        if (br.loopLaeuft(deck)) return br.hotcue({ deck, nr, raster: RASTER, aktion: 'setzen', aus_loop: true, laenge: LOOP_BEATS });
        return br.hotcue({ deck, nr, raster: RASTER, aktion: 'setzen', art: 'shot' });
      } };
    }
    if (art === 'loop') return { deck, lauf: (br) => br.loop({ deck, laenge: br.loopLaeuft(deck) ? 0 : LOOP_BEATS, raster: RASTER }) };
    return { deck, schritt: art === 'sprung_plus' ? 1 : -1 };
  }

  private async ausfuehren(ziel: string, a: Aktion, b: DeckBruecke): Promise<void> {
    try {
      this.verbuche(ziel, await a.lauf(b), 1);
    } catch (e) {
      this.fehler(ziel, e, 1);
    }
  }

  // The answer of the deck bridge, for `druecke` presses. A jump the bridge answers with bewegt:false (delta 0, or refused by the core at the receipt:
  // quittung) is a target without effect, not a carried-out action; the refusal reason of the core goes into the log line.
  private verbuche(ziel: string, r: Antwort, druecke: number): void {
    const j = r.j as { fehler?: unknown; abgelehnt?: unknown } | null;
    if (ohneBewegung(r)) this.ohneWirkung(ziel, j?.abgelehnt, druecke);
    else if (r.code < 400) this.zahlen.ausgefuehrt += druecke;
    else {
      this.zahlen.abgelehnt += druecke;
      this.o.log({ typ: 'lernziel_abgelehnt', ziel, code: r.code, fehler: j?.fehler });
    }
  }

  private fehler(ziel: string, e: unknown, druecke: number): void {
    this.zahlen.abgelehnt += druecke;
    this.o.log({ typ: 'lernziel_fehler', ziel, fehler: (e as Error)?.message ?? String(e) });
  }

  private ohneWirkung(ziel: string, grund?: unknown, druecke = 1): void {
    this.zahlen.ohne_wirkung += druecke;
    const jetzt = Date.now();
    const zuletzt = this.geloggt.get(ziel);
    if (zuletzt !== undefined && jetzt - zuletzt < LOG_PAUSE_MS) return;
    this.geloggt.set(ziel, jetzt);
    this.o.log({ typ: 'lernziel_ohne_wirkung', ziel, ...(typeof grund === 'string' ? { grund } : {}) });
  }
}

const ohneBewegung = (r: Antwort): boolean => r.code < 400 && (r.j as { bewegt?: unknown } | null)?.bewegt === false;
