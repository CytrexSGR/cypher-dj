// Übersetzer Projekt → Wiedergabe cypherdj-arr/1 oder /2 (Spec 3.2; /2 bei Routing, 1.10 P2, oder bei gewarptem Clip, 1.13) und Ablage (Spec 2.9).
// Paket 1.13: ein Audio-Clip mit Warp an trägt `warp: { modus: 0 | 1 | 2 | 3, w: [[beat, frame], …], pitch? }` (je Clip und je Loop-Kopie); ohne Routing und
// ohne Warp bleibt die Datei Zeichen für Zeichen die von /1.
// Die Datei heißt wiedergabe-<nr>.json; <nr> ist die Wiedergabe-Nummer der Instanz (Spec 6.1), nicht die Projekt-Revision: der
// WiedergabeZaehler vergibt sie fortlaufend über Projekte hinweg und findet beim Start im Arbeitsordner wieder, wo er stand.
// Die Wiedergabe trägt nur, was der Kern abspielt: absolute Beats, Audio-Clips mit Datei/Frames/Offset, Noten flach je Spur an den
// Clip-Grenzen geschnitten. Mixer-Werte stehen nicht darin (Regler, 2.3), Tempo auch nicht (Beats sind absolut).
import fs from 'node:fs';
import path from 'node:path';
import { BEATS_VORGABE, MAX_AUTO_PUNKTE, MAX_FX_PUNKTE, MAX_CLIPS, MAX_NOTEN, MAX_SPUREN, SAMPLERATE, insertParamIndex, istKettenZiel,
  istPluginZiel, sendZielVon,
  gruppeGeparkt, istBlendZiel, blendFader, blendPfad, MAX_KETTEN_LANEN, makroVon, pitchFaktor, rackSicht, wirtSlots, zerlegeKettenZiel,
  type InsertPoolArt } from './model.ts';
import { zellBeatsAusFrames } from './scheiben.ts';
import { schreibeAtomar } from '../atomar.ts';
import { MAX_BEATS_EINHEITEN, anschlagMarker, beatsEinheiten, beatsEinheitenZahl } from './warp.ts';
import { hkStrecke, istModulation, modulationsZiel, type Huellkurve } from './envelope.ts';
import { sendLanen } from './envelope_send.ts';
import { ccLanen } from './envelope_cc.ts';
import { istSurgeCcZiel } from './surge_cc.ts';
import { rolleFxAus, type FxRahmen } from './fx_ausrollen.ts';
import { geraetFx as geraetFxRegister } from '../devices_parameter.ts';
import { klingtAus, rastendeKnoepfe } from '../graphs.ts';   // default device mode of `uebersetze` (a caller cannot forget it)
import { LOOP_MAX_FRAMES, MAX_RETURNS, MASCHINEN_ZELLEN, MZ_WIEDERGABE_MAX, zellFehler, loopRueckgang, platzVonGruppe, strudelGruppe, istHalten,
  MOD_ANGRIFF_VORGABE, MOD_ABFALL_VORGABE, MOD_EMPFINDLICH_VORGABE } from './model.ts';
import { skalaMaske } from '../public/harmonie.js';
import { tempoKopf, type WTempoKarte } from './tempo_playback.ts';
import { externWiedergabe, type ExternResolver } from './external.ts';
import { beatsAusSek } from './tempo_rechnung.ts';
import { rolleZeileAus, MaschinenFehler, type Strom } from './machine_ausrollen.ts';
import { artenVon, graphenVon } from './machine_kind.ts';
import { keptRow, machineLife } from './machine_life_project.ts';
import { startKette, type StartLauf } from './machine_render.ts';
import type { Gruppe, GliedGeraet, Modulator, AudioClip, Clip, Insert, Return,
  InsertTraeger, Lane, Ziel, Projekt, Punkt, Spur, Warp, Zelle } from './model.ts';
import type { Stift } from '../steckfeld.ts';
import type { PlaceNumber } from './model_types.ts';
import { fxRahmen, fxLanen, eigeneLanen, midiSchluessel, noten, type SpurFx } from './playback_fx.ts';
import { audioKopien, fuerAusgerollteNoten } from './playback_ausrollen.ts';
export { fxRahmen, eigeneLanen, fxEreignisse, zaehleFx, fxKollisionen } from './playback_fx.ts';
export { audioKopien, fuerAusgerollteNoten, type AudioKopie } from './playback_ausrollen.ts';
export const WIEDERGABE_FORMAT = 'cypherdj-arr/1';
// /2, wenn das Projekt Gruppen hat oder eine Spur nicht auf master zeigt (1.10, P2) oder ein Audio-Clip Warp an trägt (1.13); sonst /1 byteweise wie bisher
export const WIEDERGABE_FORMAT_2 = 'cypherdj-arr/2';
// /3 = /2 plus returns[].auto (the fader lane of a return, return automation slice 2); the format is the version gate: an old core refuses /3 as a whole
export const WIEDERGABE_FORMAT_3 = 'cypherdj-arr/3';
// /4 = /3 plus the strom track source, container outputs 1..4 and up to 8 returns; a live project is always written as /4 with the head flag `live`
export const WIEDERGABE_FORMAT_4 = 'cypherdj-arr/4';
export const MAX_WARP_PUNKTE = 262_144;                       // Marker aller Clips (und Loop-Kopien) einer Wiedergabe; gleich ARR_WARP_PUNKTE_MAX im Kern
export const WARP_MODUS_NR: Readonly<Record<string, number>> = { repitch: 0, beats: 1, complex: 2, tones: 3 };
// 1 spielt der Callback (Slice 4), 2 und 3 das Warp-Werk des Kerns
const BEATS_LOOP_NR: Readonly<Record<string, number>> = { aus: 0, vor: 1, vor_zurueck: 2 };
export const BEHALTE = 5;                                    // so viele wiedergabe-<nr>.json bleiben, die zuletzt geschriebenen (Spec 6.1)

export class WiedergabeFehler extends Error {
  readonly grund: string;
  constructor(grund: string, text = '') { super(text ? `${grund}: ${text}` : grund); this.grund = grund; }
}

export interface WAudioClip {
  id: string; start_beat: number; laenge_beats: number; sha256: string; datei: string; frames: number; offset_frames: number;
  gain_db: number; ein_beats: number; aus_beats: number;
  // Paket 1.13 (nur /2): Marker [Clip-Beat der Kopie, Quell-Frame], nur bei Warp an; pitch (Slice 5) nur bei != 1
  warp?: { modus: number; w: [number, number][]; pitch?: number; e?: [number, number][]; loop?: number; huelle?: number };
  gain_hk?: [number, number, number][];   // 1.12 slice 5 (/2 only, D8): the gain envelope of this copy [copy beat, dB, formcode]
}
// loop deck cell in the playback (index 1.2): modus 2 (complex) for a loop, 0 (repitch, played unstretched) for einmal;
// the core loader wants beats on every cell, 0 for einmal
// session view S1b (index 2.2), all optional: `scheiben` = [[slot start in cell beats, source slot 0-based], ...], `pitch` = frequency ratio of a keylock loop,
// `huellen` = envelopes that replace a control while the cell plays (art 'feld': a strip field of the deck's track, art 'gain'); points [beat, value, formcode]
export type WZellHuelle = { art: 'feld'; feld: number; punkte: [number, number, number][] } | { art: 'gain'; punkte: [number, number, number][] };
export interface WZelle { index: number; sha256: string; datei: string; frames: number; beats: number; art: 'loop' | 'einmal'; gain_db: number; modus: 0 | 2;
  rueckwaerts?: 1; blende?: 1; scheiben?: [number, number][]; pitch?: number; huellen?: WZellHuelle[] }
export interface WNote { id: string; beat: number; laenge: number; ton: number; vel: number }
export type WZiel = { art: 'gruppe'; nr: number };   // fehlt `ausgang`, zeigt die Spur auf den Produktions-Master
// Automation Slice 1 (nur /2): je Lane Ziel und Punkte [beat, wert dB, formcode], Formcode 0 linear, 1 s, 2 sprung; die Spur trägt `auto` nur mit Lane
// Slice 2: `ziel` is the project string (Ziel: fader, pan, mute, solo, geraet.cutoff ...); mute and solo points always carry formcode 2
// 1.12 slice 5 (D9): relativ marks the merged modulation lane of a track (stacked on the base value or the absolute lane of the same target)
export interface WAuto { ziel: Ziel | `send.${number}`; punkte: [number, number, number][]; relativ?: true }
// 1.12 slice 6 (only /2): the lanes of a strip's insert stages and rack macros. `stufe` = position of the stage in the strip's chain, `param` = its parameter
// index of the kind (as in the rack mapping table), `makro` = 0..3; points as in `auto`. The core takes at most 64 of them in a playback (ARR_KLANES_MAX).
export type WKettenLane = { stufe: number; param: number; punkte: [number, number, number][] } | { makro: number; punkte: [number, number, number][] };
export const FORM_NR: Readonly<Record<string, number>> = { linear: 0, s: 1, sprung: 2 };
// slice 4 (only /2): the insert chain of a strip, in signal order. `an` is the kern's structural flag and is ALWAYS true here: the kern runs a stage when
// this flag AND its row ins/komp/<n>/an are on, and insert_an is a light command that only sends the row, so the bypass must live in the
// row alone (a false flag would make the stage impossible to switch on again until the next structure change)
// slice 5: `key` is the structural sidechain key {q, nr, punkt} (the core's chain[j].key); absent = the row key sc or own signal
// plan 1.11 T7: a host stage carries `latenz` (D4: samples of the round trip, structure); its `an` is the host's readiness
// (false = the strip plays dry, aligned)
export interface WInsert {
  art: Insert['art']; slot: number; an: boolean; key?: { q: 'spur' | 'grp' | 'ret' | 'deck' | 'erz'; nr: number; punkt: 'pre' | 'post' }; latenz?: number;
  graph?: string;   // arr-bk: the effect graph of a bk stage (the core builds the instance off the callback)
  // strand 13 slice 5: an eq stage with LINEAR: a static EQ (no dynamic bands, no key) in both modes, linear phase in the render only (the core
  // writes 2048 samples of latency there, 0 live); absent = the plain EQ
  linear?: true;
}
/** what the translator asks the host manager for one host stage: ready (the stage may play wet) and the latency to write */
export type HostStufe = { an: boolean; latenz: number };
// `stumm_start` (live containers): the track starts this playback muted, the core applies it in the block of the swap (INTERFACES 4.11); written only for
// the load that brings the stems of a module
// the playback key `midi` of a note track (plan strand 7, 3.2); written only while the track has an active stage
export type WMidi = { akkord?: number[];
  skala?: { maske: number; lane?: boolean }; arp?: { muster: string; rate?: number; hz?: number; oktaven: number; gate: number };
  velocity?: { kurve: number; zufall: number; fest: number }; chance?: number;
  groove?: { swing: number; raster: number; humanise: number; art?: 'rosa'; vel?: number }; saat: number };
