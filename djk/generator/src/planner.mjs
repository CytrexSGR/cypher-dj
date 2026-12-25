// Planer eines Stroms (Plan 2026-09-27): welcher Muster-Plan ab welchem Beat gilt und welche Fenster zu schicken sind.
// proTakt (default 4) = Beats je Takt und je Strudel-Zyklus. Rein: ohne Netz und Uhr (sende und jetztUs kommen von außen). Je Takt n ersetzt er [4(n+1), 4(n+3)) (ADR 010, zwei
// Takte voraus, wie Probe 06 Strom 1). Ein neues Muster gilt ab dem Takt, der mindestens WECHSEL_ABSTAND Beats entfernt
// ist, und ersetzt sofort, was ab dort schon geschickt wurde.
import { kodiereBundle } from '../../contract/mock_core/osc.mjs';
import { ereignisse, teile, passeAn, kuerze } from './window.mjs';
import { setzeLane } from './strudel.mjs';
import { akkordBei, TON_NAMEN } from '../../ui/public/harmonie.js';
import { ADRESSEN } from '../../contract/osc_addresses.ts';
import { alsTabelle } from './fields_file.mjs';

// Typen aus dem Vertrag, nicht als Literal (Plan-Review Scheibe 3: ein Versatz Node/Kern macht alles stumm)
const T_FENSTER = ADRESSEN['/erz/fenster'].typen.slice(1);
const T_EV = ADRESSEN['/erz/ev'].typen.slice(1);
const T_SCHWANZ = ADRESSEN['/erz/ev'].schwanz;
const T_CC = ADRESSEN['/erz/cc'].typen.slice(1);

export const VORLAUF_TAKTE = 2;
export const STILLE_ZYKLEN = 16;   // a pattern without any onset in this many cycles from ab on counts as silence (stille)
export const FAR_BEATS = 64;       // a horizon this far ahead of the clock cannot come from sending two bars: the clock went back (clockWentBack)
const NEVER_BEAT = 1e12;           // end of the empty window that clears a stream's queue in the core
export const WECHSEL_ABSTAND = 0.25;  // Beats (117 ms bei 128 BPM): so weit vorher muss der Wechsel beim Kern sein

export class Planer {
  constructor({ strom, kit, sende, jetztUs = () => 0, taktart = 4, lane = [], tabelle = null }) {
    this.strom = strom;
    this.proTakt = taktart;       // beats per bar (= beats per Strudel cycle); 4 unless the project meter says otherwise
    this.kit = kit;
    this.sende = sende;
    this.jetztUs = jetztUs;
    this.plan = [];               // [{ab, muster, nr}], ab aufsteigend
    this.horizont = -Infinity;    // bis hierhin ist geschickt
    this.clearFar = false;        // the next bar also empties the core's queue behind its two bars (clockWentBack)
    this.sendung = 0;
    this.nr = 0;
    this.evId = 0;
    this.lane = lane;             // entries of harmonie.json (strand 7); .harm() / .akkordton() read them while this planer queries
    this.tabelle = alsTabelle(tabelle);  // field table of felder.json (role names, k<n>, surge.<param> -> knob or CC); null = those fields are deaf
    this.harmonie = null;         // clash count of the latest window of a MIDI stream: {von_zyklus, bis_zyklus, noten, fremd, fremd_toene}; null without a lane
    this.felder = new Set();      // Strudel-Felder des GELTENDEN Musters ohne Weg in den Kern; wächst über seine Takte, setze() leert es
    this.ueberzaehlig = new Set(); // fields after the fourth control of an event (the core takes 4): counted, reported as status.ueberzaehlig; reset like felder
    this.ueberzaehligPaare = 0;   // pairs of lowest priority dropped because one beat did not fit a bundle (status.ueberzaehlig_paare); grows over the bars, reset like felder
    this.ueberzaehligNoten = 0;   // notes (and CCs) dropped because one beat did not fit a bundle even without pairs (status.ueberzaehlig_noten); reset like felder
    this.ausserhalb = new Set();  // pitches outside 0..127 of an instrument stream (status.ausserhalb, not "unknown in the kit"); reset like felder
    this.zielGen = 0;             // counts table changes (setzeFelder): the deaf-field report writes again when it changed (D4)
  }

