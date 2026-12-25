// One stream of the multi-stream erzeuger (S18): pattern file, planner, status files and heartbeat of ONE stream. The
// logic is the per-stream part of generator.mjs (which stays untouched, so streams 1..3 and the running studio keep their
// exact code); the socket, the hello and the clock belong to the process (generator_bk.mjs). MIDI streams only: there is
// no kit, notes go to a midi:<port>:<channel> target (or a bk: graph once the page has put one on the channel).
import fs from 'node:fs';
import path from 'node:path';
import { kodiere } from '../../contract/mock_core/osc.mjs';
import { kompiliere } from './compile.mjs';
import { Planer } from './planner.mjs';
import { schreibeStatus, schreibeLebt, leseVersatz } from './pattern_state.mjs';
import { blendBeginn, leseLandung } from './group_storage.mjs';
import { entscheide, ankerBeat, standNach, standVerpasst } from './landung.mjs';
import { leseHarmonie, HARMONIE_DATEI } from './harmonie_file.mjs';
import { leseTaktart, TAKTART_DATEI } from './taktart_file.mjs';
import { leseFelder, FELDER_DATEI, FILTERZIEL_ALIAS } from './fields_file.mjs';
import { taubGruende } from './fields_bekannt.mjs';

export class StromLauf {
  /**
   * @param {{strom: number, ziel: string, ordner: string, sende: (buf: Buffer) => void,
   *          beatJetzt: () => (number|null), log: (t: string) => void, jetztUs?: () => number}} o
   *   beatJetzt returns null before the first /uhr.
   */
  constructor({ strom, ziel, ordner, sende, beatJetzt, log, jetztUs = () => Number(process.hrtime.bigint() / 1000n) }) {
    this.strom = strom;
    this.ziel = ziel;
    this.ordner = ordner;
    this.muster = path.join(ordner, 'strom1.js');
    this.sende = sende;
    this.beatJetzt = beatJetzt;
    this.logRoh = log;
    this.taktartPfad = path.join(ordner, TAKTART_DATEI);
    this.harmoniePfad = path.join(ordner, HARMONIE_DATEI);
    this.felderPfad = path.join(ordner, FELDER_DATEI);
    this.filterzielPfad = this.felderPfad;   // name kept for generator_bk.mjs (it watches this path); the alias file is aliasPfad
    this.aliasPfad = path.join(ordner, FILTERZIEL_ALIAS);
    this.planer = new Planer({ strom, kit: { midi: true }, sende, jetztUs, taktart: leseTaktart(ordner, 4), lane: leseHarmonie(ordner, []), tabelle: leseFelder(ordner, null) });
    this.id = BigInt(Date.now()) * 1000n + BigInt(strom);   // per-stream ids stay distinct inside one process
    this.letzterStand = { taub: [], taub_muster: null };
    this.gemeldet = { nr: 0, n: 0, u: 0, a: 0, p: 0, gen: 0 };   // pattern, deaf field count, over-count field count and table generation (D4) that status.json already carries
  }

  log(t) { this.logRoh(`stream ${this.strom}: ${t}`); }

  stromMelden() {
    this.sende(kodiere('/erz/strom', 'hsis', [++this.id, 'erzeuger', this.strom, this.ziel]));
  }

  status(stand) {
    try { schreibeStatus(this.ordner, stand); } catch (e) { this.log(`status.json: ${e.message}`); }
  }

  /** Heartbeat, written per bar and every 2 s between the bars. Without write permission the process keeps running, the page then reports "no erzeuger". */
  lebt(zeit = Date.now()) {
    try { schreibeLebt(this.ordner, { strom: this.strom, ziel: this.ziel }, zeit); } catch (e) { this.log(`lebt.json: ${e.message}`); }
  }

