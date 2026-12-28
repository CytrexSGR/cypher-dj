// cypherdj-oberflaeche (Scheibe 60m): liefert die MVP-Seite aus und ist ihr Arm zum Kern.
// - Andreas' Griffe (POST /griff) gehen als /test/hand (§19.0, Semantik der Hand §7.3) an den Kern, sein Laden
//   (POST /laden) als /k/deck/laden mit Quelle andreas (§4.4). Der Leitstand sieht beides über /e/hand, /e/regler,
//   /e/geladen und /q; gelesen wird dort (WS §9, Rolle anzeige), nicht hier.
// - Kern-Abonnent (§4.1) für die schnellen Anzeigen, die der Leitstand nicht verteilt: /uhr, /zustand/deck, /pegel,
//   /e/regler, /e/hand, /e/geladen, /q, /e/protokollfehler → SSE an die Seite (GET /strom), gedrosselt.
// - Nur POST sendet an den Kern. Öffnen der Seite, /strom, /bestand, /konfig senden nichts (Negativ-Kontrolle A1).
// - 60m-Nachtrag: vor /k/deck/laden kopiert der Server die Fassung aus dem Bestand in den Arbeitsbestand
//   (working_inventory.ts, Form Plan 36 F2), geprüft gegen fassung.json; kaputt oder fehlend → 400, nichts an den Kern,
//   keine halbe Kopie. Beim Start räumt er Reste toter Kopien (.kopie-<pid>-<n>) weg.
// Aufruf: node djk/ui/server.ts [--port N] [--kern-port N] [--abo-port N] [--leitstand-ws N] [--bestand DIR]
//   [--mediathek DATEI]  (Vorgabe $CYPHERDJ_MEDIATHEK, z. B. /path/to/mediathek.sqlite; nur lesen)
//   [--katalog DATEI]    (Vorgabe $CYPHERDJ_KATALOG, sonst katalog.sqlite neben der Mediathek; nur lesen)
//   [--analyse DIR]      (Slice 3a: Analyse-Ablage der Karten; Vorgabe nur im Betrieb: $CYPHERDJ_ANALYSE, sonst ~/werkstatt/cypher-dj-analyse; nur lesen)
//   [--korrekturen DIR]  (Slice 3b: Bestand des Decks, in den Set 1.1.1 Here die Eins-Korrektur schreibt; Vorgabe nur im Betrieb: --bestand; Prüfinstanz nur ausdrücklich)
//   [--python DATEI]     (Slice 3a: Python für Werkstatt-Aufträge und waveform.py; Vorgabe $CYPHERDJ_PYTHON, sonst die venv der Werkstatt)
//   [--welle-cache ORDNER]  (Vorgabe: Betrieb ~/.cache/cypherdj/welle, Prüfinstanz /dev/shm/cypherdj-<i>/welle)
//   [--digitalout DATEI]  (Glanz 2.1, F22: Standdatei der Digital-Out-Wache; fehlt sie, gilt 'unbewacht')
//   [--arbeitsbestand DIR]  (Vorgabe /dev/shm/cypherdj/material, mit Prüfinstanz /dev/shm/cypherdj-<i>/material)
//   [--ziel-kurve kern|attrappe_linear]  (Vorgabe kern; Prüfstapel gegen die Attrappe: attrappe_linear)
//   [--kern-pruefmodus an|aus]  (ohne Angabe unbekannt: gelernt aus /e/protokollfehler des Kerns auf /test/hand;
//   aus → POST /griff 409 pruefmodus_aus, „hand input needs test mode until slice 35“, nichts an den Kern)
// Umgebung: CYPHERDJ_INSTANZ (Z2: Ports +1000·k), OBERFLAECHE_MUTATION=riegel_aus (nur Prüfung: Ziel-Riegel aus).
import fs from 'node:fs';
import http from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { KernAnbindung } from '../conductor/src/core.ts';
import { HAND_GRIP, KernWeg } from './areas/proj/core_path.ts';
import { handGrip } from './areas/live/controls.ts';
import { json as sendeJson, koerper as leseKoerper } from './http/transport.ts';
import { Seitenfehler } from './seitenfehler.ts';
import { Kopplung, type TabletHandler } from './http/coupling.ts';
import { bremsRegel, type HandRegel, type Stufe } from './http/hand_schutz.ts';
import { stufenRegel } from './http/hand_stufe.ts';
import { eimerRegel } from './http/hand_eimer.ts';
import { spielRegel } from './http/hand_spielregel.ts';
import { HandSchluessel } from './http/hand_key.ts';
import { HandLog } from './http/hand_log.ts';
import { Router, type Route, type Bereich } from './http/router.ts';
import { projBereich } from './areas/proj/area.ts';
import { KollektionSpeicher } from './collections/store.ts';
import type { NmlTakeover } from './nml/takeover.ts';
import { ausgabeBereich } from './areas/proj/output.ts';   // Paket S3
import type { MaschinenBereich } from './areas/live/machine.ts';
import type { RunArea } from './areas/live/run.ts';
import type { RackBereich } from './areas/rack/area.ts';
import type { HistoryArea } from './areas/history/area.ts';
import type { PracticeArea } from './areas/practice/area.ts';
import { aufnahmeBereich } from './areas/proj/recording.ts';   // 1.8 Slice 1
import { stemsBereich } from './areas/proj/stems.ts';   // 1.13 Slice 6
import { notenBereich } from './areas/proj/notes.ts';   // note editor (slice 1, B2)
import type { InhaltZugang } from './inhalt/access.ts';
import { inhaltBereich } from './areas/inhalt/area.ts';   // content model slice 1 (task 6)
import { grooveBereich } from './areas/proj/reference_groove.ts';
import type { WorteDienst } from './sampler/worte_dienst.ts';   // Befund 17: the one transcript service (type only)
import type { voxBereich } from './areas/sampler/vox_routes.ts';   // P3 vox (type only: the Bereich is built in areas/server/areas.ts)
import { NotenRender } from './areas/proj/notes_render.ts';   // note editor (slice 1, B4)
import { MasterPegel } from './project/master_level.ts';
import { LiveFelder, leseSurgeZeilen, type StromInstrument } from './areas/live/fields.ts';   // spec regler-ueberall: felder.json per stream folder
import { LatenzSender } from './areas/live/latency.ts';   // rollslip task 12: the declared plugin latency of a host to the core (/k/latenz)
import { KisteSchreiber, kisteAuswahl } from './box.ts';   // rollslip task 18: kiste.json (the working stock as a list) and /k/kiste
import { bkReglerVon } from './areas/proj/bk_controls.ts';
import { LiveHarmonie } from './areas/live/harmonie.ts';   // strand 7 task 2.3: live harmony lane
import { TapDesk } from './areas/live/tap.ts';   // live tap: GET /scope/samples
import type { Dekodiert, Felder } from '../conductor/src/addresses.ts';
import { ZIEL_KURVEN } from './public/curves.js';

const TASTEN = ['annehmen', 'verwerfen', 'stopp', 'freigabe'];
import { HAND_PRUEFMODUS_TEXT } from './public/messages.js';
import { WelleCache } from './wave_cache.ts';
import { drumWeights, noteWeights } from './areas/live/drum_pattern.ts';
import { REPO, REPO_PFADE, instanz, ports, shmOrdner, musterOrdnerVorgabe, loopOrdnerVorgabe, welleCacheVorgabe, arbeitsbestandVorgabe, ablageOrdner, heimPruefen, inhaltOrdnerVorgabe } from './paths.ts';
import { sprungDelta, type Fassung, rasterErbe } from './deck_operation.ts';
// @ts-expect-error reines .mjs ohne Typen (djk/loops)
import { kanalOffen } from './hand_operation.ts';
import { rueckAlias, pegelAlias } from './stream_alias.ts';
import { LEISE_DB } from './areas/live/schritte.ts';
import { playerPathOfPlace } from './areas/live/machine_arg.ts';
import { Sammlungen, SammlungFehler } from './collection.ts';
import { MusterBibliothek } from './pattern_library.ts';
import { Katalog, KatalogFehler, katalogVorgabe, type Typ, type Zeile, type Filter } from './catalog.ts';
import { Erreichbarkeit } from './erreichbar.ts';   // media browser slice 1
import { Quellen } from './sources.ts';   // storage layout A4
import { KatalogJob } from './catalog_job.ts';
import { ImportDienst } from './importe.ts';
import { Einsammler } from './project/einsammeln.ts';   // storage layout A5
import { bkDefVonId } from './project/modular.ts';
import { Vorhoeren, kernNurCueVorgabe, vorhoeerKlientVorgabe } from './prelisten.ts';
import { Mediathek, Vorbereiter, mediathekVorgabe } from './media_library.ts';
import { VorbereitungAuftrag } from './vorbereitung_job.ts';
import { festerPfad } from './paths.ts';
import { type Fahrt } from './track.ts';
import { leseAusgang } from './output.ts';
import { OhrLeser, K as OHR_K, Hoerscheinstelle, type Hoerschein } from './ear.ts';
// @ts-expect-error reines .mjs ohne Typen (djk/generator); muster_stand lädt Strudel NICHT (Plan-Review M3)
import { PegelPuffer } from './level_buffer.ts';
import { leseLebt } from '../generator/src/pattern_state.mjs';
import { ALLE_STROEME, istBkStrom, kanalVonStrom } from '../contract/streams.ts';   // S18: stream <-> channel table
import { pultContainerPfad, pultPlaceNumbers, playerOfPlace, stripOfPlace } from '../contract/pult.ts';
import { findeGraph, graphenNachNeustart, INSTRUMENT_KANAELE } from './graphs.ts';   // Baukasten S12
import { GraphenGedaechtnis, gedaechtnisDatei } from './graphs_gedaechtnis.ts';   // t_383b9499: instrument graphs and their rows survive djk-stop
import { STUDIO_STREAMS } from './public/pult_derived.js';

import { handOrdnerVon, handLogOrdnerVon, kopplungPfadVon, pythonVorgabe, STROM_MAX_BYTES, METER_EVENTS, METER_WRITE_MS, DROSSEL_MS, INS_GR_FRIST_MS, DURCHREICHEN, leseBestand, kompAbweichend, OFFENE_DECKS, istOffenesDeck, WERKZEUG_PFAD, werkzeugAbweichend, bkAbweichend, kettenAbweichend, type BkVorgabe, LAGE_KANALZUG, LAGE_PFL, LAGE_SEND, LAGE_FARBE, LAGE_ABWEICHEND, NEUSTART_STAND_ADRESSEN, containerLage, PEAK_MERGE, mergePeaks, seedFaderDefaults, NEUSTART_FRISCH_FRAMES, type NeustartStand } from './server_kopf.ts';
import type { ServerOptionen, Pruefmodus, SpurLauf } from './server_kopf.ts';
import * as ST from './areas/bibliothek/browse.ts';
import { jobPython, workshopMissing, withJobPython } from './workshop.ts';
import { WORKSHOP_MISSING_TEXT } from './workshop_text.ts';
import * as SL from './areas/spur/run.ts';
import * as SW from './areas/live/schwarm.ts';
import * as SK from './areas/live/schwarm_button.ts';
import * as VH from './areas/live/verhalten.ts';
import type { VerhaltenStand } from './areas/live/verhalten.ts';
import type { SchwarmLauf } from './areas/live/schwarm.ts';
import * as SZ from './areas/spur/szene.ts';
import * as KL from './areas/spur/sound.ts';
import * as SC from './areas/spur/schleifen.ts';
import * as DK from './areas/live/deck.ts';
import * as SH from './areas/live/schuss.ts';
import * as AB from './areas/live/abschnitte.ts';
import { AbschnittLauf } from './abschnitt_run.ts';
import * as GF from './areas/live/graph_fx.ts';
import * as CH from './areas/live/chain.ts';
import type { ChainReport, ChainOverload } from './areas/live/chain.ts';
import { BuildRuns, type BuildRun } from './areas/live/build_run.ts';
import * as NS from './areas/live/restart.ts';
import * as TS from './areas/live/tempo_state.ts';
import * as SD from './areas/live/strudel.ts';
import { BewegungsBuch } from './areas/live/bewegung.ts';
import type { SetBuch } from './areas/mitschnitt/set_buch.ts';
import type { DeckStems } from './areas/live/deck_stems.ts';
import { Gewissen } from './areas/live/gewissen.ts';
import * as RS from './areas/live/grid.ts';
import * as RG from './areas/live/controls.ts';
import * as WI from './areas/live/instrument_host.ts';
import * as WT from './areas/live/weiter_trim.ts';
import * as LW from './areas/live/loop_wave.ts';
import * as LB from './areas/server/lebenslauf.ts';
import { LinkBruecke } from './areas/live/link_bridge.ts';
import { KernLeben } from './areas/live/core_leben.ts';
import * as AN from './areas/server/anfrage.ts';
import * as KX from './areas/server/context.ts';
import * as BE from './areas/server/areas.ts';
import type { SnapArea } from './areas/snap_back/area.ts';
export { hauptCheckout, pythonVorgabe, INS_GR_FRIST_MS, leseBestand, istOffenesDeck } from './server_kopf.ts';
export type { TabletOptionen, ServerOptionen, Pruefmodus } from './server_kopf.ts';

