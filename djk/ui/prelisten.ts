// Vorhören im Browser als Kern-Eingang (Plan 2026-10-10-mediathek-browser, S7). Der Vorhörer (djk/previewer) spielt die
// Datei und speist rueck_erz_8 des Kerns; erz/8 ist im Mixer Nur-Cue (Task 7.1): PFL fest an, nie Master. Damit wirken
// cue/mix und cue/pegel am Kopfhörer (FiiO KA11, docs/architecture/stand/kopfhoerer-cue.md). Ohne Kopfhörer-Kante am
// Cue des Kerns: 409, nichts wird gestartet.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { VorhoererKlient } from '../cues/previewer-client.ts';
import { vorhoererPort } from '../cues/osc.ts';

const lauf = promisify(execFile);
export class VorhoerFehler extends Error {
  readonly code: number; readonly fehler: string;
  constructor(code: number, fehler: string) { super(fehler); this.code = code; this.fehler = fehler; }
}
const nameMit = (basis: string, i: string): string => (i ? `${basis}-${i}` : basis);

// pw-link -l: Zeile "<client>:cue_L", darunter eingerückt "|-> <ziel>" je Kante
export function kopfhoererAus(pwLinkL: string, kern: string): boolean {
  const z = pwLinkL.split('\n');
  const i = z.findIndex((x) => x.trim() === `${kern}:cue_L`);
  return i >= 0 && /^\s+\|->\s*\S/.test(z[i + 1] ?? '');
}
export const VORHOER_MAX_S = 1800;   // M1: der Vorhörer dekodiert höchstens die ersten 30 min (djk/previewer MAX_DEKODIER_S), sonst belegt ein 5-h-Track 7 GB
export const VORHOERER_NAME = 'cypherdj-vorhoerer-mt';   // eigener JACK-Name neben dem Cue-Werkzeug (Review S7 m4)
// kern-faehigkeiten.json (Task 7.1): der LAUFENDE Kern hat den Dienst vorhoer als Nur-Cue. comm(pid) liest /proc/<pid>/comm (null = tot).
export function nurCueAus(json: string | null, comm: (pid: number) => string | null): boolean {
  try {
    const j = JSON.parse(json ?? '') as { pid?: unknown; nur_cue?: unknown };
    return typeof j.pid === 'number' && j.nur_cue === 'vorhoer' && comm(j.pid) === 'cypherdj-kern';
  } catch { return false; }
}
export function kernNurCueVorgabe(shm: string): boolean {
  let json: string | null = null;
  try { json = fs.readFileSync(path.join(shm, 'kern-faehigkeiten.json'), 'utf8'); } catch { /* fehlt: alter Kern */ }
  return nurCueAus(json, (pid) => { try { return fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); } catch { return null; } });
}
/** The second previewer voice: it takes over a running loop on a bar line, so the swap has no gap (uebergib). Own JACK name and OSC port. */
export const STANDBY_NAME = 'cypherdj-vorhoerer-cue';
export const STANDBY_PORT_OFFSET = 7;   // +5 is the previewer above, +6 the Hoerbank speaker previewer
export function kantenZeilen(i: string, name: string = VORHOERER_NAME): string[] {
  const v = nameMit(name, i), k = nameMit('cypherdj-kern', i);
  return [`${v}:aus_L\t${k}:rueck_erz_8_L`, `${v}:aus_R\t${k}:rueck_erz_8_R`];
}

interface Klient {
  starte(): Promise<void>; laden(p: string): void; play(): void; playUm(monoNs: number): void; pause(): void; springe(s: number): void; loop(a: number, b: number): void; loopAus(): void;
  geschaetztePosition(): number | null; spielt: boolean; switchLoop(a: number, b: number): void;
  on(e: string, f: (...a: unknown[]) => void): unknown; once(e: string, f: (...a: unknown[]) => void): unknown; off(e: string, f: (...a: unknown[]) => void): unknown; removeAllListeners(e: string): unknown;
}
/** B5: the CLOCK_MONOTONIC ns of the next bar line on the core clock line (/uhr, section 5.2: beat and mono_ns at a block start, extrapolated at the
 *  tempo), at least `vorlaufS` after `jetztNs`. This is a start time for the previewer's own JACK cycle, not a core command. null = no usable clock
 *  (none yet, older than 3 s, no tempo) or a bar line further away than the previewer takes (10 s): the caller then starts at once. */