  /** Read strom1.js; a new valid pattern applies from the next bar, a broken one keeps the old pattern. */
  musterLesen(erstes = false) {   // erstes: the read from the first /uhr after start (a stored landing beat is stale then)
    let text;
    try {
      text = fs.readFileSync(this.muster, 'utf8');
    } catch {
      return;   // no pattern yet: silence
    }
    const landung = leseLandung(this.ordner);
    const art = entscheide({ landung, erstesLesen: erstes, nr: this.planer.nr });
    if (art === 'ignorieren') return;   // restore after a missed group landing: the pattern that plays stays
    const jetzt = this.beatJetzt();
    const jetztB = jetzt === null ? -Infinity : jetzt;
    const vorab = this.planer.abFuer(jetztB);
    const versatz = leseVersatz(this.ordner);
    // the anchor (.rein/.raus, ANKER) is the switch bar, or the one a shifted rewrite carried: compile in inner time, .late(versatz) moves it back
    const anker = blendBeginn(this.ordner, ankerBeat({ art, zielBeat: landung?.ziel_beat, vorab }), erstes);
    const r = kompiliere(text, { anker: (Number.isFinite(anker) ? anker / this.planer.proTakt : 0) - versatz });
    if (r.fehler) {
      this.log(`${this.muster}: ${r.fehler} (the old pattern stays)`);
      this.status(this.letzterStand = { ...this.letzterStand, nr: this.planer.nr, ab_beat: null, fehler: r.fehler });
      return;
    }
    // the landing check reads the clock again AFTER the synchronous compile, so the compile time counts against the reserve
    const jetztZiel = art === 'ziel' ? (() => { const j = this.beatJetzt(); return j === null ? -Infinity : j; })() : jetztB;
    const ab = art === 'ziel' ? this.planer.setzeAuf(r.muster, jetztZiel, versatz, landung.ziel_beat) : this.planer.setze(r.muster, jetztB, versatz);
    if (ab === null) {   // group landing beat too close or past: the old pattern stays
      this.log(`pattern for group ${landung.gruppe} missed beat ${landung.ziel_beat} (now ${jetztZiel}): the old pattern stays`);
      return this.status(this.letzterStand = standVerpasst(this.letzterStand, { ...landung, beat: jetztZiel }));
    }
    this.log(`pattern ${this.planer.nr} applies from beat ${ab}`);
    this.status(this.letzterStand = standNach(art, landung, this.planer.nr, ab));
  }

  /** The meter file of this stream folder changed (plan studio-taktart). Returns true when the bar length changed; a broken file keeps the old one. */
  taktartLesen() {
    const neu = leseTaktart(this.ordner, this.planer.proTakt);
    if (neu === this.planer.proTakt) return false;
    this.log(`bar ${this.planer.proTakt} -> ${neu} beats`);
    const jetzt = this.beatJetzt();
    this.planer.setzeTaktart(neu, jetzt === null ? -Infinity : jetzt);
    return true;
  }

  /** The lane file harmonie.json changed (strand 7). Returns true when the lane changed; a broken file keeps the old lane. */
  harmonieLesen() {
    const neu = leseHarmonie(this.ordner, this.planer.lane);
    if (JSON.stringify(neu) === JSON.stringify(this.planer.lane)) return false;
    this.log(`harmony lane changed (${neu.length} entries)`);
    const jetzt = this.beatJetzt();
    this.planer.setzeLane(neu, jetzt === null ? -Infinity : jetzt);
    return true;
  }

  /** The file felder.json (or its alias filterziel.json) changed. Returns true when the table changed; a broken file keeps the old one. */
  felderLesen() {
    const neu = leseFelder(this.ordner, this.planer.tabelle);
    const jetzt = this.beatJetzt();
    if (!this.planer.setzeFelder(neu, jetzt === null ? -Infinity : jetzt)) return false;
    this.log(`field table: ${neu ? neu.instrument.art : 'none'}`);
    this.felderMelden();   // D4: the deaf fields follow the new table at once, not at the next bar
    return true;
  }