/** A restore plan: FX units 1/2, the FX 3 assignments and the graphs, each with the source of its last setting. */
export type Wiederplan = {
  fx: { einheit: 1 | 2; felder: Felder; zuweisung: string[]; besitzer: string }[]; fx3: { zuweisung: string[]; besitzer: string } | null;
  graphen: ReturnType<typeof graphenNachNeustart> };

export class Oberflaeche {
  readonly opt: ServerOptionen;
  readonly kern: KernAnbindung;
  http: http.Server | null = null;
  tabletServer: http.Server | null = null;
  tabletHandler: TabletHandler | null = null;
  tablet: { adresse: string; port: number } | null = null;
  readonly kopplung: Kopplung;
  readonly seitenfehler: Seitenfehler;
  readonly link: LinkBruecke;   // LINK: the talk to the Link bridge (areas/live/link_bridge.ts)
  hostSlot: (erzPfad: string) => boolean = () => false;   // host learn: the slot erz/2|3/bk/<k> has a host mapping (set in verdrahteBereiche), the alias resolves it without a graph
  handWrote: (path: string) => void = () => {};   // POST /regler by his hand wrote this control row (set in verdrahteBereiche): the desk's morph counts it as touched
  snap: SnapArea | null = null;   // tweak and snap back (areas/snap_back): the write routes tell it what is turned (set in verdrahteBereiche)
  readonly stroeme = new Set<http.ServerResponse>();
  readonly letzte = new Map<string, number>();
  readonly bewegung = new BewegungsBuch(Date.now());   // standstill reading (GET /bewegung)
  setBuch: SetBuch;   // set journal of a REC MIX recording (areas/mitschnitt/set_buch.ts), made in verdrahteBereiche
  deckStems?: DeckStems;   // the stem keys of the decks and MAKE STEMS (areas/live/deck_stems.ts)
  readonly gewissen = new Gewissen({ takt: () => { const b = Number((this.kern.uhr as unknown as { beat?: number } | null)?.beat); return Number.isFinite(b) ? Math.floor(b / this.proTakt()) + 1 : null; },
    zaehlt: (strom) => !istBkStrom(strom) || this.erzeugerLebt(strom),
    klingt: (strom) => STUDIO_STREAMS.includes(strom) || Boolean(this.stand.graphen_geladen[kanalVonStrom(strom) ?? '']),   // same source as tief_controls.ts: the kit and the two Surge streams always, a Baukasten stream once a graph sits on it
    unhoerbar: (strom) => { const f = this.stand.regler[`erz/${strom}/fader`]; return typeof f === 'number' && f <= LEISE_DB; },
    machineClosed: (platz) => { const f = this.stand.regler[`${playerPathOfPlace(platz)}/fader`]; return typeof f === 'number' && f <= LEISE_DB; } });   // counter of material age per stream and machine (GET /gewissen)
  readonly pegelPuffer = new PegelPuffer();   // ungedrosselt, vor der SSE-Drossel gefüttert (GET /pegel)
  readonly wartend = new Map<string, NodeJS.Timeout>();
  private readonly waitingPeaks = new Map<string, Record<string, unknown>>();   // the merged report behind a timer of `wartend` (PEAK_MERGE addresses only)
  spektrumLetzt: { kanal: string; rahmen: number; pegel: string; zeit: number } | null = null;   // 1.15 A7b: last /zustand/spektrum frame
  insGr: Record<string, { db: number; t: number }> = {};   // 1.10 slice 4a: last /e/ins_gr reading per stage (ins/komp/<n>) for /lage, not part of the SSE start picture
  readonly stand = { regler: {} as Record<string, number>, decks: {} as Record<string, Felder>, geladen: {} as Record<string, Felder>,
    fx: [null, null] as (Felder | null)[], fxZuweisung: [{}, {}, {}] as Record<string, boolean>[],   // index 0 = FX1, 1 = FX2, 2 = FX3 (the remix insert on fx/3: any source channel, never master)
    hallPool: null as { an: boolean; faeden: number; spaet: number; zurueck: number } | null,   // mehrkern Task 5: the kern's /zustand/hall_pool (2 Hz and on change); null until it came, i.e. an old kern only: a kern without a pool sends nine zeros, which become {an: false, modus: 'aus', ...}
    spurPool: null as { an: boolean; modus: 'aus' | 'an' | 'auto'; blocks_parallel: number; einheiten_worker: number; einheiten_caller: number; seriell: number; haengt: number; spaet: number; zurueck: number; bk_schlafend: number; bk_geschlafen_bloecke: number } | null,   // mehrkern slice 3.2 Task 8: the kern's /zustand/spur_pool (2 Hz and on change); null until it came, i.e. no pool or an old kern
    kanalLimiter: null as { gebaut: boolean; latenz_samples: number } | null,   // 1.15 A5c: the kern's own word (/e/kanal_limiter); null until it came, a new kern says it again on its first hallo
    fxRouting: 'post_fader' as 'post_fader' | 'insert',   // Ohr T18: wo der Beat-FX in den Kanalzügen sitzt (Stand des Kerns)
    graphen_geladen: {} as Record<string, string>,   // Baukasten S12/S16: channel -> graph as the kern reports it (/e/graph); optimistic after a POST
    chains: {} as Record<string, ChainReport>,   // effect chains: the last /zustand/chain per slot name (areas/live/chain.ts)
    chain_overload: {} as Record<string, ChainOverload>,   // ... and why the overload protection switched a slot off, until it is on again
    build_runs: {} as Record<string, BuildRun> };   // Build Up: per chain slot the build that waits or runs (areas/live/build_run.ts)
  rowsReplayed = false;   // the core has sent this server its remembered rows: a row it did not report stands at its default (not part of the SSE start picture)
  readonly buildRuns = new BuildRuns();
  // Ohr T18: Andreas' letzte Wahl. Der Kern behält das Routing über einen Neustart nicht (Rev. 5); der Server sendet sie
  // nach /e/neustart erneut, wenn sie nicht die Vorgabe ist. Nur im Speicher: ein Server-Neustart kehrt zur Vorgabe zurück.
  fxRoutingWunsch: 'post_fader' | 'insert' = 'post_fader';
  // Command ids: µs since the epoch (about 1.8e15), so they rise across page-server restarts and stay below 2^53 for good. The old start, the
  // monotonic clock in ns, passed 2^53 after 104 days of uptime; Number(++id) then rounded neighbouring ids to one double (audit U00).
  id = BigInt(Date.now()) * 1000n;
  generation: number | null = null;
  private readonly kernLeben = new KernLeben();   // a restart without continuation keeps the generation: see core_leben.ts
  readonly welle: WelleCache;
  readonly ohr: OhrLeser;   // Ohr T5: Hüllkurven-Ring (§6.2), liest deck/1, deck/2, master
  ohrTakt: NodeJS.Timeout | null = null;
  fassungsFrist: NodeJS.Timeout | null = null;   // t_9f6d310c: pending clean-up of the working stock (lebenslauf.ts raeumeFassungen)
  graphenVomKernMs: number | null = null;   // Baukasten S16: when the kern last reported a graph slot (null: not known yet)
  graphenVorNeustart: Record<string, string> = {};   // graphen_geladen as it was when the last core restart cleared it
  readonly graphEmptied = new Set<string>();   // channels whose graph was taken off on purpose, with no load since: a plain sound save drops only those
  graphTakt: ReturnType<typeof setInterval> | null = null;   // Baukasten S16: asks the kern every 30 s
  static readonly GRAPH_FRAGE_MS = 30000;
  // Effekt-Sektion Schritt 4: je Box die geplante Loop-Automation (Name, bis wohin geplant, nächste Teilnummer)

  // Ohr T10: Hörscheinstelle hält je Kanal den letzten Schein; `hoerscheine` ist dieselbe Objekt-Referenz wie
  // `hoerscheinstelle.scheine` (kein Copy), damit ein Test (oder eine spätere Anzeige) direkt hineinschreiben bzw.
  // lesen kann und die Hoerscheinstelle denselben Stand sieht.
  readonly hoerscheinstelle = new Hoerscheinstelle();
  readonly hoerscheine: Record<string, Hoerschein> = this.hoerscheinstelle.scheine as Record<string, Hoerschein>;
  hoerscheinLetzterTakt: number | null = null;
  pruefmodus: Pruefmodus;
  gesendet = 0;
  // Plan Grid (D5): je Deck der zuletzt an den Kern geschickte Versatz, mit dem Schlüssel der Fassung
  readonly rasterLive: Record<string, { schluessel: string; v: number }> = {};
  static fassungSchluessel(f: Fassung): string { return `${f.material_id}|${f.basis_bpm}|${f.fassung}`; }
  liveLetzt: { w: number; t: number } | null = null;   // GET /analyse/live: ring counter and time of the previous call
  // GET /scope/samples: the lease of the core's two tap slots; its commands are housekeeping, not commands of a client (not counted in `gesendet`)
  readonly taps = new TapDesk({ ring: () => this.opt.scopeRing ?? path.join(shmOrdner(), 'scope'), bus: () => this.opt.busRing ?? path.join(shmOrdner(), 'bus'),
    send: (c) => { this.kern.sende('/k/scope/tap', { id: Number(++this.id), quelle: 'leitstand', ...c }); } });
  masterPegel = new MasterPegel();   // GET /analyse/pegel: streaming master meter, advances on every read
  masterPegelW: number | null = null;   // ring counter the meter has read up to
  masterPegelLetzt: { w: number; t: number } | null = null;   // ring counter and time of first sight, for steht
  // Gespeicherter Versatz der Fassung; fehlt ihre Datei, gilt die der nächstälteren Fassung (rasterErbe, Bericht grid-phase M7).
  readonly einsGelesen = new Map<string, { eins: number; esf: number }>();

