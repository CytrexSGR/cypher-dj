// Plan live-module task 8 (decisions 7, 16): POST /modul/blend {slot, stem, wert, takte?} sets the blend of one stem of a module. wert 0..1 is stored on the
// stem group (`blend`); the command blend_setzen turns it into the two track faders by the equal-power law (original / new instrument path). Only a stem
// with a new path (Drums, Bass once their MIDI is in) can be blended, else 409 kein_neuer_pfad. takte 0 or absent: one undo step and the answer holds the
// new state. takte > 0: both track fader rows move on the core clock (ramp.ts, about every 1/16), the model gets the end value once at the end (one undo
// step); the answer comes at once with zustand 'rampe', the end as the event {a:'modul', f:{blend}} and in GET /modul/stand under `blend`.
import { modulAmPlatz, normierePlatz, type Slot } from '../../project/live.ts';
import { aendereStand } from '../../project/state.ts';
import { fuehreListeAus } from '../../project/commands.ts';
import { blendFader, blendPfad, type Projekt } from '../../project/model.ts';
import { STEMS, type Stem } from '../../project/stems.ts';
import { takteProLive } from '../../project/taktart_live.ts';
import type { BereichKontext } from '../../http/router.ts';
import { quittungAbgelehnt } from '../proj/core_path.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { ProjZugang } from '../proj/area.ts';
import { fahreRampe, type RampeEnde } from './ramp.ts';
import { LEEREN_TAKTE, type LeerenOptionen } from './leeren.ts';

export const GRIFF_RUHE_MS = 400;                                                  // a knob gesture ends when no new value came for this long
const LOG_PAUSE_MS = 60_000;                                                    // one refusal line per stem, reason and minute
const STEM_NAME: Record<Stem, string> = { drums: 'Drums', bass: 'Bass', other: 'Other', vocals: 'Vocals', guitar: 'Guitar', piano: 'Piano' };
export interface BlendStand {
  zustand: 'rampe' | 'fertig' | 'abgebrochen' | 'fehler'; stem: Stem; wert: number; takte: number; ende?: RampeEnde;
  grund?: string; text?: string; rev?: number;
}

export class ModulBlend {
  private readonly ctx: BereichKontext;
  private readonly zugang: ProjZugang;
  private readonly o: LeerenOptionen;
  private readonly zustand: Partial<Record<Slot, Partial<Record<Stem, BlendStand>>>> = {};
  private readonly laufend = new Map<string, Promise<void>>();
  private readonly griffe = new Map<string, { timer: ReturnType<typeof setTimeout>; wert: number; slug: string; top: string; kindId: string }>();
  private readonly geloggt = new Map<string, number>();
  constructor(ctx: BereichKontext, zugang: ProjZugang, o: LeerenOptionen = {}) { this.ctx = ctx; this.zugang = zugang; this.o = o; }

  stand(): Record<string, unknown> { return JSON.parse(JSON.stringify(this.zustand)) as Record<string, unknown>; }
  fertig(slot: Slot, stem: Stem): Promise<void> { return this.laufend.get(`${slot}/${stem}`) ?? Promise.resolve(); }   // for tests
  private setze(slot: Slot, stem: Stem, s: BlendStand): void {
    (this.zustand[slot] ??= {})[stem] = s;
    this.ctx.verteile({ a: 'modul', f: { blend: { [slot]: { [stem]: s } } } });
  }

  async blende(d: Record<string, unknown>, quelle: 'andreas' | 'cypher'): Promise<Antwort> {
    for (const k of Object.keys(d)) {
      if (k !== 'slot' && k !== 'stem' && k !== 'wert' && k !== 'takte') throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
    }
    const s0 = normierePlatz(d.slot);                                          // a place: 1..4 or A..D
    if (s0 === undefined) throw new ProjFehler(400, 'argument_ungueltig', { detail: "slot: a place 1..4 or 'A'..'D'" });
    d = { ...d, slot: s0 };
    if (typeof d.stem !== 'string' || !(STEMS as readonly string[]).includes(d.stem)) {
      throw new ProjFehler(400, 'argument_ungueltig', { detail: `stem: one of ${STEMS.join(', ')}` });
    }
    if (typeof d.wert !== 'number' || !Number.isFinite(d.wert) || d.wert < 0 || d.wert > 1) {
      throw new ProjFehler(400, 'argument_ungueltig', { detail: 'wert: number 0..1' });
    }
    const takte = d.takte ?? 0;
    if (typeof takte !== 'number' || !LEEREN_TAKTE.includes(takte)) {
      throw new ProjFehler(400, 'argument_ungueltig', { detail: `takte: one of ${LEEREN_TAKTE.join(', ')}` });
    }
    const slot: Slot = s0, stem = d.stem as Stem, wert = d.wert;
    if (quelle === 'cypher' && this.ctx.kiGestoppt()) throw new ProjFehler(409, 'ki_gestoppt');
    const o = this.zugang.offen();
    if (!o || !o.projekt.live) throw new ProjFehler(409, 'kein_liveprojekt');
    const top = modulAmPlatz(o.projekt, slot);
    if (top === undefined) throw new ProjFehler(409, 'slot_leer', { slot });
    const kind = o.projekt.gruppen.find((g) => g.ausgang?.id === top && g.name === STEM_NAME[stem]);
    const pf = kind ? blendPfad(o.projekt, kind.id) : null;
    if (!kind || !pf) throw new ProjFehler(409, 'kein_neuer_pfad', { slot, stem });
    if (this.laufend.has(`${slot}/${stem}`)) throw new ProjFehler(409, 'rampe_laeuft', { slot, stem });
    const von = kind.blend ?? 0;
    const u = this.o.kern?.uhr();                                                  // before the ramp starts to move the clock
    const lauf = this.lauf(slot, stem, o.slug, top, kind.id, von, wert, takte, quelle).finally(() => this.laufend.delete(`${slot}/${stem}`));
    this.laufend.set(`${slot}/${stem}`, lauf);
    const kopf = { slot, stem, gruppe_id: kind.id, wert, takte };
    if (takte === 0) {
      await lauf;
      const s = this.zustand[slot]![stem]!;
      if (s.zustand === 'fehler') throw new ProjFehler(500, s.grund ?? 'intern', { text: s.text });
      return { code: 200, j: { ...kopf, zustand: s.zustand, rev: s.rev, blend: wert, fader_db: blendFader(wert, kind.neu_trim_db ?? 0) } };
    }
    return { code: 200, j: { ...kopf, zustand: 'rampe', ...(u ? { ende_beat: u.beat + takte * takteProLive(o.projekt.taktart) } : {}) } };
  }

