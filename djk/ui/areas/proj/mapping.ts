// Reine Abbildungen des Bereichs proj (Spec D1 2.3, 2.12, 3.4, 6.15): Grund → HTTP-Code, Projekt → Regler-Sollwerte, Regler-Ereignis →
// Befehl (Rückweg). Kein Server, kein Kern, keine Datei.
import {
  FADER_MAX, FADER_MIN, HALL_FELDER, HALL_VORGABE, alleInserts, alleRacks, insertVorgabe, insertZeilen, MAX_GRUPPEN, MAX_MAKROS, MAX_RACK, MAX_INS,
  MAX_RETURNS, MAX_SPUREN, insertWertParameter, makroVon, type InsertPoolArt,
  EQ_BAENDER, EQ_MIN, EQ_MAX, eqZeilenWert, FX_NUMMERN, fxZeilenWert, neuesProjekt, type FxNr, type EqBand,
  type Projekt, type Spur,
} from '../../project/model.ts';
import type { Quelle } from '../../project/history.ts';
import { pultArrTracks, pultGroups, pultArrReturns, numberPattern } from '../../../contract/pult.ts';
import { KOPF, EQ_BAND_PARAMETER } from '../../public/production/inserts.js';

// --- Gründe → HTTP ----------------------------------------------------------------------------------------------------
// Die Gründe sind die aus project/commands.ts (Spec 4) plus die des Bereichs; die Seite zeigt für jeden einen Text.
const C400 = new Set(['argument_ungueltig', 'argument_unbekannt', 'befehl_unbekannt', 'sha_ungueltig', 'slug_ungueltig', 'name_ungueltig',
  'label_ungueltig', 'quelle_ungueltig', 'json', 'koerper_kein_objekt', 'beat_ungueltig', 'aktion_unbekannt',
  'take_name_ungueltig', 'comp_leer', 'sidechain_spaet', 'sidechain_zyklus', 'sidechain_quelle',
  'bereich_leer', 'form_ungueltig', 'huellkurve_ziel', 'geraet_huellkurven',   // 1.12 slices 4 and 5 (lane editor tools, envelopes)
  'szene_unbekannt',
  'muster_fehler', 'klang_unbekannt', 'muster_zeitlimit', 'muster_zu_gross',   // strudel-clip: a pattern that does not run, a sound the kit lacks
  'noten_ton_grenze', 'noten_ueberlappen', 'noten_dehnung_grenze',
  'noten_index_bereich', 'keine_noten_gewaehlt']);   // note editor: a target pitch beyond 24 semitones or outside MIDI 0..127; a wahl outside the clip or empty
const C404 = new Set(['unbekannt', 'spur_unbekannt', 'clip_unbekannt', 'noten_unbekannt', 'sha_unbekannt', 'gruppe_unbekannt', 'ziel_unbekannt',
  'lane_unbekannt', 'return_unbekannt', 'insert_unbekannt', 'param_unbekannt', 'take_unbekannt', 'huellkurve_unbekannt',
  'kit_unbekannt', 'plugin_unbekannt', 'patch_unbekannt', 'richtung_unbekannt', 'preset_unbekannt', 'glied_unbekannt', 'variation_unbekannt',
  'mod_unbekannt']);