  naechsterTakt(jetzt) { return Math.ceil((jetzt + WECHSEL_ABSTAND) / this.proTakt) * this.proTakt; }

  // The first beat line at least WECHSEL_ABSTAND away: a change that must not wait for the bar line (D4) replaces from here.
  naechsterBeat(jetzt) { return Math.ceil(jetzt + WECHSEL_ABSTAND - 1e-9); }

  // Bug t_bffc3708: is the new pattern silence (`silence`, s("~"), ...)? Then notes that already sound must end at ab; a window that only
  // replaces events cannot do that. Any other pattern keeps the ringing notes (they end by their own duration, like in Strudel).
  istStille(muster, ab) {
    try {
      setzeLane(this.lane);
      const von = Number.isFinite(ab) ? ab / this.proTakt : 0;
      // cycle by cycle, out at the first onset: a dense stack costs one cycle here (the 16-cycle query took up to 490 ms, more than WECHSEL_ABSTAND)
      for (let z = 0; z < STILLE_ZYKLEN; z++) if (muster.queryArc(von + z, von + z + 1).some((h) => h.hasOnset())) return false;
      return true;
    } catch {
      return false;
    }
  }

  // Strand 7 task 2.2: the lane file changed. From the first changed cycle on (not before the next bar line) the window already sent is replaced.
  setzeLane(neu, jetzt = -Infinity) {
    const schluessel = (e) => JSON.stringify(e);
    const alt = new Set(this.lane.map(schluessel));
    const neuS = new Set(neu.map(schluessel));
    const geaendert = [...this.lane.filter((e) => !neuS.has(schluessel(e))), ...neu.filter((e) => !alt.has(schluessel(e)))];
    this.lane = neu;
    if (!geaendert.length) return;
    let von = Math.min(...geaendert.map((e) => e.ab_zyklus)) * this.proTakt;
    if (Number.isFinite(jetzt)) von = Math.max(von, this.naechsterTakt(jetzt));
    if (this.plan.length && Number.isFinite(this.horizont) && von < this.horizont) this.schicke(von, this.horizont);
  }

  // The field table file changed (D3/D4): from the next BEAT on (never before) the window already sent is replaced, so events that still carry the
  // old table's knob or CC codes reach the core for at most one beat (a bar line would leave up to a bar of them: they would set and hold
  // knobs of the new graph). zielGen counts the change: the deaf-field report (status.json taub) is written again for the new table.
  setzeFelder(neu, jetzt = -Infinity) {
    neu = alsTabelle(neu);
    if (JSON.stringify(neu) === JSON.stringify(this.tabelle)) return false;
    this.tabelle = neu;
    this.zielGen++;
    this.felder = new Set();   // the deaf set follows the table: the next windows report again
    this.ueberzaehlig = new Set();
    this.ueberzaehligPaare = 0;
    this.ueberzaehligNoten = 0;
    this.ausserhalb = new Set();
    if (this.plan.length && Number.isFinite(this.horizont)) {
      const von = Number.isFinite(jetzt) ? this.naechsterBeat(jetzt) : this.horizont;   // without a clock nothing was sent in time to replace
      if (von < this.horizont) this.schicke(von, this.horizont);
    }
    return true;
  }

  // The kit of the stream changed (kit_ziel or a kit.json): note numbers mean other sounds now, so the window already sent is replaced from the next
  // BEAT on (like setzeFelder); without a clock or a window sent nothing needs replacing.
  setzeKit(kit, jetzt = -Infinity) {
    this.kit = kit;
    if (this.plan.length && Number.isFinite(this.horizont)) {
      const von = Number.isFinite(jetzt) ? this.naechsterBeat(jetzt) : this.horizont;
      if (von < this.horizont) return this.schicke(von, this.horizont);
    }
    return new Set();
  }

