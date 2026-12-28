// Module-level code of server.ts (plan 2026-11-15-backlog-tech-release, task 9): constants, types and pure helpers, moved unchanged.
import fs from 'node:fs';
import type { TagsBereichOptionen } from './tags/area.ts';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { reglerInfo } from '../conductor/src/controls_info.ts';
import { pultMixIndexListe, pultPlayerNumbers, isPlayer, entityAlternation, listPattern, numberPattern, pultBkN, playerOfPlace, pultStreamSendTargets, pultSendNumbers, PULT_ALIAS_STROEME, pultStreamReturns, pultContainerPfad, pultFaderDefault, pultFaderClosedDb, pultChainExtraSlots } from '../contract/pult.ts';
import { chainSlotOf } from './chain.ts';
import { uncaptured } from './public/pult_derived.js';
import { SLUG } from './collection.ts';
import type { ProjOptionen } from './areas/proj/area.ts';
import type { GeraeteOptionen } from './areas/devices/area.ts';
import type { LernenOptionen } from './areas/learn/area.ts';
import type { PresetOptionen } from './presets/area.ts';
import type { KollektionBereichOptionen } from './collections/area.ts';
import type { StemsOptionen } from './areas/proj/stems.ts';
import type { VoxOptionen } from './areas/sampler/vox_routes.ts';
import type { NotenOptionen } from './areas/proj/notes.ts';
import type { InhaltAnalyse } from './areas/inhalt/analysis_schnitt.ts';
import type { AnalyseLaufOptionen } from './inhalt/analysis.ts';
import { modulBasis } from './project/module_storage.ts';
import type { ScanBefehl } from './plugins/index.ts';
import type { ImportOptionen } from './loop_import.ts';
import { REPO } from './paths.ts';
import { type Fassung, hatHandEins } from './deck_operation.ts';
import { Vorhoeren } from './prelisten.ts';
import type { MusterPlan, Fahrt } from './track.ts';
import { MAX_SCHLEIFE_TAKTE, type Spur } from './track.ts';
import type { MachinePlan, MachineSent } from './track_machine.ts';
import type { AuftragStarter } from './vorbereitung_job.ts';
import { reglerVonGraph } from './graphs.ts';
import { startwerteVon } from './graph_startwerte.ts';

// The main checkout behind a git worktree (its `.git` is a file pointing at .git/worktrees/<n>, whose `commondir` leads
// back to the shared .git). The main checkout itself resolves to itself; a folder without git to null.
export function hauptCheckout(repo: string): string | null {
  const g = path.join(repo, '.git');
  try {
    if (fs.statSync(g).isDirectory()) return repo;
    const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(g, 'utf8'));
    if (!m) return null;
    const gitdir = path.resolve(repo, m[1].trim());
    const common = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim());
    return path.dirname(common);
  } catch { return null; }
}
// Python for waveform.py and the werkstatt jobs (needs numpy, torchaudio for stems): CYPHERDJ_PYTHON, else the werkstatt venv,
// else the venv in the repo root (INSTALL §3: `python3 -m venv .venv`), else the same two venvs of the main checkout (a git
// worktree has no untracked venv; without this step every worktree ran the stems tests on the system python3, 2026-11-04),
// else python3 from the PATH.
export function pythonVorgabe(repo: string = REPO, env: NodeJS.ProcessEnv = process.env): string {
  const venvs = (r: string) => [path.join(r, 'djk', 'workshop', '.venv', 'bin', 'python'), path.join(r, '.venv', 'bin', 'python')];
  const haupt = hauptCheckout(repo);
  const kandidaten = [env.CYPHERDJ_PYTHON, ...venvs(repo), ...(haupt !== null && haupt !== repo ? venvs(haupt) : [])];
  return kandidaten.find((p) => p !== undefined && p !== '' && fs.existsSync(p)) ?? 'python3';
}
// Mixer-Regler des Projekts (spur/*, grp/*, pm/fader) ändern sich nur über das Projekt (Spec 6.22), auf keinem Weg am Projekt vorbei
// 1.10 slice 3: also the sends (spur|grp/<n>/send/<r>) and the return strips (ret/*, Hall values included)
// 1.10 slice 4a/4b/4c: also the insert stages (ins/komp|eq|saett|lim|utility|bk/<n>/*) and the rack macros (rack/<k>/m1..m4)
// The headphone cue of a group (grp/<n>/cue, live modules task 6) and of a track (spur/<n>/pfl, CUE) is no project value: a headphone switch goes to the core,
// from the person and from the agent.
export const ueberProjekt = (pfad: string): boolean => !/^grp\/\d+\/cue$/.test(pfad) && !/^spur\/\d+\/pfl$/.test(pfad)
  && (pfad.startsWith('spur/') || pfad.startsWith('grp/') || pfad.startsWith('ret/') || pfad.startsWith('ins/') || pfad.startsWith('rack/') || pfad === 'pm/fader');
