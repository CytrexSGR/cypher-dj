// S19 (MIDI learn): the flow of one assignment. The page asks to learn a target (scharf), the kern is armed (/k/lernen: an 1 for a knob, an 2 for
// a switch or action, then a pad or button press counts), the first CC or press on midi_ein_1 comes back as /e/gelernt (nr 128 and up: a note), the store writes lernen.json and the kern reloads it (/k/mapping geraet "lernen"). The state
// "armed" lives here, not in the kern: the kern only knows the id. A capture whose id is not the current arming is stale and dropped.
// The kern reports on which raw input the CC came (/e/gelernt quelle 1..8 = midi_ein_1..8): that is the controller place, and the assignment
// goes into the table of that place.
// Every outcome goes out as SSE {a:'lernen', f:{stand, pfad, ...}} so every open page follows.
import type { BereichKontext } from '../../http/router.ts';
import { LernFehler, lernName, type Art, type ErsetzModus, type ErsetzOpt, type LernSpeicher, type MakroEintrag, type Neu, type Typ } from './store.ts';
import { zielArt } from './targets.ts';

export interface Zeit { setzen(f: () => void, ms: number): unknown; loeschen(h: unknown): void }
// kartenName: the name the kern is asked to load for a table. The page server writes a resolved copy <table>.aufgeloest.json (erz/<n> targets turned into
// spur/<nr>, pult_map.ts) and the kern takes it for the slot of its table (net.cpp lern_slot); the hook gives the resolved name when the copy is current
// for this table, else the plain name. Without the hook the plain name is loaded.
export interface AblaufOptionen { fristMs?: number; zeit?: Zeit; kartenName?: (name: string) => string | Promise<string>; holdKnob?: (pfad: string) => boolean }
type Ausgang = { stand: 'fertig' | 'ohne_antwort' } | { stand: 'abgelehnt'; grund: string; text?: string };
interface Wartet { pfad: string; id: number; gen: number | null; timer: unknown }

const num = (x: unknown): number => Number(x ?? 0);
export const HAND_IN_TEXT = 'this controller is mapped on hand_in; choose it as MIDI input under Devices';

export class LernAblauf {
  private wartet: Wartet | null = null;
  private gen: number | null = null;                 // last /e/neustart generation seen
  // Has this kern shown that it knows the places 2..8 (a capture from one of them, or one of their inputs linked)? A kern from before the
  // eight inputs would take the name "lernen-2" for a base mapping and replace the desk with it: without the proof the file is written and
  // left for the kern's next start.
  private mehrPlaetze = false;
  private kette: Promise<unknown> = Promise.resolve();   // writes one after the other
  private readonly fristMs: number;
  private readonly zeit: Zeit;
  private readonly kartenName: (name: string) => string | Promise<string>;
  private readonly holdKnob: (pfad: string) => boolean;
  private readonly ctx: BereichKontext;
  private readonly speicher: LernSpeicher;
  constructor(ctx: BereichKontext, speicher: LernSpeicher, opt: AblaufOptionen = {}) {
    this.ctx = ctx;
    this.speicher = speicher;
    this.fristMs = opt.fristMs ?? 20000;
    this.kartenName = opt.kartenName ?? ((n) => n);
    this.holdKnob = opt.holdKnob ?? (() => false);
    this.zeit = opt.zeit ?? { setzen: (f, ms) => { const t = setTimeout(f, ms); t.unref?.(); return t; }, loeschen: (h) => clearTimeout(h as NodeJS.Timeout) };
  }

  lage(): { pfad: string; frist_ms: number } | null { return this.wartet ? { pfad: this.wartet.pfad, frist_ms: this.fristMs } : null; }

  // Arm the kern for this target. A second call replaces the first (the kern takes the new id).
  scharf(pfad: string): void {
    this.entwaffne(false);
    const tasten = zielArt(pfad) !== 'regler' || this.holdKnob(pfad);
    const id = this.ctx.sende('/k/lernen', { an: tasten ? 2 : 1 });
    const timer = this.zeit.setzen(() => this.ablauf(id), this.fristMs);
    this.wartet = { pfad, id, gen: this.gen, timer };
  }

