// Channel export: record a container strip (or the master) into a cell of a loop player track. The core has ONE loop recorder, so the server keeps a queue in
// front of it: a press is checked in full (is there a cell left for it?) before anything is recorded, waits its turn, and when the core reports the finished
// loop (/e/mitschnitt) the loop is loaded into its track with the normal loader (ladeZelle). The area owns one instance (LoopdeckBereich.kanalExport).
//   POST /loopdeck/mitschnitt {track: 1..8, quelle: 'container/<n>' (every place)|'master', beats, abgriff?}   -> {ok, auftrag: {id, zustand}}
//        (an order shows its track; `deck` and `spur` are refused)
//        beats 0 = open length (ends with mitschnitt_ende); abgriff 'vor_fader' (default for a container) | 'hinter_fader' (the master has only this one)
//   POST /loopdeck/mitschnitt_ende {id}                                                                    -> {ok, auftrag: {id, zustand}}
//        ends an open order; with `cancel: true` it drops an order of fixed length instead: no cell is filled
//   GET  /loopdeck/mitschnitt                                                                             -> {auftraege, belegt}
// SSE {a: 'kanal_export', f: {auftraege, belegt}} on every change. A finished or failed order goes out once and then leaves the list.
// The core records up to eight taps at once, so the orders of different tracks run at once; the orders of one track run first in, first out. The order is sent to the recorder as /k/loop/rec with the sender of the press as `quelle`
// (the hook of a core event would otherwise send as andreas). A receipt 6 `ueberlappung` (the recorder is busy with another recording) keeps the order
// waiting; it is sent again after the next /e/mitschnitt of any name. Any other refusal fails the order (and only that one).
import type { BereichKontext } from '../../http/router.ts';
import { loopRecErlaubt } from '../../project/taktart_live.ts';
import { oneTrackOf } from './loop_address.ts';
import { pultPlaceIds, pultPlaceNumbers } from '../../../contract/pult.ts';

type Wer = 'andreas' | 'cypher';
export type KanalQuelle = `container/${(typeof pultPlaceNumbers)[number]}` | 'master';
export const KANAL_QUELLEN: readonly KanalQuelle[] = [...pultPlaceNumbers.map((n) => `container/${n}` as const), 'master'];
export const KUERZEL = Object.fromEntries([...pultPlaceIds.map((id, i) => [`container/${i + 1}`, id.toLowerCase()]), ['master', 'm']]) as Record<KanalQuelle, string>;
export const MAX_OFFEN = 8;
const MAX_FREMD = 16;   // names of foreign recordings that are remembered at most (an event that never comes must not grow the set)

export type Abgriff = 'vor_fader' | 'hinter_fader';
export type AuftragZustand = 'wartet' | 'laeuft' | 'fertig' | 'gescheitert';
export interface Auftrag { id: number; quelle: KanalQuelle; abgriff: Abgriff; track: number; beats: number; name: string; zustand: AuftragZustand;
  ab_beat?: number; zelle?: number; grund?: string; titel?: string }
interface Intern extends Auftrag { herkunft: string; wer: Wer;kernId: number | null; parkiert: boolean; sendet: boolean; weck: boolean; slug: string | null; abbruch?: string;
  recorded?: boolean }

// what the area gives the queue (the queue never imports the area: no cycle)
export interface KanalHost {
  riegel(wer: Wer): void;                       // Stop Cypher
  container(wer: Wer): Promise<void>;           // opens or creates the live container (projekt_offen when another project is open)
  freieZellen(track: number): number;
  ladeZelle(track: number, q: { loop: string }, wer: Wer): Promise<{ zelle: number }>;
  proTakt(): number;
  beat(): number | null;                        // the core beat now, null without a clock
  slug(): string | null;                        // the open project, null when none
  herkunft(quelle: KanalQuelle): string;        // what a person calls the source now (`E SEQ`, `Master`)
  benenne(loop: string, herkunft: string, beats: number): string | null;   // gives the recorded loop its title, null when it could not
  jetzt(): number;
}