export function taktZiel(u: { beat: number; bpm: number; mono_ns: number | bigint } | null | undefined, proTakt: number, jetztNs: number, vorlaufS = 0.08): number | null {
  if (!u) return null;
  const beat = Number(u.beat), bpm = Number(u.bpm), mono = Number(u.mono_ns);
  if (!(bpm > 0) || !Number.isFinite(beat) || !Number.isFinite(mono) || !(proTakt >= 1)) return null;
  if (jetztNs - mono > 3e9) return null;
  const beatJetzt = beat + ((jetztNs - mono) / 1e9) * bpm / 60;
  const ziel = Math.ceil((beatJetzt + vorlaufS * bpm / 60) / proTakt - 1e-9) * proTakt;
  const ns = Math.round(mono + ((ziel - beat) * 60 / bpm) * 1e9);
  return ns - jetztNs > 9.5e9 ? null : ns;
}
/** A part of a file in seconds. A loop element with one plays that part only; switchSection moves the running loop to another part of the same length. */
export interface Section { from_s: number; to_s: number }
/** `loop_to_s`: the loop ends here, before the file does; what follows repeats the loop start, so the previewer's blend at the loop end has material. */
export interface Element { pfad: string; typ: 'track' | 'loop' | 'oneshot'; sha: string; bpm?: number | null; section?: Section; loop_to_s?: number }

export function vorhoeerKlientVorgabe(repo: string, i: string, log?: (z: Record<string, unknown>) => void, standby = false): Klient {
  return new VorhoererKlient({ bin: path.join(repo, 'djk', 'previewer', 'build', 'cypherdj-vorhoerer'), ausgang: `${nameMit('cypherdj-kern', i)}:rueck_erz_8_`,
    name: standby ? STANDBY_NAME : VORHOERER_NAME, instanz: i, port: vorhoererPort(i) + (standby ? STANDBY_PORT_OFFSET : 5), log }) as unknown as Klient;
}

/** ohneKanten: the previewer feeds no kern input (the Hoerbank speaker previewer plays straight into the master sink): no edges file is read or written.
 *  standby: the second previewer of a handover (uebergib); absent = a handover reloads the one previewer. */
export interface VorhoerOptionen {
  kopfhoererDa: () => Promise<boolean>; kernNurCue: () => boolean; klient: () => Klient; kantenDatei: string; instanz: string; ohneKanten?: boolean;
  standby?: () => Klient;
}

export class Vorhoeren {
  private k: Klient | null = null;
  private start: Promise<void> | null = null;
  private el: (Element & { dauer_s: number }) | null = null;
  private kopf = { wert: false, bis: 0 };
  private abbruch: (() => void) | null = null;   // F2: bricht das Warten auf die Ladung der gerade laufenden (nun überholten) Anfrage ab
  private erwartet: string | null = null;        // Pfad, auf dessen geladen die laufende Anfrage wartet
  private nr = 0;                 // Anfrage-Nummer: eine neuere Anfrage (oder stopp) überholt jede ältere (B1)
  private lade: Promise<void> = Promise.resolve();   // der Vorhörer lädt eine Datei zur Zeit: Anfragen stellen sich hinten an
  private laeuft = false;   // eigene Wahrheit über „spielt": der Klient meldet bei Loops kurz vor B fälschlich ended (m5)
  private noSwitch = false;   // a previewer built before /v/switch: move by loop and jump instead
  private lastSwitch: { from: Section; to: Section } | null = null;   // the last switch sent, for that fallback
  private zweit: Klient | null = null;            // the standby previewer, paused between two handovers
  private zweitStart: Promise<void> | null = null;
  private abloese: { klient: Klient; timer: ReturnType<typeof setTimeout> } | null = null;   // the outgoing one still plays until the target
  private readonly o: VorhoerOptionen;
  constructor(o: VorhoerOptionen) { this.o = o; }