  readonly mediathek: Mediathek;
  readonly katalog: Katalog;
  readonly erreichbar = new Erreichbarkeit();
  readonly quellenMerk = new Map<string, { b: object; t: number; j: unknown }>();
  readonly jetzt = (): number => Date.now();
  readonly vorbereiter: Vorbereiter;
  readonly jobPython: () => string;                      // the interpreter of a preparation, stems or content job, asked at its start
  readonly workshopHint: () => Promise<string | null>;   // the sentence a refusal carries while preparing is not set up, else null
  readonly auftrag: VorbereitungAuftrag;   // library plan task 11: prepared tracks and sets go on into the preparation queue
  readonly abschnittLauf: AbschnittLauf;   // task 7: recomputes the sections after FIX (low priority, one child at a time)
  readonly einsImport: AbschnittLauf;   // bar one set by hand goes on into the content store (CDJ stick, a new warp)
  readonly vorhoeren: Vorhoeren;
  readonly sammlungen: Sammlungen;
  readonly muster: MusterBibliothek;
  warteschlange: string[] = [];
  constructor(opt: ServerOptionen) {
    this.opt = opt;
    const python = opt.python ?? pythonVorgabe();
    // preparation, stems and content jobs look their interpreter up when they start (workshop.ts): `cypher-dj workshop` works without a restart
    this.jobPython = opt.python !== undefined ? () => opt.python as string : () => jobPython();
    const missing = opt.workshopMissing ?? (opt.python === undefined && opt.einleserModul === undefined ? () => workshopMissing() : () => false);
    this.workshopHint = async () => (await missing()) ? WORKSHOP_MISSING_TEXT : null;
    this.welle = new WelleCache(opt.welleCache ?? welleCacheVorgabe(instanz()),
      python, REPO_PFADE.welleSkript, opt.log, { ffmpeg: opt.welleFfmpeg, zeitlimit: opt.welleZeitlimit });
    this.mediathek = new Mediathek(opt.mediathek ?? mediathekVorgabe());
    this.kiste = new KisteSchreiber({ arbeitsbestand: opt.arbeitsbestand, mediathek: this.mediathek, bestand: opt.bestand,
      sample: () => Number(this.kern.uhr?.sample ?? 0), verbunden: () => this.kern.zustand === 'verbunden', log: (z) => this.opt.log?.(z),
      // housekeeping, not a command of a client: not counted in `gesendet` (a load that copies into the stock must not change a test's count)
      sende: () => { this.kern.sende('/k/kiste', { id: Number(++this.id), quelle: 'leitstand' }); } });
    this.katalog = new Katalog(opt.katalog ?? katalogVorgabe(opt.mediathek ?? mediathekVorgabe()));
    const inst = instanz();
    const shm = shmOrdner(inst);
    this.vorhoeren = opt.vorhoeren ?? new Vorhoeren({ kopfhoererDa: () => Vorhoeren.kopfhoererDaVorgabe(inst), kernNurCue: () => kernNurCueVorgabe(shm),
      klient: () => vorhoeerKlientVorgabe(REPO, inst, opt.log), standby: () => vorhoeerKlientVorgabe(REPO, inst, opt.log, true),
      kantenDatei: path.join(shm, 'kanten'), instanz: inst });
    this.sammlungen = new Sammlungen(opt.sammlungen ?? ablageOrdner('sammlungen'));
    this.muster = new MusterBibliothek({ eigen: opt.musterBibliothek ?? ablageOrdner('muster'), sets: opt.musterSets ?? REPO_PFADE.musterSets, starter: opt.musterStarter ?? REPO_PFADE.musterStarter });
    // Only `auftragStart: null` (the test stack) switches the real hand-off off; an interpreter option does not.
    // A sets folder given to the server is handed on to the command.
    this.auftrag = new VorbereitungAuftrag({ python, cwd: path.join(REPO, 'djk'), instanz: inst, db: () => opt.mediathek ?? mediathekVorgabe(),
      quellen: () => festerPfad('quellen'), log: opt.log, start: opt.auftragStart,
      sammlungen: opt.sammlungen ? () => opt.sammlungen as string : undefined });
    this.vorbereiter = new Vorbereiter(withJobPython({ cwd: REPO_PFADE.werkstatt, bestand: opt.bestand, modul: opt.einleserModul,
      bei: this.auftrag.nachErfolg, log: opt.log }, this.jobPython));
    this.abschnittLauf = new AbschnittLauf(withJobPython({ cwd: REPO_PFADE.werkstatt, bestand: opt.bestand, log: opt.log }, this.jobPython));
    this.einsImport = new AbschnittLauf(withJobPython({ cwd: path.join(REPO, 'djk'), bestand: opt.bestand, modul: 'inhalt.import_korrekturen',
      args: () => ['--inhalt', inhaltOrdnerVorgabe()], typ: 'eins_import', log: opt.log }, this.jobPython));
    this.ohr = new OhrLeser(this.huellenPfad(), [OHR_K.deck1, OHR_K.deck2, OHR_K.deck3, OHR_K.deck4, OHR_K.master]);
    this.pruefmodus = this.pruefmodusAusKonfig();
    // frischAnmelden: back within the core's 5 s window after a crash, the hello would count as a heartbeat and nothing would be replayed
    this.kern = new KernAnbindung({ kernPort: opt.kernPort, aboPort: opt.aboPort, name: 'oberflaeche', frischAnmelden: true }, {
      nachricht: (d) => this.vomKern(d),
      gesendet: (adresse, felder) => {
        if (adresse !== '/k/hallo') opt.log?.({ typ: 'an_kern', adresse, felder });
        this.tempoGesendet(adresse, felder);
        if (adresse === '/k/teil' && felder.hoerschein === HAND_GRIP) handGrip.call(this, String(felder.pfad));   // his hand, whichever route wrote it
        if (adresse === '/k/teil') this.proj?.sitzung.lage.wrote(String(felder.pfad));
        this.proj?.sitzung.playMemory.sent(adresse, felder);   // a STOP ordered while a new core is restored counts
      },
      zustand: (neu) => this.verteile({ a: 'kern', f: { zustand: neu } }),
      unlesbar: (grund) => opt.log?.({ typ: 'unlesbar', grund }),
    });
    this.seitenfehler = new Seitenfehler(this.hotcueOrdner());   // R7
    this.link = new LinkBruecke({ port: opt.linkPort ?? ports().linkPort, datei: () => path.join(this.hotcueOrdner(), 'link_stand.json'), verteile: (n) => this.verteile(n), log: opt.log });
    this.router.melde({ name: 'oberflaeche', routen: () => this.routenOberflaeche() });
    this.kopplung = new Kopplung(kopplungPfadVon(opt.tablet?.kopplungPfad, instanz()));
    this.schluessel = new HandSchluessel(handOrdnerVon(opt.hand?.ordner, instanz()));
    this.handLog = new HandLog(handLogOrdnerVon(opt.hand?.logOrdner, instanz()));
    this.router.melde({ name: 'kopplung', routen: () => this.routenKopplung() });
    this.router.melde({ name: 'hand', routen: () => this.routenHand() });
    BE.verdrahteBereiche.call(this, opt, python, inst);
  }

  async starte(...a: Parameters<typeof LB.starte>) { await this.link.starte(); return LB.starte.call(this, ...a); }

  // The project that was open last comes back after a restart of the page server: its slug lives in offenes_projekt.json next to neustart_stand.json (same
  // temp file and rename). It is written at every open and removed by a close on purpose (POST /proj/schliessen); djk-stop leaves it alone. The reopen goes
  // through ProjSitzung.oeffnen, the code of POST /proj/oeffnen, once the kern is there. It never sends a transport start. Any failure: start empty, one log
  // line, one notice on the demo overlay line (the SSE event `ansage`, also in /ansage).
  projektWieder: Promise<void> = Promise.resolve();

  gestoppt = false;
  stoppe(...a: Parameters<typeof LB.stoppe>) { this.link.stoppe(); return LB.stoppe.call(this, ...a); }