// lane_gesperrt and geraet_lanes (automation slice 2) are conflicts with the current state: they fall through to 409 like lane_doppelt
export function grundCode(grund: string): number {
  if (C400.has(grund)) return 400;
  if (C404.has(grund)) return 404;
  if (grund === 'koerper_zu_gross') return 413;
  if (grund === 'katalog_fehlt' || grund === 'muster_nicht_verfuegbar' || grund === 'noten_programm_fehlt') return 503;
  return 409;
}
// Gründe, die nur der Bereich vergibt (zusätzlich zu commands.ts, history.ts, storage.ts): Liste für die Seite (V1/V2) und AUFRUF.md
export const BEREICH_GRUENDE: readonly string[] = ['kein_projekt', 'rev_veraltet', 'regler_abgelehnt', 'deck_laeuft', 'ki_gestoppt',
  'koerper_zu_gross', 'json', 'koerper_kein_objekt', 'katalog_fehlt', 'sha_unbekannt', 'nur_live', 'quelle_fehlt', 'beat_ungueltig',
  'aktion_unbekannt', 'tempo_abgelehnt', 'rampe_haengt', 'log_voraus', 'kein_kern', 'transport_laeuft', 'kein_tempo', 'warp_auto_neuer_clip',
  'bk_nicht_geladen', 'bk_nichts_geladen', 'kein_baukasten',
  'host_grenze', 'host_fehlt', 'plugin_nicht_ladbar', 'zustand_passt_nicht', 'param_unbekannt', 'host_insert_echtzeit',   // plan 1.11 task 7
  'plugin_unbekannt', 'plugin_blockiert', 'kein_effekt', 'kein_instrument', 'scan_laeuft', 'kein_fenster', 'keine_anzeige', 'nur_andreas',
  'absturz_schleife', 'zustand_fehler', 'latenz_zu_gross',   // part 4: host states that lage and the page show as the reason
  'export_host_ausfall', 'export_luecke',
  'live_laeuft',   // plan 1.11 tasks 10, 15, 13
  'kein_loop', 'kein_bibliothekstrack', 'kein_liveprojekt', 'slot_leer', 'modul_hat_stems',
  'rampe_laeuft', 'kein_neuer_pfad', 'kein_deck', 'tonart_unbekannt',   // plan live-module tasks 2, 3, 8 and 11
  'modul_unbekannt', 'modul_nicht_einsetzbar',   // task 10
  'kein_liveprojekt_flag',   // review fix
  'kanal_offen',   // DJ view places task 7
  'noten_laeuft', 'noten_vorhanden', 'noten_mehrstimmig', 'noten_fehler', 'noten_zeitlimit', 'noten_programm_fehlt',   // note editor B2: the detection job
  'noten_render_fehlt', 'noten_render_fehler', 'noten_kurve_fehlt',
  'wiedergabe_nicht_geladen'];   // wave 22 E5: the core did not load this revision (session_transport.ts)   // note editor B4: the render of a note edit

// --- Regler -----------------------------------------------------------------------------------------------------------
export interface Soll { pfad: string; wert: number }
// Container core: production is the service "Produktion" (contract/pult.json dienste), not a mixer channel. A project open sends no row for it.

const FELD = { fader: 'fader_db', pan: 'pan', mute: 'mute', solo: 'solo' } as const;
// the filter row of a loop deck track (-1..+1, absent = 0): a track row only, groups and returns have none
const SPUR_FILTER = 'filter';
const werteVon = (s: Spur | undefined): Record<keyof typeof FELD, number> => ({
  fader: s ? s.fader_db : 0, pan: s ? s.pan : 0, mute: s?.mute ? 1 : 0, solo: s?.solo ? 1 : 0 });
// Alle 4 · MAX_SPUREN Spur-Regler (Spec 3.4: „alle Spur-Regler“): belegte Slots mit den Werten der Spur, freie mit der Vorgabe (0 dB, Mitte, aus).
export function alleSpurRegler(p: Projekt): Soll[] {
  const aus: Soll[] = [];
  for (let n = 1; n <= MAX_SPUREN; n++) {
    const w = werteVon(p.spuren.find((s) => s.nr === n));
    for (const k of Object.keys(FELD) as (keyof typeof FELD)[]) aus.push({ pfad: `spur/${n}/${k}`, wert: w[k] });
    aus.push({ pfad: `spur/${n}/${SPUR_FILTER}`, wert: p.spuren.find((s) => s.nr === n)?.filter ?? 0 });
    for (const b of EQ_BAENDER) aus.push({ pfad: `spur/${n}/eq/${b}`, wert: eqZeilenWert(p.spuren.find((s) => s.nr === n), b) });   // kill applied
    for (const u of FX_NUMMERN) aus.push({ pfad: `spur/${n}/fx/${u}`, wert: fxZeilenWert(p.spuren.find((s) => s.nr === n), u) });
  }
  return aus;
}

