// The wiring of the areas (Bereiche) in the constructor of Oberflaeche: everything the constructor does after the kern, router and hand objects stand.
// Moved unchanged out of the constructor (pure move); it runs at the same place, with the same locals handed in.
import crypto from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { alsFloat32, TransientenLager } from '../../project/transients.ts';
import { KernWeg, quittungOk } from '../proj/core_path.ts';
import { type Bereich } from '../../http/router.ts';
import { projBereich } from '../proj/area.ts';
import { geraeteBereich } from '../devices/area.ts';
import { lernenBereich } from '../learn/area.ts';
import { controllerBereich } from '../controller/sequences.ts';
import { rackNotenVon } from '../controller/rack_notes.ts';
import { fokusDatei } from '../controller/fokus_store.ts';
import { pultBereich } from '../controller/pult_production.ts';
import { s8ViewArea } from '../controller/s8_view.ts';
import { neuerTastenArm } from '../controller/tasten.ts';
import { lernzieleBereich } from '../lernziele/area.ts';
import { deskArea, type DeskArea } from '../desk/area.ts';
import { SnapArea, type Source } from '../snap_back/area.ts';
import { snapAccess } from '../snap_back/access.ts';
import { hostlernenBereich } from '../hostlernen/area.ts';
import { HostSpeicher } from '../hostlernen/store.ts';
import { registerBereich, aktivesPult } from '../controller/register.ts';
import { PultKarte } from '../controller/pult_map.ts';
import { presetInhaltVon, presetsBereich } from '../../presets/area.ts'; import { STARTER_WAVS } from '../../presets/effect_breed.ts';
import { PresetSpeicher } from '../../presets/store.ts';
import { restoreKlang } from '../../presets/surge_state.ts'; import { eigeneOrdner } from '../proj/surge_patches.ts';
import { PresetVorhoerer } from '../../presets/prelisten.ts'; import { laufOrdner, lautsprecherVorhoeren } from '../../hoerbank_output.ts';
import { kollektionenBereich } from '../../collections/area.ts';
import { nmlBereich, bringToLoadedDecks } from '../nml/area.ts';
import { NmlTakeover } from '../../nml/takeover.ts';
import { tagsBereich } from '../../tags/area.ts';
import { tagsHook } from '../../tags/hook.ts';
import { rangVon } from '../../collections/feste.ts';
import { sucheBereich } from '../suche/area.ts';
import { baueQuellen } from '../../suche.ts';
import { listeInstrumente, zeileVon as instrumentZeile } from '../../sampler/instrument.ts';
import { listeSchnitte, liesSchnitt } from '../../sampler/schnitt.ts';
import { ausgabeBereich } from '../proj/output.ts';
import { aufnahmeBereich } from '../proj/recording.ts';
import { versionenBereich } from '../proj/versionen.ts';
import { rettungBereich, starteRettung, gerettetListe as gerettetListeVon } from '../proj/recording_rettung.ts';
import { stemsBereich } from '../proj/stems.ts';
import { notenBereich } from '../proj/notes.ts';
import { fahrplanBereich } from '../fahrplan/area.ts';
import { fahrplanZugang } from '../fahrplan/access.ts';
import { inhaltBereich } from '../inhalt/area.ts';
import { InhaltAblage } from '../../inhalt/storage.ts';
import { InhaltZugang } from '../../inhalt/access.ts';
import { onsetsSekunden } from '../../inhalt/leser.ts';
import type { Umschlag } from '../../inhalt/envelope.ts';
import { InhaltAnalyseLauf } from '../../inhalt/analysis.ts';
import { grooveBereich, type GrooveOptionen } from '../proj/reference_groove.ts';
import { NotenRender } from '../proj/notes_render.ts';
import { speichereModul, modulBasis } from '../../project/module_storage.ts';
import { bibliothekBereich } from '../live/library.ts';
import { projektWurzelVorgabe, Projekte } from '../../project/storage.ts';
import { echteQuellen, liesProjektDatei } from '../../tags/bezuege.ts';
import { samplerBereich, schnittKurz } from '../sampler/area.ts';
import { legeKitAusAudio } from '../../sampler/kit.ts';
import { wavKopf } from '../../project/recording.ts';
import { samplerKitBereich } from '../sampler/kit_routes.ts';
import { scheibenSpurBereich } from '../sampler/scheiben_track_routes.ts';
import { voxBereich } from '../sampler/vox_routes.ts';
import { WorteDienst } from '../../sampler/worte_dienst.ts';
import { portabelBereich } from '../proj/portabel_routes.ts';
import { kitsBereich } from '../kits/area.ts';
import { rackBereich } from '../rack/area.ts';
import { rackAufnahmeBereich } from '../live/rack_recording.ts';
import { baueZustand } from '../rack/state.ts';
import { liesZiel } from '../rack/target.ts';
import { loopRecStart } from '../live/loop_wave.ts';
import { GrabArea } from '../live/grab.ts';
import { setHandHolds, takeAgentHold } from '../live/controls.ts';
import { xyPadBereich } from '../xy_pad/area.ts';
import { xyPadZugang } from '../xy_pad/access.ts';
import { HandRows } from '../../hand_rows.ts';
import { zugangsZugriff } from '../rack/project_zugriff.ts';
import { waveBereich } from '../wave/routes.ts';
import { mitschnittBereich, mitschnittLaeuft } from '../mitschnitt/area.ts';
import { setBuchBereich } from '../mitschnitt/set_buch.ts';
import { setProjektBereich } from '../mitschnitt/set_project_route.ts';
import { LIVE_SLUG } from '../proj/session_helpers.ts';
import { baueSetBuch } from '../mitschnitt/set_buch_server.ts';
import { cdjBereich } from '../cdj/area.ts';
import { cdjQuellenFabrik } from '../cdj/sources.ts';
import { registerOrdner as cdjRegisterOrdner } from '../../../cdj/assignment.ts';
import { sendungBereich } from '../sendung/area.ts';
import { stageArea } from '../stage/area.ts';
import { konfigOrdner, shmSendung } from '../../../sendung/paths_sendung.ts';
import { liveBereich } from '../live/export.ts';
import { deckStemsBereich, StemJobs, stemsJobCommand } from '../live/deck_stems.ts';
import { versionSwapped } from '../live/deck.ts';
import { inArbeitsbestand } from '../../working_inventory.ts';
import { loopdeckBereich } from '../live/loopdeck.ts';
import { historyBereich } from '../history/area.ts';
import type { StudioView } from '../history/audible.ts';
import { practiceBereich, type PracticeArea } from '../practice/area.ts';
import { riserBereich } from '../riser/area.ts';
import { maschinenBereich } from '../live/machine.ts';
import { cueKopie } from '../live/machine_sichern.ts';
import type { MLauf } from '../live/machine_run.ts';
import { CueBereich } from '../cue/area.ts';
import { CueCache } from '../cue/render.ts';
import { cueCacheVorgabe } from '../../paths.ts';
import { DrumPatternArea, drumWeights, noteWeights } from '../live/drum_pattern.ts';
import { STANDARD_KIT } from '../../sampler/bar_kits.ts';
import { LifeArea } from '../live/machine_life.ts';
import { machineHand, plannedReplaced } from '../spur/machine_moves.ts';
import { sessionBereich } from '../live/session.ts';
import { loopsetsBereich } from '../live/loopsets.ts';
import { bewegungBereich } from '../live/bewegung.ts';
import { runBereich } from '../live/run_host.ts';
import { gewissenBereich, standardRolle } from '../live/gewissen.ts';
import { SetWatchRun } from '../live/set_watch_run.ts';
import { setWatchStudio } from '../live/set_watch_studio.ts';
import { leseMusterStand, leseLebt } from '../../../generator/src/pattern_state.mjs';
import { ALLE_STROEME, STROM_KANAL, istBkStrom, stromVonKanal } from '../../../contract/streams.ts';
import { renderPegelMesser } from '../live/level.ts';
import { LivePlugin } from '../live/plugin_live.ts';
import { sockAnfrage, hostSpec } from '../../plugins/hostverwaltung.ts';
import { pluginsBereich } from '../plugins/area.ts';
import { PluginIndex } from '../../plugins/index.ts';
import { leseLoops } from '../../loops.ts';
import { REPO, REPO_PFADE, instanz, shmOrdner, kitsOrdnerVorgabe, loopOrdnerVorgabe, analyseVorgabe, importeOrdnerVorgabe, mitschnittOrdnerVorgabe, setmitschnittProgramm, notenProgramm, katalogUmgebung, vorhoerCacheVorgabe } from '../../paths.ts';
import { gmNotenVon } from '../proj/gm_kit.ts';
import { WerkstattAnalyse } from '../proj/analysis.ts';
import { kanalOffen } from '../../hand_operation.ts';
import { Katalog, katalogVorgabe } from '../../catalog.ts';
import { Quellen } from '../../sources.ts';
import { quellenBereich } from '../quellen/area.ts';
import { importeBereich } from '../importe/area.ts';
import { einstellungenBereich } from '../einstellungen/area.ts';
import { senkenBereich, senkenLesen, headphoneValues } from '../einstellungen/sinks.ts';
import { erststartBereich } from '../einstellungen/erststart.ts';
import { ErststartDienst, echterErststartLauf, heimAnzeige, werkzeugUmwelt, erststartDateiFuer, umgebungsDateiVorgabe } from '../../einstellungen/erststart.ts';
import { EinstellungenDienst, echteAusfuehrung } from '../../einstellungen/dienst.ts';
import { ladeRegister } from '../../einstellungen/register.ts';
import { BausteinDienst, ladeBausteine } from '../../einstellungen/blocks.ts';
import { bausteineBereich } from '../einstellungen/blocks_routes.ts';
import { bibliothekBereich as katalogBereich } from '../bibliothek/area.ts';
import { KatalogJob, katalogNachImport } from '../../catalog_job.ts';
import { OrdnerEinlesen, auftragPerCli, fremdBauFuer } from '../../ordner_einlesen.ts';
import { festerPfad } from '../../paths.ts';
import { ImportDienst, erlaubteWurzeln } from '../../importe.ts';
import { ImportRegister } from '../proj/import_register.ts';
import { Einsammler } from '../../project/einsammeln.ts';
import { baueNachExport } from '../../project/exporte.ts';
import { einsammelnBereich } from '../proj/einsammeln.ts';
import { dateienBereich } from '../proj/files.ts';
import { mediathekVorgabe } from '../../media_library.ts';
import { listeGraphen, graphenOrdner } from '../../graphs.ts';
import { withJobPython } from '../../workshop.ts';
import { modulBasisVon, leseBestand } from '../../server_kopf.ts';
import type { Projekt } from '../../project/model.ts';
import { vorbereitungBereich, systemdEinheiten, auftragPerPython, pflegePerPython, masterMesser } from '../vorbereitung/area.ts';
import { vorbereitungOrdnerVorgabe } from '../../paths.ts';
import { geraeteDatei } from '../../paths.ts';
import { GeraeteSpeicher } from '../devices/store.ts';
import { hardwareNames, inputResolver } from '../devices/place_input.ts';
import { instrumentBereich, type InstrumentArea } from '../live/instrument.ts';
import { masterOfStart, voicePairs } from '../devices/setup.ts';