  vomKern(d: Dekodiert): void {
    const f = d.felder;
    // Der Kern ohne Prüfmodus verwirft /test/hand als unbekannte Adresse (net.cpp paket(), §19.0) und meldet es allen
    // Abonnenten. Nur dieser Grund heißt „ohne Prüfmodus“; unbekannter_regler (falsches Ziel) heißt das Gegenteil.
    if (d.adresse === '/e/protokollfehler' && f.adresse === '/test/hand' && f.grund === 'unbekannte_adresse') {
      this.setzePruefmodus('aus', 'kern');
    }
    // Neue Generation (Kern neu gestartet, vielleicht mit anderem Schalter): wieder der Stand aus der Konfig
    const alteGeneration = this.generation;   // Slice 5 F4: nur eine NEUE Generation ist ein Kern-Neustart
    // t_7f487235: the first word of a kern after THIS server started. The stand of the file is true for the generation it was written in: the same kern kept
    // it (take it over, send nothing), a higher generation is a kern that restarted while this server was down (take it over as the snapshot of the plan below),
    // a lower one is a brake start without continuation (drop it). Without a file the first word counts as before.
    const erstkontakt = alteGeneration === null && (d.adresse === '/k/willkommen' || d.adresse === '/e/neustart');
    let platte = erstkontakt ? this.vomPlatte : null;
    if (erstkontakt) this.vomPlatte = null;
    // The same generation number is not the same running kern (generation 0 again after a reboot or a brake start): its sample position tells. A smaller one
    // than the file saw is another kern life, the file is of another day and dropped.
    const gruss = Number(f.sample);
    if (platte !== null && platte.sample !== undefined && Number.isFinite(gruss) && Number(f.generation) === platte.generation && gruss < platte.sample) {
      this.opt.log?.({ typ: 'neustart_stand_verworfen', grund: 'anderes_kernleben', generation: platte.generation, sample: gruss, gespeichert: platte.sample });
      platte = null;
    }
    if ((d.adresse === '/k/willkommen' || d.adresse === '/e/neustart') && Number.isFinite(gruss)) this.kernSample = gruss;
    const bezug = alteGeneration ?? platte?.generation ?? null;
    // Generation 0 again (no continuation: no state file, --ohne-zustand, brake) sends only /k/willkommen, never /e/neustart; the same number is not the
    // same kern life. core_leben.ts reads it from the sample counter and the versions (the first hello proves nothing).
    const lebenNeu = d.adresse === '/k/willkommen' && this.kernLeben.willkommen(f);
    if (d.adresse === '/k/willkommen' || d.adresse === '/e/neustart') {
      const g = f.generation as number;
      if ((this.generation !== null && g !== this.generation) || lebenNeu) {
        this.setzePruefmodus(this.pruefmodusAusKonfig(), 'neue_generation');
        AB.vergissKernHotcues.call(this);
        this.rowsReplayed = false;
        this.stand.regler = {};   // Bug t_bffc3708: the values of the old kern are not the new kern's; it reports its own on its first hallo (before: /lage showed the old ones)
      }
      this.generation = g;
    }
    if (d.adresse === '/k/willkommen' && alteGeneration === null) this.fragGraphen('start');   // Baukasten S16: first contact
    if (erstkontakt) void this.graphGedaechtnis.stelleWieder().catch((e: Error) => this.opt.log?.({ typ: 'graph_gedaechtnis_fehler', text: e.message }));   // t_383b9499: a fresh kern life gets the remembered instrument graphs back
    if (d.adresse === '/takt') this.lerneKernTaktart(Number(f.takt), Number(f.beat));   // time signature phase 2: what the core counts after a restart of this server
    if (d.adresse === '/e/graph') this.merkeGraph(String(f.kanal), String(f.name));   // Baukasten S16: the kern's word
    if (d.adresse === '/zustand/chain') this.chainReport(f);
    if (d.adresse === '/e/chain_overload') this.chainOverload(f);
    if (d.adresse === '/e/regler' && f.wert as number >= 0.5) { const m = /^(.+)\/on$/.exec(String(f.pfad)); if (m) delete this.stand.chain_overload[m[1]]; }   // switched on again
    if (d.adresse === '/e/regler') {
      this.stand.regler[f.pfad as string] = f.wert as number;
      this.graphGedaechtnis.zeileGesehen(String(f.pfad));
      const alias = rueckAlias(this.proj.zugang.offen()?.projekt ?? null, String(f.pfad));   // the old erz/<n>/... key of a strom row: both keys carry the value
      if (alias !== null) {
        this.stand.regler[alias] = f.wert as number;
      }
    }
    if (d.adresse === '/e/regler' || d.adresse === '/uhr') this.buildFromKern(d.adresse, f);
    if (d.adresse === '/e/halter' && f.halter === 'mensch') handGrip.call(this, String(f.pfad));   // a controller grip
    if (d.adresse === '/e/regler' && f.pfad === 'spektrum/kanal') this.spektrumLetzt = null;   // 1.15 A7b: a frame of the old source must not be served for the new one
    if (d.adresse === '/zustand/spektrum') this.spektrumLetzt = { kanal: String(f.kanal), rahmen: Number(f.rahmen), pegel: String(f.pegel), zeit: Date.now() };   // before the throttle
    if (d.adresse === '/q') { this.merkeQuittung(f); this.tempoQuittung(f); }
    if (d.adresse === '/e/ki') this.setzeKiGestoppt(Number(f.gestoppt) === 1);
    // Riegel 2026-09-30: /e/ki kommt nur beim Wechsel; ein neu gestarteter Server holt den Stand aus dem periodischen
    // /zustand/kern (ki_gestoppt, Scheibe 25), sonst vergäße er ein gedrücktes Stop Cypher
    if (d.adresse === '/zustand/kern' && f.ki_gestoppt !== undefined) this.setzeKiGestoppt(Number(f.ki_gestoppt) === 1);
    if (d.adresse === '/zustand/deck') {
      const davor = this.stand.decks[String(f.deck)];
      if (davor && Number(davor.status) !== 0 && Number(f.status) === 0) this.raeumeFassungen('entladen', LB.FASSUNGEN_ENTLADEN_MS);   // t_9f6d310c: a deck was emptied
      this.merkeNachgeladen(f); this.stand.decks[String(f.deck)] = f; this.zieheGeladenNach(f);
    }   // Fix-Runde S3 R8
    if (d.adresse === '/e/geladen') {
      this.seqNachgeladen.add(Number(f.deck));
      const n = String(f.deck), z = this.stand.decks[n];
      this.geladenSeit[n] = { vorher: z ? Oberflaeche.deckSchluessel(z) : null, bestaetigt: false };
      this.stand.geladen[n] = f;
      this.raeumeFassungen('geladen', LB.FASSUNGEN_ENTLADEN_MS);   // a load over a loaded deck: the deck never goes empty on the way
      this.vergissSlip(Number(f.deck));   // the core clears slip on a load
      AB.vergissKernHotcues.call(this, Number(f.deck));
    }
    if (d.adresse === '/e/hotcue') AB.merkeHotcueEreignis.call(this, f);
    if (d.adresse === '/e/geladen') this.hotcuesWieder(Number(f.deck), f as unknown as Fassung);   // Plan E9 D5
    if (d.adresse === '/e/geladen') this.rasterWieder(Number(f.deck), f as unknown as Fassung, false);   // Plan Grid D3
    if (d.adresse === '/e/neustart') {   // der Neustart-Zustand kennt keine Hotcues; /e/geladen kommt dann nicht
      setTimeout(() => { for (const [n, g] of Object.entries(this.stand.geladen)) { this.hotcuesWieder(Number(n), g as unknown as Fassung); this.rasterWieder(Number(n), g as unknown as Fassung, true); } }, 500);
    }
    if (d.adresse === '/e/fx') { const e = Number(f.einheit); if (e === 1 || e === 2) { this.stand.fx[e - 1] = f; this.angefasst.add(`fx:${e}`); } }
    if (d.adresse === '/e/fx/zuweisung') {
      const e = Number(f.einheit);
      if (e === 1 || e === 2 || e === 3) this.stand.fxZuweisung[e - 1][String(f.kanal)] = f.an === 1;
    }
    // Gleiche Generation (ein Abonnent hat sich nur neu gemeldet, der Kern lief weiter): der Stand des Kerns ist unverändert,
    // der Server leert nichts und sendet nichts erneut. Nur ein neuer Kern (andere Generation) beginnt leer.
    const neuerKern = (d.adresse === '/e/neustart' && f.generation !== bezug)
      || (d.adresse === '/k/willkommen' && platte !== null && Number(f.generation) > platte.generation);   // t_7f487235: a kern that restarted while the page server was down
    // Final-Review MAJOR-1: ein gebremster Kern (Bremse F20) startet mit Generation 0 und sendet nur /k/willkommen, kein
    // /e/neustart. Eine KLEINERE Generation ist ein neuer Kern ohne Fortsetzung: Stand leeren, Routing-Wunsch erneut senden,
    // aber nichts wiederherstellen (die Bremse hat den Zustand absichtlich verworfen).
    const gebremst = d.adresse === '/k/willkommen' && bezug !== null && (Number(f.generation) < bezug || lebenNeu);
    if (gebremst) {
      this.opt.log?.({ typ: 'wiederherstellung_uebersprungen', grund: 'gebremster_start', generation: f.generation });
      this.verteile({ a: 'wiederherstellung', f: { uebersprungen: true, grund: 'gebremster_start' } });
    }
    // a core without a state has slip off: a brake start, or a studio that was just started anew (generation 0, seconds old)
    if (gebremst || (erstkontakt && Number(f.generation) === 0 && gruss < NEUSTART_FRISCH_FRAMES)) this.vergissSlip();
    if (platte !== null && Number(f.generation) >= platte.generation) this.uebernehmeNeustartStand(platte, Number(f.generation) === platte.generation);
    // t_7f487235, review 2: a higher generation than the file's says the kern restarted while this server was down, not when. The kern's two words tell:
    // /e/neustart carries the first sample of the generation, /k/willkommen the present one. The snapshot waits for both (in either order) and is planned
    // only if the kern restarted less than 30 s before (planEntscheiden); a kern that restarted an hour ago has had its own set since.
    if (neuerKern && erstkontakt && platte !== null) this.planWartet = { generation: Number(f.generation), plan: this.boxFxSchnappschuss() };
    else if (neuerKern) this.boxFxPlanen();   // Paket 2 Slice 5 (F07): Schnappschuss VOR dem Leeren (B15)
    this.planWartetFuehren(d.adresse, Number(f.generation), gruss);
    if (d.adresse === '/k/willkommen' || d.adresse === '/e/neustart') this.tempoWort(d.adresse, Number(f.generation), gruss, neuerKern, erstkontakt);   // W28 S7: a kern that has just started gets the tempo of the studio again
    // rollslip task 12: a new kern counts every stream's return latency as 0
    if (d.adresse === '/e/neustart' || neuerKern || gebremst) this.latenzSender.neuSenden();
    if (d.adresse === '/k/willkommen' || d.adresse === '/e/neustart') this.kiste.kernDa();   // rollslip task 18: the core reads the crate file again
    if (neuerKern || gebremst) this.spektrumLetzt = null;   // 1.15 A7b: the new kern starts with the selector at 0
    if (neuerKern || gebremst) { this.stand.fx = [null, null]; this.stand.fxZuweisung = [{}, {}, {}]; }  // after a restart all units are off
    if (neuerKern || gebremst) this.stand.hallPool = null;   // mehrkern Task 5: a new kern says it again within 0.5 s, or has no pool
    if (neuerKern || gebremst) this.stand.spurPool = null;   // mehrkern slice 3.2 Task 8: a new kern says it again within 0.5 s, or has no pool
    if (d.adresse === '/zustand/spur_pool') this.stand.spurPool = { an: Number(f.an) === 1, modus: (['aus', 'an', 'auto'] as const)[Number(f.modus)] ?? 'aus', blocks_parallel: Number(f.blocks_parallel),
      einheiten_worker: Number(f.einheiten_worker), einheiten_caller: Number(f.einheiten_caller), seriell: Number(f.seriell_summe), haengt: Number(f.haengt), spaet: Number(f.spaet), zurueck: Number(f.zurueck),
      bk_schlafend: Number(f.bk_schlafend ?? 0), bk_geschlafen_bloecke: Number(f.bk_geschlafen_bloecke ?? 0) };   // real boolean and mode text for /lage, nothing from the config; task 3.2: the instrument sleep (0 from a kern without it)
    if (d.adresse === '/zustand/hall_pool') this.stand.hallPool = { an: Number(f.an) === 1, faeden: Number(f.faeden), spaet: Number(f.spaet), zurueck: Number(f.zurueck) };   // mehrkern Task 5: real boolean for /lage
    if (d.adresse === '/e/kanal_limiter') this.stand.kanalLimiter = { gebaut: Number(f.gebaut) === 1, latenz_samples: Number(f.latenz_samples) };   // A5c: real boolean for the page (=== true)
    // the core sends /e/kanal_limiter exactly when its remembered rows follow (first hello of a generation): only then does an unreported row mean "at its default"
    if (d.adresse === '/e/kanal_limiter') { seedFaderDefaults(this.stand.regler); this.rowsReplayed = true; }
    if (d.adresse === '/e/fx/routing') this.stand.fxRouting = Number(f.routing) === 1 ? 'insert' : 'post_fader';
    if (neuerKern || gebremst) {   // Ohr T18: der neue Kern steht auf Post Fader; Andreas' Wahl geht erneut hin
      this.stand.fxRouting = 'post_fader';
      if (this.fxRoutingWunsch !== 'post_fader') this.fxRoutingSenden(this.fxRoutingWunsch, 'andreas');
    }
    if (neuerKern || gebremst) this.fahrtEnde.clear();                 // Plan Glanz 1.2: ob ein gebremster Start den Beat auf 0 setzt, ist ungeprüft
    if (neuerKern || gebremst) this.graphenVorNeustart = { ...this.stand.graphen_geladen };
    if ((neuerKern || gebremst) && Object.keys(this.stand.graphen_geladen).length) this.setzeGraphenGeladen({});   // S12: the kern keeps no graph over a restart
    if (neuerKern || gebremst) { this.stand.chains = {}; this.stand.chain_overload = {}; }   // effect chains: a new kern reports its own
    if (neuerKern || gebremst) { this.graphenVomKernMs = null; this.fragGraphen('neustart'); }   // Baukasten S16: ask the new kern
    if (neuerKern || gebremst) { this.letzteKernTaktart = 4; this.kernTaktartBekannt = true; this.meldeTaktartAnKern(); }   // time signature phase 2: the new kern counts 4, a 3/4 project tells it again
    if (neuerKern || gebremst || erstkontakt || NEUSTART_STAND_ADRESSEN.has(d.adresse)) this.merkeNeustartStand();   // t_7f487235
    if (neuerKern || gebremst) this.insGr = {};   // 1.10 slice 4a: a new kern starts without a stage running
    if (d.adresse === '/e/ins_gr' && typeof f.kanal === 'string' && Number.isFinite(Number(f.gr_db))) this.insGr[f.kanal] = { db: Number(f.gr_db), t: Date.now() };
    if (d.adresse === '/pegel') this.pegelPuffer.nimm({ kanal: String(f.kanal), spitze_db: Number(f.spitze_db) });   // vor der Drossel: Spitzen gehen nicht verloren
    if (d.adresse === '/e/graph_late') this.pegelPuffer.nimmLate({ strom: Number(f.strom), blocks: Number(f.blocks) });
    // Spec D1 2.10: Haken ereignis? der Bereiche, für jedes Kern-Ereignis, nach der Zustandsführung und vor dem Durchreichen (Plan d1-s1 Task 9)
    this.router.ereignis(d.adresse, f, (bereich, e) => this.opt.log?.({ typ: 'bereich_ereignis_fehler', bereich, adresse: d.adresse, fehler: e.message }));
    if (d.adresse === '/e/taste' && f.name === 'kiste_wahl') {   // rollslip task 20: the crate line of the page (the raw key stays with the control centre)
      const k = kisteAuswahl(this.opt.arbeitsbestand, Number(f.wert));
      if (k) this.verteile({ a: '/e/kiste_wahl', f: k });
    }
    if (!DURCHREICHEN.has(d.adresse)) return;
    if (d.adresse === '/pegel') {   // a strom track's level goes out under its stream's channel name too (the strip meters of the Strudel rows)
      const alias = pegelAlias(this.proj.zugang.offen()?.projekt ?? null, String(f.kanal));
      if (alias !== null) this.reicheDurch(d.adresse, { ...f, kanal: alias });
    }
    if (d.adresse === '/e/regler') {   // the page reads a strom row under its stream's name (erz/<n>/...): the knobs of a Strudel row followed nothing and fell back
      const alias = rueckAlias(this.proj.zugang.offen()?.projekt ?? null, String(f.pfad));   // to their default, so the next drag started from the middle (2026-12-18)
      if (alias !== null) this.reicheDurch(d.adresse, { ...f, pfad: alias });
    }
    this.reicheDurch(d.adresse, f);
  }

  /** Hands a core event to the pages, throttled per address and deck or channel (DROSSEL_MS). */
  private reicheDurch(adresse: string, f: Record<string, unknown>): void {
    const ms = DROSSEL_MS[adresse];
    if (!ms) { this.verteile({ a: adresse, f }); return; }
    const schluessel = `${adresse}|${f.deck ?? f.kanal ?? (adresse === '/zustand/mod' ? f.nr : '') ?? ''}`;
    const jetzt = Date.now();
    const zuletzt = this.letzte.get(schluessel) ?? 0;
    const alt = this.wartend.get(schluessel);
    const merge = PEAK_MERGE[adresse], waiting = merge ? this.waitingPeaks.get(schluessel) : undefined;
    const n = { a: adresse, f: waiting ? mergePeaks(merge, waiting, f) : f };
    if (jetzt - zuletzt >= ms) {
      if (waiting) { clearTimeout(alt); this.wartend.delete(schluessel); this.waitingPeaks.delete(schluessel); }   // a late timer: its peaks go out now
      this.letzte.set(schluessel, jetzt);
      this.verteile(n);
      return;
    }
    if (alt) clearTimeout(alt);
    if (merge) this.waitingPeaks.set(schluessel, n.f);
    this.wartend.set(schluessel, setTimeout(() => {
      this.wartend.delete(schluessel);
      this.waitingPeaks.delete(schluessel);
      this.letzte.set(schluessel, Date.now());
      this.verteile(n);
    }, ms - (jetzt - zuletzt)));
  }

