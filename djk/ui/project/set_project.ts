// Set to project (slice 1): the pure converter. The journal of a REC MIX recording (areas/mitschnitt/set_buch.ts) and the live container of the set go
// in, a production project comes out: one track per instrument period of a stream, clips from the pattern landings, lanes from the rides, markers
// from the sections. No files, no session, no core: the caller reads the files, evaluates the pattern texts (loopVon, strudelNoten) and writes.
// The loop player of the set is converted by set_project_player.ts; its audio comes from the caller (`audio`).
//
// Time: the kern beat is the master clock. A pattern landed at kern bar K plays cycle K - versatz (the planer queries the pattern at the absolute beat
// and applies the stream's versatz as `.late(versatz)`, djk/generator/src/window.mjs and planner.mjs), so a clip that starts at project bar t sits at
// the phase ((B0 / taktBeats + t - 1) - versatz) mod L of its loop.
import { MAX_BEAT, type Gruppe, type Projekt, type Return, type Spur } from './model.ts';
import { TOLERANZ_FADER_DB, toleranzVon } from './simplify.ts';
import { baueEntwurf, type StrudelNoten } from './jam_draft.ts';
import { legeFahrtenAn } from './jam_ride_lanes.ts';
import type { JamStand } from './jam_state.ts';
import { pultContainerPfad } from '../../contract/pult.ts';
import { MARKER_MAX } from '../public/production/marker.js';
import { gruppenFader } from './set_project_window.ts';
import { spielerKopf, spielerRegler, spielerSzenen, spielerTeil, type SetAudio } from './set_project_player.ts';
import type { EntwurfQuelle, EntwurfStand, Fahrt } from '../areas/proj/jam_read.ts';
import { kitTeile, type KitKlaenge } from './set_project_kit.ts';
import type { EreignisSieb } from './pattern_clip.ts';

export const SET_ABSCHNITT_MIN_TAKTE = 4;
const NAME_MAX = 40;
const AUS_DB = -200;
const EPS = 1e-6;

export type Zeile = Record<string, any>;
export interface Journal { kopf: Zeile; zeilen: Zeile[]; ende: Zeile | null; kaputt: number; thinned?: number; gerastert?: number;
  /** The `maschine_wert` and `maschine_lauf` lines, apart from the events: they never move the order of the others. */
  maschine?: Zeile[] }
export interface EndeDatei { s0: number; rate: number; frames: number }
export class SetFehler extends Error {
  grund: string;
  constructor(grund: string, text: string) { super(text); this.grund = grund; }
}

const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const runde6 = (x: number): number => Math.round(x * 1e6) / 1e6;

/** The reader keeps at most this many control moves in memory (a journal of a whole night holds millions); every other line is always kept. It is the
 *  number a journal could hold at most before the night-long cap, so the conversion of a long set costs no more than that did. */
export const REGLER_IM_SPEICHER = 200_000;