export type WSpur = WSpurKern & { stumm_start?: true; midi?: WMidi; versatz_ms?: number };
type WSpurKern =
  | { nr: number; art: 'audio'; clips: WAudioClip[]; ausgang?: WZiel; auto?: WAuto[]; chain?: WInsert[]; rack?: WRack; chain_auto?: WKettenLane[];
      id?: string; zellen?: WZelle[] }   // id and zellen: only the audio tracks of a loop deck group (index 1.2)
  | { nr: number; art: 'intern'; geraet: 'rb338' | 'bk' | 'ext'; graph?: string; ext?: ReturnType<typeof externWiedergabe>;
    parameter: Record<string, number>; noten: WNote[]; ausgang?: WZiel;
    // groove machines (/4 live only): the project track id, the DJ place of the machine and the pass streams of its cells (contract C1)
    id?: string; maschine?: number; mzellen?: (Strom | null)[];
    // Kraken patch field: the pin list of a bk track's matrix block, written only when the device has one (an empty list = all pins zero)
    stifte?: [number, number, number, number][];
    modulation?: Record<string, unknown>[];   // the track's own modulation matrix (replaces the graph file's list in the kern); absent = the file's list
    auto?: WAuto[]; chain?: WInsert[]; rack?: WRack; chain_auto?: WKettenLane[];
    // tracker effect commands (/2 only, bk tracks only): [beat, semitones | factor 0..1, glide beats], sorted by beat, written only when non-empty
    bend?: [number, number, number][]; pegel?: [number, number, number][] }
  // 1.9 (L25): no parameter, the kit is the device
  | { nr: number; art: 'intern'; geraet: 'kit'; kit: string; noten: WNote[]; ausgang?: WZiel; auto?: WAuto[]; chain?: WInsert[]; rack?: WRack;
      chain_auto?: WKettenLane[] }
  // container core (/4): a strom track reads the source buffer of its stream; no clips, no device; the loader keys on `quelle.art`
  | { nr: number; art: 'intern'; quelle: { art: 'strom'; strom: number }; ausgang?: WZiel;
    auto?: WAuto[]; chain?: WInsert[]; rack?: WRack; chain_auto?: WKettenLane[] }
  | { nr: number; art: 'wirt'; slot: number; noten: WNote[]; ausgang?: WZiel; auto?: WAuto[]; chain?: WInsert[]; rack?: WRack; chain_auto?: WKettenLane[] }
  // 1.9 U7 (E9): an instrument rack; zones and gain_db are always written, explicit (the core's contract, arr_playback_read.cpp geraet_lesen / rack branch)
  | { nr: number; art: 'intern'; geraet: 'rack'; kette: number; glieder: WGlied[]; noten: WNote[]; ausgang?: WZiel; auto?: WAuto[]; chain?: WInsert[];
    rack?: WRack; chain_auto?: WKettenLane[] };
export type WGliedGeraet =
  | { art: 'intern'; geraet: 'rb338' | 'bk'; graph?: string; parameter: Record<string, number> }
  | { art: 'intern'; geraet: 'kit'; kit: string }
  | { art: 'wirt'; slot: number };
export type WGlied = { id: string; ton: [number, number]; vel: [number, number]; kette: [number, number]; gain_db: number } & WGliedGeraet;
// A group leads into the master or into another group (nested groups); returns always into the master
// Container core: a top group of a live project that sits in place N leads into the DJ output N = container A..D (deck/1, deck/2, pad/1, pad/2);
// the core refuses it elsewhere
export type WDjNr = PlaceNumber;
export interface WGruppe {
  nr: number; ausgang: { art: 'master' } | { art: 'gruppe'; nr: number } | { art: 'dj'; nr: WDjNr };
  chain?: WInsert[]; rack?: WRack; chain_auto?: WKettenLane[]; auto?: WAuto[]   // auto (only /3 and /4): the fader lane of the group, points as on a track
}
// slice 4: the send taps before the fader (absent = post); `auto` of a return: at most one fader and one pan lane (8E-6)
export interface WReturn extends Omit<WGruppe, 'ausgang'> { ausgang: { art: 'master' } | { art: 'dj'; nr: WDjNr }; pre?: true; auto?: WAuto[] }
export interface Wiedergabe {
  format: typeof WIEDERGABE_FORMAT | typeof WIEDERGABE_FORMAT_2 | typeof WIEDERGABE_FORMAT_3 | typeof WIEDERGABE_FORMAT_4; nr: number; spuren: WSpur[];
    live?: true; gruppen?: WGruppe[];
  maschine_start?: { laeufe: [number, number][]; periode: number };   // a module with a machine (/4 without live): what the render launches (spec R3)
  // returns (slice 3) like the groups; pm = the production master's chain, the kern's key (slice 4)
  returns?: WReturn[]; pm?: { chain: WInsert[]; rack?: WRack; chain_auto?: WKettenLane[] };
  // plan strand 7, 5.1 (/2..): the production harmony lane [beat, pitch class mask], beats strictly ascending; only when a track's scale follows it
  harmonie?: [number, number][];
  tempo_karte?: WTempoKarte;   // /2..: the tempo map in project beats (tempo_playback.ts), only with a map and never in the live container

  // strand 6 (/3 and /4): the project's switched-on modulators; only with at least one translatable target
  mod?: WMod[] }
// strand 6: `form` 0..4 = sinus, dreieck, saege, rechteck, zufall; `hz` instead of `takt` is a free rate;
// `spur` = track number, `ret` = return number (fader or pan)
// slice 4: `send.<return number>` on a track; a chain target names the strip (`kette` spur | grp | ret | pm and its number; the master is 1) and the stage
// by its position in the written chain with the parameter index of its kind, or a rack macro 0..3. Plugin targets never reach the core (D2).
export type WModKette = 'spur' | 'grp' | 'ret' | 'pm';
export type WModZiel = (({ spur: number } | { ret: number }) & { ziel: string }
  | { kette: WModKette; nr: number } & ({ stufe: number; param: number } | { makro: number }))
  & { tiefe: number; uni: boolean };
export interface WModLfo { nr: number; art: 'lfo'; form: number; takt?: number; hz?: number; phase: number; glatt_ms: number; saat: number; ziele: WModZiel[] }
// slice 3: the envelope follower; `quelle` = the playback number of the source track; its output is unipolar for every target (`uni` true)
export interface WModFolger { nr: number; art: 'folger'; quelle: number; angriff_ms: number; abfall_ms: number; empfindlich_db: number; glatt_ms: number;
  ziele: WModZiel[] }
export type WMod = WModLfo | WModFolger;
const MOD_FORM_NR: Record<NonNullable<Modulator['form']>, number> = { sinus: 0, dreieck: 1, saege: 2, rechteck: 3, zufall: 4 };
/** FNV-1a 32 of the UTF-8 bytes, unsigned: the seed of a random modulator (D5) */
export function modSaat(id: string): number {
  let h = 2166136261;
  for (const b of Buffer.from(id, 'utf8')) h = Math.imul(h ^ b, 16777619);
  return h >>> 0;
}
// slice 4c: the rack of a strip: its pooled slot and the mapping table (`stufe` = position in the chain, `param` = parameter index of the kind, `makro` 0..3)
// 1.9 U8 T7 (E12): a member target has `glied` (the member's position 0..3 in the rack device) instead of `stufe`; its `param` is the core's member index space
// (0..3 RB-338, 8..15 bk k1..k8, 16 gain_db, 17..40 bk k9..k32, 41..72 bk k33..k64)
export interface WRack { slot: number; ziele: ({ makro: number; stufe: number; param: number; von: number; bis: number }
  | { makro: number; glied: number; param: number; von: number; bis: number })[] }