  private schreibeZeile(nr: number, db: number): void {
    const u = this.o.kern?.uhr();
    const ab = u?.beat ?? 0;
    const pfad = `spur/${nr}/fader`;
    const id = this.ctx.sende('/k/teil', { quelle: 'andreas', plan: '', teil: 0, pfad, ab_beat: ab, dauer_beats: 0, nach: db, form: 0, politik: 1,
      gruppe: '', hoerschein: '' });
    void this.ctx.warteQuittung(id, ab, true).then((q) => {
      if (quittungAbgelehnt(q)) this.ctx.log({ typ: 'modul_blend_regler_abgelehnt', pfad, grund: q?.grund });
    }, () => undefined);
  }

  private gleich(slug: string, slot: Slot, top: string): Projekt | null {
    const o = this.zugang.offen();
    return o && o.slug === slug && modulAmPlatz(o.projekt, slot) === top ? o.projekt : null;
  }

  private zeilenZurueck(p: Projekt | null, kindId: string): void {
    const pf = p ? blendPfad(p, kindId) : null;
    if (pf) { this.schreibeZeile(pf.original.nr, pf.original.fader_db); this.schreibeZeile(pf.neu.nr, pf.neu.fader_db); }
  }

  /** The commit part: the blend value into the model as one undo step ("Blend Drums module A"); answers the new revision. */
  private async schreibeModell(p: Projekt, slot: Slot, stem: Stem, kindId: string, nach: number, quelle: 'andreas' | 'cypher'): Promise<number> {
    const neu = fuehreListeAus(p, [{ befehl: 'blend_setzen', gruppe_id: kindId, wert: nach }], { quelle }).projekt;
    const meta = { quelle, label: `Blend ${STEM_NAME[stem]} module ${slot}` };
    const w = aendereStand(this.zugang.offen()!.verlauf, p, neu, meta, this.zugang.haken());
    if (w.eintrag !== null) await this.zugang.uebernimm(w, meta);
    return this.zugang.offen()?.projekt.rev ?? w.projekt.rev;
  }

  /**
   * A step of a knob gesture (learned CC on modul/<X>/blend/<stem>, source andreas): the two fader rows follow every value; after GRIFF_RUHE_MS without
   * a new value of this stem the end value goes into the model once (one undo step per gesture) and the event {a:'modul', f:{blend}} is published.
   * Answers true when the step was taken, false when refused; a refusal is logged as modul_blend_griff_abgelehnt (once per stem, reason and minute), never thrown. A running ramp of the stem wins.
   */
  greife(slot: Slot, stem: Stem, wert: number): boolean {
    const key = `${slot}/${stem}`;
    const ab = (grund: string): false => { this.logEinmal(key, grund, { slot, stem }); return false; };
    try {
      const o = this.zugang.offen();
      if (!o || !o.projekt.live) return ab('kein_liveprojekt');
      const top = modulAmPlatz(o.projekt, slot);
      if (top === undefined) return ab('slot_leer');
      const kind = o.projekt.gruppen.find((g) => g.ausgang?.id === top && g.name === STEM_NAME[stem]);
      if (!kind || !blendPfad(o.projekt, kind.id)) return ab('kein_neuer_pfad');
      if (this.laufend.has(key)) return ab('rampe_laeuft');
      this.bewegeZeilen(o.projekt, kind.id, wert);
      const alt = this.griffe.get(key);
      if (alt) clearTimeout(alt.timer);
      const timer = setTimeout(() => this.griffEnde(slot, stem), GRIFF_RUHE_MS);
      this.griffe.set(key, { timer, wert, slug: o.slug, top, kindId: kind.id });
      return true;
    } catch (e) {
      this.ctx.log({ typ: 'modul_blend_griff_abgelehnt', slot, stem, grund: 'intern', text: (e as Error)?.message ?? String(e) });
      return false;
    }
  }