// 1.10: alle 4 · MAX_GRUPPEN Gruppen-Regler (freie Slots mit der Vorgabe) und der PM-Fader
export function alleGruppenRegler(p: Projekt): Soll[] {
  const aus: Soll[] = [];
  for (let n = 1; n <= MAX_GRUPPEN; n++) {
    const g = (p.gruppen ?? []).find((x) => x.nr === n);
    const w = { fader: g ? g.fader_db : 0, pan: g ? g.pan : 0, mute: g?.mute ? 1 : 0, solo: g?.solo ? 1 : 0 };
    for (const k of Object.keys(FELD) as (keyof typeof FELD)[]) aus.push({ pfad: `grp/${n}/${k}`, wert: w[k] });
  }
  return aus;
}
// 1.10 slice 3: the send controls spur|grp/<n>/send/<r> (dB, -200 = off) of all 128 tracks and the 16 groups (4 · 48 = 192) and
// the 11 controls of each of the 4
// return strips (fader, pan, mute, solo, hall/an and the six Hall values; 44). Free slots carry the defaults.
export function alleSendRegler(p: Projekt): Soll[] {
  const aus: Soll[] = [];
  const nrVon = new Map((p.returns ?? []).map((r) => [r.id, r.nr] as const));
  const werte = (sends: { id: string; db: number }[] | undefined): number[] => {
    const w = new Array<number>(MAX_RETURNS).fill(FADER_MIN);
    for (const sd of sends ?? []) { const r = nrVon.get(sd.id); if (r !== undefined) w[r - 1] = sd.db; }   // a send without its return is not translated: -200
    return w;
  };
  for (let n = 1; n <= MAX_SPUREN; n++) {
    werte(p.spuren.find((s) => s.nr === n)?.sends).forEach((db, i) => aus.push({ pfad: `spur/${n}/send/${i + 1}`, wert: db }));
  }
  for (let n = 1; n <= MAX_GRUPPEN; n++) {
    werte((p.gruppen ?? []).find((g) => g.nr === n)?.sends).forEach((db, i) => aus.push({ pfad: `grp/${n}/send/${i + 1}`, wert: db }));
  }
  return aus;
}
export function alleRetRegler(p: Projekt): Soll[] {
  const aus: Soll[] = [];
  for (let n = 1; n <= MAX_RETURNS; n++) {
    const r = (p.returns ?? []).find((x) => x.nr === n);
    aus.push({ pfad: `ret/${n}/fader`, wert: r ? r.fader_db : 0 }, { pfad: `ret/${n}/pan`, wert: r ? r.pan : 0 },
      { pfad: `ret/${n}/mute`, wert: r?.mute ? 1 : 0 }, { pfad: `ret/${n}/solo`, wert: r?.solo ? 1 : 0 });
    aus.push({ pfad: `ret/${n}/hall/an`, wert: (r?.hall ?? HALL_VORGABE).an ? 1 : 0 });
    for (const k of HALL_FELDER) aus.push({ pfad: `ret/${n}/hall/${k}`, wert: (r?.hall ?? HALL_VORGABE)[k] });
  }
  return aus;
}
// 1.10 slice 4a/4b: ALL pooled rows ins/<art>/<slot>/* of every kind
// (komp 12 per slot, eq 85, saett 7, lim 3, host 1, utility 5, bk 9, gate 8, mb 24, trans 6, bild 7; the switch last).
// A used slot gets the values of its stage, a free slot the pool defaults with the switch off: the core keeps the rows of the
// previously opened project, and a stage added later sends
// only the rows that differ from the defaults (commands.ts insertReglerAenderungen), so a stale free slot would sound through it.
export function alleInsertRegler(p: Projekt): Soll[] {
  const aus: Soll[] = [];
  for (const art of ['komp', 'eq', 'saett', 'lim', 'host', 'utility', 'bk', 'gate', 'mb', 'trans', 'bild'] as const) {
    const benutzt = new Map(alleInserts(p).filter((x) => x.insert.art === art).map((x) => [x.insert.slot, x.insert] as const));
    for (let slot = 1; slot <= MAX_INS[art]; slot++) {
      const belegt = benutzt.get(slot);
      const i = belegt ?? { id: '', art, slot, an: false, werte: insertVorgabe(art) } as const;
      for (const [pfad, wert] of Object.entries(insertZeilen(i))) {
        aus.push({ pfad, wert });
      }
    }
  }
  return aus;
}
// 1.10 slice 4c: ALL macro rows rack/<slot>/m1..m4 (a used slot carries the live macro values of its rack, a free slot the default 0), for the
// same reason as the insert rows
export function alleRackRegler(p: Projekt): Soll[] {
  const aus: Soll[] = [];
  const benutzt = new Map(alleRacks(p).map((x) => [x.rack.slot, x.rack] as const));
  for (let slot = 1; slot <= MAX_RACK; slot++) {
    const r = benutzt.get(slot);
    for (let n = 1; n <= MAX_MAKROS; n++) aus.push({ pfad: `rack/${slot}/m${n}`, wert: r ? r.werte[n - 1] : 0 });
  }
  return aus;
}
// The controls of a project open, as the page tells the core. `bekannt` (optional): the value the core holds in a row, null = unknown. A control is left out
// when the core already holds the value and goes out when that value is unknown or differs: the next project sets only the rows it names differently from
// the one before (a row that project left away from the default differs from the default and is sent when the next project does not name it). A core that
// starts fresh holds its start values (startValue below); the 20,000 rows of the table are written to it only when the page cannot know that. The core
// holds a 32 bit float, so the values are compared as such.
export const alleRegler = (p: Projekt, bekannt?: (pfad: string) => number | null): Soll[] => {
  const alle = [
    ...alleSpurRegler(p), ...alleGruppenRegler(p), { pfad: 'pm/fader', wert: p.master?.fader_db ?? 0 },
    ...alleSendRegler(p), ...alleRetRegler(p), ...alleInsertRegler(p), ...alleRackRegler(p)];
  return bekannt ? alle.filter((r) => bekannt(r.pfad) !== Math.fround(r.wert)) : alle;
};
// What a row of that table stands at in a core that nobody has told anything. The table of an empty project carries exactly these values; the contract
// between the two is djk/contract/start_values.tsv (checked here by tests/start_values.test.mjs, in the core by signalbox/tests/test_start_values.cpp).
let startWerte: Map<string, number> | null = null;
export function startValue(pfad: string): number | null {
  startWerte ??= new Map(alleRegler(neuesProjekt('start')).map((r) => [r.pfad, Math.fround(r.wert)] as const));
  return startWerte.get(pfad) ?? null;
}