export const ueberProjektText = (pfad: string): string => (pfad.startsWith('rack/')
  ? 'rack macros are changed through the project (/proj/aendern: rack_makro for the value, rack_setzen for the mapping)'
  : pfad.startsWith('ins/')
  ? 'insert stages are changed through the project (/proj/aendern: insert_setzen, insert_param_setzen, insert_an, insert_entfernen, insert_ordnung)'
  : pfad.startsWith('ret/') || pfad.includes('/send/')
  ? 'sends, return strips and Hall values are changed through the project (/proj/aendern: send_setzen, return_aendern)'
  : /^spur\/\d+\/bk\//.test(pfad) ? 'the knobs of a Cypher Modular track are changed through the project (/proj/aendern: geraet_param_setzen); a controller reaches them as a learn target'
  : pfad.startsWith('spur/') ? 'track faders are changed through the project (/proj/aendern, spur_aendern)'
    : 'group and master faders are changed through the project (/proj/aendern: gruppenspur_aendern, master_aendern)');
// Plan live-module task 3: the module store folder; a test instance (a..i) keeps it in /dev/shm, never in the real config folder
export const modulBasisVon = (vorgabe: string | undefined, inst: string): string => vorgabe ?? (inst === '' ? modulBasis() : `/dev/shm/cypherdj-${inst}/module`);
// The pairing file (tablet access): only the live studio keeps it in the real config folder; a test instance (a..i) has its own under /dev/shm, so it never shows
// or changes the owner's paired devices (POST /kopplung/loeschen would write it).
export const kopplungPfadVon = (vorgabe: string | undefined, inst: string): string => vorgabe ?? (inst === '' ? path.join(os.homedir(), '.config', 'cypherdj', 'kopplung.json') : `/dev/shm/cypherdj-${inst}/kopplung.json`);
// Agent keys and the agent log (strand 9): only the live studio uses the real config and state folders; a test instance (a..i) keeps both in /dev/shm.
export const handOrdnerVon = (vorgabe: string | undefined, inst: string): string =>
  vorgabe ?? (inst === '' ? path.join(os.homedir(), '.config', 'cypherdj') : `/dev/shm/cypherdj-${inst}`);
export const handLogOrdnerVon = (vorgabe: string | undefined, inst: string): string =>
  vorgabe ?? (inst === '' ? path.join(os.homedir(), '.local', 'state', 'cypherdj') : `/dev/shm/cypherdj-${inst}`);
export const STROM_MAX_BYTES = 4 * 1024 * 1024;   // unsent bytes per event stream before the stream is closed
export const METER_EVENTS: ReadonlySet<string> = new Set(['/pegel', '/e/ins_gr', '/e/stufe_pegel', '/zustand/komp', '/zustand/mix']);   // the many of the stream
export const METER_WRITE_MS = 25;                 // they leave in one write per this time (server.ts verteile)
export const STRUDEL_ZEITLIMIT_MS = 2000;   // Plan-Review M3
// Wall-clock limit of the pattern check child; tests on a loaded runner raise it via the env (default unchanged).
export const strudelZeitlimitMs = (): number => Number(process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS) || STRUDEL_ZEITLIMIT_MS;

// Tablet access (task 10). Off unless ~/.config/cypherdj/tablet.json says {"an": true}; a test instance (a..i) never reads it and keeps its pairing file in /dev/shm/cypherdj-<i>/ (kopplungPfadVon). Tests give their own paths.
export interface TabletOptionen {
  konfigPfad?: string; kopplungPfad?: string; port?: number;
  schnittstellen?: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>;   // default os.networkInterfaces
  logMs?: number;   // tests: the window of the wrong-pairing-try summary line (default 60 s)
  bindeAn?: string;   // tests only: bind here (127.0.0.1) while the pairing link still names the found address
}