const TEXTE: Record<string, string> = {
  unbekannte_quelle: `quelle: ${KANAL_QUELLEN.map((q) => `'${q}'`).join(', ')} expected`,
  unbekannte_beats: 'beats: not a recording length of this meter',
  unbekannter_abgriff: "abgriff: 'vor_fader' or 'hinter_fader' expected (the master has only 'hinter_fader')",
  auftrag_unbekannt: 'No such open order.',
  nicht_offen_lang: 'That order has a fixed length; only an order with beats 0 is ended by hand.',
  nicht_gestartet: 'That order has not started recording yet.',
  argument_ungueltig: 'Invalid argument.',
  argument_unbekannt: 'Unknown argument.',
  open_length: 'That order has an open length: end it instead of cancelling it.',
  already_recorded: 'That take is recorded already and is being loaded.',
  deck_voll: 'No empty cell left in that track (open orders count).',
  warteschlange_voll: `${MAX_OFFEN} orders are open already; wait for one to finish.`,
};
export class KanalFehler extends Error {
  readonly code: number;
  readonly grund: string;
  readonly text: string;
  constructor(code: number, grund: string, text: string = TEXTE[grund] ?? grund) { super(grund); this.code = code; this.grund = grund; this.text = text; }
}
const ganz = (d: Record<string, unknown>, k: string, von: number, bis: number): number => {
  const v = d[k];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < von || v > bis) throw new KanalFehler(400, 'argument_ungueltig', `${k}: integer ${von}..${bis} expected`);
  return v;
};
const zwei = (n: number): string => String(n).padStart(2, '0');

export class KanalExport {
  private readonly liste: Intern[] = [];
  private readonly fremdNamen = new Set<string>();
  private zaehler = 0;
  private readonly ctx: BereichKontext;
  private readonly host: KanalHost;
  constructor(ctx: BereichKontext, host: KanalHost) { this.ctx = ctx; this.host = host; }

  private sicht(a: Intern): Auftrag {
    return { id: a.id, quelle: a.quelle, abgriff: a.abgriff, track: a.track, beats: a.beats, name: a.name, zustand: a.zustand,
      ...(a.ab_beat !== undefined ? { ab_beat: a.ab_beat } : {}), ...(a.titel !== undefined ? { titel: a.titel } : {}),...(a.zelle !== undefined ? { zelle: a.zelle } : {}), ...(a.grund !== undefined ? { grund: a.grund } : {}) };
  }
  stand(): { auftraege: Auftrag[]; belegt: boolean } { return { auftraege: this.liste.map((a) => this.sicht(a)), belegt: this.fremdNamen.size > 0 }; }
  private melde(): void { this.ctx.verteile({ a: 'kanal_export', f: this.stand() }); }
  private offen(): Intern[] { return this.liste.filter((a) => a.zustand === 'wartet' || a.zustand === 'laeuft'); }

  // the end of an order (or of several at once): one event that carries them, then they are gone from the list
  private abschluss(as: Intern[], zustand: 'fertig' | 'gescheitert', grund?: string, zelle?: number): void {
    const weg = as.filter((a) => this.liste.includes(a));
    if (weg.length === 0) return;
    for (const a of weg) { a.zustand = zustand; if (grund !== undefined) a.grund = grund; if (zelle !== undefined) a.zelle = zelle; }
    this.melde();
    for (const a of weg) this.liste.splice(this.liste.indexOf(a), 1);
  }

  // ---- the press --------------------------------------------------------------------------------------------------------------------------

  async annehmen(d: Record<string, unknown>, wer: Wer): Promise<{ code: number; j: unknown }> {
    for (const k of Object.keys(d)) if (!['track', 'quelle', 'beats', 'abgriff'].includes(k)) throw new KanalFehler(400, 'argument_unbekannt', `Unknown argument: ${k}`);
    const track = oneTrackOf(d);
    if (typeof d.quelle !== 'string' || !(KANAL_QUELLEN as readonly string[]).includes(d.quelle)) throw new KanalFehler(400, 'unbekannte_quelle');
    const quelle = d.quelle as KanalQuelle;
    if (typeof d.beats !== 'number' || !(d.beats === 0 || loopRecErlaubt(this.host.proTakt()).includes(d.beats))) throw new KanalFehler(400, 'unbekannte_beats');
    const beats = d.beats;
    // the tap point: a container is recorded in front of its fader unless told otherwise, the master has only the one behind the limiter
    const abgriff = d.abgriff === undefined ? (quelle === 'master' ? 'hinter_fader' : 'vor_fader') : d.abgriff;
    if ((abgriff !== 'vor_fader' && abgriff !== 'hinter_fader') || (quelle === 'master' && abgriff === 'vor_fader')) throw new KanalFehler(400, 'unbekannter_abgriff');
    const vorhanden = (): Intern | undefined => this.offen().find((a) => a.quelle === quelle && a.abgriff === abgriff && a.track === track);
    const schon = (): { code: number; j: unknown } | null => {
      const a = vorhanden();
      if (a) return { code: 200, j: { ok: true, auftrag: { id: a.id, zustand: a.zustand } } };
      if (this.offen().length >= MAX_OFFEN) throw new KanalFehler(409, 'warteschlange_voll');
      return null;
    };
    const s0 = schon();
    if (s0) return s0;
    this.host.riegel(wer);
    await this.host.container(wer);
    const s1 = schon();   // the container may have taken a while: another press could have come in
    if (s1) return s1;
    const reserviert = this.offen().filter((a) => a.track === track).length;
    if (this.host.freieZellen(track) - reserviert < 1) throw new KanalFehler(409, 'deck_voll');
    const id = ++this.zaehler;
    const t = new Date(this.host.jetzt());
    const name = `k${KUERZEL[quelle]}-${zwei(t.getHours())}${zwei(t.getMinutes())}${zwei(t.getSeconds())}-${id}`;
    const a: Intern = { herkunft: this.host.herkunft(quelle), id, quelle, abgriff, track, beats, name,zustand: 'wartet', wer, kernId: null, parkiert: false, sendet: false, weck: false, slug: this.host.slug() };
    this.liste.push(a);
    this.melde();
    this.pumpen();
    return { code: 200, j: { ok: true, auftrag: { id, zustand: a.zustand } } };
  }