// `eingefroren`: the track goes out as its freeze audio clip, so it has no members; member targets are left out and a rack without an insert target is dropped
let hostHaken: { host?: (slot: number) => HostStufe; ohne?: ReadonlySet<number> } = {};
const kette = (liste0: readonly Insert[] | undefined, strang?: InsertTraeger, eingefroren = false):
  { chain?: WInsert[]; rack?: WRack; chain_auto?: WKettenLane[] } => {
  // a stage the playback leaves out (a host slot that must not change strips inside one load) is not in the chain; the rack mapping follows the chain
  const liste = hostHaken.ohne?.size ? liste0?.filter((i) => !(i.art === 'host' && hostHaken.ohne!.has(i.slot))) : liste0;
  let rack = strang ? rackSicht(liste === liste0 ? strang : { ...strang, inserts: liste } as InsertTraeger) : undefined;
  if (rack && eingefroren) {
    const ziele = rack.ziele.filter((z) => 'stufe' in z);
    rack = ziele.length > 0 && liste?.length ? { slot: rack.slot, ziele } : undefined;
  }
  const ca = strang ? kettenAuto(strang, liste ?? [], rack) : [];
  // 1.9 U8 T7: a rack track without a chain still carries its member targets
  if (!liste?.length) return { ...(rack ? { rack } : {}), ...(ca.length ? { chain_auto: ca } : {}) };
  const schl = (i: Insert): { key?: WInsert['key'] } => (i.key ? { key: { q: i.key.quelle, nr: i.key.nr, punkt: i.key.punkt } } : {});
  const stufe = (i: Insert): WInsert => {
    if (i.art === 'host') {
      const h = hostHaken.host?.(i.slot) ?? { an: false, latenz: 0 };
      return { art: 'host', slot: i.slot, an: h.an, latenz: h.latenz, ...schl(i) };   // strand 2 task 3.4: the key like komp
    }
    const graph = i.art === 'bk' ? { graph: i.graph! } : {};
    return { art: i.art, slot: i.slot, an: true, ...graph, ...(i.art === 'eq' && i.linear ? { linear: true as const } : {}), ...schl(i) };
  };
  return { chain: liste.map(stufe), ...(rack ? { rack } : {}), ...(ca.length ? { chain_auto: ca } : {}) };
};
// 1.12 slice 6: the chain lanes of a strip as the playback takes them. A lane whose stage is not in this playback's chain
// (a left-out host slot) or whose rack is not written goes; a lane on a parameter a macro drives goes too
// (the macro wins, as in the core: the project refuses such a lane, this is the safety net).
// Live modules (decision 7): a blend lane of a stem group becomes one fader lane on each of its two tracks (the original audio track and the new
// instrument track) by the equal-power law. A segment that moves is sampled every 1/4 of its length at most 16 steps (the law is not linear in dB);
// a `sprung` point stays one. A track that has a fader lane of its own keeps it (the blend never overrides a hand-drawn lane).
const BLEND_SCHRITTE = 16;
export function blendLanen(lane: Lane, welche: 'original' | 'neu', trim = 0): [number, number, number][] {
  const aus: [number, number, number][] = [];
  const db = (w: number): number => blendFader(w, trim)[welche];
  lane.punkte.forEach((q, i) => {
    const n = lane.punkte[i + 1];
    const form = q.form ?? 'linear';
    aus.push([q.beat, db(q.wert), form === 'sprung' ? FORM_NR.sprung : FORM_NR.linear]);
    if (!n || form === 'sprung' || n.beat <= q.beat || n.wert === q.wert) return;
    const k = Math.min(BLEND_SCHRITTE, Math.max(2, Math.ceil((n.beat - q.beat) * 4)));
    for (let j = 1; j < k; j++) {
      const t = j / k, u = form === 's' ? t * t * (3 - 2 * t) : t;
      aus.push([q.beat + (n.beat - q.beat) * t, db(q.wert + (n.wert - q.wert) * u), FORM_NR.linear]);
    }
  });
  return aus;
}
// strand 6 task 4.2: a chain target of a modulator as the core takes it: the stage by its position in the chain this playback writes (a left-out host
// slot is not in it), the parameter by its index (as kettenAuto), or the macro 0..3 while the strip's rack is written. Null = not playable (the stage is
// not in the chain, a macro drives the parameter, the rack is not written): the target is dropped, the core would refuse the whole playback.
const modKettenZiel = (strang: InsertTraeger, w: { chain?: WInsert[]; rack?: WRack } | undefined, ziel: string):
  { stufe: number; param: number } | { makro: number } | null => {
  const k = zerlegeKettenZiel(ziel);
  if (!k || !w) return null;
  if ('makro' in k) return w.rack ? { makro: k.makro - 1 } : null;
  if (!w.chain) return null;
  const alle = strang.inserts ?? [];
  const liste = hostHaken.ohne?.size ? alle.filter((i) => !(i.art === 'host' && hostHaken.ohne!.has(i.slot))) : alle;
  const stufe = liste.findIndex((x) => x.id === k.insert);
  if (stufe < 0 || liste[stufe].art === 'host' || makroVon(strang, k.insert, k.param)) return null;
  const param = insertParamIndex(liste[stufe].art as InsertPoolArt, k.param);
  return param > 0 ? { stufe, param } : null;
};
const kettenPunkte = (k: { chain_auto?: WKettenLane[] }): number =>
  (k.chain_auto ?? []).reduce((n, l) => n + l.punkte.length, 0);
const kettenAuto = (strang: InsertTraeger, liste: readonly Insert[], rack: WRack | undefined): WKettenLane[] => {
  const aus: WKettenLane[] = [];
  for (const l of strang.automation ?? []) {
    if (!istKettenZiel(l.ziel)) continue;
    const k = zerlegeKettenZiel(l.ziel)!;
    const punkte = tripel(l.punkte);
    if ('makro' in k) { if (rack) aus.push({ makro: k.makro - 1, punkte }); continue; }
    const stufe = liste.findIndex((x) => x.id === k.insert);
    if (stufe < 0 || makroVon(strang, k.insert, k.param)) continue;
    aus.push({ stufe, param: insertParamIndex(liste[stufe].art as InsertPoolArt, k.param), punkte });
  }
  return aus;
};

export interface UebersetzOptionen {
  nr: number;                                                // Wiedergabe-Nummer (WiedergabeZaehler.naechste())
  audioOrdner: string;                                       // <arbeitsordner>/audio: dort liegt <sha256>.f32
  frames?: (sha256: string) => number | null;                // Stereo-Frames der dekodierten Datei oder null (nicht bereit); Vorgabe: Dateigröße / 8
  arbeitsordner?: string;                                    // nötig, sobald eine Spur eingefroren ist: freeze.datei ist relativ dazu (Spec 6.14, 6.29)
  existiert?: (datei: string) => boolean;                    // Vorgabe fs.existsSync (Haken für Tests)
  transienten?: (sha256: string) => number[] | null;         // Slice 4: Transienten einer Quelle in Sekunden, aufsteigend; fehlt sie, gilt null (Raster 1/16)
  // 1.14 comping (spec R8): spur_id -> take_id. The live translator only: a listed track plays the clips of that take instead of its main lane.
  // Export, loudness and merge never pass it. An unknown track or take id is ignored (the track plays its main lane).
  vorhoeren?: ReadonlyMap<string, string>;
  // plan 1.11 T7: the host manager's answer per host stage (slot = host number h). Absent = no host is ready (the export path): every host stage `an: false`.
  host?: (slot: number) => HostStufe;
  stummStart?: ReadonlySet<number>;   // track numbers that start this playback muted (`stumm_start`, live containers: the loop track when the stems arrive)
  ohneHost?: ReadonlySet<number>;   // host slots left out of this playback (the split of a slot that would change strips inside one load)
  // tracker effect commands (task 14): how a bk device runs its effects (register entry); absent: the register (devices_parameter.ts); unknown graph: smooth
  geraetFx?: GeraetFxFn;
  // groove machines: the latched knob indices (0..63) of a bk graph, null when the graph is unknown; absent: the graph folder (graphs.ts). Unknown counts as
  // "every knob latched" here (the core plays a missing graph dry), never as "none"
  rastend?: (graph: string) => Set<number> | null;
  // notes of the translation: what it left out of a loop deck cell because the core would refuse the whole snapshot or the deck cannot play it
  // (a send envelope without its return, a slice map that is too fine for the decoded length). Absent: nothing is collected.
  hinweise?: string[];
  // note editor (slice 1, B4): the file an audio clip plays instead of its source (the render of its note edit), or null for the source. The one
  // place that decides which file a clip plays (spec N1): sha256 (the render key) and datei of every loop copy are the render's; frames, offset,
  // warp, fades and envelopes stay as they are because the render has exactly the frames of the source. Absent: every clip plays its source.
  notenDatei?: (c: AudioClip) => { sha256: string; datei: string } | null;
  maschinenLauf?: StartLauf | null;   // machine offline render: the pattern a module's machine runs; absent = pattern 1
  extern?: ExternResolver;   // the cable of an external instrument on this machine; absent (renders) or unknown: its track is silent
  lifeHold?: (groupId: string) => (number | null)[] | undefined;   // AGAIN: the variation each track of a living machine repeats while held
}
export type GeraetFx = Pick<FxRahmen, 'stufig' | 'rollen'>;
export type GeraetFxFn = (graph: string) => GeraetFx;

export const sortiereNoten = (a: WNote, b: WNote): number => a.beat - b.beat || a.ton - b.ton || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function dateiFrames(audioOrdner: string): (sha: string) => number | null {
  return (sha) => {
    try { const g = fs.statSync(path.join(audioOrdner, `${sha}.f32`)).size; return g >= 8 ? Math.floor(g / 8) : null; } catch { return null; }
  };
}

// Zahl der Clips und Noten nach dem Ausrollen (alle Audio-Clips, gleich ob dekodiert; eine eingefrorene Wirt-Spur zählt einen Clip)
export function zaehleAusgerollt(p: Projekt): { clips: number; noten: number } {
  let clips = 0, noten = 0;
  for (const s of p.spuren) {
    if (wirtSlots(s).length > 0 && s.freeze) { clips += 1; continue; }
    for (const c of s.clips) {
      if (c.art === 'audio') clips += audioKopien(c).length;
      else if (c.fx?.length) rolleFxAus(c, fxRahmen(p, s), () => { noten += 1; });   // GLD removes and RTG adds notes
      else fuerAusgerollteNoten(c, () => { noten += 1; });
    }
  }
  return { clips, noten };
}

// Marker der Wiedergabe: Clip-Beat der Kopie (der Marker-Beat minus versatz_beats, jede Kopie beginnt wieder bei versatz_beats) und Quell-Frame
function warpMarker(w: Warp | null): [number, number][] | null {
  if (!w?.an) return null;
  return w.marker.map(([quellS, beat]) => [beat - w.versatz_beats, quellS * SAMPLERATE]);
}

// The warp the core hears: the stored one, or with target "anschlag" its markers moved onto the attacks of the source (warp.ts anschlagMarker).
// Without transients (source not decoded, a caller that passes none) the markers stay as stored and a note says so. The same object feeds the markers
// and the BEATS units, so both agree on where a hit lies. A clip without the field is returned as it is (the same object: playback bit-identical).
function wirksamerWarp(c: AudioClip, o: Pick<UebersetzOptionen, 'transienten' | 'hinweise'>): Warp | null {
  const w = c.warp ?? null;
  if (!w?.an || w.ziel !== 'anschlag') return w;
  const t = o.transienten?.(c.quelle.sha256) ?? null;
  if (!t || !t.length) { o.hinweise?.push(`${c.id}: warp target anschlag without transients (not decoded yet or none found), markers as stored`); return w; }
  return { ...w, marker: anschlagMarker(w.marker, t) };
}

// Slice 5: pitch nur bei Transpose oder Detune (ohne bleibt die Datei Zeichen für Zeichen wie vor Slice 5)
const pitchFeld = (w: Warp): { pitch?: number } => { const p = pitchFaktor(w.transpose_st, w.detune_ct); return p === 1 ? {} : { pitch: p }; };

// Transienten nur holen, wenn das Raster sie braucht (die erste Abfrage einer Quelle rechnet synchron)
const transientenFuer = (c: AudioClip, quelle?: (sha256: string) => number[] | null): number[] | null =>
  (c.warp?.beats ?? BEATS_VORGABE).raster === 'transienten' ? quelle?.(c.quelle.sha256) ?? null : null;

