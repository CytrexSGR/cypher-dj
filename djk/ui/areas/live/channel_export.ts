// Channel export: record a container strip (or the master) into a cell of a loop deck track. The core has ONE loop recorder, so the server keeps a queue in
// front of it: a press is checked in full (is there a cell left for it?) before anything is recorded, waits its turn, and when the core reports the finished
// loop (/e/mitschnitt) the loop is loaded into its track with the normal loader (ladeZelle). The area owns one instance (LoopdeckBereich.kanalExport).
//   POST /loopdeck/mitschnitt {deck: 1|2, spur: 1..4, quelle: 'container/1'..'container/4'|'master', beats}   -> {ok, auftrag: {id, zustand}}
//   GET  /loopdeck/mitschnitt                                                                              -> {auftraege, belegt}
// SSE {a: 'kanal_export', f: {auftraege, belegt}} on every change. A finished or failed order goes out once and then leaves the list.
// Orders run first in, first out; at most one is `laeuft`. The order is sent to the recorder as /k/loop/rec with the sender of the press as `quelle`
// (the hook of a core event would otherwise send as andreas). A receipt 6 `ueberlappung` (the recorder is busy with another recording) keeps the order
// waiting; it is sent again after the next /e/mitschnitt of any name. Any other refusal fails the order.
import type { BereichKontext } from '../../http/router.ts';
import { loopRecErlaubt } from '../../project/taktart_live.ts';
import { LOOP_SPUREN } from '../../project/model.ts';

type Wer = 'andreas' | 'cypher';
export const KANAL_QUELLEN = ['container/1', 'container/2', 'container/3', 'container/4', 'master'] as const;
export type KanalQuelle = (typeof KANAL_QUELLEN)[number];
const KUERZEL: Record<KanalQuelle, string> = { 'container/1': 'a', 'container/2': 'b', 'container/3': 'c', 'container/4': 'd', master: 'm' };
export const MAX_OFFEN = 8;
const MAX_FREMD = 16;   // names of foreign recordings that are remembered at most (an event that never comes must not grow the set)

export type AuftragZustand = 'wartet' | 'laeuft' | 'fertig' | 'gescheitert';
export interface Auftrag { id: number; quelle: KanalQuelle; deck: 1 | 2; spur: number; beats: number; name: string; zustand: AuftragZustand;
  ab_beat?: number; zelle?: number; grund?: string }
interface Intern extends Auftrag { wer: Wer; kernId: number | null; parkiert: boolean; sendet: boolean; weck: boolean; slug: string | null }

// what the area gives the queue (the queue never imports the area: no cycle)
export interface KanalHost {
  riegel(wer: Wer): void;                       // Stop Cypher
  container(wer: Wer): Promise<void>;           // opens or creates the live container (projekt_offen when another project is open)
  freieZellen(deck: 1 | 2, spur: number): number;
  ladeZelle(deck: 1 | 2, ziel: { spur: number }, q: { loop: string }, wer: Wer): Promise<{ spur: number; zelle: number }>;
  proTakt(): number;
  beat(): number | null;                        // the core beat now, null without a clock
  slug(): string | null;                        // the open project, null when none
  jetzt(): number;
}

const TEXTE: Record<string, string> = {
  unbekannte_quelle: "quelle: 'container/1' to 'container/4' or 'master' expected",
  unbekannte_beats: 'beats: not a recording length of this meter',
  argument_ungueltig: 'Invalid argument.',
  argument_unbekannt: 'Unknown argument.',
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
    return { id: a.id, quelle: a.quelle, deck: a.deck, spur: a.spur, beats: a.beats, name: a.name, zustand: a.zustand,
      ...(a.ab_beat !== undefined ? { ab_beat: a.ab_beat } : {}), ...(a.zelle !== undefined ? { zelle: a.zelle } : {}), ...(a.grund !== undefined ? { grund: a.grund } : {}) };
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
    for (const k of Object.keys(d)) if (!['deck', 'spur', 'quelle', 'beats'].includes(k)) throw new KanalFehler(400, 'argument_unbekannt', `Unknown argument: ${k}`);
    const deck = ganz(d, 'deck', 1, 2) as 1 | 2, spur = ganz(d, 'spur', 1, LOOP_SPUREN);
    if (typeof d.quelle !== 'string' || !(KANAL_QUELLEN as readonly string[]).includes(d.quelle)) throw new KanalFehler(400, 'unbekannte_quelle');
    const quelle = d.quelle as KanalQuelle;
    if (typeof d.beats !== 'number' || !loopRecErlaubt(this.host.proTakt()).includes(d.beats)) throw new KanalFehler(400, 'unbekannte_beats');
    const beats = d.beats;
    const vorhanden = (): Intern | undefined => this.offen().find((a) => a.quelle === quelle && a.deck === deck && a.spur === spur);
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
    const reserviert = this.offen().filter((a) => a.deck === deck && a.spur === spur).length;
    if (this.host.freieZellen(deck, spur) - reserviert < 1) throw new KanalFehler(409, 'deck_voll');
    const id = ++this.zaehler;
    const t = new Date(this.host.jetzt());
    const name = `k${KUERZEL[quelle]}-${zwei(t.getHours())}${zwei(t.getMinutes())}${zwei(t.getSeconds())}-${id}`;
    const a: Intern = { id, quelle, deck, spur, beats, name, zustand: 'wartet', wer, kernId: null, parkiert: false, sendet: false, weck: false, slug: this.host.slug() };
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
    if (this.liste.some((a) => a.zustand === 'laeuft')) return;
    const a = this.liste.find((x) => x.zustand === 'wartet');
    if (!a || a.parkiert || a.sendet) return;
    void this.sende(a);
  }
  private async sende(a: Intern): Promise<void> {
    a.sendet = true; a.weck = false;
    let q: { status: number; grund: string } | null = null;
    try {
      a.kernId = this.ctx.sende('/k/loop/rec', { quelle: a.wer, beats: a.beats, name: a.name, abgriff: a.quelle });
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
    if (b !== null && Number.isFinite(b)) a.ab_beat = Math.ceil(b / a.beats - 1e-9) * a.beats;   // the core's rule: the next multiple of `beats`
    this.melde();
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
    if (a) { void this.fertig(a, status); return; }
    if (belegtVorher && this.fremdNamen.size === 0) this.melde();
    this.pumpen();
  }
  private async fertig(a: Intern, status: number): Promise<void> {
    a.zustand = 'laeuft';   // holds the recorder's turn while the loop is loaded
    if (status !== 0) { this.abschluss([a], 'gescheitert', 'mitschnitt_gescheitert'); this.pumpen(); return; }
    const s = this.host.slug();
    if (s !== null && a.slug !== null && s !== a.slug) { this.abschluss([a], 'gescheitert', 'projekt_gewechselt'); this.pumpen(); return; }
    try {
      const r = await this.host.ladeZelle(a.deck, { spur: a.spur }, { loop: a.name }, a.wer);   // a failure leaves the loop in the library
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
