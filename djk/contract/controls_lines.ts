// The control rows of INTERFACES §1.5 (unit, range, default, hand only, channel) for the two TS/JS mirrors of the core table: the core stand-in
// (mock_core/contract.mjs) and the conductor table (conductor/src/controls_info.ts). Hand-written; the rows are expanded when a mirror loads, none
// are committed. The suffix sets of the strips come from pult.ts. The insert rows stay in their two generated files and are passed in.
// The mirrors differ on purpose, and the differences are spelled out here (do not level them):
//   - the stem rows deck/<n>/stem/*: channel deck/<n> in the conductor, the container of player n in the stand-in (deck/3 -> pad/1)
//   - clock: only the stand-in has the MIDI clock switch row; the alias rows erz/<n>/* and spur/<slot>/bk/* only the conductor
//   - the units: 'linear' here, the stand-in maps it to its own 'lin'
//   - the order of the rows (each mirror keeps its insertion order, which readers see when they iterate)
// The core table (core/signalbox/src/controls.cpp) and the contract text stay the independent witnesses; check_name_lists.py compares them.
// Erasable syntax only (node type stripping).

import {
  PULT_ALIAS_STROEME, pultAliasSuffixe, pultArrReturns, pultArrTracks, pultBkN, pultBusPfad, pultBusse, pultChainSeparator, pultChainSlots,
  pultChainStrips, pultContainerPfad, pultFaderDefault,
  pultContainerPlayer,pultGroups, pultInsertHosts, pultMixIndexListe, pultPlaces, pultPlayerNumbers, pultReglerBus, pultReglerPlayer,
  pultReglerZug, pultSendNumbers, pultSendPfad, pultStroeme,
} from './pult.ts';

export type ZeilenEinheit = 'db' | 'schalter' | 'linear' | 'stufe';
export type Eintrag = { einheit: ZeilenEinheit; min: number; max: number; vorgabe: number; nurHand: boolean };
export type Zeile = Eintrag & { pfad: string; kanal: string | null; alias?: true };
export type Ziel = 'attrappe' | 'info';
/** The insert rows [path, unit ('lin' or 'linear', 'stufe', 'schalter'), min, max, default] of the mirror's own generated file. */
export type InsZeilen = readonly (readonly [string, string, number, number, number])[];

export const SPUR_BK_SLOTS = 32;   // 16 until groove machines K5 (slots 17..32 sit at the very end of the core table)
export const BK_SEND_KANAELE: readonly string[] = ['fx/3', 'fx/4'];   // S14: the send returns that take a graph
export const PLUG_HOSTS = pultInsertHosts;
export const PLUG_KNOEPFE = 16;
export const PLUGI_HOSTS = 2;   // ADR 052: the plugin instrument hosts arr1 and arr2 (WIRT_SLOTS of the project model)

const r = (einheit: ZeilenEinheit, min: number, max: number, vorgabe: number, nurHand = false): Eintrag => ({ einheit, min, max, vorgabe, nurHand });
const z = (pfad: string, kanal: string | null, e: Eintrag, alias?: true): Zeile => (alias ? { pfad, kanal, ...e, alias } : { pfad, kanal, ...e });
const bis = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);
const SW = r('schalter', 0, 1, 0);
const BK = r('linear', 0, 1, 0.5);
const DREI = ['tief', 'mitte', 'hoch'];
type Satz = readonly (readonly [string, Eintrag])[];