export interface ServerOptionen {
  tablet?: TabletOptionen;
  hand?: { ordner?: string; logOrdner?: string; streng?: boolean };   // agent keys (ordner), call log (logOrdner), strict = a bare cypher header is refused
  linkPort?: number;   // the Link bridge's UDP port on loopback (default ports().linkPort, 47175 + 1000 per test instance)
  port: number; kernPort: number; aboPort: number; leitstandWs: number; bestand: string; arbeitsbestand: string;
  tempo?: number;   // W28 S7: djk-start --tempo BPM (60 to 200): the tempo the kern is set to at its first contact and after every kern start of this run; wins over the stored one
  fassungenDeckel?: number;   // t_9f6d310c: bytes of unheld versions the working stock keeps (default 1 GB, working_inventory.ts FASSUNGEN_DECKEL)
  wiederOeffnenFristMs?: number;   // how long the start waits for the kern before it gives up reopening the remembered project (default 15000)
  quittungFristMs?: number;   // tests without a core: end a receipt wait after this long while no receipt at all arrived (areas/live/controls.ts); unset in operation
  systemstartMs?: number;   // boot time of the machine in epoch ms (tests; default /proc/stat btime), see systemstartMs()
  mutationen?: string[]; log?: (zeile: Record<string, unknown>) => void;
  // Läuft der Kern im Prüfmodus (§19.0)? true/false aus der Konfig (--kern-pruefmodus an|aus), sonst unbekannt:
  // dann lernt der Server es aus der Antwort des Kerns auf /test/hand (Befund 5 der adversarialen Prüfung).
  kernPruefmodus?: boolean | null;
  // Kurve, nach der die Seite Griffe rechnet (public/curves.js): 'kern' (Vorgabe) oder 'attrappe_linear' (Attrappe 13)
  zielKurve?: string;
  loops?: string;  // MVP 2: Loop-Ordner (Vorgabe aus CYPHERDJ_INSTANZ)
  digitalout?: string;  // Glanz 2.1: Standdatei der Digital-Out-Wache
  kits?: string;   // MVP 2 Scheibe 3: Kit-Ordner (Vorgabe ~/.config/cypherdj/kits, wie der Kern)
  kit?: string;    // Basis-Kit des Erzeugers (Vorgabe battery); Zusatz-Kit rec bzw. rec-<i>
  welleCache?: string;  // Plan Oberfläche T2: Vorgabe je Instanz (S5-Review B4): Betrieb ~/.cache/cypherdj/welle, Prüfinstanz /dev/shm/cypherdj-<i>/welle
  welleFfmpeg?: string[];  // Tests: anderer Aufruf statt ffmpeg (z. B. eine langsame Attrappe)
  welleZeitlimit?: (dauerS?: number) => number;  // Tests: Zeitlimit der Dekodierung in ms
  python?: string;      // Vorgabe: pythonVorgabe() (waveform.py braucht numpy)
  plugins?: { datei?: string; scan?: ScanBefehl };   // 1.11 task 10: the plugin index file and the scan command (tests replace both)
  musterOrdner?: string;  // Plan 2: Vorgabe /dev/shm/cypherdj[-i]/erzeuger
  hotcueOrdner?: string;  // Plan E9: Vorgabe ~/.config/cypherdj/hotcues
  rasterOrdner?: string;  // Plan Grid: Vorgabe ~/.config/cypherdj/raster
  huellen?: string;  // Ohr T5: Vorgabe /dev/shm/cypherdj[-i]/huellen
  busRing?: string;  // GET /analyse/live: audio ring, default <shmOrdner>/bus
  scopeRing?: string;  // GET /scope/samples: the live tap ring of the core, default <shmOrdner>/scope
  wirtOrdner?: string;  // Studio S6: Ordner der Wirt-Sockets (Vorgabe /dev/shm/cypherdj[-i])
  preparedDir?: string;   // prepared automation tracks (areas/spur/prepared.ts; default: spuren/ next to the stored session setups)
  fahrplanDatei?: string;   // the visible plan (areas/fahrplan; default: fahrplan.json next to the stored session setups)
  baukastenOrdner?: string;  // Baukasten S2: Ordner der Graphen baukasten-<gruppe>.json (Vorgabe ~/.config/cypherdj[-i])
  sammlungen?: string;   // Sets: folder, default from the storage table (kind sammlungen)
  musterBibliothek?: string;   // S2b: eigene Strudel-Muster, default from the storage table (kind muster)
  musterSets?: string;         // S2b: Muster-Quellen track.mjs und Dirigent-Blöcke, Vorgabe <REPO>/sets
  musterStarter?: string;      // Starter patterns (read-only), default <REPO>/djk/starter/muster; '' = none (tests)
  loopWerkzeug?: ImportOptionen['werkzeug'];   // Tests: Attrappen vor ffmpeg/rubberband des Loop-Imports (S6)
  katalog?: string;      // Browser (Plan 2026-10-10): katalog.sqlite, Vorgabe $CYPHERDJ_KATALOG bzw. neben der Mediathek
  drumWeights?: string;   // weights of the drum pattern detector (default: workshop/werkstatt/drum_pattern.npz); tests give their own
  noteWeights?: string;   // weights of the note reader (default: workshop/werkstatt/note_poly.npz); tests give their own
  stems?: Partial<StemsOptionen>;   // 1.13 Slice 6: Tests biegen zusatzArgs (Prüftrenner, P3) und killMs um
  vox?: Partial<VoxOptionen>;   // P3 vox: tests bend the programs, the time limit and the readable roots of /vox/*
  inhalt?: Partial<Pick<AnalyseLaufOptionen, 'aufnahmeLaeuft' | 'killMs' | 'zeitlimitMs' | 'aufnahmeWacheMs'>> & { analyse?: InhaltAnalyse; lauf?: Partial<AnalyseLaufOptionen['lauf']> };   // content model slice 1 (task 9): tests hand the job or bend its child and times
  noten?: Partial<NotenOptionen>;   // note editor (slice 1, B2): tests bend the program, the network command and the times
  geraete?: GeraeteOptionen;   // I08: Pfade und Erkennung (Tests geben eigene)
  lernen?: LernenOptionen;     // S19: controller folder (lernen.json) and the devices file (Tests give their own)
  tags?: TagsBereichOptionen;   // B19..B21: tag store (default tags.sqlite next to the catalogue); tests give their own
  kollektionen?: KollektionBereichOptionen;   // 1.16 rest: collections folder (default ~/.config/cypherdj[-<i>]/kollektionen); tests give their own
  presets?: PresetOptionen;    // 1.16: preset folders (werk = factory presets/factory, nutzer = user ~/.config/cypherdj[-<i>]/presets), vocabulary and factory register; tests give their own
  proj?: ProjOptionen;   // D1 S2: Projektwurzel, Arbeitsordner (Vorgaben je Instanz, areas/proj/session.ts)
  mediathek?: string;    // Mediathek T2: Vorgabe $CYPHERDJ_MEDIATHEK (nur lesen; fehlt sie: 503 mediathek_fehlt)
  korrekturen?: string;  // Slice 3b: Bestand des Decks für die Eins-Korrekturen; Vorgabe nur im Betrieb: bestand; eine Prüfinstanz (a..i) schreibt nur ausdrücklich
  // plan live-module task 3: the module store; Vorgabe $CYPHERDJ_MODULE / ~/.config/cypherdj/module, a test instance (a..i) uses /dev/shm/cypherdj-<i>/module
  modulOrdner?: string;
  samplerOrdner?: string;   // sampler A1: the cut store (Vorgabe $CYPHERDJ_SAMPLER / ~/.config/cypherdj/sampler); tests give their own
  analyse?: string;      // Slice 3a: Analyse-Ablage (Karten), Vorgabe nur im Betrieb: $CYPHERDJ_ANALYSE, sonst ~/werkstatt/cypher-dj-analyse
  einleserModul?: string;  // Mediathek T2: Python-Modul für POST /mediathek/vorbereiten (Vorgabe werkstatt.einzeln); Python selbst: `python`
  workshopMissing?: () => boolean | Promise<boolean>;  // is preparing impossible (workshop.ts)? default: asked only when neither `python` nor `einleserModul` is given
  auftragStart?: AuftragStarter | null;  // Library plan task 11: starter of the queue command; null starts nothing (tests), undefined is the real one
  vorhoeren?: Vorhoeren;   // S7: Vorhören als Kern-Eingang (Tests: Attrappe statt Vorhörer-Prozess)
  klangBefehl?: string;  // Task 3: Programm für POST /klang (Vorgabe djk/hosts/carla/djk-klang); Tests biegen es auf ein Stub-Skript um
}

