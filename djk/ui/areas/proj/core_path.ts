// Kern-Befehle des Bereichs proj (Spec D1 3.1), nur über den BereichKontext (Spec 2.10): sende mit dem gemeinsamen id-Zähler,
// warteQuittung wie die Bestandsrouten. Jede Methode wartet auf die Quittung und gibt sie zurück; was „gelungen“ heißt, sagt quittungOk.
import type { BereichKontext } from '../../http/router.ts';
import type { Projekt } from '../../project/model.ts';
import { abBeatVon, tempoRampe, type Rampe } from '../../tempo_ramp.ts';
import type { KernLage } from './state.ts';
import type { Soll } from './mapping.ts';
import type { Quelle } from '../../project/history.ts';
import { quittungsFristMs } from './recording_deadline.ts';
import type { StiftAenderung } from '../../project/commands_helpers.ts';
import { szenenBlendeBeats } from './szenen_bar.ts';

export type { Quelle } from '../../project/history.ts';             // eine Definition (history.ts), hier für die Aufrufer des Kern-Wegs
export type Quittung = { status: number; grund: string } | null;
const FEHL_STATUS = new Set([4, 6, 7, 8]);                  // §5.1: verworfen, abgelehnt, abgebrochen, storniert (5 = verspätet ausgeführt)
export const quittungOk = (q: Quittung): boolean => q !== null && !FEHL_STATUS.has(q.status);
// Spec 6.30: eine echte Ablehnung des Kerns (Quittung da, Status 4, 6, 7, 8). null heißt kein Kern (keine Quittung bis zur Frist): das ist
// keine Ablehnung, das Projekt bleibt die Wahrheit, beim nächsten Öffnen gilt 6.21.
export const quittungAbgelehnt = (q: Quittung): boolean => q !== null && FEHL_STATUS.has(q.status);
export interface ReglerErgebnis { pfad: string; wert: number; quittung: Quittung; ok: boolean }
/** /k/teil field 12 of a part that is andreas' hand on the control (§4.3): the core ends cypher's ramps there. Only what he operates carries it. */
export const HAND_GRIP = 'hand';
// warteQuittung kehrt bei der ersten Quittung ≠ 1 zurück, spätestens bei abBeat + ¼ Beat und nach höchstens 4 s. Laden und Start
// quittieren erst am Ende des Ladens bzw. am Einsatz: mit einem weiten abBeat wartet der Bereich dann bis zu diesen 4 s.
const WEIT_BEATS = 16;

// 1.10 slice 3 (P11): the stellwerk holds at most MAX_TEILE = 256 open parts. Opening a maximum project sets 379 controls (41 fader ramps, 114 solo parts
// and 128 send ramps may come on top), so the controls go out in packets of at most this many, and each packet is waited for until its END status.
// Since slice 4a up to 120 insert rows (ten per stage, twelve stages) join them.
export const REGLER_PAKET = 100;

// 1.12 slice 3 (§4.11): the fields /k/arr/auto knows, the one server list; tests/proj_auto_overdriven.test.mjs pins it against osc.json werte.auto_ziel.
// (model.ts AUTO_ZIELE is the longer list of lane targets, including geraet.*; the core override knows only these four)
export const KERN_AUTO_ZIELE = ['fader', 'pan', 'mute', 'solo'] as const;
export const istKernAutoZiel = (z: unknown): z is (typeof KERN_AUTO_ZIELE)[number] => (KERN_AUTO_ZIELE as readonly unknown[]).includes(z);
// How a core refusal of /k/arr/auto reaches the caller: the distinct ones keep their identity, `format` is a server bug (500, the core reason goes along
// as `kern`), every other refusal is a generic 409 auto_abgelehnt
export function autoAblehnung(grund: string): [code: number, fehler: string] {
  if (grund === 'auto_ziel_unbekannt') return [400, 'auto_ziel_unbekannt'];
  if (grund === 'ki_gestoppt') return [409, 'ki_gestoppt'];
  if (grund === 'nur_andreas') return [403, 'nur_andreas'];
  if (grund === 'format') return [500, 'auto_abgelehnt'];
  return [409, 'auto_abgelehnt'];
}

