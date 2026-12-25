// S19 (MIDI learn): bereich lernen. GET /lernen (assignments with their controller place, what is waiting, the controller places, state of the files), POST /lernen (arm a
// target for a knob, pad or button, pfad null cancels), POST /lernen/setzen (assign a CC or a note to a target directly), POST /lernen/loeschen (remove an assignment). Learning needs a hand on the hardware: only Andreas arms or deletes
// (Cypher gets 403 nur_andreas). The capture takes every target of targets.ts: a CC for a continuous one, a note or a CC button for a switch or action.
// The direct assignment also takes a switch or a deck action (targets.ts) from a button or pad; the server picks the art of the entry from the target.
import type http from 'node:http';
import { faktorFuerPlatz } from './faktor.ts';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { grundText } from '../../http/reasons.ts';
import { json } from '../../http/transport.ts';
import { controllerOrdner, geraeteDatei } from '../../paths.ts';
import { leseKoerper } from '../proj/area.ts';
import { ProjFehler } from '../proj/session.ts';
import { GeraeteFehler, GeraeteSpeicher, controllerPlaetze, type ControllerZeile } from '../devices/store.ts';
import { anzeigeName, beschriftung } from './beschriftung.ts';
import { boxVon, holdKnob } from './box.ts';
import { boxFarben, stelleVon } from './box_farbe.ts';
import { wertVon } from './value.ts';
import { zuordnungsText } from './value_text.ts';
import { LernAblauf, type Zeit } from './flow.ts';
import { kernLebenMelder } from '../live/core_leben.ts';
import { LernFehler, LernSpeicher, PLAETZE, type ErsetzModus, type ErsetzOpt, type MakroEintrag, type Neu } from './store.ts';
import { MAX_MAKRO_NAME, MAX_MAKRO_ZIELE, STEUERMAKRO, eintragsArt, makroZielFehler, zielArt } from './targets.ts';

// werkOrdner / presetOrdner are read by the controller Bereich (areas/controller/sequences.ts), which rides on the same options: the factory folder and the user folder of the controller presets.
export interface LernenOptionen { seitenziele?: () => Record<string, number>; ordner?: string; geraeteKonfig?: string; fristMs?: number; zeit?: Zeit; werkOrdner?: string; presetOrdner?: string; kartenName?: (name: string) => string | Promise<string> }

// What the capture can arm: a continuous target (a graph knob bk/1..64 or any control of the table whose unit is not a switch). A switch needs a button.
const zielFehler = (): LernFehler => new LernFehler('argument_ungueltig', 400,
  'pfad: a target such as deck/1/fader, erz/5/bk/3, deck/1/pfl or deck/1/play, or null to cancel');
// What the capture, a direct assignment or a delete takes: any of the three kinds of targets.ts.
const setzbar = (p: unknown): p is string => zielArt(p) !== null;
// A delete also takes a controller macro (steuermakro/<n>), which is never assigned through /lernen/setzen.
const loeschbar = (p: unknown): p is string => setzbar(p) || (typeof p === 'string' && STEUERMAKRO.test(p));
const setzFehler = (): LernFehler => new LernFehler('argument_ungueltig', 400,
  'pfad: a continuous target such as deck/1/fader, a switch such as deck/1/pfl or deck/1/kill/tief, '
  + 'or a deck action such as deck/1/play, deck/1/hotcue/1, deck/1/loop or deck/1/sprung_plus, '
  + 'or a live recorder action such as aufnahme/rec or aufnahme/undo');

// What the host learn Bereich (areas/hostlernen) borrows: the same checks and the same arming as POST /lernen, without the HTTP layer.
export interface LernenBereich extends Bereich {
  speicher: LernSpeicher;
  pruefeBereit(): void;                     // throws LernFehler kein_midi_eingang / lernen_datei_kaputt (409) like POST /lernen
  arme(pfad: string): void;                 // pruefeBereit + arm the kern for this knob
  wartet(): string | null;                  // the armed path
  abbrechen(): void;
  midiPort(): string | null;                // the MIDI input on place 1 (null without one or with a damaged devices file)
  controller(): ControllerZeile[]; // every assigned controller place (1..8), empty with a damaged devices file
  loesche(pfad: string): Promise<void>;     // remove the learn assignment (keine_zuordnung 404 when there is none)
  lage(): Record<string, unknown>;          // the state GET /lernen answers
  /** The controller area tells which card is in front of a place (the base of its rows, null for none): rows of that card keep the bare display name. */
  setzeVorn(f: ((platz: number) => string | null) | null): void;
  faktorenAnwenden: LernAblauf['faktorenAnwenden'];   // the encoder factor of a place changed: rewrite the tables, reload the kern for the changed places
  ersetze: LernAblauf['ersetze'];           // controller follow and presets: replace the knob entries (or all learned entries) of a place, one write, one reload per changed place
}

