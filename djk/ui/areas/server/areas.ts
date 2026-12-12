// The wiring of the areas (Bereiche) in the constructor of Oberflaeche: everything the constructor does after the kern, router and hand objects stand.
// Moved unchanged out of the constructor (pure move); it runs at the same place, with the same locals handed in.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { alsFloat32, TransientenLager } from '../../project/transients.ts';
import { KernWeg } from '../proj/core_path.ts';
import { type Bereich } from '../../http/router.ts';
import { projBereich } from '../proj/area.ts';
import { geraeteBereich } from '../devices/area.ts';
import { lernenBereich } from '../learn/area.ts';
import { controllerBereich } from '../controller/sequences.ts';
import { pultBereich } from '../controller/pult_production.ts';
import { neuerTastenArm } from '../controller/tasten.ts';
import { lernzieleBereich } from '../lernziele/area.ts';
import { hostlernenBereich } from '../hostlernen/area.ts';
import { HostSpeicher } from '../hostlernen/store.ts';
import { registerBereich, aktivesPult } from '../controller/register.ts';
import { PultKarte } from '../controller/pult_map.ts';
import { presetInhaltVon, presetsBereich } from '../../presets/area.ts';
import { PresetSpeicher } from '../../presets/store.ts';
import { PresetVorhoerer } from '../../presets/prelisten.ts';
import { kollektionenBereich } from '../../collections/area.ts';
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
import { konfigOrdner, shmSendung } from '../../../sendung/paths_sendung.ts';
import { liveBereich } from '../live/export.ts';
import { loopdeckBereich } from '../live/loopdeck.ts';
import { maschinenBereich } from '../live/machine.ts';
import { sessionBereich } from '../live/session.ts';
import { loopsetsBereich } from '../live/loopsets.ts';
import { bewegungBereich } from '../live/bewegung.ts';
import { gewissenBereich, standardRolle } from '../live/gewissen.ts';
import { leseMusterStand, leseLebt } from '../../../generator/src/pattern_state.mjs';
import { ALLE_STROEME, STROM_KANAL, istBkStrom, stromVonKanal } from '../../../contract/streams.ts';
import { renderPegelMesser } from '../live/level.ts';
import { pluginsBereich } from '../plugins/area.ts';
import { PluginIndex } from '../../plugins/index.ts';
import { leseLoops } from '../../loops.ts';
import { REPO, REPO_PFADE, instanz, shmOrdner, kitsOrdnerVorgabe, loopOrdnerVorgabe, analyseVorgabe, importeOrdnerVorgabe, mitschnittOrdnerVorgabe, setmitschnittProgramm, notenProgramm, katalogUmgebung, vorhoerCacheVorgabe } from '../../paths.ts';
import { WerkstattAnalyse } from '../proj/analysis.ts';
import { kanalOffen } from '../../hand_operation.ts';
import { Katalog, katalogVorgabe } from '../../catalog.ts';
import { Quellen } from '../../sources.ts';
import { quellenBereich } from '../quellen/area.ts';
import { importeBereich } from '../importe/area.ts';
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
import { modulBasisVon } from '../../server_kopf.ts';
import { vorbereitungBereich, systemdEinheiten, auftragPerPython, pflegePerPython, masterMesser } from '../vorbereitung/area.ts';
import { vorbereitungOrdnerVorgabe } from '../../paths.ts';
import { K as OHR_K } from '../../ear.ts';
import type { Oberflaeche } from '../../server.ts';
import type { ServerOptionen } from '../../server_kopf.ts';