  // The beat setze() would pick for a pattern sent at `jetzt` (-Infinity: it applies at once).
  abFuer(jetzt) { return this.plan.length && Number.isFinite(jetzt) ? this.naechsterTakt(jetzt) : -Infinity; }

  // Entries whose successor has begun never sound again (a long set kept every pattern). The oldest one kept also covers what lies before it.
  raeume(jetzt) {
    if (!(Number.isFinite(jetzt) && this.plan[1]?.ab <= jetzt)) return;
    while (this.plan[1]?.ab <= jetzt) this.plan.shift();
    this.plan[0] = { ...this.plan[0], ab: -Infinity };
  }

  // versatz: phase offset in cycles (task 5.1); the pattern plays as muster.late(versatz), its text is untouched.
  setze(muster, jetzt, versatz = 0) {
    if (versatz) muster = muster.late(versatz);
    const ab = this.abFuer(jetzt);
    this.plan = this.plan.filter((p) => p.ab < ab);
    this.plan.push({ ab, muster, nr: ++this.nr, proTakt: this.proTakt });
    this.raeume(jetzt);
    this.felder = new Set();   // neues Muster: Felder des verdrängten gelten nicht mehr
    this.ueberzaehlig = new Set();
    this.ueberzaehligPaare = 0;
    this.ueberzaehligNoten = 0;
    this.ausserhalb = new Set();
    if (Number.isFinite(this.horizont) && Number.isFinite(jetzt)) {
      const von = Number.isFinite(ab) ? ab : this.naechsterTakt(jetzt);
      if (von < this.horizont) this.schicke(von, this.horizont, this.istStille(muster, ab));
    }
    return ab;
  }

  // Strudel common bar: start the pattern exactly at `zielBeat` (a group landing beat) or not at all. Closer than WECHSEL_ABSTAND, past,
  // or without a clock: null, and plan, nr, felder and the windows already sent stay as they are. Else the body of setze() with ab = zielBeat.
  setzeAuf(muster, jetzt, versatz, zielBeat) {
    if (!Number.isFinite(jetzt) || zielBeat < jetzt + WECHSEL_ABSTAND) return null;
    if (versatz) muster = muster.late(versatz);
    const ab = zielBeat;
    this.plan = this.plan.filter((p) => p.ab < ab);
    this.plan.push({ ab, muster, nr: ++this.nr, proTakt: this.proTakt });
    this.raeume(jetzt);
    this.felder = new Set();
    this.ueberzaehlig = new Set();
    this.ueberzaehligPaare = 0;
    this.ueberzaehligNoten = 0;
    this.ausserhalb = new Set();
    if (Number.isFinite(this.horizont) && ab < this.horizont) this.schicke(ab, this.horizont, this.istStille(muster, ab));
    return ab;
  }

  takt(n) {
    const a = this.proTakt * (n + 1);
    const b = this.proTakt * (n + 1 + VORLAUF_TAKTE);
    this.horizont = Math.max(this.horizont, b);
    const unbekannt = this.schicke(a, b);
    if (this.clearFar) {
      this.clearFar = false;
      this.sendeFenster({ ab: b, bis: NEVER_BEAT, evs: [], ccs: [] }, false);
    }
    return unbekannt;
  }

  // Plan studio-taktart M1: the bar length changes from the next bar of the NEW length on (never refused). Plan entries keep the cycle
  // they were planned with; the current pattern continues from `von` with the new cycle and the window already sent is replaced.
  setzeTaktart(proTakt, jetzt) {
    if (proTakt === this.proTakt) return;
    this.proTakt = proTakt;
    const von = Number.isFinite(jetzt) ? this.naechsterTakt(jetzt) : -Infinity;
    const letzt = this.plan.at(-1);
    this.plan = this.plan.filter((p) => p.ab < von);
    if (!letzt) return;
    this.plan.push({ ab: von, muster: letzt.muster, nr: letzt.nr, proTakt });
    if (Number.isFinite(this.horizont) && Number.isFinite(von)) {
      // the new bar line can lie beyond what was already sent (growing bar): start at the old horizon then, so no gap stays silent
      const ab = Math.min(von, this.horizont);
      this.horizont = Math.max(this.horizont, von + VORLAUF_TAKTE * proTakt);
      this.schicke(ab, this.horizont);
    }
  }