// Slice 4: Einheiten, Lückenmodus und Hülle eines BEATS-Clips; einmal je Clip, nicht je Loop-Kopie (jede Kopie trägt dieselbe Liste)
function beatsFeld(c: AudioClip, w: Warp, o: UebersetzOptionen, frames: number): { e?: [number, number][]; loop?: number; huelle?: number } {
  if (w.modus !== 'beats') return {};
  const b = w.beats ?? BEATS_VORGABE;
  const roh = beatsEinheiten(w, c.loop_beats ?? c.laenge_beats, transientenFuer(c, o.transienten));
  if (roh.length > MAX_BEATS_EINHEITEN) throw new WiedergabeFehler('beats_einheiten', `${c.id}: mehr als ${MAX_BEATS_EINHEITEN} Einheiten`);
  // Frames nach dem Runden streng steigend (der Kern lehnt sonst die ganze Wiedergabe mit format ab) und innerhalb der Quelle; mindestens eine Einheit bleibt
  const alle = roh.map(([beat, s]): [number, number] => [beat - w.versatz_beats, Math.round(s * SAMPLERATE)]);
  const e: [number, number][] = [];
  for (const u of alle) if (u[1] < frames && (e.length === 0 || u[1] > e[e.length - 1][1])) e.push(u);
  if (e.length === 0) e.push([alle[0][0], Math.max(0, Math.min(alle[0][1], frames - 1))]);
  return { e, loop: BEATS_LOOP_NR[b.loop], huelle: b.huelle };
}

// 1.14 comping (R8): the clips a track plays live: its main lane, or the clips of the auditioned take when the map names a take the track has
export const spurClips = (s: Spur, vorhoeren?: ReadonlyMap<string, string>): readonly Clip[] => {
  const id = vorhoeren?.get(s.id);
  return id === undefined ? s.clips : s.takes?.find((t) => t.id === id)?.clips ?? s.clips;
};

// Strip fields of the core (arrangement.h: ARR_F_FILTER, arr_f_send); a test reads the header and holds these numbers to it.
export const ARR_F_FILTER = 9;
export const arrFSend = (r: number): number => (r < 4 ? 4 + r : 13 + (r - 4));   // field of the send to return r (0-based)
// the shortest slot the core loader takes, in frames (ZELL_SLOT_MIN in zell_map.h)
const ZELL_SLOT_MIN_FRAMES = 192;

// The S1b keys of one cell (index 2.2). Everything the loader would refuse is left out with a note instead of reaching it: one bad cell would keep the
// whole live snapshot from loading. The model refuses these cases already; what it cannot see are the decoded length and the deck's returns.
function zellErweiterung(
  p: Projekt, rueckgang: (art: 'hall' | 'delay') => Return | undefined, z: Zelle, nr: number, frames: number, beats: number, modus: 0 | 2,
  hinweis: (t: string) => void): Partial<WZelle> {
  const aus: Partial<WZelle> = {};
  const wer = `cell ${z.id} (${nr})`;
  if (z.rueckwaerts) aus.rueckwaerts = 1;
  if (z.blende) aus.blende = 1;
  // the model check of the editor fields, per part (the model is the only guard of most loader rules otherwise): a part that fails drops alone
  const teil = (extra: Record<string, unknown>) => zellFehler({ id: z.id, name: z.name, farbe: z.farbe, art: z.art, sha256: z.sha256, gain_db: z.gain_db,
    bpm: z.bpm, ...extra, beats } as unknown as Zelle);
  if (z.scheiben) {
    const { grenzen: g, folge: f } = z.scheiben;
    const n = g.length;
    const starts = g.map((x) => Math.round(x * frames / beats)).concat(frames);
    const grund = !(beats > 0) ? 'no cell length'
      : n < 1 || n > 64 || f.length !== n || f.some((x) => !Number.isInteger(x) || x < 1 || x > n) ? 'slice table out of range'
      : g.some((x, i) => (i === 0 ? x !== 0 : !(x > g[i - 1])) || !(x < beats)) ? 'slice starts not rising inside the cell'
      : starts.some((x, i) => i < n &&
        starts[i + 1] - x < ZELL_SLOT_MIN_FRAMES) ? `a slot is shorter than ${ZELL_SLOT_MIN_FRAMES} frames at ${frames} frames in ${beats} beats`
      : null;
    const fehler = grund ? null : teil({ scheiben: z.scheiben });
    if (fehler) hinweis(`${wer}: scheiben not written (${fehler.text})`);
    else if (grund) hinweis(`${wer}: scheiben not written (${grund})`);
    else aus.scheiben = g.map((x, k): [number, number] => [x, f[k] - 1]);
  }
  if (z.transponieren !== undefined) {
    const fehler = teil({ transponieren: z.transponieren });
    if (z.art === 'loop' && modus === 2 && !(fehler && fehler.grund !== 'nur_keylock')) aus.pitch = 2 ** (z.transponieren / 12);
    else if (fehler && fehler.grund !== 'nur_keylock') hinweis(`${wer}: transponieren not written (${fehler.text})`);
    else hinweis(`${wer}: transponieren not written (it needs a loop cell with keylock)`);
  }
  if (z.huellen) {
    const huellen: WZellHuelle[] = [];
    const gesehen = new Set<string>();
    for (const h of z.huellen) {
      const fehler = teil({ huellen: [h] });
      if (fehler) { hinweis(`${wer}: ${String(h?.ziel)} envelope not written (${fehler.text})`); continue; }
      if (gesehen.has(h.ziel) ||
        huellen.length >= 4) { hinweis(`${wer}: ${h.ziel} envelope not written (${gesehen.has(h.ziel) ? 'one envelope per target' : 'at most 4 envelopes'})`);
        continue; }
      gesehen.add(h.ziel);
      let ziel: { art: 'gain' } | { art: 'feld'; feld: number } | null;
      if (h.ziel === 'gain') ziel = { art: 'gain' };
      else if (h.ziel === 'filter') ziel = { art: 'feld', feld: ARR_F_FILTER };
      else {
        const art = h.ziel === 'send.hall' ? 'hall' : 'delay';
        const r = rueckgang(art);   // by id: the return the track sends into, else the first of the kind its group owns
        ziel = r ? { art: 'feld', feld: arrFSend(r.nr - 1) } : null;
        if (!r) { hinweis(`${wer}: ${h.ziel} envelope not written (the deck has no ${art === 'hall' ? 'HALL' : 'DELAY'} return)`); continue; }
      }
      if (!(beats > 0) || h.punkte.some((q) => !(q.beat < beats))) {
        hinweis(`${wer}: ${h.ziel} envelope not written (a point lies beyond the cell length)`); continue; }
      huellen.push({ ...ziel!, punkte: tripel(h.punkte) } as WZellHuelle);
    }
    if (huellen.length > 0) aus.huellen = huellen;
  }
  return aus;
}

// The cells of a loop deck track for the snapshot (index 1.2): only filled cells whose decoded frames are known. Undefined for every other track
// (they get neither `id` nor `zellen`). The filter is a control row and is not written here.
function deckZellen(p: Projekt, s: Spur, o: Required<Pick<UebersetzOptionen, 'frames'>> & UebersetzOptionen): WZelle[] | undefined {
  if (s.zellen === undefined) return undefined;
  const aus: WZelle[] = [];
  const deck = s.ausgang ? (p.gruppen ?? []).find((g) => g.id === s.ausgang!.id) : undefined;
  s.zellen.forEach((z, i) => {
    if (!z || istHalten(z)) return;   // a halten slot is no cell (session view)
    const frames = o.frames!(z.sha256);
    if (frames === null || frames > LOOP_MAX_FRAMES) return;   // not decoded yet, or longer than the core takes (index 1.2)
    // a cell with slices or envelopes needs its length in the snapshot (the loader wants beats > 0 there): from frames and the source tempo, as the page does
    const feature = z.scheiben !== undefined || z.huellen !== undefined;
    const beats = z.beats ?? (feature ? zellBeatsAusFrames(frames, z.bpm ?? p.tempo_bpm) : 0);
    const modus: 0 | 2 = z.art === 'loop' && z.keylock !== false ? 2 : 0;
    aus.push({ index: i + 1, sha256: z.sha256, datei: path.join(o.audioOrdner, `${z.sha256}.f32`), frames,
      beats, art: z.art, gain_db: z.gain_db, modus,
      ...zellErweiterung(p, (art) => loopRueckgang(p, deck, s, art), z, i + 1, frames, beats, modus, (t) => o.hinweise?.push(t)) });
  });
  return aus;
}
function audioClips(c: AudioClip, o: Required<Pick<UebersetzOptionen, 'frames'>> & UebersetzOptionen): WAudioClip[] {
  if (c.stumm) return [];   // Slice 6 (D12): stumm, Live und Export gleich
  if (c.dekodiert !== 'fertig') return [];                   // Spec 3.2: nur fertig dekodierte Clips
  const frames = o.frames!(c.quelle.sha256);
  if (frames === null) return [];                            // Datei fehlt oder leer: noch nicht spielbar
  const warp = wirksamerWarp(c, o);
  const marker = warpMarker(warp);
  const offset = marker ? 0 : Math.round(c.offset_s * SAMPLERATE);   // gewarpt liest der Kern nicht über offset_frames
  if (offset >= frames) return [];                           // hinter dem Dateiende: nichts zu spielen
  const render = o.notenDatei?.(c) ?? null;
  const sha256 = render ? render.sha256 : c.quelle.sha256;
  const datei = render ? render.datei : path.join(o.audioOrdner, `${c.quelle.sha256}.f32`);
  const bf = marker ? beatsFeld(c, warp!, o, frames) : {};
  const hk = c.huellkurven?.find((h) => h.ziel === 'gain');
  return audioKopien(c).map((k) => ({ id: k.id, start_beat: k.start_beat, laenge_beats: k.laenge_beats, sha256,
    datei, frames, offset_frames: offset, gain_db: c.gain_db, ein_beats: k.ein_beats, aus_beats: k.aus_beats,
    ...(marker ? { warp: { modus: WARP_MODUS_NR[warp!.modus], w: marker.map((m): [number, number] => [m[0], m[1]]),
      ...pitchFeld(warp!), ...bf } } : {}),
    ...(hk ? { gain_hk: tripel(hkStrecke(hk, k.start_beat - c.start_beat, k.laenge_beats, c.loop_beats)) } : {}) }));
}
// 1.12 slice 5: points as playback triples [beat, wert, formcode]
const tripel = (p: readonly Punkt[]): [number, number, number][] => p.map((q) => [q.beat, q.wert, FORM_NR[q.form ?? 'linear']]);
// The loop copies of any clip as [clip beat of the copy start, length] (audio and MIDI follow the same rule, audioKopien)
export const kopienVon = (c: Clip): [number, number][] => (c.loop_beats == null ? [[0, c.laenge_beats]]
  : Array.from({ length: Math.ceil(c.laenge_beats / c.loop_beats - 1e-9) },
    (_, k): [number, number] => [k * c.loop_beats!, Math.min(c.loop_beats!, c.laenge_beats - k * c.loop_beats!)]));