// the input pair of the voice player in the instance's kern.toml: a new device never takes it
function voicePairsOf(inst: string): number[] {
  try { return voicePairs(fs.readFileSync(path.join(os.homedir(), '.config', `cypherdj${inst ? `-${inst}` : ''}`, 'kern.toml'), 'utf8')); }
  catch { return []; }   // no file: no voice player
}
// the sink the studio of this instance plays on (its start state); null: not started by djk-start
function masterSinkOf(inst: string): string | null {
  try { return masterOfStart(fs.readFileSync(path.join(laufOrdner(inst), 'start.env'), 'utf8')); }
  catch { return null; }
}

// midi.versatz_samples of the device file, read at most every 2 s (the recording of a pass asks once per note); a missing or broken file is 0
function geraeteVersatzLeser(pfad?: string): () => number {
  const speicher = new GeraeteSpeicher(pfad ?? geraeteDatei());
  let wert = 0, bis = 0;
  return () => {
    const jetzt = Date.now();
    if (jetzt < bis) return wert;
    bis = jetzt + 2000;
    try { wert = speicher.lies().midi.versatz_samples ?? 0; } catch { wert = 0; }
    return wert;
  };
}
import { K as OHR_K } from '../../ear.ts';
import type { Oberflaeche } from '../../server.ts';
import type { ServerOptionen } from '../../server_kopf.ts';

