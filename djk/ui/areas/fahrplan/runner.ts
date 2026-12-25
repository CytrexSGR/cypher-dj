// The runner of the visible plan. Only ever one block is armed: 2 bars before its start it becomes an automation track of the AI's, so NOT and a
// halt have one run to take back. It never catches up: a missed start, a stop or a restart leads to a later phrase bar or to "held".
// The services are injected (area.ts: the track routes of the page server, the core clock); tests drive tick() on a fake clock.
import type { Fahrt } from '../../track.ts';
import { MAX_OFFEN, TROCKEN_TAKTE, laufName, offen, phraseAb, type Ereignis, type HaltGrund, type Neu, type Plan, type Schritt, NAH_TAKTE } from './model.ts';

export interface LaeuferDienste {
  uhr(): { beat: number } | null;
  proTakt(): number;
  kiGestoppt(): boolean;
  jetzt(): number;   // ms
  starte(name: string, fahrten: Fahrt[], takt: number): Promise<{ ok: boolean; grund?: string; teils?: string }>;
  stoppe(name: string): Promise<boolean>;   // false: no run of that name
  sichere(plan: Plan): void;
  melde(): void;   // the view changed
}
export type Antwort = { ok: true; [k: string]: unknown } | { ok: false; fehler: string; text: string };

const NOT_ENTPRELLT_MS = 300;
const UHR_STEHT_MS = 3000;
const ZU_SPAET_BEATS = 2.5;   // patterns are written 2 beats ahead: a block this close to its start can no longer be taken back honestly
const EREIGNISSE_MAX = 50;

interface Scharf { nr: number; name: string; weg: boolean }

export class Laeufer {
  private readonly d: LaeuferDienste;
  plan: Plan;
  private scharf: Scharf | null = null;
  private readonly unterwegs = new Set<Promise<unknown>>();
  private letzteNot = -Infinity;
  private uhrStand: { beat: number; ms: number } | null = null;

  constructor(d: LaeuferDienste, plan: Plan) { this.d = d; this.plan = plan; }

  // resolves when every start and stop under way has answered (tests; a start may wait for its anchor bar, so tick never does)
  async ruhe(): Promise<void> { while (this.unterwegs.size) await Promise.all(this.unterwegs); }
  private folge(p: Promise<unknown>): void {
    const q = p.catch(() => {}).finally(() => this.unterwegs.delete(q));
    this.unterwegs.add(q);
  }

  private takt(): number | null {
    const u = this.d.uhr();
    return u ? Math.floor(u.beat / this.d.proTakt() + 1e-9) + 1 : null;
  }
  private fertig(): void { this.d.sichere(this.plan); this.d.melde(); }
  private ereignis(art: Ereignis['art'], e: { nr: number | null; text: string }, grund?: string): void {
    this.plan.ereignisse.push({ n: ++this.plan.ereignis_nr, art, nr: e.nr, text: e.text, takt: this.takt(), ...(grund ? { grund } : {}) });
    if (this.plan.ereignisse.length > EREIGNISSE_MAX) this.plan.ereignisse.splice(0, this.plan.ereignisse.length - EREIGNISSE_MAX);
  }

  dazu(neue: Neu[]): Antwort {
    if (offen(this.plan).length + neue.length > MAX_OFFEN) return { ok: false, fehler: 'voll', text: `at most ${MAX_OFFEN} steps can wait` };
    const nrn = neue.map((n) => {
      const nr = this.plan.naechste_nr++;
      this.plan.eintraege.push({ ...n, nr, stand: 'geplant', getauscht: false, start_takt: null, grund: null });
      return nr;
    });
    // what is over is kept short: the file holds the waiting steps and the last few
    const vorbei = this.plan.eintraege.filter((e) => e.stand === 'gespielt' || e.stand === 'nein' || e.stand === 'ausgelassen');
    if (vorbei.length > 20) { const weg = new Set(vorbei.slice(0, -20)); this.plan.eintraege = this.plan.eintraege.filter((e) => !weg.has(e)); }
    this.fertig();
    return { ok: true, nrn };
  }