  private griffEnde(slot: Slot, stem: Stem): void {
    const key = `${slot}/${stem}`;
    const g = this.griffe.get(key);
    if (!g) return;
    this.griffe.delete(key);
    if (this.laufend.has(key)) return;                                               // a ramp that started meanwhile wins
    const p = this.gleich(g.slug, slot, g.top);
    if (!p) return this.logEinmal(key, 'projekt_gewechselt', { slot, stem });
    const lauf = (async (): Promise<void> => {
      try {
        const rev = await this.schreibeModell(p, slot, stem, g.kindId, g.wert, 'andreas');
        this.setze(slot, stem, { zustand: 'fertig', stem, wert: g.wert, takte: 0, rev });
      } catch (e) {
        this.zeilenZurueck(this.gleich(g.slug, slot, g.top), g.kindId);
        const fehler = e instanceof ProjFehler ? e.fehler : (e as { grund?: string }).grund ?? 'intern';
        this.ctx.log({ typ: 'modul_blend_fehler', slot, stem, fehler: (e as Error).message });
        this.setze(slot, stem, { zustand: 'fehler', stem, wert: g.wert, takte: 0, grund: fehler, text: (e as Error).message });
      }
    })().finally(() => this.laufend.delete(key));
    this.laufend.set(key, lauf);
  }

  private logEinmal(key: string, grund: string, z: Record<string, unknown>): void {
    const k = `${key}/${grund}`, jetzt = Date.now(), zuletzt = this.geloggt.get(k);
    if (zuletzt !== undefined && jetzt - zuletzt < LOG_PAUSE_MS) return;
    this.geloggt.set(k, jetzt);
    this.ctx.log({ typ: 'modul_blend_griff_abgelehnt', ...z, grund });
  }

  /** Moves the two track fader rows of the stem group to blend `b` (nothing when the group has no new path any more). */
  private bewegeZeilen(p: Projekt | null, kindId: string, b: number): void {
    const pf = p ? blendPfad(p, kindId) : null;
    if (!p || !pf) return;
    const f = blendFader(b, p.gruppen.find((g) => g.id === kindId)?.neu_trim_db ?? 0);
    this.schreibeZeile(pf.original.nr, f.original);
    this.schreibeZeile(pf.neu.nr, f.neu);
  }

  private async lauf(slot: Slot, stem: Stem, slug: string, top: string, kindId: string, von: number, nach: number, takte: number,
    quelle: 'andreas' | 'cypher'): Promise<void> {
    const gleich = (): Projekt | null => this.gleich(slug, slot, top);
    const zeilen = (b: number): void => this.bewegeZeilen(gleich(), kindId, b);
    const zurueck = (): void => this.zeilenZurueck(gleich(), kindId);              // the rows go back to what the model says
    if (takte > 0) this.setze(slot, stem, { zustand: 'rampe', stem, wert: nach, takte });
    const proTakt = takteProLive(gleich()?.taktart);                                // beats per bar of the project at the start of the ramp (4 in 4/4)
    const abbrueche = this.ctx.abbruchZahl?.();
    const abbestellt = (): boolean => quelle === 'cypher' && this.ctx.abbruchZahl?.() !== abbrueche;   // /abbruch during the ramp
    try {
      let ende: RampeEnde | undefined;
      if (takte > 0 && this.o.kern) {
        ende = await fahreRampe({ kern: this.o.kern, von, nach, beats: takte * proTakt, schreibe: zeilen,
          abbruch: () => gleich() === null || abbestellt() || (quelle === 'cypher' && this.ctx.kiGestoppt()), ...this.o.rampe });
        if (ende === 'abgebrochen') {
          zurueck();
          const ki = quelle === 'cypher' && this.ctx.kiGestoppt();
          return this.setze(slot, stem, { zustand: 'abgebrochen', stem, wert: nach, takte, ende, grund: ki ? 'ki_gestoppt' : abbestellt() ? 'ki_abbruch' : 'projekt_gewechselt' });
        }
      }
      const p = gleich();
      if (!p) return this.setze(slot, stem, { zustand: 'abgebrochen', stem, wert: nach, takte, ...(ende ? { ende } : {}), grund: 'projekt_gewechselt' });
      const rev = await this.schreibeModell(p, slot, stem, kindId, nach, quelle);
      this.setze(slot, stem, { zustand: 'fertig', stem, wert: nach, takte, ...(ende ? { ende } : {}), rev });
    } catch (e) {
      zurueck();
      const fehler = e instanceof ProjFehler ? e.fehler : (e as { grund?: string }).grund ?? 'intern';
      this.ctx.log({ typ: 'modul_blend_fehler', slot, stem, fehler: (e as Error).message });
      this.setze(slot, stem, { zustand: 'fehler', stem, wert: nach, takte, grund: fehler, text: (e as Error).message });
    }
  }
}
