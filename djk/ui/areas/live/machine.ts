// Groove machines S5 (spec 2026-12-03-groove-machines-design section 5, plan 2026-12-03-maschine-s2s3-kern-server task S5, contract INTERFACES 20.42):
// the routes of a machine. A machine is a top group `MASCHINE <platz>` of the live container (marker `maschine`), its tracks carry the cells (`mzellen`).
//   GET  /maschine/stand        {"1": null | {gruppe_id, typ, raster, swing, perform, laenge_steps,
//                               spuren: [{spur_id, name, zellen: [16 x null | cell summary], lauf, werte}], lauf, fill}, ... "4"}
//   POST /maschine/neu {platz, typ, spuren?}   POST /maschine/leeren {platz}
//   POST /maschine/start {platz, muster: 1..16, raster?, spur?} -> {ok, ab_beat, gestartet, gestoppt}
//        a filled slot starts, an empty one stops, all at ONE ab_beat; with `spur` only that machine track is launched (a unit of an RB-338)
//        or `kette: [1..16 x 1..16]` instead of `muster`: a chain (machine_chain.ts) advanced on the pattern end; the stand shows `kette` and
//        `spuren[i].kette` ({muster, pos}), the event {platz, kette: {maschine, spuren}} (plus fehler, text when a queued launch was refused)
//   POST /maschine/stopp {platz, raster?, spur?}          -> {ok, ab_beat}
//   POST /maschine/fill {platz, an: 0 | 1}                -> {ok}   writes the row `maschine/<platz>/fill` (the core reads it, nothing is stored in the model)
//   POST /maschine/live {platz, spur: 1..16, param, wert: 0..1} -> {ok}   a live knob write: /k/arr/geraet_wert, no project write, no undo step;
//        the value goes to the live map (machine_values.ts), the stand shows it as `werte` and the event {platz, spur, werte} carries it
//   SLIM ANSWERS: /zelle, /noten, /muster, /text, /aufnahme_zurueck and /aufnahme_nachquant answer {ok, rev, gruppe_id, zellen: [{spur, slot, zelle}]} (the cells this write changed),
//        not the project; the other writes keep `projekt`
//   POST /maschine/raster {platz, raster}   POST /maschine/zelle {platz, spur, slot, zelle}   POST /maschine/befehle {platz, label?, befehle}
//   POST /maschine/noten {platz, spur, slot, weg?, dazu?, label?}   a note diff in one cell by note id (machine_notes.ts); `lauf.aendert` marks a write to the
//        playing cell until its pass ends (it sounds from the next pass)
//   POST /maschine/muster {platz, aktion: 'kopieren' | 'leeren', muster, nach?, spur?, nach_spur?}   copy or clear a pattern (machine_pattern_route.ts)
//   POST /maschine/aufnahme {platz, spur, an, modus?: 'overdub' | 'ersetzen', quant?: {raster?, staerke?, swing?, vel?}, start?: 'sofort' | 'loop' | 'vorz', alle?, klick?}
//        arms or ends the recording take of a unit; `quant` and `start` set the play-in setting first (project/einspiel.ts: raster zelle | off | 1/4 | 1/8 | 1/8T | 1/16 |
//        1/16T | 1/32, staerke 0..100, swing 'M' | 50..80, vel roh | weich | hart | 100); a raster the playing cell cannot carry is refused raster_nicht_tragbar;
//        `start` loop waits for the next pass start, vorz counts in over /k/live/klick (at least one bar) first, both need a playing pattern (kein_muster_laeuft);
//        `alle` arms every unit of a TAKT-16 machine; `klick` switches the continuous click. REPL replaces per pass only the played range.
//   POST /maschine/aufnahme_quant {platz, spur, raster?, staerke?, swing?, vel?, start?, klick?}   the play-in setting alone (a take in flight takes it from its next note)
//   POST /maschine/aufnahme_nachquant {platz, spur}   QUANT LETZTE: the newest take quantised again from its raw notes with the setting now in force, one undo step
//   POST /maschine/note {platz, spur, ton, vel}   plays one note through the unit (vel 0 = off) and records it when armed
//   POST /maschine/aufnahme_zurueck {platz, spur}   undoes the newest recorded pass, also after the take ended; refused aufnahme_ueberholt once a hand edit changed a recorded pattern
//        a take writes once per pass (machine_recording.ts); the stand shows `spuren[i].aufnahme` (modus, offen, schritte, quant, start, ab_beat, einzaehl, pass,
//        geister, klick) and `spuren[i].einspiel` ({quant, start, klick}), the events {platz, spur, aufnahme} and {platz, spur, einspiel}
//   POST /maschine/kanal {platz, ziel: 1..n | 'master', fader_db?, pan?, mute?, dist?, pcf?: {an, modus, freq, reso}, komp?, delay?, delay_fb?}
//        the mixer strip of a unit or the master column (machine_channel.ts); one write, one undo step; answers like the other writes, plus
//        `abgelehnt: ['delay']` when DELAY needed a return and all are in use (every other field of the request still lands). The stand carries
//        `kanal: {'1': KanalStand, ..., master: KanalStand}`
//   GET  /maschine/vorn   POST /maschine/aufnahme_taste {aktion}   GET /maschine/schritte_lesen?platz=&slot=&spur=   POST /maschine/schritt_aendern {platz, slot, schritt, art, ton?, spur?}
//        the routes of the hand controller bridges (Launchkey, Launchpad), machine_rawline_hand.ts; INTERFACES 20.42
//   POST /maschine/text {platz, text}
//        patterns as text (machine_text.ts); one write, one undo step, all or nothing; answers like the other writes
//   GET  /maschine/text?platz=&muster=                    -> {text}   the pattern (row) `muster` as text
//   POST /maschine/modul {slug, platz}
//        TO DECK (S6.7, D3): copies the machine of a workbench module onto an empty or `track` place of the live container; one undo step;
//        {ok, rev, projekt, gruppe_id, bericht: {gruppe_id, zellen, uebrige_spuren, abgelehnt?}}; the module is not changed; an unused DELAY makes no return,
//        a used DELAY without a free return is refused alone (bericht.abgelehnt) and the rest is written
//   POST /maschine/ins_studio {platz, name?}
//        TO STUDIO (S6.7, D3): writes a NEW workbench module with a copy of the machine of the place and the live tempo
//        (knob values that were only turned live are saved as device values of the copy, the live project keeps its own);
//        {ok, slug, name}; the place keeps its machine, no live data changes (no undo step, no event), the module is not opened
//   GET  /maschine/boxen
//        -> {boxen: [{slug, name, typ, einheiten, geaendert}]}   the boxes: every workbench module that holds a machine, newest first
//        (`einheiten` = number of unit tracks); LOAD on a place is POST /maschine/modul, SAVE BOX is POST /maschine/ins_studio
//   POST /maschine/werkboxen {typ: 'rawline'}
//        FACTORY BOXES (RAWLINE task 27b): one workbench module per factory preset of that machine voice ("RAWLINE acid mid", ...): the machine at place 1,
//        the preset's knob values on its track and its patterns in the cells 1..n (machine_werkboxen.ts); idempotent by slug, a module that is there is
//        never written again; {angelegt: [{slug, name}], vorhanden: [{slug, name}]}
//   GET  /maschine/verlauf?platz=1..4
//        -> {laeufe: [{nr, start_beat, eintraege, fill, stopp_beat?, offen}]}   the launch history of the place, newest run first
//        (S6.6, D7: recorded on every accepted machine-wide start/stopp/fill, live container only; side file maschine_verlauf.json in the project
//        folder, 16 runs x 64 launches per place; unit launches (`spur`) are NOT recorded)
// Every write is a list of ordinary project commands (one undo step) and answers like POST /seq/*: {rev, projekt, kern, hinweise?, gruppe_id}; it sends
// the event {a: 'maschine', f: {platz, rev}}. The writes run in ONE promise chain; the commands are planned inside the chain from the project as it is
// when the turn comes.
// The area keeps its own mirror of /uhr and of /zustand/zelle for the machine track ids (the loop deck mirror stays untouched). A change of what a machine
// plays or waits for goes out as {a: 'maschine', f: {platz, lauf, spuren}} (one event per machine, never twice the same pair; `lauf: null` and no `spuren`
// when a new core generation cleared the mirror). `lauf` is exactly the `lauf` of GET /maschine/stand, `spuren[i]` the `lauf` of track i alone (run state
// per unit, see machine_run.ts).
// Knob read-back: `spuren[i].werte` = live value ?? device value ?? RB-338 default; a launched kit (not on a `perform` machine) writes its `regler` into the
// live map; a new core generation clears it. The event {a: 'maschine', f: {platz, spur, werte: {key: value}}} (<= 1 per track per 50 ms, last value always).
// Launch targets: the grid points of the loop deck (loopZielBeat); the raster `ende` is the end of the running pass of the machine, or with `spur` of
// that unit (see `ziel`).
import fs from 'node:fs';
import type http from 'node:http';
import type { BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { alsAntwort, leseKoerper, type ProjZugang } from '../proj/area.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import {
  MASCHINEN_ZELLEN, neuesProjekt, RB_PARAMETER, type MaschinenRaster, type MaschinenZelle, type Projekt, type Spur,
} from '../../project/model.ts';
import { TYP_WORT } from '../../project/machine_arrangement.ts';
import { artenVon } from '../../project/machine_kind.ts';
import type { StartLauf } from '../../project/machine_render.ts';
import { maschineInsLive, type BefehlsKontext } from '../../project/machine_module.ts';
import { maschineAlsBox, sichereEntfernte, verwirfBoxen, type SichernHost } from './machine_sichern.ts';
import type { Hinweis } from '../proj/session_helpers.ts';
import { aendereStand, StandFehler } from '../../project/state.ts';
import { BefehlFehler } from '../../project/commands.ts';
import { findeGraph } from '../../graphs.ts';
import { kitDa, kitKlaenge } from '../proj/kits.ts';
import { rastend } from '../proj/session_helpers.ts';
import { fillEintrag, startEintrag, stoppEintrag } from '../../project/machine_history.ts';
import { VerlaufSpeicher } from './machine_history_store.ts';
import { aufnahmeEinheitVon, type AufnahmeEinheitSicht } from './machine_recording_unit.ts';
import { maschinenTextBefehle, schreibeMusterText } from '../../project/machine_text.ts';
import { kanalAusgelassen } from '../../project/machine_channel_anlegen.ts';
import { kanalPlan, kanalStand, type KanalStand, type KanalZiel } from '../../project/machine_channel.ts';
import { KeineUhrFehler, loopBeatJetzt, type UhrStand } from './loopdeck_bar.ts';
import { aendertBis, laufSpur, leerLauf, zielBeat, type MLauf, type Spiegel } from './machine_run.ts';
import { MaschinenAufnahme, type AufStand, type StartArt } from './machine_recording.ts';
import { KERN_RATE, type EinspielEinstellung } from '../../project/einspiel.ts';
import { einheitPass, maschineAm, passLaenge, zellSicht, type ZellenSicht } from './machine_am.ts';
import { ketteArg, MaschinenKetten, type KettenStand } from './machine_chain.ts';
import { ersetzenArg, ganz, nurFelder, platzVon, rasterArg, ungueltig, type PlatzNr } from './machine_arg.ts';
import { schrittRoute } from './machine_schritt.ts';
import { pruefeSpurBefehl } from './machine_device_bleibt.ts';
import { aufnahmeRoute, nachquantRoute, noteRoute, notenRoute, quantRoute, zurueckRoute, type AufnahmeHost, type NotenHost } from './machine_notes.ts';
import { takteProLive } from '../../project/taktart_live.ts';
import { musterRoute } from './machine_pattern_route.ts';
import { mutiereRoute, zufallRoute } from './machine_random_route.ts';
import { midiHereinRoute, midiHinausRoute, type MidiHost } from './machine_midi_route.ts';
import { LIVE_BEREICH, WerteEreignisse, WerteKarte } from './machine_values.ts';
import { maschinenWerteFuer } from './machine_controller_values.ts';
import { WERKBOX_TYPEN, werkBoxen, werkBoxProjekt, type WerkboxTyp } from './machine_werkboxen.ts';
import { projektSlug } from '../../project/storage.ts';
import { KernLeben } from './core_leben.ts';
import { AufnahmeAktionen } from '../lernziele/recording.ts';
import { aufnahmeTasteRoute, schrittAendern, schritteLesenUrl, vornSicht, type RawlineHost } from './machine_rawline_hand.ts';
import { SchrittTasten } from './machine_schritt_tasten.ts';