// Rückweg (Spec 3.4): /e/regler spur/<n>/<feld> mit Halter mensch → Befehl spur_aendern, oder null (keine Spur auf n, Wert schon da)
export const REGLER_PFAD = new RegExp(String.raw`^spur\/${numberPattern(1, pultArrTracks)}\/(fader|pan|mute|solo|filter)$`);
export const FX_PFAD = new RegExp(String.raw`^spur\/${numberPattern(1, pultArrTracks)}\/fx\/([123])$`);
export const EQ_PFAD = new RegExp(String.raw`^spur\/${numberPattern(1, pultArrTracks)}\/eq\/(tief|mitte|hoch)$`);
export const GRUPPEN_PFAD = new RegExp(String.raw`^grp\/${numberPattern(1, pultGroups)}\/(fader|pan|mute|solo)$`);
export const SEND_PFAD = new RegExp(
  String.raw`^(?:(spur)\/${numberPattern(1, pultArrTracks)}|(grp)\/${numberPattern(1, pultGroups)})\/send\/(${numberPattern(1, pultArrReturns)})$`,
);
const RET_PFAD = /^ret\/([1-8])\/(fader|pan|mute|solo)$/;
const HALL_PFAD = new RegExp(`^ret/([1-8])/hall/(an|${HALL_FELDER.join('|')})$`);
// Stage 3 slice 1: a controller grip on an insert row ins/<art>/<slot>/<field> of a continuous parameter is written into the project as insert_param_setzen.
const INS_PFAD = /^ins\/([a-z]+)\/([1-9][0-9]*)\/(.+)$/;
/** The parameter table entry of an insert row's field when the field is continuous (never the switch `an`, the key `sc`, a switch or a step list). */
function insertStetig(art: string, feld: string): { min: number; max: number } | null {
  if (art === 'host' || !(MAX_INS as Record<string, number>)[art]) return null;
  const q = insertWertParameter(art as InsertPoolArt).find((x) => x.name === feld);
  return q && q.kurve === 'linear' && !(q as { ganz?: boolean }).ganz ? q : null;
}
function insertFeldLabel(art: string, feld: string): string {
  const band = /^b([1-8])\/(.+)$/.exec(feld);
  const tabelle = (band ? EQ_BAND_PARAMETER : (KOPF as Record<string, { name: string; label: string }[]>)[art] ?? []) as { name: string; label: string }[];
  const label = tabelle.find((q) => q.name === (band ? band[2] : feld))?.label ?? feld;
  return band ? `band ${band[1]} ${label.toLowerCase()}` : label;
}
function insertZuBefehl(p: Projekt, m: RegExpExecArray, wert: number): { befehl: Record<string, unknown>; label: string } | null {
  const q = insertStetig(m[1], m[3]);
  const x = alleInserts(p).find((i) => i.insert.art === m[1] && i.insert.slot === Number(m[2]));
  if (!q || !x || !Number.isFinite(wert)) return null;
  const { strang, insert } = x;
  if ((strang.automation ?? []).some((l) => (l.ziel as unknown) === `insert.${insert.id}.${m[3]}`) || makroVon(strang, insert.id, m[3])) return null;
  const w = Math.min(q.max, Math.max(q.min, wert));
  if (insert.werte[m[3]] === w) return null;
  const name = x.strangId === 'master' ? 'Master' : (strang as { name?: string }).name ?? x.strangId;
  return { befehl: { befehl: 'insert_param_setzen', insert_id: insert.id, param: m[3], wert: w }, label: `Controller: ${name} ${insertFeldLabel(m[1], m[3])}` };
}
const klemme = (k: keyof typeof FELD, wert: number): number | boolean => (k === 'mute' || k === 'solo' ? wert >= 0.5
  : k === 'fader' ? Math.min(FADER_MAX, Math.max(FADER_MIN, wert)) : Math.min(1, Math.max(-1, wert)));