export function verdrahteBereiche(this: Oberflaeche, opt: ServerOptionen, python: string, inst: string): void {
  const jobs = this.jobPython;
  const inputsOfFile = inputResolver(opt.geraete?.konfigPfad ?? geraeteDatei(), (z) => opt.log?.(z));
  let instrument: InstrumentArea | null = null;   // built right after proj; the resolver of the session asks it for the run state
  // D1 S2 (Spec 3.4): Audio-Quellen über denselben Katalog wie der Browser. Spec 6.30: die Meldung bleibt zweizeilig (erst this.proj, dann melden),
  // weil stoppe() den Bereich braucht; S3 zieht seinen Anker auf diese zwei Zeilen nach.
  // Slice 3a: die Analyse-Ablage (Karten) und der Auftragsgeber der Analyse auf Abruf. Betrieb: Vorgabe $CYPHERDJ_ANALYSE bzw. ~/werkstatt/cypher-dj-analyse; eine
  // Prüfinstanz (a..i) hat keine Vorgabe und liest/schreibt die Ablage nur mit ausdrücklichem --analyse (sie berührt nie die echte).
  // A5: removable sources are collected into the project in the background, never while the transport runs or a deck plays
  this.quellen = new Quellen({ python, cwd: path.join(REPO, 'djk'), erreichbar: this.erreichbar, env: opt.samplerOrdner ? { CYPHERDJ_SAMPLER: opt.samplerOrdner } : undefined });
  let ordnerEinlesen: OrdnerEinlesen | undefined;   // library plan task 3: made below, once the katalog job exists
  this.router.melde(quellenBereich(this.bereichKontext(), this.quellen, () => ordnerEinlesen));   // A4: /quellen
  // browser plan 1: raw file import into the storage kind importe (or the open project's audio folder)
  // plan 7 task 12: the tags hook runs after the last good build, on the catalogue the tags area serves; a test instance only on its own /dev/shm catalogue
  const hookKatalog = opt.katalog ?? katalogVorgabe(opt.mediathek ?? mediathekVorgabe());
  const hookErlaubt = instanz() === '' || path.resolve(hookKatalog).startsWith(`/dev/shm/cypherdj-${instanz()}/`);
  const katalogEnv = katalogUmgebung(instanz(), opt.samplerOrdner ? { CYPHERDJ_SAMPLER: opt.samplerOrdner } : undefined);
  const hookEnv = { ...(katalogEnv ?? {}), ...(opt.katalog ? { CYPHERDJ_KATALOG: opt.katalog } : {}) };
  const nachLetztemBau = hookErlaubt ? tagsHook({ python, cwd: path.join(REPO, 'djk'), env: hookEnv, katalog: hookKatalog,
    tags: opt.tags?.tags?.pfad ?? path.join(path.dirname(hookKatalog), 'tags.sqlite'), log: (z) => opt.log?.(z) }) : undefined;
  // The live catalogue is built by cypher-mediathek (`mediathek-katalog.timer`), which the bibliothek builder refuses as foreign: an import then scans the
  // importe root with that project (its venv) instead. Only the studio itself (never a test instance) and only when the checkout is there.
  const mediathekProjekt = (process.env.CYPHERDJ_MEDIATHEK_PROJEKT ?? '') || path.join(os.homedir(), 'projects', 'cypher-mediathek');
  // A test instance builds too when its library file lies in its own /dev/shm folder (library plan task 2: the scan after adding a folder).
  const fremdBau = fremdBauFuer({ inst, projekt: mediathekProjekt, db: opt.mediathek ?? mediathekVorgabe(),
    wurzel: () => importeOrdnerVorgabe(), quellen: () => festerPfad('quellen') });
  this.katalogJob = new KatalogJob({ python, cwd: path.join(REPO, 'djk'), env: katalogEnv, importeOrdner: () => importeOrdnerVorgabe(), ...(nachLetztemBau ? { nachLetztemBau } : {}),
    ...(fremdBau ? { fremdBau } : {}), log: (z) => opt.log?.(z) });
  // Without the checkout (a package install) the folder is read by the studio's own builder into the catalogue the page lists.
  const eigen = fremdBau ? {} : { eigen: { bauen: () => this.katalogJob.baue(), katalog: () => hookKatalog } };
  ordnerEinlesen = new OrdnerEinlesen({ quellen: this.quellen, job: this.katalogJob, db: () => opt.mediathek ?? mediathekVorgabe(), ...eigen,
    auftrag: auftragPerCli({ python, cwd: path.join(REPO, 'djk'), env: { CYPHERDJ_INSTANZ: inst }, db: () => opt.mediathek ?? mediathekVorgabe(),
      quellen: () => festerPfad('quellen') }), hint: this.workshopHint, log: (z) => opt.log?.(z) });   // /quellen/einlesen
  const importRegister = new ImportRegister();   // imports the catalogue does not know yet; clip_neu reads it (proj below)
  this.importDienst = new ImportDienst({ python, register: importRegister, importeOrdner: () => importeOrdnerVorgabe(), projektAudioOrdner: () => { const o = this.proj.zugang.offen(); return o ? path.join(o.ordner, 'audio') : null; },
    nachImport: katalogNachImport(this.katalogJob, () => importeOrdnerVorgabe()) });   // an accepted import registers the importe folder once and asks for one build
  this.router.melde(importeBereich(this.bereichKontext(), this.importDienst, { port: () => this.opt.port }));   // /import/datei
  // settings plan task 7: /einstellungen (the settings service) and /einstellungen/senken (the audio outputs, task 10). The files are those djk-start used:
  // the page unit's CYPHERDJ_UMGEBUNG, the instance's kern.toml/leitstand.toml and the start state under the run folder (D4, D5).
  {
    const sfx = inst ? `-${inst}` : '', konfigWurzel = path.join(os.homedir(), '.config');
    const lauf = path.join(process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 0}`, `cypherdj${sfx}`);
    const dienst = new EinstellungenDienst({
      register: ladeRegister(path.join(REPO, 'djk', 'config', 'einstellungen.json')),
      umgebungsDatei: process.env.CYPHERDJ_UMGEBUNG ?? (inst ? path.join(konfigWurzel, 'cypherdj', `instanz-${inst}`, 'umgebung.env') : path.join(konfigWurzel, 'cypherdj', 'umgebung.env')),
      kernToml: path.join(konfigWurzel, `cypherdj${sfx}`, 'kern.toml'), leitstandToml: path.join(konfigWurzel, `cypherdj${sfx}`, 'leitstand.toml'), werkstattToml: path.join(konfigWurzel, `cypherdj${sfx}`, 'werkstatt.toml'),
      startEnv: path.join(lauf, 'start.env'), beiStart: path.join(lauf, 'bei_start'),
      seitenUmwelt: process.env, kernProgramm: path.join(REPO, 'djk', 'core', 'build', 'cypherdj-kern'),
      fuehreAus: echteAusfuehrung, klingt: () => this.klingt(), instanz: inst, djk: path.join(REPO, 'djk'),
      senken: async () => (await senkenLesen()).map((x) => x.name),
      headphones: () => headphoneValues(),
    });
    this.router.melde(senkenBereich(this.bereichKontext()));
    // task 12: the guided first start. Its routes come before the settings routes (whose catch-all takes every other path below /einstellungen/);
    // the marker lies next to the umgebung.env in use.
    const umgebungsDatei = umgebungsDateiVorgabe({ umgebung: process.env.CYPHERDJ_UMGEBUNG, instanz: inst, konfigWurzel });
    this.router.melde(erststartBereich(this.bereichKontext(), new ErststartDienst({
      erststartDatei: erststartDateiFuer(umgebungsDatei), umgebung: umgebungsDatei, instanz: inst, djk: path.join(REPO, 'djk'),
      quellen: () => this.quellen.zeige(), lauf: echterErststartLauf,
      heim: () => heimAnzeige(dienst.liste().find((y) => y.id === 'orte.heim'), inst ? katalogUmgebung(inst)?.CYPHERDJ_HEIM : null),   // like vorgabe_anzeige of GET /einstellungen
      instanzHeim: inst ? katalogUmgebung(inst)?.CYPHERDJ_HEIM ?? null : null,
      umwelt: () => werkzeugUmwelt(process.env, inst ? katalogUmgebung(inst) as Record<string, string> : undefined),
    }), { port: () => this.opt.port }));
    this.router.melde(einstellungenBereich(this.bereichKontext(), dienst, { port: () => this.opt.port }));
    // settings plan task 15: /bausteine. The page switches the blocks of its own instance only (inst is passed to djk-baustein on every call).
    this.router.melde(bausteineBereich(this.bereichKontext(), new BausteinDienst({
      bausteine: ladeBausteine(path.join(REPO, 'djk', 'config', 'bausteine.json')), fuehreAus: echteAusfuehrung, klingt: () => this.klingt(), instanz: inst, djk: path.join(REPO, 'djk'),
    }), { port: () => this.opt.port }));
  }
  this.router.melde(stageArea(this.bereichKontext(), { port: () => this.opt.port }));   // /stage: the optional add-on cypher-vision
  this.router.melde(katalogBereich(this.bereichKontext(), this.katalogJob));   // /bibliothek/bauen, /bibliothek/stand, /bibliothek/midi
  this.einsammler = new Einsammler({ wechselplatte: (p) => this.quellen.wechselplatte(p), frei: () => this.proj.sitzung.lage.arr !== null && this.proj.sitzung.lage.arr.status === 0 && !this.proj.sitzung.lage.djLaeuft(),   // the page's own question: deck, loop box, stream
    log: (z) => opt.log?.(z) });
  const analyseOrdner = opt.analyse !== undefined ? opt.analyse : analyseVorgabe(inst);
  const analysierer = analyseOrdner ? new WerkstattAnalyse(withJobPython({ cwd: REPO_PFADE.werkstatt, ablage: analyseOrdner, modul: opt.einleserModul, log: opt.log }, this.jobPython)) : null;
  // browser plan 6: the preset preview service (offline render, cache) and the headphone previewer; one store is shared with the PRESETS routes
  const presetSpeicher = opt.presets?.speicher ?? new PresetSpeicher(opt.presets ?? {});
  const presetVorhoerer = opt.presets?.vorhoerer ?? new PresetVorhoerer({ speicher: presetSpeicher, cacheOrdner: vorhoerCacheVorgabe(inst),
    loopsDatei: path.join(REPO, 'djk', 'starter', 'loops.json'), starterWavOrdner: STARTER_WAVS,
    graphenOrdner: graphenOrdner(), kitOrdner: opt.kits ?? kitsOrdnerVorgabe(), log: (z) => opt.log?.({ typ: 'preset_vorhoeren', ...z }) });
  const presets = presetsBereich(this.bereichKontext(), { ...(opt.presets ?? {}), hardware: () => hardwareNames(opt.geraete?.konfigPfad ?? geraeteDatei()), kitsOrdner: opt.kits ?? kitsOrdnerVorgabe(), projektOrdner: () => this.proj.zugang.offen()?.ordner ?? null, speicher: presetSpeicher, port: () => this.opt.port, vorhoerer: presetVorhoerer, hoerbank: opt.presets?.hoerbank ?? { kopfhoerer: this.vorhoeren, lautsprecher: lautsprecherVorhoeren({ repo: REPO, inst, log: (z) => opt.log?.({ typ: 'hoerbank_vorhoerer', ...z }) }), klingt: () => this.klingt() }, spiele: opt.presets?.spiele ?? ((e, klick) => this.vorhoeren.spiele(e, klick)), neuerKlick: opt.presets?.spiele ? undefined : () => this.vorhoeren.neuerKlick(), projekt: () => this.proj.zugang.offen()?.projekt ?? null, graphVon: (kanal) => this.stand.graphen_geladen[kanal], wirtSock: (g) => this.wirtSock(g) });   // 1.9 (O28): built first, the project command preset_anwenden reads its store
  const pluginIndex = new PluginIndex({ python, ...opt.plugins, log: opt.log, bei: (scan) => this.bereichKontext().verteile({ a: 'plugins', f: { scan } }) });
  this.pluginAnzeige = (kennung) => pluginIndex.liste({ text: '', art: '', format: '' }).find((e) => hostSpec(e, Number.isInteger(e.klasse) ? e.klasse : 0) === kennung)?.name ?? null;
  this.proj = projBereich(this.bereichKontext(), { importRegister, loopOrdner: () => this.loopOrdner(), pluginIndex: (id) => pluginIndex.finde(id), presetLies: (id) => presetInhaltVon(presets.speicher, id), katalog: opt.katalog ?? katalogVorgabe(opt.mediathek ?? mediathekVorgabe()), mediathek: opt.mediathek ?? mediathekVorgabe(),
    presetSound: (patch) => restoreKlang(opt.presets?.klaenge?.() ?? eigeneOrdner(), patch, [presets.speicher.nutzer, presets.speicher.werk]),
    wirtOrdner: () => this.wirtBasis(), analyse: analyseOrdner, analysierer, bestand: opt.korrekturen !== undefined ? opt.korrekturen : (inst === '' ? opt.bestand : null), einsImport: (bestand, mid) => this.einsImport.starte(mid, bestand), kanalOffen: (k) => this.kanalGeoeffnet(k), einsammler: this.einsammler, samplerOrdner: () => opt.samplerOrdner,
    inhaltPlatziert: (sha, pfad) => { void this.inhalt?.analyse.platziert?.(sha, pfad); },   // content model slice 1 (task 9): the trigger on placement; the job is built further down
    inhaltOnsets: (sha) => onsetsSekunden(inhaltZugang.liesSync(sha, 'onsets') as Umschlag | null),   // slice 2 (task 6): the store's onsets feed BEATS and the warp; `inhaltZugang` is built below
    inhalt: () => inhaltZugang,   // content model slice 2 (task 4): the warp reads the store; built further down
    gainForNewContent: (alt, neu, quelle) => this.gainForNewContent(alt, neu, quelle),   // a new content on a place A to H starts at GAIN 0 dB
    // audio inputs: the device of an input place, with the run state of an instrument on a device port (areas/live/instrument.ts)
    inputOf: (device, hint) => { const i = inputsOfFile(device, hint); return instrument ? instrument.decorate(i) : i; },
    ...opt.proj });
  this.router.melde(this.proj);
  // external instruments (spec 2026-12-23 I5, I6): clock, RUN, lead and ALIGN of the device ports; told again after a core restart, the project leads
  instrument = instrumentBereich(this.bereichKontext(), this.proj.zugang, { speicher: new GeraeteSpeicher(opt.geraete?.konfigPfad ?? geraeteDatei()),
    inputsChanged: () => this.proj.sitzung.inputsChanged(), bpm: () => (this.kern.uhr as unknown as { bpm?: number } | null)?.bpm ?? null });
  const instrumentSync = (): void => { setImmediate(() => instrument?.sync()); };
  this.proj.zugang.beiStand?.(instrumentSync);
  this.proj.zugang.beiOffen?.(instrumentSync);
  this.proj.zugang.beiNeustart?.(() => instrument?.reset());
  this.router.melde(instrument);
  // A5: the route uses the collector of the session (a test may hand its own through opt.proj)
  this.router.melde(einsammelnBereich(this.bereichKontext(), this.proj.zugang, { einsammler: opt.proj?.einsammler ?? this.einsammler,
    quellPfad: (sha, hinweis) => this.proj.sitzung.quellePfadVon(sha, hinweis), kitsOrdner: opt.kits ?? kitsOrdnerVorgabe() }));
  // browser plan 2: GET /proj/dateien and the project file actions. The recovered-take listing is plan 4's (areas/proj/recording_rettung.ts); a test may hand a stub through opt.proj.
  this.router.melde(dateienBereich(this.bereichKontext(), this.proj.zugang, { quellPfad: (sha, hinweis) => this.proj.sitzung.quellePfadVon(sha, hinweis),
    katalogName: (sha) => this.proj.sitzung.katalogQuelle(sha)?.name ?? null, katalogDa: () => fs.existsSync(opt.katalog ?? katalogVorgabe(opt.mediathek ?? mediathekVorgabe())), wurzel: () => opt.proj?.wurzel ?? projektWurzelVorgabe(inst),
    arbeitLaeuft: (opt.proj as { arbeitLaeuft?: () => boolean } | undefined)?.arbeitLaeuft ?? (() => this.ausgabe.ausgabe.zustand().lauf !== null || this.stems.stems.laeuft() || this.noten.analyse.laeuft() || this.groove.analyse.laeuft() || this.inhalt.analyse.laeuft()),   // a test may hand a stub
    gerettetListe: (opt.proj as { gerettetListe?: (ordner: string) => Promise<{ datei: string; spur_id: string; gerettet: true }[]> } | undefined)?.gerettetListe ?? ((o) => gerettetListeVon(o, (z) => opt.log?.(z))) }));
  this.ausgabe = ausgabeBereich(this.bereichKontext(), this.proj.zugang, { wirtOrdner: () => this.wirtBasis(),
    katalogPfad: (sha) => this.proj.sitzung.katalogQuelle(sha),
    nachExport: baueNachExport({ einsammler: opt.proj?.einsammler ?? this.einsammler, offen: () => this.proj.zugang.offen(),
      quellPfad: (sha, hinweis) => this.proj.sitzung.quellePfadVon(sha, hinweis), log: (z) => opt.log?.(z) }) });   // A5: keep three exports, collect   // Paket S3: /proj/freeze, /proj/export (Spec 3.4)
  this.router.melde(this.ausgabe);
  const tastenArm = neuerTastenArm();   // keys follow the focus (N1): session state shared by the controller area (decides) and the recording area (arms in the core)
  this.aufnahme = aufnahmeBereich(this.bereichKontext(), this.proj.zugang, { geraeteKonfig: opt.geraete?.konfigPfad, tasten: tastenArm,
    kartenZustand: () => this.ausgabe.ausgabe.kartenZustand, clockedPair: (paar) => instrument?.clockedPair(paar) ?? false });   // 1.8: /proj/aufnahme; the map state is the one the output area mirrors
  this.router.melde(this.aufnahme);
  let tagsB: ReturnType<typeof tagsBereich> | undefined;   // built further down; the stems hook reads it when a placement happens
  this.router.melde(versionenBereich(this.bereichKontext(), this.proj.sitzung));   // B10: /proj/versionen, /proj/version_sichern, /proj/version_zurueck
  this.router.melde(rettungBereich(this.bereichKontext(), this.proj.zugang));   // B11: POST /proj/gerettet_platzieren
  starteRettung(this.proj.zugang, this.bereichKontext());                       // B11: rescue left run files when a project opens
  this.stems = stemsBereich(this.bereichKontext(), this.proj.zugang, { get python() { return jobs(); }, missing: this.workshopHint, cwd: REPO_PFADE.werkstatt, bezug: (a, v, n) => { tagsB?.speicher.meldeBezug(a, v, n); },
    inhalt: () => inhaltAblage, ...opt.stems });   // slice 2 (task 8): stems link back to their mix; the store is built further down   // 1.13 S6
  this.router.melde(this.stems);
  const notenOpt = { programm: notenProgramm(), netz: [python, '-m', 'werkstatt.notes_net'] as string[] | null, cwd: REPO_PFADE.werkstatt,
    stemsLaeuft: () => this.stems.stems.laeuft(), ...opt.noten };
  // note editor B4: the render of a note edit is what a clip plays; the same program, environment and CPU mask as the detection. Wired in starte().
  this.notenRender = new NotenRender(this.bereichKontext(), this.proj.zugang, { programm: notenOpt.programm, netz: notenOpt.netz, cwd: notenOpt.cwd,
    neuLaden: () => this.proj.sitzung.ladeLiveNeuFrei(),
    ...(notenOpt.env ? { env: notenOpt.env } : {}), ...(notenOpt.cpus !== undefined ? { cpus: notenOpt.cpus } : {}), ...(notenOpt.spawn ? { spawn: notenOpt.spawn } : {}),
    ...(notenOpt.killMs !== undefined ? { killMs: notenOpt.killMs } : {}) });
  this.noten = notenBereich(this.bereichKontext(), this.proj.zugang, { ...notenOpt, render: this.notenRender });   // note editor B2: /proj/noten/*
  this.router.melde(this.noten);
  // content model slice 1 (task 6): /inhalt/* and /proj/clip/:id/inhalt; task 9: the analysis job (nice 19 child, adapters, trigger on placement).
  // It never runs while an arrangement recording or a set recording runs (the page's own state: recording lock or run, and the recorder unit).
  const inhaltAblage = new InhaltAblage();
  const inhaltZugang = new InhaltZugang({ ablage: inhaltAblage });
  this.inhaltZugang = inhaltZugang;
  const inhaltAnalyse = opt.inhalt?.analyse ?? new InhaltAnalyseLauf({ zugang: inhaltZugang, arbeitsordner: () => this.proj.zugang.arbeitsordner(),
    lauf: { get programm() { return [jobs(), '-m', 'inhalt.run']; }, cwd: path.join(REPO, 'djk'), ...opt.inhalt?.lauf },
    analyse: () => analyseOrdner, log: (z) => opt.log?.(z),
    aufnahmeLaeuft: opt.inhalt?.aufnahmeLaeuft ?? (() => this.proj.zugang.aufnahmeAktiv?.() === true || mitschnittLaeuft(path.join(shmOrdner(instanz()), 'mitschnitt.json'), instanz())),
    ...(opt.inhalt?.killMs !== undefined ? { killMs: opt.inhalt.killMs } : {}), ...(opt.inhalt?.zeitlimitMs !== undefined ? { zeitlimitMs: opt.inhalt.zeitlimitMs } : {}),
    ...(opt.inhalt?.aufnahmeWacheMs !== undefined ? { aufnahmeWacheMs: opt.inhalt.aufnahmeWacheMs } : {}) });
  this.inhalt = inhaltBereich(this.bereichKontext(), this.proj.zugang, { inhalt: inhaltZugang, ablage: inhaltAblage, analyse: inhaltAnalyse,
    quellPfad: (sha, hinweis) => this.proj.sitzung.quellePfadVon(sha, hinweis) });
  this.router.melde(this.inhalt);
  // P3-ref T4: /analyse/referenz/groove and /analyse/referenz/kicks (the Python modules of werkstatt on the stems of a group); a test may hand a runner through opt.proj.groove
  this.groove = grooveBereich(this.bereichKontext(), this.proj.zugang, { python, cwd: REPO_PFADE.werkstatt, stemsLaeuft: () => this.stems.stems.laeuft(),
    quellPfad: (sha, hinweis) => this.proj.sitzung.quellePfadVon(sha, hinweis), ...(opt.proj as { groove?: Partial<GrooveOptionen> } | undefined)?.groove });
  this.router.melde(this.groove);
  const live = liveBereich(this.bereichKontext(), this.proj.zugang, this.stems.stems, {   // plan live-module task 2: /modul/export, /modul/stems, /modul/stand
    loopOrdner: () => this.loopOrdner(),   // task 10: POST /modul/loop reads the loop library
    kanalOffen: (k) => this.kanalGeoeffnet(k),   // DJ view places task 7: an open channel refuses the export (PFL is no reason; a planned or running ramp counts)
    deckLoop: (deck) => this.deckLoopAusschnitt(deck), herkunft: (mid) => this.moduleHerkunft(mid), masterTonart: () => this.masterTonart(),
    samplerOrdner: () => opt.samplerOrdner,
    deckLaeuft: (n) => { const st = this.deckStand(n); return st !== null && Number(st.z.status) >= 2; },   // SEQ deck: POST /seq/anlegen refuses deck_laeuft
    // SEQ scenes: the bar target comes from the same-block /uhr + /zustand/arr pair of the session's lage, the parts go through the shared KernWeg
    szenen: { zielLage: (loop) => this.proj.sitzung.lage.zielLage(loop), szenenTeile: (plan, q, ab, zeilen) => this.kernWeg().szenenTeile(plan, q, ab, zeilen),
      abbruchPlan: (plan, q) => this.kernWeg().abbruchPlan(plan, q) },
    deckAufraeumen: (n, quelle) => { this.seqNachgeladen.delete(n); this.seqDeckAufraeumen(n, quelle, false); },   // SEQ deck: a new deck ejects a stopped, closed track of its place
    // task 3: every module is saved (at export, when the stems arrive, when the slot is cleared); the ramp of POST /modul/leeren reads the core clock
    nachExport: (e) => { speichereModul(e.projekt, e.gruppeId, { basis: modulBasisVon(opt.modulOrdner, inst) }); },
    nachStems: (e) => { speichereModul(e.projekt, e.gruppeId, { basis: modulBasisVon(opt.modulOrdner, inst) }); },
    midi: { python, cwd: REPO_PFADE.werkstatt, pegel: renderPegelMesser(this.proj.zugang) },   // task 8: MIDI of Drums and Bass (werkstatt.midi_aus_stem) for the new instrument paths
    leeren: { speichere: (p, gid) => speichereModul(p, gid, { basis: modulBasisVon(opt.modulOrdner, inst) }),
      kern: { uhr: () => (this.kern.uhr as { beat: number; bpm: number } | null),
        laeuft: () => { const st = this.proj.sitzung.lage.arr?.status; return st === 1 || st === 2; } } } });
  this.router.melde(live);
  // loop deck M4: /loopdeck/stand, /start, /stopp, /szene; the decoded length of a cell comes from the decode folder of the project
  const zellFrames = (sha: string): number | null => {
    try { const g = fs.statSync(path.join(this.proj.zugang.arbeitsordner(), 'audio', `${sha}.f32`)).size; return g >= 8 ? Math.floor(g / 8) : null; } catch { return null; }
  };
  // slice boundaries by transients (POST /session/scheiben): the same store beside the decoded .f32 as the project session's (content-addressed, atomic writes)
  const transientenLager = new TransientenLager(path.join(this.proj.zugang.arbeitsordner(), 'audio'));
  const loopdeck = loopdeckBereich(this.bereichKontext(), this.proj.zugang, {
    frames: zellFrames,
    liveOeffnen: (q) => this.proj.sitzung.liveOeffnen(q, false, true),   // M5 writes open or create the live container the way POST /live/oeffnen does
    loopOrdner: () => this.loopOrdner(), modulBasis: () => modulBasisVon(opt.modulOrdner, inst),
    katalogLoop: (sha) => this.katalogFuerDeck(sha), deckLoop: (deck) => this.deckLoopAusschnitt(deck), inputOf: (name, hint) => this.proj.sitzung.inputOf(name, hint), inputPlaces: () => this.proj.sitzung.inputPlaces() });
  this.router.melde(loopdeck);
  const riser = riserBereich(this.bereichKontext(), this.proj.zugang);
  this.router.melde(riser);   // riser sampler: /riser/laden, /riser/spielen (a loop deck in riser layout)
  // play history (areas/history): what was audible on the master, GET /history; the live project names what sits on each place
  let liveRead: { at: number; p: Projekt | null } = { at: 0, p: null };
  const liveNow = (): Projekt | null => {
    const o = this.proj.zugang.offen();
    if (o?.projekt.live) return o.projekt;
    if (Date.now() - liveRead.at > 10_000) {   // another project is open: the places still play, read the live project now and then
      liveRead = { at: Date.now(), p: null };
      try { liveRead.p = this.proj.zugang.liesProjekt(LIVE_SLUG); } catch { /* no live project yet */ }
    }
    return liveRead.p;
  };
  const studioView = (): StudioView => {   // what is on the master: for the play history and the set watch
    const p = liveNow();
    return { levels: this.pegelPuffer.lies(1.5), regler: this.stand.regler, decks: this.stand.decks, containerArt: this.proj.sitzung.lage.container ?? [], project: p,
      loopCells: () => (p ? loopdeck.spalten(p) : []).flatMap(({ spur, lauf }) => {
        const z = lauf.zelle === null ? null : spur.zellen?.[lauf.zelle - 1];
        return z && 'sha256' in z ? [{ nr: spur.nr, name: z.name, sha256: z.sha256 }] : [];
      }),
      streamLabel: (n) => leseMusterStand(this.musterOrdner(n)).bezeichnung,
      streamStopped: (n) => leseMusterStand(this.musterOrdner(n)).text.trim() === 'silence' };
  };
  let practice: PracticeArea | null = null;   // the practice room, made below (it needs the machines)
  this.history = historyBereich(this.bereichKontext(), {
    file: () => path.join(this.hotcueOrdner(), 'play_history.json'), recordingFile: path.join(shmOrdner(instanz()), 'mitschnitt.json'),
    view: () => {   // what sounds for practice only is not part of the evening
      const v = studioView(), mine = practice?.ownStrips() ?? [];
      return mine.length ? { ...v, levels: Object.fromEntries(Object.entries(v.levels).filter(([channel]) => !mine.includes(channel))) } : v;
    },
    meta: (i) => {
      if (i.kind !== 'track') return {};
      const k = this.katalogEintrag(i.material_id!), e = k ? undefined : leseBestand(this.opt.bestand).find((x) => x.material_id === i.material_id);
      const camelot = this.tonartVon(i.material_id!), bpm = k?.bpm || e?.quelle_bpm;
      return { name: k?.titel || e?.titel || undefined, ...(k?.kuenstler ? { artist: k.kuenstler } : {}), ...(bpm ? { bpm } : {}), ...(camelot ? { camelot } : {}) };
    },
  });
  this.router.melde(this.history);
  let desk: DeskArea | null = null;   // the dub desk and the morph fader (areas/desk), made below
  let controllerAufnahme: () => void = () => {};   // set below: a take opened or ended, so the controller area holds or lets go of the keys and the pad map (S5)
  // groove machines S5: /maschine/*; the session gates of a new machine are the ones of a SEQ deck (a playing deck, an open channel)
  const fuerMaschine = this.bereichKontext();   // the counter per voice (gewissen) hears the machine events: another pattern, a moved knob
  const maschine = maschinenBereich({ ...fuerMaschine, verteile: (e) => { fuerMaschine.verteile(e); if (e.a === 'maschine') this.gewissen.machineEvent(e.f); } }, this.proj.zugang, {
    planned: (platz, einheiten, bis, quelle) => plannedReplaced.call(this, platz, einheiten, bis, quelle), beiHand: (platz, einheit, param, wert) => { if (this.quelle() !== 'cypher') desk?.machineTouched(platz, einheit, param); this.snap?.machineKnob(platz, einheit, param, wert, this.quelle() as Source); return machineHand.call(this, platz, einheit, param); },
    deckLaeuft: (n) => { const st = this.deckStand(n); return st !== null && Number(st.z.status) >= 2; }, kanalOffen: (k) => this.kanalGeoeffnet(k),
    tastenSpur: () => tastenArm.spur(), beiAufnahme: () => controllerAufnahme(), geraeteVersatz: geraeteVersatzLeser(opt.geraete?.konfigPfad), knopfPresets: opt.lernen?.presetOrdner,
    samplerOrdner: () => opt.samplerOrdner, journal: () => this.setBuch, loopOrdner: () => this.loopOrdner(), modulOrdner: () => modulBasisVon(opt.modulOrdner, inst),
    kitOrdner: () => opt.kits, katalogPfad: (sha) => this.proj.sitzung.katalogQuelle(sha)?.pfad ?? null, standardKit: STANDARD_KIT });
  this.router.melde(maschine);
  this.maschine = maschine;   // automation tracks move machines too (areas/spur/machine_moves.ts)
  // practice room (areas/practice): /practice and the learn target modul/practice/key; it borrows two empty places and gives them back
  practice = practiceBereich(this.bereichKontext(), { folder: () => this.hotcueOrdner(), view: studioView, machines: () => maschine,
    live: () => { const o = this.proj.zugang.offen(); return o?.projekt.live ? { rev: o.projekt.rev, projekt: o.projekt } : null; },
    change: (d) => this.proj.sitzung.aendern(d, 'andreas'),
    bpm: () => Number((this.kern.uhr as unknown as { bpm?: number } | null)?.bpm ?? 0), proTakt: () => this.proTakt(),
    deckLoaded: (n) => { const st = this.deckStand(n); return st !== null && Number(st.z.status) >= 1; }, musicRunning: () => this.musikLaeuft(),
    arrangementRunning: () => { const st = this.proj.sitzung.lage.arr?.status; return st === 1 || st === 2; },
    channelOpen: (k) => this.kanalGeoeffnet(k), stopped: () => this.kiGestoppt, deviceOffset: geraeteVersatzLeser(opt.geraete?.konfigPfad),
    recording: () => !!this.proj.zugang.aufnahmeAktiv?.() || mitschnittLaeuft(path.join(shmOrdner(instanz()), 'mitschnitt.json'), instanz()),
    broadcastFile: path.join(shmSendung(instanz()), 'stand.json') });
  this.router.melde(practice);
  this.practice = practice;
  // the drum pattern tool: POST /pattern/from_audio (the pattern of a deck, a loop cell or a module's drums, into a drum box or a SEQ deck)
  this.router.melde(new DrumPatternArea(this.bereichKontext(), this.proj.zugang, { get python() { return jobs(); }, missing: this.workshopHint, cwd: REPO_PFADE.werkstatt, maschine: () => maschine, seq: () => live.seq,
    weights: opt.drumWeights ?? drumWeights(REPO_PFADE.werkstatt), noteWeights: opt.noteWeights ?? noteWeights(REPO_PFADE.werkstatt),
    audioOf: (sha, hint) => this.proj.sitzung.quellePfadVon(sha, hint), kanalOffen: (k) => this.kanalGeoeffnet(k),
    deckLaeuft: (n) => { const st = this.deckStand(n); return st !== null && Number(st.z.status) >= 2; }, deckInput: (n) => this.deckPatternInput(n) }));
  // GRAB: POST /grab, a piece of what a place plays becomes a break track in a free box (areas/live/grab.ts)
  const grabArea = new GrabArea(this.bereichKontext(), this.proj.zugang, { maschine: () => maschine, kanalOffen: (k) => this.kanalGeoeffnet(k),
    deckLoaded: (n) => { const st = this.deckStand(n); return st !== null && Number(st.z.status) >= 1; },
    recorder: { loopOrdner: () => this.loopOrdner(), proTakt: () => this.proTakt(), bpm: () => (this.kern.uhr as unknown as { bpm?: number } | null)?.bpm ?? null,
      starte: (a) => loopRecStart(this, { aktion: 'rec', ...a }, true) } });
  this.router.melde(grabArea);
  this.proj.sitzung.maschinenSichern = (alt, neu, q) => maschine.sichereEntfernte(alt, neu, q);   // a removed machine is kept as a box
  this.proj.sitzung.maschinenSichernVerwerfen = (h) => maschine.verwirfBoxen(h);   // a refused change takes its backup boxes back
  this.proj.sitzung.maschinenLauf = () => maschine.modulLauf();   // the render plays what the machine runs now (spec R1)
  // CUE: /cue, a loop cell, a SEQ pattern or a machine pattern on the headphone previewer, on the next bar
  this.router.melde(new CueBereich(this.bereichKontext(), {
    vorhoeren: this.vorhoeren, uhr: () => this.kern.uhr as unknown as { beat: number; bpm: number; mono_ns: number } | null, proTakt: () => this.proTakt(),
    projekt: () => this.proj.zugang.offen()?.projekt ?? null, regler: (pfad) => this.stand.regler[pfad], arbeitsordner: () => this.proj.zugang.arbeitsordner(),
    cache: new CueCache(cueCacheVorgabe(inst)), kits: opt.kits ?? kitsOrdnerVorgabe(),
    loopLauf: (track) => { const p = this.proj.zugang.offen()?.projekt; return (p && loopdeck.spalten(p).find((x) => x.track === track)?.lauf) ?? null; },
    maschineLauf: (platz, spur) => {
      const e = (maschine.stand().j as Record<string, { lauf: MLauf; spuren: { lauf: MLauf }[] } | null>)[String(platz)];
      return (spur === undefined ? e?.lauf : e?.spuren[spur - 1]?.lauf) ?? null;
    },
    maschineKopie: (platz, quelle) => { const o = this.proj.zugang.offen()!; return cueKopie(maschine.sichernHost(), o.slug, o.projekt, platz, quelle); } }));
  // LIFE: /maschine/life, /keep, /again; AGAIN holds a variation at runtime (no project write), so the playback asks here
  const life = new LifeArea(this.bereichKontext(), this.proj.zugang, maschine, { reload: () => this.proj.sitzung.ladeLiveNeuFrei(), onHold: (platz) => maschine.verlauf.noteLife(platz) });
  this.router.melde(life);
  this.proj.sitzung.lifeHold = (groupId) => life.holdOf(groupId);
  maschine.verlauf.hold = (platz) => life.holdOfPlace(platz);   // the history records what was held
  // session view M6: /session/*; the scene tempo uses the freeze lock like POST /tempo
  this.router.melde(sessionBereich(this.bereichKontext(), this.proj.zugang, loopdeck, { frames: zellFrames, transienten: (sha) => transientenLager.fuer(sha),
    kit: (a) => legeKitAusAudio({ name: a.name, daten: a.daten, quelle: a.quelle, scheiben: a.scheiben.map((r) => ({ von: Math.round(r.von_s * 48000), bis: Math.round(r.bis_s * 48000) })) },
      { kits: this.opt.kits ?? kitsOrdnerVorgabe() }),
    vorhoeren: async (a) => {   // slot audition: the previewer takes a file, so the rendered slot goes to a WAV named by its content (older ones are removed)
      const wav = Buffer.concat([wavKopf(a.daten.length / 2), Buffer.from(a.daten.buffer, a.daten.byteOffset, a.daten.byteLength)]);
      const dir = path.join(this.proj.zugang.arbeitsordner(), 'vorhoer'), id = crypto.createHash('sha256').update(wav).digest('hex').slice(0, 16);
      fs.mkdirSync(dir, { recursive: true });
      for (const n of fs.readdirSync(dir)) fs.rmSync(path.join(dir, n), { force: true });
      const pfad = path.join(dir, `slot-${id}.wav`);
      fs.writeFileSync(pfad, wav);
      await this.vorhoeren.spiele({ pfad, typ: 'oneshot', sha: `${a.sha}/${a.slot}`, bpm: null });
    },
    audio: (sha) => { try { return alsFloat32(fs.readFileSync(path.join(this.proj.zugang.arbeitsordner(), 'audio', `${sha}.f32`))); } catch { return null; } }, ladenGesperrt: () => this.proj.sitzung.ladenGesperrt() }));
  this.router.melde(loopsetsBereich(this.bereichKontext(), this.proj.zugang));   // loop deck S1b: /loopsets, /loopset/speichern, /loopset/laden (store kind loopsets)
  // plan live-module task 10: GET /module, POST /modul/einsetzen, POST /modul/speichern (the same store as above)
  this.router.melde(bibliothekBereich(this.bereichKontext(), this.proj.zugang, { basis: () => modulBasisVon(opt.modulOrdner, inst), kanalOffen: (k) => this.kanalGeoeffnet(k) }));
  // Befund 17: the ONE transcript service of the server; the vox routes, the cut routes (`transkript: auto`) and the wave marker route share its single GPU run
  this.worte = new WorteDienst(() => ({ python, cwd: REPO_PFADE.werkstatt, ordner: opt.samplerOrdner, ...(opt.vox ?? {}) }));
  // sampler A1 task 4: /sampler/*; loops and module folder of this instance, read at every request (the getters follow the options)
  this.router.melde(samplerBereich(this.bereichKontext(), { sitzung: this.proj.sitzung, zugang: this.proj.zugang, katalog: this.katalog, worte: this.worte,
    get ordner() { return opt.samplerOrdner; }, get loops() { return opt.loops ?? loopOrdnerVorgabe(inst); }, get module() { return modulBasisVon(opt.modulOrdner, inst); } }));
  this.router.melde(samplerKitBereich(this.bereichKontext(), { get ordner() { return opt.samplerOrdner; } }));   // sampler B task 2: /sampler/kit/vorschlag, /sampler/kit
  this.router.melde(scheibenSpurBereich(this.bereichKontext(), { sitzung: this.proj.sitzung, zugang: this.proj.zugang,   // slice to track on a production project: /sampler/scheiben_spur
    get ordner() { return opt.samplerOrdner; }, get loops() { return opt.loops ?? loopOrdnerVorgabe(inst); }, get module() { return modulBasisVon(opt.modulOrdner, inst); } }));
  this.vox = voxBereich(this.bereichKontext(), { python, cwd: REPO_PFADE.werkstatt, get ordner() { return opt.samplerOrdner; },   // P3 vox: /vox/transkript, /vox/regionen, /vox/woerter, /vox/loop
    get loops() { return opt.loops ?? loopOrdnerVorgabe(inst); }, get module() { return modulBasisVon(opt.modulOrdner, inst); }, get vox() { return opt.vox; }, dienst: this.worte });
  this.router.melde(this.vox);
  // the stem keys of the decks and MAKE STEMS: /deck/stems, /deck/stems/make (areas/live/deck_stems.ts); also loads without stems when the memory budget is short
  this.deckStems = deckStemsBereich(this.bereichKontext(), {
    store: opt.bestand,
    deckVersion: (n) => {   // stand.geladen first: it has a load before /zustand/deck does, and follows /zustand/deck afterwards (zieheGeladenNach)
      const z = (this.stand.geladen[String(n)] ?? this.stand.decks[String(n)]) as Record<string, unknown> | undefined;
      return z && (z.status === undefined || Number(z.status) >= 1) ? { material_id: String(z.material_id), basis_bpm: Number(z.basis_bpm), fassung: Number(z.fassung) } : null;
    },
    copy: (mid, bpm, r) => inArbeitsbestand(opt.bestand, opt.arbeitsbestand, mid, bpm, r),
    missing: this.workshopHint,
    jobs: new StemJobs({ log: opt.log, command: (mid) => stemsJobCommand(jobs(), mid, opt.bestand, path.dirname(REPO_PFADE.werkstatt)) }),
    beat: () => { const b = Number((this.kern.uhr as unknown as { beat?: number } | null)?.beat ?? NaN); return Number.isFinite(b) ? b : null; },
    swapped: (n, from, to) => versionSwapped(this, n, from, to),
  });
  this.router.melde(this.deckStems);
  // browser plan 5: /kits (list, export, import; rename, copy, delete, preview and from-folder follow); the same kit folder as the sampler kit route
  const kitZugriff = zugangsZugriff(this.proj.zugang, () => this.opt.proj?.wurzel ?? projektWurzelVorgabe(instanz()));   // the freeze before a pad edit and the stream kit record: the saved projects through the session
  this.router.melde(kitsBereich(this.bereichKontext(), { kitsOrdner: opt.kits ?? kitsOrdnerVorgabe(), projektOrdner: () => this.proj.zugang.offen()?.ordner ?? null, port: () => this.opt.port,
    zugriff: () => kitZugriff,
    tonart: () => this.proj.zugang.offen()?.projekt.tonart?.grundton ?? null,
    projekteWurzel: () => this.opt.proj?.wurzel ?? projektWurzelVorgabe(instanz()),
    vorhoeren: async (wavPfad, sha) => {   // like the slot audition: the previewer takes a file from the work folder; older kit previews are removed
      const dir = path.join(this.proj.zugang.arbeitsordner(), 'vorhoer');
      fs.mkdirSync(dir, { recursive: true });
      for (const n of fs.readdirSync(dir)) if (n.startsWith('kit-')) fs.rmSync(path.join(dir, n), { force: true });
      const pfad = path.join(dir, path.basename(wavPfad));
      fs.copyFileSync(wavPfad, pfad);
      await this.vorhoeren.spiele({ pfad, typ: 'oneshot', sha, bpm: null });
    } }));
  // drum rack (plan 2026-12-16 W1-C): /rack/* the kit of the kit streams: grid, kit choice, pads, undo; /kits/welle is a route of the kits area
  const rack = rackBereich(this.bereichKontext(), { kitsOrdner: opt.kits ?? kitsOrdnerVorgabe(), musterOrdner: (st) => this.musterOrdner(st),
    startEnv: () => path.join(laufOrdner(instanz()), 'start.env'), projekteWurzel: () => this.opt.proj?.wurzel ?? projektWurzelVorgabe(instanz()),
    zugriff: () => kitZugriff, quellPfad: (sha, hinweis) => this.proj.sitzung.quellePfadVon(sha, hinweis),
    schnittOrdner: () => ({ ordner: opt.samplerOrdner }),   // W4-B: slices of a stored cut onto pads (/rack/pad_aus_schnitt)
    // W4-B: the resample records through the loop recorder (the route of POST /loop {aktion: 'rec'}, without its http answer)
    aufnahme: { loopOrdner: () => this.loopOrdner(), proTakt: () => this.proTakt(), bpm: () => (this.kern.uhr as unknown as { bpm?: number } | null)?.bpm ?? null, starte: (a) => loopRecStart(this, { aktion: 'rec', ...a }) },
    klick: (strom, note, vel) => { play.aufn.klick(strom, note, vel); },   // S2: a mouse click on a pad goes into an armed take
    tonart: () => this.proj.zugang.offen()?.projekt.tonart?.grundton ?? null });
  this.router.melde(rack);
  this.rack = rack;   // stored setups keep and restore the kits (areas/spur/szene.ts)
  // drum rack play-in (plan 2026-12-16 W3-D): /rack/aufnahme; the pad hits of an armed kit stream become the marked take block at the end of its text, written like a hand write
  const play = rackAufnahmeBereich(this.bereichKontext(), {
    lese: (st) => leseMusterStand(this.musterOrdner(st)).text ?? '',
    schreibe: async (st, text, quelle) => {
      const fang = { code: 0, text: '', writeHead(c: number) { this.code = c; return this; }, end(t: string) { this.text = t; } };
      await this.qs.run(quelle, () => this.strudel({ text, strom: st }, fang as unknown as http.ServerResponse));
      if (fang.code === 200) return { ok: true as const };
      let grund = fang.text; try { const j = JSON.parse(fang.text) as { fehler?: unknown }; if (typeof j.fehler === 'string') grund = j.fehler; } catch { /* the text is the reason */ }
      return { ok: false as const, fehler: grund.slice(0, 300) };
    },
    pads: (st) => { const ziel = liesZiel(this.musterOrdner(st)); return ziel === null ? [] : baueZustand({ wurzel: opt.kits ?? kitsOrdnerVorgabe(), muster: this.musterOrdner(st), ziel, strom: st, zugriff: kitZugriff }).pads; },
    proTakt: () => this.proTakt(),
    geraeteVersatz: geraeteVersatzLeser(opt.geraete?.konfigPfad),
    klick: (a, quelle) => { this.bereichKontext().sende('/k/live/klick', { quelle, an: a.an, ab_beat: a.ab_beat, takte: a.takte }); } });
  this.router.melde(play);
  // wave edit core: /wave/* (ops on an audio clip, a range as a clip or as pads of a kit); writes the project through the session like POST /proj/aendern
  this.router.melde(waveBereich(this.bereichKontext(), { zugang: this.proj.zugang, kits: opt.kits ?? kitsOrdnerVorgabe(), worte: this.worte, rack }));   // `rack`: the target pad of bereich_kit (W4-B)
  // journey tours task 2: /mitschnitt (REC MIX): the recorder runs in its own user unit and only reads the core's ring
  // set to project: the set journal beside every recording (areas/mitschnitt/set_buch.ts); its area is registered next to bewegungBereich below
  const setBuchTeile = baueSetBuch({
    uhr: () => { const u = this.kern.uhr as unknown as { beat?: unknown; bpm?: unknown; sample?: unknown } | null; return u && Number.isFinite(Number(u.beat)) ? { beat: Number(u.beat), bpm: Number(u.bpm), sample: Number(u.sample ?? 0) } : null; },
    stroeme: () => ALLE_STROEME.filter((st) => !istBkStrom(st) || this.erzeugerLebt(st)), musterOrdner: (st) => this.musterOrdner(st),
    regler: () => this.stand.regler, graphen: () => this.stand.graphen_geladen, wirt: () => this.leseWirtMeldungen() as Record<string, unknown>,
    taktart: () => [this.proTakt(), 4],
    liveProjekt: () => { const o = this.proj.zugang.offen(); if (o?.slug === LIVE_SLUG) return o.projekt; try { return this.proj.zugang.liesProjekt(LIVE_SLUG); } catch { return null; } },
    liveOrdner: () => { try { return this.proj.zugang.projektOrdner(LIVE_SLUG); } catch { return null; } },
    maschine: (p, platz) => maschine.journal.kopf(p, platz),
    zustandsDatei: path.join(shmOrdner(instanz()), 'mitschnitt.json'), instanz: instanz(), log: (z) => opt.log?.(z) });
  this.setBuch = setBuchTeile.buch;
  this.router.melde(mitschnittBereich(this.bereichKontext(), { ordner: () => mitschnittOrdnerVorgabe(instanz()), zustandsDatei: path.join(shmOrdner(instanz()), 'mitschnitt.json'),
    programm: setmitschnittProgramm, instanz: instanz(), kernDa: () => this.kern.zustand === 'verbunden',
    uhr: () => { const u = this.kern.uhr as unknown as { sample?: unknown; beat?: unknown; bpm?: unknown; bpm_pro_s?: unknown } | null; return u && Number.isFinite(Number(u.beat)) && Number.isFinite(Number(u.sample)) ? { sample: Number(u.sample), beat: Number(u.beat), bpm: Number(u.bpm), bpm_pro_s: Number(u.bpm_pro_s ?? 0) } : null; },
    beiStart: (datei) => setBuchTeile.beiStart(datei), beiStopp: (datei) => setBuchTeile.beiStopp(datei), beiMarke: (text, datei) => setBuchTeile.beiMarke(text, datei) }));
  // CDJ stick export (areas/cdj): sticks, assignments, plan and run; the plan and the run are node children in capped user units
  const cdjRegister = cdjRegisterOrdner();
  this.router.melde(cdjBereich(this.bereichKontext(), { register: cdjRegister, musikLaeuft: () => this.musikLaeuft(),
    quellen: cdjQuellenFabrik({ katalog: this.katalog, sammlungen: this.sammlungen, inhaltZugang: this.inhaltZugang }, cdjRegister) }));
  // live streaming (areas/sendung): targets and secrets; the sender runs in its own user unit and only reads the core's master ring
  this.router.melde(sendungBereich(this.bereichKontext(), {
    konfig: () => konfigOrdner(instanz()), shm: () => shmSendung(instanz()), instanz: instanz(),
    kernDa: () => this.kern.zustand === 'verbunden', port: () => this.opt.port,
    // now playing (spec 4.6): references to state the server holds, no I/O; the catalog is the server's own (same file as `this.katalog`)
    spielstand: () => ({ decks: this.stand.decks, regler: this.stand.regler, containerArt: this.proj.sitzung.lage.container }),
    katalogTitel: (mid) => { try { return this.katalog.eintragMid(mid)?.titel ?? null; } catch { return null; } },
    katalogStand: () => {
      try {
        const st = fs.statSync(opt.katalog ?? katalogVorgabe(opt.mediathek ?? mediathekVorgabe()));
        return `${st.ino}:${st.size}:${st.mtimeMs}`;
      } catch { return null; }
    },
    projekt: () => this.proj.zugang.offen()?.projekt.name ?? null,
  }));
  // browser plan 5: /proj/export_zip and /proj/import_zip (a project as one zip)
  this.router.melde(portabelBereich(this.bereichKontext(), this.proj.zugang, { projekteWurzel: () => this.opt.proj?.wurzel ?? projektWurzelVorgabe(instanz()),
    quellPfad: (sha, hinweis) => this.proj.sitzung.quellePfadVon(sha, hinweis), kitsOrdner: opt.kits ?? kitsOrdnerVorgabe(), port: () => this.opt.port }));
  // a plugin instrument in the live bass/melody host: parameters and ramps over the host socket (areas/live/plugin_live.ts)
  const livePlugin = new LivePlugin({
    sock: (g, befehl, ms) => sockAnfrage(this.wirtSock(g), befehl, ms),
    status: (g) => (this.leseWirtMeldungen()[g] as { art?: unknown; kennung?: unknown } | null) ?? null,
    kern: { uhr: () => (this.kern.uhr as { beat: number; bpm: number } | null), laeuft: () => true },
    proTakt: () => this.proTakt(),
    sperre: (g) => this.klangSperre(g),
    kiGestoppt: () => this.kiGestoppt,
    abbruchZahl: () => this.abbruchZahl,
    log: (e) => opt.log?.(e as never),
  });
  this.router.melde(pluginsBereich(this.bereichKontext(), pluginIndex, { insertParameter: (id) => this.proj.sitzung.insertParameter(id),
    insertFenster: (id, d, q) => this.proj.sitzung.insertFenster(id, d, q),
    geraetParameter: (id) => this.proj.sitzung.geraetParameter(id), geraetParam: (id, d, q) => this.proj.sitzung.geraetParam(id, d, q), geraetIst: (id, n) => this.proj.sitzung.geraetIst(id, n),
    geraetFenster: (id, d, q) => this.proj.sitzung.geraetFenster(id, d, q),
    liveParameter: (g) => livePlugin.parameter(g), liveParam: (g, d, q) => livePlugin.param(g, d, q) }, { port: () => this.opt.port, erlaubt: () => erlaubteWurzeln() }));   // 1.11 task 10; plan 6: plugin folders (the roots of the folder picker): /plugins, the parameter list and the window
  let controllerAnstoss: () => void = () => {};   // set below: the devices file may change a place's follow flag or its device
  this.router.melde(geraeteBereich(this.bereichKontext(), { reserviert: () => voicePairsOf(inst), masterSink: () => masterSinkOf(inst), plaetze: () => this.proj.sitzung.inputPlaces()?.plaetze ?? null, ...(opt.geraete ?? {}), beiAenderung: () => {
    controllerAnstoss();
    instrument?.sync();   // a cable set or taken off: the clock of its port follows
    if (this.proj.zugang.offen()?.projekt.spuren.some((s) => s.geraet?.art === 'external')) this.proj.sitzung.hostNeuLaden();   // its notes may take another cable now
    this.proj.sitzung.inputsChanged().catch((e: unknown) => opt.log?.({ typ: 'proj_inputs_fehler', fehler: (e as Error).message }));   // audio inputs: the places follow the assignment
  } }));   // I08: /geraete
  let seitenZiele: (Bereich & { stand(): Record<string, number> }) | null = null;   // built below; GET /lernen shows its counters
  let pultKarte: PultKarte | null = null;   // built below; the learn flow asks it for the resolved name of a table it has just written
  const lernBereich = lernenBereich(this.bereichKontext(), { ...(opt.lernen ?? {}), seitenziele: () => seitenZiele?.stand() ?? {}, kartenName: (n) => pultKarte?.lernName(n) ?? n });
  this.router.melde(lernBereich);   // S19: /lernen
  this.proj.sitzung.reglerLernen = { pruefeBereit: () => lernBereich.pruefeBereit(), arme: (p) => lernBereich.arme(p), wartet: () => lernBereich.wartet(),
    abbrechen: () => lernBereich.abbrechen(), loesche: (p) => lernBereich.loesche(p),
    gelernt: () => new Set(lernBereich.speicher.lies().zuordnungen.map((z) => z.pfad)) };   // strand 2 task 2.4: the knob learn route of a plugin stage
  // controller presets and follow: /controller/*; re-resolves on the kern event /e/graph, on every change of the open project and on a change of the devices file
  const controller = controllerBereich(this.bereichKontext(), lernBereich, { geraeteKonfig: opt.lernen?.geraeteKonfig, werk: opt.lernen?.werkOrdner, nutzer: opt.lernen?.presetOrdner, zugang: this.proj.zugang, pluginSeiten: this.proj.zugang.pluginSeiten, tasten: tastenArm, haltSpuren: () => maschine.offeneSpuren(), kitNoten: (kit) => { const n = gmNotenVon(opt.kits ?? kitsOrdnerVorgabe(), kit); return n === null ? null : [...n].sort((a, b) => a - b); },
    rackNoten: (strom) => rackNotenVon(opt.kits ?? kitsOrdnerVorgabe(), (st) => this.musterOrdner(st), strom),
    fokusDatei: fokusDatei(lernBereich.speicher.ordner), projektSlug: () => this.proj.zugang.offen()?.slug ?? null });   // S3: the focus survives a restart
  this.router.melde(controller);
  // the desk map with erz/<n> resolved onto the strom tracks of the strudel module (pult_map.ts): loaded again whenever the project changes
  const karte = pultKarte = new PultKarte(this.bereichKontext(), { ordner: lernBereich.speicher.ordner, pult: () => aktivesPult(inst), graphArt: (k) => this.graphArt(k), hostSlot: (z) => this.hostSlot(z) });
  this.proj.zugang.beiStand(() => { void karte.abgleich(); });
  this.router.melde(pultBereich(this.bereichKontext(), { zugang: this.proj.zugang, pult: () => aktivesPult(inst), karte }));   // the APC20 in PRODUCTION: /controller/ansicht, /controller/pult (pult_production.ts)
  const s8View = s8ViewArea(this.bereichKontext());   // what the S8 screens show: /controller/s8/view (s8_view.ts)
  this.router.melde(s8View);
  this.s8View = () => s8View.view();
  controllerAnstoss = () => { void lernBereich.faktorenAnwenden().catch((e) => opt.log?.({ typ: 'lernen_fehler', fehler: (e as Error)?.message ?? String(e) } as never)); void controller.anstoss(); };   // a place's encoder factor may have changed: the tables follow
  controllerAufnahme = () => { void controller.aufnahmeAnstoss(); };
  this.proj.zugang.beiStand(() => controllerAnstoss());
  this.hostSlot = (z) => z in new HostSpeicher(lernBereich.speicher.ordner).lies().ziele;   // read when asked: only a bk row without a graph gets here
  this.router.melde(hostlernenBereich(this.bereichKontext(), lernBereich, { ordner: lernBereich.speicher.ordner }));   // host learn: /lernen/host, host_ziele.json next to lernen.json
  const hand = new HandRows();   // the one writer of his grip and of held rows: XY pad, desk, send throws (hand_rows.ts)
  const xyPad = xyPadBereich(this.bereichKontext(), xyPadZugang.call(this, hand));   // the XY pad of the effect centre: /xy-pad
  this.router.melde(xyPad);
  this.padStop = () => xyPad.stop();
  const fahrplan = fahrplanBereich(this.bereichKontext(), fahrplanZugang.call(this));   // the visible plan with NOT: /fahrplan, /fahrplan/taste
  this.router.melde(fahrplan);
  this.planHalt = (grund) => fahrplan.halt(grund);
  this.planNachNeustart = () => fahrplan.nachNeustart();
  // dub throws and drops held on controllers, and the morph fader: /controller/desk, /controller/desk/hold, /controller/desk/arm, /controller/desk/morph
  desk = deskArea(this.bereichKontext(), { hand, file: () => path.join(this.hotcueOrdner(), 'desk_held.json'), machine: () => maschine,
    moved: (p, v) => this.snap?.row(p, v, this.quelle() as Source),
    fx3Assigned: () => Object.values(this.stand.fxZuweisung.at(-1) ?? {}).some(Boolean),   // the last assignable unit is the FX3 remix
    agentBack: (p) => takeAgentHold(this, p) });
  setHandHolds(this, (p) => hand.ledger.has(p));
  this.router.melde(desk);
  this.handWrote = (p) => desk?.handWrote(p);
  const snap = new SnapArea(this.bereichKontext(), snapAccess.call(this, () => maschine));   // tweak and snap back: /snap-back and the learned keys modul/snap/<place>
  this.router.melde(snap);
  this.snap = snap;
  seitenZiele = lernzieleBereich(this.bereichKontext(), { blend: () => live.blend, aufnahme: () => maschine, rack: () => rack.lernen, verhalten: () => ({ greife: (z: string, w: number) => this.verhaltenGreife(z, w) }), schwarm: () => ({ greife: (z: string, w: number) => this.schwarmKnopfGreife(z, w) }), riser: () => riser, pad: () => xyPad, desk: () => desk ?? undefined, snap: () => snap, life: () => life, grab: () => grabArea, plan: () => fahrplan,
    throws: () => ({ lies: (p: string) => this.stand.regler[p], setze: async (p: string, nach: number, grip: boolean) => {   // like a desk key: late runs, a knob lets go
      const ctx = this.bereichKontext(), [id] = hand.write((a, f) => ctx.sende(a, f), [{ pfad: p, wert: nach }], { grip });
      return quittungOk(await ctx.warteQuittung(id!));
    } }), hand,
    throwsFile: () => path.join(this.hotcueOrdner(), 'throws_held.json'), throwsAgentBack: (p) => takeAgentHold(this, p) });
  this.router.melde(seitenZiele);   // learn page targets (/e/seitenziel)
  this.router.melde(registerBereich(this.bereichKontext(), { ordner: lernBereich.speicher.ordner, aktiv: () => aktivesPult(inst), midiPort: () => lernBereich.midiPort(), host: () => new HostSpeicher(lernBereich.speicher.ordner).lies().ziele }));   // controller register: /register
  this.router.melde(presets);   // 1.16: /presets (presets/area.ts), built above so that the project command preset_anwenden reads its store
  this.router.melde(kollektionenBereich(this.bereichKontext(), opt.kollektionen ?? {}));   // 1.16 rest: /kollektionen (collections/area.ts)
  tagsB = tagsBereich(this.bereichKontext(), { katalog: opt.katalog ?? katalogVorgabe(opt.mediathek ?? mediathekVorgabe()),
    quellen: echteQuellen({ presets: presets.speicher, projekte: (() => { const pr = new Projekte(opt.proj?.wurzel ?? projektWurzelVorgabe(instanz())); return { wurzelPfad: pr.wurzelPfad, liste: () => pr.liste(), lies: (sl: string) => pr.lies(sl), liesAsync: (sl: string) => liesProjektDatei(pr.wurzelPfad, sl) }; })(),
      kitsOrdner: () => opt.kits ?? kitsOrdnerVorgabe(), loopOrdner: () => this.loopOrdner(), listeLoops: leseLoops,
      katalogSha: (mid) => this.katalogEintrag(mid)?.sha ?? null, schnitt: (id) => liesSchnitt(id, { ordner: opt.samplerOrdner }) }), ...(opt.tags ?? {}) });
  this.router.melde(tagsB);   // B19..B21: /tags, tags.sqlite next to the catalogue (tags/area.ts)
  this.nmlTakeover = new NmlTakeover({ storeFile: () => path.join(this.hotcueOrdner(), 'nml_import.json'), bestand: this.opt.bestand, library: () => this.katalog.trackFiles(),
    pathsOf: (sha) => this.katalog.eintraegeMid(sha.slice(0, 16)).flatMap((z) => (z.sha === sha && z.pfad ? [z.pfad] : [])),
    collections: () => this.kollektionSpeicher(), tags: () => tagsB?.speicher, log: (z) => opt.log?.(z) });
  this.router.melde(nmlBereich(this.bereichKontext(), this.nmlTakeover, { port: () => this.opt.port, afterApply: () => bringToLoadedDecks(this) }));   // /import/nml, /nml/read, /nml/apply
  this.tagsStopp = () => { tagsB?.bezuege?.stopp(); tagsB?.speicher.schliesse(); };   // close(): no further slice, then the tag store handle is closed
  // media browser B4: GET /suche asks the sources the shelf already has (catalogue, graphs, sampler lists, presets, modules), each with its own search
  this.router.melde(sucheBereich(this.bereichKontext(), {
    projekt: () => this.proj.zugang.offen()?.projekt ?? null,
    quellen: baueQuellen({
      katalog: this.katalog,
      fehlend: (typ) => this.katalog.ordnerSummen(typ).ordner.filter((o) => !this.erreichbar.ordnerDa(o.pfad)).map((o) => o.pfad),
      rang: () => rangVon(this.kollektionSpeicher()),
      zeile: (z, favorit) => ({ ...this.stoebernTreffer(z, new Set()), favorit }),
      graphen: () => listeGraphen(undefined, { ordner: opt.samplerOrdner, katalogName: (sha) => this.katalog.anzeigeName(sha) }).graphen,
      instrumente: () => listeInstrumente({ ordner: opt.samplerOrdner }).map(instrumentZeile),
      schnitte: () => listeSchnitte({ ordner: opt.samplerOrdner }).map(schnittKurz),
      presets: (q) => presets.speicher.liste({ q }).map(({ notiz: _n, ...e }) => e),
      module: () => this.proj.sitzung.liste().j as unknown as Record<string, unknown>[],
    }),
  }));
  // standstill reading: which sounding stream and the mixer last changed, how many bars ago (GET /bewegung)
  this.router.melde(bewegungBereich(this.bereichKontext(), { buch: this.bewegung,
    bpm: () => { const b = Number((this.kern.uhr as unknown as { bpm?: number } | null)?.bpm); return b > 0 ? b : null; },
    proTakt: () => this.proTakt(),
    stroeme: () => ALLE_STROEME.filter((st) => !istBkStrom(st) || this.erzeugerLebt(st)).flatMap((st) => {
      const m = leseMusterStand(this.musterOrdner(st));
      return m.text.trim() === '' ? [] : [{ kanal: STROM_KANAL[st as keyof typeof STROM_KANAL], musterMs: typeof m.zeit === 'number' ? m.zeit : null }];
    }) }));
  this.runArea = runBereich.call(this, maschine);   // GET/POST /run: named parts over all places
  this.router.melde(this.runArea);
  this.router.melde(setBuchBereich(this.bereichKontext(), { buch: this.setBuch, aufnahme: () => setBuchTeile.aufnahme() }));   // set journal: kern events and the 250 ms poll while a recording runs
  this.router.melde(setProjektBereich(this.bereichKontext(), { ordner: () => mitschnittOrdnerVorgabe(instanz()), laeuft: () => mitschnittLaeuft(path.join(shmOrdner(instanz()), 'mitschnitt.json'), instanz()),
    projekte: this.proj.sitzung.projekte, projektOrdner: (slug) => this.proj.zugang.projektOrdner(slug), seriell: (f) => this.proj.sitzung.seriell(f), log: (z) => opt.log?.(z) }));   // POST /mitschnitt/projekt: a recorded set becomes a project
  // counter per voice (W26): the same events as the book above (graph changes), the pattern files for first sight, GET and POST /gewissen
  this.bewegung.hoere((kanal, quelle) => {
    const n = quelle === 'graph' || quelle === 'regler' ? stromVonKanal(kanal) : null;
    if (n === null) return;
    if (quelle === 'graph') this.gewissen.material(n, 'graph');
    else this.gewissen.fahrt(n, (st) => this.gewissenRolle(st));   // S6b: a ramp on a knob of the graph is a sound ride
  });
  this.gewissenSehen = (ausser) => this.gewissen.beobachte(ALLE_STROEME.filter((st) => st !== ausser && (!istBkStrom(st) || this.erzeugerLebt(st))).map((st) => ({ strom: st, text: leseMusterStand(this.musterOrdner(st)).text })));
  const rolleVon = (st: number) => {
    const ziel = this.erzeugerLebt(st) ? leseLebt(this.musterOrdner(st))?.ziel : null;
    return standardRolle({ strom: st, ziel: typeof ziel === 'string' ? ziel : null, graph: this.stand.graphen_geladen[STROM_KANAL[st as keyof typeof STROM_KANAL]] ?? null });
  };
  this.gewissenRolle = rolleVon;
  this.setWatch = new SetWatchRun(setWatchStudio.call(this, () => ({ ...studioView(), streamLabel: (n) => String(n) })));
  this.setWatch.start();
  this.router.melde(gewissenBereich(this.bereichKontext(), { buch: this.gewissen, vorschlag: rolleVon, sehen: () => this.gewissenSehen(null), gestoppt: () => this.kiGestoppt, set: this.setWatch }));
  // library plan task 13: /vorbereitung (runner state, start/stop/pause, queue, ruhe.json). `musikLaeuft` is the deck/arrangement test of
  // the page; the stream test and the master level of the ear reader add the sources it does not see (decision 4 of the plan).
  // The timer is armed by the live studio only (or by the switch).
  const vorbereitung = vorbereitungBereich(this.bereichKontext(), {
    ordner: () => vorbereitungOrdnerVorgabe(inst), instanz: inst, lebt: () => !this.gestoppt, cacheMs: 2000,
    klingt: {
      deck: () => this.musikLaeuft(),
      strom: () => this.proj.sitzung.lage.djLaeuft(),
      arrangement: () => { const st = this.proj.sitzung.lage.arr?.status; return st === 1 || st === 2; },
      master: masterMesser(() => this.ohr.alle(OHR_K.master), () => Date.now()),
    },
    einheiten: systemdEinheiten({ instanz: inst, python, cwd: path.join(REPO, 'djk') }),
    missing: this.workshopHint,
    auftrag: auftragPerPython({
      python, cwd: path.join(REPO, 'djk'), instanz: inst, db: () => opt.mediathek ?? mediathekVorgabe(), quellen: () => festerPfad('quellen'),
    }),
    ausblendbar: (kopien, aus) => this.katalog.ausblendbar(kopien, aus),
    pflege: pflegePerPython({
      python, cwd: path.join(REPO, 'djk'), instanz: inst, db: () => opt.mediathek ?? mediathekVorgabe(), quellen: () => festerPfad('quellen'),
    }),  });
  this.router.melde(vorbereitung);
  queueMicrotask(() => { void vorbereitung.start(); });   // after the constructor: the stand the sources read exists by then
}