  // F3: Lesen-Ändern-Ersetzen der Kanten-Datei unter flock auf ihrem Ordner. djk-instrumente hängt Wirt-Zeilen unter derselben Sperre an
  // (`flock <ordner>`), damit keine Zeile zwischen Lesen und rename verloren geht. flock statt Lockdatei: der Kernel gibt die Sperre
  // beim Tod des Halters frei (keine verwaiste Sperre), und djk-stop muss keine Datei mehr abräumen. Wartezeit höchstens 5 s.
  // Asynchron (execFile): wartet die Sperre, laufen HTTP, Pegel und Hand der Oberfläche weiter (Review R3).
  private async unterSperre(skript: string, ...args: string[]): Promise<void> {
    await lauf('flock', ['-x', '-w', '5', path.dirname(this.o.kantenDatei), 'sh', '-c', skript, 'sh', ...args], { timeout: 8000 });
  }
  private async kantenWeg(): Promise<void> {   // Vorhörer-Kanten aus der Datei, damit kein Kern (auch kein alter) sie nachverbindet. Atomar: Temp + rename (M2)
    if (this.o.ohneKanten || !fs.existsSync(this.o.kantenDatei)) return;
    const muster = [VORHOERER_NAME, STANDBY_NAME].flatMap((n) => kantenZeilen(this.o.instanz, n)).flatMap((z) => ['-e', z]);
    await this.unterSperre('d=$1; shift; grep -vxF "$@" "$d" > "$d.tmp"; [ $? -le 1 ] || exit 1; mv "$d.tmp" "$d"', this.o.kantenDatei, ...muster);
  }

  static async kopfhoererDaVorgabe(i: string): Promise<boolean> {
    try { return kopfhoererAus((await lauf('pw-link', ['-l'])).stdout, nameMit('cypherdj-kern', i)); } catch { return false; }
  }
  private async kopfhoerer(): Promise<boolean> {   // höchstens einmal je Sekunde gemessen (stand() pollt 5×/s)
    if (Date.now() < this.kopf.bis) return this.kopf.wert;
    this.kopf = { wert: await this.o.kopfhoererDa(), bis: Date.now() + 1000 };
    return this.kopf.wert;
  }
  private async kanten(name: string = VORHOERER_NAME): Promise<void> {
    if (this.o.ohneKanten) return;   // Kern verbindet nach Neustarts nach (main.cpp lade_kanten_datei); jede Zeile nur einmal, unter derselben Sperre
    fs.mkdirSync(path.dirname(this.o.kantenDatei), { recursive: true });
    await this.unterSperre('d=$1; shift; for z in "$@"; do grep -qxF -- "$z" "$d" 2>/dev/null || printf \'%s\\n\' "$z" >> "$d"; done', this.o.kantenDatei,
      ...kantenZeilen(this.o.instanz, name));
  }

  private neuerKlient(fabrik: () => Klient = this.o.klient): Klient {
    const k = fabrik();
    k.on('ended', () => {                              // Loop: falsches Ende überstimmen, sonst ist ended das Ende
      if (this.k !== k) return;
      if (this.el?.typ === 'loop' && this.laeuft) k.spielt = true; else this.laeuft = false;
    });
    k.on('geladen', (x) => {                           // N1: eine Datei, die niemand erwartet, wurde im Vorhörer getauscht (überholte Ladung fertig): er steht bei 0, die vorige läuft nicht mehr
      const pfad = (x as { pfad?: string }).pfad;
      if (this.k === k && this.el && pfad !== this.el.pfad && pfad !== this.erwartet) { this.el = null; this.laeuft = false; }   // Review R1: auch nach stopp (erwartet null): der Vorhörer hält jetzt diese Datei bei 0
    });
    k.on('fehler', (t) => {                            // the previewer refused the switch (built before it knew /v/switch): do it the old way
      if (this.k !== k || !String(t).includes('/v/switch') || !this.lastSwitch) return;
      this.noSwitch = true;
      this.switchByJump(k, this.lastSwitch.from, this.lastSwitch.to);
      this.lastSwitch = null;
    });
    k.on('beendet', () => {                            // B2: der Vorhörer-Prozess ist tot (kill, Absturz): nächste Anfrage startet neu
      if (this.zweit === k) { this.zweit = null; this.zweitStart = null; void (k as unknown as { stoppe?: () => Promise<void> }).stoppe?.()?.catch?.(() => {}); return; }
      if (this.k !== k) return;
      this.noSwitch = false;
      this.k = null; this.start = null; this.el = null; this.laeuft = false;
      void (k as unknown as { stoppe?: () => Promise<void> }).stoppe?.()?.catch?.(() => {});
    });
    return k;
  }