export function lernenBereich(ctx: BereichKontext, opt: LernenOptionen = {}): LernenBereich {
  const speicher = new LernSpeicher(opt.ordner ?? controllerOrdner());
  const geraete = new GeraeteSpeicher(opt.geraeteKonfig ?? geraeteDatei());
  const ablauf = new LernAblauf(ctx, speicher, { fristMs: opt.fristMs, zeit: opt.zeit, kartenName: opt.kartenName, holdKnob: (p) => holdKnob(ctx, p) });
  const midiPort = (): string | null => { try { return geraete.lies().midi.port; } catch { return null; } };   // a damaged devices file means: no port known
  const controller = (): ControllerZeile[] => { try { return controllerPlaetze(geraete.lies()); } catch { return []; } };

  speicher.setzeFaktor((platz) => { try { return faktorFuerPlatz(geraete.lies(), platz); } catch { return () => ({}); } });   // a damaged devices file: no factor, nothing is invented
  let vornVon: ((platz: number) => string | null) | null = null;
  const gemeldet = new Map<string, number>();   // row -> the last value the kern reported (/e/regler), for `wert` of a live-channel knob (value.ts)
  const neuesKernLeben = kernLebenMelder();

  const makroListe = (): MakroEintrag[] => speicher.makros().map((m) => ({ ...m, name: m.name ?? `Macro ${m.ziel.split('/')[1]}` }));
  const lage = (): Record<string, unknown> => {
    const s = speicher.lies();
    const extra = opt.seitenziele ? { seitenziele: opt.seitenziele() } : {};   // counters of the page targets, additive
    // `endlos`: the entry is an endless encoder (the learn table carries "endlos" on it): its device position carries no value, a bridge may park it (lc3.py recentring)
    const endlosVon = new Map<number, (e: Record<string, unknown>) => { endlos?: true }>();
    const endlos = (z: { platz: number; pfad: string; nr: number; typ?: string; art?: string }): boolean => {
      if ((z.typ ?? 'cc') !== 'cc' || (z.art ?? 'absolut') !== 'absolut') return false;
      let f = endlosVon.get(z.platz);
      if (!f) { try { f = faktorFuerPlatz(geraete.lies(), z.platz); } catch { f = () => ({}); } endlosVon.set(z.platz, f); }
      return f({ nachricht: { typ: 'cc', nr: z.nr }, ziel: z.pfad, art: 'absolut' }).endlos === true;
    };
    // `familie` and `farbe` (ADR 047): the fixed colour of the box schema of the target, per family one colour, the second and third box of a family in its panel darker
    const boxen = s.zuordnungen.map((z) => boxVon(ctx, z.pfad));
    const farben = boxFarben(s.zuordnungen.map((z, i) => { const st = stelleVon(ctx, z.pfad); return { platz: z.platz, box: boxen[i], schema: st?.schema, variante: st?.variante, graph: st?.graph }; }));
    return { zuordnungen: s.zuordnungen.map((z, i) => { const box = boxen[i]; const f = farben[i]; const wert = wertVon(ctx, z.pfad, gemeldet); const text = zuordnungsText(ctx, z.pfad, wert, undefined, (p) => wertVon(ctx, p, gemeldet)); const anz = anzeigeName(ctx, z.pfad, vornVon?.(z.platz) ?? null); return { ...z, ...(endlos(z) ? { endlos: true } : {}), name: beschriftung(ctx, z.pfad), ...(anz === null ? {} : { anzeige: anz }), ...(box === undefined ? {} : { box }), ...(f === undefined ? {} : { familie: f.familie, farbe: f.farbe }), ...(wert === undefined ? {} : { wert }), ...(text === undefined ? {} : { text }) }; }), wartet: ablauf.lage(), midi: { port: midiPort() }, controller: controller(), datei: s.datei, makros: makroListe(), ...extra };
  };
  const antwort = (e: unknown): { code: number; j: Record<string, unknown> } => {
    if (e instanceof LernFehler) return { code: e.code, j: { fehler: e.grund, text: e.text || grundText(e.grund) } };
    if (e instanceof GeraeteFehler) return { code: e.code, j: { fehler: e.grund, text: e.text || grundText(e.grund) } };
    if (e instanceof ProjFehler) return { code: e.code, j: { fehler: e.fehler, text: grundText(e.fehler), ...e.extra } };
    ctx.log({ typ: 'lernen_fehler', fehler: (e as Error)?.message ?? String(e) });
    return { code: 500, j: { fehler: 'intern', text: grundText('intern') } };
  };
  const nurAndreas = (): void => { if (ctx.quelle() !== 'andreas') throw new LernFehler('nur_andreas', 403); };
  const schreib = (pfad: string, f: (d: Record<string, unknown>) => Promise<void> | void): Route => ({
    methode: 'POST', pfad, schutz: 'fremdePost',
    handler: async (q: http.IncomingMessage, a: http.ServerResponse) => {
      try {
        const d = await leseKoerper(q);
        nurAndreas();
        await f(d);
        json(a, 200, { ok: true, ...lage() });
      } catch (e) { const r = antwort(e); json(a, r.code, r.j); }
    },
  });

  // The body of POST /lernen/makro as a MakroEintrag; every page rule is checked here, the core loader checks the same again (mapping.cpp).
  const macroAusKoerper = (d: Record<string, unknown>): MakroEintrag => {
    const ganz = (x: unknown, lo: number, hi: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi;
    const falsch = (text: string): LernFehler => new LernFehler('argument_ungueltig', 400, text);
    if (!ganz(d.kanal, 1, 16)) throw falsch('kanal: a MIDI channel 1..16');
    if (!ganz(d.nr, 0, 127)) throw falsch('nr: a CC number 0..127');
    if (!ganz(d.platz, 1, PLAETZE)) throw falsch(`platz: a controller place 1..${PLAETZE}`);
    if (d.name !== undefined && (typeof d.name !== 'string' || d.name.length > MAX_MAKRO_NAME)) {
      throw falsch(`name: text of at most ${MAX_MAKRO_NAME} characters`);
    }
    if (!Array.isArray(d.ziele) || d.ziele.length < 1 || d.ziele.length > MAX_MAKRO_ZIELE) {
      throw falsch(`ziele: 1..${MAX_MAKRO_ZIELE} targets {pfad, von, bis}`);
    }
    const ziele: MakroEintrag['ziele'] = [];
    for (const z of d.ziele as unknown[]) {
      const o = (typeof z === 'object' && z !== null ? z : {}) as Record<string, unknown>;
      const f = makroZielFehler(o.pfad, o.von, o.bis);
      if (f !== null) throw falsch(`ziele: ${f}`);
      if (ziele.some((x) => x.ziel === o.pfad)) throw falsch(`ziele: ${String(o.pfad)} is listed twice`);
      ziele.push({ ziel: o.pfad as string, von: o.von as number, bis: o.bis as number });
    }
    let ziel: string;
    if (d.ziel !== undefined) {
      if (typeof d.ziel !== 'string' || !STEUERMAKRO.test(d.ziel)) throw falsch('ziel: steuermakro/1..32');
      ziel = d.ziel;
    } else {
      const belegt = new Set(speicher.makros().map((x) => x.ziel));
      const frei = Array.from({ length: 32 }, (_, i) => `steuermakro/${i + 1}`).find((x) => !belegt.has(x));
      if (frei === undefined) throw new LernFehler('steuermakro_voll', 409, 'all 32 controller macros are in use; delete one first');
      ziel = frei;
    }
    return { ziel, platz: d.platz, kanal: d.kanal, nr: d.nr, ...(d.name ? { name: d.name } : {}), ziele };
  };

  const pruefeBereit = (): void => {
    if (controller().length === 0) throw new LernFehler('kein_midi_eingang', 409);
    if (speicher.lies().datei === 'kaputt') throw new LernFehler('lernen_datei_kaputt', 409);   // better refuse now than learn in vain
  };

  return {
    name: 'lernen',
    speicher,
    pruefeBereit,
    arme(pfad: string): void { pruefeBereit(); ablauf.scharf(pfad); },
    wartet: () => ablauf.lage()?.pfad ?? null,
    abbrechen: () => ablauf.abbrechen(),
    midiPort,
    controller,
    loesche: (pfad: string) => ablauf.loesche(pfad),
    lage,
    setzeVorn: (f) => { vornVon = f; },
    faktorenAnwenden: () => ablauf.faktorenAnwenden(),
    ersetze: (platz: number, neu: Neu[], modus?: ErsetzModus, eigeneQuellen?: readonly Neu[], opt?: ErsetzOpt) =>
      ablauf.ersetze(platz, neu, modus, eigeneQuellen, opt),
    routen: () => [
      { methode: 'GET', pfad: '/lernen', schutz: 'offen', handler: (_q: http.IncomingMessage, a: http.ServerResponse) => {
        try { json(a, 200, lage()); } catch (e) { const r = antwort(e); json(a, r.code, r.j); }
      } },
      schreib('/lernen', (d) => {
        if (d.pfad === null) { ablauf.abbrechen(); return; }
        if (!setzbar(d.pfad)) throw zielFehler();
        pruefeBereit();
        ablauf.scharf(d.pfad);
      }),
      // Direct assignment from a controller layout: CC or note <nr> (typ, default cc) on channel <kanal> of controller place <platz> drives <pfad>,
      // without moving a knob. The art follows from the target: a continuous target is a CC "absolut", a switch or deck action a press "taste".
      schreib('/lernen/setzen', async (d) => {
        if (!setzbar(d.pfad)) throw setzFehler();
        if (d.typ !== undefined && d.typ !== 'cc' && d.typ !== 'note') throw new LernFehler('argument_ungueltig', 400, "typ: 'cc' or 'note'");
        const typ = d.typ === 'note' ? 'note' : 'cc';
        // a held control: the hold switches of a panel by themselves, any other switch when the body says so
        if (d.hold !== undefined && typeof d.hold !== 'boolean') throw new LernFehler('argument_ungueltig', 400, 'hold: true or false');
        const hold = d.hold === true || holdKnob(ctx, d.pfad);
        if (hold && zielArt(d.pfad) === 'aktion') throw new LernFehler('argument_ungueltig', 400, 'hold: a deck or recorder action cannot be held');
        const art = hold ? 'taste' as const : eintragsArt(zielArt(d.pfad)!, typ);
        if (art === null) throw new LernFehler('argument_ungueltig', 400, 'typ: a note has no value for a continuous target; pick a switch or a deck action for a pad, or a CC for a knob');
        const ganz = (x: unknown, lo: number, hi: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi;
        if (!ganz(d.kanal, 1, 16)) throw new LernFehler('argument_ungueltig', 400, 'kanal: a MIDI channel 1..16');
        if (!ganz(d.nr, 0, 127)) throw new LernFehler('argument_ungueltig', 400, 'nr: a CC or note number 0..127');
        if (!ganz(d.platz, 1, PLAETZE)) throw new LernFehler('argument_ungueltig', 400, `platz: a controller place 1..${PLAETZE}`);
        pruefeBereit();
        if (!controller().some((c) => c.platz === d.platz)) throw new LernFehler('argument_ungueltig', 400, `platz: no controller on place ${d.platz}`);
        await ablauf.setze(d.pfad, d.kanal, d.nr, d.platz, { typ, art, ...(hold ? { hold: true as const } : {}) });
      }),
      // One controller macro (steuermakro/<n>): one knob (place, channel, CC) drives up to eight core rows, each from `von` to `bis` (spec control-macros 2).
      // Without `ziel` the lowest free number is taken; with `ziel` that macro is replaced.
      { methode: 'POST', pfad: '/lernen/makro', schutz: 'fremdePost', handler: async (q: http.IncomingMessage, a: http.ServerResponse) => {
        try {
          const d = await leseKoerper(q);
          nurAndreas();
          const m = macroAusKoerper(d);
          pruefeBereit();
          if (!controller().some((c) => c.platz === m.platz)) throw new LernFehler('argument_ungueltig', 400, `platz: no controller on place ${m.platz}`);
          await ablauf.setzeMakro(m);
          json(a, 200, { ok: true, ziel: m.ziel, ...lage() });
        } catch (e) { const r = antwort(e); json(a, r.code, r.j); }
      } },
      schreib('/lernen/loeschen', async (d) => {
        if (!loeschbar(d.pfad)) throw setzFehler();
        await ablauf.loesche(d.pfad);
      }),
    ],
    ereignis(adresse: string, f: Record<string, unknown>): void {
      if (neuesKernLeben(adresse, f)) gemeldet.clear();   // a new kern reports its own values
      if (adresse === '/e/regler' && typeof f.pfad === 'string' && typeof f.wert === 'number' && Number.isFinite(f.wert) && /\/bk\/\d+$/.test(f.pfad)) gemeldet.set(f.pfad, f.wert);
      ablauf.ereignis(adresse, f);
    },
  };
}