export function verdrahteBereiche(this: Oberflaeche, opt: ServerOptionen, python: string, inst: string): void {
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
  ordnerEinlesen = new OrdnerEinlesen({ quellen: this.quellen, job: this.katalogJob, db: () => opt.mediathek ?? mediathekVorgabe(),
    auftrag: auftragPerCli({ python, cwd: path.join(REPO, 'djk'), env: { CYPHERDJ_INSTANZ: inst }, db: () => opt.mediathek ?? mediathekVorgabe(),
      quellen: () => festerPfad('quellen') }), log: (z) => opt.log?.(z) });   // /quellen/einlesen
  const importRegister = new ImportRegister();   // imports the catalogue does not know yet; clip_neu reads it (proj below)
  this.importDienst = new ImportDienst({ python, register: importRegister, importeOrdner: () => importeOrdnerVorgabe(), projektAudioOrdner: () => { const o = this.proj.zugang.offen(); return o ? path.join(o.ordner, 'audio') : null; },
    nachImport: katalogNachImport(this.katalogJob, () => importeOrdnerVorgabe()) });   // an accepted import registers the importe folder once and asks for one build
  this.router.melde(importeBereich(this.bereichKontext(), this.importDienst, { port: () => this.opt.port }));   // /import/datei
  this.router.melde(katalogBereich(this.bereichKontext(), this.katalogJob));   // /bibliothek/bauen, /bibliothek/stand, /bibliothek/midi
  this.einsammler = new Einsammler({ wechselplatte: (p) => this.quellen.wechselplatte(p), frei: () => this.proj.sitzung.lage.arr !== null && this.proj.sitzung.lage.arr.status === 0 && !this.proj.sitzung.lage.djLaeuft(),   // the page's own question: deck, loop box, stream
    log: (z) => opt.log?.(z) });
  const analyseOrdner = opt.analyse !== undefined ? opt.analyse : analyseVorgabe(inst);
  const analysierer = analyseOrdner ? new WerkstattAnalyse({ python, cwd: REPO_PFADE.werkstatt, ablage: analyseOrdner, modul: opt.einleserModul, log: opt.log }) : null;
  // browser plan 6: the preset preview service (offline render, cache) and the headphone previewer; one store is shared with the PRESETS routes
  const presetSpeicher = opt.presets?.speicher ?? new PresetSpeicher(opt.presets ?? {});
  const presetVorhoerer = opt.presets?.vorhoerer ?? new PresetVorhoerer({ speicher: presetSpeicher, cacheOrdner: vorhoerCacheVorgabe(inst),
    loopsDatei: path.join(REPO, 'djk', 'starter', 'loops.json'), starterWavOrdner: path.join(os.homedir(), '.local', 'share', 'cypherdj', 'starter', 'klaenge', 'loops'),
    graphenOrdner: graphenOrdner(), kitOrdner: opt.kits ?? kitsOrdnerVorgabe(), log: (z) => opt.log?.({ typ: 'preset_vorhoeren', ...z }) });
  const presets = presetsBereich(this.bereichKontext(), { ...(opt.presets ?? {}), speicher: presetSpeicher, port: () => this.opt.port, vorhoerer: presetVorhoerer, spiele: opt.presets?.spiele ?? ((e, klick) => this.vorhoeren.spiele(e, klick)), neuerKlick: opt.presets?.spiele ? undefined : () => this.vorhoeren.neuerKlick(), projekt: () => this.proj.zugang.offen()?.projekt ?? null, graphVon: (kanal) => this.stand.graphen_geladen[kanal] });   // 1.9 (O28): built first, the project command preset_anwenden reads its store
  const pluginIndex = new PluginIndex({ python, ...opt.plugins, log: opt.log, bei: (scan) => this.bereichKontext().verteile({ a: 'plugins', f: { scan } }) });
  this.proj = projBereich(this.bereichKontext(), { importRegister, loopOrdner: () => this.loopOrdner(), pluginIndex: (id) => pluginIndex.finde(id), presetLies: (id) => presetInhaltVon(presets.speicher, id), katalog: opt.katalog ?? katalogVorgabe(opt.mediathek ?? mediathekVorgabe()), mediathek: opt.mediathek ?? mediathekVorgabe(),
    wirtOrdner: () => this.wirtBasis(), analyse: analyseOrdner, analysierer, bestand: opt.korrekturen !== undefined ? opt.korrekturen : (inst === '' ? opt.bestand : null), kanalOffen: (k) => this.kanalGeoeffnet(k), einsammler: this.einsammler, samplerOrdner: () => opt.samplerOrdner,
    inhaltPlatziert: (sha, pfad) => { void this.inhalt?.analyse.platziert?.(sha, pfad); },   // content model slice 1 (task 9): the trigger on placement; the job is built further down
    inhaltOnsets: (sha) => onsetsSekunden(inhaltZugang.liesSync(sha, 'onsets') as Umschlag | null),   // slice 2 (task 6): the store's onsets feed BEATS and the warp; `inhaltZugang` is built below
    inhalt: () => inhaltZugang,   // content model slice 2 (task 4): the warp reads the store; built further down
    ...opt.proj });
  this.router.melde(this.proj);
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
    kartenZustand: () => this.ausgabe.ausgabe.kartenZustand });   // 1.8: /proj/aufnahme; the map state is the one the output area mirrors
  this.router.melde(this.aufnahme);
  let tagsB: ReturnType<typeof tagsBereich> | undefined;   // built further down; the stems hook reads it when a placement happens
  this.router.melde(versionenBereich(this.bereichKontext(), this.proj.sitzung));   // B10: /proj/versionen, /proj/version_sichern, /proj/version_zurueck
  this.router.melde(rettungBereich(this.bereichKontext(), this.proj.zugang));   // B11: POST /proj/gerettet_platzieren
  starteRettung(this.proj.zugang, this.bereichKontext());                       // B11: rescue left run files when a project opens
  this.stems = stemsBereich(this.bereichKontext(), this.proj.zugang, { python, cwd: REPO_PFADE.werkstatt, bezug: (a, v, n) => { tagsB?.speicher.meldeBezug(a, v, n); },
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
    lauf: { programm: [python, '-m', 'inhalt.run'], cwd: path.join(REPO, 'djk'), ...opt.inhalt?.lauf },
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
    katalogLoop: (sha) => this.katalogFuerDeck(sha), deckLoop: (deck) => this.deckLoopAusschnitt(deck) });
  this.router.melde(loopdeck);
  // groove machines S5: /maschine/*; the session gates of a new machine are the ones of a SEQ deck (a playing deck, an open channel)
  const maschine = maschinenBereich(this.bereichKontext(), this.proj.zugang, {
    deckLaeuft: (n) => { const st = this.deckStand(n); return st !== null && Number(st.z.status) >= 2; }, kanalOffen: (k) => this.kanalGeoeffnet(k),
    tastenSpur: () => tastenArm.spur() });
  this.router.melde(maschine);
  this.proj.sitzung.maschinenLauf = () => maschine.modulLauf();   // the render plays what the machine runs now (spec R1)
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
  // browser plan 5: /kits (list, export, import; rename, copy, delete, preview and from-folder follow); the same kit folder as the sampler kit route
  this.router.melde(kitsBereich(this.bereichKontext(), { kitsOrdner: opt.kits ?? kitsOrdnerVorgabe(), projektOrdner: () => this.proj.zugang.offen()?.ordner ?? null, port: () => this.opt.port,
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
  // wave edit core: /wave/* (ops on an audio clip, a range as a clip or as pads of a kit); writes the project through the session like POST /proj/aendern
  this.router.melde(waveBereich(this.bereichKontext(), { zugang: this.proj.zugang, kits: opt.kits ?? kitsOrdnerVorgabe(), worte: this.worte }));
  // journey tours task 2: /mitschnitt (REC MIX): the recorder runs in its own user unit and only reads the core's ring
  // set to project: the set journal beside every recording (areas/mitschnitt/set_buch.ts); its area is registered next to bewegungBereich below
  const setBuchTeile = baueSetBuch({
    uhr: () => { const u = this.kern.uhr as unknown as { beat?: unknown; bpm?: unknown; sample?: unknown } | null; return u && Number.isFinite(Number(u.beat)) ? { beat: Number(u.beat), bpm: Number(u.bpm), sample: Number(u.sample ?? 0) } : null; },
    stroeme: () => ALLE_STROEME.filter((st) => !istBkStrom(st) || this.erzeugerLebt(st)), musterOrdner: (st) => this.musterOrdner(st),
    regler: () => this.stand.regler, graphen: () => this.stand.graphen_geladen, wirt: () => this.leseWirtMeldungen() as Record<string, unknown>,
    taktart: () => [this.proTakt(), 4],
    liveProjekt: () => { const o = this.proj.zugang.offen(); if (o?.slug === LIVE_SLUG) return o.projekt; try { return this.proj.zugang.liesProjekt(LIVE_SLUG); } catch { return null; } },
    liveOrdner: () => { try { return this.proj.zugang.projektOrdner(LIVE_SLUG); } catch { return null; } },
    zustandsDatei: path.join(shmOrdner(instanz()), 'mitschnitt.json'), instanz: instanz(), log: (z) => opt.log?.(z) });
  this.setBuch = setBuchTeile.buch;
  this.router.melde(mitschnittBereich(this.bereichKontext(), { ordner: () => mitschnittOrdnerVorgabe(instanz()), zustandsDatei: path.join(shmOrdner(instanz()), 'mitschnitt.json'),
    programm: setmitschnittProgramm, instanz: instanz(), kernDa: () => this.kern.zustand === 'verbunden',
    beiStart: (datei) => setBuchTeile.beiStart(datei), beiStopp: (datei) => setBuchTeile.beiStopp(datei) }));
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
  this.router.melde(pluginsBereich(this.bereichKontext(), pluginIndex, { insertParameter: (id) => this.proj.sitzung.insertParameter(id),
    insertFenster: (id, d, q) => this.proj.sitzung.insertFenster(id, d, q),
    geraetParameter: (id) => this.proj.sitzung.geraetParameter(id), geraetParam: (id, d, q) => this.proj.sitzung.geraetParam(id, d, q), geraetIst: (id, n) => this.proj.sitzung.geraetIst(id, n),
    geraetFenster: (id, d, q) => this.proj.sitzung.geraetFenster(id, d, q) }, { port: () => this.opt.port, erlaubt: () => erlaubteWurzeln() }));   // 1.11 task 10; plan 6: plugin folders (the roots of the folder picker): /plugins, the parameter list and the window
  let controllerAnstoss: () => void = () => {};   // set below: the devices file may change a place's follow flag or its device
  this.router.melde(geraeteBereich(this.bereichKontext(), { ...(opt.geraete ?? {}), beiAenderung: () => controllerAnstoss() }));   // I08: /geraete
  let seitenZiele: (Bereich & { stand(): Record<string, number> }) | null = null;   // built below; GET /lernen shows its counters
  let pultKarte: PultKarte | null = null;   // built below; the learn flow asks it for the resolved name of a table it has just written
  const lernBereich = lernenBereich(this.bereichKontext(), { ...(opt.lernen ?? {}), seitenziele: () => seitenZiele?.stand() ?? {}, kartenName: (n) => pultKarte?.lernName(n) ?? n });
  this.router.melde(lernBereich);   // S19: /lernen
  this.proj.sitzung.reglerLernen = { pruefeBereit: () => lernBereich.pruefeBereit(), arme: (p) => lernBereich.arme(p), wartet: () => lernBereich.wartet(),
    abbrechen: () => lernBereich.abbrechen(), loesche: (p) => lernBereich.loesche(p),
    gelernt: () => new Set(lernBereich.speicher.lies().zuordnungen.map((z) => z.pfad)) };   // strand 2 task 2.4: the knob learn route of a plugin stage
  // controller presets and follow: /controller/*; re-resolves on the kern event /e/graph, on every change of the open project and on a change of the devices file
  const controller = controllerBereich(this.bereichKontext(), lernBereich, { geraeteKonfig: opt.lernen?.geraeteKonfig, werk: opt.lernen?.werkOrdner, nutzer: opt.lernen?.presetOrdner, zugang: this.proj.zugang, tasten: tastenArm });
  this.router.melde(controller);
  // the desk map with erz/<n> resolved onto the strom tracks of the strudel module (pult_map.ts): loaded again whenever the project changes
  const karte = pultKarte = new PultKarte(this.bereichKontext(), { ordner: lernBereich.speicher.ordner, pult: () => aktivesPult(inst), graphArt: (k) => this.graphArt(k) });
  this.proj.zugang.beiStand(() => { void karte.abgleich(); });
  this.router.melde(pultBereich(this.bereichKontext(), { zugang: this.proj.zugang, pult: () => aktivesPult(inst), karte }));   // the APC20 in PRODUCTION: /controller/ansicht, /controller/pult (pult_production.ts)
  controllerAnstoss = () => { void controller.anstoss(); };
  this.proj.zugang.beiStand(() => controllerAnstoss());
  this.router.melde(hostlernenBereich(this.bereichKontext(), lernBereich, { ordner: lernBereich.speicher.ordner }));   // host learn: /lernen/host, host_ziele.json next to lernen.json
  seitenZiele = lernzieleBereich(this.bereichKontext(), { blend: () => live.blend });
  this.router.melde(seitenZiele);   // learn page targets (/e/seitenziel)
  this.router.melde(registerBereich(this.bereichKontext(), { ordner: lernBereich.speicher.ordner, aktiv: () => aktivesPult(inst), midiPort: () => lernBereich.midiPort(), host: () => new HostSpeicher(lernBereich.speicher.ordner).lies().ziele }));   // controller register: /register
  this.router.melde(presets);   // 1.16: /presets (presets/area.ts), built above so that the project command preset_anwenden reads its store
  this.router.melde(kollektionenBereich(this.bereichKontext(), opt.kollektionen ?? {}));   // 1.16 rest: /kollektionen (collections/area.ts)
  tagsB = tagsBereich(this.bereichKontext(), { katalog: opt.katalog ?? katalogVorgabe(opt.mediathek ?? mediathekVorgabe()),
    quellen: echteQuellen({ presets: presets.speicher, projekte: (() => { const pr = new Projekte(opt.proj?.wurzel ?? projektWurzelVorgabe(instanz())); return { wurzelPfad: pr.wurzelPfad, liste: () => pr.liste(), lies: (sl: string) => pr.lies(sl), liesAsync: (sl: string) => liesProjektDatei(pr.wurzelPfad, sl) }; })(),
      kitsOrdner: () => opt.kits ?? kitsOrdnerVorgabe(), loopOrdner: () => this.loopOrdner(), listeLoops: leseLoops,
      katalogSha: (mid) => this.katalogEintrag(mid)?.sha ?? null, schnitt: (id) => liesSchnitt(id, { ordner: opt.samplerOrdner }) }), ...(opt.tags ?? {}) });
  this.router.melde(tagsB);   // B19..B21: /tags, tags.sqlite next to the catalogue (tags/area.ts)
  this.tagsStopp = () => { tagsB?.bezuege?.stopp(); tagsB?.speicher.schliesse(); };   // close(): no further slice, then the tag store handle is closed
  // media browser B4: GET /suche asks the sources the shelf already has (catalogue, graphs, sampler lists, presets, modules), each with its own search
  this.router.melde(sucheBereich(this.bereichKontext(), {
    projekt: () => this.proj.zugang.offen()?.projekt ?? null,
    quellen: baueQuellen({
      katalog: this.katalog,
      fehlend: (typ) => this.katalog.ordnerSummen(typ).ordner.filter((o) => !this.erreichbar.ordnerDa(o.pfad)).map((o) => o.pfad),
      rang: () => rangVon(this.kollektionSpeicher()),
      zeile: (z, favorit) => ({ ...this.stoebernTreffer(z, new Set()), favorit }),
      graphen: () => listeGraphen(undefined, { ordner: opt.samplerOrdner }).graphen,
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
  this.router.melde(gewissenBereich(this.bereichKontext(), { buch: this.gewissen, vorschlag: rolleVon, sehen: () => this.gewissenSehen(null), gestoppt: () => this.kiGestoppt }));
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
    auftrag: auftragPerPython({
      python, cwd: path.join(REPO, 'djk'), instanz: inst, db: () => opt.mediathek ?? mediathekVorgabe(), quellen: () => festerPfad('quellen'),
    }),
    ausblendbar: (kopien, aus) => this.katalog.ausblendbar(kopien, aus),
    pflege: pflegePerPython({
      python, cwd: path.join(REPO, 'djk'), instanz: inst, db: () => opt.mediathek ?? mediathekVorgabe(), quellen: () => festerPfad('quellen'),
    }),
    planen: inst === '' || process.env.CYPHERDJ_VORBEREITUNG_EINHEITEN === '1',
  });
  this.router.melde(vorbereitung);
  queueMicrotask(() => { void vorbereitung.start(); });   // after the constructor: the stand the sources read exists by then
}