  /** One click sequence for every caller (preset preview, slot audition, sample and kit preview, hand): a caller whose work takes time (a render) takes a number
   *  when its request arrives and hands it to spiele(); if any newer click or stop came in meanwhile, spiele refuses it as ueberholt and nothing plays. */
  neuerKlick(): number { return ++this.nr; }

  /** True while nothing else (another click, a stop, the end) has taken the voice since the click `klick`. */
  gilt(klick: number): boolean { return klick === this.nr; }

  /** Silences the sound `sha` if it is still the one that plays, for an owner whose click was overtaken by one that has not replaced it (it still renders, or
   *  it failed). Takes no click number, so that newer click may still play. */
  pausiere(sha: string): void {
    if (this.el?.sha !== sha || !this.laeuft) return;
    this.laeuft = false; this.loeseAb(); this.k?.pause();
  }

  /** The two checks of a start, for a caller that renders first: throws kern_ohne_vorhoerkanal or kein_kopfhoerer. Starts and stops nothing. */
  async bereit(): Promise<void> {
    if (!this.o.kernNurCue()) throw new VorhoerFehler(503, 'kern_ohne_vorhoerkanal');
    this.kopf.bis = 0;
    if (!(await this.kopfhoerer())) throw new VorhoerFehler(409, 'kein_kopfhoerer');
  }

  /** `ziel` (B5, preview in time): evaluated after the load, right before the start; a number starts the preview on that CLOCK_MONOTONIC ns (play_um),
   *  null or no function starts at once. The answer says which one happened. `ab` (loops): the second of the loop the start begins at, asked with that target. */
  async spiele(e: Element, klick?: number, ziel?: () => number | null, ab?: (zielNs: number | null) => number): Promise<{ ziel_ns: number | null }> {
    const ueberholt = (): VorhoerFehler => new VorhoerFehler(409, 'ueberholt');
    if (klick !== undefined && klick !== this.nr) throw ueberholt();
    const nr = klick ?? ++this.nr;
    this.abbruch?.();                                    // F2: die Ladung der überholten Anfrage nicht abwarten
    this.loeseAb();                                      // a pending handover: the outgoing loop must not run on under the new sound
    if (!this.o.kernNurCue()) { try { await this.kantenWeg(); } catch { /* Sperre nicht zu bekommen: die 503 kommt trotzdem, stand() räumt später nach */ } await this.ende(); throw new VorhoerFehler(503, 'kern_ohne_vorhoerkanal'); }
    this.kopf.bis = 0;                                   // beim Start immer frisch prüfen
    if (!(await this.kopfhoerer())) throw new VorhoerFehler(409, 'kein_kopfhoerer');
    // B1: ein Ladevorgang zur Zeit, in Anfragereihenfolge. Eine überholte Anfrage lädt nie und beantwortet nie die neueste.
    const vorher = this.lade;
    let frei!: () => void;
    this.lade = new Promise<void>((ok) => { frei = ok; });
    try {
      await vorher;
      if (nr !== this.nr) throw ueberholt();
      if (!this.k) { this.k = this.neuerKlient(); const k = this.k; this.start = k.starte().catch((x) => { if (this.k === k) this.k = null; void (k as unknown as { stoppe?: () => Promise<void> }).stoppe?.()?.catch?.(() => {}); throw x; }); }
      try { await this.start; } catch (x) { throw new VorhoerFehler(503, `vorhoerer_start: ${(x as Error).message}`); }
      if (nr !== this.nr) throw ueberholt();
      if (!this.k) throw new VorhoerFehler(503, 'vorhoerer_start: beendet');
      await this.kanten();
      if (nr !== this.nr) throw ueberholt();             // während der Sperre überholt: gar nicht erst laden
      const k = this.k;
      const g = await this.ladeAuf(k, e.pfad);
      if (nr !== this.nr) throw ueberholt();             // während des Ladens kam eine neuere Anfrage (oder stopp): nichts spielen
      this.el = { ...e, dauer_s: g.dauer_s };
      this.lastSwitch = null;
      return { ziel_ns: this.starteAuf(k, e, g.dauer_s, ziel, ab) };
    } finally { frei(); }
  }