export function reglerZuBefehl(p: Projekt, pfad: string, wert: number): { befehl: Record<string, unknown>; label: string } | null {
  if (pfad === 'pm/fader') {
    if (!Number.isFinite(wert)) return null;
    const w = Math.min(FADER_MAX, Math.max(FADER_MIN, wert));
    return (p.master?.fader_db ?? 0) === w ? null : { befehl: { befehl: 'master_aendern', fader_db: w }, label: 'Mixer: Master fader' };
  }
  const im = INS_PFAD.exec(pfad);
  if (im) return insertZuBefehl(p, im, wert);
  const sm = SEND_PFAD.exec(pfad);                                       // slice 3: the hand moves a send -> send_setzen (label "Mixer: <track> send <return>")
  if (sm) {
    const nr = Number(sm[2] ?? sm[4]);
    const strang = sm[1] === 'spur' ? p.spuren.find((x) => x.nr === nr) : (p.gruppen ?? []).find((x) => x.nr === nr);
    const ret = (p.returns ?? []).find((x) => x.nr === Number(sm[5]));
    if (!strang || !ret || !Number.isFinite(wert)) return null;
    const w = Math.min(FADER_MAX, Math.max(FADER_MIN, wert));
    const ist = (strang.sends ?? []).find((x) => x.id === ret.id)?.db ?? FADER_MIN;
    return ist === w ? null
      : { befehl: { befehl: 'send_setzen', strang_id: strang.id, return_id: ret.id, db: w }, label: `Mixer: ${strang.name} send ${ret.name}` };
  }
  const rm = RET_PFAD.exec(pfad), hm = HALL_PFAD.exec(pfad);
  if (rm || hm) {
    const ret = (p.returns ?? []).find((x) => x.nr === Number((rm ?? hm)![1]));
    if (!ret || !Number.isFinite(wert)) return null;
    if (rm) {
      const k = rm[2] as keyof typeof FELD, feld = FELD[k], w = klemme(k, wert);
      return ret[feld] === w ? null : { befehl: { befehl: 'return_aendern', return_id: ret.id, [feld]: w }, label: `Mixer: ${ret.name} ${k}` };
    }
    const k = hm![2] as 'an' | (typeof HALL_FELDER)[number];
    const w: number | boolean = k === 'an' ? wert >= 0.5 : Math.min(1, Math.max(0, wert));
    return ret.hall[k] === w ? null : { befehl: { befehl: 'return_aendern', return_id: ret.id, hall: { [k]: w } }, label: `Mixer: ${ret.name} hall ${k}` };
  }
  const gm = GRUPPEN_PFAD.exec(pfad);
  if (gm) {
    const g = (p.gruppen ?? []).find((x) => x.nr === Number(gm[1]));
    if (!g || !Number.isFinite(wert)) return null;
    const k = gm[2] as keyof typeof FELD, feld = FELD[k], w = klemme(k, wert);
    return g[feld] === w ? null : { befehl: { befehl: 'gruppenspur_aendern', gruppe_id: g.id, [feld]: w }, label: `Mixer: ${g.name} ${k}` };
  }
  const em = EQ_PFAD.exec(pfad);
  if (em) {                                                              // loop deck EQ row: the knob value, never the -200 of a kill
    const s = p.spuren.find((x) => x.nr === Number(em[1]));
    const b = em[2] as EqBand;
    if (!s || s.zellen === undefined || s.kill?.[b] || !Number.isFinite(wert)) return null;
    const w = Math.min(EQ_MAX, Math.max(EQ_MIN, wert));
    return (s.eq?.[b] ?? 0) === w ? null : { befehl: { befehl: 'spur_aendern', spur_id: s.id, eq: { [b]: w } }, label: `Mixer: ${s.name} eq ${b}` };
  }
  const fm = FX_PFAD.exec(pfad);
  if (fm) {                                                              // loop deck FX 1 2 3 key: a switch
    const s = p.spuren.find((x) => x.nr === Number(fm[1]));
    const u = fm[2] as FxNr;
    if (!s || (s.zellen === undefined && s.art !== 'strom') || !Number.isFinite(wert)) return null;   // a loop deck track or a stream
    const an = wert >= 0.5;
    return !!s.fx?.[u] === an ? null : { befehl: { befehl: 'spur_aendern', spur_id: s.id, fx: { [u]: an } }, label: `Mixer: ${s.name} fx ${u}` };
  }
  const m = REGLER_PFAD.exec(pfad);
  if (!m || Number(m[1]) > MAX_SPUREN || !Number.isFinite(wert)) return null;
  const s = p.spuren.find((x) => x.nr === Number(m[1]));
  if (!s) return null;
  if (m[2] === SPUR_FILTER) {
    if (s.zellen === undefined) return null;                             // only a loop deck track has a filter
    const f = Math.min(1, Math.max(-1, wert));
    return (s.filter ?? 0) === f ? null : { befehl: { befehl: 'spur_aendern', spur_id: s.id, filter: f }, label: `Mixer: ${s.name} ${SPUR_FILTER}` };
  }
  const k = m[2] as keyof typeof FELD, feld = FELD[k];
  const w: number | boolean = k === 'mute' || k === 'solo' ? wert >= 0.5
    : k === 'fader' ? Math.min(FADER_MAX, Math.max(FADER_MIN, wert)) : Math.min(1, Math.max(-1, wert));
  if (s[feld] === w) return null;
  return { befehl: { befehl: 'spur_aendern', spur_id: s.id, [feld]: w }, label: `Mixer: ${s.name} ${k}` };
}
export const istSpurRegler = (pfad: string): boolean => REGLER_PFAD.test(pfad);
export const istMixerRegler = (pfad: string): boolean => REGLER_PFAD.test(pfad) || EQ_PFAD.test(pfad) || FX_PFAD.test(pfad) || GRUPPEN_PFAD.test(pfad) ||
  pfad === 'pm/fader'
  || SEND_PFAD.test(pfad) || RET_PFAD.test(pfad) || HALL_PFAD.test(pfad) || istStetigerInsertRegler(pfad);
function istStetigerInsertRegler(pfad: string): boolean {
  const m = INS_PFAD.exec(pfad);
  return !!m && insertStetig(m[1], m[3]) !== null;
}