type Quelle = 'andreas' | 'cypher';
export type { MLauf };
export type MEintrag = { gruppe_id: string; typ: string; raster: MaschinenRaster; swing: number; perform: boolean; laenge_steps: number | null;
  spuren: { spur_id: string; name: string; klang: string | null; zellen: ZellenSicht[]; lauf: MLauf; werte: Record<string, number>; aufnahme: AufStand | null; letzter_take: boolean; einspiel: { quant: EinspielEinstellung; start: StartArt; klick: boolean };
    kette: KettenStand | null }[];
  lauf: MLauf; fill: 0 | 1; schritt_tasten: boolean; kette: KettenStand | null;
  kanal: Record<string, KanalStand> };   // the mixer strips: '1'..'n' per unit and 'master' (machine_channel.ts)
export type MStand = Record<'1' | '2' | '3' | '4', MEintrag | null> & { modul?: true };   // `modul: true` when the open project is a workbench module (D2)
export interface MaschinenOptionen {
  jetzt?(): number;                       // wall clock in ms for the /uhr extrapolation; absent = Date.now (tests pass their own)
  deckLaeuft?(platz: number): boolean;    // does deck N play (server.ts); absent = no deck plays
  kanalOffen?(kanal: string): boolean;    // is the channel deck/N open as the server sees it (server.ts); absent = closed
  // what the commands of POST /maschine/modul and /maschine/ins_studio check against; absent = the graph folder and the kit folder
  befehlsKontext?(): BefehlsKontext;
  tastenSpur?(): string | null;           // the track that holds the controller focus (task 6); absent = controller notes are not recorded
  beiAufnahme?(): void;                   // the set of tracks with an open take changed (S5: the controller area holds the keys and the pad map while one runs)
  geraeteVersatz?(): number;              // midi.versatz_samples of the keyboard device (samples, 0 = none); absent = 0
  startwerte?(graph: string): number[] | null;   // where a graph starts its knobs (index 0 = knob 1); absent = graph_startwerte.ts (panel default, graph value, 0.5)
  werkOrdner?: string;                    // the factory preset folder POST /maschine/werkboxen reads; absent = presets/factory
  boxGrenze?: number;                     // how many "(removed)" backup boxes may exist (machine_sichern.ts); absent = MAX_ENTFERNT_BOXEN
}

const PLAETZE = [1, 2, 3, 4] as const;
const BEFEHLE_MAX = 2000;
const KANAL_FELDER = ['platz', 'ziel', 'fader_db', 'pan', 'mute', 'dist', 'pcf', 'komp', 'delay', 'delay_fb'];
// the fields a command of POST /maschine/befehle may carry (plus `befehl`); anything else is argument_unbekannt
const FELDER: Record<string, readonly string[]> = {
  maschine_aendern: ['platz', 'raster', 'swing', 'perform', 'laenge_steps'],
  maschine_zelle_setzen: ['spur_id', 'slot', 'zelle'], maschine_noten_setzen: ['spur_id', 'slot', 'weg', 'dazu'], spur_aendern: ['spur_id', 'geraet'],
};

// The cells that differ between two states of a project, on the machine of `platz`: [{spur: 1-based unit, slot: 1..16, zelle: the cell now | null}].
// This is what a slim write answer carries instead of the project; empty when the machine is gone or nothing changed.
export function zellenAenderung(vor: Projekt, nach: Projekt, platz: PlatzNr): { spur: number; slot: number; zelle: MaschinenZelle | null }[] {
  const a = maschineAm(vor, platz)?.spuren ?? [], b = maschineAm(nach, platz)?.spuren ?? [];
  const aus: { spur: number; slot: number; zelle: MaschinenZelle | null }[] = [];
  b.forEach((s, k) => {
    for (let i = 0; i < MASCHINEN_ZELLEN; i++) {
      const neu = s.mzellen?.[i] ?? null, alt = a[k]?.mzellen?.[i] ?? null;
      if (JSON.stringify(neu) !== JSON.stringify(alt)) aus.push({ spur: k + 1, slot: i + 1, zelle: neu });
    }
  });
  return aus;
}