// 1.12 slice 5 (D7): the gain_hk points the translator writes for a clip, summed over its loop copies (the command check counts these)
export function gainHkPunkte(c: Clip): number {
  const hk = c.art === 'audio' && !c.stumm ? c.huellkurven?.find((h) => h.ziel === 'gain') : undefined;
  return hk ? kopienVon(c).reduce((n, [k0, laenge]) => n + hkStrecke(hk, k0, laenge, c.loop_beats).length, 0) : 0;
}
// 1.12 slice 5 (D9): the modulation envelopes of a track's clips merged into one relative lane per target: 0 outside the clip spans, a jump pair at
// every copy edge (two points at one beat at most: of a run at one beat the first and the last stay). Muted clips do not modulate.
// Clips may overlap on a track: the copy that starts later takes the modulation over from its start (the earlier one is cut there), so the beats rise.
// The copies of all clips of a target are ordered by their absolute start for this, a loop copy of an earlier clip included.
export function relativeLanen(clips: readonly Clip[]): WAuto[] {
  type Kopie = { a: number; k0: number; laenge: number; hk: Huellkurve; loop: number | null | undefined };
  const kopienJeZiel = new Map<string, Kopie[]>();
  const sortiert = [...clips].sort((a, b) => a.start_beat - b.start_beat);
  for (const c of sortiert) {
    if (c.art === 'audio' && c.stumm) continue;
    for (const hk of c.huellkurven ?? []) {
      if (!istModulation(hk.ziel)) continue;
      const ziel = modulationsZiel(hk.ziel), liste = kopienJeZiel.get(ziel) ?? [];
      for (const [k0, laenge] of kopienVon(c)) liste.push({ a: c.start_beat + k0, k0, laenge, hk, loop: c.loop_beats });
      kopienJeZiel.set(ziel, liste);
    }
  }
  const proZiel = new Map<string, Punkt[]>();
  for (const [ziel, kopien] of kopienJeZiel) {
    kopien.sort((x, y) => x.a - y.a);          // stable: copies that start together keep their clip order; every later start takes over
    const liste: Punkt[] = [];
    kopien.forEach(({ a, k0, laenge: voll, hk, loop }, i) => {
      const laenge = i + 1 < kopien.length ? Math.min(voll, kopien[i + 1].a - a) : voll;
      if (!(laenge > 1e-12)) return;
      liste.push({ beat: a, wert: 0 });
      hkStrecke(hk, k0, laenge, loop).forEach((q, j) => liste.push({ ...q, beat: a + q.beat, ...(j === 0 ? { form: 'sprung' as const } : {}) }));
      liste.push({ beat: a + laenge, wert: 0, form: 'sprung' });
    });
    proZiel.set(ziel, liste);
  }
  return [...proZiel].map(([ziel, liste]) => {
    const aus: Punkt[] = [];
    for (let i = 0; i < liste.length; i++) {
      let j = i;
      while (j + 1 < liste.length && liste[j + 1].beat === liste[i].beat) j++;
      aus.push(liste[i]);
      if (j > i && liste[j].wert !== liste[i].wert) aus.push({ ...liste[j], form: 'sprung' });
      i = j;
    }
    return { ziel: ziel as Ziel, punkte: tripel(aus), relativ: true as const };
  });
}

// Zahl der Warp-Marker aller Audio-Clips nach dem Ausrollen der Loops (jede Kopie trägt ihre Liste); der Kern lehnt über MAX_WARP_PUNKTE ab
// Slice 4: ein BEATS-Clip zählt zusätzlich seine Einheiten (e) je Kopie; wirft nie (D9). `o` liefert die Transienten, ohne gilt das Raster.
export function zaehleWarpMarker(p: Projekt, o?: Pick<UebersetzOptionen, 'transienten' | 'vorhoeren'>): number {
  let n = 0;
  for (const s of p.spuren) {
    for (const c of spurClips(s, o?.vorhoeren)) {
      if (c.art !== 'audio' || !c.warp?.an) continue;
      const k = audioKopien(c).length;
      const w = c.warp;   // snapping to the attacks moves markers, it never adds or drops one
      n += w.marker.length * k;
      if (w.modus === 'beats') n += beatsEinheitenZahl(w, c.loop_beats ?? c.laenge_beats, transientenFuer(c, o?.transienten)) * k;
    }
  }
  return n;
}

// 1.9 U7: the device part of a rack member, the same fields a track of that device carries (no notes)
const gliedGeraet = (g: GliedGeraet): WGliedGeraet => (g.art === 'wirt' ? { art: 'wirt', slot: g.slot }
  : g.name === 'bk' ? { art: 'intern', geraet: 'bk', graph: g.graph, parameter: { ...g.parameter } }
    : g.name === 'kit' ? { art: 'intern', geraet: 'kit', kit: g.kit } : { art: 'intern', geraet: 'rb338', parameter: { ...g.parameter } });

export function uebersetze(p: Projekt, opt: UebersetzOptionen): Wiedergabe {
  hostHaken = { host: opt.host, ohne: opt.ohneHost };
  try { return uebersetzeIntern(p, opt); } finally { hostHaken = {}; }
}
// The top group (no `ausgang`) a group id leads up to; undefined for an unknown id or none
export function spitze(p: Projekt, id: string | undefined): string | undefined {
  const gl = p.gruppen ?? [];
  for (let g = gl.find((x) => x.id === id), n = 0; g && n <= gl.length; n++) {
    if (!g.ausgang) return g.id;
    g = gl.find((x) => x.id === g!.ausgang!.id);
  }
  return undefined;
}

/** Container number 1..4 of a top group of a live project (the place that holds it); null = parked or not a live project */
export function containerNr(p: Projekt, g: { id: string }): PlaceNumber | null {
  return p.live === true ? platzVonGruppe(p, g.id) : null;
}

/** What feeds each container of a live project (F5): 0 empty, 1 the player (a track place), 3 an audio input (spec 2026-12-23), 2 the module of
 *  the arrangement engine (every other place type). null = no places (a production project): nothing is sent. */
type PerEntry<T, V> = { -readonly [K in keyof T]: V };
/** One source kind per place of the console: 0 empty, 1 player, 2 module, 3 input. */
export type ContainerQuellen = PerEntry<NonNullable<Projekt['plaetze']>, 0 | 1 | 2 | 3>;
export function containerQuellen(p: Projekt): ContainerQuellen | null {
  if (p.live !== true || !p.plaetze) return null;
  const art = (t: string): 0 | 1 | 2 | 3 => (t === 'leer' ? 0 : t === 'track' ? 1 : t === 'input' ? 3 : 2);
  return p.plaetze.map((x) => art(x.typ)) as ContainerQuellen;
}

// The top group that owns a return of a live project: its stored owner (a loop player return always has one), else the strudel module
export function returnEigner(p: Projekt, r: NonNullable<Projekt['returns']>[number]): string | undefined {
  if (r.gruppe !== undefined) return r.gruppe;
  if (r.strudel) return strudelGruppe(p)?.id;
  return undefined;
}

// send_ausser_modul: a send must stay inside its module. A track or group whose top group differs from the owner of the return it sends into is refused.
function pruefeSendModule(p: Projekt, geparkt: (id: string | undefined) => boolean): void {
  const eigner = new Map((p.returns ?? []).map((r) => [r.id, returnEigner(p, r)] as const));
  const pruefe = (wer: string, spitzeId: string | undefined, sends: { id: string }[] | undefined): void => {
    for (const sd of sends ?? []) {
      const e = eigner.get(sd.id);
      if (e !== undefined && spitzeId !== undefined && e !== spitzeId) {
        throw new WiedergabeFehler('send_ausser_modul', `${wer} sends into the return ${sd.id}, which belongs to the module ${e}`);
      }
    }
  };
  for (const s of p.spuren) if (!geparkt(s.ausgang?.id)) pruefe(s.id, spitze(p, s.ausgang?.id), s.sends);
  for (const g of p.gruppen ?? []) if (!geparkt(g.id)) pruefe(g.id, spitze(p, g.id), g.sends);
}

/**
 * The loader invariants of a live playback (the core refuses these with the same reasons): `dj_doppelt` (two top groups on one DJ output) and
 * `live_ohne_container` (a track or a return that does not end in a top group with a DJ output, or a track whose output is the production master).
 */
export function pruefeLiveWiedergabe(w: Wiedergabe): void {
  const gruppen = new Map((w.gruppen ?? []).map((g) => [g.nr, g] as const));
  const benutzt = new Set<number>();
  for (const g of w.gruppen ?? []) {
    if (g.ausgang.art !== 'dj') continue;
    if (benutzt.has(g.ausgang.nr)) throw new WiedergabeFehler('dj_doppelt', `two groups lead into the DJ output ${g.ausgang.nr}`);
    benutzt.add(g.ausgang.nr);
  }
  const imContainer = (ziel: { art: string; nr?: number } | undefined): boolean => {
    for (let z = ziel, n = 0; z && n <= gruppen.size; n++) {
      if (z.art === 'dj') return true;
      if (z.art !== 'gruppe') return false;
      z = gruppen.get(z.nr!)?.ausgang;
    }
    return false;
  };
  for (const s of w.spuren) if (!imContainer(s.ausgang)) throw new WiedergabeFehler('live_ohne_container', `track ${s.nr} does not play into a container`);
  for (const r of w.returns ?? []) if (!imContainer(r.ausgang)) throw new WiedergabeFehler('live_ohne_container',
    `return ${r.nr} does not play into a container`);
}

const ALLE_KNOEPFE: ReadonlySet<number> = new Set(Array.from({ length: 64 }, (_, i) => i));
const mzZahl = (st: Strom | null): number => st === null ? 0
  : [st.einlauf, ...st.schleife].reduce((n, ps) => n + ps.n.length + (ps.f?.length ?? 0) + (ps.l?.length ?? 0), 0);
/**
 * Groove machines (spec 3.5, contract C1): the pass streams of every track of a machine group, per track the `mzellen` array (row r = slot r + 1; trailing
 * nulls trimmed, at least one entry). One call unrolls every row of the machine, so the nei/pre conditions of later steps can see the whole row.
 * A refusal of the unroller becomes a WiedergabeFehler with the same reason (`huellkurve_ziel`, `zu_viele_ereignisse`, ...).
 */