export class KernWeg {
  private readonly ctx: BereichKontext;
  private readonly lage: KernLage;
  private readonly paket: number;
  private readonly bisEnde: boolean;
  private readonly proTakt: () => number;
  locked: ((pfad: string, wert: number) => boolean) | null = null;   // audio inputs: true when the agent may not set this strip row to this value
  // paket / bisEnde: test seams for the negative controls (packet size unlimited, waiting only for the first status)
  constructor(ctx: BereichKontext, lage: KernLage, o: { paket?: number; bisEnde?: boolean; proTakt?: () => number } = {}) {
    this.ctx = ctx; this.lage = lage; this.paket = o.paket ?? REGLER_PAKET; this.bisEnde = o.bisEnde ?? true;
    this.proTakt = o.proTakt ?? ((): number => 4);   // beats per bar of the open project (studio-taktart); the tempo ramp starts on its bar
  }

  private beat(): number { return this.lage.uhr?.beat ?? 0; }
  private bpm(): number { return this.lage.uhr?.bpm ?? 128; }

  // Regler setzen (/k/teil, Dauer 0, ab sofort, Politik 1: zu spät heißt sofort ausgeführt, Quittung 5). Alle parallel, Ergebnis je Pfad.
  // `grip`: these rows are his own edit (only counts with quelle andreas); a restore or housekeeping leaves it out
  async setzeRegler(liste: readonly Soll[], quelle: Quelle, grip = false): Promise<ReglerErgebnis[]> {
    return (await this.setzeReglerPakete(liste, quelle, grip)).ergebnis;
  }
  // In Paketen zu höchstens `paket` Reglern: jedes Paket geht parallel hinaus und wird bis zum Endstatus abgewartet, erst dann das nächste.
  // Abbruch (die späteren Pakete werden NICHT gesendet): ein Paket mit einer Ablehnung (Status 4, 6, 7, 8: der Kern ist voll oder lehnt ab) oder ein
  // Paket, in dem kein einziger Regler eine Quittung bekam (kein Kern). Heilung: das nächste Öffnen setzt alle Regler neu.
  async setzeReglerPakete(liste: readonly Soll[], quelle: Quelle, grip = false): Promise<{ ergebnis: ReglerErgebnis[]; nicht_gesendet: number }> {
    // audio inputs (spec I12): a restore or a scene of the agent does not raise an input that was not released; those rows are answered as refused
    const zu = quelle === 'cypher' && this.locked ? liste.filter((r) => this.locked!(r.pfad, r.wert)) : [];
    if (zu.length) liste = liste.filter((r) => !zu.includes(r));
    const nein = { status: 6, grund: 'eingang_nicht_frei', text: 'this input is not released for Cypher' } as Quittung;
    const ergebnis: ReglerErgebnis[] = zu.map((r) => ({ pfad: r.pfad, wert: r.wert, quittung: nein, ok: false }));
    for (let von = 0; von < liste.length; von += this.paket) {
      const teil = await this.teile(liste.slice(von, von + this.paket), abBeatVon(this.beat(), this.bpm(), 'jetzt'), quelle, grip);
      ergebnis.push(...teil);
      if (teil.some((r) => quittungAbgelehnt(r.quittung)) || teil.every((r) => r.quittung === null)) {
        return { ergebnis, nicht_gesendet: liste.length + zu.length - ergebnis.length };
      }
    }
    return { ergebnis, nicht_gesendet: 0 };
  }
  // Ein Paket als /k/teil, parallel; Quittung je Regler. Cyphers Teile tragen den Plan "cypher" (/k/abbruch trifft sie).
  private async teile(liste: readonly Soll[], ab: number, quelle: Quelle, grip: boolean): Promise<ReglerErgebnis[]> {
    const mark = grip && quelle === 'andreas' ? HAND_GRIP : '';
    const ids = liste.map((r) => this.ctx.sende('/k/teil', { quelle, plan: quelle === 'cypher' ? 'cypher' : '', teil: 0,
      pfad: r.pfad, ab_beat: ab, dauer_beats: 0, nach: r.wert, form: 0, politik: 1, gruppe: '', hoerschein: mark }));
    return Promise.all(liste.map(async (r, i) => {
      const q = await this.ctx.warteQuittung(ids[i], ab, this.bisEnde);
      return { pfad: r.pfad, wert: r.wert, quittung: q, ok: quittungOk(q) };
    }));
  }

