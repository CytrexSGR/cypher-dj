// Controller presets and follow: bereich controller. The page tells the server which synth is in front (POST /controller/fokus: an instrument channel or
// a project track), the server derives graph and base (`erz/5/bk/`, `spur/3/bk/`) and rewrites the learn table of every controller place that follows
// (geraete.json `folgen`): the knob entries that point at a graph knob row are replaced by the instrument preset of (device model, graph) or by the
// default bank. Entries on other targets stay. A place that does not follow is never written by a focus change; when FOLLOW goes off it loses the rows the follow wrote (raeume). Presets are saved and loaded here too.
//
// What is applied is remembered per place as a signature `<model>|<graph>|<base>`: the same signature is not applied twice, so a repeated focus message
// or a hook that finds nothing new writes nothing. The signature is only set when the kern took the table. The focus is kept in a file (S3, fokus_store.ts: the last
// accepted input, its page and the slug of the open project) and set again when the area starts; an empty POST is the only way back to no focus. A track or stage
// input of another project stays dormant until that project is open (the project listener wakes it). The tables are files and stay. What the follow wrote last (`geschrieben`) is a file too (GEDAECHTNIS).
// Re-resolve hooks (a changed signature is applied): the focus message itself, the kern event /e/graph (another graph on an instrument channel), the
// project's change listener (a track added, removed or given another graph: the slot or graph of the focused track moved) and a change of the devices file
// (a place starts following, another device on a place). Without a hook, a change is only seen at the next focus message.
//
// Step keys (entries with `stufen`): the core steps from the value of the row spur/<slot>/bk/<k>, and that row does not know the project value (after a
// core restart it holds 0.5, after a preset load or an undo the value written last). So the page server puts the row of every step target on the
// project value: when the table was written, when the project value changes (the project listener calls anstoss) and after a core restart. A row is
// written only when the last value seen on it differs (events /e/regler, or our own write), never while a controller grip on it waits for its
// write-back (that value is the newer truth), never for a knob a lane or clip envelope drives. The hold of the hand (32 beats) is released first
// with /k/hand/frei, as the write-back does, since the core refuses a /k/teil on a held row.
import type http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { grundText } from '../../http/reasons.ts';
import { json } from '../../http/transport.ts';
import { geraeteDatei } from '../../paths.ts';
import { BK_KANAELE, BK_SEND_KANAELE } from '../../../conductor/src/controls_info.ts';
import { bkSlot, gruppeGeparkt, BK_KNOPF_VORGABE, BK_LIVE_SLOTS } from '../../project/model.ts';
import { leseKoerper } from '../proj/area.ts';
import { ProjFehler } from '../proj/session.ts';
import { platzEndlos, platzFaktor } from '../learn/faktor.ts';
import { GeraeteFehler, GeraeteSpeicher, controllerPlaetze, encoderFaktorEigen, folgenVon, type Konfig } from '../devices/store.ts';
import type { LernenBereich } from '../learn/area.ts';
import { LernFehler, PLAETZE, type Neu, type Zuordnung } from '../learn/store.ts';
import { schreibeAtomar } from '../../atomar.ts';
import { KATALOG } from './catalog.ts';
import { padKarte, schwanzVon, type PadGrund, type PadKarte, type PadOptionen } from './pads.ts';
import { padKarteStrom, seiteVonRack } from './pads_stream.ts';
import { rackBank } from './rack_bank.ts';
import { bank, findePreset, loese, makroGruppe, vornBank, type Aufgeloest, type Uebersprungen } from './preset_aufloesen.ts';
import { ControllerPresets, SEITE, slugVon, type InstrumentEintrag, type Preset } from './preset_store.ts';
import { externSpurZeilen, liveMasterZeilen, pluginSpurZeilen, spurStreifenZeilen, zeilenVonZiel, type ZielZeilen } from './vorn_lines.ts';
import { PluginSeitenSpeicher, pluginSeiten, type PluginZugang } from './plugin_pages.ts';
import { parseZiel } from '../../public/dock/target.js';
import { KIT_STREAMS } from '../../public/pult_derived.js';
import { setzePluginStellen } from '../learn/plugin_stellen.ts';
import { graphTitel, klangTitle, ladePanel } from '../../graphs.ts';
import { wertVon } from '../learn/value.ts';
import { ReglerZurueck, laneTreibt, spurDerZeile, type ZurueckZugang } from './zurueck.ts';
import { tastenSenke, type TastenArm } from './tasten.ts';
import { SPUR_ID, kanalGueltig, liesFokus, projektGebunden, schreibFokus, zielGueltig, type FokusEingabe, type FokusStand } from './fokus_store.ts';
import { sendeLiveTasten, stromVonKanal } from './tasten_live.ts';
import { kernLebenMelder } from '../live/core_leben.ts';
import { gleicherEintrag, istSynth, liesRing, ringDatei, ringMit, ringSchritt, schreibRing, type RingEintrag, type SynthEingabe } from './fokus_ring.ts';

export interface FolgenOptionen {
  geraeteKonfig?: string; werk?: string; nutzer?: string; zugang?: ZurueckZugang; ruheMs?: number; tasten?: TastenArm;
  /** S3: the file the focus is kept in (fokus_store.ts); without it the focus lives in memory only, as before. */
  fokusDatei?: string;
  /** S3: the slug of the open project (a track id only counts in the project it was told in); without it no project is known. */
  projektSlug?: () => string | null;
  /** S5: the tracks that hold an open recording take, in the order they were armed (the machine area). While there are any, the keys and the pad map stay on the
   *  one the recording began with, whatever the focus does; without it nothing is held (as before). */
  haltSpuren?: () => readonly string[];
  /** S5: the notes of a kit folder in ascending order (a drum track on a kit takes its pads from them); absent: no map for a kit track. */
  kitNoten?: PadOptionen['kitNoten'];
  /** W3-C: the notes of the kit of stream `strom` in ascending order (the rack pads, an extra kit from 128), null when the stream has no kit; absent: the pads never play the rack. */
  rackNoten?: (strom: number) => readonly number[] | null;
  /** ADR 049: the pages of a plugin on a host stage (the Launch Control 3 programs and the Launchkey knobs, generated from the plugin's panel); absent: a host stage has no rows, as before. */
  pluginSeiten?: PluginZugang;
  /** ADR 049: the wait before a stage whose host was not ready is asked again (default 2000 ms, at most 15 times while the stage stays in front). */
  pluginNochmalMs?: number;
}
/** `geparkt`: the track is in a parked group of a live project (the playback leaves it out): its strip is offered, but it does not sound. */
export type FokusGrund = 'kein_graph' | 'kein_bk' | 'slot_ohne_zeile' | 'geparkt';
interface Fokus {
  kanal?: string; spur_id?: string; ziel?: string; ziel_name?: string; zeilen?: string[];
  graph: string | null; basis: string | null; grund?: FokusGrund | 'ziel_weg' | 'keine_zeilen'; rack?: number;
  /** The drum rack of this stream is in front (the page told `rack-<pro>-<n>` on erz/1): a following place drives its learn targets strom/<n>/rack/<key> (rack_bank.ts). */
  rack_strom?: number;
}
type Eingabe = FokusEingabe | null;
/** Whether the channel is the stream of kind kit (pult.json): its page is the rack, not a synth. */
const istKitStrom = (kanal: string): boolean => KIT_STREAMS.some((n) => kanal === `erz/${n}`);
/** Where the MIDI keys go (N1): a project track (the focus arm), a live channel (N2) or nowhere, with the reason. */
export type TastenGrund = 'kein_fokus' | 'kein_instrument' | 'keine_senke' | 'kein_ziel' | 'kern_alt';
interface TastenZiel { ziel: { spur_id: string } | { kanal: string } | null; grund?: TastenGrund }
export interface ControllerBereich extends Bereich {
  /** Re-resolve the focus and the following places now (the hooks call this); resolves when the pass is done. */
  anstoss(): Promise<void>;
  lage(): Record<string, unknown>;
  /** S5: the set of tracks with an open recording take changed: the keys and the pad map take hold of the armed track or let go of it. */
  aufnahmeAnstoss(): Promise<void>;
}

const NAME_MAX = 60;
/** the host rows of a plugin in front: `plug/<slot>/k..` (a stage) or `plugi/<slot>/k..` (the instrument of a track, ADR 052) */
const plugZeile = (pfad: string | undefined): { art: 'plug' | 'plugi'; slot: number } | null => {
  const m = /^(plugi?)\/(\d+)\//.exec(pfad ?? '');
  return m ? { art: m[1] as 'plug' | 'plugi', slot: Number(m[2]) } : null;
};

/** The catalogue model of a learnable device on a port (the page's rule: the catalogue's MIDI port name part occurs in the port), or null. */
export const modellVonPort = (port: string): string | null => KATALOG.find((k) => k.weg === 'lernen' && k.midi !== null && port.includes(k.midi))?.id ?? null;

/** Whether a port is the DAW port of its catalogue device (Launch Control 3: "LC3 1: DAW In"): its controls may send on another channel there (`kanal_daw`). */
export const dawPort = (port: string): boolean => { const g = KATALOG.find((k) => k.weg === 'lernen' && k.midi !== null && port.includes(k.midi)); return !!g && typeof g.rueckweg_port === 'string' && port.includes(g.rueckweg_port); };

/** The file next to the learn tables that holds what the follow wrote last, per place: JSON `{version:1, plaetze:{"<place>":[{pfad,kanal,nr,typ?,art?,stufen?}]}}`.
 *  Not named *.json on purpose: the controller register (register.ts) lists every *.json of this folder as a device. */
export const GEDAECHTNIS = 'folgen-geschrieben.state';
const gedaechtnisText = (m: ReadonlyMap<number, readonly Neu[]>): string =>
  JSON.stringify({ version: 1, plaetze: Object.fromEntries([...m].filter(([, l]) => l.length > 0).sort((a, b) => a[0] - b[0])) }) + '\n';