export class MaschinenBereich {
  readonly name = 'maschine';
  private uhr: UhrStand | null = null;
  private vorhalt: number | null = null;   // ausgang_vorhalt of the last /zustand/rec (samples; it holds the limiter, the channel and the PDC)
  private generation: number | null = null;
  private readonly leben = new KernLeben();   // a core without continuation (generation 0) sends no /e/neustart: see core_leben.ts
  private readonly spiegel = new Map<string, Spiegel>();          // machine track id -> mirror of /zustand/zelle
  // machine track id -> the slot a write changed while it played and the beat its pass ends (`lauf.aendert`, decided here, never from `verwaist`)
  private readonly aendert = new Map<string, { slot: number; bis: number }>();
  private readonly gesendet = new Map<PlatzNr, string | null>();  // place -> JSON of the last `lauf` event ('null' for the cleared one)
  // the last value this area wrote to the row maschine/<platz>/fill (the core forgets it with a restart)
  private readonly fill = new Map<PlatzNr, 0 | 1>();
  private kette: Promise<unknown> = Promise.resolve();
  // recording takes per unit (machine_recording.ts); fed by every /uhr and every mirror change
  private readonly aufn = new MaschinenAufnahme({
    schreibe: (pl, q, l, f) => this.schreibe(pl, q, l, f), maschineDa: (p, pl) => this.maschineDa(p, pl), projekt: () => this.zugang.offen()?.projekt,
    spiegel: (id) => this.spiegel.get(id), beatJetzt: () => this.beatJetzt(), verteile: (f) => this.ctx.verteile({ a: 'maschine', f }),
    pass: (pl, id, slot) => {
      const e = maschineAm(this.zugang.offen()?.projekt, pl), s = e?.spuren.find((x) => x.id === id);
      return e && s ? einheitPass(e.m, s, slot) : null;
    },
    // the latency of the path to the ear: what the core delays its master plus, for a key or pad of the device, the device offset (48 kHz core rate)
    latenz: (q) => {
      const u = this.uhr;
      if (!u || !(u.bpm > 0)) return null;
      return { rate: KERN_RATE, bpm: u.bpm, vorhalt_samples: this.vorhalt ?? 0, versatz_samples: q === 'geraet' ? Math.max(0, this.o.geraeteVersatz?.() ?? 0) : 0 };
    },
    proTakt: () => takteProLive(this.zugang.offen()?.projekt?.taktart),
    klick: (a, q) => { try { this.ctx.sende('/k/live/klick', { quelle: q, an: a.an, ab_beat: a.ab_beat, takte: a.takte }); } catch (e) { this.ctx.log({ ereignis: 'maschine_klick_fehler', text: String(e) }); } },
    beiOffen: () => this.o.beiAufnahme?.(),
    log: (o) => this.ctx.log(o) });
  // pattern chains (machine_chain.ts); fed by every mirror change and every /uhr
  private readonly ketten = new MaschinenKetten({
    sende: (a, f) => this.ctx.sende(a, f), quittung: (id) => this.quittung(id), spiegel: (id) => this.spiegel.get(id),
    spuren: (pl) => maschineAm(this.zugang.offen()?.projekt, pl)?.spuren
      .map((s) => ({ id: s.id, gefuellt: (m: number) => (s.mzellen?.[m - 1] ?? null) !== null })) ?? [],
    gruppe: (pl) => maschineAm(this.zugang.offen()?.projekt, pl)?.g.id ?? null,
    pass: (pl, sc, m) => {
      const e = maschineAm(this.zugang.offen()?.projekt, pl);
      return !e ? null : sc === 'maschine' ? passLaenge(e.m, e.spuren, m) : einheitPass(e.m, e.spuren[sc - 1], m);
    },
    beatJetzt: () => this.beatJetzt(), uhrBpm: () => this.uhr?.bpm ?? null, log: (o) => this.ctx.log(o),
    verteile: (f) => this.ctx.verteile({ a: 'maschine', f }),
    kit: (pl, nr, m) => {
      const e = maschineAm(this.zugang.offen()?.projekt, pl), s = e?.spuren[nr - 1], regler = s?.mzellen?.[m - 1]?.regler;
      if (e && s && regler && !e.m.perform) this.nimmWerte(this.bereichJetzt(), pl, s, nr, regler);
    },
    verlauf: (pl, m, ab) => this.verlauf.merke(pl, (l) => startEintrag(l, m, ab, this.fill.get(pl) === 1 ? 1 : 0)) });
  private readonly werte = new WerteKarte();                                       // live knob values per track (what this area sent)
  private readonly werteEv = new WerteEreignisse((f) => this.ctx.verteile({ a: 'maschine', f }), () => this.jetzt());
  // launch history (D7): the side file of the live container's folder, loaded once per folder
  private readonly verlauf: VerlaufSpeicher;
  private readonly ctx: BereichKontext; private readonly zugang: ProjZugang; private readonly o: MaschinenOptionen;
  constructor(ctx: BereichKontext, zugang: ProjZugang, o: MaschinenOptionen = {}) {
    this.ctx = ctx; this.zugang = zugang; this.o = o;
    this.verlauf = new VerlaufSpeicher({ zugang, jetzt: () => this.jetzt(), beatJetzt: () => this.beatJetzt(), log: (x) => this.ctx.log(x) });
    // every change of the open project, whoever made it: a device value that changed ends the live value of its key (A -> B -> A does not bring it back)
    zugang.beiStand?.((p) => this.werte.pruefe(this.bereichJetzt(), p));
    zugang.liveWerte = (s) => this.werte.nurLive(LIVE_BEREICH, s);   // the arrangement source `live` reads the live container only
    zugang.maschinenWerte = maschinenWerteFuer({ projekt: () => this.zugang.offen()?.projekt, bereich: () => this.bereichJetzt(), werte: this.werte,
      spiegel: (id) => this.spiegel.get(id), live: (d, q) => this.live(d, q), log: (x) => this.ctx.log(x), startwerte: this.o.startwerte,
      zeige: (platz, nr, s, w) => this.werteEv.melde(s.id, platz, nr, w) });   // the controller reads and writes a machine knob like a housing knob (BereichKontext.maschine)
  }

  // the key of the knob map: the slug of the open project (the live container and a module both have tracks s1, s2, ...)
  private bereichJetzt(): string { return this.zugang.offen()?.slug ?? ''; }

  private jetzt(): number { return (this.o.jetzt ?? Date.now)(); }

  // --- what the core reports ------------------------------------------------------------------------------------------------------------------

  // every core event, before throttling
  ereignis(adresse: string, f: Record<string, unknown>): void {
    switch (adresse) {
      case '/uhr': this.uhr = { beat: Number(f.beat), bpm: Number(f.bpm), empfangenMs: this.jetzt() }; this.aendertAbbau(); this.aufn.tick();
        this.ketten.spiegelGeaendert();
        break;
      // A new core generation knows nothing of what the old one reported. The core sends /k/willkommen with the new generation first and /e/neustart with
      // the same one after it, so whichever message brings a new generation forgets (the second one finds it unchanged).
      case '/k/willkommen': {
        const alt = this.generation;
        this.generation = Number(f.generation);
        const lebenNeu = this.leben.willkommen(f);
        if ((alt !== null && alt !== this.generation) || lebenNeu) this.vergiss();
        break;
      }
      case '/e/neustart': { const alt = this.generation; this.generation = Number(f.generation); if (alt !== this.generation) this.vergiss(); break; }
      case '/zustand/zelle': this.nimmZelle(f); break;
      case '/zustand/rec': if (typeof f.ausgang_vorhalt === 'number') this.vorhalt = f.ausgang_vorhalt; break;
      case '/e/note': this.aufn.controller(f, this.o.tastenSpur?.() ?? null); break;   // a controller note into the focused armed unit
      case '/e/pad': this.aufn.pad(f); break;   // a pad hit (the pad map, S5) into the take of the track the kern played it on
      default: break;
    }
  }

  private vergiss(): void {
    this.verlauf.neuerKern();
    this.spiegel.clear(); this.fill.clear(); this.uhr = null; this.vorhalt = null; this.aendert.clear(); this.aufn.vergiss(); this.ketten.vergiss();
    this.werte.loesche(); this.werteEv.vergiss();
    const p = this.zugang.offen()?.projekt;
    for (const platz of PLAETZE) {
      if (!maschineAm(p, platz) || this.gesendet.get(platz) === 'null') continue;
      this.gesendet.set(platz, 'null');
      this.ctx.verteile({ a: 'maschine', f: { platz, lauf: null } });
    }
  }

  private nimmZelle(f: Record<string, unknown>): void {
    const id = String(f.spur);
    const p = this.zugang.offen()?.projekt;
    const platz = p ? PLAETZE.find((n) => maschineAm(p, n)?.spuren.some((s) => s.id === id)) : undefined;
    if (!p || platz === undefined) return;   // not a track of a machine (a loop deck track reports here too)
    const neu: Spiegel = { zelle: Number(f.zelle), ab_beat: Number(f.ab_beat), wartend: Number(f.wartend), wartend_ab: Number(f.wartend_ab),
      verwaist: Number(f.verwaist) };
    const alt = this.spiegel.get(id);
    this.spiegel.set(id, neu);
    this.aendertAbbau();                                              // another slot or a passed seam ends the mark of this track
    this.aufn.tick();                                                 // a track that left its slot flushes its take
    this.ketten.spiegelGeaendert(platz);                              // a chain whose run started queues the next one
    if (alt && JSON.stringify(alt) === JSON.stringify(neu)) return;   // the 2 Hz repeat of an unchanged state is no event
    this.sendeLauf(p, platz);
  }

  // the `lauf` event of one machine, unless neither the machine nor a track changed since the last one (another track reported the same)
  private sendeLauf(p: Projekt, platz: PlatzNr): void {
    const lauf = this.laufVon(p, platz), spuren = this.spurLaeufe(p, platz);
    const text = JSON.stringify({ lauf, spuren });
    if (this.gesendet.get(platz) === text) return;
    this.gesendet.set(platz, text);
    this.ctx.verteile({ a: 'maschine', f: { platz, lauf, spuren } });
  }

  // A mark ends when the track plays another slot, when the clock is at or past the end of the pass the write waited for, and with a new generation (vergiss).
  // Every flip sends one event for its machine. Called on every /uhr and every mirror change.
  private aendertAbbau(): void {
    if (this.aendert.size === 0) return;
    const p = this.zugang.offen()?.projekt;
    const jetzt = this.beatJetzt();
    const plaetze = new Set<PlatzNr>();
    for (const [id, m] of [...this.aendert]) {
      const x = this.spiegel.get(id);
      if (x && x.zelle === m.slot && jetzt !== null && jetzt < m.bis) continue;
      this.aendert.delete(id);
      const platz = p ? PLAETZE.find((n) => maschineAm(p, n)?.spuren.some((s) => s.id === id)) : undefined;
      if (platz !== undefined) plaetze.add(platz);
    }
    if (p) for (const platz of plaetze) this.sendeLauf(p, platz);
  }

  // After an accepted write of `platz`: every track that plays a cell now and whose cell differs between the two projects waits for the seam of its pass
  private merkeAendert(platz: PlatzNr, vor: Projekt, nach: Projekt): boolean {
    const a = maschineAm(vor, platz), b = maschineAm(nach, platz), jetzt = this.beatJetzt();
    if (!a || !b || jetzt === null) return false;
    let neu = false;
    for (const s of b.spuren) {
      const x = this.spiegel.get(s.id), alt = a.spuren.find((t) => t.id === s.id);
      if (!x || !alt || !(x.zelle > 0)) continue;
      if (JSON.stringify(alt.mzellen?.[x.zelle - 1] ?? null) === JSON.stringify(s.mzellen?.[x.zelle - 1] ?? null)) continue;
      const passBeats = einheitPass(a.m, alt, x.zelle);
      if (passBeats === null || !(passBeats > 0)) continue;
      this.aendert.set(s.id, { slot: x.zelle, bis: aendertBis({ ab_beat: x.ab_beat, passBeats, beatJetzt: jetzt }) });
      neu = true;
    }
    return neu;
  }