  // Kraken patch field (task 4): one /k/arr/stift per pin, in packets of at most `paket` (REGLER_PAKET): each packet goes out in parallel and is
  // awaited before the next
  // (the kern command ring has 256 slots, core.h:257; an overrun is status 4 zu_spaet, which would count as a refusal). Like setzeReglerPakete a packet with a
  // refusal, or in which no pin got a receipt (no core), ends the run: the later packets are not sent and their entries come back with a null receipt.
  // One Quittung per entry, in the order of the list (the entries that were not sent are null).
  async stifte(liste: readonly StiftAenderung[], quelle: Quelle): Promise<Quittung[]> {
    const q: Quittung[] = [];
    for (let von = 0; von < liste.length; von += this.paket) {
      const teil = liste.slice(von, von + this.paket);
      const ids = teil.map((e) => this.ctx.sende('/k/arr/stift', { quelle, spur: e.nr, satz: e.satz, zeile: e.zeile, spalte: e.spalte, wert: e.wert }));
      const antworten = await Promise.all(ids.map((id) => this.ctx.warteQuittung(id, undefined, this.bisEnde)));
      q.push(...antworten);
      if (antworten.some((a) => quittungAbgelehnt(a)) || antworten.every((a) => a === null)) break;
    }
    while (q.length < liste.length) q.push(null);
    return q;
  }

  // The start rows of a graph, sent right behind its load. Due at the beat the core last reported, so they arrive late and are carried out at once
  // (politik 1): the core brings the new graph in 10 ms after the load, and its rows have to be there by then. All of them go out within this call.
  async setzeReglerSofort(liste: readonly Soll[], quelle: Quelle): Promise<ReglerErgebnis[]> {
    const ab = this.beat();
    const ids = liste.map((r) => this.ctx.sende('/k/teil', { quelle, plan: quelle === 'cypher' ? 'cypher' : '', teil: 0,
      pfad: r.pfad, ab_beat: ab, dauer_beats: 0, nach: r.wert, form: 0, politik: 1, gruppe: '', hoerschein: '' }));
    return Promise.all(liste.map(async (r, i) => {
      const q = await this.ctx.warteQuittung(ids[i], ab, this.bisEnde);
      return { pfad: r.pfad, wert: r.wert, quittung: q, ok: quittungOk(q) };
    }));
  }

  // SEQ scenes (D5, D12, D13): one /k/teil per mute row, all at the same ab_beat (the bar `ab` minus the fade lead),
  // plan `plan` (not derived from the source), gruppe '', politik 1.
  // Resolves with the final receipt per MESSAGE id (status 0 = no receipt); the part number nr is not used.
  async szenenTeile(
    plan: string, quelle: Quelle, ab: number, zeilen: readonly { pfad: string; wert: number }[],
  ): Promise<{ id: number; status: number }[]> {
    const schritt = ab - szenenBlendeBeats(this.bpm());   // the step goes out before the bar so that the mute fade ends on it (szenen_bar.ts)
    const ids = zeilen.map((r) => this.ctx.sende('/k/teil', { quelle, plan, teil: 0,
      pfad: r.pfad, ab_beat: schritt, dauer_beats: 0, nach: r.wert, form: 0, politik: 1, gruppe: '', hoerschein: '' }));
    // the default cap of the wait is 4 s; a bar can lie further ahead at a slow tempo, so the cap follows the distance to ab_beat
    const maxMs = Math.max(0, (ab - this.beat()) * 60000 / this.bpm()) + 2000;
    return Promise.all(ids.map(async (id) => ({ id, status: (await this.ctx.warteQuittung(id, ab, this.bisEnde, maxMs))?.status ?? 0 })));
  }
  // SEQ scenes (D9): end every open part of a plan; teile '*' = all of them
  async abbruchPlan(plan: string, quelle: Quelle): Promise<Quittung> {
    const id = this.ctx.sende('/k/abbruch', { quelle, plan, teile: '*' });
    return this.ctx.warteQuittung(id);
  }