  // The page cancels (pfad null) or the same knob is clicked again.
  abbrechen(): void {
    const w = this.wartet;
    if (!w) return;
    this.entwaffne(true);
    this.ctx.verteile({ a: 'lernen', f: { stand: 'abgebrochen', pfad: w.pfad } });
  }

  private entwaffne(sendeAus: boolean): void {
    if (!this.wartet) return;
    this.zeit.loeschen(this.wartet.timer);
    this.wartet = null;
    if (sendeAus) this.ctx.sende('/k/lernen', { an: 0 });
  }

  private ablauf(id: number): void {
    const w = this.wartet;
    if (!w || w.id !== id) return;
    this.wartet = null;
    this.ctx.sende('/k/lernen', { an: 0 });
    this.ctx.verteile({ a: 'lernen', f: { stand: 'abgelaufen', pfad: w.pfad } });
  }

  // Kern events: /e/gelernt finishes an arming, /e/neustart of a new generation ends it (the new kern is not armed).
  ereignis(adresse: string, f: Record<string, unknown>): void {
    if (adresse === '/zustand/ein') { if ((num(f.verbunden) & 0xFE00) !== 0) this.mehrPlaetze = true; return; }
    if (adresse === '/e/neustart') {
      const g = num(f.generation);
      if (this.gen !== null && this.gen !== g) this.mehrPlaetze = false;
      if (this.wartet && this.wartet.gen !== null && this.wartet.gen !== g) {
        const w = this.wartet;
        this.zeit.loeschen(w.timer);
        this.wartet = null;
        this.ctx.verteile({ a: 'lernen', f: { stand: 'abgelaufen', pfad: w.pfad } });
      } else if (this.wartet && this.wartet.gen === null) this.wartet.gen = g;
      this.gen = g;
      return;
    }
    if (adresse !== '/e/gelernt') return;
    const w = this.wartet;
    if (!w || num(f.id) !== w.id) return;   // stale: not the current arming
    this.zeit.loeschen(w.timer);
    this.wartet = null;
    const note = num(f.nr) >= 128;
    const pfad = w.pfad, kanal = num(f.kanal), nr = num(f.nr) % 128, platz = num(f.quelle);
    // a knob keeps the default (a CC "absolut"); a pad or button is a press (a hold switch: speichere() makes it held)
    const typ: Typ = note ? 'note' : 'cc';
    const quelle = this.holdKnob(pfad) ? { typ } : zielArt(pfad) === 'regler' ? {} : { typ, art: 'taste' as const };
    if (platz >= 2) this.mehrPlaetze = true;
    if (platz === 0) { this.ctx.verteile({ a: 'lernen', f: { stand: 'hand_in', pfad, kanal, nr, text: HAND_IN_TEXT } }); return; }
    // `belegt` (the base mapping of the console uses this CC and channel) is not a reason to refuse: a controller place has its own port and its own table,
    // so the same numbers on the console's device do not meet it. (Until 2026-11-18 this was refused: CC 14 on channel 1 is the master fader of the
    // APC20, and encoder 2 of a Launch Control could not be learned.)
    this.kette = this.kette.then(() => this.speichere(pfad, kanal, nr, platz, quelle)).catch((e) => this.ctx.log({ typ: 'lernen_fehler', fehler: (e as Error)?.message ?? String(e) }));
  }

  // Delete one assignment and reload the table.
  loesche(pfad: string): Promise<void> {
    const lauf = this.kette.then(async () => {
      await this.lade(this.speicher.loesche(pfad), pfad, 'geloescht');
    });
    this.kette = lauf.catch(() => undefined);
    return lauf;
  }