export function maschinenStroeme(p: Projekt, g: Gruppe, rastend: (graph: string) => Set<number> | null,
  hold?: (number | null)[]): Map<string, (Strom | null)[]> {
  const mitglieder = p.spuren.filter((s) => s.ausgang?.id === g.id && s.mzellen);
  const living = machineLife(p, g, mitglieder, hold);
  const rastet = (i: number): Set<number> => {
    const d = mitglieder[i]?.geraet as { art?: string; name?: string; graph?: string } | undefined;
    if (d?.art === 'external') return new Set([0, 1, 2, 3, 4, 5, 6, 7]);   // a knob value of a step goes out with its note, as a controller
    return d?.name === 'bk' && d.graph ? new Set(rastend(d.graph) ?? ALLE_KNOEPFE) : new Set();
  };
  const arten = artenVon(g.maschine!, mitglieder);
  const graphen = graphenVon(mitglieder);
  const klingt = graphen.map((n) => n !== null && klingtAus(n));
  const je = new Map<string, (Strom | null)[]>(mitglieder.map((s) => [s.id, []]));
  for (let r = 0; r < MASCHINEN_ZELLEN; r++) {
    const zeile = mitglieder.map((s) => s.mzellen![r] ?? null);
    if (zeile.every((z) => z === null)) { for (const l of je.values()) l.push(null); continue; }
    try {
      const info = { rastend: rastet, slot: r + 1, spurNamen: mitglieder.map((s) => s.name), maschineId: g.id, arten, graphen, klingt, life: living(r + 1) };
      const roll = (): (Strom | null)[] => rolleZeileAus(g.maschine!, zeile, info).strom;
      // a living row is kept from the last build while nothing it is made of has changed (machine_life_project.ts keptRow)
      const strom = !living.key ? roll() : keptRow(JSON.stringify([living.key, g.maschine, g.id, r, zeile, info.spurNamen, arten, graphen,
        mitglieder.map((_, i) => [...rastet(i)])]), roll);
      mitglieder.forEach((s, i) => je.get(s.id)!.push(strom[i]));
    } catch (e) {
      if (e instanceof MaschinenFehler) throw new WiedergabeFehler(e.grund, e.text);
      throw e;
    }
  }
  for (const l of je.values()) { while (l.length > 1 && l[l.length - 1] === null) l.pop(); }
  return je;
}