// Unit, range and default of every strip suffix (the compressor and gate side chain source is 0 = off, 1..4 = container, F9 D-V3).
const ZUG: Record<string, Eintrag> = {
  fader: r('db', -200, 0, -200), trim: r('db', -24, 24, 0),
  'eq/tief': r('db', -200, 6, 0), 'eq/mitte': r('db', -200, 6, 0), 'eq/hoch': r('db', -200, 6, 0),
  'kill/tief': SW, 'kill/mitte': SW, 'kill/hoch': SW, filter: r('linear', -1, 1, 0),
  'send/1': r('db', -200, 0, -200), 'send/2': r('db', -200, 0, -200), 'send/3': r('db', -200, 0, -200), 'send/4': r('db', -200, 0, -200),
  xseite: r('stufe', 0, 2, 1), pfl: SW, ziel: r('stufe', 0, pultBusse, 0),
  'color/art': r('stufe', -1, 5, -1),   // own colour type of the strip, -1 = follow the global color/art
  'komp/an': SW, 'komp/schwelle': r('linear', -60, 0, -18), 'komp/ratio': r('linear', 1, 20, 4), 'komp/attack': r('linear', 0.1, 100, 10),
  'komp/release': r('linear', 10, 1000, 120), 'komp/makeup': r('linear', 0, 24, 0), 'komp/mix': r('linear', 0, 1, 1), 'komp/sc': r('stufe', 0, pultPlaces, 0),
  pan: r('linear', -1, 1, 0), mute: SW, solo: SW,   // stream aliases only
};
// Decision D (tied, not generated): ZUG names one send row per send of the console source; a changed send count stops every mirror on load.
const ZUG_SENDS = Object.keys(ZUG).filter((k) => k.startsWith('send/')).map((k) => Number(k.split('/')[1])).sort((a, b) => a - b);
if (ZUG_SENDS.join() !== pultSendNumbers.join()) {
  throw new Error(`controls_lines.ts ZUG: send rows ${ZUG_SENDS.join(', ')}, the console source has the sends ${pultSendNumbers.join(', ')} (djk/contract/pult.json)`);
}
// The global rows, no channel, everybody may (cue/pegel: hand only); clock only in the stand-in (link and clock task 8, default off)
const GLOBAL: Satz = [
  ['xfader', r('linear', -1, 1, 0)], ['master/pegel', r('db', -200, 0, 0)], ['master/kleber', r('linear', 0, 1, 0)], ['cue/mix', r('linear', -1, 1, -1)],
  ['cue/pegel', r('db', -200, 0, -12, true)], ['cue/split', SW], ['master/pfl', SW],
  ['fx/1/notenwert', r('linear', 1 / 32, 4, 0.75)], ['fx/2/notenwert', r('linear', 1 / 32, 4, 0.75)],
  ['fx/1/rueckkopplung', r('linear', 0, 0.95, 0.5)], ['fx/2/rueckkopplung', r('linear', 0, 0.95, 0.5)],
  ...pultSendPfad.map((p): [string, Eintrag] => [`${p}/rueckweg`, r('db', -200, 0, 0)]),
  ['duck/tiefe', r('db', -24, 0, 0)], ['duck/release', r('linear', 50, 600, 200)],
  ['color/art', r('stufe', 0, 5, 0)], ['color/param', r('linear', 0, 1, 0.5)], ['keylock', r('schalter', 0, 1, 1)],
];
// Arrangement tracks spur/<1..128> (D1 K1, E3), global, everybody may. The stand-in lists the fx assignment before the isolator bands, the conductor after.
const SPUR: Satz = [
  ['fader', r('db', -200, 6, 0)], ['pan', r('linear', -1, 1, 0)], ['mute', SW], ['solo', SW], ['filter', r('linear', -1, 1, 0)], ['pfl', SW],
  ['color/art', r('stufe', -1, 5, -1)], ['trim', r('db', -24, 24, 0)], ...DREI.map((b): [string, Eintrag] => [`kill/${b}`, SW]),
];
const SPUR_EQ: Satz = DREI.map((b) => [`eq/${b}`, r('db', -200, 6, 0)]);
const SPUR_FX: Satz = [1, 2, 3].map((u) => [`fx/${u}`, SW]);
const GRP: Satz = [['fader', r('db', -200, 6, 0)], ['pan', r('linear', -1, 1, 0)], ['mute', SW], ['solo', SW], ['cue', SW]];   // groups 1..16
const RET: Satz = [   // returns 1..8: strip and Cypher Hall values (normalised 0..1, hall/an a switch)
  ['fader', r('db', -200, 6, 0)], ['pan', r('linear', -1, 1, 0)], ['mute', SW], ['solo', SW], ['hall/an', r('schalter', 0, 1, 1)],
  ...Object.entries({ pre: 0.04, decay: 0.5252, groesse: 0.282, tief: 0.5658, highcut: 0.8039, fahne: 0.66667 })
    .map(([f, v]): [string, Eintrag] => [`hall/${f}`, r('linear', 0, 1, v)]),
];
// The mix-tool rows (1.15 A2): gate on the containers, utility on those plus the buses, multiband and limiter on the buses
const WZ_BAND: readonly (readonly [string, ZeilenEinheit, number, number, number])[] = [
  ['schwelle', 'linear', -60, 0, 0], ['ratio', 'linear', 1, 20, 1], ['attack', 'linear', 0.1, 500, 10], ['release', 'linear', 1, 5000, 100],
  ['knie', 'linear', 0, 24, 0], ['makeup', 'linear', -24, 24, 0], ['umgehen', 'schalter', 0, 1, 0],
];
const WZ_REIHEN: readonly { kanaele: readonly string[]; zeilen: readonly (readonly [string, ZeilenEinheit, number, number, number])[] }[] = [
  { kanaele: pultContainerPfad, zeilen: [
    ['gate/an', 'schalter', 0, 1, 0], ['gate/schwelle', 'linear', -90, 0, -40], ['gate/hysterese', 'linear', 0, 24, 4],
    ['gate/ratio', 'linear', 1, 100, 100], ['gate/bereich', 'linear', -120, 0, -80], ['gate/attack', 'linear', 0.1, 500, 1],
    ['gate/hold', 'linear', 0, 2000, 20], ['gate/release', 'linear', 1, 5000, 100], ['gate/sc', 'stufe', 0, pultPlaces, 0]] },
  { kanaele: [...pultContainerPfad, ...pultBusPfad], zeilen: [
    ['util/balance', 'linear', -1, 1, 0], ['util/breite', 'linear', 0, 200, 100], ['util/bassmono', 'linear', 0, 500, 0],
    ['util/phase_l', 'schalter', 0, 1, 0], ['util/phase_r', 'schalter', 0, 1, 0], ['util/tausch', 'schalter', 0, 1, 0],
    ['util/dc', 'schalter', 0, 1, 0]] },
  { kanaele: pultBusPfad, zeilen: [
    ['mb/an', 'schalter', 0, 1, 0], ['mb/grenze_tief', 'linear', 20, 20000, 200], ['mb/grenze_hoch', 'linear', 20, 20000, 2000],
    ...DREI.flatMap((b) => WZ_BAND.map(([f, e, lo, hi, v]) => [`mb/${b}/${f}`, e, lo, hi, v] as const)),
    ['lim/an', 'schalter', 0, 1, 0], ['lim/decke', 'linear', -60, 0, -0.3], ['lim/abklingen', 'linear', 1, 2000, 80]] },
];