  // ---- the queue --------------------------------------------------------------------------------------------------------------------------

  private pumpen(): void {
    const s = this.host.slug();
    if (s !== null) {   // another project than the one the orders were taken for: nothing may land in it
      const fremd = this.liste.filter((a) => a.slug !== null && a.slug !== s);
      if (fremd.length > 0) this.abschluss(fremd, 'gescheitert', 'projekt_gewechselt');
    }
    // one order per track at a time (first in, first out within a track); the tracks run beside each other
    for (const a of this.liste) {
      if (a.zustand !== 'wartet' || a.parkiert || a.sendet) continue;
      const vor = this.liste.some((x) => x !== a && x.track === a.track
        && (x.zustand === 'laeuft' || x.sendet || (x.zustand === 'wartet' && this.liste.indexOf(x) < this.liste.indexOf(a))));
      if (!vor) void this.sende(a);
    }
  }
  // the tap text of the core: `container/<n>` is behind the fader, `container/<n>/vor_fader` in front of it, `master` behind the limiter
  private abgriffText(a: Intern): string { return a.quelle !== 'master' && a.abgriff === 'vor_fader' ? `${a.quelle}/vor_fader` : a.quelle; }
  private async sende(a: Intern): Promise<void> {
    a.sendet = true; a.weck = false;
    let q: { status: number; grund: string } | null = null;
    try {
      a.kernId = this.ctx.sende('/k/loop/rec', { quelle: a.wer, beats: a.beats, name: a.name, abgriff: this.abgriffText(a) });
      q = await this.ctx.warteQuittung(a.kernId, undefined, false, 400, true);
    } catch { q = null; }
    a.sendet = false;
    if (!this.liste.includes(a) || a.zustand !== 'wartet') return;   // ended meanwhile (restart, or the core's end event came before the receipt was read)
    if (!q) { this.abschluss([a], 'gescheitert', 'kein_kern'); this.pumpen(); return; }
    if (q.status === 6) {
      if (q.grund === 'ueberlappung') {   // stays waiting; the next /e/mitschnitt sends it again
        if (a.weck) this.pumpen();   // that /e/mitschnitt came while the receipt was awaited: the recorder is free already, send at once
        else a.parkiert = true;
        return;
      }
      this.abschluss([a], 'gescheitert', q.grund || 'abgelehnt');
      this.pumpen();
      return;
    }
    a.zustand = 'laeuft';
    const b = this.host.beat();
    if (b !== null && Number.isFinite(b)) {
      const raster = a.beats === 0 ? this.host.proTakt() : a.beats;   // an open recording starts on the next bar
      a.ab_beat = Math.ceil(b / raster - 1e-9) * raster;   // the core's rule: the next multiple of `beats`
    }
    this.melde();
  }

  // ends an open recording (beats 0) on the next bar line; the loop then lands like any other (the /e/mitschnitt of its name)
  async beenden(d: Record<string, unknown>, wer: Wer): Promise<{ code: number; j: unknown }> {
    for (const k of Object.keys(d)) if (k !== 'id' && k !== 'cancel') throw new KanalFehler(400, 'argument_unbekannt', `Unknown argument: ${k}`);
    const id = ganz(d, 'id', 1, 2 ** 31 - 1);
    if (d.cancel !== undefined && typeof d.cancel !== 'boolean') throw new KanalFehler(400, 'argument_ungueltig', 'cancel: true or false expected');
    const a = this.offen().find((x) => x.id === id);
    if (!a) throw new KanalFehler(404, 'auftrag_unbekannt');
    if (d.cancel === true) return this.cancel(a, wer);
    if (a.beats !== 0) throw new KanalFehler(409, 'nicht_offen_lang');
    if (a.zustand !== 'laeuft') throw new KanalFehler(409, 'nicht_gestartet');
    this.host.riegel(wer);
    // an end before the first bar line of the recording cancels it in the core (status 1, no loop): the order then fails with the clear reason
    const jetzt = this.host.beat();
    const frueh = a.ab_beat !== undefined && jetzt !== null && Number.isFinite(jetzt) && jetzt < a.ab_beat;
    let q: { status: number; grund: string } | null = null;
    try {
      const kernId = this.ctx.sende('/k/loop/rec_ende', { quelle: wer, name: a.name });
      q = await this.ctx.warteQuittung(kernId, undefined, false, 400, true);
    } catch { q = null; }
    if (!q) throw new KanalFehler(409, 'kein_kern');
    if (q.status === 6) throw new KanalFehler(409, q.grund || 'abgelehnt');
    if (frueh) a.abbruch = 'noch_nicht_begonnen';
    return { code: 200, j: { ok: true, auftrag: { id: a.id, zustand: a.zustand } } };
  }