function uebersetzeIntern(p: Projekt, opt: UebersetzOptionen): Wiedergabe {
  if (!Number.isInteger(opt.nr) || opt.nr < 1) throw new WiedergabeFehler('nr_ungueltig', `Wiedergabe-Nummer ${opt.nr}`);
  if (p.spuren.length > MAX_SPUREN) throw new WiedergabeFehler('zu_gross', `spuren: ${p.spuren.length} > ${MAX_SPUREN}`);
  const o = { ...opt, frames: opt.frames ?? dateiFrames(opt.audioOrdner) };
  let clips = 0, nZahl = 0, fxEvents = 0;
  const fxJe = new Map<string, SpurFx>();   // the effect events of the tracks that carry effect commands
  const ohneZiel = (s: Spur): WSpur => {
    if (s.art === 'strom') return { nr: s.nr, art: 'intern', quelle: { art: 'strom', strom: s.strom! } };
    if (s.art === 'audio') {
      const cs = spurClips(s, o.vorhoeren).flatMap((c) => (c.art === 'audio' ? audioClips(c, o) : []))
        .sort((a, b) => a.start_beat - b.start_beat || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      clips += cs.length;
      const zellen = deckZellen(p, s, o);
      return { nr: s.nr, art: 'audio', clips: cs, ...(zellen ? { id: s.id, zellen } : {}) };
    }
    const g = s.geraet!;
    if (wirtSlots(s).length > 0 && s.freeze) {            // 1.9 U7 T4: a frozen rack with a Surge member is its audio clip too
      if (!o.arbeitsordner) throw new WiedergabeFehler('arbeitsordner_fehlt', `Spur ${s.id} ist eingefroren`);
      const datei = path.join(o.arbeitsordner, s.freeze.datei);
      if (!(o.existiert ?? fs.existsSync)(datei)) throw new WiedergabeFehler('datei_fehlt', datei);
      clips += 1;                                            // die sha256 steht im Projekt (beim Einfrieren berechnet, Spec 6.2): die Datei wird nicht gelesen
      const laenge = beatsAusSek(p, s.freeze.von_beat ?? 0, s.freeze.frames / SAMPLERATE);   // E2: under a map the beats the seconds cover from the start beat
      return { nr: s.nr, art: 'audio', clips: [{ id: `${s.id}/freeze`, start_beat: s.freeze.von_beat ?? 0, laenge_beats: laenge,
        sha256: s.freeze.sha256, datei, frames: s.freeze.frames, offset_frames: 0, gain_db: 0, ein_beats: 0, aus_beats: 0 }] };
    }
    const { noten: n, fx } = noten(s, fxRahmen(p, s, opt.geraetFx ?? geraetFxRegister), spurClips(s, o.vorhoeren)); nZahl += n.length;
    if (fx) { fxJe.set(s.id, fx); fxEvents += fx.bend.length + fx.pegel.length; }
    if (g.art === 'rack') {
      const gl = g.glieder.map((m): WGlied => ({ id: m.id, ...gliedGeraet(m.geraet), ton: m.ton ?? [0, 127], vel: m.vel ?? [1, 127], kette: m.kette ?? [0, 127],
        gain_db: m.gain_db ?? 0 }));
      return { nr: s.nr, art: 'intern', geraet: 'rack', kette: g.kette, glieder: gl, noten: n };
    }
    if (g.art === 'external') {
      return { nr: s.nr, art: 'intern', geraet: 'ext', ext: externWiedergabe(g, o.extern), parameter: { ...g.parameter }, noten: n };
    }
    return g.art === 'intern'
      ? (g.name === 'bk'                                        // Baukasten S20: the graph name goes to the kern, which builds the graph off the callback
        ? { nr: s.nr, art: 'intern', geraet: 'bk', graph: g.graph, parameter: { ...g.parameter },
          ...(g.stifte ? { stifte: g.stifte.map((e) => [...e] as Stift) } : {}),
          ...(g.modulation ? { modulation: structuredClone(g.modulation) } : {}), noten: n,
          ...(fx?.bend.length ? { bend: fx.bend } : {}), ...(fx?.pegel.length ? { pegel: fx.pegel } : {}) }
        : g.name === 'kit'                                      // 1.9 (L25): the kern loads <kit folder>/<kit> in its loader thread
          ? { nr: s.nr, art: 'intern', geraet: 'kit', kit: g.kit, noten: n }
          : { nr: s.nr, art: 'intern', geraet: 'rb338', parameter: { ...g.parameter }, noten: n })
      : { nr: s.nr, art: 'wirt', slot: g.slot, noten: n };
  };
  // 1.10 (P2): Ziel je Spur; die Gruppen-Nummer, nicht die ID, steht in der Wiedergabe (der Kern kennt nur Nummern)
  const nrVon = new Map((p.gruppen ?? []).map((g) => [g.id, g.nr] as const));
  let autoPunkte = 0;
  // container core: in a live project a top group that no place holds is parked, so it and everything below it (tracks, groups) and the returns it owns are
  // left out of the playback; their stored nr values stay as they are (the core accepts gaps)
  const live = p.live === true;
  const spitzeVon = (id: string | undefined): string | undefined => spitze(p, id);
  const geparkt = (id: string | undefined): boolean => gruppeGeparkt(p, id);   // the same rule as bkSlot: the core counts what this playback holds
  const sichtbareReturns = (p.returns ?? []).filter((r) => !(live && returnEigner(p, r) !== undefined && geparkt(returnEigner(p, r))));
  const retNr = new Map(sichtbareReturns.map((r) => [r.id, r.nr]));   // the returns this playback has: send lanes name them by number
  const laneDa = p.harmonie !== undefined;   // plan strand 7, 5.1: tracks that follow the project scale then also follow the lane (head key below)
  const maschinenCache = new Map<string, Map<string, (Strom | null)[]>>();
  let mzEreignisse = 0;
  const spuren: WSpur[] = [...p.spuren].filter((s) => !geparkt(s.ausgang?.id)).sort((a, b) => a.nr - b.nr).map((s): WSpur => {
    const w000 = ohneZiel(s);
    // groove machines: a track of a machine group that sits on a place carries its id, the place and the streams of its cells (a parked machine was
    // filtered out)
    const modul = p.werkbank !== undefined && !live;   // a workbench module plays its machine as place 1 (D2)
    const mg = (live || modul) && s.mzellen && s.ausgang ? (p.gruppen ?? []).find((x) => x.id === s.ausgang!.id && x.maschine) : undefined;
    const mplatz = mg ? (modul ? 1 : platzVonGruppe(p, mg.id)) : null;
    let w00 = w000;
    if (mg && mplatz !== null && w000.art === 'intern' && 'geraet' in w000 && (w000.geraet === 'bk' || w000.geraet === 'rb338' || w000.geraet === 'ext')) {
      if (!maschinenCache.has(mg.id)) maschinenCache.set(mg.id, maschinenStroeme(p, mg, opt.rastend ?? ((gr) => rastendeKnoepfe(gr)), opt.lifeHold?.(mg.id)));
      const mz = maschinenCache.get(mg.id)!.get(s.id)!;
      mzEreignisse += mz.reduce((n, st) => n + mzZahl(st), 0);
      w00 = { ...w000, id: s.id, maschine: mplatz, mzellen: mz };
    }
    const mk = s.art === 'instrument' && w00.art !== 'audio' ? midiSchluessel(s.midi, p.tonart, laneDa) : null;   // a frozen track plays its audio: no stage
    // role offset: notes of a live instrument track only (a frozen track plays its audio; the core takes the key on instrument tracks only)
    const vk = s.art === 'instrument' && w00.art !== 'audio' && typeof s.versatz_ms === 'number' && s.versatz_ms !== 0 ? { versatz_ms: s.versatz_ms } : {};
    const w0: WSpur = { ...w00, ...(mk ? { midi: mk } : {}), ...vk };
    let w: WSpur = w0;
    if (opt.stummStart?.has(s.nr)) w = { ...w0, stumm_start: true };
    if (s.ausgang) {
      const nr = nrVon.get(s.ausgang.id);
      if (nr === undefined) throw new WiedergabeFehler('ziel_unbekannt', `Spur ${s.id} zeigt auf ${s.ausgang.id}`);
      w = { ...w, ausgang: { art: 'gruppe' as const, nr } };
    }
    const lanes = (s.automation ?? []).filter((l) => !istKettenZiel(l.ziel));
    const gr = s.ausgang ? (p.gruppen ?? []).find((g) => g.id === s.ausgang!.id) : undefined;
    const bl = gr?.automation?.find((l) => istBlendZiel(l.ziel) && l.ziel === `blend:${gr.id}`);
    if (bl && !lanes.some((l) => l.ziel === 'fader') && (s.art === 'audio' || s.art === 'instrument')) {
      const pf = blendPfad(p, gr!.id);
      const welche = pf?.original === s ? 'original' : pf?.neu === s ? 'neu' : null;
      if (welche) {
        const punkte = blendLanen(bl, welche, gr!.neu_trim_db ?? 0);
        autoPunkte += punkte.length;
        w = { ...w, auto: [{ ziel: 'fader' as Ziel, punkte }] };
      }
    }
    // Automation: `auto` only with a lane, else the file stays the previous one. Effect commands add pan and role lanes (task 14)
    const fxS = fxJe.get(s.id);
    const eigene = fxS ? fxLanen(s.pan, eigeneLanen(s, retNr), fxS) : eigeneLanen(s, retNr);
    // a frozen Wirt track plays as an audio track, and the core takes a geraet.cc<c> lane on a Wirt track only: the controllers are baked into the
    // freeze, so the lanes stay out
    const absolutRoh = ccLanen(sendLanen(eigene, spurClips(s, o.vorhoeren), s, retNr), spurClips(s, o.vorhoeren), s);
    const absolut = w.art === 'audio' && s.art === 'instrument' ? absolutRoh.filter((l) => !istSurgeCcZiel(l.ziel)) : absolutRoh;
    if (absolut.length) {
      autoPunkte += absolut.reduce((n, l) => n + l.punkte.length, 0);
      w = { ...w, auto: [...(w.auto ?? []), ...absolut] };
    }
    const relativ = relativeLanen(spurClips(s, o.vorhoeren));   // 1.12 slice 5 (D9): modulation envelopes, after the absolute lanes
    if (relativ.length) {
      autoPunkte += relativ.reduce((n, l) => n + l.punkte.length, 0);
      w = { ...w, auto: [...(w.auto ?? []), ...relativ] };
    }
    if (w.art === 'audio') autoPunkte += w.clips.reduce((n, c) => n + (c.gain_hk?.length ?? 0), 0);   // gain_hk counts with the lanes (D7)
    const ke = kette(s.inserts, s, s.art === 'instrument' && wirtSlots(s).length > 0 && !!s.freeze);
    autoPunkte += kettenPunkte(ke);
    return { ...w, ...ke };
  });
  // groups, returns and the PM (slice 6: their chain lanes count with the others and go to the core, at most ARR_KLANES_MAX of them in all)
  // the fader lane of a return or group = `auto` (as on a track); a return also takes one absolute `pan` lane (8E-6), a group the fader only
  const faderAuto = (st: { automation?: Lane[] }, pan = false): { auto?: WAuto[] } => {
    const l = (st.automation ?? []).filter((x) => x.ziel === 'fader' || (pan && x.ziel === 'pan'));
    autoPunkte += l.reduce((n, x) => n + x.punkte.length, 0);
    return l.length
      ? { auto: l.map((x): WAuto => ({ ziel: x.ziel as 'fader' | 'pan', punkte: x.punkte.map((q) => [q.beat, q.wert, FORM_NR[q.form ?? 'linear']]) })) }
      : {};
  };
  const gruppenNr = new Map((p.gruppen ?? []).map((g) => [g.id, g.nr]));
  const gruppenW = [...(p.gruppen ?? [])].filter((g) => !geparkt(g.id)).sort((a, b) => a.nr - b.nr).map((g) => {
    const ziel = g.ausgang ? gruppenNr.get(g.ausgang.id) : undefined;
    if (g.ausgang && ziel === undefined) throw new WiedergabeFehler('ziel_unbekannt', `Gruppe ${g.id} zeigt auf ${g.ausgang.id}`);
    // container core: the top group of a live project that sits in place N (`plaetze`) plays into container N
    const dj = live && ziel === undefined ? (containerNr(p, g) ?? 0) : 0;
    const ausgang = dj ? { art: 'dj' as const, nr: dj as WDjNr }
      : ziel === undefined ? { art: 'master' as const } : { art: 'gruppe' as const, nr: ziel };
    return { nr: g.nr, ausgang, ...faderAuto(g), ...kette(g.inserts, g) };   // group fader lane (W2-K1)
  });
  const returnsW: WReturn[] = [...sichtbareReturns].sort((a, b) => a.nr - b.nr).map((r) => {
    // a return sounds in the container of the module that owns it (live project only); a production return goes to the master as before
    const eigner = live ? returnEigner(p, r) : undefined;
    const rOrt = eigner !== undefined ? containerNr(p, { id: eigner }) : null;
    return { nr: r.nr, ausgang: rOrt !== null ? { art: 'dj' as const, nr: rOrt as WDjNr } : { art: 'master' as const },
      ...(r.pre ? { pre: true as const } : {}), ...faderAuto(r, true),
      ...kette(r.inserts, r) };
  });
  // strand 6: the switched-on modulators; a target on a strip the playback does not have (parked, left out) is dropped, a modulator without any target
  // (a plugin target counts: it runs in the core with ziele []) too,
  // and a follower whose source track the playback does not have (it would read silence: offset 0)
  // (task 4.2) a send target needs its return in the playback, a chain target its stage or rack (modKettenZiel); a plugin target stays with the server
  const spurNr = new Set(spuren.map((sp) => sp.nr));
  const pmW = p.master?.inserts?.length ? kette(p.master.inserts, p.master) as { chain: WInsert[]; rack?: WRack; chain_auto?: WKettenLane[] } : undefined;
  const modOrt = (id: string): { kette: WModKette; nr: number; strang: InsertTraeger; w: { chain?: WInsert[]; rack?: WRack } | undefined } | null => {
    if (id === 'master') return p.master && pmW ? { kette: 'pm', nr: 1, strang: p.master, w: pmW } : null;
    const t = p.spuren.find((x) => x.id === id);
    if (t) return spurNr.has(t.nr) ? { kette: 'spur', nr: t.nr, strang: t, w: spuren.find((sp) => sp.nr === t.nr) } : null;
    const g = (p.gruppen ?? []).find((x) => x.id === id), gw = g ? gruppenW.find((x) => x.nr === g.nr) : undefined;
    if (g) return gw ? { kette: 'grp', nr: g.nr, strang: g, w: gw } : null;
    const r = (p.returns ?? []).find((x) => x.id === id), rn = retNr.get(id);
    return r && rn !== undefined ? { kette: 'ret', nr: rn, strang: r, w: returnsW.find((x) => x.nr === rn) } : null;
  };
  const modW: WMod[] = (p.modulatoren ?? []).filter((m) => m.an !== false).flatMap((m): WMod[] => {
    const ziele = m.ziele.flatMap((z): WModZiel[] => {
      const tiefe = z.tiefe, uni = m.art === 'folger' || z.polaritaet === 'uni';
      const ort = istPluginZiel(z.ziel) ? null : modOrt(z.strang_id);
      if (!ort) return [];
      if (istKettenZiel(z.ziel)) {
        const k = modKettenZiel(ort.strang, ort.w, z.ziel);
        return k ? [{ kette: ort.kette, nr: ort.nr, ...k, tiefe, uni }] : [];
      }
      if (ort.kette === 'spur') {
        const rid = sendZielVon(z.ziel), rn = rid === null ? undefined : retNr.get(rid);
        if (rid !== null) return rn !== undefined ? [{ spur: ort.nr, ziel: `send.${rn}`, tiefe, uni }] : [];
        return [{ spur: ort.nr, ziel: z.ziel, tiefe, uni }];
      }
      return ort.kette === 'ret' && (z.ziel === 'fader' || z.ziel === 'pan') ? [{ ret: ort.nr, ziel: z.ziel, tiefe, uni }] : [];
    });
    // a plugin target stays with the server, which plays it from the core's /zustand/mod report: the core must run (and report) the modulator, with ziele []
    if (!ziele.length && !m.ziele.some((z) => istPluginZiel(z.ziel))) return [];
    if (m.art === 'folger') {
      const q = p.spuren.find((x) => x.id === m.quelle);
      if (!q || !spurNr.has(q.nr)) return [];
      return [{ nr: m.nr, art: 'folger', quelle: q.nr, angriff_ms: m.angriff_ms ?? MOD_ANGRIFF_VORGABE, abfall_ms: m.abfall_ms ?? MOD_ABFALL_VORGABE,
        empfindlich_db: m.empfindlich_db ?? MOD_EMPFINDLICH_VORGABE, glatt_ms: m.glatt_ms ?? 1, ziele }];
    }
    return [{ nr: m.nr, art: 'lfo', form: MOD_FORM_NR[m.form ?? 'sinus'], ...(m.hz !== undefined ? { hz: m.hz } : { takt: m.takt ?? 4 }),
      phase: m.phase ?? 0, glatt_ms: m.glatt_ms ?? 1, saat: modSaat(m.id), ziele }];
  });
  const modTeil = modW.length ? { mod: modW } : {};
  const streifen: { chain_auto?: WKettenLane[] }[] = [...gruppenW, ...returnsW, ...(pmW ? [pmW] : [])];
  for (const k of streifen) autoPunkte += kettenPunkte(k);   // the tracks were counted above
  const kettenLanen = [...spuren as { chain_auto?: WKettenLane[] }[], ...streifen].reduce((n, k) => n + (k.chain_auto?.length ?? 0), 0);
  if (kettenLanen > MAX_KETTEN_LANEN) throw new WiedergabeFehler('zu_gross', `insert and rack lanes: ${kettenLanen} > ${MAX_KETTEN_LANEN}`);
  if (autoPunkte > MAX_AUTO_PUNKTE) throw new WiedergabeFehler('zu_gross', `auto-punkte: ${autoPunkte} > ${MAX_AUTO_PUNKTE}`);
  if (clips > MAX_CLIPS) throw new WiedergabeFehler('zu_gross', `clips: ${clips} > ${MAX_CLIPS}`);
  if (mzEreignisse > MZ_WIEDERGABE_MAX)
    throw new WiedergabeFehler('zu_viele_ereignisse', `machine cells unroll into ${mzEreignisse} events (at most ${MZ_WIEDERGABE_MAX} per playback)`);
  if (nZahl > MAX_NOTEN) throw new WiedergabeFehler('zu_gross', `noten: ${nZahl} > ${MAX_NOTEN}`);
  if (fxEvents > MAX_FX_PUNKTE) throw new WiedergabeFehler('zu_gross', `after unrolling ${fxEvents} pitch and level events (at most ${MAX_FX_PUNKTE})`);
  const routing = spuren.some((s) => s.ausgang) || (p.gruppen ?? []).length > 0;
  if (returnsW.length > MAX_RETURNS) throw new WiedergabeFehler('zu_gross', `returns: ${returnsW.length} > ${MAX_RETURNS}`);
  const hatReturns = returnsW.length > 0;                          // slice 3: returns need /2 (the kern refuses them in /1)
  // Paket 1.13: ein gewarpter Clip braucht /2 (der Kern lehnt warp in /1 ab); gruppen steht dann immer da, auch leer
  const gewarpt = spuren.some((sp) => sp.art === 'audio' && sp.clips.some((c) => c.warp !== undefined));
  if (gewarpt && zaehleWarpMarker(p, opt) > MAX_WARP_PUNKTE) throw new WiedergabeFehler('zu_gross', `warp-marker: > ${MAX_WARP_PUNKTE}`);
  const eingefuegt = (p.spuren.some((sp) => sp.inserts?.length) || (p.gruppen ?? []).some((g) => g.inserts?.length)
    || (p.returns ?? []).some((r) => r.inserts?.length || r.pre) || !!p.master?.inserts?.length);   // slice 4: a chain or pre needs /2
  const automatisiert = spuren.some((sp) => sp.auto !== undefined);       // Automation braucht /2 (der Kern lehnt auto in /1 ab)
  const hatRack = spuren.some((sp) => sp.art === 'intern' && sp.geraet === 'rack');   // 1.9 U7: the core refuses geraet rack in /1
  const stummig = spuren.some((sp) => (sp as { stumm_start?: true }).stumm_start === true);   // the core knows stumm_start from /2 only
  const huellen = spuren.some((sp) => sp.art === 'audio' && sp.clips.some((c) => c.gain_hk !== undefined));   // 1.12 slice 5: gain_hk is /2 only
  // bend and pegel are /2 only
  const fxDa = spuren.some((sp) => sp.art === 'intern' && sp.geraet === 'bk' && (sp.bend !== undefined || sp.pegel !== undefined));
  if (live) {                                                              // a live project is always /4 with the head flag `live`
    pruefeSendModule(p, geparkt);
    const w4: Wiedergabe = { format: WIEDERGABE_FORMAT_4, nr: opt.nr, spuren, live: true, gruppen: gruppenW,
      ...(hatReturns ? { returns: returnsW } : {}), ...(pmW ? { pm: pmW } : {}), ...modTeil };
    pruefeLiveWiedergabe(w4);
    return w4;
  }
  // plan strand 7, 5.1: the lane goes into the head only when a track of this playback follows it; the key `harmonie` needs /2
  const harmonieW: [number, number][] | null = p.harmonie && spuren.some((sp) => sp.midi?.skala?.lane === true)
    ? p.harmonie.eintraege.map((e): [number, number] => [e.beat, skalaMaske(e.grundton, e.skala)]) : null;
  // ohne Routing, Warp und Lane byteweise die alte Datei (AK3)
  const tempoK = tempoKopf(p);                                               // the key `tempo_karte` needs /2 like `harmonie`
  // the key `midi` is refused in /1 by the core loader: it forces /2
  const midiDa = spuren.some((sp) => sp.midi !== undefined || sp.versatz_ms !== undefined);
  if (!midiDa && !harmonieW && !tempoK.tempo_karte && !routing && !gewarpt && !automatisiert && !hatReturns &&
    !eingefuegt && !huellen && !hatRack && !stummig && !fxDa && !modW.length) {
    return { format: WIEDERGABE_FORMAT, nr: opt.nr, spuren };
  }
  // a return or group lane needs /3 (the version gate)
  const retLane = returnsW.some((r) => r.auto !== undefined) || gruppenW.some((g) => g.auto !== undefined);
  const ms = spuren.some((sp) => (sp as { maschine?: number }).maschine !== undefined) ? startKette(p, opt.maschinenLauf) : null;
  return { format: ms ? WIEDERGABE_FORMAT_4 : retLane || modW.length ? WIEDERGABE_FORMAT_3 : WIEDERGABE_FORMAT_2, nr: opt.nr, spuren,
    ...(ms ? { maschine_start: ms } : {}),
    gruppen: gruppenW,
    ...(hatReturns ? { returns: returnsW } : {}),
    ...(pmW ? { pm: pmW } : {}),
    ...(harmonieW ? { harmonie: harmonieW } : {}), ...tempoK, ...modTeil };
}

export const wiedergabeDatei = (arbeitsordner: string, nr: number): string => path.join(arbeitsordner, `wiedergabe-${nr}.json`);

const DATEI_NR = /^wiedergabe-(\d+)\.json$/;
const nummern = (arbeitsordner: string): number[] => {
  try {
    return fs.readdirSync(arbeitsordner).map((n) => DATEI_NR.exec(n)).filter((m): m is RegExpExecArray => m !== null).map((m) => Number(m[1]));
  } catch { return []; }
};

// Vergibt die Wiedergabe-Nummern einer Instanz: fortlaufend, über Projekte hinweg eindeutig, beim Start aus dem Arbeitsordner
// wiederhergestellt (die höchste vorhandene Datei; die zuletzt geschriebene bleibt immer, siehe schreibeWiedergabe). Fremde Namen zählen nicht.
// Spec 6.30: Nummern werden nie wiederverwendet, auch nicht nach dem Leeren des Arbeitsordners (Cache). Mit `zustand` steht der Zähler
// zusätzlich in dieser Datei ausserhalb des Arbeitsordners; beim Start gilt das Maximum aus Datei und Arbeitsordner.
// Spec 6.32 (Leistung): Nummern werden in Blöcken zu ZAEHLER_BLOCK reserviert. Die Datei hält die obere Grenze des laufenden Blocks und wird nur
// beim Blockwechsel geschrieben, dann haltbar (Spec 6.31: Temp mit fsync, rename, fsync auf den Ordner); im Block kostet eine Nummer kein
// Schreiben. Nach einem Neustart beginnt der Zähler an der gespeicherten Grenze: Lücken sind erlaubt, eine Nummer zweimal nie. Niemand setzt
// aufeinanderfolgende Nummern voraus (der Wiederanlauf vergleicht /zustand/arr.nr mit wiedergabe_rev des Projekts, nicht mit dem Zähler; Kern und
// Attrappe adressieren die Datei nur über die Nummer). Ein Zähler je Instanz (der Server); eine fehlende oder unlesbare Datei zählt als 0;
// scheitert das Schreiben, wirft naechste() und die Nummer gilt als nicht vergeben.
export const ZAEHLER_BLOCK = 1024;
export class WiedergabeZaehler {
  private zuletzt: number;
  private grenze: number;                                    // höchste reservierte Nummer (steht so in der Datei)
  private readonly zustand: string | null;
  constructor(arbeitsordner: string, zustand: string | null = null) {
    this.zustand = zustand;
    this.zuletzt = Math.max(nummern(arbeitsordner).reduce((m, n) => Math.max(m, n), 0), this.ausDatei());
    this.grenze = this.zuletzt;                              // noch kein Block dieses Laufs: die erste Nummer reserviert einen
  }
  private ausDatei(): number {
    if (!this.zustand) return 0;
    try {
      const n = Number(fs.readFileSync(this.zustand, 'utf8').trim());
      return Number.isSafeInteger(n) && n > 0 ? n : 0;
    } catch { return 0; }
  }
  naechste(): number {
    const nr = this.zuletzt + 1;
    if (this.zustand && nr > this.grenze) {
      const grenze = this.zuletzt + ZAEHLER_BLOCK;
      schreibeHaltbar(this.zustand, `${grenze}\n`);
      this.grenze = grenze;
    }
    this.zuletzt = nr;
    return nr;
  }
}
// Spec 6.31: haltbar wie project.json (storage.ts): Inhalt mit fsync auf die Temp-Datei, rename, fsync auf den Ordner. Ohne fsync kann nach
// einem Stromausfall eine leere Datei stehen, und der Zähler fiele auf den Arbeitsordner zurück (Quality-Probe Z2).
function schreibeHaltbar(ziel: string, inhalt: string): void {
  const ordner = path.dirname(ziel), tmp = `${ziel}.${process.pid}.teil`;
  fs.mkdirSync(ordner, { recursive: true });
  try {
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeFileSync(fd, inhalt); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, ziel);
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  const dfd = fs.openSync(ordner, 'r');
  try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
}

// Playback files a long run still reads (the loudness measurement renders from its start playback for minutes): schreibeWiedergabe never sweeps them,
// however many playbacks the live project writes meanwhile. Counted, so two holders of one number do not release each other. Returns the release.
const gehalten = new Map<string, Map<number, number>>();
export function haltePlayback(arbeitsordner: string, nr: number): () => void {
  const m = gehalten.get(arbeitsordner) ?? new Map<number, number>();
  gehalten.set(arbeitsordner, m);
  m.set(nr, (m.get(nr) ?? 0) + 1);
  let frei = false;
  return () => {
    if (frei) return;
    frei = true;
    const n = (m.get(nr) ?? 1) - 1;
    if (n > 0) m.set(nr, n); else m.delete(nr);
    if (m.size === 0) gehalten.delete(arbeitsordner);
  };
}

// Schreibt <arbeitsordner>/wiedergabe-<nr>.json (Temp + rename) und räumt alle bis auf die letzten BEHALTE weg. Weil die Nummern steigen,
// sind das die zuletzt geschriebenen; die gerade geschriebene Datei bleibt in jedem Fall. Fremde Dateien im Ordner (audio/,
// freeze-*.f32, andere Namen) bleiben unberührt.
// `behalte`: how many of the newest files stay (default BEHALTE). A caller that has several renders in flight, each reading its own file, raises it so
// that a file is not pruned between its write and the moment its render has read it.
export function schreibeWiedergabe(arbeitsordner: string, w: Wiedergabe, behalte = BEHALTE): string {
  fs.mkdirSync(arbeitsordner, { recursive: true });
  const ziel = wiedergabeDatei(arbeitsordner, w.nr);
  schreibeAtomar(ziel, JSON.stringify(w), { mkdir: false, aufraeumen: true });
  const alle = nummern(arbeitsordner).sort((a, b) => b - a);
  const behalten = new Set([w.nr, ...alle.slice(0, Math.max(BEHALTE, behalte)), ...(gehalten.get(arbeitsordner)?.keys() ?? [])]);
  for (const n of alle) if (!behalten.has(n)) fs.rmSync(wiedergabeDatei(arbeitsordner, n), { force: true });
  return ziel;
}