// 1.15 A7b: the names of the selector values of spektrum/kanal (index = value; the kern sends the same names as the kanal of /zustand/spektrum)
export const SPEKTRUM_QUELLEN: string[] = ['', ...pultMixIndexListe];   // follows contract/pult.json mix_index (container core)
export const KLANG_GRUPPEN = ['bass', 'melodie'];
export const KLANG_AUS_MAX = 32768, KLANG_ERR_MAX = 8192;

export type Pruefmodus = 'an' | 'aus' | 'unbekannt';

// Drosselung je Schlüssel: höchstens eine Meldung je Intervall, die letzte gewinnt (nachgereicht)
// D1 S2: /zustand/arr 50 Hz beim Spielen, Drossel 50 ms (Spec 3.1)
export const GRAPH_ABGELEHNT = [4, 6, 7, 8];   // quittung states of a refused command (INTERFACES 5.1; 5 = executed late, a positive answer)
export const DROSSEL_MS: Record<string, number> = { '/uhr': 50, '/zustand/deck': 100, '/pegel': 100, '/zustand/komp': 100, '/zustand/arr': 50, '/zustand/ein': 250, '/zustand/rec': 100, '/zustand/mix': 100, '/e/ins_gr': 100, '/e/stufe_pegel': 100,
  '/zustand/spektrum': 40,   // 1.15 A7b: 25 Hz, keyed per source (kanal)
  '/zustand/mod': 40 };   // strand 6 task 1.5/1.8: 25 Hz per modulator, keyed per nr (server.ts)
// The two dynamics reports carry peaks: inside one throttle window they are merged by peak, or every second spike of the core's 20 Hz would be lost.
// Levels take the higher value; a gain change the stronger one with its sign (negative = lift). Every other address keeps "the last one wins".
const higher = (a: number, b: number): number => Math.max(a, b);
const stronger = (a: number, b: number): number => (Math.abs(a) > Math.abs(b) ? a : b);
export const PEAK_MERGE: Record<string, Record<string, (a: number, b: number) => number>> = {
  '/e/stufe_pegel': { ein_db: higher, aus_db: higher }, '/e/ins_gr': { gr_db: stronger } };