  async laden(nr: number, quelle: Quelle): Promise<Quittung> {
    const id = this.ctx.sende('/k/arr/laden', { quelle, nr });
    return this.ctx.warteQuittung(id, this.beat() + WEIT_BEATS);
  }
  // Studio jam: like laden, but the core swaps the playback when its master beat reaches abBeat (receipt 3; 5 when the beat had passed; 7 when a newer
  // one replaced it). Receipt 1 is only "pending", so it is not waited out: the wait ends at the first other receipt, and the cap follows the distance.
  async ladenAb(nr: number, abBeat: number, quelle: Quelle): Promise<Quittung> {
    const id = this.ctx.sende('/k/arr/laden_ab', { quelle, nr, ab_beat: abBeat });
    const maxMs = Math.max(0, (abBeat - this.beat()) * 60000 / this.bpm()) + 2000;
    return this.ctx.warteQuittung(id, undefined, false, maxMs);
  }
  // Audio inputs (§4.10): the input pair a container plays while its art is 3; 0 = no device. versatz: how many samples later a loop recording of the place
  // starts (spec I9). verzoegerung: the input is heard this much later, so two instruments on one MIDI cable land together (spec I7).
  async containerInput(container: number, paar: number, versatz: number, verzoegerung: number, quelle: Quelle): Promise<Quittung> {
    const id = this.ctx.sende('/k/container/input', { quelle, container, paar, versatz, verzoegerung });
    return this.ctx.warteQuittung(id);
  }
  // Container core (§4.10): what feeds container 1..4 (A..D): art 0 empty, 1 player, 2 module, 3 input. The receipt is final at once (status 6 = refused).
  async containerQuelle(container: number, art: number, quelle: Quelle): Promise<Quittung> {
    const id = this.ctx.sende('/k/container/quelle', { quelle, container, art });
    return this.ctx.warteQuittung(id);
  }
  async loop(p: Projekt, quelle: Quelle): Promise<Quittung> {
    const id = this.ctx.sende('/k/arr/loop', { quelle, an: p.loop.an ? 1 : 0, von_beat: p.loop.von_beat, bis_beat: p.loop.bis_beat });
    return this.ctx.warteQuittung(id);
  }
  async metronom(p: Projekt, quelle: Quelle): Promise<Quittung> {
    const id = this.ctx.sende('/k/arr/metronom', { quelle, an: p.metronom.an ? 1 : 0, pegel_db: p.metronom.pegel_db, ziel: p.metronom.ziel === 'cue' ? 1 : 0 });
    return this.ctx.warteQuittung(id);
  }
  // vorzaehlBeats (1.8 S4b.1a, D7): the count-in of a recording in core beats (n per bar of the project meter, 4 by default).
  // The core takes the count-in from the recording module, not from this command; here it only widens the wait:
  // the receipt comes at the entry, which lies the count-in behind the quant point. 0 = every call as before.
  async start(startBeat: number, quant: number, quelle: Quelle, vorzaehlBeats = 0): Promise<Quittung> {
    const id = this.ctx.sende('/k/arr/start', { quelle, start_beat: startBeat, quant });
    if (vorzaehlBeats <= 0) return this.ctx.warteQuittung(id, this.beat() + WEIT_BEATS);
    const n = this.proTakt();
    const maxMs = quittungsFristMs({ bpm: this.bpm(), quant: quant as 0 | 1 | 2, vorzaehlerTakte: vorzaehlBeats / n, laufend: false, loopBeats: null,
      proTakt: n });
    return this.ctx.warteQuittung(id, this.beat() + WEIT_BEATS + vorzaehlBeats, false, maxMs);
  }
  async stopp(quelle: Quelle): Promise<Quittung> {
    const id = this.ctx.sende('/k/arr/stopp', { quelle, quant: 0 });
    return this.ctx.warteQuittung(id);
  }
  // 1.12 slice 3 (§4.11): the lane override. spur = track number 1..128, 0 = all (only with an 1; ziel is then validated but ignored). an 0 = the hand
  // overrides (never from cypher), an 1 = the lane plays again. The state comes back as /e/auto, not in the acknowledgement.
  async auto(spur: number, ziel: string, an: 0 | 1, quelle: Quelle): Promise<Quittung> {
    const id = this.ctx.sende('/k/arr/auto', { quelle, spur, ziel, an });
    return this.ctx.warteQuittung(id);
  }
  // A project switch is a fresh start (Andreas, 2026-11-02): release the human hand holder on the listed regulators (comma list, an entry ending in / is a
  // prefix, INTERFACES 4.3 /k/hand/frei) so the writes of the new project are not refused with regler_beim_menschen. Only the source andreas may.
  async handFrei(pfade: string, quelle: Quelle): Promise<Quittung> {
    const id = this.ctx.sende('/k/hand/frei', { quelle, pfade });
    return this.ctx.warteQuittung(id);
  }
  // Tempo map task 18 (D7, §4.11 /k/arr/tempo_karte): an 1 plays the playback's tempo map again, an 0 switches it off. Any source may; the state comes
  // back as /zustand/arr/tempo_karte.
  async tempoKarte(an: boolean, quelle: Quelle): Promise<Quittung> {
    const id = this.ctx.sende('/k/arr/tempo_karte', { quelle, an: an ? 1 : 0 });
    return this.ctx.warteQuittung(id);
  }
  // AK34 (D6): end every override in the core, source andreas (server housekeeping, as nachNeustart)
  autoFrei(): Promise<Quittung> { return this.auto(0, 'fader', 1, 'andreas'); }
  // 1.12 slice 3 (D11): arm one track for automation recording; spur 0 only with an 0 (disarms all). Only the source andreas may do it (nur_andreas).
  async arm(spur: number, an: 0 | 1, modus: 0 | 1 | 2, quelle: Quelle): Promise<Quittung> {
    const id = this.ctx.sende('/k/arr/arm', { quelle, spur, an, modus });
    return this.ctx.warteQuittung(id);
  }
  // AK34 (D6): no track stays armed over a project open or a new core; server housekeeping, source andreas
  armFrei(): Promise<Quittung> { return this.arm(0, 0, 0, 'andreas'); }
  async kiSpur(kanaele: string, quelle: Quelle): Promise<Quittung> {
    const id = this.ctx.sende('/k/ki/spur', { quelle, kanaele });
    return this.ctx.warteQuittung(id);
  }
  // Spec 2.7: derselbe Weg wie POST /tempo (tempo_ramp.ts). null bei einem Tempo außerhalb 60..200.
  async tempo(zielBpm: number, quelle: Quelle): Promise<(Rampe & { quittung: Quittung }) | null> {
    const r = tempoRampe(this.beat(), this.bpm(), zielBpm, this.proTakt());
    if (!r) return null;
    const id = this.ctx.sende('/k/tempo/rampe', { quelle, ...r });
    return { ...r, quittung: await this.ctx.warteQuittung(id, r.ab_beat) };
  }
}