  // the core beat now extrapolated from the last /uhr; null before the first /uhr
  private beatJetzt(): number | null {
    try { return loopBeatJetzt(this.uhr, this.jetzt()); } catch (e) { if (e instanceof KeineUhrFehler) return null; throw e; }
  }

  // The run state of the machine on `platz` from the mirror of its tracks. One pattern launch reaches every track, so the first track that plays names the
  // pattern; of the waiting launches one with a pattern wins over a plain stop. durchlauf = floor((beat now - anchor) / pass length); null without a clock.
  private laufVon(p: Projekt, platz: PlatzNr): MLauf {
    const e = maschineAm(p, platz);
    const leer = leerLauf();
    if (!e) return leer;
    const sp = e.spuren.flatMap((s) => { const x = this.spiegel.get(s.id); return x ? [x] : []; });
    const spielt = sp.find((x) => x.zelle > 0);
    const erste = e.spuren.find((s) => (this.spiegel.get(s.id)?.zelle ?? 0) > 0);
    const wartet = sp.find((x) => x.wartend > 0) ?? sp.find((x) => x.wartend === 0);
    const wartend = wartet ? { muster: wartet.wartend > 0 ? wartet.wartend : null, ab_beat: wartet.wartend_ab } : null;
    if (!spielt) return { ...leer, wartend };
    const eigen: Spiegel = { ...spielt, wartend: wartet ? wartet.wartend : -1, wartend_ab: wartet?.wartend_ab ?? 0 };
    return { ...laufSpur(eigen, passLaenge(e.m, e.spuren, spielt.zelle), this.beatJetzt()), aendert: erste !== undefined && this.aendert.has(erste.id) };
  }

  // the run state of every track of the machine, each computed from that track alone (the pass is the length of its own playing cell)
  private spurLaeufe(p: Projekt, platz: PlatzNr): MLauf[] {
    const e = maschineAm(p, platz);
    if (!e) return [];
    const jetzt = this.beatJetzt();
    return e.spuren.map((s) => {
      const x = this.spiegel.get(s.id);
      return { ...laufSpur(x, x ? einheitPass(e.m, s, x.zelle) : null, jetzt), aendert: this.aendert.has(s.id) };
    });
  }

  // --- reading --------------------------------------------------------------------------------------------------------------------------------

  private eintrag(p: Projekt, platz: PlatzNr, slug: string): MEintrag | null {
    const e = maschineAm(p, platz);
    if (!e) return null;
    const laeufe = this.spurLaeufe(p, platz), ks = this.ketten.stand(platz);
    return { gruppe_id: e.g.id, typ: e.m.typ, raster: e.m.raster, swing: e.m.swing ?? 50, perform: e.m.perform === true, laenge_steps: e.m.laenge_steps ?? null,
      spuren: e.spuren.map((s, i) => ({ spur_id: s.id, name: s.name, klang: s.geraet?.art === 'intern' && s.geraet.name === 'bk' ? s.geraet.graph ?? null : null, lauf: laeufe[i], werte: this.werte.lies(slug, s, artenVon(e.m, [s])[0] === 'rb'),
        aufnahme: this.aufn.stand(s.id), letzter_take: this.aufn.letzterTake(s.id), einspiel: this.aufn.einspiel(s.id), kette: ks.spuren[i] ?? null,
        zellen: Array.from({ length: MASCHINEN_ZELLEN }, (_, k) => zellSicht(s.mzellen?.[k] ?? null)) })),
      lauf: this.laufVon(p, platz), fill: this.fill.get(platz) ?? 0, schritt_tasten: this.stasten.an, kette: ks.maschine,
      kanal: Object.fromEntries([...e.spuren.map((_, i) => String(i + 1)), 'master'].map((k) => [k, kanalStand(p, platz, k === 'master' ? k : Number(k))])) };
  }

  stand(): Antwort {
    const p = this.zugang.offen()?.projekt;
    const j = {} as MStand;
    for (const n of PLAETZE) j[String(n) as '1' | '2' | '3' | '4'] = p ? this.eintrag(p, n, this.bereichJetzt()) : null;
    if (p?.werkbank && !p.live) j.modul = true;
    return { code: 200, j };
  }

  // Machine offline render (spec R1): what place 1 of the open workbench module runs now, for the playback the session writes. The chain and its position
  // from the chain state, else the pattern a track of the machine plays (launch mirror); null when the open project is no module or nothing runs.
  /** The tracks that hold an open recording take, in the order they were armed (S5: the controller area holds keys and pad map on them). */
  offeneSpuren(): string[] { return this.aufn.offeneSpuren(); }

  /** The unit a learned live recorder key acts on (S6, areas/lernziele/recording.ts); the rule is in machine_recording_unit.ts. */
  aufnahmeEinheit(): AufnahmeEinheitSicht | null {
    return aufnahmeEinheitVon(this.zugang.offen()?.projekt, this.aufn.offeneSpuren(), this.o.tastenSpur?.() ?? null, { einspiel: (id) => this.aufn.einspiel(id), spielt: (id) => (this.spiegel.get(id)?.zelle ?? 0) > 0 });
  }
  /** GET /maschine/vorn: the machine unit in front as a hand controller needs it (machine_rawline_hand.ts vornSicht). */
  vorn(): Antwort {
    const e = this.aufnahmeEinheit(), p = this.zugang.offen()?.projekt;
    return e && p ? vornSicht(p, e, this.eintrag(p, e.platz, this.bereichJetzt()), this.stasten.an) : { code: 200, j: null };
  }
  private readonly stasten = new SchrittTasten((f) => this.ctx.verteile({ a: 'maschine', f }));   // STEP KEYS switch (machine_schritt_tasten.ts)
  private readonly tasten = new AufnahmeAktionen(() => this);
  /** POST /maschine/aufnahme_taste {aktion}: a key of a hand controller acts like the learned live recorder key `aufnahme/<aktion>` (same code, same chain per area). */
  aufnahmeTaste(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return aufnahmeTasteRoute(d, quelle, (a) => this.tasten.fuehreAus(a)); }

  // GET /maschine/verlauf?platz= (machine_history_store.ts)
  verlaufLesen(url: URL): Antwort { return this.verlauf.lesen(url); }
  modulLauf(): StartLauf | null {
    const p = this.zugang.offen()?.projekt;
    const e = p?.werkbank && !p.live ? maschineAm(p, 1) : null;
    if (!e) return null;
    const k = this.ketten.stand(1).maschine;
    const spielt = e.spuren.map((s) => this.spiegel.get(s.id)).find((x) => x && x.zelle > 0);
    if (!spielt) return null;
    return k ? { kette: [...k.muster], pos: k.pos } : { muster: spielt.zelle };
  }

  // --- launches (runtime only, no model write) ------------------------------------------------------------------------------------------------

  // The target beat of a launch (rules in machine_run.ts zielBeat). Machine-wide: the first playing track names the pass (passLaenge). With `spur` (a unit
  // launch): that track's own playing cell, its own pass.
  private ziel(p: Projekt, platz: PlatzNr, raster: MaschinenRaster, spur?: number): number {
    try {
      const e = maschineAm(p, platz)!;
      let spielt: Spiegel | null = null, passBeats: number | null = null;
      if (raster === 'ende') {
        const kandidaten = spur === undefined ? e.spuren : [e.spuren[spur - 1]];
        spielt = kandidaten.flatMap((s) => { const x = this.spiegel.get(s.id); return x && x.zelle > 0 ? [x] : []; })[0] ?? null;
        if (spielt) passBeats = spur === undefined ? passLaenge(e.m, e.spuren, spielt.zelle) : einheitPass(e.m, e.spuren[spur - 1], spielt.zelle);
      }
      return zielBeat({ raster, spielt, passBeats, uhr: this.uhr, jetztMs: this.jetzt() });
    } catch (e) {
      if (e instanceof KeineUhrFehler) throw new ProjFehler(409, 'keine_uhr', { text: 'the core clock is not known yet' });
      throw e;
    }
  }

  // the first receipt of an id; a refusal (6) throws with the core's reason, no answer at all means no core
  private async quittung(id: number): Promise<number> {
    const q = await this.ctx.warteQuittung(id, undefined, false, 400, true);
    if (!q) throw new ProjFehler(409, 'kein_kern');
    if (q.status === 6) throw new ProjFehler(409, q.grund || 'abgelehnt');
    return q.status;
  }
  // All receipts of one gesture are waited for. A refused track is listed in `abgelehnt`; the gesture only fails (the first refusal) when every message was
  // refused.
  private async alle<T>(ids: number[], marken: T[]): Promise<{ abgelehnt: { spur: T; grund: string }[]; ok: T[] }> {
    const r = await Promise.allSettled(ids.map((id) => this.quittung(id)));
    const abgelehnt: { spur: T; grund: string }[] = [], ok: T[] = [], fehler: ProjFehler[] = [];
    r.forEach((x, i) => {
      if (x.status === 'fulfilled') { ok.push(marken[i]); return; }
      if (!(x.reason instanceof ProjFehler)) throw x.reason;
      fehler.push(x.reason);
      abgelehnt.push({ spur: marken[i], grund: x.reason.fehler });
    });
    if (fehler.length > 0 && abgelehnt.length === ids.length) throw fehler[0];
    return { abgelehnt, ok };
  }