// A very long journal is thinned by value: a move stays when it differs from the kept value in force by the tolerance of its control or more (the one
// of the lane thinning, simplify.ts), or stands at a pause (a resting value, the start of the next move), so a short kill and a hold survive. `mal`
// scales tolerance and pause length. A switch keeps every change, the last move of each control stays, the moves of an envelope are read by nobody.
const RUHE_BEATS = 0.5;
const MAL_MAX = 512;   // about 150 dB on a fader: a kill is still a change
const istZug = (z: Zeile): boolean => z.art === 'regler' && typeof z.pfad === 'string' && zahl(z.beat) && zahl(z.wert);
const toleranz = (pfad: string): number => {
  if (/\/(mute|solo)$|\/kill\//.test(pfad)) return 1e-9;
  return toleranzVon(pfad.endsWith('/pan') ? 'pan' : /\/bk\/\d+$/.test(pfad) ? 'geraet.' : 'fader');
};

function duenne(zeilen: Zeile[], mal: number, pause: WeakMap<Zeile, number>): Zeile[] {
  const letzte = new Map<string, Zeile>(), gilt = new Map<string, number>();
  for (const z of zeilen) if (istZug(z) && z.halter !== 'huelle') letzte.set(z.pfad, z);
  return zeilen.filter((z) => {
    if (!istZug(z)) return true;
    if (z.halter === 'huelle') return false;
    const w = gilt.get(z.pfad);
    if (w !== undefined && letzte.get(z.pfad) !== z && (pause.get(z) ?? 0) <= RUHE_BEATS * mal && Math.abs(z.wert - w) < toleranz(z.pfad) * mal) return false;
    gilt.set(z.pfad, z.wert);
    return true;
  });
}

// The fallback for a journal the value thinning cannot shrink enough (thousands of separate moves per control): the last move of each control in every
// step of `schritt` beats
function raster(zeilen: Zeile[], schritt: number): Zeile[] {
  const danach = new Map<string, number>(), aus: Zeile[] = [];
  for (let i = zeilen.length - 1; i >= 0; i--) {
    const z = zeilen[i];
    if (z.art === 'regler' && typeof z.pfad === 'string' && zahl(z.beat)) {
      if (z.halter === 'huelle') continue;
      const b = Math.floor(z.beat / schritt);
      if (danach.get(z.pfad) === b) continue;
      danach.set(z.pfad, b);
    }
    aus.push(z);
  }
  return aus.reverse();
}

/** Reads a `.set.jsonl` line by line: a broken line is skipped and counted. The head is the first `kopf` line, the end the last `ende` line. Past
 *  `reglerMax` control moves they are thinned, so the memory stays bounded however long the set was: by value (`thinned`: a level differs from the one
 *  ridden by less than `thinned` times the lane tolerance), and only if that is not enough by time (`gerastert`, in beats). */
export function journalLeser(reglerMax = REGLER_IM_SPEICHER, fenster?: { von: number; bis: number }): { zeile(roh: string): void; fertig(): Journal } {
  let kopf: Zeile | null = null, ende: Zeile | null = null, kaputt = 0, regler = 0, mal = 1, schritt = 0, duenn = false;
  let zeilen: Zeile[] = [];
  let maschine: Zeile[] = [];
  let knoepfe = 0;
  // with a window: before it only the last move of each control counts (the state at its start), after it none
  const davor = new Map<string, Zeile>(), weg = new Set<Zeile>();
  const raeume = (): void => { if (weg.size > 0) { zeilen = zeilen.filter((x) => !weg.has(x)); weg.clear(); regler = zaehle(); } };
  const pause = new WeakMap<Zeile, number>(), zuvor = new Map<string, Zeile>();   // per move: the longest silence of its control before or after it
  const merkePause = (z: Zeile): void => {
    const vor = zuvor.get(z.pfad);
    zuvor.set(z.pfad, z);
    if (!vor || !(z.beat - vor.beat > RUHE_BEATS)) return;
    pause.set(vor, Math.max(pause.get(vor) ?? 0, z.beat - vor.beat));
    pause.set(z, z.beat - vor.beat);
  };
  const zaehle = (): number => zeilen.reduce((n, x) => n + (x.art === 'regler' ? 1 : 0), 0);
  return {
    zeile(roh: string): void {
      if (roh.trim() === '') return;
      let z: Zeile;
      try { z = JSON.parse(roh); } catch { kaputt++; return; }
      if (typeof z !== 'object' || z === null || typeof z.art !== 'string') { kaputt++; return; }
      if (z.art === 'kopf') { if (kopf === null) kopf = z; return; }
      if (z.art === 'ende') { ende = z; return; }
      if (z.art === 'maschine_wert' || z.art === 'maschine_lauf') {
        maschine.push(z);
        // a night of knob rides: every second knob line goes once there are too many
        if (z.art === 'maschine_wert' && ++knoepfe > reglerMax) {
          let n = 0;
          maschine = maschine.filter((x) => x.art !== 'maschine_wert' || n++ % 2 === 1);
          knoepfe = Math.floor(n / 2);
        }
        return;
      }
      if (fenster && istZug(z)) {
        if (z.beat >= fenster.bis) return;
        if (z.beat < fenster.von && z.halter !== 'huelle') {
          const alt = davor.get(z.pfad);
          if (alt) weg.add(alt);
          davor.set(z.pfad, z);
          if (weg.size > 10_000) raeume();
        }
      }
      zeilen.push(z);
      if (istZug(z) && z.halter !== 'huelle') merkePause(z);
      if (z.art !== 'regler' || ++regler <= reglerMax) return;
      // thin with the tolerance reached so far; it only gets coarser when that does not free half of the room
      duenn = true;
      zeilen = duenne(zeilen, mal, pause);
      for (regler = zaehle(); regler > reglerMax / 2 && schritt < 1024; regler = zaehle()) {
        if (mal < MAL_MAX) zeilen = duenne(zeilen, mal *= 2, pause);
        else zeilen = raster(zeilen, schritt = schritt ? schritt * 2 : 1 / 16);
      }
    },
    fertig(): Journal {
      if (kopf === null) throw new SetFehler('journal_kaputt', 'the journal has no head line');
      if (!kopf.uhr || !zahl(kopf.uhr.beat) || !zahl(kopf.uhr.bpm) || kopf.uhr.bpm <= 0 || !zahl(kopf.uhr.sample)) {
        throw new SetFehler('journal_kaputt', 'the head line has no usable clock');
      }
      // a move thinned again with a doubled tolerance adds up: less than 2 * mal times the tolerance in all
      raeume();
      return { kopf, zeilen, ende, kaputt, maschine, ...(duenn ? { thinned: 2 * mal - 1 } : {}), ...(schritt ? { gerastert: schritt } : {}) };
    },
  };
}

export function leseJournal(text: string): Journal {
  const leser = journalLeser();
  for (const roh of text.split('\n')) leser.zeile(roh);
  return leser.fertig();
}

export interface Zeitachse { B0: number; versatz_s: number; takte: number; bpm: number; endBeat: number; hinweise: string[] }

/** The bars where a section starts: bar 1, then every boundary at least SET_ABSCHNITT_MIN_TAKTE after the one before. More than the markers of a project
 *  (a long evening has hundreds): the distance doubles until they fit; an announced bar keeps the short distance as long as that is enough. */
export function abschnittTakte(grenzen: number[], ansagen: ReadonlySet<number>): { behalten: number[]; abstand: number } {
  const takte = [...new Set([1, ...grenzen])].filter((x) => x >= 1).sort((a, b) => a - b);
  for (let abstand = SET_ABSCHNITT_MIN_TAKTE, namen = SET_ABSCHNITT_MIN_TAKTE; ; abstand *= 2) {
    const behalten: number[] = [];
    for (const t of takte) if (behalten.length === 0 || t - behalten[behalten.length - 1] >= (ansagen.has(t) ? namen : abstand)) behalten.push(t);
    if (behalten.length <= MARKER_MAX) return { behalten, abstand };
    if (abstand >= 64) namen = abstand;
  }
}

/** The bar grid of the project on the kern beat axis (plan 3.1). `endeDatei` is the end file of the recorder (`<wav>.json`), absent when it is missing. */
export function zeitachse(kopf: Zeile, ende: Zeile | null, endeDatei: EndeDatei | null, taktBeats: number, letzterBeat?: number,
  neustart = false): Zeitachse {
  const hinweise: string[] = [];
  const bpm = kopf.uhr.bpm as number;
  let beatAnS0 = kopf.uhr.beat as number;
  if (endeDatei && zahl(endeDatei.s0) && zahl(endeDatei.rate) && endeDatei.rate > 0) {
    beatAnS0 = kopf.uhr.beat + (endeDatei.s0 - kopf.uhr.sample) / endeDatei.rate * bpm / 60;
  } else {
    hinweise.push('the recording has no end file: the first recorded sample is taken at the head of the journal, the bars may sit off by the start delay');
  }
  const B0 = Math.ceil(beatAnS0 / taktBeats - EPS) * taktBeats;
  let endBeat: number;
  if (endeDatei && zahl(endeDatei.frames) && zahl(endeDatei.rate) && endeDatei.rate > 0) {
    // The end line ties a beat to a sample: from there back to the last recorded sample. The head tempo alone is wrong once the tempo changed.
    const u = ende?.uhr;
    const nach = u && zahl(u.sample) && zahl(u.beat) && zahl(u.bpm) ? (u.sample - (endeDatei.s0 + endeDatei.frames)) / endeDatei.rate : null;
    endBeat = !neustart && nach !== null && nach > -1 ? u.beat - nach * u.bpm / 60
      : Math.max(beatAnS0 + endeDatei.frames / endeDatei.rate * bpm / 60, letzterBeat ?? -Infinity);
  } else if (ende && ende.uhr && zahl(ende.uhr.beat)) endBeat = ende.uhr.beat;
  else if (letzterBeat !== undefined) { endBeat = letzterBeat; hinweise.push('the journal has no end line: the length is taken from the last event'); }
  else endBeat = B0;
  const takte = Math.floor((endBeat - B0) / taktBeats + EPS);
  return { B0, versatz_s: runde6((B0 - beatAnS0) * 60 / bpm), takte, bpm, endBeat, hinweise };
}

const stromVonKanal = (kanal: unknown): number | null => {
  const m = typeof kanal === 'string' ? /^(?:erz|strom)\/(\d+)$/.exec(kanal) : null;
  return m ? Number(m[1]) : null;
};
const KLANG_STROM: Record<string, number> = { bass: 2, melodie: 3 };

export type Geraet = { art: 'kit'; kit: string } | { art: 'surge'; slot: number; klang: string } | { art: 'bk'; graph: string } | { art: 'keins' };
export interface Periode { strom: number; von: number; bis: number; geraet: Geraet; spur?: string;
  /** A part of the drum kit that played: which hits are its own, and whether it is the second part of a combined kit. */
  sieb?: EreignisSieb; zweiter?: boolean }
interface Stand { beat: number; text: string; versatz: number; bezeichnung?: string }

const stumm = (t: string): boolean => /^\s*(?:silence\s*;?)?\s*$/.test(t);

/** The kit of stream 1 at the head of the journal (`a` or `a+b`). A journal that names none: the base kit the live project recorded when the recording
 *  stopped (`strom_kits`), else "starter"; both with a hint. */
const kitName = (kopf: Zeile, hinweise: string[], gemerkt?: string): string => {
  const roh = typeof kopf.kit?.name === 'string' && kopf.kit.name !== '' ? kopf.kit.name : null;
  if (roh !== null) return roh;
  hinweise.push(gemerkt ? `stream 1: the journal names no kit; "${gemerkt}" is used, the base kit of the live project when the recording stopped `
    + '(sounds that came from an added kit are silent)' : 'stream 1: the journal names no kit; the kit "starter" is used');
  return gemerkt ?? 'starter';
};

/** The instrument periods of every stream: the instrument at the head of the journal, then a new period at every kit, graph or Surge sound change. */
export function instrumentPerioden(j: Journal, stroeme: number[], hinweise: string[], gemerktesKit?: string): Map<number, Periode[]> {
  const aus = new Map<number, Periode[]>();
  const kopf = j.kopf;
  for (const n of stroeme) {
    let g: Geraet = { art: 'keins' };
    const graph = kopf.graphen?.[`erz/${n}`] ?? kopf.graphen?.[`strom/${n}`];
    const wirt = n === 2 ? kopf.wirt?.bass : n === 3 ? kopf.wirt?.melodie : undefined;
    if (n === 1) g = { art: 'kit', kit: kitName(kopf, hinweise, gemerktesKit) };
    else if (typeof graph === 'string' && graph !== '') g = { art: 'bk', graph };
    else if ((n === 2 || n === 3) && typeof wirt?.klang === 'string') g = { art: 'surge', slot: n - 1, klang: wirt.klang };
    aus.set(n, [{ strom: n, von: -Infinity, bis: Infinity, geraet: g }]);
  }
  const neu = (n: number, beat: number, g: Geraet): void => {
    const l = aus.get(n);
    if (!l) return;
    const letzte = l[l.length - 1];
    if (JSON.stringify(letzte.geraet) === JSON.stringify(g)) return;
    letzte.bis = beat;
    l.push({ strom: n, von: beat, bis: Infinity, geraet: g });
  };
  for (const z of j.zeilen) {
    if (!zahl(z.beat)) continue;
    if (z.art === 'kit') {
      if (z.strom === 1 && typeof z.name === 'string' && z.name !== '') neu(1, z.beat, { art: 'kit', kit: z.name });
    } else if (z.art === 'graph') {
      const n = stromVonKanal(z.kanal);
      if (n === null || n === 1 || typeof z.name !== 'string') continue;
      neu(n, z.beat, z.name === '' ? { art: 'keins' } : { art: 'bk', graph: z.name });
    } else if (z.art === 'klang' && typeof z.gruppe === 'string' && KLANG_STROM[z.gruppe] !== undefined && typeof z.klang === 'string') {
      const n = KLANG_STROM[z.gruppe];
      const l = aus.get(n);
      if (!l) continue;
      const jetzt = l[l.length - 1].geraet;
      if (jetzt.art === 'surge') {
        if (jetzt.klang !== z.klang) {
          hinweise.push(`stream ${n}: one Surge slot per stream, so the later sound ${z.klang} is not a separate track (follow-up F6)`);
        }
        continue;
      }
      neu(n, z.beat, { art: 'surge', slot: n - 1, klang: z.klang });
    }
  }
  return aus;
}

/** The pattern states of a stream: its state at the head, then every landing. */
function stroemeStaende(j: Journal, n: number): Stand[] {
  const k = (j.kopf.stroeme ?? []).find((s: Zeile) => s.strom === n);
  const aus: Stand[] = [];
  if (k && typeof k.text === 'string') aus.push({ beat: -Infinity, text: k.text, versatz: zahl(k.versatz) ? k.versatz : 0,
    ...(typeof k.bezeichnung === 'string' ? { bezeichnung: k.bezeichnung } : {}) });
  for (const z of j.zeilen) {
    if (z.art !== 'muster' || z.strom !== n || !zahl(z.beat) || typeof z.text !== 'string') continue;
    aus.push({ beat: z.beat, text: z.text, versatz: zahl(z.versatz) ? z.versatz : 0,
      ...(typeof z.bezeichnung === 'string' ? { bezeichnung: z.bezeichnung } : {}) });
  }
  return aus.sort((a, b) => a.beat - b.beat);
}
const standBei = (l: Stand[], beat: number): Stand | null => { let s: Stand | null = null; for (const x of l) if (x.beat <= beat + EPS) s = x; return s; };

// Lines that are only kept in the journal: they stand beside the events and neither move their order forward nor count as dropped.
const NUR_JOURNAL = new Set(['uhr', 'maschine_wert', 'maschine_lauf', 'maschine_inhalt', 'marke']);

/** Drops the events of a kern restart that fall back in time by more than a bar; returns what is left and how many went. */
export function ordneZeilen(zeilen: Zeile[], taktBeats: number): { zeilen: Zeile[]; verworfen: number } {
  let hoechster = -Infinity, verworfen = 0;
  const aus: Zeile[] = [];
  for (const z of zeilen) {
    if (zahl(z.beat) && z.art !== 'zelle' && !NUR_JOURNAL.has(z.art)) {   // a `zelle` line carries the landing beat of a launch, which may lie far back
      if (z.beat < hoechster - taktBeats) { verworfen++; continue; }
      hoechster = Math.max(hoechster, z.beat);
    }
    aus.push(z);
  }
  return { zeilen: aus, verworfen };
}

export interface Eingabe {
  journal: Journal;
  live: Projekt;
  endeDatei: EndeDatei | null;
  /** The recording as the comment at beat 0 names it (the WAV file name). */
  aufnahme?: string;
  /** Kern beats at which a groove machine run starts inside the recording (they are section boundaries); the arrangement itself comes from `maschinen`. */
  maschinenStarts?: number[];
  /** A part of the recording instead of all of it (set_project_window.ts); the state at its start comes from every line before it. */
  fenster?: { B0: number; takte: number; bpm: number; versatz_s: number };
  /** Stop after this many bars: the whole set would be more than one project can hold (set_project_passend.ts). */
  hoechstens?: number;
}
export interface SetDeps {
  strudelNoten: StrudelNoten;
  /** The sounds of an installed kit; null when it cannot be read. */
  kitKlaenge: KitKlaenge;
  /** The loop of a pattern text in bars, or the reason it cannot be evaluated. */
  loopVon(code: string): number | { fehler: string };
  /** The groove machine part (plan 3.6): runs on the built project after the clips and rides. */
  maschinen?(gebaut: Projekt,
    z: { B0: number; endBeat: number; takte: number; taktBeats: number }): { projekt: Projekt; hinweise: string[]; spuren: SpurAntwort[];
    /** The groups it built, each with the place it stands for. */
    gruppen?: { platz: number; gruppe_id: string }[];
    /** A run was left out because the project would be over a limit. */
    zu_gross?: boolean };
  meldung?(spurId: string, gruende: Record<string, string>): void;
  /** The audio of a cell of the loop player, copied into the new project. */
  audio?: SetAudio;
}
export interface SpurAntwort { spur_id: string; name: string; quelle: string; clips: number }
export interface Abschnitt { name: string; von_takt: number; bis_takt: number }
export interface SetErgebnis {
  projekt: Projekt; takte: number; tempo_bpm: number; versatz_s: number; abschnitte: Abschnitt[]; spuren: SpurAntwort[]; hinweise: string[];
  /** A machine run is missing because the project would be over a limit. */
  zu_gross?: boolean;
}

const kuerze = (t: string): string => t.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
const buchstaben = (i: number): string => {
  let s = '', n = i;
  do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return s;
};

const reglerPfad = (strom: Spur | null, was: string): string | null => (strom ? `spur/${strom.nr}/${was}` : null);

/** The whole conversion. Throws SetFehler for a journal or recording that cannot be converted at all. */
export function setZuProjekt(e: Eingabe, deps: SetDeps): SetErgebnis {
  const live = e.live;
  const taktBeats = live.taktart[0] * 4 / live.taktart[1];
  const hinweise: string[] = [];
  const j = e.journal;
  if (j.kaputt > 0) hinweise.push(`${j.kaputt} broken journal line(s) were skipped`);
  if (j.thinned) {
    const db = Math.round(j.thinned * TOLERANZ_FADER_DB * 10) / 10;
    hinweise.push(`the journal is very long: its control rides were thinned, a level may differ by up to ${db} dB from what was ridden `
      + '(pan and knobs in proportion)'
      + (j.gerastert ? `; only one move per control every ${j.gerastert} beat(s) was kept, so short rides can be missing` : ''));
  }
  const geordnet = ordneZeilen(j.zeilen, taktBeats);
  if (geordnet.verworfen > 0) hinweise.push(`${geordnet.verworfen} event(s) with a beat far before their predecessor (a kern restart) were dropped`);
  const jn: Journal = { ...j, zeilen: geordnet.zeilen };
  let letzter: number | undefined;
  for (const z of jn.zeilen) if (zahl(z.beat)) letzter = Math.max(letzter ?? -Infinity, z.beat);
  const zeit = zeitachse(jn.kopf, jn.ende, e.endeDatei, taktBeats, letzter, j.zeilen.some((z) => z.art === 'neustart'));
  if (e.fenster) Object.assign(zeit, e.fenster, { endBeat: e.fenster.B0 + e.fenster.takte * taktBeats });
  hinweise.push(...zeit.hinweise);
  const { B0 } = zeit;
  let { takte, endBeat } = zeit;
  if (takte < 1) throw new SetFehler('set_zu_kurz', 'the recording holds no complete bar');
  const passt = Math.floor(MAX_BEAT / taktBeats);   // a project ends at MAX_BEAT: a longer set is converted as far as one reaches
  if (takte > passt) {
    hinweise.push(`the set is longer than a project can hold: converted up to bar ${passt} of ${takte}; the rest stays in the recording and its journal`);
    takte = passt;
    endBeat = B0 + takte * taktBeats;
  }
  if (e.hoechstens !== undefined && takte > e.hoechstens) {
    hinweise.push(`the set plays more than one project can hold: converted up to bar ${e.hoechstens} of ${takte}; take the rest as a part of the recording`);
    takte = e.hoechstens;
    endBeat = B0 + takte * taktBeats;
  }
  const imFenster = (b: number): boolean => b > B0 - EPS && b < endBeat - EPS;
  let tempoGesagt = false;
  for (const z of jn.zeilen) {
    if (z.art === 'neustart' && zahl(z.beat) && imFenster(z.beat)) hinweise.push(`the kern restarted at bar ${Math.floor((z.beat - B0) / taktBeats) + 1}`);
    if (z.art === 'weiter' && zahl(z.beat) && imFenster(z.beat)) {
      hinweise.push(`the page server restarted at bar ${Math.floor((z.beat - B0) / taktBeats) + 1}; events in between are missing`);
    }
    if (z.art === 'voll') hinweise.push('the journal stopped taking control moves (size cap); later rides are missing');
    if (z.art === 'tempo' && !tempoGesagt && zahl(z.bpm) && zahl(z.beat) && imFenster(z.beat) && Math.abs(z.bpm - zeit.bpm) > 1e-6) {
      tempoGesagt = true;
      hinweise.push(`tempo changed at bar ${Math.floor((z.beat - B0) / taktBeats) + 1} (${zeit.bpm} -> ${z.bpm} BPM); the project keeps ${zeit.bpm}`);
    }
  }
  const toTakt = (beat: number): number => Math.round((beat - B0) / taktBeats) + 1;
  let abseits = 0;
  const takt = (beat: number): number => {
    const r = (beat - B0) / taktBeats;
    if (Math.abs(r - Math.round(r)) * taktBeats > 0.1) abseits++;
    return Math.max(1, toTakt(beat));
  };

  // the streams of the set: the strom tracks of the live copy
  const stromSpuren = live.spuren.filter((s) => s.art === 'strom').sort((a, b) => (a.strom as number) - (b.strom as number));
  const stroeme = stromSpuren.map((s) => s.strom as number);
  const perioden = instrumentPerioden(jn, stroeme, hinweise, live.strom_kits?.['1']);
  // the drum kit that played: a combined kit becomes one period per part, side by side; each part takes its own hits
  const stilleKlaenge = new Set<string>(), kitZiele = new Set<string>();
  for (const [n, liste] of perioden) perioden.set(n, liste.flatMap((per) => {
    if (per.geraet.art !== 'kit') return [per];
    kitZiele.add(per.geraet.kit);
    return kitTeile(per.geraet.kit, deps.kitKlaenge, (k) => stilleKlaenge.add(k))
      .map((t, i): Periode => ({ ...per, geraet: { art: 'kit', kit: t.kit }, ...(t.sieb ? { sieb: t.sieb } : {}), ...(i > 0 ? { zweiter: true } : {}) }));
  }));

  // which periods sound, and the states inside them
  const staende = new Map<number, Stand[]>();
  for (const n of stroeme) staende.set(n, stroemeStaende(jn, n));
  const klingt = (p: Periode): boolean => {
    if (p.geraet.art === 'keins') return false;
    const l = staende.get(p.strom) ?? [];
    const von = Math.max(p.von, B0), bis = Math.min(p.bis, endBeat);
    if (bis - von < EPS) return false;
    const a = standBei(l, von);
    if (a && !stumm(a.text)) return true;
    return l.some((s) => s.beat > von + EPS && s.beat < bis - EPS && !stumm(s.text));
  };

  // the seed project: the live copy without everything that only exists in the live container
  const p = structuredClone(live) as Projekt;
  const strudel = (p.gruppen ?? []).find((g) => g.strudel !== undefined && !g.ausgang);
  const spieler = spielerKopf(jn);
  if (!strudel && !spieler) throw new SetFehler('kein_liveprojekt', 'the live project has no strudel group');
  const wert = (pfad: string | null, beat: number, vorgabe: number): number => {
    if (pfad === null) return vorgabe;
    let w: number | undefined = zahl(jn.kopf.regler?.[pfad]) ? jn.kopf.regler[pfad] : undefined;
    for (const z of jn.zeilen) {
      if (z.art === 'regler' && z.pfad === pfad && zahl(z.wert) && zahl(z.beat) && z.beat <= beat + EPS && z.halter !== 'huelle') w = z.wert;
    }
    return w ?? vorgabe;
  };
  const strudelReturns = (p.returns ?? []).filter((r) => r.strudel !== undefined);
  const returnIds = new Set(strudelReturns.map((r) => r.id));
  p.returns = strudelReturns.map((r) => { const { strudel: _s, gruppe: _g,
    ...rest } = r as Return & { strudel?: unknown; gruppe?: unknown }; return rest as Return; });
  if (p.returns.length === 0) delete p.returns;
  const nurRueckwege = <T extends { sends?: { id: string; db: number }[] }>(x: T): void => {
    if (!x.sends) return;
    x.sends = x.sends.filter((s) => returnIds.has(s.id));
    if (x.sends.length === 0) delete x.sends;
  };
  // the streams group stays as the home of the stream tracks, without the live marker
  const gruppe = strudel as Gruppe | undefined;   // absent: a set of the loop player alone, on a live project without streams
  if (gruppe) {
    delete (gruppe as { strudel?: unknown }).strudel;
    gruppe.name = 'Streams';
    nurRueckwege(gruppe);
  }
  // the container strip that holds the streams (place A..D = deck/1, deck/2, pad/1, pad/2) scales every stream: its fader at the start of the set goes
  // onto the group
  const platzIdx = gruppe ? (live.plaetze ?? []).findIndex((x) => (x as { gruppe?: string }).gruppe === gruppe.id) : -1;
  if (gruppe && platzIdx >= 0) gruppe.fader_db = wert(`${pultContainerPfad[platzIdx]}/fader`, B0, gruppe.fader_db);
  p.gruppen = gruppe ? [gruppe] : [];
  delete p.live; delete p.plaetze; delete p.session; delete p.szenen; delete p.loopplayer;
  const vorlagen = new Map<number, Spur>();   // the strom track of each stream as the set had it
  for (const s of stromSpuren) vorlagen.set(s.strom as number, s);
  p.spuren = [];

  const zuweisung = new Map<Periode, Spur>();
  const siebe = new Map<string, EreignisSieb>();   // per drum track
  const bk = (n: number, von: number): Record<string, number> => {
    const aus: Record<string, number> = {};
    for (let k = 1; k <= 64; k++) {
      const w = wert(`strom/${n}/bk/${k}`, von, NaN);
      if (Number.isFinite(w)) aus[`k${k}`] = w;
    }
    return aus;
  };
  let idZaehler = Math.max(live.naechste_id?.spur ?? 1, 1 + Math.max(0, ...live.spuren.map((x) => Number(/^s(\d+)$/.exec(x.id)?.[1] ?? 0)))) - 1;
  let nrZaehler = Math.max(0, ...live.spuren.map((x) => x.nr));
  for (const n of stroeme) {
    const vorlage = vorlagen.get(n) as Spur;
    let zaehler = 0, erste = true;
    for (const per of perioden.get(n) ?? []) {
      if (!klingt(per)) continue;
      if (!per.zweiter) zaehler++;
      const s = structuredClone(vorlage) as Spur & Record<string, unknown>;
      // later periods are clones with their own id; the first one keeps the id of the set's track
      if (!erste) { s.id = `s${++idZaehler}`; s.nr = ++nrZaehler; }
      erste = false;
      s.art = 'instrument';
      for (const f of ['strom', 'filter', 'eq', 'kill', 'fx', 'von', 'zellen', 'mzellen'] as const) delete s[f];
      if (vorlage.filter || vorlage.eq || vorlage.kill || vorlage.fx) hinweise.push(`stream ${n}: the EQ or filter of the set is not carried (follow-up F4)`);
      s.clips = [];
      if (zaehler > 1) s.name = `${vorlage.name} ${zaehler}`;
      if (per.zweiter && per.geraet.art === 'kit') s.name = `${vorlage.name} ${per.geraet.kit}${zaehler > 1 ? ` ${zaehler}` : ''}`;
      if (per.sieb) siebe.set(s.id, per.sieb);
      const von = Math.max(per.von, B0);
      const g = per.geraet;
      s.geraet = g.art === 'kit' ? { art: 'intern', name: 'kit', kit: g.kit }
        : g.art === 'surge' ? { art: 'wirt', name: 'surge', slot: g.slot, patch: g.klang }
          : { art: 'intern', name: 'bk', graph: (g as { graph: string }).graph, parameter: bk(n, von) };
      if (g.art === 'surge') s.freeze = null;   // a Surge track always says whether it is frozen
      s.fader_db = wert(reglerPfad(vorlage, 'fader'), B0, vorlage.fader_db);
      for (const sd of s.sends ?? []) sd.db = wert(`spur/${vorlage.nr}/send/${returnNr(live, sd.id)}`, B0, sd.db);
      // a send the evening had closed: a project send has to be above -200 dB (its ride may open it later)
      for (const sd of s.sends ?? []) sd.db = Math.max(sd.db, AUS_DB + 1);
      nurRueckwege(s);
      p.spuren.push(s);
      zuweisung.set(per, s);
    }
    if (zaehler === 0) hinweise.push(`stream ${n}: nothing sounded during the recording; no track`);
  }
  p.naechste_id = { ...p.naechste_id, spur: idZaehler + 1 };
  // the states of the clips
  const q: EntwurfQuelle = { takte, tempo_bpm: zeit.bpm, staende: [], szenen: [], fahrten: [], hinweise: [] };
  const grenzen = new Set<number>([1]);
  const fehlerTexte = new Set<string>();
  const standVon = (s: Stand, t: number): JamStand => {
    if (stumm(s.text)) return { quelle: 'stumm' };
    const l = deps.loopVon(s.text);
    if (typeof l !== 'number') { fehlerTexte.add(`${l.fehler}`); return { quelle: 'stumm' }; }
    const K = B0 / taktBeats + t - 1;
    return { quelle: 'strudel', code: s.text, loop_takte: l, phase_takte: (((K - s.versatz) % l) + l) % l };
  };
  for (const n of stroeme) {
    const l = staende.get(n) ?? [];
    for (const per of perioden.get(n) ?? []) {
      const spur = zuweisung.get(per);
      if (!spur) continue;
      const von = Math.max(per.von, B0), bis = Math.min(per.bis, endBeat);
      const t0 = per.von <= B0 + EPS ? 1 : takt(per.von);
      const a = standBei(l, von);
      if (a) q.staende.push({ takt: t0, spur: spur.id, stand: standVon(a, t0), ...(a.bezeichnung ? { bezeichnung: a.bezeichnung } : {}) } as EntwurfStand);
      if (per.von > B0 + EPS) grenzen.add(t0);
      for (const s of l) {
        if (!(s.beat > von + EPS && s.beat < bis - EPS)) continue;
        const t = takt(s.beat);
        q.staende.push({ takt: t, spur: spur.id, stand: standVon(s, t), ...(s.bezeichnung ? { bezeichnung: s.bezeichnung } : {}) } as EntwurfStand);
        grenzen.add(t);
      }
      if (per.bis < endBeat - EPS) q.staende.push({ takt: takt(per.bis), spur: spur.id, stand: { quelle: 'stumm' } });
    }
  }
  for (const t of fehlerTexte) hinweise.push(`a pattern could not be evaluated and is silent in the project: ${t}`);
  if (abseits > 0) hinweise.push(`${abseits} event(s) did not land on a bar line and were put on the nearest bar`);

  // sections: pattern landings, instrument changes, machine launches and announcements, at least four bars apart
  for (const b of e.maschinenStarts ?? []) if (imFenster(b)) grenzen.add(takt(b));
  for (const b of spielerSzenen(jn)) if (imFenster(b)) grenzen.add(Math.max(1, toTakt(b)));
  const ansagen: { takt: number; text: string }[] = [];
  for (const z of jn.zeilen) {
    if (z.art === 'ansage' && zahl(z.beat) && imFenster(z.beat) && typeof z.text === 'string' && kuerze(z.text) !== '') {
      const t = takt(z.beat); ansagen.push({ takt: t, text: kuerze(z.text) }); grenzen.add(t);
    }
  }
  const { behalten, abstand } = abschnittTakte([...grenzen].filter((x) => x <= takte), new Set(ansagen.map((a) => a.takt)));
  if (abstand > SET_ABSCHNITT_MIN_TAKTE) {
    hinweise.push(`a project holds ${MARKER_MAX} markers: sections closer than ${abstand} bars are joined, announcements stay`);
  }
  const abschnitte: Abschnitt[] = behalten.map((t, i) => {
    const bis = i + 1 < behalten.length ? behalten[i + 1] - 1 : takte;
    const a = ansagen.find((x) => x.takt >= t - 0 && x.takt <= t + 1 && x.takt <= bis);
    return { name: a ? a.text : `Section ${buchstaben(i)}`, von_takt: t, bis_takt: bis };
  });
  q.szenen = abschnitte.map((a) => ({ takt: a.von_takt, name: a.name }));

  // rides
  const nichtUmgesetzt = new Map<string, number>();
  // the faders of the places that become a group (streams, groove machines) ride as a lane of that group
  const platzPfad = (platz: number): string => `${pultContainerPfad[platz - 1]}/fader`;
  const plaetze = (live.plaetze ?? []) as { typ?: string; gruppe?: string }[];
  const alsGruppe = new Set(plaetze.flatMap((x, i) => (x.typ === 'maschine' || (platzIdx >= 0 && i === platzIdx) ? [platzPfad(i + 1)] : [])));
  // a box that was taken off its place during the recording is a group too
  for (const z of jn.zeilen) if (z.art === 'maschine_inhalt' && zahl(z.platz)) alsGruppe.add(platzPfad(z.platz));
  const spieler_ = spielerRegler(jn, live);
  const fahrten = fahrtenAus(jn, { B0, endBeat, taktBeats, stromSpuren, perioden, spurVon: (per) => zuweisung.get(per) ?? null, wert, live, nichtUmgesetzt,
    anderswo: (pfad) => alsGruppe.has(pfad) || spieler_(pfad) });
  q.fahrten = fahrten;
  const liste = [...nichtUmgesetzt.entries()].sort((a, b) => b[1] - a[1]);
  if (liste.length > 0) {
    const mehr = liste.length > 8 ? `, and ${liste.length - 8} more` : '';
    hinweise.push(`not converted yet: ${liste.slice(0, 8).map(([pfad, n]) => `${pfad} (${n} moves)`).join(', ')}${mehr}`);
  }
  for (const z of jn.zeilen) {
    if ((z.art === 'fx' || z.art === 'deck') && imFenster(z.beat ?? B0)) {
      hinweise.push('fx and deck events are recorded in the journal but not converted yet'); break;
    }
  }

  // one pattern the project cannot play silences its stretches, never the whole set
  const abgewiesen = new Map<string, { spur: string; text: string; codes: Set<string> }>();
  const noten: StrudelNoten = (code, loop, spur) => {
    const s = spur as Spur;
    try { return deps.strudelNoten(code, loop, s, siebe.get(s.id)); } catch (err) {
      const f = err as { grund?: unknown; extra?: { detail?: unknown } };
      if (typeof f.grund !== 'string') throw err;
      const text = `${f.grund}${typeof f.extra?.detail === 'string' ? `: ${f.extra.detail}` : ''}`;
      const k = `${s.id} ${text}`;
      (abgewiesen.get(k) ?? abgewiesen.set(k, { spur: s.id, text, codes: new Set() }).get(k)!).codes.add(code);
      return [];
    }
  };
  let gebaut = baueEntwurf(p, q, noten, deps.meldung);
  for (const a of abgewiesen.values()) {
    const takte_ = q.staende.flatMap((x) => (x.spur === a.spur && x.stand.quelle === 'strudel' && a.codes.has(x.stand.code) ? [x.takt] : []));
    const von = [...zuweisung].find(([, s]) => s.id === a.spur)![0];
    hinweise.push(`stream ${von.strom}: a pattern cannot be played on its track and is silent from bar ${Math.min(...takte_)} (${a.text})`);
  }
  if (stilleKlaenge.size > 0) {
    hinweise.push(`stream 1: the kit ${[...kitZiele].join(', ')} has no sound ${[...stilleKlaenge].sort().join(', ')}; `
      + 'those hits are silent in the project');
  }
  hinweise.push(...legeFahrtenAn(gebaut, q));
  // a part of a combined kit that never played leaves neither empty clips nor an empty track behind
  const teile = [...zuweisung].filter(([per]) => [...zuweisung.keys()].some((x) => x !== per && x.strom === per.strom && x.von === per.von));
  const leer = new Set<string>();
  for (const [, t] of teile) {
    const s = gebaut.spuren.find((x) => x.id === t.id)!;
    s.clips = s.clips.filter((c) => c.art !== 'midi' || c.noten.length > 0);
    if (s.clips.length === 0) leer.add(s.id);
  }
  gebaut.spuren = gebaut.spuren.filter((s) => !leer.has(s.id));
  const alle: SpurAntwort[] = [];
  const antwortSpuren: SpurAntwort[] = [];
  for (const n of stroeme) for (const per of perioden.get(n) ?? []) {
    const s = zuweisung.get(per);
    if (!s || leer.has(s.id)) continue;
    const g = gebaut.spuren.find((x) => x.id === s.id);
    antwortSpuren.push({ spur_id: s.id, name: s.name, quelle: `strom ${n}`, clips: g ? g.clips.length : 0 });
  }
  alle.push(...antwortSpuren);
  let zuGross = false;
  if (deps.maschinen) {
    const m = deps.maschinen(gebaut, { B0, endBeat, takte, taktBeats });
    zuGross = m.zu_gross === true;
    gebaut = m.projekt;
    hinweise.push(...m.hinweise);
    alle.push(...m.spuren);
    for (const g of m.gruppen ?? []) {
      const x = gebaut.gruppen?.find((y) => y.id === g.gruppe_id);
      if (x) gruppenFader(gebaut, x, jn.zeilen, platzPfad(g.platz), wert(platzPfad(g.platz), B0, x.fader_db), B0, endBeat);
    }
  }
  const stroemeGruppe = gruppe && platzIdx >= 0 ? gebaut.gruppen?.find((x) => x.id === gruppe.id) : undefined;
  if (stroemeGruppe) gruppenFader(gebaut, stroemeGruppe, jn.zeilen, platzPfad(platzIdx + 1), stroemeGruppe.fader_db, B0, endBeat);
  if (spieler) {
    const l = spielerTeil({ journal: jn, live, projekt: gebaut, B0, takte, taktBeats, bpm: zeit.bpm, wert, ...(deps.audio ? { audio: deps.audio } : {}) });
    gebaut = l.projekt;
    hinweise.push(...l.hinweise);
    alle.push(...l.spuren);
    if (gebaut.gruppen?.length === 0) delete gebaut.gruppen;
  }
  gebaut.kommentare = [{ id: 'k1', beat: 0, text: `set recording ${e.aufnahme ?? 'unnamed'}, project beat 0 = ${zeit.versatz_s} s in the WAV`,
    zeit: new Date().toISOString(), quelle: 'cypher' }];
  return { projekt: gebaut, takte, tempo_bpm: zeit.bpm, versatz_s: zeit.versatz_s, abschnitte, spuren: alle, hinweise, ...(zuGross ? { zu_gross: true } : {}) };
}

function returnNr(live: Projekt, id: string): number | string {
  return (live.returns ?? []).find((r) => r.id === id)?.nr ?? id;
}

interface FahrtenKontext {
  B0: number; endBeat: number; taktBeats: number; stromSpuren: Spur[]; perioden: Map<number, Periode[]>;
  spurVon(per: Periode): Spur | null; wert(pfad: string | null, beat: number,
    vorgabe: number): number; live: Projekt; nichtUmgesetzt: Map<string, number>;
  /** Rows another part of the conversion handles. */
  anderswo?(pfad: string): boolean;
}

/** The rides of the stream rows (plan 3.5): fader, sends and instrument knobs, split at instrument changes. Everything else is counted for the hints. */
export function fahrtenAus(j: Journal, k: FahrtenKontext): Fahrt[] {
  type Ziel = { strom: number; spurNr: number; ziel: string; pfad: string };
  const ziele = new Map<string, Ziel>();
  const nrZuStrom = new Map<number, number>(k.stromSpuren.map((s) => [s.nr, s.strom as number]));
  const zielVon = (pfad: string): Ziel | null => {
    if (ziele.has(pfad)) return ziele.get(pfad) as Ziel;
    let z: Ziel | null = null;
    let m = /^spur\/(\d+)\/fader$/.exec(pfad);
    if (m && nrZuStrom.has(Number(m[1]))) z = { strom: nrZuStrom.get(Number(m[1])) as number, spurNr: Number(m[1]), ziel: 'fader', pfad };
    m = /^spur\/(\d+)\/send\/(\d+)$/.exec(pfad);
    if (m && nrZuStrom.has(Number(m[1]))) {
      const r = (k.live.returns ?? []).find((x) => x.nr === Number(m![2]) && x.strudel !== undefined);
      if (r) z = { strom: nrZuStrom.get(Number(m[1])) as number, spurNr: Number(m[1]), ziel: `send.${r.id}`, pfad };
    }
    m = /^(?:strom|erz)\/(\d+)\/bk\/(\d+)$/.exec(pfad);
    if (m && k.perioden.has(Number(m[1]))) z = { strom: Number(m[1]), spurNr: 0, ziel: `geraet.k${m[2]}`, pfad };
    if (z) ziele.set(pfad, z);
    return z;
  };
  const punkte = new Map<string, { beat: number; wert: number }[]>();
  for (const z of j.zeilen) {
    if (z.art !== 'regler' || typeof z.pfad !== 'string' || !zahl(z.wert) || !zahl(z.beat) || z.halter === 'huelle') continue;
    if (z.beat < k.B0 - EPS || z.beat >= k.endBeat - EPS) continue;
    const ziel = zielVon(z.pfad);
    if (!ziel && k.anderswo?.(z.pfad)) continue;
    if (!ziel) { k.nichtUmgesetzt.set(z.pfad, (k.nichtUmgesetzt.get(z.pfad) ?? 0) + 1); continue; }
    (punkte.get(z.pfad) ?? punkte.set(z.pfad, []).get(z.pfad) as { beat: number; wert: number }[]).push({ beat: z.beat - k.B0, wert: z.wert });
  }
  const aus: Fahrt[] = [];
  for (const [pfad, liste] of punkte) {
    const ziel = ziele.get(pfad) as Ziel;
    const vorgabe = ziel.ziel === 'fader' ? 0 : ziel.ziel.startsWith('send.') ? AUS_DB : 0.5;
    // one ride per instrument period of the stream, the lane starts with the value at the start of the track
    for (const per of k.perioden.get(ziel.strom) ?? []) {
      const spur = k.spurVon(per);
      if (!spur) continue;
      if (ziel.ziel.startsWith('geraet.') && spur.geraet?.art !== 'intern') continue;
      if (ziel.ziel.startsWith('geraet.') && (spur.geraet as { name?: string }).name !== 'bk') continue;
      const von = Math.max(per.von, k.B0) - k.B0, bis = Math.min(per.bis, k.endBeat) - k.B0;
      const drin = liste.filter((x) => x.beat >= von - EPS && x.beat < bis - EPS);
      const start = k.wert(pfad, von + k.B0, vorgabe);
      if (drin.every((x) => Math.abs(x.wert - start) < 1e-9)) continue;
      const rest = drin.filter((x) => x.beat > von + EPS);
      const f: Fahrt = { spur: spur.id, ziel: ziel.ziel, start, punkte: von > EPS ? [{ beat: runde6(von), wert: start }, ...rest] : rest };
      aus.push(f);
    }
  }
  return aus;
}