  ansageZeile: { text: string; art: string; von: string; zeit: number; ziel?: Record<string, unknown>; in_takten?: number } | null = null;   // demo overlay (POST /ansage)
  s8View: () => import('./areas/controller/s8_view.ts').S8View | null = () => null;   // set by the areas (areas/server/areas.ts)

  private meters = '';   // level events that wait for the next write
  private metersDue: NodeJS.Timeout | undefined;
  /** Sends an event to every listener of GET /strom. Level events come by the hundred per second (each channel ten times): they wait for each other, at most
   *  METER_WRITE_MS or until the next event of another kind, and go out in one write. Order and framing stay, a reader sees the same events. */
  verteile(n: Record<string, unknown>): void {
    const text = `data: ${JSON.stringify(n)}\n\n`;
    if (METER_EVENTS.has(String(n.a))) { this.meters += text; this.metersDue ??= setTimeout(() => this.schreibeStrom(''), METER_WRITE_MS).unref(); return; }
    this.schreibeStrom(text);
  }
  private schreibeStrom(text: string): void {
    const alles = this.meters + text;
    clearTimeout(this.metersDue); this.metersDue = undefined; this.meters = '';
    if (!alles) return;
    for (const s of this.stroeme) {
      // a client that does not read (a stuck tab, a paired device gone to sleep) must not make this process buffer without bound: past the cap its stream is closed;
      // EventSource reconnects on its own and starts again with the full state
      if (s.writableLength > STROM_MAX_BYTES || s.destroyed) { this.stroeme.delete(s); s.destroy(); continue; }
      s.write(alles);
    }
  }

  // Studio S1: ein Ordner je Strom (1 Drums, 2 Bass, 3 Melodie). Strom 1 behält den alten Ordner, 2 und 3 hängen die
  // Nummer an (…/erzeuger2). Dateinamen im Ordner bleiben (strom1.js historisch; der Ordner bestimmt den Strom).
  musterOrdner(strom = 1): string {
    const basis = this.opt.musterOrdner ?? musterOrdnerVorgabe();
    return strom === 1 ? basis : `${basis}${strom}`;
  }
  // S18: is the multi-stream erzeuger of this Baukasten stream alive? Its heartbeat (lebt.json) is written per bar and every 2 s
  // between the bars, so 6 s separates "serving" from "stopped" at any tempo. Only after the first /uhr does the process write it.
  static readonly LEBT_FRIST_MS = 6000;
  erzeugerLebt(strom: number): boolean {
    const l = leseLebt(this.musterOrdner(strom));
    return l !== null && Date.now() - l.zeit <= Oberflaeche.LEBT_FRIST_MS && l.zeit - Date.now() < 2000;
  }
  static strom(x: unknown): number | null {
    const n = x === undefined || x === null || x === '' ? 1 : Number(x);
    return (ALLE_STROEME as readonly number[]).includes(n) ? n : null;   // S18: the stream table (1, 2, 3, 5, 6, 7, 9, 10)
  }

  // AUFTRAG 2026-09-28: zwei Beat-FX-Einheiten, drei Parameter. The CORE channels of /k/fx/zuweisung, exactly osc.json fx_kanal_12 (units 1 and 2) and
  // fx_kanal_3 (FX3: the remix insert on fx/3, never the master); a test pins the equality. A stream (erz/<n>) is no core channel: fxZuweisung writes
  // its row erz/<n>/fx/<u> instead.
  static readonly FX_ZUWEISUNG_KANAL = [...pultContainerPfad, 'master'];
  static readonly FX3_ZUWEISUNG_KANAL = [...pultContainerPfad];
  kernWegInstanz: KernWeg | null = null;
  readonly einsCache = new Map<string, { eins: number; erster: number }>();

  // D1 S3 Auftrag 15 (Abnahme A0b, gemessen: jedes 409 von GET /deck/raster kam, bevor der Server /zustand/deck für das Deck hatte; die Uhr war da):
  // die Fassung eines geladenen Decks für die Raster-Anzeige. /e/geladen (stand.geladen) kommt vor dem ersten /zustand/deck; meldet /zustand/deck
  // noch das vorige Material, gilt das neue Laden. /zustand/deck derselben Fassung mit Status 0 heißt leer. null: kein Deck 1/2 oder nicht geladen.
  // Fix-Runde S3 R8: stand.geladen wurde nie nachgezogen; meldete /zustand/deck danach anderes Material, lieferte die Route die alte Fassung. Je Deck
  // merkt sich /e/geladen, was /zustand/deck bis dahin meldete (vorher). Ein /zustand/deck mit genau diesem vorigen Material, solange das neue nicht
  // bestätigt ist, ist der Wettlauf aus Auftrag 15 und ändert nichts. Bestätigt es das geladene, gilt das; meldet es ein anderes, wird stand.geladen
  // darauf nachgezogen (auch für das Wiedersenden nach /e/neustart), Status 0 heißt leer und leert stand.geladen.
  readonly kernHotcues: AB.KernHotcues = {};   // pads the core reports per deck (/e/hotcue), see areas/live/abschnitte.ts
  readonly geladenSeit: Record<string, { vorher: string | null; bestaetigt: boolean }> = {};
  static deckSchluessel(x: Record<string, unknown>): string { return `${String(x.material_id)}|${Number(x.basis_bpm)}|${Number(x.fassung)}`; }

  static readonly LOOP_LAENGEN = [1, 2, 4, 8, 16, 32, 64];   // beats; every length divides 64
  // Zuletzt an den Kern geschickter Deck-Loop je Deck (Quell-Beat des Starts, Länge), für „leeres Pad im Loop = Loop-Cue“.
  // Läuft das Deck, liegt der Start bei ab_beat: quell + (ab − beat) (Faktor 1 im Direktweg, wie sprungDelta).
  aktiverLoop: Record<string, { schluessel: string; start: number; laenge: number }> = {};
  // Loop aktiv: läuft darin (Status 3) oder scharf bei stehendem Deck (der Kern meldet dann beats_bis_ende null, Instanz i)
  static loopScharf(z: Record<string, unknown>): boolean {
    return Number(z.status) === 3 || (Number(z.status) >= 1 && z.beats_bis_ende === Infinity);   // Kern: im Loop INFINITY (deck.cpp)
  }
  vomPlatte: NeustartStand | null = null;
  kernSample: number | null = null;   // the sample position of the kern's last greeting: the file keeps it to tell another kern life
  planTimer: ReturnType<typeof setTimeout> | null = null;
  // W28 S7: the tempo of the studio survives a restart (letztes_tempo.json), see areas/live/tempo_state.ts
  readonly tempoStand = TS.neuerTempoStand(undefined);

  // Plan 2 (Spec E5): Andreas' Muster aus dem Feld. Geprüft und geschrieben NICHT hier, sondern von djk-muster in einem
  // Kindprozess mit denselben Rechten wie der Erzeuger (node --permission, nur lesen in djk und Strudel, schreiben nur im
  // Muster-Ordner) und 2 s Zeitlimit (Plan-Review M3: ein Muster schrieb sonst Dateien, s("bd*1000000") hielt den Server
  // 3,4 s an). Asynchron, damit Griffe und Strom währenddessen weiterlaufen. Fehler → 400 mit Zeile, nichts geschrieben.
  // --als-andreas: das Feld ist Andreas, der AUTO-Schalter gilt nur für Cypher.
  // Review F1: Muster nacheinander prüfen und schreiben, sonst gewinnt bei zwei schnellen PLAY das zuerst gesendete.
  musterKette: Promise<void> = Promise.resolve();
  // intern.versatz (live scene restore only, never from a request body): the phase offset in cycles, passed to djk-muster as --versatz
  // A2: per stream the switch bar of the running pattern (absolute bar, 1-based) = time zero of its .rein/.raus; a live scene stores it as `anker`
  musterAnkerTakt = new Map<number, number>();

  json(a: http.ServerResponse, code: number, daten: unknown): void { sendeJson(a, code, daten); }   // http/transport.ts

  koerper(q: http.IncomingMessage): Promise<Record<string, unknown>> { return leseKoerper(q); }   // http/transport.ts

  // Plan Hand D4: Quittungen je Befehls-id (Ring 200), damit eine Anfrage von Cypher ihr Ergebnis mitbekommt
  readonly quittungen = new Map<number, Felder[]>();
  kernKiGestoppt = false;
  handBremse = false; abbruchZahl = 0;   // abbruchZahl: raised by /abbruch and Stop Cypher (cypherSpurenAbbrechen); a ramp the page server drives itself for Cypher ends when it changed
  get kiGestoppt(): boolean { return this.kernKiGestoppt || this.handBremse; }
  // Andreas 2026-10-05 (Hommage-Take): ein fester Wert fiel 0,19 Beat in die eigene laufende Fahrt, der Kern lehnte ab.
  // Je Pfad das Ende von Cyphers letzter Fahrt; ein neuer Cypher-Teil beginnt frühestens dort. Andreas' Teile nie.
  // Je Pfad ALLE offenen Cypher-Teile (id, ab, dauer). Gelöscht bei Quittung 4/6/7/8, nach ihrem Ende (nächster Aufruf),
  // bei Stop Cypher, /abbruch und neuem Kern.
  readonly fahrtEnde = new Map<string, { id: number; ab: number; dauer: number; press?: number }[]>();   // press: the release of a held action, by its press id
  handRegeln: HandRegel[] = [bremsRegel(() => this.kiGestoppt), stufenRegel(), spielRegel(() => this.musikLaeuft()), eimerRegel()];
  readonly cypherQuittungen: Felder[] = [];   // die letzten 20 mit Quelle cypher, für /lage
  felderWacht: (() => void)[] = [];   // stop functions of the watchers on the host status files (stoppe)
  letzteTaktart = 4;
  letzteKernTaktart = 4;   // the meter last sent to the core (/k/taktart): the core counts 4 until told, and again after it restarts
  kernTaktartBekannt = false;   // the meter the core counts is known: told by this server, or learned from its first /takt (lerneKernTaktart); a new generation counts 4
  taktartVeroeffentlicht = false;
  // Strand 7 task 2.3: the live harmony lane; its file goes into every stream folder like the meter. The bars come from the master clock.
  /** the display name the plugin index gives a plugin identity ("<format>:<path>#<uid>"), null when it is not in the index; set where the index is built (areas/server/areas.ts) */
  pluginAnzeige: (kennung: string) => string | null = () => null;
  readonly harmonie = new LiveHarmonie({ ordner: () => ALLE_STROEME.map((st) => this.musterOrdner(st)),
    fehler: (ordner, e) => this.opt.log?.({ typ: 'harmonie_datei_fehler', ordner, text: e.message }) });
  // Spec regler-ueberall: the instrument of each stream decides which knob / CC each field of a pattern (cutoff, drive, k<n>, ...) drives. felder.json is written into every stream folder at server start, when a
  // graph is put on a channel (setzeGraphenGeladen), when the Surge host status changes (watchFile on wirt-bass/melodie.json) and at a pattern write.
  readonly felderDatei = new LiveFelder({ ordner: () => ALLE_STROEME.map((st) => ({ strom: st, ordner: this.musterOrdner(st) })),
    instrument: (st): StromInstrument => {
      const kanal = kanalVonStrom(st);
      const graph = kanal ? this.stand.graphen_geladen[kanal] : undefined;
      if (graph && findeGraph(graph)?.art === 'instrument') return { graph };
      const gruppe = st === 2 ? 'bass' : st === 3 ? 'melodie' : null;   // Surge host of the stream (the grand piano and every other host have no filter target)
      const w = gruppe ? (this.leseWirtMeldungen()[gruppe] as { plugin?: unknown; art?: unknown; klang?: unknown; cc_zuordnung?: unknown } | null) : null;
      const surge = w !== null && w !== undefined && (/surge/i.test(String(w.plugin ?? '')) || w.art === 'surge');
      if (!surge) return {};
      const lebt = leseLebt(this.musterOrdner(st));   // the MIDI target the generator of the stream announced (D5: the CC mapping holds on channel 1 only)
      return { surge: { klang: typeof w.klang === 'string' ? w.klang : null, cc_zuordnung: w.cc_zuordnung, ziel: typeof lebt?.ziel === 'string' ? lebt.ziel : null } };
    },
    bkRegler: bkReglerVon,
    surgeZeilen: () => leseSurgeZeilen(path.join(REPO, 'djk', 'hosts', 'carla', 'surge_cc.json')),   // strand H writes the file; until then the two measured rows (the default of LiveFelder)
    fehler: (ordner, e) => this.opt.log?.({ typ: 'felder_datei_fehler', ordner, text: e.message }) });
  // Rollslip task 12: the plugin latency the instrument hosts declare (wirt-<gruppe>.json) goes to the core per MIDI stream;
  // polled once a second (lebenslauf.ts), again after /e/neustart
  readonly latenzSender = new LatenzSender({ verbunden: () => this.kern.zustand === 'verbunden',
    ziel: (st) => { const z = leseLebt(this.musterOrdner(st))?.ziel; return typeof z === 'string' ? z : null; },
    host: (g) => this.leseWirtMeldungen()[g] as { bereit?: unknown; latenz_samples?: unknown } | null,
    sende: (ziel, samples) => {
      if (this.kern.zustand !== 'verbunden') return false;
      this.kern.sende('/k/latenz', { id: Number(++this.id), quelle: 'leitstand', ziel, samples });
      this.gesendet++;
      return true;
    } });
  // t_383b9499 (finding 5): the instrument graphs of the streams with the owner and the knob rows, kept next to neustart_stand.json but NOT removed by
  // djk-stop; the first kern of a started server that holds none of them gets them back (graphs_gedaechtnis.ts)
  readonly graphGedaechtnis: GraphenGedaechtnis = new GraphenGedaechtnis({
    datei: () => gedaechtnisDatei(this.hotcueOrdner()), kanaele: INSTRUMENT_KANAELE, geladen: () => this.stand.graphen_geladen, regler: () => this.stand.regler,
    besitzer: (kanal) => this.graphBesitzer[kanal], kernAntwort: () => this.graphenVomKernMs !== null, projektBereit: () => this.projektWieder,
    projektKanaele: () => (this.proj?.zugang.offen()?.projekt.baukasten ?? []).map((e) => bkDefVonId(e.id)?.kanal ?? ''),
    angefasst: (kanal) => this.angefasst.has(`graph:${kanal}`), kiGestoppt: () => this.kiGestoppt,
    setzeRegler: (liste) => this.kernWeg().setzeRegler(liste, 'andreas'),
    graphSetzen: (kanal, name, besitzer) => this.graphSetzen({ kanal, name, vorgaben: false }, besitzer, { wieder: true }),
    log: (z) => this.opt.log?.(z) });
  readonly kiste: KisteSchreiber;   // rollslip task 18: kiste.json (the working stock as a list), written at start and after every copy into the stock