  private brauche(d: Record<string, unknown>, quelle: Quelle): { p: Projekt; platz: PlatzNr; e: NonNullable<ReturnType<typeof maschineAm>> } {
    const platz = platzVon(d);
    this.ki(quelle);
    const p = this.brauchLive().projekt;
    const e = maschineAm(p, platz);
    if (!e) throw new ProjFehler(409, 'maschine_fehlt', { platz, text: `place ${platz} holds no machine` });
    return { p, platz, e };
  }

  // `spur` (1..member count): a unit launch, only that machine track gets its message; the answer lists only that track. Unit launches are NOT recorded in
  // the launch history (machine-wide launches are).
  private spurArg(d: Record<string, unknown>, e: NonNullable<ReturnType<typeof maschineAm>>): number | undefined {
    if (d.spur === undefined) return undefined;
    const n = ganz(d, 'spur', 1, 16);
    if (n > e.spuren.length) ungueltig(`spur ${n}: this machine has ${e.spuren.length} tracks`);
    return n;
  }

  async start(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['platz', 'muster', 'kette', 'raster', 'spur']);
    if ((d.muster === undefined) === (d.kette === undefined)) ungueltig('muster or kette: exactly one of them expected');
    const muster0 = d.muster === undefined ? 0 : ganz(d, 'muster', 1, MASCHINEN_ZELLEN);
    const raster = d.raster === undefined ? undefined : rasterArg(d.raster);
    const { p, platz, e } = this.brauche(d, quelle), bereich = this.bereichJetzt();
    const spur = this.spurArg(d, e);
    const kette = d.kette === undefined ? null
      : ketteArg(d.kette, MASCHINEN_ZELLEN, (m) => e.spuren.some((s, i) => (spur === undefined || i + 1 === spur) && (s.mzellen?.[m - 1] ?? null) !== null));
    const muster = kette ? kette[0] : muster0;
    this.ketten.beende(platz, spur === undefined ? 'alle' : [spur]);   // a manual launch ends the chains it touches, before it sends
    const ab = this.ziel(p, platz, raster ?? e.m.raster, spur);
    // one message per machine track (or the one unit), all with the same ab_beat: a filled slot starts, an empty one stops (C2)
    const alle = e.spuren.map((s, i) => ({ s, nr: i + 1 })).filter((x) => spur === undefined || x.nr === spur);
    const nr = alle.map((x) => x.nr);
    const fuellt = new Map(alle.map((x) => [x.nr, (x.s.mzellen?.[muster - 1] ?? null) !== null]));
    const ids = alle.map((x) => (fuellt.get(x.nr)
      ? this.ctx.sende('/k/arr/zelle_start', { quelle, spur: x.s.id, zelle: muster, ab_beat: ab, versatz_beats: 0 })
      : this.ctx.sende('/k/arr/zelle_stopp', { quelle, spur: x.s.id, ab_beat: ab })));
    const r = await this.alle(ids, nr);
    const gut = new Set(r.ok);
    const j = { ok: true, ab_beat: ab, gestartet: nr.filter((n) => fuellt.get(n) && gut.has(n)), gestoppt: nr.filter((n) => !fuellt.get(n) && gut.has(n)),
      ...(r.abgelehnt.length ? { abgelehnt: r.abgelehnt.map((x) => ({ spur: x.spur, grund: x.grund })) } : {}) };
    if (!e.m.perform) {   // the core applies the kit of a started cell; the map takes it now (the stand may be one grid point early)
      for (const x of alle) {
        const regler = fuellt.get(x.nr) && gut.has(x.nr) ? x.s.mzellen?.[muster - 1]?.regler : undefined;
        if (regler) this.nimmWerte(bereich, platz, x.s, x.nr, regler);
      }
    }
    if (kette && r.abgelehnt.length === 0) this.ketten.starte(platz, spur ?? 'maschine', kette, ab, quelle);
    if (spur !== undefined) return { code: 200, j };
    // history: a launch that reached a track starts or joins a run; an accepted stop (an empty slot on every track) ends it
    if (j.gestartet.length > 0) this.verlauf.merke(platz, (l) => startEintrag(l, muster, ab, this.fill.get(platz) === 1 ? 1 : 0));
    else if (j.gestoppt.length > 0) this.verlauf.merke(platz, (l) => stoppEintrag(l, ab), true);
    return { code: 200, j };
  }

  async stopp(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['platz', 'raster', 'spur']);
    const raster = d.raster === undefined ? undefined : rasterArg(d.raster);
    const { p, platz, e } = this.brauche(d, quelle);
    const spur = this.spurArg(d, e);
    const ab = this.ziel(p, platz, raster ?? e.m.raster, spur);
    this.ketten.beende(platz, spur === undefined ? 'alle' : [spur]);
    const alle = e.spuren.map((s, i) => ({ s, nr: i + 1 })).filter((x) => spur === undefined || x.nr === spur);
    const ids = alle.map((x) => this.ctx.sende('/k/arr/zelle_stopp', { quelle, spur: x.s.id, ab_beat: ab }));
    const r = await this.alle(ids, alle.map((x) => x.nr));
    if (r.ok.length > 0 && spur === undefined) this.verlauf.merke(platz, (l) => stoppEintrag(l, ab), true);
    const abgelehnt = r.abgelehnt.map((x) => ({ spur: x.spur, grund: x.grund }));
    return { code: 200, j: { ok: true, ab_beat: ab, ...(abgelehnt.length ? { abgelehnt } : {}) } };
  }

  // FILL: the row maschine/<platz>/fill is a switch, no ramp, everybody may write; ab_beat 0 with politik 1 = "late means at once"
  async fuelle(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['platz', 'an']);
    if (d.an !== 0 && d.an !== 1) ungueltig('an: 0 or 1 expected');
    const an = d.an as 0 | 1;
    const { platz } = this.brauche(d, quelle);
    const id = this.ctx.sende('/k/teil', { quelle, plan: quelle === 'cypher' ? 'cypher' : '', teil: 0, pfad: `maschine/${platz}/fill`,
      ab_beat: 0, dauer_beats: 0,
      nach: an, form: 0, politik: 1, gruppe: '', hoerschein: '' });
    await this.quittung(id);
    this.fill.set(platz, an);
    const beat = this.beatJetzt();
    if (beat !== null) this.verlauf.merke(platz, (l) => fillEintrag(l, an, beat));
    return { code: 200, j: { ok: true } };
  }

  // LIVE KNOB: param is an RB_PARAMETER name on an RB-338 track and k<n> (n 1..64) on a Cypher Modular track (the kind of the track, not of the machine);
  // the core gets the parameter index (RB_PARAMETER index or n - 1).
  // No project write, no undo step, no event; the next write on the same knob simply replaces the value.
  async live(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['platz', 'spur', 'param', 'wert']);
    const nr = ganz(d, 'spur', 1, 16);
    if (typeof d.wert !== 'number' || !Number.isFinite(d.wert) || d.wert < 0 || d.wert > 1) ungueltig('wert: number 0..1 expected');
    const wert = d.wert as number;
    const { platz, e } = this.brauche(d, quelle), bereich = this.bereichJetzt();
    const s = e.spuren[nr - 1];
    if (!s) return ungueltig(`spur ${nr}: this machine has ${e.spuren.length} tracks`);
    const rb = artenVon(e.m, [s])[0] === 'rb', km = typeof d.param === 'string' ? /^k([1-9][0-9]?)$/.exec(d.param) : null;
    const param = rb ? (typeof d.param === 'string' ? RB_PARAMETER.indexOf(d.param) : -1) : km ? Number(km[1]) - 1 : -1;
    if (rb && param < 0) ungueltig(`param: one of ${RB_PARAMETER.join(' ')} expected on ${e.m.typ === 'frei' ? 'an RB-338 unit' : 'an rb338 machine'}`);
    if (!rb && (param < 0 || param > 63)) ungueltig(`param: k1..k64 expected on ${e.m.typ === 'frei' ? 'a Cypher Modular track' : `a ${e.m.typ} machine`}`);
    await this.quittung(this.ctx.sende('/k/arr/geraet_wert', { quelle, spur: s.id, param, wert }));
    this.nimmWerte(bereich, platz, s, nr, { [d.param as string]: wert });
    return { code: 200, j: { ok: true } };
  }

  // an accepted live value or kit: into the map (against the device value of the track as it is now) and out as an event
  private nimmWerte(bereich: string, platz: PlatzNr, s: Spur, nr: number, regler: Record<string, number>): void {
    const neu: Record<string, number> = {};
    for (const [k, v] of Object.entries(regler)) if (typeof v === 'number' && Number.isFinite(v)) { this.werte.setze(bereich, s, k, v); neu[k] = v; }
    if (Object.keys(neu).length > 0) this.werteEv.melde(s.id, platz, nr, neu);
  }

  // --- writes (project commands) -------------------------------------------------------------------------------------------------------------

  async neu(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['platz', 'typ', 'spuren', 'ersetzen']);   // spuren: the track list of a free box (typ frei), checked by maschine_neu
    const platz = platzVon(d);
    const ersetzen = ersetzenArg(d);
    if (d.typ !== 'rb338' && d.typ !== 'takt16' && d.typ !== 'lowline' && d.typ !== 'rawline' && d.typ !== 'frei') ungueltig("typ: 'rb338', 'takt16', 'lowline', 'rawline' or 'frei' expected");
    this.ki(quelle);
    const imModul = !this.brauchLive().projekt.live;
    // the session gates of a new container on a place (as POST /seq/anlegen): a playing deck or an open channel of that place; a module has no places
    if (!imModul && this.o.deckLaeuft?.(platz)) {
      throw new ProjFehler(409, 'deck_laeuft', { platz, text: `deck ${platz} is playing; stop it before a machine is created on its channel` });
    }
    const kanal = `deck/${platz}`;
    if (!imModul && this.o.kanalOffen?.(kanal)) {
      throw new ProjFehler(409, 'kanal_offen',
        { platz, kanal, text: `the channel ${kanal} of place ${platz} is open; close it before a machine is created there` });
    }
    const a = await this.schreibe(platz, quelle, `Machine ${platz}: new ${String(d.typ)}`,
      // ersetzen: the swap is ONE undo step; a module has no places, so its machine is cleared with maschine_leeren (platz_setzen is live-only)
      (p) => [...(ersetzen && maschineAm(p, platz) ? [imModul ? { befehl: 'maschine_leeren', platz } : { befehl: 'platz_setzen', platz, typ: 'leer' }] : []),
        { befehl: 'maschine_neu', platz, typ: d.typ, spuren: d.spuren }]);
    // a full pool never stops the machine: what did not fit (a stage, the DELAY return) is listed, the strip makes it on demand
    const neu = (a.j as { projekt?: Projekt }).projekt, m = maschineAm(neu, platz);
    if (a.code === 200 && d.typ === 'rb338' && neu && m) {
      const ohne = kanalAusgelassen(neu, m.g);
      if (ohne.length > 0) return { ...a, j: { ...(a.j as object), kanal_ausgelassen: ohne } };
    }
    return a;
  }

  async leeren(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['platz']);
    const platz = platzVon(d);
    this.ki(quelle);
    this.brauchLive();
    return this.schreibe(platz, quelle, `Machine ${platz}: clear`, () => [{ befehl: 'maschine_leeren', platz }]);
  }

  async raster(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['platz', 'raster']);
    const platz = platzVon(d);
    const raster = rasterArg(d.raster);
    this.ki(quelle);
    this.brauchLive();
    return this.schreibe(platz, quelle, `Machine ${platz}: grid ${raster}`, () => [{ befehl: 'maschine_aendern', platz, raster }]);
  }

  async zelle(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['platz', 'spur', 'slot', 'zelle']);
    const platz = platzVon(d);
    const spur = ganz(d, 'spur', 1, MASCHINEN_ZELLEN), slot = ganz(d, 'slot', 1, MASCHINEN_ZELLEN);
    if (d.zelle === undefined) ungueltig('zelle: a cell object or null expected');
    this.ki(quelle);
    this.brauchLive();
    return this.schreibe(platz, quelle, `Machine ${platz}: cell ${spur}.${slot}`, (p) => {
      const e = this.maschineDa(p, platz);
      if (spur > e.spuren.length) return ungueltig(`spur: this machine has ${e.spuren.length} track(s)`);
      return [{ befehl: 'maschine_zelle_setzen', spur_id: e.spuren[spur - 1].id, slot, zelle: d.zelle }];
    }, true);
  }

  // a note diff in one cell (machine_notes.ts), copy and clear of patterns (machine_pattern_route.ts)
  private notenHost(): NotenHost {
    return { schreibe: (pl, q, l, f, sl) => this.schreibe(pl, q, l, f, sl), maschineDa: (p, pl) => this.maschineDa(p, pl as PlatzNr), ki: (q) => this.ki(q),
      brauchLive: () => this.brauchLive() };
  }
  noten(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return notenRoute(d, this.notenHost(), quelle); }
  muster(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return musterRoute(d, this.notenHost(), quelle); }
  zufall(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return zufallRoute(d, this.notenHost(), quelle); }
  mutiere(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return mutiereRoute(d, this.notenHost(), quelle); }
  private midiHost(): MidiHost { return { ...this.notenHost(), offen: () => this.brauchLive() }; }
  midiHinaus(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return Promise.resolve(midiHinausRoute(d, this.midiHost(), quelle)); }
  midiHerein(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return midiHereinRoute(d, this.midiHost(), quelle); }
  schritt(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    return schrittRoute(d, { ...this.notenHost(), typ: (p, pl) => this.maschineDa(p, pl).m.typ }, quelle);
  }

  // the step grid of a hand controller for RAWLINE and LOWLINE (machine_rawline_hand.ts): the steps of one pattern, one step changed
  private rawlineHost(): RawlineHost {
    return { ...this.notenHost(), typ: (p, pl) => this.maschineDa(p, pl).m.typ, beat: () => this.beatJetzt(),
      laeufer: (id) => { const sp = this.spiegel.get(id); return sp && sp.zelle > 0 ? { muster: sp.zelle, ab_beat: sp.ab_beat } : null; } };
  }
  /** POST /maschine/schritt_aendern {platz, slot, schritt, art, ton?, spur?}: ONE step of a RAWLINE or LOWLINE pattern (note or rest, accent, slide, octave step, pitch), one undo step. */
  schrittAendern(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return schrittAendern(d, this.rawlineHost(), quelle); }
  /** GET /maschine/schritte_lesen?platz=&slot=&spur=: the steps of one pattern of a RAWLINE or LOWLINE unit as the controller grid shows them. */
  schritteLesen(url: URL): Antwort { return schritteLesenUrl(url, this.brauchLive().projekt, this.rawlineHost()); }


  // recording (machine_recording.ts): the take of a unit, its notes, its undo
  private aufnahmeHost(): AufnahmeHost {
    return { ...this.notenHost(), aufnahme: this.aufn, beatJetzt: () => this.beatJetzt(), sende: (a, f) => this.ctx.sende(a, f),
      quittung: (id) => this.quittung(id),
      einheit: (platz, nr, q) => {
        this.ki(q);
        const e = this.maschineDa(this.brauchLive().projekt, platz);
        if (nr > e.spuren.length) return ungueltig(`spur ${nr}: this machine has ${e.spuren.length} tracks`);
        return e.spuren[nr - 1];
      } };
  }
  note(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return noteRoute(d, this.aufnahmeHost(), quelle); }
  aufnahme(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return aufnahmeRoute(d, this.aufnahmeHost(), quelle); }
  aufnahmeZurueck(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return zurueckRoute(d, this.aufnahmeHost(), quelle); }
  aufnahmeQuant(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return quantRoute(d, this.aufnahmeHost(), quelle); }
  aufnahmeNachquant(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> { return nachquantRoute(d, this.aufnahmeHost(), quelle); }

  async befehle(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['platz', 'label', 'befehle']);
    const platz = platzVon(d);
    if (!Array.isArray(d.befehle) || d.befehle.length === 0 || d.befehle.length > BEFEHLE_MAX) {
      ungueltig(`befehle: a list of 1..${BEFEHLE_MAX} commands expected`);
    }
    if (d.label !== undefined && typeof d.label !== 'string') ungueltig('label: text expected');
    this.ki(quelle);
    this.brauchLive();
    const label = (d.label as string | undefined) ?? `Machine ${platz}: edit`;
    return this.schreibe(platz, quelle, label, (p) => this.pruefeBefehle(platz, this.maschineDa(p, platz), d.befehle as unknown[]));
  }

  // The rule of POST /maschine/befehle: only the commands of FELDER with their fields; maschine_aendern names this place (or none), a cell write names a
  // track of this machine.
  private pruefeBefehle(platz: PlatzNr, e: NonNullable<ReturnType<typeof maschineAm>>, liste: unknown[]): Record<string, unknown>[] {
    return liste.map((b, i) => {
      if (b === null || typeof b !== 'object' || Array.isArray(b)) return ungueltig(`befehle[${i}]: a command object expected`);
      const c = { ...(b as Record<string, unknown>) };
      const name = c.befehl;
      if (typeof name !== 'string' || !Object.hasOwn(FELDER, name)) {
        return ungueltig(`befehle[${i}]: the command ${String(name)} is not allowed here (${Object.keys(FELDER).join(', ')})`);
      }
      for (const k of Object.keys(c)) {
        if (k !== 'befehl' && !FELDER[name].includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { detail: `befehle[${i}].${k}` });
      }
      if (name === 'maschine_aendern') {
        if (c.platz !== undefined && c.platz !== platz) return ungueltig(`befehle[${i}]: platz ${String(c.platz)} is not this machine (${platz})`);
        c.platz = platz;
      } else pruefeSpurBefehl(e.spuren, c, i);
      return c;
    });
  }

  // --- mixer strip (plan 1 task 5) ------------------------------------------------------------------------------------------------------------

  // One strip write: the commands come from kanalPlan (stages and the DELAY return are created by the first write that needs them, same list). A request
  // that changes nothing answers 200 without a write; a refused DELAY is listed in `abgelehnt` and the rest is written.
  async kanal(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, KANAL_FELDER);
    const platz = platzVon(d);
    const ziel: KanalZiel = d.ziel === 'master' ? 'master' : ganz(d, 'ziel', 1, 16);
    const felder = Object.fromEntries(Object.entries(d).filter(([k]) => k !== 'platz' && k !== 'ziel'));
    this.ki(quelle);
    this.brauchLive();
    let abgelehnt: string[] = [];
    const a = await this.schreibe(platz, quelle, `Machine ${platz}: ${ziel === 'master' ? 'master' : `unit ${ziel}`} strip`, (p) => {
      this.maschineDa(p, platz);
      const r = kanalPlan(p, platz, ziel, felder, this.kontext());
      abgelehnt = r.abgelehnt;
      return r.befehle;
    });
    return a.code === 200 && abgelehnt.length > 0 ? { code: 200, j: { ...(a.j as object), abgelehnt } } : a;
  }

  // --- text notation (task S7) ----------------------------------------------------------------------------------------------------------------

  async text(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['platz', 'text']);
    const platz = platzVon(d);
    if (typeof d.text !== 'string' || d.text.trim() === '') ungueltig('text: the notation of one or more patterns expected');
    const text = d.text as string;
    this.ki(quelle);
    this.brauchLive();
    return this.schreibe(platz, quelle, `Machine ${platz}: text`, (p) => {
      this.maschineDa(p, platz);
      const r = maschinenTextBefehle(p, platz, text);
      if (!Array.isArray(r)) throw new ProjFehler(r.grund === 'maschine_fehlt' ? 409 : 400, r.grund, { text: r.text });
      return r;
    }, true);
  }

  // read: no gate but the machine itself (like GET /seq/text)
  textLesen(url: URL): Antwort {
    const platzS = url.searchParams.get('platz'), musterS = url.searchParams.get('muster');
    const platz = Number(platzS), muster = Number(musterS);
    if (platzS === null || ![1, 2, 3, 4].includes(platz)) ungueltig('platz: integer 1..4 expected');
    if (musterS === null || !Number.isInteger(muster) || muster < 1 || muster > MASCHINEN_ZELLEN) ungueltig(`muster: integer 1..${MASCHINEN_ZELLEN} expected`);
    const p = this.brauchLive().projekt;
    this.maschineDa(p, platz as PlatzNr);
    return { code: 200, j: { text: schreibeMusterText(p, platz, muster) } };
  }

  // --- to deck, to studio (S6.7, D3) ---------------------------------------------------------------------------------------------------------

  private kontext(): BefehlsKontext {
    return this.o.befehlsKontext?.() ?? { graphArt: (n: string) => findeGraph(n)?.art ?? null, kitDa, kitKlaenge, rastend };
  }

  // TO DECK: the machine of a workbench module becomes the machine of `platz` of the live container. A copy: the module file is not changed. Computed on a
  // copy of
  // the open project first, then stored as ONE undo step (all or nothing). The gates of maschine_neu apply (a playing deck, an open channel of the place).
  async modul(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['slug', 'platz', 'ersetzen']);
    const platz = platzVon(d);
    const ersetzen = ersetzenArg(d);
    if (typeof d.slug !== 'string' || d.slug === '') ungueltig('slug: the slug of a workbench module expected');
    const slug = d.slug as string;
    this.ki(quelle);
    this.brauchContainer();
    const lauf = this.kette.then(async (): Promise<Antwort> => {
      const o = this.brauchContainer();
      const modul = this.zugang.liesProjekt(slug);
      if (!modul.werkbank || modul.live) ungueltig('slug: the slug of a workbench module expected');
      if (this.o.deckLaeuft?.(platz)) {
        throw new ProjFehler(409, 'deck_laeuft', { platz, text: `deck ${platz} is playing; stop it before a machine is created on its channel` });
      }
      const kanal = `deck/${platz}`;
      if (this.o.kanalOffen?.(kanal)) {
        throw new ProjFehler(409, 'kanal_offen',
        { platz, kanal, text: `the channel ${kanal} of place ${platz} is open; close it before a machine is created there` });
      }
      try {
        const frei = ersetzen && maschineAm(o.projekt, platz) !== undefined;   // ersetzen: the machine of the place goes in the same undo step
        const r = maschineInsLive(o.projekt, modul, platz, { kontext: this.kontext(), quelle, ...(frei ? { vorher: [{ befehl: 'platz_setzen', platz, typ: 'leer' }] } : {}) });
        if (frei) this.sichereEntfernte(o.projekt, r.projekt, quelle);   // the removed machine keeps its patterns in a box, as every other removal
        const meta = { quelle, label: `Machine ${platz}: from module ${modul.name}`.slice(0, 80) };
        const w = aendereStand(o.verlauf, o.projekt, r.projekt, meta, this.zugang.haken());
        await this.zugang.uebernimm(w, meta);
        const jetzt = this.brauchContainer();
        this.ctx.verteile({ a: 'maschine', f: { platz, rev: jetzt.projekt.rev } });
        return { code: 200, j: { ok: true, rev: jetzt.projekt.rev, projekt: jetzt.projekt, gruppe_id: r.bericht.gruppe_id, bericht: r.bericht } };
      } catch (e) {
        // routing_grenze: the detail is the specific English sentence (which machine and unit, how many are free); it is also the text a person reads
        if (e instanceof BefehlFehler) throw new ProjFehler(409, e.grund, { detail: e.detail, ...(e.grund === 'routing_grenze' ? { text: e.detail } : {}) });
        if (e instanceof StandFehler) throw new ProjFehler(409, e.grund, { text: e.text, detail: e.detail });
        throw e;
      }
    });
    this.kette = lauf.catch(() => undefined);
    return lauf;
  }

  // TO STUDIO: a NEW workbench module with a copy of the placed machine and the live tempo; the place is not touched and plays on. The module is not opened.
  // The commands run on a stand-in module first, so a refusal leaves no folder behind (machine_sichern.ts).
  async insStudio(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['platz', 'name']);
    const platz = platzVon(d);
    if (d.name !== undefined && (typeof d.name !== 'string' || d.name.trim().length < 1 || d.name.trim().length > 64)) {
      ungueltig('name: text of 1 to 64 characters expected');
    }
    this.ki(quelle);
    const p = this.brauchContainer().projekt;
    const e = this.maschineDa(p, platz);
    const name = typeof d.name === 'string' ? d.name.trim() : `Machine ${platz} ${TYP_WORT[e.m.typ] ?? e.m.typ}`;
    try {
      const r = maschineAlsBox(this.sichernHost(), this.zugang.offen()!.slug, p, e.g.id, name, quelle);   // a copy: the knobs as they stand now, also those only turned live
      return { code: 200, j: { ok: true, slug: r.slug, name: r.name } };
    } catch (x) {
      if (x instanceof BefehlFehler) throw new ProjFehler(409, x.grund, { detail: x.detail });
      throw x;
    }
  }

  private sichernHost(): SichernHost {
    return { kontext: () => this.kontext(), zugang: this.zugang, grenze: this.o.boxGrenze, nurLive: (b, s) => this.werte.nurLive(b, s), log: (o) => this.ctx.log(o) };
  }

  // The hook of the session: a box for every machine a project change takes away (ProjSitzung.maschinenSichern)
  sichereEntfernte(alt: Projekt, neu: Projekt, quelle: Quelle): Hinweis[] {
    return sichereEntfernte(this.sichernHost(), this.zugang.offen()?.slug ?? '', alt, neu, quelle);
  }
  verwirfBoxen(hinweise: Hinweis[]): void { verwirfBoxen(this.sichernHost(), hinweise); }

  // BOXES: the workbench modules that hold a machine (a module that cannot be read is left out), newest first
  boxen(): Antwort {
    const boxen: { slug: string; name: string; typ: string; einheiten: number; geaendert: string }[] = [];
    for (const e of this.zugang.projektListe()) {
      if (e.fehler !== undefined || !e.werkbank) continue;
      let m: ReturnType<typeof maschineAm> = null;
      try { m = maschineAm(this.zugang.liesProjekt(e.slug), 1); } catch { /* an unreadable module is not a box */ }
      if (m) boxen.push({ slug: e.slug, name: e.name, typ: m.m.typ, einheiten: m.spuren.length, geaendert: e.geaendert });
    }
    boxen.sort((a, b) => (a.geaendert < b.geaendert ? 1 : a.geaendert > b.geaendert ? -1 : 0));
    return { code: 200, j: { boxen } };
  }

  // FACTORY BOXES (RAWLINE task 27b): one workbench module per factory preset of `typ`, sound and patterns together. Idempotent by slug: a module under
  // the slug of a box is NEVER written again (the user may have changed it); a box that was removed is made again. Every box is built on a stand-in
  // first, so a refusal leaves no folder behind. Answer {angelegt: [{slug, name}], vorhanden: [{slug, name}]}.
  werkboxen(d: Record<string, unknown>, quelle: Quelle): Antwort {
    nurFelder(d, ['typ']);
    if (!(WERKBOX_TYPEN as readonly unknown[]).includes(d.typ)) ungueltig(`typ: one of ${WERKBOX_TYPEN.join(' ')} expected`);
    const typ = d.typ as WerkboxTyp;
    this.ki(quelle);
    const kontext = this.kontext();
    const da = new Set(this.zugang.projektListe().map((e) => e.slug));
    const angelegt: { slug: string; name: string }[] = [], vorhanden: { slug: string; name: string }[] = [];
    try {
      for (const box of werkBoxen(typ, this.o.werkOrdner)) {
        const slug = projektSlug(box.name);
        if (da.has(slug)) { vorhanden.push({ slug, name: box.name }); continue; }
        const attrappe = neuesProjekt(box.name);
        attrappe.werkbank = { schema: 1 }; attrappe.loop = { an: true, von_beat: 0, bis_beat: 16 };
        werkBoxProjekt(attrappe, typ, box, { ...kontext, quelle });
        const neu = this.zugang.legeModul(box.name);
        try { this.zugang.speichereProjekt(neu.slug, werkBoxProjekt(neu.projekt, typ, box, { ...kontext, quelle })); } catch (x) {
          try { fs.rmSync(this.zugang.projektOrdner(neu.slug), { recursive: true, force: true }); } catch { /* the original failure is the one to report */ }
          throw x;
        }
        da.add(neu.slug);
        angelegt.push({ slug: neu.slug, name: box.name });
      }
    } catch (x) {
      if (x instanceof BefehlFehler) throw new ProjFehler(409, x.grund, { detail: x.detail });
      throw x;
    }
    return { code: 200, j: { angelegt, vorhanden } };
  }

  // --- shared ---------------------------------------------------------------------------------------------------------------------------------

  private ki(quelle: Quelle): void { if (quelle === 'cypher' && this.ctx.kiGestoppt()) throw new ProjFehler(409, 'ki_gestoppt'); }
  private brauchLive(): NonNullable<ReturnType<ProjZugang['offen']>> {
    const o = this.zugang.offen();
    // the live container or, for the machine of a module (D2), a workbench module
    if (!o || !(o.projekt.live || o.projekt.werkbank)) throw new ProjFehler(409, 'kein_liveprojekt');
    return o;
  }
  // the open project must be the live container itself (not a module)
  private brauchContainer(): NonNullable<ReturnType<ProjZugang['offen']>> {
    const o = this.zugang.offen();
    if (!o?.projekt.live) throw new ProjFehler(409, 'kein_liveprojekt');
    return o;
  }
  private maschineDa(p: Projekt, platz: PlatzNr): NonNullable<ReturnType<typeof maschineAm>> {
    const e = maschineAm(p, platz);
    if (!e) throw new ProjFehler(409, 'maschine_fehlt', { platz, text: `place ${platz} holds no machine` });
    return e;
  }

  // One write in the queue: the commands are planned from the project as it is when the write's turn comes; rev_veraltet is retried once.
  // `schlank`: the answer carries `zellen` (the cells this write changed, see zellenAenderung) instead of the whole project (about 50 KB); the callers of
  // those routes hold the project stream already.
  private schreibe(platz: PlatzNr, quelle: Quelle, label: string, plane: (p: Projekt) => Record<string, unknown>[], schlank = false): Promise<Antwort> {
    const lauf = this.kette.then(async (): Promise<Antwort> => {
      for (let versuch = 0; ; versuch++) {
        const o = this.brauchLive();
        const befehle = plane(o.projekt);
        const vorher = maschineAm(o.projekt, platz)?.g.id ?? '';
        if (befehle.length === 0) {   // nothing to change
          return { code: 200, j: schlank ? { ok: true, rev: o.projekt.rev, gruppe_id: vorher, zellen: [] }
            : { ok: true, rev: o.projekt.rev, projekt: o.projekt, gruppe_id: vorher } };
        }
        let a: Antwort;
        try { a = await this.zugang.aendern({ rev: o.projekt.rev, label, befehle }, quelle); } catch (e) {
          if (versuch === 0 && e instanceof ProjFehler && e.fehler === 'rev_veraltet') continue;
          throw e;
        }
        if (a.code !== 200) return a;
        const j = a.j as { rev: number; projekt: Projekt };
        const markiert = this.merkeAendert(platz, o.projekt, j.projekt);
        const ids = new Set(PLAETZE.flatMap((n) => maschineAm(j.projekt, n)?.spuren.map((s) => s.id) ?? []));
        this.werte.behalte(this.bereichJetzt(), ids); this.aufn.behalte(ids); this.aufn.nachSchreiben(); this.ketten.behalte();   // a cleared machine forgets its knob values and ends its takes and chains
        this.ctx.verteile({ a: 'maschine', f: { platz, rev: j.rev } });
        if (markiert) this.sendeLauf(j.projekt, platz);   // the flip of `aendert` is one event
        const gruppe_id = maschineAm(j.projekt, platz)?.g.id ?? vorher;
        if (schlank) return { code: 200, j: { ok: true, rev: j.rev, gruppe_id, zellen: zellenAenderung(o.projekt, j.projekt, platz) } };
        return { code: 200, j: { ...j, gruppe_id } };
      }
    });
    this.kette = lauf.catch(() => undefined);
    return lauf;
  }

  routen(): Route[] {
    const ctx = this.ctx;
    const antworte = async (r: http.ServerResponse, f: () => Antwort | Promise<Antwort>): Promise<void> => {
      let x: Antwort;
      try { x = await f(); } catch (e) { x = alsAntwort(e, ctx); }
      json(r, x.code, x.j);
    };
    const post = (pfad: string, f: (d: Record<string, unknown>, q: Quelle) => Antwort | Promise<Antwort>): Route => ({
      methode: 'POST', pfad, schutz: 'fremdePost', handler: async (q, r) => {
        const quelle = ctx.quelle();   // before the await (pattern of the other live routes)
        await antworte(r, async () => f(await leseKoerper(q), quelle));
      } });
    return [
      { methode: 'GET', pfad: '/maschine/stand', schutz: 'offen', handler: async (_q, r) => antworte(r, () => this.stand()) },
      post('/maschine/neu', (d, q) => this.neu(d, q)),
      { ...post('/maschine/leeren', (d, q) => this.leeren(d, q)), nurAgent: 'Absicht: empties a groove machine for the agent; the page edits the machine cell by cell' },
      post('/maschine/start', (d, q) => this.start(d, q)),
      post('/maschine/stopp', (d, q) => this.stopp(d, q)),
      post('/maschine/fill', (d, q) => this.fuelle(d, q)),
      post('/maschine/raster', (d, q) => this.raster(d, q)),
      post('/maschine/zelle', (d, q) => this.zelle(d, q)),
      post('/maschine/noten', (d, q) => this.noten(d, q)),
      { ...post('/maschine/schritt', (d, q) => this.schritt(d, q)), nurAgent: 'Altpfad: one step of a machine track; the page writes cells through /maschine/zelle' },
      post('/maschine/muster', (d, q) => this.muster(d, q)),
      post('/maschine/zufall', (d, q) => this.zufall(d, q)),
      post('/maschine/mutiere', (d, q) => this.mutiere(d, q)),
      post('/maschine/midi_hinaus', (d, q) => this.midiHinaus(d, q)),
      post('/maschine/midi_herein', (d, q) => this.midiHerein(d, q)),
      post('/maschine/note', (d, q) => this.note(d, q)),
      post('/maschine/aufnahme', (d, q) => this.aufnahme(d, q)),
      post('/maschine/aufnahme_zurueck', (d, q) => this.aufnahmeZurueck(d, q)),
      post('/maschine/aufnahme_quant', (d, q) => this.aufnahmeQuant(d, q)),
      post('/maschine/aufnahme_nachquant', (d, q) => this.aufnahmeNachquant(d, q)),
      { ...post('/maschine/aufnahme_taste', (d, q) => this.aufnahmeTaste(d, q)), nurAgent: 'Brücke: the Launchkey bridge presses the live recorder key of the unit in front, as a learned aufnahme target does' },
      { ...post('/maschine/schritt_aendern', (d, q) => this.schrittAendern(d, q)), nurAgent: 'Brücke: the Launchpad grid and the Launchkey keys change one step of a RAWLINE or LOWLINE pattern, as the housing does' },
      { methode: 'GET', pfad: '/maschine/schritte_lesen', schutz: 'offen', nurAgent: 'Brücke: the Launchpad grid reads the steps of a RAWLINE or LOWLINE pattern', handler: async (_q, r, url) => antworte(r, () => this.schritteLesen(url)) },
      { methode: 'GET', pfad: '/maschine/vorn', schutz: 'offen', nurAgent: 'Brücke: the Launchkey and Launchpad bridges read the machine unit in front and its pattern slots', handler: async (_q, r) => antworte(r, () => this.vorn()) },
      { methode: 'GET', pfad: '/maschine/schritt_tasten', schutz: 'offen',
        nurAgent: 'Lesedoppel: the page reads the STEP KEYS switch from the stand event, the agent and the bridges read it here',
        handler: async (_q, r) => antworte(r, () => this.stasten.lesen()) },
      post('/maschine/schritt_tasten', (d) => this.stasten.schreiben(d)),
      post('/maschine/befehle', (d, q) => this.befehle(d, q)),
      post('/maschine/live', (d, q) => this.live(d, q)),
      post('/maschine/kanal', (d, q) => this.kanal(d, q)),
      post('/maschine/text', (d, q) => this.text(d, q)),
      post('/maschine/modul', (d, q) => this.modul(d, q)),
      post('/maschine/ins_studio', (d, q) => this.insStudio(d, q)),
      post('/maschine/werkboxen', (d, q) => this.werkboxen(d, q)),
      { methode: 'GET', pfad: '/maschine/boxen', schutz: 'offen', handler: async (_q, r) => antworte(r, () => this.boxen()) },
      { methode: 'GET', pfad: '/maschine/verlauf', schutz: 'offen', handler: async (_q, r, url) => antworte(r, () => this.verlaufLesen(url)) },
      { methode: 'GET', pfad: '/maschine/text', schutz: 'offen', handler: async (_q, r, url) => antworte(r, () => this.textLesen(url)) },
    ];
  }
}

export function maschinenBereich(ctx: BereichKontext, zugang: ProjZugang, o: MaschinenOptionen = {}): MaschinenBereich {
  return new MaschinenBereich(ctx, zugang, o);
}