/** The strip suffixes of a list from pult.ts that have a unit here. The stand-in lists ziel after pfl (its own order), the conductor as pult.ts. */
const suffixe = (liste: readonly string[], ziel: Ziel): string[] => {
  const s = liste.filter((x) => x in ZUG);
  if (ziel === 'attrappe' && s.includes('ziel')) { s.splice(s.indexOf('ziel'), 1); s.splice(s.indexOf('pfl') + 1, 0, 'ziel'); }
  return s;
};
const alias = (n: number): string => `erz/${n}`;
const BK_KANAL_CONTAINER = [...pultContainerPfad];

type Block = (ziel: Ziel, ins: InsZeilen) => Iterable<Zeile>;
const BLOECKE: Record<string, Block> = {
  // the fader default follows the place kind (pult.json strip_fader_default_db: the loop player's strip starts open)
  zugContainer: function* (ziel) { for (const k of pultContainerPfad) for (const s of suffixe(pultReglerZug, ziel)) yield z(`${k}/${s}`, k, s === 'fader' ? { ...ZUG[s], vorgabe: pultFaderDefault(k) } : ZUG[s]); },
  zugBus: function* (ziel) { for (const k of pultBusPfad) for (const s of suffixe(pultReglerBus, ziel)) yield z(`${k}/${s}`, k, ZUG[s]); },
  stem: function* (ziel) {   // stem rows exist for every player; the stand-in files them under the strip of the place bound to that player
    for (const n of pultPlayerNumbers) {
      const slot = (pultContainerPlayer as readonly (number | null)[]).indexOf(n);
      for (const s of pultReglerPlayer.filter((x) => x.startsWith('stem/'))) {
        yield z(`deck/${n}/${s}`, ziel === 'attrappe' ? (slot < 0 ? null : pultContainerPfad[slot]) : `deck/${n}`, r('db', -200, 6, 0));
      }
    }
  },
  alias: function* () {   // erz/<n>/<suffix>: the unit, range and default of the container row of the same suffix (conductor only)
    for (const n of PULT_ALIAS_STROEME) for (const s of pultAliasSuffixe) if (s !== 'bk/<k>') yield z(`${alias(n)}/${s}`, alias(n), ZUG[s], true);
  },
  global: function* (ziel) {
    for (const [p, e] of GLOBAL) yield z(p, null, e);
    if (ziel === 'attrappe') yield z('clock', null, SW);
  },
  spur: function* (ziel) {
    const reihe = [...SPUR, ...(ziel === 'attrappe' ? [...SPUR_FX, ...SPUR_EQ] : [...SPUR_EQ, ...SPUR_FX])];
    for (const n of bis(pultArrTracks)) for (const [s, e] of reihe) yield z(`spur/${n}/${s}`, null, e);
  },
  grp: function* () {
    for (const n of bis(pultGroups)) for (const [s, e] of GRP) yield z(`grp/${n}/${s}`, null, e);
    yield z('pm/fader', null, r('db', -200, 6, 0));
  },
  ret: function* () {   // sends (post fader) from tracks and groups to the returns, then the return strips; default -200 = off
    for (const x of bis(pultArrReturns)) {
      for (const n of bis(pultArrTracks)) yield z(`spur/${n}/send/${x}`, null, r('db', -200, 6, -200));
      for (const n of bis(pultGroups)) yield z(`grp/${n}/send/${x}`, null, r('db', -200, 6, -200));
      for (const [s, e] of RET) yield z(`ret/${x}/${s}`, null, e);
    }
  },
  ins: function* (_ziel, ins) { for (const [p, e, lo, hi, v] of ins) yield z(p, null, r((e === 'lin' ? 'linear' : e) as ZeilenEinheit, lo, hi, v)); },
  bkContainer: function* () { for (const k of BK_KANAL_CONTAINER) for (const n of bis(pultBkN)) yield z(`${k}/bk/${n}`, k, BK); },
  bkAlias: function* () { for (const n of PULT_ALIAS_STROEME) for (const m of bis(pultBkN)) yield z(`${alias(n)}/bk/${m}`, alias(n), BK, true); },
  bkStrom: function* () { for (const s of bis(pultStroeme)) for (const n of bis(pultBkN)) yield z(`strom/${s}/bk/${n}`, null, BK); },
  kompStrom: function* () {   // the live stream compressor: the fields and ranges of the container rows, sc = key stream 0..16
    for (const s of bis(pultStroeme)) {
      for (const f of ['an', 'schwelle', 'ratio', 'attack', 'release', 'makeup', 'mix', 'sc']) {
        yield z(`strom/${s}/komp/${f}`, null, f === 'sc' ? r('stufe', 0, pultStroeme, 0) : ZUG[`komp/${f}`]);
      }
    }
  },
  bkSend: function* () { for (const k of BK_SEND_KANAELE) for (const n of bis(pultBkN)) yield z(`${k}/bk/${n}`, null, BK); },
  bkMaster: function* () { for (const n of bis(pultBkN)) yield z(`master/bk/${n}`, null, BK); },
  bkSpur: function* () { for (const n of bis(SPUR_BK_SLOTS)) for (const m of bis(pultBkN)) yield z(`spur/${n}/bk/${m}`, null, BK); },
  werkzeug: function* () {
    for (const { kanaele, zeilen } of WZ_REIHEN) for (const k of kanaele) for (const [f, e, lo, hi, v] of zeilen) yield z(`${k}/${f}`, k, r(e, lo, hi, v));
  },
  spektrum: function* () { yield z('spektrum/kanal', null, r('stufe', 0, pultMixIndexListe.length, 0)); },   // 0 off, 1..9 = the mix list (containers, buses, master sum)
  plug: function* () {   // plug/<h>/k<m>: knob m of effect host h, appended last as in the core table; 0..1, default 0
    for (const h of bis(PLUG_HOSTS)) for (const m of bis(PLUG_KNOEPFE)) yield z(`plug/${h}/k${m}`, null, r('linear', 0, 1, 0));
  },
  plugi: function* () {   // plugi/<s>/k<m> (ADR 052): knob m of plugin instrument host s, appended at the very end of the core table; 0..1, default 0
    for (const s of bis(PLUGI_HOSTS)) for (const m of bis(PLUG_KNOEPFE)) yield z(`plugi/${s}/k${m}`, null, r('linear', 0, 1, 0));
  },
  // Effect chains (INTERFACES §1.5), appended at the very end of the core table: per chain strip the slots (slot 1 has its bk rows above) and the order.
  chain: function* () {
    const reihenfolgen = bis(pultChainSlots).reduce((p, n) => p * n, 1);
    for (const strip of pultChainStrips) {
      for (const n of bis(pultChainSlots)) {
        const platz = n === 1 ? strip : `${strip}${pultChainSeparator}${n}`;
        if (n > 1) for (const m of bis(pultBkN)) yield z(`${platz}/bk/${m}`, null, BK);
        yield z(`${platz}/on`, null, r('schalter', 0, 1, 1));
        yield z(`${platz}/mix`, null, r('linear', 0, 1, 1));
      }
      yield z(`${strip}/order`, null, r('stufe', 0, reihenfolgen - 1, 0));
    }
  },
};
const REIHENFOLGE: Record<Ziel, readonly string[]> = {
  attrappe: ['stem', 'zugContainer', 'zugBus', 'global', 'spur', 'grp', 'ret', 'ins', 'bkContainer', 'bkStrom', 'kompStrom', 'bkSend', 'bkMaster',
    'werkzeug', 'spektrum', 'plug', 'plugi', 'chain'],
  info: ['zugContainer', 'zugBus', 'stem', 'alias', 'global', 'spur', 'grp', 'ret', 'bkContainer', 'bkAlias', 'bkStrom', 'kompStrom', 'bkSend',
    'bkMaster', 'bkSpur', 'werkzeug', 'spektrum', 'ins', 'plug', 'plugi', 'chain'],
};

/** All rows of one mirror in its insertion order. `ins` are the insert rows of that mirror's generated file. */
export function* reglerZeilen(ziel: Ziel, ins: InsZeilen): Generator<Zeile> {
  for (const id of REIHENFOLGE[ziel]) yield* BLOECKE[id](ziel, ins);
}