  // Plan seq-fader-frei D6/D9: a place that becomes a SEQ deck may still hold a STOPPED track with its channel closed; that track would keep the
  // I3a lock on deck/N. Eject it from the deck player (/k/deck/entladen). Never a playing track, never with an open channel. True iff the unload was
  // sent. One unload per state of the deck: the guard holds until /zustand/deck shows another state (or 5 s have passed, a lost datagram).
  readonly seqEntladen = new Map<number, { schluessel: string; t: number; id: number }>();
  // Review: D9 covers a place that BECOMES a SEQ deck. The lazy path (spaet) repairs a state the page server did not see come about (a restart, the studio
  // of 2026-11-18); it never ejects a track that arrived while the page server was watching (a load of Andreas after the SEQ deck), and no path ejects a
  // track with a start planned by Andreas: /zustand/deck has no "start planned" status (it reads 1), the unload would cancel the start.
  readonly seqNachgeladen = new Set<number>();
  readonly weiterTrim = new WT.WeiterTrim();   // W26 E6b: the trim weiter wrote per container strip
  readonly startGeplant = new Map<number, number>();   // deck -> ab_beat of the last start sent by the page (any source)

  // Studio S6: laufende Automationsspuren (Name → Lauf) und die fahrbaren Surge-Parameter (surge_bereiche.json)
  readonly spuren = new Map<string, SpurLauf>();
  schwarm: SchwarmLauf | null = null;   // the pattern swarm (areas/live/schwarm.ts), at most one
  verhalten: VerhaltenStand = VH.leererStand();   // the channel behaviour layer (areas/live/verhalten.ts); settings persist while it is off
  readonly fahrbar: Set<string> = (() => {
    try { return new Set(Object.keys(JSON.parse(fs.readFileSync(REPO_PFADE.surgeBereiche, 'utf8')).parameter)); }
    catch { return new Set<string>(); }
  })();