  // Drops an order of fixed length: its cell stays as it was. The core has no command that stops such a recording, so one that runs goes on to its end; its
  // /e/mitschnitt then meets no order and nothing is loaded (the take stays in the loop library under its technical name).
  private cancel(a: Intern, wer: Wer): { code: number; j: unknown } {
    if (a.beats === 0) throw new KanalFehler(409, 'open_length');
    if (a.recorded) throw new KanalFehler(409, 'already_recorded');   // the load into the cell is under way and cannot be taken back
    this.host.riegel(wer);
    this.abschluss([a], 'gescheitert', 'cancelled');
    this.pumpen();
    return { code: 200, j: { ok: true, auftrag: { id: a.id, zustand: a.zustand } } };
  }

  // ---- what the area passes on ------------------------------------------------------------------------------------------------------------

  // a recording of someone else (POST /loop rec) occupies the recorder until its /e/mitschnitt; `frei` takes it back when the core refused it
  fremd(name: string): void {
    if (this.fremdNamen.has(name)) return;
    this.fremdNamen.add(name);
    if (this.fremdNamen.size > MAX_FREMD) this.fremdNamen.delete(this.fremdNamen.values().next().value as string);
    this.melde();
  }
  frei(name: string): void { if (this.fremdNamen.delete(name)) this.melde(); }

  // /q: a refusal that comes after the first receipt ends a running order
  quittung(f: Record<string, unknown>): void {
    if (Number(f.status) !== 6) return;
    const a = this.liste.find((x) => x.zustand === 'laeuft' && x.kernId !== null && x.kernId === Number(f.id));
    if (!a) return;
    this.abschluss([a], 'gescheitert', String(f.grund ?? '') || 'abgelehnt');
    this.pumpen();
  }

  // /e/mitschnitt: the recorder is free again (any name); an order of ours is finished
  mitschnitt(f: Record<string, unknown>): void {
    const name = String(f.name), status = Number(f.status);
    const belegtVorher = this.fremdNamen.size > 0;
    this.fremdNamen.delete(name);
    for (const x of this.liste) { x.parkiert = false; if (x.sendet) x.weck = true; }   // weck: an order that is just being sent must not park afterwards
    const a = this.liste.find((x) => x.name === name && (x.zustand === 'laeuft' || x.sendet));
    if (a) { if (a.beats === 0 && Number.isFinite(Number(f.beats)) && Number(f.beats) > 0) a.beats = Number(f.beats); void this.fertig(a, status); return; }   // an open order shows the beats it got
    if (belegtVorher && this.fremdNamen.size === 0) this.melde();
    this.pumpen();
  }
  private async fertig(a: Intern, status: number): Promise<void> {
    a.zustand = 'laeuft';   // holds the recorder's turn while the loop is loaded
    if (status !== 0) { this.abschluss([a], 'gescheitert', a.abbruch ?? 'mitschnitt_gescheitert'); this.pumpen(); return; }
    const s = this.host.slug();
    if (s !== null && a.slug !== null && s !== a.slug) { this.abschluss([a], 'gescheitert', 'projekt_gewechselt'); this.pumpen(); return; }
    a.recorded = true;
    const titel = this.host.benenne(a.name, a.herkunft, a.beats);   // before the load: the cell takes the loop's title
    if (titel !== null) a.titel = titel;
    try {
      const r = await this.host.ladeZelle(a.track, { loop: a.name }, a.wer);   // a failure leaves the loop in the library
      this.abschluss([a], 'fertig', undefined, r.zelle);
    } catch (e) {
      this.abschluss([a], 'gescheitert', (e as { grund?: string }).grund ?? 'laden_fehlgeschlagen');
    }
    this.pumpen();
  }

  // /e/neustart with a new generation: the core knows none of the orders any more
  neustart(): void {
    const war = this.fremdNamen.size > 0;
    this.fremdNamen.clear();
    if (this.liste.length > 0) this.abschluss([...this.liste], 'gescheitert', 'neustart');
    else if (war) this.melde();
  }
}