  // Assign a CC or a note to a target without a capture (the page picked the control from a layout): the same write, kern reload and events as a capture.
  // `quelle` is what the control sends and how the kern reads it (typ and art default to a CC "absolut"; the route decides them from the target).
  // Resolves with how it ended ('fertig', 'ohne_antwort': files kept, the kern loads them at its next start) and rejects with a LernFehler when it was refused.
  setze(pfad: string, kanal: number, nr: number, platz: number, quelle: { typ?: Typ; art?: Art; hold?: true } = {}): Promise<'fertig' | 'ohne_antwort'> {
    const lauf = this.kette.then(async () => {
      const r = await this.speichere(pfad, kanal, nr, platz, quelle);
      if (r.stand === 'abgelehnt') throw r.grund === 'lernen_datei_kaputt' ? new LernFehler(r.grund, 409) : r.grund === 'lernen_makro_auf_knopf' ? new LernFehler(r.grund, 409, r.text) : new LernFehler('lernen_abgelehnt', 409, `the assignment was refused (${r.grund}); nothing was changed`);
      return r.stand;
    });
    this.kette = lauf.catch(() => undefined);
    return lauf;
  }

  // Write one controller macro (steuermakro/<n>) and reload the kern: the same chain, events and refusal handling as setze.
  // Rejects with a LernFehler when refused.
  setzeMakro(m: MakroEintrag): Promise<'fertig' | 'ohne_antwort'> {
    const lauf = this.kette.then(async () => {
      let plaetze: number[];
      try { plaetze = this.speicher.setzeMakro(m); } catch (e) {
        if (e instanceof LernFehler) this.ctx.verteile({ a: 'lernen', f: { stand: 'abgelehnt', pfad: m.ziel, grund: e.grund } });
        throw e;
      }
      const r = await this.lade(plaetze, m.ziel, 'fertig', m.kanal, m.nr, m.platz);
      if (r.stand === 'abgelehnt') {
        throw r.grund === 'lernen_datei_kaputt' ? new LernFehler(r.grund, 409)
          : new LernFehler('lernen_abgelehnt', 409, `the macro was refused (${r.grund}); nothing was changed`);
      }
      return r.stand;
    });
    this.kette = lauf.catch(() => undefined);
    return lauf;
  }

  private async speichere(pfad: string, kanal: number, nr: number, platz: number, quelle: { typ?: Typ; art?: Art; hold?: true } = {}): Promise<Ausgang> {
    let plaetze: number[];
    // a captured button on a hold switch is held, not read as a knob position
    const held = quelle.art === undefined && this.holdKnob(pfad) ? { art: 'taste' as const, hold: true as const } : {};
    try { plaetze = this.speicher.zuordne({ pfad, kanal, nr, platz, ...quelle, ...held }); } catch (e) {
      const grund = e instanceof LernFehler ? e.grund : 'intern';
      this.ctx.verteile({ a: 'lernen', f: { stand: 'abgelehnt', pfad, grund, ...(e instanceof LernFehler && e.text ? { text: e.text } : {}) } });
      return { stand: 'abgelehnt', grund, ...(e instanceof LernFehler && e.text ? { text: e.text } : {}) };
    }
    return this.lade(plaetze, pfad, 'fertig', kanal, nr, platz);
  }