  // In-flight wirt calls of a loop's pass per track name (see sendeDurchlauf); settled entries remove themselves
  readonly wirtImFlug = new Map<string, Promise<unknown>>();
  wirtFlug<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const p = fn();
    const eintrag = p.then(() => undefined, () => undefined);
    this.wirtImFlug.set(name, eintrag);
    void eintrag.then(() => { if (this.wirtImFlug.get(name) === eintrag) this.wirtImFlug.delete(name); });
    return p;
  }

  lage(): Record<string, unknown> {
    const u = this.kern.uhr as unknown as { beat: number; bpm: number } | null;
    const beat = u?.beat ?? 0, bestand = leseBestand(this.opt.bestand);
    const decks = OFFENE_DECKS.map((n) => {
      const z = this.stand.decks[String(n)] as Record<string, unknown> | undefined;
      // an empty deck still says whether its channel is closed: the hand loads only onto a deck that reads `offen: false` (tool weiter)
      const strip = stripOfPlace(pultPlaceNumbers.find((p) => playerOfPlace(p) === n) ?? 0);
      if (!z) return { deck: n, status: 0, offen: strip !== null && kanalOffen(this.stand.regler, strip) };
      const st = this.deckStand(n), e = bestand.find((x) => x.material_id === z.material_id);
      const l = st ? this.loopVon(st) : null;
      const rel = Number(z.quell_beat) - (st?.eins ?? 0);
      const hs = this.hoerscheinstelle.letzter(n);   // Ohr T10
      const ton = this.tonartQuelleVon(String(z.material_id), e ?? null);   // slice 2 (task 5): the store's key first
      return { deck: n, status: z.status, material_id: z.material_id, titel: e?.titel ?? '', camelot: ton.tonart, tonart_quelle: ton.quelle,
        basis_bpm: z.basis_bpm, faktor: z.faktor, hoerweg: z.hoerweg ?? null,   // Keylock 3b: 1 = Tonhöhe gehalten (Ring), 0 = Varispeed/direkt
        quell_beat: Math.round(Number(z.quell_beat) * 100) / 100, takt_im_track: rel < 0 ? null : Math.floor(rel / 4) + 1,
        beats_bis_ende: z.beats_bis_ende === Infinity ? null : z.beats_bis_ende, loop: l, offen: kanalOffen(this.stand.regler, pultContainerPfad[n - 1]),
        ...this.abschnittLage(n, st, z),
        hoerschein: hs ? { urteil: hs.urteil, gueltig_bis_takt: Math.floor(hs.gueltig_bis_beat / 4) + 1, gruende: hs.gruende } : null };
    });
    const bkVorgabe = new Map<string, BkVorgabe>();
    const regler: Record<string, number | null> = Object.fromEntries(Object.entries(this.stand.regler)
      .filter(([p, w]) => LAGE_KANALZUG.test(p) || (LAGE_PFL.test(p) && w >= 0.5) || /^(xfader|master\/pegel)$/.test(p) || (p in LAGE_ABWEICHEND && w !== LAGE_ABWEICHEND[p]) || (LAGE_SEND.test(p) && w !== -200) || (LAGE_FARBE.test(p) && w !== -1) || kompAbweichend(p, w) || bkAbweichend(p, w, this.stand.graphen_geladen, bkVorgabe) || werkzeugAbweichend(p, w) || kettenAbweichend(p, w, this.stand.graphen_geladen))   // erst abweichend von der Vorgabe sichtbar (K2: Kleber, Duck, Hall-Rückweg und -Send)ar
      .map(([p, w]) => [p, p === 'master/kleber' || p === 'color/param' || p.includes('/bk/') || p.endsWith('/mix') || WERKZEUG_PFAD.test(p) ? Math.round(w * 100) / 100 : Math.round(w * 10) / 10]));
    // Keylock 3b (Prüfung MINOR 4): der Knopf steht immer da, 1 an, 0 aus, null unbekannt (noch keine Meldung vom Kern; der Kern
    // schickt sie jedem neuen Abonnenten beim ersten /k/hallo)
    regler.keylock = typeof this.stand.regler.keylock === 'number' ? this.stand.regler.keylock : null;
    // CLOCK: the core reports the row `clock` only on a change (§5.7) and not in its hello, so a switch that was never touched is silent. The hello row of keylock
    // says the core has spoken; from then on a clock that was never reported stands at its default, off (a kern restart restores an on switch and reports it at once).
    // null only while no kern word of this generation is known.
    regler.clock = typeof this.stand.regler.clock === 'number' ? this.stand.regler.clock : (typeof this.stand.regler.keylock === 'number' ? 0 : null);
    const jetztMs = Date.now();   // 1.10 slice 4a: the stages that sent in the last 500 ms; a stage that stops sending (bypass, removed) simply falls out
    const insGr = Object.fromEntries(Object.entries(this.insGr).filter(([, g]) => jetztMs - g.t < INS_GR_FRIST_MS).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
      .map(([k, g]) => [k, Math.round(g.db * 10) / 10]));
    const proTakt = this.proTakt();
    return { uhr: { naechster_takt: Math.floor(this.abVon('takt') / proTakt) + 1, naechste_phrase_takt: Math.floor(this.abVon('phrase') / proTakt) + 1,
      beat: Math.round(beat * 100) / 100, takt: Math.floor(beat / proTakt) + 1, schlag: Math.floor(((beat % proTakt) + proTakt) % proTakt) + 1,
      bpm: u?.bpm ?? null, ...this.link.lage() }, ...(proTakt !== 4 ? { taktart: [proTakt, 4] } : {}), ki: { gestoppt: this.kiGestoppt }, ...(this.harmonie.lesen(this.harmonieTakte()) ? { harmonie: this.harmonie.lesen(this.harmonieTakte()) } : {}), decks, regler, fx: this.stand.fx,
      fx_routing: this.stand.fxRouting, fx_zuweisung: this.stand.fxZuweisung.map((z) => Object.keys(z).filter((k) => z[k])), plaetze: this.plaetzeLage(), ...this.inputsLage(), container:containerLage(this.proj.sitzung.lage.container), ...(Object.keys(insGr).length ? { ins_gr: insGr } : {}), ...(this.stand.kanalLimiter ? { kanal_limiter: { ...this.stand.kanalLimiter } } : {}), ...(this.stand.hallPool ? { hall_pool: { ...this.stand.hallPool } } : {}), ...(this.stand.spurPool ? { spur_pool: { ...this.stand.spurPool } } : {}), quittungen: this.cypherQuittungen.slice(-10), studio: this.studioLage(), ausgang: leseAusgang(this.opt.digitalout), drum_pattern: fs.existsSync(this.opt.drumWeights ?? drumWeights(REPO_PFADE.werkstatt)), note_pattern: fs.existsSync(this.opt.noteWeights ?? noteWeights(REPO_PFADE.werkstatt)) };
  }

  // Plan Hand D1: Quelle je Anfrage. Kopf x-djk-quelle: cypher → jeder Kern-Befehl dieser Anfrage (auch über await)
  // trägt cypher; sonst andreas. Befehle aus Kern-Ereignissen (Wiederherstellen) laufen außerhalb und bleiben andreas.
  readonly qs = new AsyncLocalStorage<string>();
  proj: ReturnType<typeof projBereich>;   // D1 S2: Bereich proj (Sitzung schliesst beim Stoppen)
  stems: ReturnType<typeof stemsBereich>;   // 1.13 Slice 6: Bereich proj-stems
  worte: WorteDienst;   // Befund 17: the one transcript run of the server, shared by vox, the cut routes and the wave markers
  vox: ReturnType<typeof voxBereich>;   // P3 vox: Bereich sampler-vox (a running transcript child is killed at stop)
  groove: ReturnType<typeof grooveBereich>;   // P3-ref: /analyse/referenz/groove and /kicks; a running one holds off CLEAN UP
  noten: ReturnType<typeof notenBereich>;   // note editor (slice 1, B2): Bereich proj-noten
  inhaltZugang: InhaltZugang;   // slice 2 (task 5): the content store's access layer, for the synchronous readers of the live side
  inhalt: ReturnType<typeof inhaltBereich>;   // content model slice 1 (task 6): Bereich inhalt (/inhalt/*, /proj/clip/:id/inhalt); .analyse is the job (task 9)
  notenRender: NotenRender;           // note editor (slice 1, B4): render cache and queue of the note edits
  tagsStopp: () => void = () => {};
  padStop: () => void = () => {};     // the XY pad puts back what it holds (areas/xy_pad)
  planHalt: (grund: 'stopp_cypher' | 'abbruch') => void = () => {};   // the visible plan stands still (areas/fahrplan)
  planNachNeustart: () => void = () => {};   // ... and takes back a block the stored tracks would still start
  gewissenRolle: (strom: number) => import('./areas/live/gewissen.ts').Rolle = () => 'figur';   // the role of a stream until the agent sets one (for the hint of a pattern write)
  gewissenSehen: (ausser: number | null) => void = () => {};   // set by the gewissen Bereich: the streams' pattern files as the counter of material age sees them
  aufnahme: ReturnType<typeof aufnahmeBereich>;   // 1.8: Bereich proj-aufnahme
  einsammler: Einsammler;   // A5
  quellen: Quellen;   // A4
  importDienst: ImportDienst;   // browser plan 1
  katalogJob: KatalogJob;   // browser plan 1: the catalogue build as a background job
  maschine?: MaschinenBereich;
  runArea?: RunArea;   // the run over all places (areas/live/run.ts)
  rack?: RackBereich;                      // the kits of the kit streams for the stored setups (areas/spur/szene.ts)
  history?: HistoryArea;   // play history (areas/history)
  setWatch?: import('./areas/live/set_watch_run.ts').SetWatchRun;   // the set watch (areas/live/set_watch*.ts)
  practice?: PracticeArea;   // practice room (areas/practice)
  ausgabe: ReturnType<typeof ausgabeBereich>;   // Paket S3: Bereich proj-ausgabe (schliesst beim Stoppen, Fix-Runde R7)
  readonly router = new Router();   // Plan d1-s1 Task 9: Bereiche melden hier ihre Routen (oberflaeche zuerst, dann proj)
  meldeBereich(b: Bereich): void { this.router.melde(b); }
  routen(): ReturnType<Router['liste']> { return this.router.liste(); }
  quelle(): string { return this.qs.getStore() ?? 'andreas'; }
  readonly wer = new AsyncLocalStorage<{ id: string; name: string; stufe: Stufe } | null>();   // the key of the request (agents only)
  readonly schluessel: HandSchluessel;
  streng(): boolean { return this.opt.hand?.streng ?? instanz() === ''; }
  readonly handLog: HandLog;
  readonly gesehenAufrufe = new Set<string>();

  strom(q: http.IncomingMessage, a: http.ServerResponse): void {
    a.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    a.write(`data: ${JSON.stringify({ a: 'stand', f: { ...this.stand, kern: this.kern.zustand, pruefmodus: this.pruefmodus, link: this.link.anzeige() } })}\n\n`);
    if (this.ansageZeile) a.write(`data: ${JSON.stringify({ a: 'ansage', f: this.ansageZeile })}\n\n`);   // demo overlay
    a.write(`data: ${JSON.stringify({ a: 'hand', f: this.handStand() })}\n\n`);
    const s8 = this.s8View();   // what the S8 screens show, without `pressed`: a window that connects only marks it
    if (s8) a.write(`data: ${JSON.stringify({ a: 's8', f: s8 })}\n\n`);
    this.stroeme.add(a);
    q.on('close', () => this.stroeme.delete(a));
  }

  // Eine Taste für den Leitstand (Plan M-1, Annahme-Weg): Andreas drückt „annehmen“ oder „verwerfen“ für Cyphers Vorschlag,
  // „stopp“/„freigabe“ für Cypher selbst. Der Kern meldet daraus dasselbe /e/taste wie eine Hardware-Taste (Scheibe 35, Zusatz),
  // der Leitstand nimmt an (Stufe 1: Vorschlag, nur so kommt er zur Wirkung). Nur die vier Namen; alles andere 400, nichts an den Kern.
  taste(d: Record<string, unknown>, a: http.ServerResponse): void {
    if (this.quelle() === 'cypher') return this.json(a, 403, { fehler: 'nur_hand' });
    const name = d.name;
    const riegel = !(this.opt.mutationen ?? []).includes('taste_riegel_aus');
    if (typeof name !== 'string' || (riegel && !TASTEN.includes(name))) {
      this.opt.log?.({ typ: 'abgelehnt', grund: 'unbekannte_taste', name });
      return this.json(a, 400, { fehler: 'unbekannte_taste', name });
    }
    if (this.pruefmodus === 'aus') {
      this.opt.log?.({ typ: 'abgelehnt', grund: 'pruefmodus_aus', name });
      return this.json(a, 409, { fehler: 'pruefmodus_aus', name, text: HAND_PRUEFMODUS_TEXT });
    }
    const felder = { pfad: `taste/${name}`, midi_roh: 1, sample: this.kern.uhr?.sample ?? 0 };
    this.kern.sende('/test/hand', felder);
    this.gesendet++;
    // Review Hand B2: im Kern löst die Hand-Taste nur „stopp“ aus (core_hand.cpp:91), die Freigabe braucht /k/ki/frei
    // (§4.7). Ohne das blieb Stop Cypher eine Einbahnstraße, auch über einen Kern-Neustart.
    if (name === 'freigabe') { this.kern.sende('/k/ki/frei', { id: Number(++this.id), quelle: 'andreas' }); this.gesendet++; }
    this.json(a, 200, { ok: true, gesendet: '/test/hand', felder });
  }

  kollektionLeser?: KollektionSpeicher;
  nmlTakeover?: NmlTakeover;   // the import of a collection.nml file (nml/takeover.ts)

  // `schutz=aus` hides protected rows, `vorrang=1` switches on the priority order; an empty value counts as absent
  static schutzAus(p: URLSearchParams): boolean {
    const v = p.get('schutz') ?? '';
    if (v !== '' && v !== 'aus') throw new KatalogFehler(400, 'schutz_ungueltig');
    return v === 'aus';
  }
  static vorrangAn(p: URLSearchParams): boolean {
    const v = p.get('vorrang') ?? '';
    if (v !== '' && v !== '1') throw new KatalogFehler(400, 'vorrang_ungueltig');
    return v === '1';
  }

  // Filter aus der URL (Task 2.2: Ordner, Facette; Task 3.1/4.2 erweitern)
  // Welche Filter ein Typ hat (wie public/browse.js FILTER_FUER). Ein anderer, gesetzter Filter ist ein 400, kein stilles Ignorieren.
  static readonly FILTER_JE_TYP: Record<string, string[]> = { track: ['camelot', 'bpm', 'energie'], loop: ['camelot', 'bpm'], oneshot: [], strudel: ['bpm'] };
  static filterPruefen(p: URLSearchParams, typ: string): void {
    const ok = Oberflaeche.FILTER_JE_TYP[typ] ?? [];
    for (const k of ['camelot', 'bpm', 'energie']) if ((p.get(k) ?? '') !== '' && !ok.includes(k)) throw new KatalogFehler(400, 'filter_nicht_anwendbar');
  }

  // Eine von einem Fremdprozess belegte Liste (409 liste_busy, lock.ts): bis zu 4 mal nach 25 ms asynchron wiederholen, nie blockieren
  async wiederhole<T>(f: () => T): Promise<T> {
    for (let i = 0; ; i++) {
      try { return f(); }
      catch (e) { if (!(e instanceof SammlungFehler) || e.fehler !== 'liste_busy' || i >= 4) throw e; await new Promise((ok) => setTimeout(ok, 25)); }
    }
  }

  pumpeTimer: NodeJS.Timeout | null = null;

  // Paket 2 Slice 5 (F07): Der Neustart-Zustand des Kerns trägt Decks und Regler, aber keine Loop-Boxen und keine
  // FX-Einheiten. Der Server merkt sie VOR dem Leeren (B15) und schickt sie 500 ms später erneut, jedes Stück mit der
  // Quelle der letzten Ladung bzw. Einstellung (B12). Bei Stop Cypher bleibt alles von Cypher weg (B12). Höchstens eine
  // Wiederherstellung je 30 s (B13): eine Absturzschleife soll nicht jedes Mal Ton in einen Kern pumpen, der gleich wieder fällt.
  // Kanban t_e998388c: the kern keeps no Baukasten graph either. Source of the last load per channel; the graphs go into the same plan as boxes and FX.
  readonly graphBesitzer: Record<string, string> = {};
  readonly angefasst = new Set<string>();   // seit dem letzten Plan neu gesetzt: fx:E, graph:K
  letzteBoxFxWieder = 0;
  static readonly BOX_FX_SPERRE_MS = 30_000;
  // per deck: length taps waiting for the core's answer
  loopLaengeTasten?: Record<string, { sicher: number; tippen: number; offen: number; kette: Promise<void> }>;
  offenerPlanFaellig = 0;   // epoch ms the waiting plan is due
  // The snapshot of a first contact with a higher generation, until /k/willkommen AND /e/neustart of that generation said their samples
  planWartet: { generation: number; plan: Wiederplan | null; willkommen?: number; neustart?: number } | null = null;
  wiederTimer: ReturnType<typeof setTimeout> | null = null;   // the restore 500 ms after an accepted restart (cleared by stoppe)
  offenerPlan: Wiederplan | null = null;   // t_7f487235: plan held back by the guard
  offenerPlanTimer: ReturnType<typeof setTimeout> | null = null;
}