/** Reads the memory file; a missing file is an empty memory, a damaged or foreign one is reported and ignored (it is replaced at the next run). */
function ladeGedaechtnis(datei: string, melde: (text: string) => void): [number, Neu[]][] {
  let text: string;
  try { text = fs.readFileSync(datei, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') melde(`memory file not readable: ${(e as Error).message}`); return []; }
  const aus: [number, Neu[]][] = [];
  try {
    const j = JSON.parse(text) as { version?: unknown; plaetze?: unknown };
    if (j === null || typeof j !== 'object' || Array.isArray(j) || j.version !== 1 || typeof j.plaetze !== 'object' || j.plaetze === null || Array.isArray(j.plaetze)) throw new Error('not the known shape');
    for (const [k, liste] of Object.entries(j.plaetze as Record<string, unknown>)) {
      const platz = Number(k);
      if (!Number.isInteger(platz) || platz < 1 || platz > PLAETZE || !Array.isArray(liste)) throw new Error('bad place');
      const neu: Neu[] = [];
      for (const z of liste as Record<string, unknown>[]) {
        if (typeof z !== 'object' || z === null || typeof z.pfad !== 'string' || !Number.isInteger(z.kanal) || !Number.isInteger(z.nr)) throw new Error('bad entry');
        const typ = z.typ === 'note' ? { typ: 'note' as const } : {}, art = z.art === 'taste' ? { art: 'taste' as const } : {};
        const stufen = Number.isInteger(z.stufen) ? { stufen: z.stufen as number } : {};
        neu.push({ pfad: z.pfad, kanal: z.kanal as number, nr: z.nr as number, ...typ, ...art, ...stufen });
      }
      if (neu.length > 0) aus.push([platz, neu]);
    }
  } catch (e) { melde(`memory file ignored: ${(e as Error).message}`); return []; }
  return aus;
}

export function controllerBereich(ctx: BereichKontext, lern: LernenBereich, opt: FolgenOptionen = {}): ControllerBereich {
  const geraete = new GeraeteSpeicher(opt.geraeteKonfig ?? geraeteDatei());
  const konfig = (): Konfig | null => { try { return geraete.lies(); } catch { return null; } };   // a damaged devices file: no places known, nothing is touched
  const presets = new ControllerPresets({ werk: opt.werk, nutzer: opt.nutzer ?? path.join(lern.speicher.ordner, 'presets') });
  const zurueck = opt.zugang ? new ReglerZurueck(ctx, opt.zugang, opt.ruheMs) : null;   // write-back of controller values on project tracks (zurueck.ts)
  let eingabe: Eingabe = null;
  let fokus: Fokus | null = null;
  // S3: the focus on disk. `ruhend` is a stored input of another project (or of a project not open yet): it waits for its project and is never shown as the focus.
  // `wiederhergestellt` marks a focus that came from the file and was not told by a page since (display only).
  const fokusPfad = opt.fokusDatei ?? null;
  const slugJetzt = (): string | null => { try { return opt.projektSlug?.() ?? null; } catch { return null; } };
  let ruhend: FokusStand | null = null;
  let wiederhergestellt = false;
  // The project the input was ACCEPTED in (set by POST /controller/fokus, or taken from the file when it wakes): the file keeps this slug, not the one open at save
  // time. A project change in the same run keeps a track id of the old project as the input (known behavior); a later save (page turn) must not stamp it with the
  // new project, or a restart would bring the old project's track back as a track of the new one.
  let fokusProjekt: string | null = null;
  // S7: the ring of the last synths in front (fokus_ring.ts), the newest last; kept next to the focus file. Track left/right step through it without reordering it.
  const ringPfad = fokusPfad !== null ? ringDatei(path.dirname(fokusPfad)) : null;
  let ring: RingEintrag[] = [];
  let ringGeschrieben = '';
  let schrittKette: Promise<void> = Promise.resolve();   // the ring steps and POST /controller/fokus run one after the other (one chain, so a click cannot overtake a step)
  let schrittFokus = false;   // the focus in front came from a ring step (Track left/right), not from a page: told with the focus so the page does not pull it back (lage().fokus.schritt)
  let durchlaufFehler = 0;   // how many passes failed (the catch of durchlauf counts): a step can tell whether its own pass went through
  let zuletztGeschrieben: string | null = null;   // the last content written (or null for a deleted file): an unchanged input is not written again
  let vorn: ZielZeilen | null = null;   // the rows of the card in front when the focus is a target (a stage, a strip), else null
  // The page of the synth's panel that is in front (MAIN, MOD, FX ...), told with the focus by a page that shows the panel. It belongs to the synth it came
  // with: a focus on the same synth without a page keeps it, another synth starts without one.
  let seite: string | null = null;
  // The program of a place: which of the preset's programs its controls drive now (0-based). Page up/down on the device steps it (POST
  // /controller/programm). It belongs to the synth in front like the page: another synth starts at program 1 (or at the first program of its page).
  const programm = new Map<number, number>();
  // Keys follow the focus (N1). The switch is session state: on after every start of the page server, the focus unknown until the page sends it.
  // Nothing of this is project data; the arm itself lives in opt.tasten and is sent to the core by the reconciler of proj/aufnahme.ts.
  let tastenAn = true;
  let tastenStand: TastenZiel = { ziel: null, grund: 'kein_fokus' };
  // S5: the track a running recording holds the keys and the pad map on (null: nothing recorded, the focus decides). Taken when a take opens: the focus track if it
  // holds a take, else the first armed one; kept while any take is open and that track is among them.
  let gehalten: string | null = null;
  // S5: per controller place what the kern holds as its pad map (the signature of the last map it acknowledged) and what the page shows of it
  const padStand = new Map<number, { sig: string; kanal: number }>();
  // a core without /k/live/pads never answers: every wait costs a pass 400 ms. After three misses in a row for the same map the place is left alone for a while
  // (a changed map, a core restart or the time resets it).
  const padOhne = new Map<number, { sig: string; n: number; bis: number }>();
  const PAD_OHNE_MAX = 3, PAD_OHNE_PAUSE_MS = 30_000;
  const padLage = new Map<number, { kanal: number; art: NonNullable<PadKarte['art']> | null; anzahl: number; grund?: PadGrund; geprueft: boolean }>();
  const neuesKernLeben = kernLebenMelder();
  let liveKanal: string | null = null;   // the channel the live-key target was last set to (N2); null: not set
  let liveFehl: { kanal: string; grund: 'kern_alt' } | null = null;   // the core refused that channel: not tried again until the focus or the core changes
  const angewandt = new Map<number, { sig: string; preset: string | null; programm?: { nr: number; von: number; name: string }; gewollt?: Neu[] }>();   // gewollt: every row the last pass meant to write (C2)
  // geschrieben: per place every entry (target and source) the last pass wrote, whatever the row; when FOLLOW goes off exactly those are taken away and the list is emptied
  // (raeume; also in a file next to the tables, read at start, so a restart keeps it). A focus that puts another card in front, or none with rows, removes exactly these and nothing else.
  // The memory is also a file next to the learn tables (GEDAECHTNIS), written atomically after every pass that changes it and read when the area starts, so the
  // rule holds across a restart of the page server. The tables themselves carry no mark: an older reader sees them exactly as before.
  const gedaechtnisDatei = path.join(lern.speicher.ordner, GEDAECHTNIS);
  const geschrieben = new Map<number, Neu[]>(ladeGedaechtnis(gedaechtnisDatei, (t) => ctx.log({ typ: 'controller_folgen_fehler', fehler: t })));
  // the display names of the learn state: a place that follows has the card in front, the rows of its base keep the bare parameter name (anzeigeName)
  lern.setzeVorn((platz) => { const k = konfig(); return k && folgenVon(k, platz) && fokus && fokus.basis !== null ? fokus.basis : null; });
  const sichereGedaechtnis = (): void => {
    try { schreibeAtomar(gedaechtnisDatei, gedaechtnisText(geschrieben)); }
    catch (e) { ctx.log({ typ: 'controller_folgen_fehler', fehler: `memory file not written: ${(e as Error)?.message ?? String(e)}` }); }
  };
  let kette: Promise<unknown> = Promise.resolve();
  const zeilenIst = new Map<string, number>();   // step-target row -> the value last seen on it (event or own write); unknown after a core start

  // ---- plugin pages (ADR 049) ----
  const plugSeiten = new PluginSeitenSpeicher();
  let plugBelegt: { slot: number; sig: string; spurId?: string } | null = null;   // the host stage (or, ADR 052, the plugin instrument track) whose knob rows carry a page assignment now, and which one
  /** takes the page assignment of a stage or of an instrument track back */
  const nimmZurueck = (b: { slot: number; spurId?: string }): void => {
    if (b.spurId) { opt.pluginSeiten?.belegungSpur?.(b.slot, null, b.spurId); setzePluginStellen(b.slot, null, 'plugi'); } else { opt.pluginSeiten?.belegung(b.slot, null); setzePluginStellen(b.slot, null); }
  };
  /** the preset of (model, key): the generated pages for a plugin key, else the saved or factory preset */
  const finde = (modell: string, graph: string): ReturnType<typeof findePreset> => {
    if (!graph.startsWith('plugin:')) return findePreset(presets, modell, graph);
    const p = plugSeiten.preset(modell, graph);
    return p ? { id: `plugin:${modell}`, herkunft: 'werk', preset: p } : null;
  };
  /** Tells the plugin routing which parameter each knob row of the host stage in front drives (the program in front), and takes it back when no plugin stage is in front.
   *  A new assignment sets the rows to the plugin's current values (the pickup), as the learn flow does. */
  function stelleBelegung(): void {
    const z = opt.pluginSeiten;
    if (!z) return;
    const ziel = fokus?.ziel ? parseZiel(fokus.ziel) : null;
    const graph = fokus?.graph ?? null;
    const reihe = graph?.startsWith('plugin:') && fokus?.zeilen ? plugZeile(fokus.zeilen[0]) : null;
    const spurId = reihe?.art === 'plugi' ? fokus?.spur_id : undefined;   // ADR 052: a plugin instrument track in front (the rows plugi/<slot>/k..)
    const slot = reihe && (spurId || (reihe.art === 'plug' && ziel?.art === 'ins')) ? reihe.slot : NaN;
    const b = Number.isInteger(slot) && graph && piPluginJetzt !== null ? plugSeiten.belegung(graph, piPluginJetzt) : null;   // only while a place follows with a program of the page: else the rows stay unassigned
    if (plugBelegt && (!b || plugBelegt.slot !== slot || plugBelegt.spurId !== spurId)) { nimmZurueck(plugBelegt); plugBelegt = null; }
    if (!b) return;
    const sig = `${graph}|${piPluginJetzt}`;
    if (plugBelegt?.sig === sig) return;
    plugBelegt = { slot, sig, ...(spurId ? { spurId } : {}) };
    if (spurId) z.belegungSpur?.(slot, b, spurId);
    else if (ziel?.art === 'ins') z.belegung(slot, b, ziel.id);
  }
  let piPluginJetzt: number | null = null;   // the program of the first following place with generated pages, in the pass that runs

  /** A host stage in front: its pages are generated once per plugin from the panel (asked of the host, which is never started for it). Before `leite`, which is synchronous. */
  async function ladePluginSeiten(e: Eingabe): Promise<void> {
    const zugang = opt.pluginSeiten;
    if (!zugang || !e) return;
    let id: string, k: ReturnType<PluginZugang['kennung']> = null, spur = false;
    if ('ziel' in e) {
      const z = parseZiel(e.ziel);
      if (z?.art !== 'ins') return;
      id = z.id;
      try { k = zugang.kennung(id); } catch { /* no project open */ }
    } else if ('spur_id' in e && zugang.kennungSpur) {   // ADR 052: the plugin instrument of a track
      id = e.spur_id; spur = true;
      try { k = zugang.kennungSpur(id); } catch { /* no project open */ }
    } else return;
    if (!k) return;
    if (!plugSeiten.hat(k.schluessel)) {
      const panel = await (spur ? zugang.panelSpur?.(id) : zugang.panel(id))?.catch(() => null);
      if (!panel) { frageNochmal(eingabeSchluessel(e)); return; }   // the host is not ready: asked again at the next pass, and by the timer below while the stage stays in front
      plugSeiten.setze(k.schluessel, pluginSeiten(panel, k.schluessel, k.name, undefined, (spur ? zugang.zeilenSpur : zugang.zeilen)?.(id)));
      nochmal = null;
    }
  }
  /** what a retry is for: the target of a stage, or the track of a plugin instrument */
  const eingabeSchluessel = (e: Eingabe): string => (e && 'ziel' in e ? e.ziel : e && 'spur_id' in e ? `spur:${e.spur_id}` : '');
  let nochmal: { ziel: string; n: number; t: NodeJS.Timeout | null } | null = null;
  /** The host of a stage in front is not ready (a plugin still loading): a bounded retry, so the pages appear without a second touch of the focus. */
  function frageNochmal(ziel: string): void {
    if (nochmal?.ziel !== ziel) nochmal = { ziel, n: 0, t: null };
    const n = nochmal;
    if (n.t || n.n >= 15) return;
    n.n++;
    n.t = setTimeout(() => {
      n.t = null;
      if (eingabeSchluessel(eingabe) === ziel) void durchlauf();
    }, opt.pluginNochmalMs ?? 2000);
    n.t.unref();
  }

  // ---- focus ----
  function leite(e: Eingabe): Fokus | null {
    vorn = null;
    if (e === null) return null;
    if ('kanal' in e) {
      let graph: string | null = null;
      try { graph = ctx.baukasten?.geladen()[e.kanal] || null; } catch { /* no graph known */ }
      if (e.kanal === 'master') {   // the live MASTER card: level, glue, then its effect knobs (the project master is the target `master`)
        vorn = liveMasterZeilen(graph, (g) => ladePanel(g)?.panel ?? null);
        return { kanal: e.kanal, ziel_name: vorn.name, zeilen: vorn.zeilen, basis: vorn.basis, graph: vorn.schluessel };
      }
      if (istKitStrom(e.kanal) && seiteVonRack(seite) !== null) return { kanal: e.kanal, graph, basis: null, grund: 'kein_bk', rack_strom: Number(e.kanal.slice(4)) };   // the page of the rack, not of a synth
      if (!BK_KANAELE.includes(e.kanal) && !BK_SEND_KANAELE.includes(e.kanal)) return { kanal: e.kanal, graph, basis: null, grund: 'kein_bk' };
      return graph === null ? { kanal: e.kanal, graph, basis: null, grund: 'kein_graph' } : { kanal: e.kanal, graph, basis: `${e.kanal}/bk/` };
    }
    let projekt = null;
    try { projekt = ctx.projekt?.() ?? null; } catch { /* no project known */ }
    if ('ziel' in e) {   // a card in front that is no synth: the rows its front knobs drive (vorn_lines.ts)
      const z = zeilenVonZiel(projekt, e.ziel, (g) => ladePanel(g)?.panel ?? null, (id) => {   // a plugin stage has rows once its pages are generated (ladePluginSeiten ran before)
        let k = null;
        try { k = opt.pluginSeiten?.kennung(id) ?? null; } catch { /* no project open */ }
        return k && plugSeiten.lies(k.schluessel) ? k : null;
      });
      // a gone target is not in front: the answer names no `ziel` (the page marks nothing), only the reason; a card without rows is still in front
      if ('grund' in z) return z.grund === 'ziel_weg' ? { graph: null, basis: null, grund: z.grund } : { ziel: e.ziel, graph: null, basis: null, grund: z.grund };
      vorn = z;
      return { ziel: z.ziel, ziel_name: z.name, zeilen: z.zeilen, basis: z.basis, graph: z.schluessel };
    }
    const spur = projekt?.spuren.find((s) => s.id === e.spur_id);
    const g = spur?.geraet;
    const rack = spur?.rack ? { rack: spur.rack.slot } : {};   // the rack macros of the focused track, with or without a Baukasten base
    if (!projekt || !spur) return { spur_id: e.spur_id, graph: null, basis: null, grund: 'kein_bk', ...rack };
    const seiten = ((): Fokus => {   // the instrument pages of a Baukasten track on a core slot, else the reason there are none
      if (g?.art !== 'intern' || g.name !== 'bk') return { spur_id: e.spur_id, graph: null, basis: null, grund: 'kein_bk', ...rack };
      if (!g.graph) return { spur_id: e.spur_id, graph: null, basis: null, grund: 'kein_graph', ...rack };
      const slot = bkSlot(projekt, spur.id);
      if (slot === null || slot > BK_LIVE_SLOTS) return { spur_id: e.spur_id, graph: g.graph, basis: null, grund: 'slot_ohne_zeile', ...rack };
      return { spur_id: e.spur_id, graph: g.graph, basis: `spur/${slot}/bk/`, ...rack };
    })();
    if (seiten.basis !== null || spur.rack) return seiten;   // pages stay as they are; a track with a rack keeps its macros (a card in front would drop them)
    // ADR 052: the plugin instrument of the track, once its pages are generated (ladePluginSeiten ran before): the rows plugi/<slot>/k1..16
    const pl = externSpurZeilen(projekt, spur.id) ?? pluginSpurZeilen(projekt, spur.id, (id) => {   // hardware: its eight knob rows
      let k = null;
      try { k = opt.pluginSeiten?.kennungSpur?.(id) ?? null; } catch { /* no project open */ }
      return k && plugSeiten.lies(k.schluessel) ? k : null;
    });
    if (pl) { vorn = pl; return { spur_id: e.spur_id, ziel_name: pl.name, zeilen: pl.zeilen, basis: pl.basis, graph: pl.schluessel }; }
    // no instrument pages: the mixer strip of the track (sends and level, like a group), still told as a track id so the keys, the ring, the pads and the CTL mark stay on it
    const z = spurStreifenZeilen(projekt, spur.id);
    if ('grund' in z) return seiten;
    vorn = z;
    return { spur_id: e.spur_id, ziel_name: z.name, zeilen: z.zeilen, basis: z.basis, graph: z.schluessel, ...(gruppeGeparkt(projekt, spur.ausgang?.id) ? { grund: 'geparkt' as const } : {}) };
  }

  // C2: the rows of the card in front a place did not get because a learned entry holds the control. A follow row is on channel 0 (any channel). The core
  // answers ONE entry per message (the exact channel first, then channel 0, djk/core/hand/include/hand/mapping.h `suche`), so beside a learned entry on one
  // channel the follow row would be dead on that channel, and beside a learned entry on channel 0 it would take the same slot of the core's index, which the
  // core refuses as `doppelt` for the whole table. Counted live against the table: a hand entry learned after the pass is seen at once, one deleted is gone.
  const ausgelassenJe = (platz: number, tabelle: readonly Zuordnung[]): number => {
    const gewollt = angewandt.get(platz)?.gewollt;
    if (!gewollt?.length) return 0;
    return gewollt.filter((z) => tabelle.some((t) => t.platz === platz && t.pfad !== z.pfad && (t.typ ?? 'cc') === (z.typ ?? 'cc') && t.nr === z.nr && (t.kanal === z.kanal || t.kanal === 0 || z.kanal === 0))).length;
  };
  const plaetzeLage = (): { platz: number; modell: string | null; folgen: boolean; preset: string | null; programm?: { nr: number; von: number; name: string }; ausgelassen?: number; encoder_faktor: number; encoder_faktor_eigen?: true; endlos?: true }[] => {
    const k = konfig();
    if (!k) return [];
    const tabelle = [...angewandt.values()].some((a) => a.gewollt?.length) ? lern.speicher.lies().zuordnungen : [];
    return controllerPlaetze(k).map((c) => {
      const a = angewandt.get(c.platz), aus = ausgelassenJe(c.platz, tabelle);
      return { platz: c.platz, modell: modellVonPort(c.port), folgen: folgenVon(k, c.platz), encoder_faktor: platzFaktor(k, c.platz), ...(encoderFaktorEigen(k, c.platz) !== undefined ? { encoder_faktor_eigen: true as const } : {}), ...(platzEndlos(k, c.platz) ? { endlos: true as const } : {}), preset: a?.preset ?? null, ...(a?.programm ? { programm: a.programm } : {}), ...(aus > 0 ? { ausgelassen: aus } : {}) };
    });
  };
  // The program index of a place for a preset, or null when the preset has no programs. A place without one yet, or one whose program is on another
  // page than the one in front, takes the first program of the page in front (else program 1).
  const programmVon = (platz: number, preset: Preset): number | null => {
    const liste = preset.art === 'instrument' ? preset.programme ?? [] : [];
    if (liste.length === 0) return null;
    let i = programm.get(platz);
    if (i === undefined) {   // a place that starts to follow later takes the program of the device it borrows from, or lends to (one program for the pair)
      const k = konfig();
      for (const c of k ? controllerPlaetze(k) : []) {
        const j = programm.get(c.platz), m2 = modellVonPort(c.port);
        if (c.platz === platz || j === undefined || j >= liste.length || m2 === null || m2 === preset.modell) continue;
        if (KATALOG.find((g) => g.id === m2)?.leiht_von === preset.modell || KATALOG.find((g) => g.id === preset.modell)?.leiht_von === m2) { i = j; programm.set(platz, j); break; }
      }
    }
    if (i === undefined || i < 0 || i >= liste.length || (seite !== null && liste[i].seite !== undefined && liste[i].seite !== seite && liste.some((x) => x.seite === seite))) {
      i = seite !== null ? Math.max(0, liste.findIndex((x) => x.seite === seite)) : 0;
      programm.set(platz, i);
    }
    return i;
  };
  const lage = (): Record<string, unknown> => ({
    fokus: fokus && (seite !== null || wiederhergestellt || schrittFokus) ? { ...fokus, ...(seite !== null ? { seite } : {}), ...(wiederhergestellt ? { wiederhergestellt: true } : {}), ...(schrittFokus ? { schritt: true } : {}) } : fokus,
    plaetze: plaetzeLage(), tasten: { an: tastenAn, ...tastenStand, ...(gehalten !== null ? { gehalten } : {}) },
    pads: [...padLage].sort((a, b) => a[0] - b[0]).map(([platz, p]) => ({ platz, ...p })), ...(ruhend ? { ruhend: ruhend.eingabe } : {}),
  });
  // S3: keep the accepted input (with the page and the open project) on disk; no input deletes the file. A failure is logged, the focus still works in memory.
  const sichereFokus = (): void => {
    if (fokusPfad === null) return;
    try {
      const stand: FokusStand | null = eingabe === null ? null : { eingabe, seite, projekt: fokusProjekt, ...(programm.size > 0 ? { programme: Object.fromEntries([...programm].map(([p, i]) => [String(p), i])) } : {}) };
      const inhalt = JSON.stringify(stand);
      if (inhalt === zuletztGeschrieben && (stand === null) === !fs.existsSync(fokusPfad)) return;   // nothing new on disk to say (a file removed from outside is written again)
      schreibFokus(fokusPfad, stand);
      zuletztGeschrieben = inhalt;
    } catch (e) { ctx.log({ typ: 'controller_folgen_fehler', fehler: `focus file not written: ${(e as Error)?.message ?? String(e)}` }); }
  };
  /** Whether the dormant input belongs to the project that is open now (a stored input without a project binding never waits). */
  const ruhendPasst = (): boolean => ruhend !== null && (!projektGebunden(ruhend.eingabe) || (ruhend.projekt !== null && ruhend.projekt === slugJetzt()));
  const wecke = (): void => {
    if (ruhend === null || !ruhendPasst()) return;
    eingabe = ruhend.eingabe; seite = ruhend.seite; fokusProjekt = ruhend.projekt; wiederhergestellt = true;
    programm.clear();
    for (const [p, i] of Object.entries(ruhend.programme ?? {})) programm.set(Number(p), i);   // the programs of the places come back with the focus
    ruhend = null;
  };

  // ---- ring of synths (S7) ----
  const sichereRing = (): void => {
    if (ringPfad === null) return;
    const inhalt = JSON.stringify(ring);
    if (inhalt === ringGeschrieben) return;
    try { schreibRing(ringPfad, ring); ringGeschrieben = inhalt; } catch (e) { ctx.log({ typ: 'controller_folgen_fehler', fehler: `ring file not written: ${(e as Error)?.message ?? String(e)}` }); }
  };
  /** The ring entry of the focus in front, or null when it is no synth (a stage, the master, nothing). A track is stamped with the project it was told in. */
  const ringEintragJetzt = (): RingEintrag | null => (istSynth(eingabe) ? { eingabe, projekt: 'spur_id' in eingabe ? fokusProjekt : null } : null);
  /** Whether a ring entry can be put in front now as a synth that has something to drive: a channel that takes a graph and has one loaded, a track only in its project,
   *  while it is still an instrument track on the Baukasten with a graph. A kit stream (erz/1), the production stream or a strip without a graph is a dead focus. */
  const ringGueltig = (x: RingEintrag): boolean => {
    if ('kanal' in x.eingabe) {
      const k = x.eingabe.kanal;
      let graph: string | null = null;
      try { graph = ctx.baukasten?.geladen()[k] || null; } catch { /* no graph known */ }
      return BK_KANAELE.includes(k) && graph !== null;
    }
    if (x.projekt !== slugJetzt()) return false;
    let projekt = null;
    try { projekt = ctx.projekt?.() ?? null; } catch { /* no project known */ }
    const id = x.eingabe.spur_id;
    const g = projekt?.spuren.find((sp) => sp.id === id);
    return g?.art === 'instrument' && g.geraet?.art === 'intern' && g.geraet.name === 'bk' && !!g.geraet.graph;
  };
  const ringName = (x: SynthEingabe): { name: string; graph: string | null; graph_titel?: string } => {
    const graph = fokus?.graph ?? null, titel = klangTitle(graph).klang_titel, sound = { graph, ...(titel ? { graph_titel: titel } : {}) };   // graph_titel: for the display
    if ('kanal' in x) return { name: x.kanal, ...sound };
    let projekt = null;
    try { projekt = ctx.projekt?.() ?? null; } catch { /* no project known */ }
    return { name: projekt?.spuren.find((sp) => sp.id === x.spur_id)?.name ?? x.spur_id, ...sound };
  };

  // ---- keys (N1) ----
  // Where the keys should go for the current focus, before anything is sent: a project track with a note sink, a live channel that has a stream, or nothing.
  function tastenWunsch(): TastenZiel {
    if (!tastenAn) return { ziel: null };
    if (eingabe === null) return { ziel: null, grund: 'kein_fokus' };
    if ('ziel' in eingabe) return tastenStand;   // a card in front that is no synth never moves the keys
    if ('kanal' in eingabe) {
      if (stromVonKanal(eingabe.kanal) !== null) return { ziel: { kanal: eingabe.kanal } };
      // the live MASTER card and the send channels FX3/FX4 are target foci: they never move the keys
      return eingabe.kanal === 'master' || BK_SEND_KANAELE.includes(eingabe.kanal) ? tastenStand : { ziel: null, grund: 'kein_ziel' };
    }
    let projekt = null;
    try { projekt = ctx.projekt?.() ?? null; } catch { /* no project known */ }
    const spur = projekt?.spuren.find((s) => s.id === eingabe.spur_id);
    if (!spur || spur.art !== 'instrument') return { ziel: null, grund: 'kein_instrument' };
    return tastenSenke(spur) ? { ziel: { spur_id: spur.id } } : { ziel: null, grund: 'keine_senke' };
  }
  // Puts the wish into effect: the focus arm for a project track, the live-key target for a channel (kern_alt when the core refuses it,
  // tasten_live.ts). A focus on a channel takes the focus arm back; a focus on a track clears the live target when one was set.
  async function tasten(): Promise<void> {
    let w = tastenWunsch();
    // S5: a running recording holds the armed track: the keys and the pad map stay on it while the focus wanders; without a recording the focus decides again
    const wunschId = w.ziel && 'spur_id' in w.ziel ? w.ziel.spur_id : null;
    const offen = opt.haltSpuren?.() ?? [];
    if (offen.length === 0 || !tastenAn) gehalten = null;   // keys switched off on purpose stay off, a take or not
    else if (gehalten === null || !offen.includes(gehalten)) gehalten = wunschId !== null && offen.includes(wunschId) ? wunschId : offen[0];
    if (gehalten !== null) {
      const sp = projektJetzt()?.spuren.find((x) => x.id === gehalten);
      if (sp && sp.art === 'instrument' && tastenSenke(sp)) w = { ziel: { spur_id: gehalten } };
      else gehalten = null;   // a track that is gone or takes no keys cannot be held
    }
    const spurId = w.ziel && 'spur_id' in w.ziel ? w.ziel.spur_id : null;
    opt.tasten?.setze(spurId);
    const kanal = w.ziel && 'kanal' in w.ziel ? w.ziel.kanal : null;
    let stand = w;
    if (kanal === null || kanal !== liveFehl?.kanal) liveFehl = null;
    if (kanal !== liveKanal && (kanal !== null || liveKanal !== null) && liveFehl === null) {
      const r = await sendeLiveTasten(ctx, kanal);
      if (r.ok) liveKanal = kanal;
      else if (kanal !== null) liveFehl = { kanal, grund: r.grund };
    }
    if (liveFehl !== null && kanal === liveFehl.kanal) stand = { ziel: null, grund: liveFehl.grund };   // the core cannot take it: say so, nothing breaks
    tastenStand = stand;
    await sendePads(spurId);   // the pad map follows the track the keys follow
  }
  function projektJetzt() { try { return ctx.projekt?.() ?? null; } catch { return null; } }

  // ---- pad map (S5) ----
  // Every place whose device has pads gets the map of the track the keys follow (pads.ts): the units of a drum machine, nothing for a drum track (no take records
  // it) or a synth. It is sent when it differs from what the core holds (/k/live/pads replaces the whole map of the place and channel); a core restart forgets it, so the
  // memory is cleared then. A place that lost its device or its pads gets an empty map for the channel it had.
  async function sendePads(spurId: string | null): Promise<void> {
    const k = konfig();
    const projekt = projektJetzt();
    const kitMerk = new Map<string, readonly number[] | null>();   // one disk read per kit and pass
    const kitNoten = opt.kitNoten ? (kit: string) => { if (!kitMerk.has(kit)) kitMerk.set(kit, opt.kitNoten!(kit)); return kitMerk.get(kit)!; } : undefined;
    // W3-C: the focus on the rack of stream 1 (the page told its page, pads_stream.ts) gives the pads the kit of the stream, unless a held take or a track holds them
    const rackOrt = spurId === null && eingabe !== null && 'kanal' in eingabe && istKitStrom(eingabe.kanal) ? seiteVonRack(seite) : null;
    let rackNoten: readonly number[] | null = null;
    if (rackOrt !== null) { try { rackNoten = opt.rackNoten?.(1) ?? null; } catch { /* no kit known */ } }
    const jetzt = new Map<number, { kanal: number; schwanz: number[]; sig: string; lage: ReturnType<typeof padLage.get> }>();
    if (k) {
      for (const c of controllerPlaetze(k)) {
        const modell = modellVonPort(c.port);
        const fl = KATALOG.find((g) => g.id === modell)?.pads;
        if (!fl) continue;
        const karte = rackOrt !== null ? padKarteStrom(1, fl, rackNoten, rackOrt) : padKarte(projekt, spurId, fl, { kitNoten });
        const schwanz = schwanzVon(karte);
        jetzt.set(c.platz, { kanal: fl.kanal, schwanz, sig: JSON.stringify([fl.kanal, schwanz]),
          lage: { kanal: fl.kanal, art: karte.art ?? null, anzahl: karte.eintraege.length, ...(karte.grund ? { grund: karte.grund } : {}), geprueft: fl.geprueft } });
      }
    }
    for (const platz of [...padLage.keys()]) if (!jetzt.has(platz)) padLage.delete(platz);
    for (const [platz, j] of jetzt) padLage.set(platz, j.lage!);
    const sende = async (platz: number, kanal: number, schwanz: number[], sig: string): Promise<void> => {
      try {
        const o = padOhne.get(platz);
        if (o && o.sig === sig && o.n >= PAD_OHNE_MAX && Date.now() < o.bis) return;   // the core did not answer three times: not every pass
        const q = await ctx.warteQuittung(ctx.sende('/k/live/pads', { port: platz, kanal, schwanz }));
        if (q === null) {   // no receipt: the next pass sends again (after three misses only after the pause)
          const n = o && o.sig === sig ? o.n + 1 : 1;
          padOhne.set(platz, { sig, n, bis: Date.now() + PAD_OHNE_PAUSE_MS });
          return;
        }
        padOhne.delete(platz);
        if (q.status >= 6) ctx.log({ typ: 'controller_folgen_fehler', fehler: `pad map of place ${platz} refused by the core (${q.grund})` });
        padStand.set(platz, { sig, kanal });
      } catch (e) { ctx.log({ typ: 'controller_folgen_fehler', fehler: `pad map of place ${platz} not sent: ${(e as Error)?.message ?? String(e)}` }); }
    };
    for (const [platz, alt] of [...padStand]) {   // a place without pads now: clear what the core still holds
      if (jetzt.has(platz) && jetzt.get(platz)!.kanal === alt.kanal) continue;
      await sende(platz, alt.kanal, [], '');
      if (padStand.get(platz)?.sig === '') padStand.delete(platz);
    }
    for (const [platz, j] of jetzt) if (padStand.get(platz)?.sig !== j.sig) await sende(platz, j.kanal, j.schwanz, j.sig);
  }

  // ---- follow ----
  // Every following place with a known model gets the knob entries of the preset (or bank) resolved onto the base. Two following places both get the rows of
  // the card in front, each from its first knob (C1): a place never takes a target from another following place, and another place's follow rows stay.
  // The place must resolve again next pass; what it wrote on strip rows stays remembered, the file still holds it.
  const vergiss = (platz: number): void => {
    angewandt.delete(platz);
  };
  /** Knob n of a saved per-kind mapping on the card in front: row n of the kind's full list, or null (past the list, or a row a rack macro or lane drives). */
  const pfadVonVorn = (v: ZielZeilen) => {
    const frei = new Set(v.frei);
    return (n: number): string | null => { const pfad = v.alle[n - 1]; return pfad !== undefined && frei.has(pfad) ? pfad : null; };
  };
  const ACHT_ZEILEN = Array.from({ length: 8 }, (_, i) => `ins/x/1/k${i + 1}`);
  // rows the catalogue resolves: the encoders of the model, for source matching
  const ACHT_GUELTIG = Array.from({ length: 8 }, (_, i) => `ins/bk/1/k${i + 1}`);
  // C1: a place whose FOLLOW is off loses the rows the follow wrote for it (exactly the remembered ones: learned entries stay, also a rack macro or a knob on
  // another synth's row) and the remembered list. A refused table keeps the memory, the next pass tries again. A place that follows but has no known model is not touched.
  async function raeume(k: Konfig): Promise<void> {
    for (const c of controllerPlaetze(k)) {
      const alt = geschrieben.get(c.platz);
      if (folgenVon(k, c.platz) || !alt?.length) continue;
      try {
        const r = await lern.ersetze(c.platz, [], 'folgen', [], { auchWeg: alt, nurGemerkt: true });
        if (r.stand === 'abgelehnt') continue;
        geschrieben.delete(c.platz);
        sichereGedaechtnis();
      } catch (e) { ctx.log({ typ: 'controller_folgen_fehler', platz: c.platz, fehler: (e as Error)?.message ?? String(e) }); }
    }
  }
  async function wende(): Promise<void> {
    const k = konfig();
    if (!k) { piPluginJetzt = null; stelleBelegung(); return; }   // no device configured: a page assignment of a plugin stage is taken back
    for (const c of controllerPlaetze(k)) if (!folgenVon(k, c.platz) || modellVonPort(c.port) === null) angewandt.delete(c.platz);
    await raeume(k);
    const { basis, graph, rack } = fokus ?? { basis: null, graph: null, rack: undefined };
    const rackStrom = fokus?.rack_strom;
    const zeilen = fokus?.zeilen;
    const hatBasis = basis !== null && graph !== null;
    piPluginJetzt = null;
    if (!fokus) { stelleBelegung(); return; }   // no focus at all (the page tells nothing is in front): nothing is removed
    // A focus that yields no rows (a kit track, a gone or row-less card, a channel without graph) clears what the follow wrote: `aufg` stays empty below.
    for (const c of controllerPlaetze(k)) {
      const modell = modellVonPort(c.port);
      if (!folgenVon(k, c.platz) || modell === null) continue;
      const plugin = hatBasis && !!zeilen && graph.startsWith('plugin:');   // a plugin stage in front: its programs pick the knob rows' assignment
      const treffer = hatBasis ? finde(modell, graph) : null;   // a card in front: the mapping saved for its kind, else its front rows
      // the preset's own content is part of the signature: a preset that changed on disk (saved again, a new factory file) is applied at the next pass
      const pi = treffer && (!zeilen || plugin) ? programmVon(c.platz, treffer.preset) : null;
      if (plugin && pi !== null && piPluginJetzt === null) {
        piPluginJetzt = pi;   // the boxes of the rows are known before the table is written, so GET /lernen never shows the colours of the page before
        const reihe = plugZeile(zeilen[0]);
        if (reihe) setzePluginStellen(reihe.slot, plugSeiten.stellen(graph, pi), reihe.art);
      }
      const zielSig = zeilen ? `|ziel:${fokus!.ziel ?? fokus!.kanal ?? fokus!.spur_id}|${zeilen.join(',')}` : '';   // a stage in front: the rows are part of the signature
      const sig = `${modell}|${graph}|${basis}|${rackStrom ? '' : seite ?? ''}|${pi ?? ''}|${treffer ? JSON.stringify([treffer.id, treffer.preset.eintraege, treffer.preset.seiten ?? null, treffer.preset.programme ?? null]) : ''}|rack:${rack ?? '-'}${zielSig}${rackStrom ? `|rackstrom:${rackStrom}` : ''}`;   // the page of the rack is no part of it: its pages change no entry
      if (angewandt.get(c.platz)?.sig === sig) continue;
      if (!hatBasis && rack === undefined && !rackStrom && !(geschrieben.get(c.platz)?.length)) { angewandt.set(c.platz, { sig, preset: null }); continue; }   // no rows and nothing of ours on the knobs: nothing to write
      const vergeben = new Set<string>();   // stays empty: no place takes a target from another: every following place gets the rows of the card in front (C1)
      let aufg: Aufgeloest = { eintraege: [], uebersprungen: [] };
      if (rackStrom) aufg = rackBank(modell, rackStrom, vergeben, dawPort(c.port));   // the drum rack in front: the encoders drive the selected pad
      else if (zeilen) {
        const daw = dawPort(c.port);
        aufg = treffer && vorn ? loese(treffer.preset, basis, vergeben, daw, null, plugin ? pi : null, pfadVonVorn(vorn)) : vornBank(modell, zeilen, vergeben, daw);
      }
      else if (hatBasis) aufg = treffer ? loese(treffer.preset, basis, vergeben, dawPort(c.port), seite, pi) : bank(modell, basis!, vergeben, dawPort(c.port));
      if (rack !== undefined && !zeilen) {
        // the macro group wins over the preset: its controls leave the preset entries (same type and number)
        const g = makroGruppe(modell, rack, vergeben, dawPort(c.port));
        const gruppe = (z: Neu): boolean => g.eintraege.some((m) => (m.typ ?? 'cc') === (z.typ ?? 'cc') && m.nr === z.nr);
        aufg = { eintraege: [...g.eintraege, ...aufg.eintraege.filter((z) => !gruppe(z))], uebersprungen: [...aufg.uebersprungen, ...g.uebersprungen] };
      }
      try {
        // the sources the follow drives on this controller (its encoders): an old entry on one of them is the follow's own, whatever the focus now needs
        // (ACHT_ZEILEN resolves to no entry; a card in front, or the pass after one, needs the real list: a saved mapping may use any encoder)
        const warZiel = (angewandt.get(c.platz)?.sig.includes('|ziel:') || angewandt.get(c.platz)?.sig.includes('|rackstrom:')) ?? false;
        const eigene = vornBank(modell, zeilen || rackStrom || warZiel ? ACHT_GUELTIG : ACHT_ZEILEN, new Set(), dawPort(c.port)).eintraege;
        const r = await lern.ersetze(c.platz, aufg.eintraege, 'folgen', eigene, { auchWeg: geschrieben.get(c.platz), behalte: geschrieben });
        if (r.stand === 'abgelehnt') { vergiss(c.platz); continue; }
        const pl = treffer && pi !== null ? treffer.preset.programme! : null;
        for (const e of aufg.eintraege) zeilenIst.delete(e.pfad);   // the table was written: the step rows start from the project value again
        const vorherText = gedaechtnisText(geschrieben);
        if (r.gesetzt.length > 0) geschrieben.set(c.platz, r.gesetzt); else geschrieben.delete(c.platz);
        if (gedaechtnisText(geschrieben) !== vorherText || !fs.existsSync(gedaechtnisDatei)) sichereGedaechtnis();
        angewandt.set(c.platz, {
          sig, preset: treffer ? treffer.id : hatBasis || zeilen ? 'bank' : null,
          ...(pl ? { programm: { nr: pi! + 1, von: pl.length, name: pl[pi!].name } } : {}),
          ...(r.gesetzt.length + r.kollidiert.length > 0 ? { gewollt: [...r.gesetzt, ...r.kollidiert] } : {}),
        });
        for (const p of r.plaetze) if (p > c.platz) vergiss(p);   // a higher place lost a target to this one: it resolves again, below
      } catch (e) {
        vergiss(c.platz);
        ctx.log({ typ: 'controller_folgen_fehler', platz: c.platz, fehler: (e as Error)?.message ?? String(e) });
      }
    }
    stelleBelegung();
  }

  // ---- step keys: rows start from the project value ----
  const STUFEN_ZEILE = /^spur\/([1-9][0-9]?)\/bk\/([1-9][0-9]?)$/;
  async function stufenSetzen(): Promise<void> {
    let projekt = null;
    try { projekt = ctx.projekt?.() ?? null; } catch { /* no project known */ }
    if (!projekt) return;
    const soll = new Map<string, { id: string; wert: number }>();
    for (const z of lern.speicher.lies().zuordnungen) {
      if (z.art !== 'taste' || !z.stufen) continue;
      const m = STUFEN_ZEILE.exec(z.pfad);
      if (!m) continue;
      const s = spurDerZeile(projekt, Number(m[1]));
      if (!s) continue;
      const param = `k${Number(m[2])}`;
      if (laneTreibt(s.spur, param, ctx.maschine?.bearbeiteteZelle(s.id))) continue;   // a lane, an envelope or (machine) a cell envelope leads the knob
      soll.set(z.pfad, { id: s.id, wert: wertVon(ctx, z.pfad, new Map()) ?? BK_KNOPF_VORGABE });   // the value that sounds (a machine knob is live, not in the project)
    }
    for (const [pfad, s] of soll) {
      if (zurueck?.wartet(pfad)) continue;                                 // a grip waits to be written back: it is newer than the project
      const ist = zeilenIst.get(pfad);
      if (ist !== undefined && Math.abs(ist - s.wert) < 1e-6) continue;
      await ctx.warteQuittung(ctx.sende('/k/hand/frei', { quelle: 'andreas', pfade: pfad }));
      if (zurueck?.wartet(pfad)) continue;                                 // a grip came in while the hold was released
      const id = ctx.sende('/k/teil', { quelle: 'andreas', plan: '', teil: 0, pfad, ab_beat: 0, dauer_beats: 0, nach: s.wert, form: 0, politik: 1, gruppe: '', hoerschein: '' });
      const q = await ctx.warteQuittung(id);
      if (q && ![4, 6, 7, 8].includes(q.status)) zeilenIst.set(pfad, s.wert);
      else if (q) ctx.log({ typ: 'controller_stufe_zeile_abgelehnt', pfad, grund: q.grund });
    }
  }
  const stufenLauf = (): Promise<void> => {
    const lauf = kette.then(stufenSetzen).catch((e) => ctx.log({ typ: 'controller_folgen_fehler', fehler: (e as Error)?.message ?? String(e) }));
    kette = lauf;
    return lauf;
  };

  // One pass: derive the focus again, apply, and tell the pages when the state changed. Passes run one after the other.
  function durchlauf(neu?: Eingabe | undefined, immer = false): Promise<void> {
    const weckt = neu === undefined && ruhendPasst();   // S3: the project of a dormant input is open now: a full pass
    if (neu === undefined && eingabe === null && !immer && !weckt) {   // a hook without a focus: the places that stopped following are cleared (C1), then only the step rows (the table may still hold targets)
      const lauf = kette.then(async () => { const k = konfig(); if (k) await raeume(k); }).catch((e) => ctx.log({ typ: 'controller_folgen_fehler', fehler: (e as Error)?.message ?? String(e) }));
      kette = lauf;
      return lauf.then(stufenLauf);
    }
    const lauf = kette.then(async () => {
      const vorher = JSON.stringify(lage());
      if (neu !== undefined) eingabe = neu;
      else if (eingabe === null) wecke();
      await ladePluginSeiten(eingabe);
      fokus = leite(eingabe);
      await wende();
      await stufenSetzen();
      await tasten();
      if (JSON.stringify(lage()) !== vorher) ctx.verteile({ a: 'controller_fokus', f: lage() });
    }).catch((e) => { durchlaufFehler++; ctx.log({ typ: 'controller_folgen_fehler', fehler: (e as Error)?.message ?? String(e) }); });
    kette = lauf;
    return lauf;
  }

  /** Takes an input as the focus (a page told it, or a step of the ring): the page of the panel, the programs and the project stamp follow, the pass runs, the file is written.
   *  Returns whether the pass went through (a failed pass is logged, the input is the focus all the same). `durchSchritt`: the input came from a ring step. */
  async function uebernimm(neu: Eingabe, seiteNeu: string | null | undefined, durchSchritt = false): Promise<boolean> {
    const fehlerVorher = durchlaufFehler;
    schrittFokus = durchSchritt;
    const gleich = JSON.stringify(neu) === JSON.stringify(eingabe);
    if (typeof seiteNeu === 'string') seite = seiteNeu;
    else if (!gleich || seiteNeu === null) seite = null;
    if (!gleich) programm.clear();   // another synth: its programs start anew
    ruhend = null; wiederhergestellt = false;   // S3: a page told the focus: a dormant input of the file is replaced
    fokusProjekt = slugJetzt();   // the project this input is accepted in; later saves keep it
    await durchlauf(neu);
    sichereFokus();   // after the pass accepted it (S3); an empty body deletes the file
    return durchlaufFehler === fehlerVorher;
  }

  /** Runs `f` after the steps and focus messages that came before it (one at a time). */
  function inReihe<T>(f: () => Promise<T>): Promise<T> {
    const lauf = schrittKette.then(f);
    schrittKette = lauf.then(() => undefined, () => undefined);
    return lauf;
  }

  // ---- presets ----
  const antwort = (e: unknown): { code: number; j: Record<string, unknown> } => {
    if (e instanceof LernFehler || e instanceof GeraeteFehler) return { code: e.code, j: { fehler: e.grund, text: e.text || grundText(e.grund) } };
    if (e instanceof ProjFehler) return { code: e.code, j: { fehler: e.fehler, text: grundText(e.fehler), ...e.extra } };
    ctx.log({ typ: 'controller_fehler', fehler: (e as Error)?.message ?? String(e) });
    return { code: 500, j: { fehler: 'intern', text: grundText('intern') } };
  };
  const nurAndreas = (): void => { if (ctx.quelle() !== 'andreas') throw new LernFehler('nur_andreas', 403); };
  const ungueltig = (t: string): LernFehler => new LernFehler('argument_ungueltig', 400, t);
  const schreib = (pfad: string, f: (d: Record<string, unknown>) => Promise<Record<string, unknown>> | Record<string, unknown>): Route => ({
    methode: 'POST', pfad, schutz: 'fremdePost',
    handler: async (q: http.IncomingMessage, a: http.ServerResponse) => {
      try {
        const d = await leseKoerper(q);
        nurAndreas();
        json(a, 200, { ok: true, ...(await f(d)) });
      } catch (e) { const r = antwort(e); json(a, r.code, r.j); }
    },
  });

  /** The controller place `platz` with its model; refuses a place without a device or without a known model. */
  function platzMitModell(x: unknown): { platz: number; modell: string; k: Konfig; daw: boolean } {
    if (typeof x !== 'number' || !Number.isInteger(x) || x < 1 || x > PLAETZE) throw ungueltig(`platz: a controller place 1..${PLAETZE}`);
    const k = konfig();
    const c = k ? controllerPlaetze(k).find((p) => p.platz === x) : undefined;
    if (!k || !c) throw ungueltig(`platz: no controller on place ${x}`);
    const modell = modellVonPort(c.port);
    if (modell === null) throw ungueltig(`platz: the device on place ${x} is not a learnable controller of the catalogue`);
    return { platz: x, modell, k, daw: dawPort(c.port) };
  }
  const steuerung = (modell: string, z: Zuordnung): string | null => {
    const r = KATALOG.find((m) => m.id === modell)?.regler?.find((x) => x.typ === (z.typ ?? 'cc') && x.nr === z.nr && (x.kanal === z.kanal || x.kanal_daw === z.kanal || z.kanal === 0));
    return r?.name ?? null;
  };

  // Save the place as a preset. 'instrument': the entries of the place that point into the focus base, by control name and knob number. 'fest': the whole table.
  function speichere(d: Record<string, unknown>): Record<string, unknown> {
    const { platz, modell } = platzMitModell(d.platz);
    const eigene = lern.speicher.lies().zuordnungen.filter((z) => z.platz === platz);
    let preset: Preset;
    if (d.art === 'instrument' && fokus?.graph?.startsWith('plugin:')) throw ungueltig('art: the pages of a plugin are generated from its panel; saving a mapping for them is not supported');
    if (d.art === 'instrument' && vorn && fokus?.zeilen && fokus.graph !== null) {
      // a card in front (a stage, a strip): the entries on rows of its kind, by knob number = place in the kind's full list; saved under the kind
      const alle = vorn.alle;
      const eintraege = eigene.filter((z) => alle.includes(z.pfad)).sort((a, b) => alle.indexOf(a.pfad) - alle.indexOf(b.pfad))
        .map((z) => ({ regler: steuerung(modell, z), knopf: alle.indexOf(z.pfad) + 1 }))
        .filter((e): e is { regler: string; knopf: number } => e.regler !== null);
      if (eintraege.length === 0) throw ungueltig('platz: the place has no knob of this device assigned on the card in front; nothing to save');
      preset = { schema: 1, name: vorn.etikett.slice(0, NAME_MAX), modell, art: 'instrument', graph: fokus.graph, eintraege };
    } else if (d.art === 'instrument') {
      if (!fokus || fokus.basis === null || fokus.graph === null) throw new LernFehler('kein_fokus', 409);
      const basis = fokus.basis;
      const eintraege = eigene.filter((z) => z.pfad.startsWith(basis) && /^[1-9][0-9]?$/.test(z.pfad.slice(basis.length)))
        .map((z) => ({ regler: steuerung(modell, z), knopf: Number(z.pfad.slice(basis.length)), ...(z.stufen ? { stufen: z.stufen } : {}) })).filter((e): e is { regler: string; knopf: number; stufen?: number } => e.regler !== null);
      if (eintraege.length === 0) throw ungueltig('platz: the place has no knob of this device assigned on the synth in front; nothing to save');
      // With a page in front only that page is saved: the other pages and the entries without a page stay as the preset in use has them (the user's file,
      // else the factory one), so saving MOD does not lose MAIN.
      const alt = finde(modell, fokus.graph)?.preset ?? null;
      const seiten: Record<string, InstrumentEintrag[]> = { ...(alt?.seiten ?? {}) };
      const pi = alt ? programmVon(platz, alt) : null;   // with programs only the program in front is replaced
      const programme = alt?.programme ? alt.programme.map((x, i) => (i === pi ? { ...x, eintraege } : x)) : undefined;
      if (seite !== null && (pi === null || alt?.programme?.findIndex((x) => x.seite === seite) === pi)) seiten[seite] = eintraege;
      preset = { schema: 1, name: fokus.graph, modell, art: 'instrument', graph: fokus.graph, eintraege: alt && (pi !== null ? pi !== 0 : seite !== null) ? alt.eintraege : eintraege, ...(Object.keys(seiten).length ? { seiten } : {}) , ...(programme ? { programme } : {}) };
    } else if (d.art === 'fest') {
      if (typeof d.name !== 'string' || d.name.trim().length < 1 || d.name.trim().length > NAME_MAX) throw ungueltig(`name: 1 to ${NAME_MAX} characters`);
      if (slugVon(d.name) === '') throw ungueltig('name: needs at least one letter or digit');
      const eintraege = eigene.map((z) => ({ regler: steuerung(modell, z), pfad: z.pfad })).filter((e): e is { regler: string; pfad: string } => e.regler !== null);
      preset = { schema: 1, name: d.name.trim(), modell, art: 'fest', eintraege };
    } else throw ungueltig("art: 'instrument' or 'fest'");
    const id = presets.speichere(preset);
    return { preset: presets.liste(modell).find((p) => p.id === id) };
  }

  // Load a preset onto a place. An instrument preset replaces the knob entries on the focus base (as the follow does); a fest preset replaces every learned entry.
  async function lade(d: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { platz, modell, daw, k } = platzMitModell(d.platz);
    if (typeof d.id !== 'string') throw ungueltig('id: a preset id such as nutzer:lc3/synth-poly');
    const { preset } = presets.lies(d.id);
    if (preset.modell !== modell) throw ungueltig(`id: the preset is for the model ${preset.modell}, the device on place ${platz} is ${modell}`);
    let neu: Neu[], uebersprungen: Uebersprungen[], modus: 'bk' | 'alle' | 'folgen';
    if (preset.art === 'instrument') {
      if (!fokus || fokus.basis === null || fokus.graph === null) throw new LernFehler('kein_fokus', 409);
      if (fokus.graph !== preset.graph) throw new LernFehler('graph_anders', 409, `the preset is for the graph ${graphTitel(String(preset.graph))}, the synth in front has ${graphTitel(String(fokus.graph))}`);
      if (vorn && fokus.zeilen) {
        ({ eintraege: neu, uebersprungen } = loese(preset, fokus.basis, undefined, daw, null, null, pfadVonVorn(vorn)));
        modus = 'folgen';
      }
      else { ({ eintraege: neu, uebersprungen } = loese(preset, fokus.basis, undefined, daw, seite, programmVon(platz, preset))); modus = 'bk'; }
    } else {
      ({ eintraege: neu, uebersprungen } = loese(preset, null, undefined, daw));
      modus = 'alle';
    }
    // a card in front is replaced as the follow does it: its own entries on the encoders of the model go, a fixed assignment stays
    const eigene = modus === 'folgen' ? vornBank(modell, ACHT_GUELTIG, new Set(), daw).eintraege : [];
    const r = await lern.ersetze(platz, neu, modus, eigene, { ...(modus === 'folgen' ? { auchWeg: geschrieben.get(platz) } : {}), behalte: geschrieben });   // what the follow wrote on the other places stays (C1)
    if (r.stand === 'abgelehnt') throw new LernFehler('lernen_abgelehnt', 409, `the assignment was refused (${r.grund ?? 'abgelehnt'}); nothing was changed`);   // the core rolled the table back: remember nothing
    const vorherText = gedaechtnisText(geschrieben);
    // a place whose FOLLOW is off owns what it loads by hand: only a following place remembers loaded rows as the follow's (else the next pass would clear them)
    const gesetzt = folgenVon(k, platz) ? r.gesetzt : [];
    if (modus === 'folgen') {
      if (gesetzt.length > 0) geschrieben.set(platz, gesetzt); else geschrieben.delete(platz);
    } else if (modus === 'bk') {   // a graph preset replaced the graph rows only: what the follow wrote on other rows is still its own
      const rest = (geschrieben.get(platz) ?? []).filter((e) => !/\/bk\/\d+$/.test(e.pfad));
      const jetzt = [...rest, ...gesetzt];
      if (jetzt.length > 0) geschrieben.set(platz, jetzt); else geschrieben.delete(platz);
    } else geschrieben.delete(platz);   // a fixed preset is the person's own table: nothing in it is the follow's
    if (gedaechtnisText(geschrieben) !== vorherText || !fs.existsSync(gedaechtnisDatei)) sichereGedaechtnis();   // the route load persists like a follow pass
    const vorher = JSON.stringify(plaetzeLage());
    angewandt.set(platz, { sig: angewandt.get(platz)?.sig ?? '', preset: d.id });
    if (JSON.stringify(plaetzeLage()) !== vorher) ctx.verteile({ a: 'controller_fokus', f: lage() });
    return { gesetzt: r.gesetzt.length, uebersprungen: [...uebersprungen, ...r.kollidiert.map((z) => ({ regler: steuerung(modell, { ...z, platz }) ?? z.pfad, grund: 'quelle_belegt' }))], ...lern.lage() };
  }

  // S3: set the focus from the file, then the first pass as after any focus message (the places follow, the keys move). A stored input of another project
  // waits (ruhend) until the project listener finds that project open.
  if (fokusPfad !== null) {
    const alt = liesFokus(fokusPfad, (t) => ctx.log({ typ: 'controller_folgen_fehler', fehler: t }));
    if (alt) {
      ruhend = alt;
      wecke();
      if (eingabe !== null) void durchlauf(undefined, true);
    }
  }

  // S7: the ring from its file; a focus that came from the file and is a synth is in it (a ring file of an older version of this server does not exist yet)
  if (ringPfad !== null) {
    ring = liesRing(ringPfad, (t) => ctx.log({ typ: 'controller_folgen_fehler', fehler: t }));
    ringGeschrieben = JSON.stringify(ring);
    const jetzt = ringEintragJetzt();
    if (jetzt !== null && !ring.some((x) => gleicherEintrag(x, jetzt))) { ring = ringMit(ring, jetzt); sichereRing(); }
  }

  return {
    name: 'controller',
    anstoss: () => durchlauf(),
    // S5: only the keys and the pad map are looked at again (a take opened or ended); no focus pass, so it also works without a focus
    aufnahmeAnstoss: () => {
      const lauf = kette.then(async () => {
        const vorher = JSON.stringify(lage());
        await tasten();
        if (JSON.stringify(lage()) !== vorher) ctx.verteile({ a: 'controller_fokus', f: lage() });
      }).catch((e) => ctx.log({ typ: 'controller_folgen_fehler', fehler: (e as Error)?.message ?? String(e) }));
      kette = lauf;
      return lauf;
    },
    lage,
    routen: () => [
      { methode: 'GET', pfad: '/controller/presets', schutz: 'offen', handler: (_q: http.IncomingMessage, a: http.ServerResponse, url: URL) => {
        try {
          const m = url.searchParams.get('modell');
          json(a, 200, { presets: presets.liste(m === null || m === '' ? undefined : m) });
        } catch (e) { const r = antwort(e); json(a, r.code, r.j); }
      } },
      schreib('/controller/presets/speichern', (d) => speichere(d)),
      schreib('/controller/presets/laden', (d) => {
        const lauf = kette.then(() => lade(d));   // after a running follow pass
        kette = lauf.catch(() => undefined);
        return lauf;
      }),
      schreib('/controller/presets/loeschen', (d) => {
        if (typeof d.id !== 'string') throw ungueltig('id: a preset id such as nutzer:lc3/synth-poly');
        presets.loesche(d.id);
        return {};
      }),
      { methode: 'GET', pfad: '/controller/fokus', schutz: 'offen', handler: (_q: http.IncomingMessage, a: http.ServerResponse) => json(a, 200, lage()) },
      // Value feedback of a device bridge (lc3.py): {stellungen: [{pfad, wert}]}, wert 0..1 = the physical position the control behind `pfad` has now, because the
      // bridge sent that value to the device. The core takes it as the position the next absolute value scales from (/k/hand/stellung: position only, no value,
      // no holder, no event), so the next turn continues from the value shown. Sent without waiting for an answer: the core is silent on success.
      { methode: 'POST', pfad: '/controller/stellung', schutz: 'fremdePost', nurAgent: 'Brücke: value feedback of a device bridge (lc3.py), sent by the bridge, never by the page', handler: async (q: http.IncomingMessage, a: http.ServerResponse) => {
        try {
          const d = await leseKoerper(q);
          const liste = d.stellungen;
          const gut = (x: unknown): x is { pfad: string; wert: number } => typeof x === 'object' && x !== null && typeof (x as { pfad?: unknown }).pfad === 'string'
            && /^[a-z0-9_/.]{1,47}$/.test((x as { pfad: string }).pfad) && typeof (x as { wert?: unknown }).wert === 'number' && (x as { wert: number }).wert >= 0 && (x as { wert: number }).wert <= 1;
          if (!Array.isArray(liste) || liste.length < 1 || liste.length > 32 || !liste.every(gut)) throw ungueltig('stellungen: 1 to 32 entries {pfad: a regulator path, wert: 0..1}');   // a path the core does not know is answered there and dropped
          // A target two places hold (C1): the core keeps one position per regulator, so an echo from one device would become the takeover point of the other
          // and its next absolute value would jump the parameter to its knob. Such a position is not told; each device scales from the last value it sent itself.
          const plaetzeJe = new Map<string, Set<number>>();
          for (const z of lern.speicher.lies().zuordnungen) plaetzeJe.set(z.pfad, (plaetzeJe.get(z.pfad) ?? new Set<number>()).add(z.platz));
          const zuMelden = liste.filter((x) => (plaetzeJe.get(x.pfad)?.size ?? 0) < 2);
          for (const x of zuMelden) ctx.sende('/k/hand/stellung', { quelle: 'andreas', pfad: x.pfad, wert: x.wert });
          json(a, 200, { ok: true, gesendet: zuMelden.length });
        } catch (e) { const r = antwort(e); json(a, r.code, r.j); }
      } },
      // Step the program of a following place: {platz, schritt: 1 | -1} (Page down / up on the device, sent by its bridge) or {platz, nr} (1-based, a click
      // on the page). The ends hold (no wrap). The page in front becomes the page of the new program, so the device window shows it.
      { methode: 'POST', pfad: '/controller/programm', schutz: 'fremdePost', handler: async (q: http.IncomingMessage, a: http.ServerResponse) => {
        try {
          const d = await leseKoerper(q);
          const { platz, modell, k } = platzMitModell(d.platz);
          if (!fokus || fokus.graph === null) throw new LernFehler('kein_fokus', 409);
          const liste = finde(modell, fokus.graph)?.preset.programme ?? [];
          if (liste.length === 0) throw new LernFehler('keine_programme', 409, 'the mapping of this synth has no programs');
          const jetzt = programm.get(platz) ?? 0;
          let ziel: number;
          if (d.nr !== undefined) { if (!Number.isInteger(d.nr) || (d.nr as number) < 1 || (d.nr as number) > liste.length) throw ungueltig(`nr: a program 1..${liste.length}`); ziel = (d.nr as number) - 1; }
          else if (d.schritt === 1 || d.schritt === -1) ziel = Math.min(liste.length - 1, Math.max(0, jetzt + d.schritt));
          else throw ungueltig('schritt: 1 or -1, or nr: the program number');
          programm.set(platz, ziel);
          // a device that borrows the presets of this one (Launchkey from the LC3), or the one it borrows from, steps with it: one program for the pair
          for (const c of controllerPlaetze(k)) {
            const m2 = modellVonPort(c.port);
            const verwandt = m2 !== null && m2 !== modell && (KATALOG.find((g) => g.id === m2)?.leiht_von === modell || KATALOG.find((g) => g.id === modell)?.leiht_von === m2);
            if (verwandt && c.platz !== platz && (finde(m2, fokus.graph)?.preset.programme?.length ?? 0) === liste.length) programm.set(c.platz, ziel);
          }
          if (liste[ziel].seite !== undefined) seite = liste[ziel].seite!;
          await durchlauf(undefined, true);
          sichereFokus();
          json(a, 200, { ok: true, ...lage() });
        } catch (e) { const r = antwort(e); json(a, r.code, r.j); }
      } },
      { methode: 'POST', pfad: '/controller/fokus/tasten', schutz: 'fremdePost', handler: async (q: http.IncomingMessage, a: http.ServerResponse) => {
        try {
          const d = await leseKoerper(q);
          nurAndreas();
          if (typeof d.an !== 'boolean') throw ungueltig('an: true or false');
          tastenAn = d.an;
          await durchlauf(undefined, true);
          json(a, 200, { ok: true, ...lage() });
        } catch (e) { const r = antwort(e); json(a, r.code, r.j); }
      } },
      // S7: the ring of the last synths in front (read only; the newest last).
      { methode: 'GET', pfad: '/controller/fokus/ring', schutz: 'offen', nurAgent: 'Brücke: the ring of the last synths, read by the controller bridge; the page shows the focus only', handler: (_q: http.IncomingMessage, a: http.ServerResponse) => json(a, 200, { ring: ring.map((x) => ({ ...x, gueltig: ringGueltig(x) })) }) },
      // S7: step through the ring: {richtung: 1 | -1} (Track right / left on the Launch Control 3, sent by its bridge). The ring wraps and keeps its order; the synth
      // reached becomes the focus like a click on it. A focus that is no synth (a stage, the master, nothing) steps to the oldest (+1) or the newest (-1).
      // Steps run one after the other, so two quick presses move two synths on. Answers the synth now in front (`name`, `graph`, `nr` of `von`).
      { methode: 'POST', pfad: '/controller/fokus/schritt', schutz: 'fremdePost', nurAgent: 'Brücke: step through the focus ring, sent by the Launch Control 3 bridge (Track left or right)', handler: async (q: http.IncomingMessage, a: http.ServerResponse) => {
        try {
          const d = await leseKoerper(q);
          nurAndreas();
          if (d.richtung !== 1 && d.richtung !== -1) throw ungueltig('richtung: 1 (next synth) or -1 (previous synth)');
          const richtung: 1 | -1 = d.richtung;
          const lauf = inReihe(async () => {
            const liste = ring.filter(ringGueltig);
            const r = ringSchritt(liste, ringEintragJetzt(), richtung);
            if (r === null) throw new LernFehler('kein_synth_im_ring', 409, 'no synth was in front lately: touch one first');
            const gewechselt = !(ringEintragJetzt() !== null && gleicherEintrag(r.eintrag, ringEintragJetzt()!));
            const angewandt = gewechselt ? await uebernimm(r.eintrag.eingabe, undefined, true) : true;
            return { angewandt, gewechselt, nr: r.index + 1, von: liste.length, ...ringName(r.eintrag.eingabe) };
          });
          const ergebnis = await lauf;
          // the pass failed (logged): the synth is the focus, but the places did not follow; no "switched" answer for the display
          if (!ergebnis.angewandt) json(a, 502, { fehler: 'durchlauf_fehlgeschlagen', text: 'the synth is in front, but the controller places could not follow (see the log)', ...ergebnis, ...lage() });
          else json(a, 200, { ok: true, ...ergebnis, ...lage() });
        } catch (e) { const r = antwort(e); json(a, r.code, r.j); }
      } },
      { methode: 'POST', pfad: '/controller/fokus', schutz: 'fremdePost', handler: async (q: http.IncomingMessage, a: http.ServerResponse) => {
        try {
          const d = await leseKoerper(q);
          nurAndreas();
          const gegeben = ['kanal', 'spur_id', 'ziel'].filter((s) => d[s] !== undefined);
          if (gegeben.length > 1) throw ungueltig('give either kanal, spur_id or ziel, or nothing for no synth in front');
          let neu: Eingabe = null;
          if (d.kanal !== undefined) {
            if (!kanalGueltig(d.kanal)) {
              throw ungueltig('kanal: an instrument channel such as erz/5, a send such as fx/3 or master');
            }
            neu = { kanal: d.kanal };
          } else if (d.spur_id !== undefined) {
            if (typeof d.spur_id !== 'string' || !SPUR_ID.test(d.spur_id)) throw ungueltig('spur_id: a track id such as s3');
            neu = { spur_id: d.spur_id };
          } else if (d.ziel !== undefined) {
            if (!zielGueltig(d.ziel)) {
              throw ungueltig('ziel: an effect stage, group, return or master such as ins:<stage id>, grp:<id>, ret:<id> or master');
            }
            neu = { ziel: d.ziel };
          }
          if (d.seite !== undefined && d.seite !== null && (typeof d.seite !== 'string' || !SEITE.test(d.seite))) throw ungueltig('seite: a page id of the panel such as main, mod, fx');
          await inReihe(async () => {
            await uebernimm(neu, d.seite as string | null | undefined);
            // S7: the newest synth is the last of the ring; one that has nothing to drive (no graph, a kit stream) does not enter it
            if (istSynth(neu)) { const e = { eingabe: neu, projekt: 'spur_id' in neu ? fokusProjekt : null }; if (ringGueltig(e)) { ring = ringMit(ring, e); sichereRing(); } }
          });
          json(a, 200, lage());
        } catch (e) { const r = antwort(e); json(a, r.code, r.j); }
      } },
    ],
    ereignis(adresse: string, felder: Record<string, unknown>): void {
      if (adresse === '/e/graph') void durchlauf();   // another graph on a channel: the focused one may be it
      if (adresse === '/e/regler') {
        if (typeof felder.pfad === 'string' && typeof felder.wert === 'number' && STUFEN_ZEILE.test(felder.pfad)) zeilenIst.set(felder.pfad, felder.wert);   // the row's value, whoever moved it
        zurueck?.ereignis(felder);
      }
      if (adresse === '/k/willkommen' || adresse === '/e/neustart') {
        if (neuesKernLeben(adresse, felder)) { liveKanal = null; liveFehl = null; zeilenIst.clear(); padStand.clear(); padOhne.clear(); }   // a new core starts with no live-key target (N2)
        void durchlauf();   // on every greeting: sends only what is missing (a paused pad map is asked again when its time has come)
      }
    },
  };
}