/** The waiting report of a window joined with the next one: its fields, with the peak fields merged (a value that is no number does not count). */
export function mergePeaks(rules: Record<string, (a: number, b: number) => number>, waiting: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown> {
  const out = { ...next };
  for (const [field, merge] of Object.entries(rules)) {
    const a = waiting[field], b = next[field];
    if (typeof a === 'number' && Number.isFinite(a)) out[field] = typeof b === 'number' && Number.isFinite(b) ? merge(a, b) : a;
  }
  return out;
}
// /lage container.art: the core's code (/e/container/quelle) as the page reads it
export const CONTAINER_ART = ['leer', 'player', 'modul', 'input'] as const;
/** The `container` list of GET /lage from the art numbers the core reported. The core starts every place on 'player'; a place without a player plays
 *  none, so it reads empty there (D1). */
export const containerLage = (arten: readonly number[]): { art: (typeof CONTAINER_ART)[number] }[] =>
  arten.map((art, i) => ({ art: CONTAINER_ART[art] === 'player' && playerOfPlace(i + 1) === null ? 'leer' : CONTAINER_ART[art] }));
export const INS_GR_FRIST_MS = 500;   // 1.10 slice 4a: as the page's meters (MIX_FRIST_MS); the kern sends 20 Hz while a stage runs
export const DURCHREICHEN = new Set(['/uhr', '/zustand/deck', '/pegel', '/e/regler', '/e/hand', '/e/geladen', '/e/hotcue', '/e/fx',
  '/e/fx/zuweisung', '/e/fx/routing', '/e/container/quelle', '/q', '/e/protokollfehler', '/e/halter', '/e/neustart', '/k/willkommen', '/e/ki', '/e/mitschnitt', '/e/raster',
  '/zustand/komp',   // Effekt-Sektion 2026-10-11: Absenkung je aktivem Kompressor (10 Hz)
  '/zustand/chain', '/e/chain_overload',   // effect chains (§5.5i, §5.5j): slot state about twice a second, and a slot the protection switched off
  '/zustand/arr', '/zustand/arr/midi', '/zustand/arr/tempo_karte', '/e/freeze', '/zustand/ein', '/zustand/rec', '/e/aufnahme',   // D1 S2 (Spec 3.4); I08 (§5.14)
  '/e/ins_gr',   // 1.10 slice 4a (§5.5f): gain reduction per running insert stage, 20 Hz from the kern, throttled per kanal
  '/e/stufe_pegel',   // device faces T9 (§5.5g): input and output peak per running compressor or limiter stage, 20 Hz from the kern, throttled per kanal
  '/zustand/mod',   // strand 6: modulator outputs (25 Hz per nr, 40 ms throttle per nr)
  '/zustand/mix', '/zustand/spektrum',   // 1.15 A6: gain-reduction meters (10 Hz per channel, throttled per kanal); A7b: the spectrum (25 Hz, 40 ms throttle per kanal)
  '/e/auto']);   // 1.12 S3 (D8, §5.13): the override state of a lane field, every change at once

export interface Eintrag {
  material_id: string; titel: string; camelot: string | null; quelle_bpm: number; dauer_s: number; lufs: number;
  tore_ok: boolean; basis_bpm: number; fassung: number; beats: number | null; erste_eins_quell_beat: number;
  eins_unsicher: boolean;   // tore.eins.unsicher der Fassung (2026-10-11): die Seite zeigt „downbeat?“
  stems: boolean;           // the version carries the four deck stems
}

export function leseBestand(dir: string): Eintrag[] {
  const idx = path.join(dir, 'index.sqlite');
  if (!fs.existsSync(idx)) return [];
  const db = new DatabaseSync(idx, { readOnly: true });
  try {
    const zeilen = db.prepare(`SELECT m.material_id, m.titel, m.camelot, m.quelle_bpm, m.dauer_s, m.lufs AS m_lufs,
        f.basis_bpm, f.fassung, f.lufs, f.tore_ok FROM fassung f JOIN material m USING (material_id)
        ORDER BY m.titel, f.basis_bpm, f.fassung`).all() as Record<string, unknown>[];
    return zeilen.map((z) => {
      const mo = path.join(dir, String(z.material_id));
      const fj = path.join(dir, String(z.material_id), 'fassungen', `${Math.round(Number(z.basis_bpm) * 1000)}_r${z.fassung}`, 'fassung.json');
      let beats: number | null = null;
      let eins = 0, unsicher = false, bewertet = false, stems = false;
      try {
        const j = JSON.parse(fs.readFileSync(fj, 'utf8')) as { analyse_quelle?: string; beats?: number; erste_eins_quell_beat?: number; tore?: { eins?: { unsicher?: unknown } } };
        stems = j.analyse_quelle === 'stems';
        beats = j.beats ?? null;
        eins = j.erste_eins_quell_beat ?? 0;
        unsicher = j.tore?.eins?.unsicher === true;
        bewertet = (j.tore?.eins as { bewertet?: unknown } | undefined)?.bewertet === true;
      } catch { /* Fassung ohne json: Anzeige ohne Länge */ }
      // Seitenwert von lauf_eins (eins_bewertung.json neben material.json), solange die Fassung selbst nicht bewertet ist
      if (!bewertet) {
        try {
          const sw = JSON.parse(fs.readFileSync(path.join(mo, 'eins_bewertung.json'), 'utf8')) as { unsicher?: unknown };
          unsicher = sw.unsicher === true && !hatHandEins(mo);
        } catch { /* keine oder unlesbare Seitendatei: nichts zeigen */ }
      }
      return {
        material_id: String(z.material_id), titel: String(z.titel), camelot: (z.camelot as string) ?? null,
        quelle_bpm: Number(z.quelle_bpm), dauer_s: Number(z.dauer_s), lufs: Number(z.lufs), tore_ok: z.tore_ok === 1,
        basis_bpm: Number(z.basis_bpm), fassung: Number(z.fassung), beats, erste_eins_quell_beat: eins,
        eins_unsicher: unsicher, stems,
      };
    });
  } finally { db.close(); }
}

export const TYPEN: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};

export interface SpurLauf { quelle: string; anker: number; ende: number; fahrten: Fahrt[]; timer: NodeJS.Timeout[]; offen: MusterPlan[]; gruppen: Set<string>; ids: number[]; teile: { id: number; teil: number; pfad: string }[];
  schleife?: SchleifenStand; planend?: number;
  maschine?: MachinePlan[]; maschineFehler?: { teil: number; pfad: string; status: number; grund: string }[];   // machine moves still to do, and the refused ones
  sent?: MachineSent[];   // launches handed to the core; a stop takes back those that still wait
  nach?: string;   // started with ab: "nach:<name>": the run it follows
  bogen?: { name: string; takte: number; plan: { takt: number; strom: number | null; text: string }[] } }   // strand 11 task 7.5: set by POST /bogen   // 1.12 S7: only for a loop track; planend = end beat of the pass the watcher is sending (MAJOR 1)