// Methods of Oberflaeche: per area module the names of its `this: Oberflaeche` functions, installed on the prototype below.
// The interface merge keeps the typing of this.<name>.
const BEREICHE = { ST, SL, SW: { ...SW, ...SK }, VH, SZ, KL, SC, DK, SH, AB, GF, CH, NS, TS, SD, RS, RG, WI, WT, LW, LB, AN, KX };
const METHODEN = {
  ST: [
    'katalogEintrag', 'katalogFehler', 'klaengeKarte', 'klaengeSuche', 'kollektionSpeicher', 'laden', 'mediathekFehler', 'mediathekSuche',
    'musterSpeichern', 'postenTyp', 'pumpe', 'reihe', 'sammlungAnsicht', 'sammlungRoute', 'stoebern', 'stoebernBaum', 'stoebernDetail',
    'stoebernFilter', 'stoebernMuster', 'stoebernMusterBaum', 'stoebernQuellen', 'stoebernTreffer', 'vorbereiten', 'vorbereitenStand',
    'vorhoerenAus'
  ],
  SL: [
    'aktionPasst', 'bogenInfo', 'bogenStart', 'cypherSpurenAbbrechen', 'innenAntwort', 'musterTimer', 'spurAbbrechen', 'spurAbgelehnt',
    'spurAendern', 'spurListe', 'spurMuster', 'spurStart', 'spurStopp', 'spurenAufraeumen', 'spurenLaden', 'spurenSichern'
  ],
  SW: ['schwarmAntwort', 'schwarmKnopf', 'schwarmKnopfAntwort', 'schwarmKnopfGreife', 'schwarmKnopfLage', 'schwarmLage', 'schwarmLaden', 'schwarmSichern', 'schwarmStopp'],
  VH: ['verhaltenAntwort', 'verhaltenGreife', 'verhaltenLage', 'verhaltenLaden', 'verhaltenRolle', 'verhaltenSetze', 'verhaltenSichern', 'verhaltenStopp'],
  SZ: ['aufbau', 'aufbauLaden', 'szene', 'szeneAnkerTakt', 'szeneFxLaden', 'szeneLaden', 'szenePlan', 'szeneSammeln'],
  KL: ['klang', 'klangSperre', 'reglerNamen'],
  SC: [
    'schleifeBeenden', 'schleifeUebernimm', 'schleifeUeberspringen', 'schleifenHandgriff', 'schleifenInfo', 'schleifenSperre', 'schleifenTakt',
    'schleifenWaechter', 'sendeDurchlauf'
  ],
  DK: [
    'aktiveLoopsDatei', 'deckAb', 'deckHotcue', 'deckLoop', 'deckLoopAusschnitt', 'deckLoopSichern', 'deckPatternInput', 'deckRoll', 'deckScrub', 'deckSlip', 'deckSlipAus',
    'deckSprung', 'deckStand', 'deckStartStopp', 'deckTeil', 'hotcueOrdner', 'hotcuesAus', 'hotcuesErbeVon', 'hotcuesWieder', 'ladeAktiveLoops',
    'loopStartFrame', 'loopVon', 'masterTonart', 'merkeLoop', 'moduleHerkunft', 'rasterAus', 'rasterFassung', 'setzeAktivenLoop', 'sichereAktiveLoops',
    'tonartQuelleVon', 'tonartVon', 'vergissSlip', 'zeitRaster', 'zieheGeladenNach'
  ],
  SH: ['schussSchneiden', 'schussSpielen'],
  AB: ['abschnittLage', 'deckAbschnitteAus', 'deckCuesUebernehmen'],
  GF: [
    'bkInsertVonStrom', 'fragGraphen', 'fx', 'fxCypherAuslaufen', 'fxKanalMoeglich', 'fxRiegel', 'fxRoutingSenden', 'fxVon', 'fxZuweisung', 'graphAlsInsert',
    'graphLaden', 'graphPlaetze', 'graphPlatzSetzen', 'graphSetzen', 'kernWeg', 'merkeGraph', 'schiebeVorgaben', 'setzeGraphenGeladen',
    'stromSpurDa'
  ],
  CH: ['buildFromKern', 'buildLoaded', 'buildSync', 'chainGet', 'chainLatenzAndere', 'chainOverload', 'chainReport', 'chainSet', 'chainView', 'chainViews'],
  NS: [
    'boxFxPlanen', 'boxFxSchnappschuss', 'boxFxWieder', 'graphWieder', 'ladeNeustartStand', 'leseOffenesProjektDatei', 'merkeNeustartStand',
    'merkeOffenesProjekt', 'neustartStandDatei', 'offenesProjektDatei', 'planFuerPlatte', 'planNachholen', 'planWartetFuehren',
    'projektWiederOeffnen', 'sichereNeustartStand', 'sichereNeustartStandSofort', 'uebernehmeNeustartStand'
  ],
  TS: ['ladeTempoStand', 'merkeTempo', 'tempoDatei', 'tempoGesendet', 'tempoQuittung', 'tempoSenden', 'tempoWort'],
  SD: ['katalogFuerDeck', 'loopAusKatalog', 'loopAusKatalogName', 'sorgeFuerStromSpur', 'stromVonZielOffen', 'strudel', 'strudelEins'],
  RS: [
    'analyseLiveAus', 'analysePegelAus', 'deckRaster', 'deckRasterFix', 'deckRasterSet', 'einsDerFassung', 'einsZurueck', 'hoerenAus',
    'hoerscheinTakt', 'huellenPfad', 'ohrTakteAus', 'osziAus', 'rasterErbeVon', 'rasterGespeichert', 'rasterOrdner', 'rasterSenden',
    'rasterWert', 'rasterWieder'
  ],
  RG: [
    'abVon', 'aliasInsert', 'graphArt', 'harmonieTakte', 'kernPfadVon', 'lerneKernTaktart', 'meldeTaktart', 'meldeTaktartAnKern',
    'merkeNachgeladen', 'merkeQuittung', 'proTakt', 'rampePflicht', 'regler', 'seqDeckAufraeumen', 'seqPlaetzeOffen', 'seqRampeLaeuft',
    'spurAliasFehler', 'startSteht', 'warteBisAb', 'warteQuittung'
  ],
  WI: [
    'handStand', 'inputsLage', 'klangZeuge', 'klingt', 'leseWirtMeldungen', 'wirtPlugin', 'musikLaeuft', 'nachKiWechsel', 'plaetzeLage', 'plaetzeSetzen', 'planVon', 'pruefmodusAusKonfig',
    'setzeHandBremse', 'setzeKiGestoppt', 'setzePruefmodus', 'spektrum', 'studioLage', 'wirtBasis', 'wirtFlugAbwarten', 'wirtSock'
  ],
  WT: ['trimMerken', 'weiterTrimZurueck', 'gainForNewContent'],
  LW: ['datei', 'fassungAus', 'kanalFaehrt', 'kanalGeoeffnet', 'loop', 'loopKit', 'loopOrdner', 'loopRec', 'tempo', 'welleAus'],
  LB: ['nurAndreasLoopback', 'raeumeFassungen', 'routenHand', 'routenKopplung', 'starteTablet'],
  AN: ['anfrage', 'anfrageInnen', 'anschlussAus', 'griff', 'neuerAufruf', 'routenOberflaeche'],
  KX: ['bereichKontext'],
} as const;
type Bereichsmethoden<K extends keyof typeof METHODEN> = {
  [N in (typeof METHODEN)[K][number]]: N extends keyof (typeof BEREICHE)[K] ? (typeof BEREICHE)[K][N] : never;
};
export interface Oberflaeche extends
  Bereichsmethoden<'ST'>, Bereichsmethoden<'SL'>, Bereichsmethoden<'SW'>, Bereichsmethoden<'VH'>, Bereichsmethoden<'SZ'>, Bereichsmethoden<'KL'>, Bereichsmethoden<'SC'>,
  Bereichsmethoden<'DK'>, Bereichsmethoden<'SH'>, Bereichsmethoden<'AB'>, Bereichsmethoden<'GF'>, Bereichsmethoden<'CH'>, Bereichsmethoden<'NS'>, Bereichsmethoden<'TS'>,
  Bereichsmethoden<'SD'>, Bereichsmethoden<'RS'>, Bereichsmethoden<'RG'>, Bereichsmethoden<'WI'>, Bereichsmethoden<'WT'>,
  Bereichsmethoden<'LW'>, Bereichsmethoden<'LB'>, Bereichsmethoden<'AN'>, Bereichsmethoden<'KX'>, Bereichsmethoden<'CH'> {}
for (const kuerzel of Object.keys(METHODEN) as (keyof typeof METHODEN)[]) {
  for (const n of METHODEN[kuerzel]) {
    const f = (BEREICHE[kuerzel] as Record<string, unknown>)[n];
    if (typeof f !== 'function' || Object.hasOwn(Oberflaeche.prototype, n)) throw new Error(`Oberflaeche: ${kuerzel}.${n} missing or twice`);
    Object.defineProperty(Oberflaeche.prototype, n, { value: f, writable: true, configurable: true, enumerable: false });
  }
}

async function main(): Promise<void> {
  const { values: v } = parseArgs({ options: {
    port: { type: 'string' }, 'kern-port': { type: 'string' }, 'abo-port': { type: 'string' },
    'leitstand-ws': { type: 'string' }, 'link-port': { type: 'string' }, bestand: { type: 'string' }, arbeitsbestand: { type: 'string' }, log: { type: 'string' },
    'kern-pruefmodus': { type: 'string' }, 'ziel-kurve': { type: 'string' }, loops: { type: 'string' }, mediathek: { type: 'string' }, analyse: { type: 'string' }, korrekturen: { type: 'string' }, python: { type: 'string' }, katalog: { type: 'string' }, sammlungen: { type: 'string' }, 'welle-cache': { type: 'string' }, 'muster-ordner': { type: 'string' }, 'muster-bibliothek': { type: 'string' }, 'muster-sets': { type: 'string' }, kit: { type: 'string' }, digitalout: { type: 'string' },
    'proj-wurzel': { type: 'string' }, 'arr-ordner': { type: 'string' }, tempo: { type: 'string' },   // D1 S3 (Auftrag 14 e): Proben gegen den echten Server mit eigenen Ordnern
  } });
  const zk = v['ziel-kurve'];
  if (zk !== undefined && !ZIEL_KURVEN.includes(zk)) throw new Error(`--ziel-kurve ${zk}: erlaubt sind ${ZIEL_KURVEN.join(' oder ')}`);
  const pm = v['kern-pruefmodus'];
  if (pm !== undefined && pm !== 'an' && pm !== 'aus') throw new Error(`--kern-pruefmodus ${pm}: erlaubt sind an oder aus`);
  const tempo = v.tempo === undefined ? undefined : Number(v.tempo);
  if (tempo !== undefined && !(tempo >= 60 && tempo <= 200)) throw new Error(`--tempo ${v.tempo}: erlaubt sind 60 bis 200`);
  if (instanz() === '') heimPruefen();   // the page server started alone refuses an unmarked CYPHERDJ_HEIM at once, as djk-umzug does (a test instance keeps its shm folders)
  const vorgabe = ports();   // wirft bei ungültiger CYPHERDJ_INSTANZ (Startfehler, Exit 2), wie zuvor versatz()
  const logDatei = v.log ? fs.openSync(v.log, 'a') : null;
  const o = new Oberflaeche({
    port: v.port ? Number(v.port) : vorgabe.port,
    kernPort: v['kern-port'] ? Number(v['kern-port']) : vorgabe.kernPort,
    aboPort: v['abo-port'] ? Number(v['abo-port']) : vorgabe.aboPort,
    leitstandWs: v['leitstand-ws'] ? Number(v['leitstand-ws']) : vorgabe.leitstandWs,
    linkPort: v['link-port'] ? Number(v['link-port']) : vorgabe.linkPort,
    bestand: v.bestand ?? ablageOrdner('bestand'),
    arbeitsbestand: v.arbeitsbestand ?? arbeitsbestandVorgabe(instanz()),
    mutationen: (process.env.OBERFLAECHE_MUTATION ?? '').split(',').filter(Boolean),
    kernPruefmodus: pm === undefined ? null : pm === 'an',
    ...(tempo !== undefined ? { tempo } : {}),
    zielKurve: zk,
    loops: v.loops,
    digitalout: v.digitalout,
    mediathek: v.mediathek,
    analyse: v.analyse,
    korrekturen: v.korrekturen,
    python: v.python,
    katalog: v.katalog,
    sammlungen: v.sammlungen,
    welleCache: v['welle-cache'],
    musterOrdner: v['muster-ordner'], musterBibliothek: v['muster-bibliothek'], musterSets: v['muster-sets'],   // Proben mit eigener Ablage (S2b)
    kit: v.kit,   // Basis-Kit des Drums-Erzeugers (djk-start --strudel-kit): sonst zählt loop_klang freie Noten gegen battery
    // Bereich proj: Projektwurzel und Arbeitsordner (Vorgaben der Instanz, wenn nicht übergeben); ein übergebener Arbeitsordner bringt seine
    // eigene Zählerdatei <arbeitsordner>.zaehler mit (Spec 6.31)
    proj: { ...(v['proj-wurzel'] ? { wurzel: v['proj-wurzel'] } : {}), ...(v['arr-ordner'] ? { arbeitsordner: v['arr-ordner'] } : {}) },
    log: (z) => { if (logDatei !== null) fs.writeSync(logDatei, JSON.stringify({ t: Date.now(), ...z }) + '\n'); },
  });
  await o.starte();
  process.stdout.write(`oberflaeche: http://127.0.0.1:${o.opt.port}/ kern ${o.opt.kernPort} abo ${o.opt.aboPort} ` +
    `leitstand ws ${o.opt.leitstandWs} bestand ${o.opt.bestand} arbeitsbestand ${o.opt.arbeitsbestand} loops ${o.opt.loops ?? loopOrdnerVorgabe(instanz())} kern-pruefmodus ${o.pruefmodus} welle-cache ${o.opt.welleCache ?? welleCacheVorgabe(instanz())}\n`);
  const ende = async (): Promise<void> => { await o.stoppe(); process.exit(0); };
  process.on('SIGTERM', () => void ende());
  process.on('SIGINT', () => void ende());
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: Error) => { process.stderr.write(`oberflaeche: Startfehler: ${e.message}\n`); process.exit(2); });
}