  // not async: one more promise turn between `geladen` and the caller would let a late `geladen` of an overtaken file slip in before this.el is set
  private ladeAuf(k: Klient, pfad: string): Promise<{ dauer_s: number }> {
    this.erwartet = pfad;
    return new Promise<{ dauer_s: number }>((ok, f) => {
      const ab = (): void => { clearTimeout(zeit); k.off('geladen', bei); k.off('fehler', fehl); k.off('beendet', tot); if (this.abbruch === abbr) this.abbruch = null; };
      const zeit = setTimeout(() => { ab(); f(new VorhoerFehler(504, 'laden_zeitlimit')); }, 15_000);
      const bei = (x: unknown): void => {                // nur die Antwort für DIESE Datei (ein spätes geladen einer älteren zählt nicht)
        if ((x as { pfad?: string }).pfad !== pfad) return;
        ab(); ok(x as { dauer_s: number });
      };
      const fehl = (t: unknown): void => {                // nur der Fehler dieser Datei: der Vorhörer hängt den Pfad an jede Ladefehlermeldung (ein später Fehler einer überholten Datei zählt nicht)
        if (!String(t).includes(pfad.slice(0, 150))) return;
        ab(); f(new VorhoerFehler(422, `format: ${String(t)}`)); };
      const tot = (): void => { ab(); f(new VorhoerFehler(503, 'vorhoerer_beendet')); };
      const abbr = (): void => { ab(); f(new VorhoerFehler(409, 'ueberholt')); };
      this.abbruch = abbr;
      k.on('geladen', bei); k.on('fehler', fehl); k.on('beendet', tot);
      k.laden(pfad);
    }).finally(() => { this.erwartet = null; });
  }

  private starteAuf(k: Klient, e: Element, dauer: number, ziel?: () => number | null, ab?: (zielNs: number | null) => number): number | null {
    if (e.typ === 'loop' && e.section) { k.loop(e.section.from_s, e.section.to_s); k.springe(e.section.from_s); }
    else if (e.typ === 'loop') k.loop(0, e.loop_to_s ?? dauer);
    else { k.loopAus(); if (e.typ === 'track') k.springe(Math.round(dauer * 0.25 * 1000) / 1000); }
    const zns = ziel ? ziel() : null;
    if (ab) k.springe(Math.round(ab(zns) * 1000) / 1000);
    if (zns === null) k.play(); else k.playUm(zns);
    this.laeuft = true;
    return zns;
  }

  // the outgoing previewer of a handover stops now (the target has come, or something else takes the voice)
  private loeseAb(): void {
    const a = this.abloese; if (!a) return;
    this.abloese = null; clearTimeout(a.timer); a.klient.pause();
  }

  /** Replaces the running sound by `e` without a gap: the standby previewer loads it and starts on `ziel` (CLOCK_MONOTONIC ns), the running one plays on
   *  until then. Without a standby, or with nothing running, it is spiele (the one previewer loads, then starts). `klick` must still hold. */
  async uebergib(e: Element, klick: number, ziel: () => number | null, ab: (zielNs: number | null) => number): Promise<{ ziel_ns: number | null }> {
    const ueberholt = (): VorhoerFehler => new VorhoerFehler(409, 'ueberholt');
    if (klick !== this.nr) throw ueberholt();
    const fabrik = this.o.standby;
    if (!fabrik || !this.k || !this.laeuft) return this.spiele(e, klick, ziel, ab);
    const vorher = this.lade;
    let frei!: () => void;
    this.lade = new Promise<void>((ok) => { frei = ok; });
    try {
      await vorher;
      this.loeseAb();
      if (klick !== this.nr) throw ueberholt();
      if (!this.zweit) {
        const k = this.neuerKlient(fabrik); this.zweit = k;
        this.zweitStart = k.starte().catch((x) => { if (this.zweit === k) this.zweit = null; void (k as unknown as { stoppe?: () => Promise<void> }).stoppe?.()?.catch?.(() => {}); throw x; });
      }
      try { await this.zweitStart; } catch (x) { throw new VorhoerFehler(503, `vorhoerer_start: ${(x as Error).message}`); }
      const neu = this.zweit;
      if (!neu) throw new VorhoerFehler(503, 'vorhoerer_start: beendet');
      await this.kanten(STANDBY_NAME);
      await this.kanten();
      if (klick !== this.nr) throw ueberholt();
      const g = await this.ladeAuf(neu, e.pfad);
      const alt = this.k;
      if (klick !== this.nr || !alt) throw ueberholt();
      const start = this.start;
      this.k = neu; this.start = this.zweitStart; this.zweit = alt; this.zweitStart = start;
      this.el = { ...e, dauer_s: g.dauer_s };
      this.lastSwitch = null;
      const zns = this.starteAuf(neu, e, g.dauer_s, ziel, ab);
      if (zns === null) alt.pause();
      else {
        const warte = Math.max(0, (zns - Number(process.hrtime.bigint())) / 1e6);
        this.abloese = { klient: alt, timer: setTimeout(() => this.loeseAb(), warte) };
      }
      return { ziel_ns: zns };
    } finally { frei(); }
  }