// 1.12 S7 (M13): state of a loop track. anker_naechster = start beat of the next pass not yet sent (MINOR 5: the one name for it),
// durchlauf = its number k, teilNr = its first part number, n = its length in bars; durchlaeufe = the last two sent passes (MINOR 6).
export interface SchleifenStand { n: number; anker_naechster: number; durchlauf: number; teilNr: number; naechste: Spur | null;
  durchlaeufe: { k: number; anfang: number; ende: number; teile: number; proTakt?: number }[] }
export const VORLAUF_SCHLEIFE_BEATS = 2;   // a pass goes to core and wirt this many beats before its start (S8 plan: 0.94 s at 128 BPM, n = 1)
// Loop state from spuren.json (a file can hold anything): null unless every field is sound
export function schleifeAusDatei(x: unknown): SchleifenStand | null {
  const s = x as Record<string, unknown> | null;
  if (!s || typeof s !== 'object') return null;
  const ganz = (v: unknown, lo: number, hi = Number.MAX_SAFE_INTEGER) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  if (!ganz(s.n, 1, MAX_SCHLEIFE_TAKTE) || !Number.isFinite(s.anker_naechster) || !ganz(s.durchlauf, 0) || !ganz(s.teilNr, 0)) return null;
  const d = Array.isArray(s.durchlaeufe) ? s.durchlaeufe.filter((x: Record<string, unknown>) => ganz(x?.k, 0) && Number.isFinite(x?.anfang)
    && Number.isFinite(x?.ende) && ganz(x?.teile, 0)) : [];
  if (!d.length) return null;
  const n = s.naechste as Spur | null;
  const naechste = n && typeof n === 'object' && Array.isArray(n.fahrten) && ganz(n.schleife_takte, 1, MAX_SCHLEIFE_TAKTE) ? n : null;
  return { n: s.n as number, anker_naechster: s.anker_naechster as number, durchlauf: s.durchlauf as number, teilNr: s.teilNr as number,
    naechste, durchlaeufe: d.slice(-2) as SchleifenStand['durchlaeufe'] };
}

// K2: Regler, die /lage erst zeigt, wenn sie von der Vorgabe (INTERFACES §1.5) abweichen
// Kompressor je Quellkanal (2026-10-11): in der Lage, sobald ein Feld von seiner Vorgabe abweicht
const KOMP_VORGABE: Record<string, number> = { an: 0, schwelle: -18, ratio: 4, attack: 10, release: 120, makeup: 0, mix: 1, sc: 0 };
const KOMP_PFAD = new RegExp(String.raw`^(?:${entityAlternation('player')}|erz\/${numberPattern(1, pultStreamReturns)}|${entityAlternation('place')})\/komp\/(?<feld>\w+)$`);   // the stream strips erz/1..8 of the old mixer, one per stream return
export const kompAbweichend = (p: string, w: number): boolean => { const feld = KOMP_PFAD.exec(p)?.groups?.feld; return feld !== undefined && feld in KOMP_VORGABE && w !== KOMP_VORGABE[feld]; };
// 1.15 A2: the 345 mix-tool controls (gate, util, mb, lim, spektrum/kanal) show in lage only once they differ from their default, like komp.
// The default comes from the contract table (controls_info.ts, compared with the C++ table by its test); the comparison runs in float32, because
// the core reports floats and lim/decke -0.3 is not exact there. The path set itself is PFAD (hand_operation.ts), checked before the kern is called.
// Decks the page server opens: all four of the core (places plan 2026-11-13, decision 1: deck 4 opens like deck 3). The Ohr (hearing check)
// covers all four as well, see hoerenAus, hoerscheinTakt and the ear reader's channel list. The list is the players of pult.json.
export const OFFENE_DECKS = pultPlayerNumbers;
export function istOffenesDeck(d: unknown): d is (typeof pultPlayerNumbers)[number] { return typeof d === 'number' && isPlayer(d); }
// erz/1..7: every old stream strip but erz/8, the cue stream; no core row matches them today
export const WERKZEUG_PFAD = new RegExp(String.raw`^(?:(?:${entityAlternation('player')}|erz\/${numberPattern(1, pultStreamReturns - 1)}|${entityAlternation('place')}|${entityAlternation('bus')})\/(?:gate|util|mb|lim)\/|spektrum\/kanal$)`);
export const werkzeugAbweichend = (p: string, w: number): boolean => {
  if (!WERKZEUG_PFAD.test(p)) return false;
  const vorgabe = reglerInfo(p)?.vorgabe;
  return vorgabe !== undefined && Math.fround(w) !== Math.fround(vorgabe);
};
// S5r: graph knobs <channel>/bk/1..64 (default 0.5) show in lage only once they differ, like komp; S14: fx/3, fx/4 /bk/1..64 too; master/bk/1..64 (master insert graph)
export const BK_ZEILE = new RegExp(String.raw`^((?:${pultChainExtraSlots.map((s) => s.replace('.', '\\.')).join('|')}|${entityAlternation('player')}|erz\/${uncaptured(listPattern(PULT_ALIAS_STROEME))}|${uncaptured(entityAlternation('place'))}|(?:${pultStreamSendTargets.join('|')})|master))\/bk\/${numberPattern(1, pultBkN)}$`);
/** Per graph name: the start position per knob and the knob numbers the graph has (a `regler` node); null = the graph file cannot be read. */
export type BkVorgabe = { vorgabe: number[]; knoepfe: ReadonlySet<number> } | null;
/** A graph knob row differs from where its graph starts it (the panel default, else the graph's `vorgabe`, 0.5 where it has none) AND belongs to a graph that sits on the channel: the core keeps
 *  its row table when a graph leaves or changes (W26 E3), so a row of a channel without a graph, or of a knob the loaded graph does not have, is a leftover and no knob.
 *  A graph file that cannot be read gives no judgement (the row is compared with 0.5 as before). `cache` memoises the file reads of one call. */