  // Controller follow and presets: replace the knob entries (modus 'bk') or all learned entries (modus 'alle') of one place in one write, then reload the kern
  // once for each place whose file changed. An unchanged table writes and reloads nothing. Resolves with how it ended, rejects with a LernFehler for a damaged file.
  ersetze(platz: number, neu: Neu[], modus: ErsetzModus = 'bk', eigeneQuellen: readonly Neu[] = [], opt: ErsetzOpt = {}): Promise<{ stand: 'fertig' | 'ohne_antwort' | 'abgelehnt'; grund?: string; plaetze: number[]; gesetzt: Neu[]; kollidiert: Neu[] }> {
    const lauf = this.kette.then(async () => {
      let r;
      try { r = this.speicher.ersetzeKnoepfe(platz, neu, modus, eigeneQuellen, opt); } catch (e) {
        if (e instanceof LernFehler) this.ctx.verteile({ a: 'lernen', f: { stand: 'abgelehnt', pfad: neu[0]?.pfad ?? '', grund: e.grund } });
        throw e;
      }
      if (r.plaetze.length === 0) return { stand: 'fertig' as const, ...r };
      const pfad = r.gesetzt[0]?.pfad ?? neu[0]?.pfad ?? '';
      const a = await this.kernLaden(r.plaetze, pfad);
      if (a.stand === 'fertig') this.ctx.verteile({ a: 'lernen', f: { stand: 'ersetzt', platz, plaetze: r.plaetze } });
      return a.stand === 'abgelehnt' ? { ...r, stand: a.stand, grund: a.grund } : { ...r, stand: a.stand };
    });
    this.kette = lauf.catch(() => undefined);
    return lauf;
  }

  // The encoder factor of a place changed (geraete.json): write it into the tables and reload the kern once for each place whose file changed.
  faktorenAnwenden(): Promise<{ stand: 'fertig' | 'ohne_antwort' | 'abgelehnt'; plaetze: number[] }> {
    const lauf = this.kette.then(async () => {
      const plaetze = this.speicher.faktorenAnwenden();
      if (plaetze.length === 0) return { stand: 'fertig' as const, plaetze };
      const a = await this.kernLaden(plaetze, '');
      if (a.stand === 'fertig') this.ctx.verteile({ a: 'lernen', f: { stand: 'ersetzt', platz: plaetze[0], plaetze } });
      return { stand: a.stand, plaetze };
    });
    this.kette = lauf.catch(() => undefined);
    return lauf;
  }

  // Ask the kern to reload the tables of the changed places and tell the pages how it went.
  private async lade(plaetze: number[], pfad: string, erfolg: 'fertig' | 'geloescht', kanal?: number, nr?: number, platz?: number): Promise<Ausgang> {
    const a = await this.kernLaden(plaetze, pfad);
    if (a.stand !== 'fertig') return a;
    this.ctx.verteile({ a: 'lernen', f: { stand: erfolg, pfad, kanal, nr, ...(platz !== undefined ? { platz } : {}) } });
    return a;
  }

  // The name the kern is asked to load for a place: the resolved copy the page server wrote for its table, else the plain table name.
  private async ladeName(platz: number): Promise<string> {
    const n = lernName(platz);
    try { return (await this.kartenName(n)) || n; } catch { return n; }
  }

  // The reload itself: one /k/mapping per changed place; the failure events go out here, the success event is the caller's.
  private async kernLaden(plaetze: number[], pfad: string): Promise<Ausgang> {
    for (const p of plaetze) {
      if (p >= 2 && !this.mehrPlaetze) continue;   // see mehrPlaetze: the file is kept, the kern loads it at its next start
      const id = this.ctx.sende('/k/mapping', { geraet: await this.ladeName(p) });
      const q = await this.ctx.warteQuittung(id, undefined, true);
      if (q === null) { this.ctx.verteile({ a: 'lernen', f: { stand: 'ohne_antwort', pfad } }); return { stand: 'ohne_antwort' }; }   // files kept: the kern loads them at its next start
      if (q.status === 3 || q.status === 5) continue;
      this.speicher.stelleWiederHer(plaetze);   // the kern refused a new file: the tables stay what they were, and so do the files
      for (const r of plaetze) if (r !== p && (r === 1 || this.mehrPlaetze)) this.ctx.sende('/k/mapping', { geraet: await this.ladeName(r) });   // and the kern takes the old ones back
      this.ctx.verteile({ a: 'lernen', f: { stand: 'abgelehnt', pfad, grund: q.grund || 'abgelehnt' } });
      return { stand: 'abgelehnt', grund: q.grund || 'abgelehnt' };
    }
    return { stand: 'fertig' };
  }
}