  springe(richtung: 1 | -1): void {
    const k = this.k, e = this.el; if (!k || !e) return;
    if (e.typ !== 'track') { if (richtung < 0) k.springe(0); return; }
    const s = k.geschaetztePosition() ?? 0;
    const schritt = e.bpm ? (8 * 4 * 60) / e.bpm : 15;   // 8 Takte à 4 Schläge, sonst 15 s
    k.springe(Math.round(Math.max(0, Math.min(e.dauer_s - 1, s + richtung * schritt)) * 1000) / 1000);
  }

  /** Moves the running loop of a sectioned file to another section of the same length, at the same place of the loop, without a click
   *  (the previewer crossfades). Nothing happens for a file that was not loaded with a section. */
  switchSection(to: Section): void {
    const k = this.k, e = this.el;
    if (!k || !e?.section) return;
    const from = e.section;
    this.el = { ...e, section: to };
    if (this.noSwitch) return this.switchByJump(k, from, to);
    this.lastSwitch = { from, to };
    k.switchLoop(to.from_s, to.to_s);
  }
  private switchByJump(k: Klient, from: Section, to: Section): void {
    const length = from.to_s - from.from_s, at = (((k.geschaetztePosition() ?? from.from_s) - from.from_s) % length + length) % length;
    k.loop(to.from_s, to.to_s);
    k.springe(Math.round((to.from_s + at) * 1000) / 1000);
  }

  stoppe(): void { this.nr++; this.abbruch?.(); this.laeuft = false; this.loeseAb(); this.k?.pause(); }   // nr++: eine ladende Anfrage soll danach nicht doch noch spielen

  async stand(): Promise<{ sha: string; typ: string; s: number | null; dauer_s: number; spielt: boolean; kopfhoerer: boolean; gekuerzt?: true } | { spielt: false; kopfhoerer: boolean }> {
    const kopfhoerer = await this.kopfhoerer();
    if (!this.o.kernNurCue()) {   // auch ohne laufenden Vorhörer (er beendet sich selbst, wenn der Kern kein Nur-Cue mehr meldet): die Kanten müssen weg
      if (this.k) await this.ende(); else { try { await this.kantenWeg(); } catch { /* keine Datei */ } }
      return { spielt: false, kopfhoerer };
    }   // B3: Kern ohne Nur-Cue (Rückweg, Neustart): Vorhörer weg, Kanten weg
    if (!this.k || !this.el) return { spielt: false, kopfhoerer };
    if (!kopfhoerer && this.laeuft) this.stoppe();     // Kopfhörer ab während des Hörens: anhalten, die Seite meldet es
    return { sha: this.el.sha, typ: this.el.typ, s: this.k.geschaetztePosition(), dauer_s: this.el.dauer_s, spielt: this.laeuft, kopfhoerer, ...(this.el.dauer_s >= VORHOER_MAX_S - 0.01 ? { gekuerzt: true as const } : {}) };
  }

  async ende(): Promise<void> {   // Ende der Oberfläche oder Kern ohne Nur-Cue: Vorhörer beenden, eigene Kanten-Zeilen entfernen (B3)
    this.nr++;
    this.loeseAb();
    const beide = [this.k, this.zweit] as unknown as ({ stoppe?: () => Promise<void> } | null)[];
    this.k = null; this.start = null; this.el = null; this.laeuft = false; this.zweit = null; this.zweitStart = null;
    try { await this.kantenWeg(); } catch { /* ohne Datei oder Ordner: nichts zu entfernen */ }
    await Promise.all(beide.map((k) => k?.stoppe?.()));
  }
}