  // The kern restarted: nothing counts as sent, and it counts beats from 0 again. Only the latest pattern stays, from now on: an earlier one would
  // play up to a change bar that lies far ahead again.
  vergiss() {
    this.horizont = -Infinity;
    const letzt = this.plan.at(-1);
    if (letzt) this.plan = [{ ...letzt, ab: -Infinity }];
  }

  // t_0bd1b391: a core that starts on a new time axis (generation 0, after a crash loop) counts from 0 again and sends no /e/neustart. The horizon
  // then stayed thousands of beats ahead: every pattern change sent all bars up to it, and those events filled the core's queue (1024 per stream), so
  // the kicks of the next bars found no place. Told by the clock alone, on every /uhr: true = forgotten, the caller sends the next bars at once.
  clockWentBack(jetzt) {
    if (!(this.horizont - jetzt > Math.max(FAR_BEATS, 4 * this.proTakt))) return false;
    this.vergiss();
    this.clearFar = true;
    return true;
  }

  // Notes of a window whose pitch class is not in the lane scale at their cycle (cycles without a lane do not count).
  zaehleFremd(evs, a, b) {
    let noten = 0;
    let fremd = 0;
    const namen = [];
    for (const e of evs) {
      const l = akkordBei(this.lane, Math.floor(e.beat / this.proTakt + 1e-9));
      if (!l?.tonart) continue;
      noten++;
      const pc = e.note % 12;
      if (l.tonart.stufen.some((s) => (l.tonart.grundton + s) % 12 === pc)) continue;
      fremd++;
      const n = TON_NAMEN[pc];
      if (!namen.includes(n) && namen.length < 6) namen.push(n);
    }
    return { von_zyklus: a / this.proTakt, bis_zyklus: b / this.proTakt, noten, fremd, fremd_toene: namen };
  }

  // kappe (4th field of /erz/fenster): the kern ends the notes of this stream that still sound at ab (only the first window, the cut is once)
  schicke(a, b, kappe = false) {
    setzeLane(this.lane);
    const { evs, ccs, unbekannt, felder, ueberzaehlig, ausserhalb } = ereignisse(this.plan, this.kit, a, b, this.proTakt, this.tabelle);
    if (this.kit?.midi) this.harmonie = this.lane.length ? this.zaehleFremd(evs, a, b) : null;
    for (const f of felder) this.felder.add(f);
    for (const f of ueberzaehlig) this.ueberzaehlig.add(f);
    for (const n of ausserhalb) this.ausserhalb.add(n);
    this.ueberzaehligPaare += passeAn(evs, ccs);
    this.ueberzaehligNoten += kuerze(evs, ccs);
    for (const t of teile(evs, a, b, undefined, ccs)) this.sendeFenster(t, kappe && t.ab === a);
    return unbekannt;
  }

  sendeFenster(t, kappe) {
    const n = [['/erz/fenster', T_FENSTER, [this.strom, ++this.sendung, 66, kappe ? 1 : 0, t.ab, t.bis, BigInt(Math.round(this.jetztUs()))]]];
    for (const c of t.ccs) n.push(['/erz/cc', T_CC, [this.strom, ++this.evId, c.cc, c.beat, c.wert]]);   // the CC before the notes of its beat
    for (const e of t.evs) {
      n.push(['/erz/ev', T_EV + T_SCHWANZ.repeat(e.param.length),
        [this.strom, e.muster, ++this.evId, e.note, e.beat, e.dauer, e.velocity, ...e.param.flat()]]);
    }
    this.sende(kodiereBundle(n));
  }
}