export const bkAbweichend = (p: string, w: number, geladen: Record<string, string> = {}, cache: Map<string, BkVorgabe> = new Map()): boolean => {
  const m = BK_ZEILE.exec(p);
  if (!m) return false;
  const name = geladen[m[1]];
  if (!name) return false;
  if (!cache.has(name)) { const b = reglerVonGraph(name); cache.set(name, b ? { vorgabe: startwerteVon(name) ?? [], knoepfe: new Set(Object.keys(b).map(Number)) } : null); }
  const g = cache.get(name) ?? null, k = Number(m[2]);
  if (g && !g.knoepfe.has(k)) return false;
  return w !== (g?.vorgabe[k - 1] ?? 0.5);
};
// Bug t_bffc3708: every channel whose mixer a player sets, not erz/1..3 only (a level helper took the missing erz/5..7 fader for 0 dB). erz/4 belongs to
// the production, erz/8 is cue only: both stay out. Fader, trim, eq, kill and filter always show (a closed fader is a value); a send (1..4) only off its default.
const LAGE_KANAL = `(?:${entityAlternation('player')}|${uncaptured(entityAlternation('place'))}|erz/${uncaptured(listPattern(PULT_ALIAS_STROEME))})`;   // M8: the alias rows of the strom tracks (streams 9 and 10 included)
export const LAGE_KANALZUG = new RegExp(`^${LAGE_KANAL}\\/(?:fader|trim|eq\\/|kill\\/|filter)`);
/** Pre-listen switches: shown while they are on, so a controller can light its CUE keys and nobody searches for a silent headphone. */
export const LAGE_PFL = /\/pfl$/;
/** The own colour type of a channel (<channel>/color/art, -1 = follows the global color/art): shown in lage only once it is set. */
export const LAGE_FARBE = new RegExp(`^(?:${LAGE_KANAL}|${entityAlternation('bus')})\\/color\\/art$`);
export const LAGE_SEND = new RegExp(`^${LAGE_KANAL}\\/send\\/${numberPattern(1, pultSendNumbers.length)}$`);
export const LAGE_ABWEICHEND: Record<string, number> = { 'master/kleber': 0, 'duck/tiefe': 0, 'duck/release': 200, 'fx/2/rueckweg': 0, 'color/art': 0, 'color/param': 0.5 };

/** Effect chains: a slot that holds a graph and is switched off (<slot>/on) or mixed below 1 (<slot>/mix) shows in lage, like a knob off its start. The
 *  order row never shows there (it is a code; GET /graph/chain gives the order). */
export const kettenAbweichend = (p: string, w: number, geladen: Record<string, string>): boolean => {
  const m = /^(.+)\/(on|mix)$/.exec(p);
  return m !== null && chainSlotOf(m[1]) !== null && Boolean(geladen[m[1]]) && w !== 1;
};

/** The core reports a row only when it leaves its default. When it is about to replay its remembered rows, a strip fader whose default is not
 *  "closed" (the loop player's) stands at that default until a report says otherwise; a reported value is never overwritten. So /lage, scenes,
 *  setups and the page get it. Without a replay (the core still knew the page server) nothing is claimed. */
export function seedFaderDefaults(regler: Record<string, number>): void {
  for (const k of pultContainerPfad) if (pultFaderDefault(k) > pultFaderClosedDb) regler[`${k}/fader`] ??= pultFaderDefault(k);
}