  filterzielLesen() { return this.felderLesen(); }   // name of spec stromfilter (generator_bk.mjs)

  /** Write the clash count of the latest window into status.json when it changed (absent without a lane). */
  harmonieMelden() {
    const h = this.planer.harmonie ?? undefined;
    if (JSON.stringify(h) === JSON.stringify(this.letzterStand.harmonie)) return;
    const { harmonie, ...rest } = this.letzterStand;
    this.status(this.letzterStand = h ? { ...rest, harmonie: h } : rest);
  }

  /** Bar n: send the next two bars (see Planer.takt), report deaf fields, write the heartbeat. */
  takt(n) {
    try {
      this.planer.takt(n);
    } catch (e) {   // a throw (too many events on one beat) must not end the process
      this.log(`bar ${n} not sent: ${e.message} (the process keeps running)`);
    }
    this.felderMelden();
    this.harmonieMelden();
    this.lebt();
  }

  felderMelden() {
    const p = this.planer;
    if (!p.nr) return;
    const gleich = this.gemeldet.nr === p.nr && this.gemeldet.gen === p.zielGen;   // a changed table (D4) is a new report, also when the set shrank
    const zuwachs = p.felder.size > (gleich ? this.gemeldet.n : 0);
    const mehrUeber = p.ueberzaehlig.size > (gleich ? this.gemeldet.u : 0);
    const mehrAusser = p.ausserhalb.size > (gleich ? this.gemeldet.a : 0);
    const mehrPaare = p.ueberzaehligPaare > (gleich ? this.gemeldet.p : 0);
    const mehrNoten = p.ueberzaehligNoten > (gleich ? this.gemeldet.k : 0);
    if (gleich && !zuwachs && !mehrUeber && !mehrAusser && !mehrPaare && !mehrNoten) return;
    this.gemeldet = { nr: p.nr, n: p.felder.size, u: p.ueberzaehlig.size, a: p.ausserhalb.size, p: p.ueberzaehligPaare, k: p.ueberzaehligNoten, gen: p.zielGen };
    if (mehrNoten) this.log(`pattern ${p.nr}: ${p.ueberzaehligNoten} notes dropped (one beat holds more than a bundle)`);
    if (zuwachs) this.log(`pattern ${p.nr}: Strudel fields without a way into the kern (they do not sound): ${[...p.felder].join(', ')}`);
    if (mehrUeber) this.log(`pattern ${p.nr}: more than 4 controls in one event, counted and not sent: ${[...p.ueberzaehlig].join(', ')}`);
    if (mehrAusser) this.log(`pattern ${p.nr}: notes outside 0..127 are dropped: ${[...p.ausserhalb].join(', ')}`);
    if (mehrPaare) this.log(`pattern ${p.nr}: ${p.ueberzaehligPaare} parameter pairs of the lowest priority dropped (one beat does not fit a bundle)`);
    const { ueberzaehlig, ausserhalb, ueberzaehlig_paare, ueberzaehlig_noten, ...rest } = this.letzterStand;
    this.letzterStand = { ...rest, taub: [...p.felder], taub_gruende: taubGruende([...p.felder], !!p.kit?.midi, p.tabelle), taub_muster: p.nr,
      ...(p.ueberzaehlig.size ? { ueberzaehlig: p.ueberzaehlig.size } : {}),
      ...(p.ausserhalb.size ? { ausserhalb: [...p.ausserhalb] } : {}),
      ...(p.ueberzaehligPaare ? { ueberzaehlig_paare: p.ueberzaehligPaare } : {}), ...(p.ueberzaehligNoten ? { ueberzaehlig_noten: p.ueberzaehligNoten } : {}) };
    this.status(this.letzterStand);
  }

  /** The kern restarted: the stream and the queue are gone. */
  neustart() {
    this.stromMelden();
    this.planer.vergiss();
  }
}