  los(): Antwort {
    if (this.d.kiGestoppt()) return { ok: false, fehler: 'ki_gestoppt', text: 'Stop Cypher is on: release it first' };
    const takt = this.takt();
    if (takt === null) return { ok: false, fehler: 'keine_uhr', text: 'the core clock is not there' };
    if (!offen(this.plan).length) return { ok: false, fehler: 'leer', text: 'no step is waiting' };
    if (this.plan.zustand !== 'laeuft') {
      this.plan.zustand = 'laeuft';
      this.plan.halt_grund = null;
      this.plan.naechster_takt = phraseAb(takt + 3);
      this.uhrStand = null;
      this.fertig();
    }
    return { ok: true, naechster_takt: this.plan.naechster_takt };
  }

  // the armed block, if it has not begun: taken back and planned again
  private entschaerfe(): Schritt | null {
    const s = this.scharf;
    this.scharf = null;
    if (!s) return null;
    s.weg = true;
    this.folge(this.d.stoppe(s.name));
    const e = this.plan.eintraege.find((x) => x.nr === s.nr);
    if (e && e.stand === 'scharf') { e.stand = 'geplant'; e.start_takt = null; }
    return e ?? null;
  }

  halt(grund: HaltGrund): void {
    if (this.plan.zustand !== 'laeuft') return;
    this.entschaerfe();
    // silence is silence: a later pattern of the running block would bring sound back (Stop Cypher and a cancel end all her tracks anyway)
    if (grund === 'stille') for (const e of this.plan.eintraege) if (e.stand === 'laeuft') this.folge(this.d.stoppe(laufName(e)));
    for (const e of this.plan.eintraege) if (e.stand === 'laeuft') e.stand = 'gespielt';   // begun is begun: its moves are not the plan's any more
    this.plan.zustand = 'gehalten';
    this.plan.halt_grund = grund;
    this.plan.naechster_takt = null;
    this.ereignis('halt', { nr: null, text: '' }, grund);
    this.fertig();
  }

  // the armed block counts as begun in its last beats before the start
  private begonnen(e: Schritt): boolean {
    const u = this.d.uhr();
    return e.stand === 'scharf' && e.start_takt !== null && !!u && (e.start_takt - 1) * this.d.proTakt() - u.beat <= ZU_SPAET_BEATS;
  }

  // NOT: the next step that has not begun gets its spare, without one (or a second time) it drops out
  not(): Antwort {
    const ms = this.d.jetzt();
    if (ms - this.letzteNot < NOT_ENTPRELLT_MS) return { ok: true, ignored: true };
    const e = offen(this.plan).find((x) => !this.begonnen(x));
    if (!e) return { ok: false, fehler: 'leer', text: 'no step is waiting' };
    this.letzteNot = ms;
    const war = e.stand === 'scharf', takt = this.takt();
    if (war) this.entschaerfe();
    this.ereignis('not', e);
    if (e.statt && !e.getauscht) this.tausche(e); else e.stand = 'nein';
    if (war && takt !== null) this.plan.naechster_takt = phraseAb(takt + 2);
    this.fertig();
    return { ok: true, nr: e.nr, stand: e.stand };
  }
  private tausche(e: Schritt): void {
    const s = e.statt as NonNullable<Schritt['statt']>;
    e.text = s.text;
    e.fahrten = s.fahrten;
    e.statt = null;
    e.getauscht = true;
    e.stand = 'geplant';
    e.start_takt = null;
  }

  // the estimated start bar of a waiting step (null while nothing runs)
  private startVon(nr: number): number | null {
    let start = this.plan.zustand === 'laeuft' ? this.plan.naechster_takt : null;
    for (const e of offen(this.plan)) {
      if (e.nr === nr) return start;
      if (start !== null) start += e.takte;
    }
    return null;
  }
  private zuNah(nr: number): boolean {
    const start = this.startVon(nr), takt = this.takt();
    return start !== null && takt !== null && start - takt < NAH_TAKTE;
  }