// Card t_7f487235: the memory the restore plan after a kern restart is made of (FX type of units 1/2, FX assignments 1-3, graphs with owner; the loop boxes are gone with the container core, an old file
// that still carries them is read and the parts are ignored), kept in neustart_stand.json next to aktive_loops.json. `generation` is the kern generation it was true for, `sample` the kern's sample position of the last greeting seen (the same generation with a smaller
// sample position at the next greeting is another kern life, see Oberflaeche.vomKern).
// The restore plan that waits for the guard time (offenerPlan) without the parts Andreas touched meanwhile, and when it is due (epoch ms)
export interface NeustartPlan {
  faellig: number;
  fx: { einheit: 1 | 2; felder: Record<string, unknown>; zuweisung: string[]; besitzer: string }[]; fx3: { zuweisung: string[]; besitzer: string } | null;
  graphen: { kanal: string; name: string; besitzer: string }[];
}
export interface NeustartStand {
  generation: number; sample?: number; geschrieben?: number; plan?: NeustartPlan; fx: (Record<string, unknown> | null)[]; fxZuweisung: Record<string, boolean>[];
  graphBesitzer: Record<string, string>; graphen_geladen: Record<string, string>;
}
const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const textKarte = (x: unknown): Record<string, string> | null => (istObjekt(x) && Object.values(x).every((v) => typeof v === 'string') ? x as Record<string, string> : null);
/** The stand of the file text, or null for anything that is not exactly the file this server writes (missing, corrupt, other version, wrong shape): an empty stand. */
export function leseNeustartStand(text: string | null): NeustartStand | null {
  if (text === null) return null;
  let j: unknown;
  try { j = JSON.parse(text); } catch { return null; }
  if (!istObjekt(j) || j.v !== 1 || typeof j.generation !== 'number' || !Number.isFinite(j.generation)) return null;
  const { fx, fxZuweisung } = j;
  if (!Array.isArray(fx) || fx.length !== 2 || !fx.every((f) => f === null || istObjekt(f))) return null;
  if (!Array.isArray(fxZuweisung) || fxZuweisung.length !== 3 || !fxZuweisung.every((z) => istObjekt(z) && Object.values(z).every((v) => typeof v === 'boolean'))) return null;
  const graphBesitzer = textKarte(j.graphBesitzer), geladen = textKarte(j.graphen_geladen);
  if (!graphBesitzer || !geladen) return null;
  const sample = istZahl(j.sample) ? j.sample : undefined;
  const plan = lesePlan(j.plan);
  const geschrieben = istZahl(j.geschrieben) ? j.geschrieben : undefined;
  return { generation: j.generation, ...(sample !== undefined ? { sample } : {}), ...(geschrieben !== undefined ? { geschrieben } : {}), ...(plan ? { plan } : {}), fx: fx as NeustartStand['fx'], fxZuweisung: fxZuweisung as NeustartStand['fxZuweisung'],
    graphBesitzer, graphen_geladen: geladen };
}
const istText = (x: unknown): x is string => typeof x === 'string';
const textListe = (x: unknown): x is string[] => Array.isArray(x) && x.every(istText);
const istZahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
/** The waiting plan of the file, or undefined when it is missing or not exactly the shape this server writes (the stand itself stays valid then). */
function lesePlan(x: unknown): NeustartPlan | undefined {
  if (!istObjekt(x) || !istZahl(x.faellig) || !Array.isArray(x.fx) || !Array.isArray(x.graphen)) return undefined;
  const fxOk = x.fx.every((f) => istObjekt(f) && (f.einheit === 1 || f.einheit === 2) && istObjekt(f.felder) && textListe(f.zuweisung) && istText(f.besitzer));
  const fx3Ok = x.fx3 === null || (istObjekt(x.fx3) && textListe(x.fx3.zuweisung) && istText(x.fx3.besitzer));
  const grOk = x.graphen.every((g) => istObjekt(g) && istText(g.kanal) && istText(g.name) && istText(g.besitzer));
  return fxOk && fx3Ok && grOk ? x as unknown as NeustartPlan : undefined;
}
/** Boot time of the machine in epoch ms: btime of /proc/stat, else now minus the uptime. The kern's state lives in /dev/shm and does not survive a reboot. */
export function systemstartMs(): number {
  try {
    const m = /^btime (\d+)$/m.exec(fs.readFileSync('/proc/stat', 'utf8'));
    if (m) return Number(m[1]) * 1000;
  } catch { /* no /proc */ }
  return Date.now() - os.uptime() * 1000;
}
/** A clock stepped after the boot (NTP) moves the computed boot time by a few seconds: a file written this much before it still counts as after it */
export const NEUSTART_STAND_TOLERANZ_MS = 5000;
/** A waiting plan whose due time lies longer in the past than this is not sent: the moment it waited for is gone. */
export const NEUSTART_PLAN_VERSPAETUNG_MS = 5000;
/** A kern that restarted longer ago than this (48 kHz samples between /e/neustart and /k/willkommen) has had its own set since: nothing is restored. */
export const NEUSTART_FRISCH_FRAMES = 30 * 48000;
/** The kern words after which the memory of the restore plan changed (the first three are the stand itself, /e/graph the graph map) */
export const NEUSTART_STAND_ADRESSEN: ReadonlySet<string> = new Set(['/e/fx', '/e/fx/zuweisung', '/e/graph']);

/** W28 S7: the tempo of letztes_tempo.json ({v: 1, bpm}), or null for anything that is not exactly the file this server writes or a tempo outside 60 to 200. */
export function leseTempoStand(text: string | null): number | null {
  if (text === null) return null;
  let j: unknown;
  try { j = JSON.parse(text); } catch { return null; }
  if (!istObjekt(j) || j.v !== 1 || !istZahl(j.bpm) || j.bpm < 60 || j.bpm > 200) return null;
  return j.bpm;
}

/** The slug of offenes_projekt.json (the project that was open last), or null for anything that is not exactly the file this server writes (nothing remembered). */
export function leseOffenesProjekt(text: string | null): string | null {
  if (text === null) return null;
  let j: unknown;
  try { j = JSON.parse(text); } catch { return null; }
  if (!istObjekt(j) || j.v !== 1 || typeof j.slug !== 'string' || !SLUG.test(j.slug)) return null;
  return j.slug;
}