  weg(nr: number, quelle: 'andreas' | 'cypher'): Antwort {
    const e = offen(this.plan).find((x) => x.nr === nr);
    if (!e) return { ok: false, fehler: 'kein_schritt', text: `no waiting step ${nr}` };
    if (quelle === 'cypher' && this.zuNah(nr)) return { ok: false, fehler: 'zu_nah', text: `step ${nr} starts in less than ${NAH_TAKTE} bars: the human can see it; only NOT takes it out now` };
    if (e.stand === 'scharf') this.entschaerfe();
    this.plan.eintraege = this.plan.eintraege.filter((x) => x !== e);
    this.fertig();
    return { ok: true, nr };
  }
  leer(quelle: 'andreas' | 'cypher'): Antwort {
    const erster = offen(this.plan)[0];
    if (quelle === 'cypher' && erster && this.zuNah(erster.nr)) return { ok: false, fehler: 'zu_nah', text: `the next step starts in less than ${NAH_TAKTE} bars: halt first, then leer` };
    this.entschaerfe();
    this.plan.eintraege = this.plan.eintraege.filter((e) => e.stand !== 'geplant' && e.stand !== 'scharf' && e.stand !== 'laeuft');
    this.plan.zustand = 'bereit';
    this.plan.halt_grund = null;
    this.plan.naechster_takt = null;
    this.fertig();
    return { ok: true };
  }

  private scharfe(e: Schritt, takt: number): void {
    const s: Scharf = { nr: e.nr, name: laufName(e), weg: false };
    this.scharf = s;
    e.stand = 'scharf';
    e.start_takt = takt;
    this.fertig();
    this.folge(this.d.starte(s.name, e.fahrten, takt).then((r) => {
      // taken back while it was starting: stopped again, unless the same name is armed anew by now
      if (s.weg) { if (r.ok && this.scharf?.name !== s.name) this.folge(this.d.stoppe(s.name)); return; }
      if (r.ok) { if (r.teils) { this.ereignis('partly', e, r.teils); this.fertig(); } return; }
      this.abgelehnt(s, e, String(r.grund ?? 'refused'));
    }, (x: unknown) => { if (!s.weg) this.abgelehnt(s, e, x instanceof Error ? x.message : String(x)); }));
  }
  private abgelehnt(s: Scharf, e: Schritt, grund: string): void {
    if (this.scharf === s) this.scharf = null;
    if (this.d.kiGestoppt()) { e.stand = 'geplant'; e.start_takt = null; this.halt('stopp_cypher'); return; }
    this.ereignis('refused', e, grund);
    if (e.statt && !e.getauscht) {
      this.tausche(e);
      this.ereignis('spare', e);
    } else {
      e.stand = 'ausgelassen';
      e.grund = grund;
      e.start_takt = null;
      if (this.plan.naechster_takt !== null) this.plan.naechster_takt += 8;
    }
    this.fertig();
  }

  tick(): void {
    if (this.plan.zustand !== 'laeuft') return;
    if (this.d.kiGestoppt()) return this.halt('stopp_cypher');
    const u = this.d.uhr(), ms = this.d.jetzt();
    if (!u) return this.halt('uhr');
    if (!this.uhrStand || u.beat > this.uhrStand.beat) this.uhrStand = { beat: u.beat, ms };
    else if (u.beat < this.uhrStand.beat - this.d.proTakt() || ms - this.uhrStand.ms > UHR_STEHT_MS) return this.halt('uhr');
    const takt = this.takt() as number;
    let geaendert = false;
    const lauf = this.plan.eintraege.find((e) => e.stand === 'laeuft');
    if (lauf && lauf.start_takt !== null && takt >= lauf.start_takt + lauf.takte) { lauf.stand = 'gespielt'; geaendert = true; }
    const e = offen(this.plan)[0];
    if (e?.stand === 'scharf' && e.start_takt !== null && takt >= e.start_takt) {
      for (const x of this.plan.eintraege) if (x.stand === 'laeuft') x.stand = 'gespielt';
      e.stand = 'laeuft';
      this.scharf = null;
      this.plan.naechster_takt = e.start_takt + e.takte;
      geaendert = true;
      if (!offen(this.plan).length) this.ereignis('empty', { nr: null, text: '' });
    } else if (e?.stand === 'geplant' && this.plan.naechster_takt !== null) {
      if (takt >= this.plan.naechster_takt) { this.plan.naechster_takt = phraseAb(takt + 3); geaendert = true; }
      else if (takt >= this.plan.naechster_takt - 2) return this.scharfe(e, this.plan.naechster_takt);
    } else if (!e && this.plan.naechster_takt !== null && takt >= this.plan.naechster_takt + TROCKEN_TAKTE) {
      // the set is over: what is laid from now on waits for START, hours later nothing may begin by itself
      this.plan.zustand = 'bereit';
      this.plan.naechster_takt = null;
      geaendert = true;
    }
    if (geaendert) this.fertig();
  }
}
